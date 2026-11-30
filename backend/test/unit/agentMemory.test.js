'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseFacts, categoryLabel, CATEGORY_LABELS } = require('../../src/agent/memory');

function withoutNoise(fn) {
  const original = console.error;
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.error = original;
  }
}

test('M1: parses a valid extraction payload into fact records', () => {
  const facts = parseFacts(
    JSON.stringify({
      facts: [
        { category: 'nganh_quan_tam', fact: 'Muốn học Công nghệ thông tin' },
        { category: 'khu_vuc', fact: 'Ưu tiên trường ở Hà Nội' },
      ],
    })
  );
  assert.equal(facts.length, 2);
  assert.deepEqual(facts[0], { category: 'nganh_quan_tam', fact: 'Muốn học Công nghệ thông tin' });
});

test('M2: invalid JSON yields [] instead of throwing', () => {
  const facts = withoutNoise(() => parseFacts('Chào bạn! Mình là Trợ lý LearnPath.'));
  assert.deepEqual(facts, []);
  assert.deepEqual(withoutNoise(() => parseFacts(null)), []);
});

test('M3: unknown categories fall back to khac and short facts are dropped', () => {
  const facts = parseFacts({
    facts: [
      { category: 'sai_het', fact: 'Một sự kiện hợp lệ' },
      { category: 'hoc_luc', fact: 'ok' }, // shorter than 4 chars after trim
      { fact: 'Không có category cũng được' },
      'not-an-object',
      null,
    ],
  });
  assert.equal(facts.length, 2);
  assert.equal(facts[0].category, 'khac');
  assert.equal(facts[1].category, 'khac');
  assert.equal(facts[1].fact, 'Không có category cũng được');
});

test('M4: duplicates are ignored, including against existing facts', () => {
  const facts = parseFacts(
    {
      facts: [
        { category: 'nganh_quan_tam', fact: 'Muốn học Công nghệ thông tin' },
        { category: 'nganh_quan_tam', fact: 'muốn học công nghệ thông tin!!!' },
        { category: 'khu_vuc', fact: 'Muốn học Công nghệ thông tin' },
      ],
    },
    [{ category: 'nganh_quan_tam', fact: 'muốn học công nghệ thông tin' }]
  );
  assert.equal(facts.length, 0);
});

test('M5: at most 6 facts per turn, each truncated to 160 characters', () => {
  const items = Array.from({ length: 10 }, (_, index) => ({
    category: 'khac',
    fact: `Sự kiện số ${index} ${'x'.repeat(200)}`,
  }));
  const facts = parseFacts({ facts: items });
  assert.equal(facts.length, 6);
  for (const fact of facts) assert.ok(fact.fact.length <= 160);
});

test('M6: non-array payloads yield []', () => {
  assert.deepEqual(parseFacts({ facts: 'not-an-array' }), []);
  assert.deepEqual(parseFacts({ unexpected: [] }), []);
  assert.deepEqual(parseFacts([1, 2, 3]), []);
});

test('M7: every category has a Vietnamese label', () => {
  for (const category of Object.keys(CATEGORY_LABELS)) {
    assert.equal(typeof categoryLabel(category), 'string');
    assert.ok(categoryLabel(category).length > 0);
  }
  assert.equal(categoryLabel('unknown_category'), CATEGORY_LABELS.khac);
});
