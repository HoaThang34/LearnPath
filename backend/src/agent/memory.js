'use strict';

const { getAgentConfig } = require('./config');
const { ollamaChat } = require('./ollama');
const store = require('./store');

// One source of truth for fact categories; the API sends the label with each
// fact so the UI never hardcodes business values.
const CATEGORY_LABELS = {
  muc_tieu: 'Mục tiêu nghề nghiệp',
  nganh_quan_tam: 'Ngành quan tâm',
  khu_vuc: 'Khu vực / trường quan tâm',
  hoc_luc: 'Học lực & tổ hợp',
  so_thich: 'Sở thích',
  nguyen_vong: 'Nguyện vọng đã lưu',
  lo_ngai: 'Nỗi lo cần hỗ trợ',
  thong_tin_ca_nhan: 'Thông tin cá nhân',
  khac: 'Khác',
};

const MAX_FACTS_PER_TURN = 6;
const MAX_FACT_CHARS = 160;
const MIN_MESSAGE_CHARS = 12;

const EXTRACTION_SYSTEM_PROMPT = [
  'Bạn trích xuất thông tin cá nhân ỔN ĐỊNH mà người dùng vừa tiết lộ trong hội thoại',
  '(mục tiêu nghề nghiệp, ngành quan tâm, khu vực muốn học, học lực/tổ hợp, sở thích,',
  'nguyện vọng, nỗi lo, thông tin cá nhân như lớp/trường/quê quán…).',
  'CHỈ trích xuất thông tin do người dùng nêu ra. Không bịa, không suy diễn,',
  'không trích dữ liệu từ câu trả lời của trợ lý trừ khi người dùng xác nhận.',
  'Mỗi mục là một sự kiện ngắn gọn, trung lập, tối đa 160 ký tự, viết bằng tiếng Việt.',
  'Trả về DUY NHẤT một khối JSON đúng theo dạng:',
  '{"facts":[{"category":"muc_tieu","fact":"<mô tả ngắn>"}]}',
  `category phải là một trong: ${Object.keys(CATEGORY_LABELS).join(', ')}.`,
  'Nếu không có gì đáng để nhớ, trả về {"facts":[]}.',
].join('\n');

function categoryLabel(category) {
  return CATEGORY_LABELS[category] || CATEGORY_LABELS.khac;
}

function normalizeForCompare(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Validate the model output into safe fact records. Never throws: a broken or
 * unexpected payload simply yields an empty list so the chat turn is unaffected.
 */
function parseFacts(raw, existingFacts = []) {
  let payload = raw;
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try {
      payload = JSON.parse(cleaned);
    } catch (error) {
      console.error('[agent] Fact extraction returned invalid JSON:', error.message);
      return [];
    }
  }
  const items = Array.isArray(payload) ? payload : payload?.facts;
  if (!Array.isArray(items)) return [];

  const seen = new Set(existingFacts.map((item) => normalizeForCompare(item.fact)));
  const facts = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const category =
      typeof item.category === 'string' && Object.hasOwn(CATEGORY_LABELS, item.category)
        ? item.category
        : 'khac';
    const fact = String(item.fact || '').replace(/\s+/g, ' ').trim().slice(0, MAX_FACT_CHARS);
    if (fact.length < 4) continue;
    const key = normalizeForCompare(fact);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    facts.push({ category, fact });
    if (facts.length >= MAX_FACTS_PER_TURN) break;
  }
  return facts;
}

/** Ask the model for structured facts about the user from one finished turn. */
async function extractFacts({ userMessage, assistantMessage, existingFacts = [], chat = ollamaChat, config }) {
  const conversation = [
    `Người dùng: ${String(userMessage).slice(0, 2000)}`,
    `Trợ lý: ${String(assistantMessage || '').slice(0, 2000)}`,
  ].join('\n\n');
  const response = await chat({
    messages: [
      { role: 'system', content: EXTRACTION_SYSTEM_PROMPT },
      { role: 'user', content: conversation },
    ],
    tools: [],
    config,
  });
  return parseFacts(response?.message?.content || '', existingFacts);
}

/**
 * Self-learning hook called after a turn finishes. Runs only for a chat that
 * is long enough to hold facts, and any failure is logged — never surfaced —
 * so learning can not break the conversation it learned from.
 */
async function learnFromTurn({ userId, userMessage, assistantMessage, config } = {}) {
  const cfg = config || getAgentConfig();
  if (!cfg.memoryEnabled) return 0;
  const text = String(userMessage || '').trim();
  if (text.length < MIN_MESSAGE_CHARS) return 0;
  try {
    const existingFacts = store.listFacts(userId);
    const facts = await extractFacts({
      userMessage: text,
      assistantMessage,
      existingFacts,
      config: cfg,
    });
    if (!facts.length) return 0;
    await store.upsertFacts(userId, facts);
    return facts.length;
  } catch (error) {
    console.error('[agent] Failed to learn user facts:', error.message);
    return 0;
  }
}

module.exports = {
  CATEGORY_LABELS,
  categoryLabel,
  parseFacts,
  extractFacts,
  learnFromTurn,
};
