import test from 'node:test'
import assert from 'node:assert/strict'

import {
  NO_DATA,
  RIASEC_ORDER,
  sourceLabel,
  formatMarkTime,
  formatDelta,
  parseCompareParam,
  buildCompareMessage,
  hollandAxes,
  mbtiPairRows,
  summaryChips,
  orderByTime,
  defaultPair,
} from '../src/lib/snapshotHelpers.js'

const HOLLAND = {
  code: 'IAS',
  groups: [
    { code: 'S', sum: 44, answered: 10, mean: 4.4 },
    { code: 'I', sum: 41, answered: 10, mean: 4.1 },
    { code: 'A', sum: 36, answered: 10, mean: 3.6 },
    { code: 'R', sum: 25, answered: 10, mean: 2.5 },
    { code: 'E', sum: 24, answered: 10, mean: 2.4 },
    { code: 'C', sum: 20, answered: 10, mean: 2.0 },
  ],
}

test('S1: snapshot sources translate to Vietnamese', () => {
  assert.equal(sourceLabel('interest_submit'), 'Nộp bài trắc nghiệm')
  assert.equal(sourceLabel('profile_update'), 'Cập nhật điểm')
  assert.equal(sourceLabel('manual'), 'Tạo thủ công')
  assert.equal(sourceLabel('weird'), 'weird')
  assert.equal(sourceLabel(null), NO_DATA)
})

test('S2: formatMarkTime renders a date and never throws', () => {
  const text = formatMarkTime(Date.UTC(2026, 11, 1, 7, 30))
  assert.equal(typeof text, 'string')
  assert.ok(text.length > 0)
  assert.equal(formatMarkTime(null), NO_DATA)
  assert.equal(formatMarkTime(undefined), NO_DATA)
})

test('S3: formatDelta uses a comma decimal and a true minus sign', () => {
  assert.equal(formatDelta(null), NO_DATA)
  assert.equal(formatDelta(undefined), NO_DATA)
  assert.equal(formatDelta(0.5, { signed: true }), '+0,5')
  assert.equal(formatDelta(-1.25, { signed: true }), '−1,3')
  assert.equal(formatDelta(0), '0,0')
  assert.equal(formatDelta(0, { signed: true }), '0,0')
  assert.equal(formatDelta(2.5, { suffix: '%' }), '2,5%')
})

test('S4: parseCompareParam accepts only a usable pair', () => {
  assert.deepEqual(parseCompareParam('12,34'), { first: 12, second: 34 })
  assert.deepEqual(parseCompareParam('12-34'), { first: 12, second: 34 })
  assert.deepEqual(parseCompareParam('12 34'), { first: 12, second: 34 })
  assert.equal(parseCompareParam('12,12'), null, 'same mark twice is not a pair')
  assert.equal(parseCompareParam('0,5'), null)
  assert.equal(parseCompareParam('-3,5'), null)
  assert.equal(parseCompareParam('12'), null)
  assert.equal(parseCompareParam('a,b'), null)
  assert.equal(parseCompareParam('1,2,3'), null)
  assert.equal(parseCompareParam(null), null)
  assert.equal(parseCompareParam(undefined), null)
  assert.equal(parseCompareParam(''), null)
})

test('S5: buildCompareMessage names both marks and forbids inventing change', () => {
  const message = buildCompareMessage(7, 9)
  assert.ok(message.includes('#7'))
  assert.ok(message.includes('#9'))
  assert.ok(/không có thay đổi/i.test(message))
  assert.ok(message.length > 0)
})

test('S6: hollandAxes reorders to the fixed RIASEC order and keeps nulls', () => {
  const axes = hollandAxes(HOLLAND)
  assert.deepEqual(
    axes.map((a) => a.code),
    RIASEC_ORDER
  )
  assert.equal(axes[0].code, 'R')
  assert.equal(axes[0].sum, 25, 'R moved from the payload position to index 0')
  assert.equal(axes[4].sum, 24)
  assert.equal(axes[4].label, 'Quản lý')

  // A missing group stays null — never coerced to 0.
  const partial = hollandAxes({ groups: [{ code: 'R', sum: null }] })
  assert.equal(partial.length, 6)
  assert.equal(partial[0].sum, null)
  assert.equal(partial[1].sum, null)

  assert.equal(hollandAxes(null).length, 6)
  assert.equal(hollandAxes(null).every((a) => a.sum === null), true)
})

test('S7: mbtiPairRows labels every axis and marks real changes', () => {
  const rows = mbtiPairRows([
    { code: 'EI', before: -6, after: 2, delta: 8, leanBefore: 'I', leanAfter: 'E', leanChanged: true },
    { code: 'TF', before: 1, after: 1, delta: 0, leanBefore: 'T', leanAfter: 'T', leanChanged: false },
    { code: 'XX', before: null, after: null, delta: null, leanChanged: false },
  ])
  assert.equal(rows[0].label, 'Hướng ngoại — Hướng nội')
  assert.equal(rows[0].changed, true)
  assert.equal(rows[0].deltaText, 'Đổi chiều')
  assert.equal(rows[1].changed, false)
  assert.equal(rows[1].deltaText, '0,0')
  assert.equal(rows[2].label, 'XX', 'unknown code falls back to itself')
  assert.equal(rows[2].deltaText, NO_DATA)
  assert.equal(rows[2].afterText, NO_DATA)
})

test('S8: summaryChips reports only what changed', () => {
  assert.deepEqual(summaryChips({}), [])
  const chips = summaryChips({
    hollandChanged: true,
    mbtiChanged: false,
    scoreChanges: 2,
    targetChanges: 1,
    majorChanges: 0,
    identical: false,
  })
  assert.deepEqual(
    chips.map((c) => c.key),
    ['holland', 'scores', 'targets']
  )
  const same = summaryChips({ identical: true })
  assert.equal(same.length, 1)
  assert.equal(same[0].text, 'Không có gì thay đổi')
  assert.equal(same[0].tone, 'same')
})

test('S9: orderByTime sorts oldest first and defaultPair picks the ends', () => {
  const list = [
    { id: 3, createdAt: 300 },
    { id: 1, createdAt: 100 },
    { id: 2, createdAt: 200 },
  ]
  assert.deepEqual(
    orderByTime(list).map((s) => s.id),
    [1, 2, 3]
  )
  assert.deepEqual(defaultPair(list), { first: 1, second: 3 })
  assert.equal(defaultPair([list[0]]), null, 'one mark cannot be compared')
  assert.equal(defaultPair([]), null)
})
