'use strict';

const { getAgentConfig } = require('./config');

class AgentUpstreamError extends Error {
  constructor(message, { status = null, cause } = {}) {
    super(message);
    this.name = 'AgentUpstreamError';
    this.status = status;
    if (cause) this.cause = cause;
  }
}

function normalizeToolCall(call) {
  if (!call || typeof call !== 'object') return null;
  const fn = call.function;
  if (!fn || typeof fn.name !== 'string' || !fn.name) return null;
  const args = fn.arguments;
  return {
    id: typeof call.id === 'string' && call.id ? call.id : `call_${fn.name}_${Date.now()}`,
    type: 'function',
    function: {
      name: fn.name,
      arguments: typeof args === 'string' ? args : JSON.stringify(args || {}),
    },
  };
}

function tokensFromUsage(usage) {
  if (!usage || typeof usage !== 'object') return 0;
  const total = Number(usage.total_tokens);
  if (Number.isFinite(total) && total > 0) return Math.trunc(total);
  const prompt = Number(usage.prompt_tokens || 0);
  const completion = Number(usage.completion_tokens || 0);
  return Number.isFinite(prompt + completion) ? Math.trunc(prompt + completion) : 0;
}

function mapHttpError(status, detail) {
  // Log status/detail for operators; never log the API key.
  console.error(`[agent] AI HTTP ${status}: ${detail}`);
  const message =
    status === 401 || status === 403
      ? 'Khóa truy cập dịch vụ AI không hợp lệ.'
      : status === 429
        ? 'Dịch vụ AI đang quá tải, vui lòng thử lại sau.'
        : 'Dịch vụ AI trả về lỗi.';
  return new AgentUpstreamError(message, { status });
}

async function readErrorDetail(response) {
  try {
    return (await response.text()).slice(0, 300);
  } catch (readError) {
    return `(không đọc được nội dung lỗi: ${readError.message})`;
  }
}

async function readJsonPayload(response) {
  try {
    return await response.json();
  } catch (error) {
    throw new AgentUpstreamError('Dịch vụ AI trả về dữ liệu không hợp lệ.', { cause: error });
  }
}

function messageFromPayload(payload) {
  const choice = Array.isArray(payload?.choices) ? payload.choices[0] : null;
  const rawMessage = choice && choice.message;
  if (!rawMessage || typeof rawMessage !== 'object') {
    throw new AgentUpstreamError('Dịch vụ AI trả về dữ liệu không hợp lệ.');
  }
  return {
    message: {
      role: 'assistant',
      content: typeof rawMessage.content === 'string' ? rawMessage.content : '',
      tool_calls: (Array.isArray(rawMessage.tool_calls) ? rawMessage.tool_calls : [])
        .map(normalizeToolCall)
        .filter(Boolean),
    },
    tokens: tokensFromUsage(payload.usage),
  };
}

/**
 * Consume an SSE `chat/completions` stream. Accumulates `delta.content` and
 * fragmented `delta.tool_calls` (arguments arrive split across chunks) and
 * reports the accumulated content through `onDelta` after every chunk.
 */
async function readChatStream(response, onDelta) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    throw new AgentUpstreamError('Dịch vụ AI trả về dữ liệu không hợp lệ.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let usage = null;
  let sawData = false;
  const toolCalls = new Map();

  const handleLine = (line) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let chunk;
    try {
      chunk = JSON.parse(data);
    } catch (error) {
      return; // Keep reading; a malformed keep-alive frame must not kill the turn.
    }
    sawData = true;
    if (chunk.usage) usage = chunk.usage;
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return;
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content;
      onDelta(content);
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const call of delta.tool_calls) {
        const index = Number.isInteger(call.index) ? call.index : 0;
        const current = toolCalls.get(index) || { id: '', name: '', arguments: '' };
        if (typeof call.id === 'string' && call.id) current.id = call.id;
        if (call.function?.name) current.name += call.function.name;
        if (typeof call.function?.arguments === 'string') current.arguments += call.function.arguments;
        toolCalls.set(index, current);
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() || '';
      for (const frame of frames) {
        for (const line of frame.split('\n')) handleLine(line);
      }
    }
    buffer += decoder.decode();
    for (const line of buffer.split('\n')) handleLine(line);
  } catch (error) {
    if (error && error.name === 'AbortError') throw error;
    throw new AgentUpstreamError('Mất kết nối tới dịch vụ AI giữa chừng.', { cause: error });
  }

  if (!sawData) {
    throw new AgentUpstreamError('Dịch vụ AI trả về dữ liệu không hợp lệ.');
  }

  return {
    message: {
      role: 'assistant',
      content,
      tool_calls: [...toolCalls.entries()]
        .sort(([a], [b]) => a - b)
        .map(([, call]) => normalizeToolCall({ ...call, function: { name: call.name, arguments: call.arguments } }))
        .filter(Boolean),
    },
    tokens: tokensFromUsage(usage),
  };
}

async function postChat({ doFetch, cfg, messages, tools, signal, stream }) {
  let response;
  try {
    response = await doFetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        ...(tools && tools.length ? { tools } : {}),
        stream,
        temperature: 0.3,
      }),
      signal,
    });
  } catch (error) {
    if (error && error.name === 'AbortError') throw error;
    throw new AgentUpstreamError('Không kết nối được tới dịch vụ AI.', { cause: error });
  }
  return response;
}

/**
 * One call to the configured OpenAI-compatible chat API. The legacy
 * module/function names are kept for existing imports; the wire format is
 * POST {baseUrl}/chat/completions, not Ollama's /api/chat.
 *
 * When `onDelta` is provided (and `cfg.upstreamStream` is not disabled) the
 * request is streamed and `onDelta(accumulatedContent)` fires after every
 * chunk, which is what lets the UI show an answer "up to where it got".
 * Providers that answer with plain JSON (or reject `stream`) fall back to the
 * non-streaming parse so a turn never fails because of transport mode.
 * `fetchImpl` can be injected by tests; production uses global fetch.
 */
async function ollamaChat({ messages, tools, signal, fetchImpl, config, onDelta } = {}) {
  const cfg = config || getAgentConfig();
  if (!cfg.configured) {
    throw new AgentUpstreamError('Trợ lý AI chưa được cấu hình trên máy chủ.');
  }
  const doFetch = fetchImpl || globalThis.fetch;
  const wantStream = typeof onDelta === 'function' && cfg.upstreamStream !== false;

  let response = await postChat({ doFetch, cfg, messages, tools, signal, stream: wantStream });

  if (!response.ok && wantStream) {
    // Some providers reject `stream` for tool calls; retry once without it.
    if ([400, 404, 415, 422].includes(response.status)) {
      response = await postChat({ doFetch, cfg, messages, tools, signal, stream: false });
    }
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw mapHttpError(response.status, detail);
  }

  const contentType = String(response.headers?.get?.('content-type') || '');
  if (contentType.includes('text/event-stream')) {
    return readChatStream(response, onDelta);
  }

  const payload = await readJsonPayload(response);
  const parsed = messageFromPayload(payload);
  if (wantStream) onDelta(parsed.message.content);
  return parsed;
}

module.exports = { ollamaChat, AgentUpstreamError };
