import test from 'node:test'
import assert from 'node:assert/strict'

import { groupSchoolsByCode, pickDefaultYear } from '../src/lib/deAnHelpers.js'

test('groupSchoolsByCode merges year rows into one school entry', () => {
  const rows = [
    { ma_truong: 'BKA', ten_truong: 'Đại học Bách khoa Hà Nội', nam: 2026 },
    { ma_truong: 'BKA', ten_truong: 'Đại học Bách khoa Hà Nội', nam: 2027 },
    { ma_truong: 'QSA', ten_truong: 'Đại học An Giang', nam: 2026 },
  ]
  const groups = groupSchoolsByCode(rows)
  assert.equal(groups.length, 2)

  const bka = groups.find((group) => group.ma_truong === 'BKA')
  assert.deepEqual(bka.years, [2027, 2026], 'newest year first')

  // Sorted by school name (vi): An Giang before Bách khoa.
  assert.deepEqual(
    groups.map((group) => group.ma_truong),
    ['QSA', 'BKA']
  )
})

test('groupSchoolsByCode tolerates missing or malformed input', () => {
  assert.deepEqual(groupSchoolsByCode(null), [])
  assert.deepEqual(groupSchoolsByCode([]), [])
  const groups = groupSchoolsByCode([
    { ma_truong: '', ten_truong: 'Không mã', nam: 2026 },
    { ma_truong: 'XAA', ten_truong: 'Trường X', nam: 'không phải năm' },
    null,
  ])
  assert.equal(groups.length, 1)
  assert.deepEqual(groups[0].years, [], 'invalid nam is dropped, not guessed')
})

test('groupSchoolsByCode keeps one chip per distinct year', () => {
  const groups = groupSchoolsByCode([
    { ma_truong: 'AAA', ten_truong: 'Trường A', nam: 2027 },
    { ma_truong: 'AAA', ten_truong: 'Trường A', nam: 2027 },
  ])
  assert.deepEqual(groups[0].years, [2027])
})

test('pickDefaultYear returns the newest year, defaulting to 2027', () => {
  assert.equal(pickDefaultYear({ years: [2026, 2027] }), 2027)
  assert.equal(pickDefaultYear({ years: [2026] }), 2026)
  assert.equal(pickDefaultYear({ years: [] }), 2027)
  assert.equal(pickDefaultYear(null), 2027)
  assert.equal(pickDefaultYear({}), 2027)
})
