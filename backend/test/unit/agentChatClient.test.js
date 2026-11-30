'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { ollamaChat, AgentUpstreamError } = require('../../src/agent/ollama');

const config = {
  configured: true,
  baseUrl: 'https://provider.example/v1',
  apiKey: 'unit-test-key',
  model: 'test-model',
};

function fakeResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

test('AI C1: sends an OpenAI-compatible request and parses the answer', async () => {
  let call;
  const fetchImpl = async (url, options) => {
    call = { url, options };
    return fakeResponse({
      model: 'test-model',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Xin chào' } }],
      usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 },
    });
  };

  const result = await ollamaChat({
    messages: [{ role: 'user', content: 'Chào' }],
    fetchImpl,
    config,
  });

  assert.equal(call.url, 'https://provider.example/v1/chat/completions');
  assert.equal(call.options.method, 'POST');
  assert.equal(call.options.headers.Authorization, 'Bearer unit-test-key');
  const body = JSON.parse(call.options.body);
  assert.equal(body.model, 'test-model');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'Chào' }]);
  assert.equal(body.stream, false);
  assert.equal(body.temperature, 0.3);
  assert.equal('tools' in body, false);
  assert.equal(result.message.content, 'Xin chào');
  assert.deepEqual(result.message.tool_calls, []);
  assert.equal(result.tokens, 70);
});

test('AI C2: normalizes tool calls returned by the provider', async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({
      choices: [{
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [{
            id: 'call_abc',
            type: 'function',
            function: { name: 'get_khoi_thi', arguments: '{"code":"A00"}' },
          }],
        },
      }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }),
  });

  const result = await ollamaChat({ messages: [], fetchImpl, config });

  assert.deepEqual(result.message.tool_calls, [{
    id: 'call_abc',
    type: 'function',
    function: { name: 'get_khoi_thi', arguments: '{"code":"A00"}' },
  }]);
  assert.equal(result.tokens, 15);
});

test('AI C3: rejects a missing configuration without calling the provider', async () => {
  let called = false;
  await assert.rejects(
    () => ollamaChat({
      messages: [],
      config: { ...config, configured: false },
      fetchImpl: async () => { called = true; },
    }),
    (error) => error instanceof AgentUpstreamError && /chưa được cấu hình/.test(error.message)
  );
  assert.equal(called, false);
});

test('AI C4: maps an invalid API key response to a Vietnamese error', async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      () => ollamaChat({
        messages: [],
        config,
        fetchImpl: async () => fakeResponse({ error: 'invalid key' }, 401),
      }),
      (error) => error instanceof AgentUpstreamError && error.status === 401 && /không hợp lệ/.test(error.message)
    );
  } finally {
    console.error = originalError;
  }
});

test('AI C5: rejects a payload without a choice message', async () => {
  await assert.rejects(
    () => ollamaChat({
      messages: [],
      config,
      fetchImpl: async () => fakeResponse({ choices: [] }),
    }),
    (error) => error instanceof AgentUpstreamError && /không hợp lệ/.test(error.message)
  );
});

// ---------------------------------------------------------------- streaming

function sseResponse(frames) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
    body: stream,
  };
}

function jsonStreamResponse(payload) {
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => payload,
  };
}

test('AI C6: streams deltas and reassembles fragmented tool calls', async () => {
  const deltas = [];
  let call;
  const fetchImpl = async (url, options) => {
    call = { url, options };
    return sseResponse([
      'data: {"choices":[{"index":0,"delta":{"content":"Xin "}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{"content":"chào bạn"}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"get_khoi_thi","arguments":"{\\"co"}}]}}]}\n\n',
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"de\\":\\"A00\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"index":0,"finish_reason":"tool_calls","delta":{}}],"usage":{"total_tokens":42}}\n\n',
      'data: [DONE]\n\n',
    ]);
  };

  const result = await ollamaChat({
    messages: [{ role: 'user', content: 'Khối A00' }],
    tools: [{ type: 'function', function: { name: 'get_khoi_thi', parameters: {} } }],
    fetchImpl,
    config,
    onDelta: (content) => deltas.push(content),
  });

  const body = JSON.parse(call.options.body);
  assert.equal(body.stream, true);
  assert.deepEqual(deltas, ['Xin ', 'Xin chào bạn']);
  assert.equal(result.message.content, 'Xin chào bạn');
  assert.equal(result.message.tool_calls.length, 1);
  assert.equal(result.message.tool_calls[0].function.name, 'get_khoi_thi');
  assert.equal(result.message.tool_calls[0].function.arguments, '{"code":"A00"}');
  assert.equal(result.tokens, 42);
});

test('AI C7: still works when the provider answers with plain JSON', async () => {
  const deltas = [];
  const result = await ollamaChat({
    messages: [],
    fetchImpl: async () =>
      jsonStreamResponse({
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Trả lời nguyên khối' } }],
        usage: { total_tokens: 9 },
      }),
    config,
    onDelta: (content) => deltas.push(content),
  });

  assert.equal(result.message.content, 'Trả lời nguyên khối');
  assert.deepEqual(deltas, ['Trả lời nguyên khối']);
  assert.equal(result.tokens, 9);
});

test('AI C8: retries once without streaming when the provider rejects stream mode', async () => {
  const modes = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    modes.push(body.stream);
    if (body.stream) return fakeResponse({ error: 'stream is not supported here' }, 400);
    return jsonStreamResponse({
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Vẫn trả lời được' } }],
      usage: { total_tokens: 5 },
    });
  };

  const originalError = console.error;
  console.error = () => {};
  try {
    const result = await ollamaChat({ messages: [], fetchImpl, config, onDelta: () => {} });
    assert.equal(result.message.content, 'Vẫn trả lời được');
    assert.deepEqual(modes, [true, false]);
  } finally {
    console.error = originalError;
  }
});

test('AI C9: no streaming request is sent without an onDelta callback', async () => {
  let sent;
  await ollamaChat({
    messages: [],
    fetchImpl: async (url, options) => {
      sent = JSON.parse(options.body);
      return fakeResponse({
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }],
        usage: { total_tokens: 1 },
      });
    },
    config,
  });
  assert.equal(sent.stream, false);
});
