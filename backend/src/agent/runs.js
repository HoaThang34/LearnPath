'use strict';

/**
 * Detached agent runs.
 *
 * A run owns its own lifetime: it persists the exchange to the database, calls
 * the model with its own timeout, and keeps going even when every HTTP client
 * disconnects. SSE connections are only listeners attached with `attach()`, so
 * closing the page never cancels a turn, and reopening the page can replay what
 * already happened (`run.events`) plus receive the rest live.
 */

const { getAgentConfig } = require('./config');
const { runAgentTurn } = require('./loop');
const memory = require('./memory');
const store = require('./store');

const EVENT_LOG_LIMIT = 1000;
const FLUSH_INTERVAL_MS = 400;
// Finished runs stay attachable for a while so a client that reconnects right
// after the answer completed still receives the terminal events.
const RUN_RETENTION_MS = 5 * 60 * 1000;

const runsById = new Map(); // runId (assistant message id) -> run
const runIdByUser = new Map(); // userId -> runId (one run per user, like the old guard)
const runIdByConversation = new Map(); // conversationId -> runId

let seqCounter = 0;

function makeRun({ runId, userId, conversationId }) {
  return {
    runId,
    userId,
    conversationId,
    status: 'running', // running | done | error
    statusText: '',
    content: '',
    artifacts: [],
    trace: [],
    events: [],
    listeners: new Set(),
    startedAt: Date.now(),
    controller: new AbortController(),
    flushTimer: null,
    finished: false,
    cancelled: false,
    timedOut: false,
  };
}

function emit(run, type, data) {
  const event = { seq: ++seqCounter, type, data };
  run.events.push(event);
  if (run.events.length > EVENT_LOG_LIMIT) {
    run.events.splice(0, run.events.length - EVENT_LOG_LIMIT);
  }
  for (const listener of [...run.listeners]) {
    try {
      listener(event);
    } catch (error) {
      console.error('[agent] Run listener failed:', error.message);
      run.listeners.delete(listener);
    }
  }
  return event;
}

async function flush(run) {
  if (run.finished) return;
  try {
    await store.updateAssistantMessage(run.runId, {
      content: run.content,
      artifacts: run.artifacts,
      trace: run.trace,
    });
  } catch (error) {
    console.error('[agent] Failed to flush run progress:', error.message);
  }
}

/** Throttle partial writes so a long answer does not hammer the auth DB. */
function scheduleFlush(run) {
  if (run.finished || run.flushTimer) return;
  run.flushTimer = setTimeout(() => {
    run.flushTimer = null;
    flush(run);
  }, FLUSH_INTERVAL_MS);
  if (typeof run.flushTimer.unref === 'function') run.flushTimer.unref();
}

function cleanup(run) {
  if (run.flushTimer) {
    clearTimeout(run.flushTimer);
    run.flushTimer = null;
  }
  if (runIdByUser.get(run.userId) === run.runId) runIdByUser.delete(run.userId);
  if (runIdByConversation.get(run.conversationId) === run.runId) {
    runIdByConversation.delete(run.conversationId);
  }
  const drop = setTimeout(() => runsById.delete(run.runId), RUN_RETENTION_MS);
  if (typeof drop.unref === 'function') drop.unref();
}

function finishRun(run, status, data) {
  if (run.finished) return;
  run.status = status;
  run.finished = true;
  if (run.flushTimer) {
    clearTimeout(run.flushTimer);
    run.flushTimer = null;
  }
  emit(run, status === 'done' ? 'done' : 'error', data);
  cleanup(run);
}

function failureMessage(run, error) {
  if (run.cancelled) return 'Bạn đã dừng trả lời.';
  if (run.timedOut) return 'Trợ lý AI phản hồi quá lâu, vui lòng thử lại.';
  if (error && error.name === 'AgentUpstreamError') return error.message;
  if (error && error.name === 'AbortError') return 'Trợ lý AI phản hồi quá lâu, vui lòng thử lại.';
  console.error('[agent] Chat turn failed:', error);
  return 'Đã xảy ra lỗi khi trợ lý AI xử lý câu hỏi.';
}

async function execute(run, { message, history, facts, cfg }) {
  if (run.cancelled) {
    const content = '⚠️ **Đã dừng:** Bạn đã dừng trả lời.';
    await store
      .failExchange({ assistantMessageId: run.runId, userId: run.userId, content })
      .catch((error) => console.error('[agent] Failed to persist cancelled run:', error.message));
    run.content = content;
    finishRun(run, 'error', { error: 'Bạn đã dừng trả lời.' });
    return;
  }

  const timeout = setTimeout(() => {
    run.timedOut = true;
    run.controller.abort();
  }, cfg.timeoutMs);
  if (typeof timeout.unref === 'function') timeout.unref();

  try {
    const result = await runAgentTurn({
      userId: run.userId,
      history,
      message,
      facts,
      signal: run.controller.signal,
      config: cfg,
      onEvent: (event) => {
        if (event.type === 'status') {
          run.statusText = event.text || '';
          if (event.tool) run.trace.push({ tool: event.tool, ok: true });
          emit(run, 'status', { text: event.text, tool: event.tool || null });
          scheduleFlush(run);
        } else if (event.type === 'artifact') {
          run.artifacts.push(event.artifact);
          emit(run, 'artifact', event.artifact);
          scheduleFlush(run);
        } else if (event.type === 'delta') {
          run.content = event.text || '';
          emit(run, 'delta', { content: run.content });
          scheduleFlush(run);
        }
      },
    });

    run.content = result.content;
    run.artifacts = result.artifacts;
    run.trace = result.trace;
    run.statusText = '';
    await flush(run);
    await store.finishExchange({
      assistantMessageId: run.runId,
      userId: run.userId,
      content: result.content,
      artifacts: result.artifacts,
      trace: result.trace,
      tokens: result.tokens,
    });
    // Kept for compatibility with clients that only render `message` + `done`.
    emit(run, 'message', { content: result.content });
    finishRun(run, 'done', {
      content: result.content,
      artifacts: result.artifacts,
      trace: result.trace,
      tokens: result.tokens,
    });

    // Self-learning runs after the user already has the answer; failures are
    // logged inside learnFromTurn and never touch this turn.
    memory
      .learnFromTurn({
        userId: run.userId,
        userMessage: message,
        assistantMessage: result.content,
        config: cfg,
      })
      .catch((error) => console.error('[agent] Failed to learn user facts:', error.message));
  } catch (error) {
    const message2 = failureMessage(run, error);
    const content = run.cancelled
      ? `⚠️ **Đã dừng:** ${message2}`
      : `⚠️ **Lỗi:** ${message2}`;
    try {
      await store.failExchange({
        assistantMessageId: run.runId,
        userId: run.userId,
        content,
      });
    } catch (persistError) {
      console.error('[agent] Failed to persist failed run:', persistError.message);
    }
    run.content = content;
    run.statusText = '';
    finishRun(run, 'error', { error: message2 });
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Persist the exchange and start the turn in the background. Returns the run
 * immediately; attach to it to receive events.
 */
async function startRun({ userId, conversationId, message, config } = {}) {
  const cfg = config || getAgentConfig();
  // History must be read before the new exchange is written to avoid echoing
  // the current user message twice.
  const history = conversationId ? store.getHistoryForModel(conversationId, cfg.historyTurns) : [];
  const exchange = await store.startExchange({ userId, conversationId, userMessage: message });
  const run = makeRun({
    runId: exchange.assistantMessageId,
    userId,
    conversationId: exchange.conversationId,
  });
  const facts = store.listFacts(userId).map((item) => ({
    ...item,
    label: memory.categoryLabel(item.category),
  }));

  runsById.set(run.runId, run);
  runIdByUser.set(userId, run.runId);
  runIdByConversation.set(run.conversationId, run.runId);

  // Start on the next tick so the HTTP response can attach first; any event
  // emitted before that is still replayed from run.events.
  setImmediate(() => {
    execute(run, { message, history, facts, cfg }).catch((error) => {
      console.error('[agent] Run execution crashed:', error);
    });
  });

  return run;
}

/**
 * Replay the event log from `sinceSeq` and, while the run is still going,
 * register the listener for live events. Returns null when the run is unknown
 * (finished long ago or never existed), so the caller can fall back to the DB.
 */
function attach(runId, listener, sinceSeq = 0) {
  const run = runsById.get(Number(runId));
  if (!run) return null;
  for (const event of run.events) {
    if (event.seq > sinceSeq) listener(event);
  }
  if (run.status === 'running') {
    run.listeners.add(listener);
    return { run, active: true };
  }
  return { run, active: false };
}

function detach(runId, listener) {
  const run = runsById.get(Number(runId));
  if (run) run.listeners.delete(listener);
}

function getRun(runId) {
  return runsById.get(Number(runId)) || null;
}

function getActiveRunForUser(userId) {
  const runId = runIdByUser.get(userId);
  if (!runId) return null;
  const run = runsById.get(runId);
  return run && run.status === 'running' ? run : null;
}

/** Explicit stop from the UI ("Dừng"); the run ends with an error message. */
function cancelRun(userId, runId) {
  const run = runsById.get(Number(runId));
  if (!run || run.userId !== userId || run.status !== 'running') return false;
  run.cancelled = true;
  run.controller.abort();
  return true;
}

/** Stop every run of a conversation right before it is deleted. */
function cancelRunsForConversation(conversationId) {
  const runId = runIdByConversation.get(Number(conversationId));
  if (!runId) return false;
  const run = runsById.get(runId);
  if (!run || run.status !== 'running') return false;
  run.cancelled = true;
  run.controller.abort();
  return true;
}

/** Public snapshot used by GET /api/agent/chat/active and the SSE resume. */
function serializeRun(run) {
  return {
    runId: run.runId,
    conversationId: run.conversationId,
    status: run.status,
    statusText: run.statusText,
    content: run.content,
    artifacts: run.artifacts,
    trace: run.trace,
    startedAt: run.startedAt,
  };
}

// Test-only hook.
function _resetState() {
  for (const run of [...runsById.values()]) {
    run.cancelled = true;
    run.controller.abort();
    cleanup(run);
  }
  runsById.clear();
  runIdByUser.clear();
  runIdByConversation.clear();
}

module.exports = {
  startRun,
  attach,
  detach,
  getRun,
  getActiveRunForUser,
  cancelRun,
  cancelRunsForConversation,
  serializeRun,
  _resetState,
};
