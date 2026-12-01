'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildSystemPrompt } = require('../../src/agent/prompt');

test('system prompt keeps the core Vietnamese policy rules', () => {
  const prompt = buildSystemPrompt({ now: new Date('2026-12-01T00:00:00Z') });
  assert.match(prompt, /Trợ lý LearnPath/);
  assert.match(prompt, /2026-12-01/);
  assert.match(prompt, /KHÔNG BAO GIỜ được gọi là "% đỗ"/);
  assert.match(prompt, /không suy diễn/);
});

test('admission-stats rule bans "độ hot" and inferring D', () => {
  const prompt = buildSystemPrompt();
  assert.match(prompt, /TÌNH HÌNH TUYỂN SINH/);
  assert.match(prompt, /Tỷ lệ thực hiện chỉ tiêu/);
  assert.match(prompt, /KHÔNG PHẢI là độ hot/);
  assert.match(prompt, /NO_DATA/);
  assert.match(prompt, /không suy D từ số trúng tuyển/);
});

test('snapshot rule forbids inventing progress', () => {
  const prompt = buildSystemPrompt();
  assert.match(prompt, /LỊCH SỬ & SO SÁNH/);
  assert.match(prompt, /không có thay đổi/);
  assert.match(prompt, /không bịa ra tiến bộ/);
  assert.match(prompt, /\/so-sanh-tien-trinh/);
});

test('prompt has no date drift and never leaks the provider key', () => {
  const prompt = buildSystemPrompt({ now: new Date('2026-12-01T00:00:00Z') });
  assert.match(prompt, /Hôm nay là 2026-12-01\./);
  // Facts are appended by the chat service as user context, not the system prompt.
  const key = process.env.OLLAMA_API_KEY || process.env.OPENAI_API_KEY;
  if (key) assert.ok(!prompt.includes(key));
});
