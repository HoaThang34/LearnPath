'use strict';

const { queryAll, queryOne, runSql, lastInsertId, runAuthMutation } = require('../auth/authDb');

function httpError(statusCode, message, code) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (code) error.code = code;
  return error;
}

function parseJson(text, fallback) {
  if (!text) return fallback;
  try {
    return JSON.parse(text);
  } catch (error) {
    console.error('[agent] Corrupt JSON in chat_messages:', error.message);
    return fallback;
  }
}

function dayKey(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- consent

function hasConsent(userId) {
  return Boolean(queryOne('SELECT 1 AS ok FROM agent_consents WHERE user_id = ?', [userId]));
}

async function giveConsent(userId) {
  await runAuthMutation(() => {
    runSql(
      'INSERT INTO agent_consents (user_id, consented_at) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING',
      [userId, Date.now()]
    );
  });
}

// ------------------------------------------------------------------ usage

function getUsage(userId, now = new Date()) {
  const row = queryOne('SELECT requests, tokens FROM agent_usage WHERE user_id = ? AND day = ?', [userId, dayKey(now)]);
  return { requests: Number(row?.requests || 0), tokens: Number(row?.tokens || 0) };
}

// ---------------------------------------------------------- conversations

function serializeConversation(row) {
  return {
    id: Number(row.id),
    title: row.title,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function listConversations(userId) {
  return queryAll(
    'SELECT id, title, created_at, updated_at FROM chat_conversations WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT 100',
    [userId]
  ).map(serializeConversation);
}

function getConversationRow(userId, conversationId) {
  return queryOne(
    'SELECT id, title, created_at, updated_at FROM chat_conversations WHERE id = ? AND user_id = ?',
    [conversationId, userId]
  );
}

function getMessages(conversationId) {
  return queryAll(
    'SELECT id, role, content, artifacts_json, tool_trace_json, status, created_at FROM chat_messages WHERE conversation_id = ? ORDER BY id',
    [conversationId]
  ).map((row) => ({
    id: Number(row.id),
    role: row.role,
    content: row.content,
    artifacts: parseJson(row.artifacts_json, []),
    trace: parseJson(row.tool_trace_json, []),
    status: row.status || 'done',
    createdAt: Number(row.created_at),
  }));
}

function getConversation(userId, conversationId) {
  const row = getConversationRow(userId, conversationId);
  if (!row) throw httpError(404, 'Không tìm thấy cuộc trò chuyện.');
  return { ...serializeConversation(row), messages: getMessages(conversationId) };
}

function getHistoryForModel(conversationId, turns) {
  if (!turns) return [];
  const rows = queryAll(
    `SELECT role, content FROM chat_messages
      WHERE conversation_id = ? AND status = 'done'
      ORDER BY id DESC LIMIT ?`,
    [conversationId, turns * 2]
  );
  return rows.reverse().map((row) => ({ role: row.role, content: row.content }));
}

async function deleteConversation(userId, conversationId) {
  const row = getConversationRow(userId, conversationId);
  if (!row) throw httpError(404, 'Không tìm thấy cuộc trò chuyện.');
  await runAuthMutation(() => {
    runSql('DELETE FROM chat_messages WHERE conversation_id = ?', [conversationId]);
    runSql('DELETE FROM chat_conversations WHERE id = ? AND user_id = ?', [conversationId, userId]);
  });
}

function makeTitle(message) {
  const text = String(message).replace(/\s+/g, ' ').trim();
  return text.length > 60 ? `${text.slice(0, 57)}…` : text || 'Cuộc trò chuyện mới';
}

/**
 * Persist the start of one turn immediately: conversation (when new), the user
 * message, and an assistant placeholder with status 'running'. The run keeps
 * flushing the placeholder until finishExchange/failExchange marks it done.
 */
async function startExchange({ userId, conversationId, userMessage, now = new Date() }) {
  const ts = now.getTime();
  return runAuthMutation(() => {
    let id = conversationId;
    if (!id) {
      runSql(
        'INSERT INTO chat_conversations (user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?)',
        [userId, makeTitle(userMessage), ts, ts]
      );
      id = lastInsertId();
    } else {
      runSql('UPDATE chat_conversations SET updated_at = ? WHERE id = ? AND user_id = ?', [ts, id, userId]);
    }
    runSql(
      "INSERT INTO chat_messages (conversation_id, role, content, created_at, status) VALUES (?, ?, ?, ?, 'done')",
      [id, 'user', userMessage, ts]
    );
    runSql(
      `INSERT INTO chat_messages (conversation_id, role, content, artifacts_json, tool_trace_json, created_at, status)
       VALUES (?, ?, '', '', '', ?, 'running')`,
      [id, 'assistant', ts + 1]
    );
    return { conversationId: Number(id), assistantMessageId: Number(lastInsertId()) };
  });
}

/**
 * Throttled partial flush of a running assistant message so a returning client
 * sees the answer up to the point it reached. Missing rows (conversation
 * deleted mid-run) are ignored on purpose.
 */
async function updateAssistantMessage(assistantMessageId, { content, artifacts, trace }) {
  await runAuthMutation(() => {
    runSql(
      'UPDATE chat_messages SET content = ?, artifacts_json = ?, tool_trace_json = ? WHERE id = ?',
      [content || '', JSON.stringify(artifacts || []), JSON.stringify(trace || []), assistantMessageId]
    );
  });
}

/** Mark a running assistant message done and count usage in one transaction. */
async function finishExchange({
  assistantMessageId,
  userId,
  content,
  artifacts,
  trace,
  tokens = 0,
  now = new Date(),
}) {
  return runAuthMutation(() => {
    runSql(
      `UPDATE chat_messages SET content = ?, artifacts_json = ?, tool_trace_json = ?, status = 'done' WHERE id = ?`,
      [content || '', JSON.stringify(artifacts || []), JSON.stringify(trace || []), assistantMessageId]
    );
    runSql(
      `INSERT INTO agent_usage (user_id, day, requests, tokens) VALUES (?, ?, 1, ?)
       ON CONFLICT(user_id, day) DO UPDATE SET requests = requests + 1, tokens = tokens + excluded.tokens`,
      [userId, dayKey(now), Number(tokens) || 0]
    );
  });
}

/**
 * Mark an assistant message failed/stopped and count one request toward the
 * daily limit (prevents retry abuse), mirroring the old recordFailedRequest.
 */
async function failExchange({ assistantMessageId, userId, content, now = new Date() }) {
  return runAuthMutation(() => {
    runSql("UPDATE chat_messages SET content = ?, status = 'error' WHERE id = ?", [
      content || '',
      assistantMessageId,
    ]);
    runSql(
      `INSERT INTO agent_usage (user_id, day, requests, tokens) VALUES (?, ?, 1, 0)
       ON CONFLICT(user_id, day) DO UPDATE SET requests = requests + 1`,
      [userId, dayKey(now)]
    );
  });
}

/**
 * Newest assistant message still marked running for this user. Used to detect
 * runs orphaned by a server restart (no live run exists for the row).
 */
function getActiveRunRow(userId) {
  return queryOne(
    `SELECT m.id, m.conversation_id
       FROM chat_messages m
       JOIN chat_conversations c ON c.id = m.conversation_id
      WHERE c.user_id = ? AND m.role = 'assistant' AND m.status = 'running'
      ORDER BY m.id DESC LIMIT 1`,
    [userId]
  );
}

/**
 * Convert orphaned 'running' rows (server died mid-run) into an explicit error
 * so the UI never shows a message that will keep "running" forever.
 */
async function clearStaleRunning(userId, message = 'Máy chủ gặp sự cố giữa chừng, chưa lưu được câu trả lời.') {
  const rows = queryAll(
    `SELECT m.id
       FROM chat_messages m
       JOIN chat_conversations c ON c.id = m.conversation_id
      WHERE c.user_id = ? AND m.role = 'assistant' AND m.status = 'running'`,
    [userId]
  );
  if (!rows.length) return 0;
  await runAuthMutation(() => {
    for (const row of rows) {
      runSql("UPDATE chat_messages SET content = ?, status = 'error' WHERE id = ?", [
        `⚠️ **Lỗi:** ${message}`,
        row.id,
      ]);
    }
  });
  return rows.length;
}

// ---------------------------------------------------------- memory facts

const FACT_LIMIT_PER_USER = 60;

function serializeFact(row) {
  return {
    id: Number(row.id),
    category: row.category,
    fact: row.fact,
    source: row.source,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function listFacts(userId, limit = FACT_LIMIT_PER_USER) {
  return queryAll(
    'SELECT id, category, fact, source, created_at, updated_at FROM agent_user_facts WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?',
    [userId, limit]
  ).map(serializeFact);
}

/**
 * Insert new facts and refresh the timestamp of duplicates (same category and
 * text). Prunes everything beyond FACT_LIMIT_PER_USER, oldest first.
 */
async function upsertFacts(userId, facts, now = new Date()) {
  if (!facts.length) return 0;
  const ts = now.getTime();
  await runAuthMutation(() => {
    for (const item of facts) {
      runSql(
        `INSERT INTO agent_user_facts (user_id, category, fact, source, created_at, updated_at)
         VALUES (?, ?, ?, 'chat', ?, ?)
         ON CONFLICT(user_id, category, fact) DO UPDATE SET updated_at = excluded.updated_at`,
        [userId, item.category, item.fact, ts, ts]
      );
    }
    runSql(
      `DELETE FROM agent_user_facts
        WHERE user_id = ?
          AND id NOT IN (
            SELECT id FROM agent_user_facts WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?
          )`,
      [userId, userId, FACT_LIMIT_PER_USER]
    );
  });
  return facts.length;
}

async function deleteFact(userId, factId) {
  const row = queryOne('SELECT id FROM agent_user_facts WHERE id = ? AND user_id = ?', [factId, userId]);
  if (!row) throw httpError(404, 'Không tìm thấy thông tin này.');
  await runAuthMutation(() => {
    runSql('DELETE FROM agent_user_facts WHERE id = ? AND user_id = ?', [factId, userId]);
  });
}

async function clearFacts(userId) {
  await runAuthMutation(() => {
    runSql('DELETE FROM agent_user_facts WHERE user_id = ?', [userId]);
  });
}

module.exports = {
  httpError,
  hasConsent,
  giveConsent,
  getUsage,
  listConversations,
  getConversation,
  getConversationRow,
  getMessages,
  getHistoryForModel,
  deleteConversation,
  startExchange,
  updateAssistantMessage,
  finishExchange,
  failExchange,
  getActiveRunRow,
  clearStaleRunning,
  listFacts,
  upsertFacts,
  deleteFact,
  clearFacts,
  makeTitle,
};
