'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:5173';
process.env.OLLAMA_API_KEY = 'test_key';
process.env.OLLAMA_BASE_URL = 'http://localhost:11434/v1';
process.env.OLLAMA_MODEL = 'deepseek-v4-flash';
process.env.AGENT_ENABLED = '1';
process.env.LEARNPATH_AUTH_DB_PATH = path.join(
  os.tmpdir(),
  `learnpath-agent-api-auth-${process.pid}-${Date.now()}.db`
);
process.env.LEARNPATH_DB_PATH = path.join(
  os.tmpdir(),
  `learnpath-agent-api-main-${process.pid}-${Date.now()}.db`
);

const test = require('node:test');
const { after, before } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const initSqlJs = require('sql.js');

const authRoutes = require('../../src/routes/auth');
const agentRoutes = require('../../src/routes/agent');
const { getAuthDb } = require('../../src/auth/authDb');
const { getDb } = require('../../src/database/db');

const AUTH_DB = process.env.LEARNPATH_AUTH_DB_PATH;
const MAIN_DB = process.env.LEARNPATH_DB_PATH;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));
app.use('/api/auth', authRoutes);
app.use('/api/agent', agentRoutes);
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  return res.status(500).json({ error: 'Đã xảy ra lỗi máy chủ.' });
});

let server;
let baseUrl;

function readCookie(response, name = 'lp_session') {
  const headers =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  for (const header of headers) {
    const pair = header.split(';')[0];
    const separator = pair.indexOf('=');
    if (separator === -1) continue;
    if (pair.slice(0, separator).trim() !== name) continue;
    return pair.slice(separator + 1).trim();
  }
  return null;
}

async function request(pathname, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body;
  if (options.body !== undefined) {
    body = JSON.stringify(options.body);
    headers['Content-Type'] = 'application/json';
  }
  if (options.cookie) headers.Cookie = `lp_session=${options.cookie}`;
  if (!headers.Origin) headers.Origin = 'http://localhost:5173';

  return fetch(`${baseUrl}${pathname}`, {
    method: options.method || 'GET',
    headers,
    body,
  });
}

async function registerUser(username, password = 'Password123') {
  const res = await request('/api/auth/register', {
    method: 'POST',
    body: { username, password, passwordConfirm: password },
  });
  assert.equal(res.status, 201);
  return readCookie(res);
}

before(async () => {
  await getAuthDb();

  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE khoi_thi (id INTEGER PRIMARY KEY AUTOINCREMENT, ma_khoi TEXT UNIQUE NOT NULL, mon_thi TEXT, so_truong INTEGER);
    CREATE TABLE truong (id INTEGER PRIMARY KEY AUTOINCREMENT, ma_truong TEXT UNIQUE NOT NULL, ten_truong TEXT NOT NULL);
    CREATE TABLE diem_chuan (id INTEGER PRIMARY KEY AUTOINCREMENT, ma_truong TEXT, truong TEXT NOT NULL, nganh TEXT NOT NULL, to_hop_mon TEXT, diem_chuan REAL, ghi_chu TEXT, nam INTEGER, phuong_thuc TEXT);
    CREATE TABLE de_an_tuyen_sinh (id INTEGER PRIMARY KEY AUTOINCREMENT, ma_truong TEXT, ten_truong TEXT, noi_dung TEXT, nguon TEXT, nam INTEGER NOT NULL DEFAULT 2026);
    CREATE TABLE diem_thi_thptqg (id INTEGER PRIMARY KEY AUTOINCREMENT, toan REAL, van REAL, ly REAL, hoa REAL, sinh REAL, su REAL, dia REAL, tin_hoc REAL, ngoai_ngu REAL);
  `);
  fs.writeFileSync(MAIN_DB, Buffer.from(db.export()));
  db.close();
  await getDb();

  server = app.listen(0);
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test('agent API: requires authentication and trusted origin', async () => {
  // 401 without session
  const noAuth = await request('/api/agent/status');
  assert.equal(noAuth.status, 401);

  const cookie = await registerUser('agent_test_user1');

  // 403 with untrusted origin on mutating route
  const badOrigin = await request('/api/agent/consent', {
    method: 'POST',
    cookie,
    headers: { Origin: 'http://malicious-site.com' },
  });
  assert.equal(badOrigin.status, 403);
});

test('agent API: status and consent workflow', async () => {
  const cookie = await registerUser('agent_consent_user');

  // Initial status: not consented
  const st1 = await request('/api/agent/status', { cookie });
  assert.equal(st1.status, 200);
  const data1 = (await st1.json()).data;
  assert.equal(data1.enabled, true);
  assert.equal(data1.consented, false);

  // Attempt chat without consent -> 403 AGENT_CONSENT_REQUIRED
  const chatNoConsent = await request('/api/agent/chat', {
    method: 'POST',
    cookie,
    body: { message: 'Xin chào' },
  });
  assert.equal(chatNoConsent.status, 403);
  const errBody = await chatNoConsent.json();
  assert.equal(errBody.code, 'AGENT_CONSENT_REQUIRED');

  // Give consent
  const consentRes = await request('/api/agent/consent', { method: 'POST', cookie });
  assert.equal(consentRes.status, 200);
  assert.equal((await consentRes.json()).data.consented, true);

  // Status after consent
  const st2 = await request('/api/agent/status', { cookie });
  assert.equal((await st2.json()).data.consented, true);
});

test('agent API: chat SSE streaming and conversation management', async () => {
  const cookie = await registerUser('agent_chat_user');
  await request('/api/agent/consent', { method: 'POST', cookie });

  // Mock global fetch for Ollama backend
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('/chat/completions')) {
      return new Response(
        JSON.stringify({
          model: 'deepseek-v4-flash',
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: 'Chào bạn! Mình là Trợ lý LearnPath.',
              },
            },
          ],
          usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return originalFetch(url, opts);
  };

  try {
    const res = await request('/api/agent/chat', {
      method: 'POST',
      cookie,
      body: { message: 'Chào trợ lý!' },
    });

    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/);

    const sseText = await res.text();
    assert.ok(sseText.includes('event: status'));
    assert.ok(sseText.includes('event: message'));
    assert.ok(sseText.includes('event: done'));
    assert.ok(sseText.includes('Chào bạn! Mình là Trợ lý LearnPath.'));

    // Verify conversation created in list
    const listRes = await request('/api/agent/conversations', { cookie });
    assert.equal(listRes.status, 200);
    const conversations = (await listRes.json()).data;
    assert.equal(conversations.length, 1);
    const convId = conversations[0].id;
    assert.ok(conversations[0].title.includes('Chào'));

    // Retrieve conversation details with messages
    const detailRes = await request(`/api/agent/conversations/${convId}`, { cookie });
    assert.equal(detailRes.status, 200);
    const detail = (await detailRes.json()).data;
    assert.equal(detail.messages.length, 2);
    assert.equal(detail.messages[0].role, 'user');
    assert.equal(detail.messages[0].content, 'Chào trợ lý!');
    assert.equal(detail.messages[1].role, 'assistant');
    assert.equal(detail.messages[1].content, 'Chào bạn! Mình là Trợ lý LearnPath.');

    // User isolation: register second user and ensure they cannot read conversation of user 1
    const cookie2 = await registerUser('agent_user_other');
    const isoRes = await request(`/api/agent/conversations/${convId}`, { cookie: cookie2 });
    assert.equal(isoRes.status, 404);

    // Delete conversation
    const delRes = await request(`/api/agent/conversations/${convId}`, {
      method: 'DELETE',
      cookie,
    });
    assert.equal(delRes.status, 204);

    // Check list is now empty
    const listAfter = await request('/api/agent/conversations', { cookie });
    assert.equal((await listAfter.json()).data.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function parseSseFrames(text) {
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((frame) => {
      let event = 'message';
      let data = '';
      for (const line of frame.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7).trim();
        else if (line.startsWith('data: ')) data = line.slice(6).trim();
      }
      return { event, data: data ? JSON.parse(data) : null };
    });
}

function upstreamJson(content, tokens = 70) {
  return new Response(
    JSON.stringify({
      model: 'deepseek-v4-flash',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
      usage: { prompt_tokens: Math.floor(tokens / 2), completion_tokens: Math.ceil(tokens / 2), total_tokens: tokens },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

/** Upstream mock that honors abort signals, like a real fetch would. */
function delayedUpstream(content, delayMs) {
  return async (url, opts) => {
    if (!String(url).includes('/chat/completions')) return originalFetchForTest(url, opts);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, delayMs);
      const signal = opts && opts.signal;
      if (signal) {
        if (signal.aborted) {
          clearTimeout(timer);
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
          return;
        }
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      }
    });
    return upstreamJson(content);
  };
}

let originalFetchForTest;

async function waitFor(check, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('waitFor timed out');
}

async function startDetachedRun(cookie, message) {
  const controller = new AbortController();
  const response = await fetch(`${baseUrl}/api/agent/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `lp_session=${cookie}`,
      Origin: 'http://localhost:5173',
    },
    body: JSON.stringify({ message }),
    signal: controller.signal,
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (!buffer.includes('\n\n')) {
    const { value, done } = await reader.read();
    assert.equal(done, false, 'stream ended before the run event');
    buffer += decoder.decode(value, { stream: true });
  }
  assert.match(buffer, /event: run/);
  const runFrame = buffer.split('\n\n').find((frame) => frame.includes('event: run'));
  const runDataLine = runFrame.split('\n').find((line) => line.startsWith('data: '));
  const runId = JSON.parse(runDataLine.slice(6)).runId;
  // Simulate the user closing the page: only the client side goes away.
  await reader.cancel();
  return { runId, controller };
}

test('agent API: a run keeps going after the client disconnects and can be resumed', async () => {
  const cookie = await registerUser('agent_detach_user');
  await request('/api/agent/consent', { method: 'POST', cookie });

  originalFetchForTest = globalThis.fetch;
  globalThis.fetch = delayedUpstream('Đây là câu trả lời hoàn chỉnh.', 400);

  try {
    const { runId } = await startDetachedRun(cookie, 'Phân tích giúp mình ngành phù hợp với mình');

    // While it executes the run is visible as active.
    const activeDuring = await request('/api/agent/chat/active', { cookie });
    assert.equal(activeDuring.status, 200);
    assert.equal((await activeDuring.json()).data.run?.runId, runId);

    // Wait for the detached run to finish on its own.
    await waitFor(async () => {
      const res = await request('/api/agent/chat/active', { cookie });
      return (await res.json()).data.run === null;
    });

    // Question and answer are both persisted — nothing was lost by leaving.
    const listRes = await request('/api/agent/conversations', { cookie });
    const conversations = (await listRes.json()).data;
    assert.equal(conversations.length, 1);
    const detailRes = await request(`/api/agent/conversations/${conversations[0].id}`, { cookie });
    const detail = (await detailRes.json()).data;
    assert.equal(detail.messages.length, 2);
    assert.equal(detail.messages[0].role, 'user');
    assert.equal(detail.messages[0].content, 'Phân tích giúp mình ngành phù hợp với mình');
    assert.equal(detail.messages[1].role, 'assistant');
    assert.equal(detail.messages[1].status, 'done');
    assert.equal(detail.messages[1].content, 'Đây là câu trả lời hoàn chỉnh.');

    // Resuming the stream after the fact replays message + done.
    const resumeRes = await fetch(`${baseUrl}/api/agent/chat/${runId}/events`, {
      headers: { Cookie: `lp_session=${cookie}`, Origin: 'http://localhost:5173' },
    });
    assert.equal(resumeRes.status, 200);
    const resumeText = await resumeRes.text();
    assert.ok(resumeText.includes('event: message'));
    assert.ok(resumeText.includes('event: done'));
    assert.ok(resumeText.includes('Đây là câu trả lời hoàn chỉnh.'));

    // Another user cannot attach to that run.
    const cookie2 = await registerUser('agent_detach_other');
    const foreignRes = await fetch(`${baseUrl}/api/agent/chat/${runId}/events`, {
      headers: { Cookie: `lp_session=${cookie2}`, Origin: 'http://localhost:5173' },
    });
    assert.equal(foreignRes.status, 404);

    // Unknown run ids are a clean 404 so the client can reload instead.
    const missingRes = await fetch(`${baseUrl}/api/agent/chat/999999/events`, {
      headers: { Cookie: `lp_session=${cookie}`, Origin: 'http://localhost:5173' },
    });
    assert.equal(missingRes.status, 404);
    assert.equal((await missingRes.json()).code, 'RUN_NOT_FOUND');
  } finally {
    globalThis.fetch = originalFetchForTest;
  }
});

test('agent API: cancel stops a running turn and stores an explicit stop message', async () => {
  const cookie = await registerUser('agent_cancel_user');
  await request('/api/agent/consent', { method: 'POST', cookie });

  originalFetchForTest = globalThis.fetch;
  globalThis.fetch = delayedUpstream('Câu trả lời sẽ không bao giờ tới.', 2000);

  try {
    const { runId } = await startDetachedRun(cookie, 'Hỏi gì đó dài dòng để mô phỏng thời gian chạy');

    const cancelRes = await request(`/api/agent/chat/${runId}/cancel`, { method: 'POST', cookie });
    assert.equal(cancelRes.status, 204);

    await waitFor(async () => {
      const res = await request('/api/agent/chat/active', { cookie });
      return (await res.json()).data.run === null;
    });

    const listRes = await request('/api/agent/conversations', { cookie });
    const conversations = (await listRes.json()).data;
    assert.equal(conversations.length, 1);
    const detail = (await (
      await request(`/api/agent/conversations/${conversations[0].id}`, { cookie })
    ).json()).data;
    const assistant = detail.messages[detail.messages.length - 1];
    assert.equal(assistant.role, 'assistant');
    assert.equal(assistant.status, 'error');
    assert.ok(assistant.content.includes('Bạn đã dừng trả lời'));

    // Cancelling twice, or somebody else's run, is a 404.
    const again = await request(`/api/agent/chat/${runId}/cancel`, { method: 'POST', cookie });
    assert.equal(again.status, 404);
  } finally {
    globalThis.fetch = originalFetchForTest;
  }
});

test('agent API: memory facts are learned from chat and can be deleted', async () => {
  const cookie = await registerUser('agent_memory_user');
  await request('/api/agent/consent', { method: 'POST', cookie });

  // Without consent the memory API is closed.
  const noConsent = await registerUser('agent_memory_visitor');
  const denied = await request('/api/agent/memory', { cookie: noConsent });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, 'AGENT_CONSENT_REQUIRED');

  const empty = await request('/api/agent/memory', { cookie });
  assert.equal(empty.status, 200);
  assert.deepEqual((await empty.json()).data.facts, []);

  originalFetchForTest = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (!String(url).includes('/chat/completions')) return originalFetchForTest(url, opts);
    const body = JSON.parse(opts.body);
    // Fact extraction calls carry no tools; the answer call does.
    if (!Array.isArray(body.tools) || body.tools.length === 0) {
      return upstreamJson(
        JSON.stringify({ facts: [{ category: 'nganh_quan_tam', fact: 'Muốn học Công nghệ thông tin' }] }),
        20
      );
    }
    return upstreamJson('Mình gợi ý bạn tìm hiểu ngành Công nghệ thông tin.', 60);
  };

  try {
    const chatRes = await request('/api/agent/chat', {
      method: 'POST',
      cookie,
      body: { message: 'Mình muốn học Công nghệ thông tin, mình nên bắt đầu từ đâu?' },
    });
    assert.equal(chatRes.status, 200);
    const frames = parseSseFrames(await chatRes.text());
    assert.ok(frames.some((frame) => frame.event === 'done'));

    // Learning runs after the answer, so poll briefly for the new fact.
    await waitFor(async () => {
      const res = await request('/api/agent/memory', { cookie });
      const facts = (await res.json()).data.facts;
      return facts.length === 1;
    });

    const learned = (await (await request('/api/agent/memory', { cookie })).json()).data.facts;
    assert.equal(learned[0].category, 'nganh_quan_tam');
    assert.equal(learned[0].label, 'Ngành quan tâm');
    assert.equal(learned[0].fact, 'Muốn học Công nghệ thông tin');
    assert.equal(learned[0].source, 'chat');

    const delRes = await request(`/api/agent/memory/${learned[0].id}`, { method: 'DELETE', cookie });
    assert.equal(delRes.status, 204);
    assert.deepEqual((await (await request('/api/agent/memory', { cookie })).json()).data.facts, []);

    const delMissing = await request('/api/agent/memory/999999', { method: 'DELETE', cookie });
    assert.equal(delMissing.status, 404);

    // Another user cannot delete someone else's fact either (404, not 500).
    const foreign = await request(`/api/agent/memory/${learned[0].id}`, {
      method: 'DELETE',
      cookie: noConsent,
    });
    assert.equal(foreign.status, 404);
  } finally {
    globalThis.fetch = originalFetchForTest;
  }
});

after(() => {
  if (server) server.close();
  fs.rmSync(AUTH_DB, { force: true });
  fs.rmSync(MAIN_DB, { force: true });
});
