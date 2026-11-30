'use strict';

const express = require('express');
const { requireAuth, requirePasswordChanged } = require('../auth/session');
const { requireTrustedOrigin } = require('../auth/origin');
const { getAgentConfig } = require('../agent/config');
const { AgentUpstreamError } = require('../agent/ollama');
const runs = require('../agent/runs');
const memory = require('../agent/memory');
const store = require('../agent/store');

const router = express.Router();

router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
router.use(requireAuth, requirePasswordChanged, requireTrustedOrigin);

// In-memory burst limiter (single process, like auth rate limits). The
// one-run-per-user guard lives in runs.js because a run now outlives its
// HTTP connection.
const burstBuckets = new Map();

function checkBurst(userId, cfg, now = Date.now()) {
  let bucket = burstBuckets.get(userId);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + cfg.burstWindowMs };
    burstBuckets.set(userId, bucket);
  }
  if (bucket.count >= cfg.burstLimit) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  bucket.count += 1;
  return { allowed: true, retryAfter: 0 };
}

function sendError(res, error, fallback) {
  if (error && error.statusCode) {
    return res.status(error.statusCode).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
  }
  console.error(`[agent] ${fallback}:`, error);
  return res.status(500).json({ error: fallback });
}

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function startSse(res) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
}

function writeEvent(res, type, data) {
  if (res.writableEnded) return false;
  res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  return true;
}

router.get('/status', (req, res) => {
  try {
    const cfg = getAgentConfig();
    const usage = store.getUsage(req.user.id);
    return res.json({
      data: {
        enabled: cfg.enabled,
        configured: cfg.configured,
        consented: store.hasConsent(req.user.id),
        usage: { today: usage.requests, dailyLimit: cfg.dailyRequestLimit },
        maxMessageLength: cfg.maxMessageLength,
      },
    });
  } catch (error) {
    return sendError(res, error, 'Không thể tải trạng thái trợ lý AI.');
  }
});

router.post('/consent', async (req, res) => {
  try {
    await store.giveConsent(req.user.id);
    return res.json({ data: { consented: true } });
  } catch (error) {
    return sendError(res, error, 'Không thể lưu xác nhận đồng ý.');
  }
});

router.get('/conversations', (req, res) => {
  try {
    return res.json({ data: store.listConversations(req.user.id) });
  } catch (error) {
    return sendError(res, error, 'Không thể tải danh sách cuộc trò chuyện.');
  }
});

router.get('/conversations/:id', (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Mã cuộc trò chuyện không hợp lệ.' });
    return res.json({ data: store.getConversation(req.user.id, id) });
  } catch (error) {
    return sendError(res, error, 'Không thể tải cuộc trò chuyện.');
  }
});

router.delete('/conversations/:id', async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Mã cuộc trò chuyện không hợp lệ.' });
    // Stop the detached run first so it cannot flush into deleted rows.
    runs.cancelRunsForConversation(id);
    await store.deleteConversation(req.user.id, id);
    return res.status(204).end();
  } catch (error) {
    return sendError(res, error, 'Không thể xoá cuộc trò chuyện.');
  }
});

// ------------------------------------------------------------- self-learning

router.get('/memory', (req, res) => {
  try {
    if (!store.hasConsent(req.user.id)) {
      return res.status(403).json({ error: 'Bạn cần đồng ý điều khoản sử dụng trợ lý AI trước.', code: 'AGENT_CONSENT_REQUIRED' });
    }
    const facts = store.listFacts(req.user.id).map((item) => ({
      ...item,
      label: memory.categoryLabel(item.category),
    }));
    return res.json({ data: { facts } });
  } catch (error) {
    return sendError(res, error, 'Không thể tải bộ nhớ trợ lý AI.');
  }
});

router.delete('/memory/:id', async (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Mã thông tin không hợp lệ.' });
    await store.deleteFact(req.user.id, id);
    return res.status(204).end();
  } catch (error) {
    return sendError(res, error, 'Không thể xoá thông tin.');
  }
});

router.delete('/memory', async (req, res) => {
  try {
    await store.clearFacts(req.user.id);
    return res.status(204).end();
  } catch (error) {
    return sendError(res, error, 'Không thể xoá bộ nhớ trợ lý AI.');
  }
});

// ------------------------------------------------------------------- runs

/**
 * POST /api/agent/chat  body: { conversationId?, message }
 *
 * Starts a detached run and follows it over Server-Sent Events: run, status,
 * artifact, delta, message, done, error. When the client disconnects only the
 * listener is removed — the run keeps going and the exchange stays saved, so
 * the user never loses the question or the answer by closing the page.
 * Validation errors before the run starts use normal JSON status codes.
 */
router.post('/chat', async (req, res) => {
  const cfg = getAgentConfig();
  const userId = req.user.id;

  if (!cfg.enabled) return res.status(503).json({ error: 'Trợ lý AI đang tạm tắt.', code: 'AGENT_DISABLED' });
  if (!cfg.configured) return res.status(503).json({ error: 'Trợ lý AI chưa được cấu hình.', code: 'AGENT_NOT_CONFIGURED' });

  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!message) return res.status(400).json({ error: 'Vui lòng nhập câu hỏi.' });
  if (message.length > cfg.maxMessageLength) {
    return res.status(400).json({ error: `Câu hỏi tối đa ${cfg.maxMessageLength} ký tự.` });
  }

  let conversationId = null;
  if (req.body?.conversationId !== undefined && req.body?.conversationId !== null) {
    conversationId = parseId(req.body.conversationId);
    if (!conversationId) return res.status(400).json({ error: 'Mã cuộc trò chuyện không hợp lệ.' });
  }

  try {
    if (!store.hasConsent(userId)) {
      return res.status(403).json({ error: 'Bạn cần đồng ý điều khoản sử dụng trợ lý AI trước.', code: 'AGENT_CONSENT_REQUIRED' });
    }
    if (conversationId && !store.getConversationRow(userId, conversationId)) {
      return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
    }
    if (store.getUsage(userId).requests >= cfg.dailyRequestLimit) {
      return res.status(429).json({ error: 'Bạn đã dùng hết lượt hỏi trong hôm nay. Vui lòng quay lại vào ngày mai.', code: 'AGENT_DAILY_LIMIT' });
    }
  } catch (error) {
    return sendError(res, error, 'Không thể kiểm tra trạng thái trợ lý AI.');
  }

  if (runs.getActiveRunForUser(userId)) {
    return res.status(409).json({ error: 'Trợ lý đang trả lời câu hỏi trước, vui lòng chờ.', code: 'AGENT_BUSY' });
  }
  const burst = checkBurst(userId, cfg);
  if (!burst.allowed) {
    res.setHeader('Retry-After', String(burst.retryAfter));
    return res.status(429).json({ error: 'Bạn gửi quá nhiều câu hỏi, vui lòng thử lại sau ít phút.', code: 'AGENT_RATE_LIMIT' });
  }

  let run;
  try {
    run = await runs.startRun({ userId, conversationId, message, config: cfg });
  } catch (error) {
    return sendError(res, error, 'Không thể bắt đầu cuộc trò chuyện.');
  }

  startSse(res);
  writeEvent(res, 'run', { runId: run.runId, conversationId: run.conversationId });

  let closed = false;
  const listener = (event) => {
    if (closed || res.writableEnded) return;
    writeEvent(res, event.type, event.data);
    if (event.type === 'done' || event.type === 'error') {
      closed = true;
      res.end();
    }
  };
  res.on('close', () => {
    closed = true;
    runs.detach(run.runId, listener);
  });

  const attached = runs.attach(run.runId, listener);
  if (!attached || !attached.active) {
    if (!res.writableEnded) res.end();
  }
});

/**
 * GET /api/agent/chat/active
 * The run this user still has in flight (used to resume after a reload), or
 * null. Rows left 'running' by a server restart are converted to an explicit
 * error so no message can stay "running" forever.
 */
router.get('/chat/active', async (req, res) => {
  try {
    const userId = req.user.id;
    const run = runs.getActiveRunForUser(userId);
    if (run) return res.json({ data: { run: runs.serializeRun(run) } });

    const orphan = store.getActiveRunRow(userId);
    if (orphan) await store.clearStaleRunning(userId);
    return res.json({ data: { run: null } });
  } catch (error) {
    return sendError(res, error, 'Không thể kiểm tra trạng thái trả lời.');
  }
});

/**
 * GET /api/agent/chat/:runId/events
 * Resume an in-flight run: replays everything already emitted, then streams
 * live events until the run finishes. Only the owner may attach; an unknown
 * run (finished long ago or never existed) returns 404 and the client should
 * simply reload the conversation from the database.
 */
router.get('/chat/:runId/events', (req, res) => {
  const runId = parseId(req.params.runId);
  if (!runId) return res.status(400).json({ error: 'Mã lượt trả lời không hợp lệ.' });

  const existing = runs.getRun(runId);
  if (!existing || existing.userId !== req.user.id) {
    return res.status(404).json({ error: 'Không tìm thấy lượt trả lời.', code: 'RUN_NOT_FOUND' });
  }

  startSse(res);

  let closed = false;
  const listener = (event) => {
    if (closed || res.writableEnded) return;
    writeEvent(res, event.type, event.data);
    if (event.type === 'done' || event.type === 'error') {
      closed = true;
      res.end();
    }
  };
  res.on('close', () => {
    closed = true;
    runs.detach(runId, listener);
  });

  const attached = runs.attach(runId, listener);
  if (!attached) {
    if (!res.writableEnded) res.end();
    return;
  }
  if (!attached.active && !res.writableEnded) res.end();
});

/** POST /api/agent/chat/:runId/cancel — explicit "Dừng" from the UI. */
router.post('/chat/:runId/cancel', (req, res) => {
  const runId = parseId(req.params.runId);
  if (!runId) return res.status(400).json({ error: 'Mã lượt trả lời không hợp lệ.' });
  const cancelled = runs.cancelRun(req.user.id, runId);
  if (!cancelled) return res.status(404).json({ error: 'Không tìm thấy lượt trả lời đang chạy.' });
  return res.status(204).end();
});

// Test-only hook.
router._resetState = () => {
  burstBuckets.clear();
  runs._resetState();
};

module.exports = router;
