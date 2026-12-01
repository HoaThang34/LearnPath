import test from 'node:test'
import assert from 'node:assert/strict'

import {
  NO_DATA,
  INDICATOR_LABELS,
  DISCLAIMERS,
  formatPercent,
  formatSigned,
  nv1Value,
  fulfillmentValue,
  yoyValue,
  dataStatusText,
  matchConfidenceText,
  buildIndicatorRows,
  buildYearSeries,
  buildIndicatorMatrix,
  chartMax,
} from '../src/lib/admissionStats.js'

const YEAR_2025 = {
  year: 2025,
  quota: 300,
  enrolledCount: 299,
  fulfillmentRate: 99.67,
  overQuota: false,
  nv1InterestRatio: null,
  nv1Status: 'NO_DATA',
  yoyEnrollmentGrowth: -9.39,
  yoyGrowthReason: null,
  cutoff: { score: 29.19, scale: 30, method: 'THPT', all: [] },
  dataStatus: 'no_nv1_data',
}

const YEAR_2024 = {
  year: 2024,
  quota: 320,
  enrolledCount: 330,
  fulfillmentRate: 103.13,
  overQuota: true,
  nv1InterestRatio: null,
  nv1Status: 'NO_DATA',
  yoyEnrollmentGrowth: null,
  yoyGrowthReason: 'thieu_nam_truoc',
  cutoff: { score: 28.53, scale: 30, method: 'THPT', all: [] },
  dataStatus: 'no_nv1_data',
}

const YEAR_2026 = {
  year: 2026,
  quota: 300,
  enrolledCount: null,
  fulfillmentRate: null,
  overQuota: false,
  nv1InterestRatio: null,
  nv1Status: 'NO_DATA',
  yoyEnrollmentGrowth: null,
  yoyGrowthReason: 'thieu_nam_hien_tai',
  cutoff: null,
  dataStatus: 'partial',
}

test('A1: fixed labels never say "độ hot"', () => {
  assert.equal(INDICATOR_LABELS.fulfillmentRate, 'Tỷ lệ thực hiện chỉ tiêu (B)')
  assert.equal(INDICATOR_LABELS.nv1InterestRatio, 'Mức quan tâm NV1 (D)')
  for (const label of Object.values(INDICATOR_LABELS)) {
    assert.ok(!/độ hot|sức nóng|độ nóng|hot/i.test(label), `label must not say "hot": ${label}`)
  }
  for (const line of DISCLAIMERS) {
    assert.ok(line.length > 0)
  }
  assert.ok(DISCLAIMERS[0].includes('không phải độ hot'))
  assert.ok(DISCLAIMERS[1].includes('Chưa có dữ liệu'))
  assert.ok(DISCLAIMERS[2].includes('không phải % đỗ'))
})

test('A2: a missing value is never rendered as 0', () => {
  assert.equal(formatPercent(null), NO_DATA)
  assert.equal(formatPercent(undefined), NO_DATA)
  assert.equal(formatPercent('abc'), NO_DATA)
  assert.equal(formatPercent(99.67), '99.7%')
  assert.equal(formatSigned(null), NO_DATA)
  assert.equal(formatSigned(0), '0.0')
  assert.equal(formatSigned(9.39, '%'), '+9.4%')
  // True minus sign, not a hyphen.
  assert.equal(formatSigned(-9.39, '%'), '−9.4%')
})

test('A3: D is null when NO_DATA even if a stray number exists', () => {
  assert.equal(nv1Value(YEAR_2025), null)
  // NO_DATA must beat any stored number — D is never inferred.
  assert.equal(nv1Value({ ...YEAR_2025, nv1InterestRatio: 4.5, nv1Status: 'NO_DATA' }), null)
  assert.equal(nv1Value({ ...YEAR_2025, nv1InterestRatio: 4.5, nv1Status: 'AVAILABLE' }), 4.5)
  assert.equal(nv1Value(null), null)
})

test('A4: over-quota B stays visible and is flagged', () => {
  assert.equal(fulfillmentValue(YEAR_2024), 103.13)
  assert.equal(fulfillmentValue(YEAR_2026), null)
  const rows = buildIndicatorRows(YEAR_2024)
  const bRow = rows.find((r) => r.key === 'fulfillmentRate')
  assert.equal(bRow.display, '103.1%')
  assert.equal(bRow.flagged, true)
  assert.equal(bRow.note, 'Vượt chỉ tiêu')
})

test('A5: G keeps its null reason so the UI can explain it', () => {
  const withReason = yoyValue(YEAR_2024)
  assert.equal(withReason.value, null)
  assert.equal(withReason.reason, 'thieu_nam_truoc')
  assert.equal(withReason.text, NO_DATA)
  const withReason2026 = yoyValue(YEAR_2026)
  assert.equal(withReason2026.reason, 'thieu_nam_hien_tai')
  const present = yoyValue(YEAR_2025)
  assert.equal(present.text, '−9.4%')
})

test('A6: data status and match confidence translate to Vietnamese', () => {
  assert.equal(dataStatusText('partial'), 'Một phần (thiếu số liệu)')
  assert.equal(dataStatusText('no_nv1_data'), 'Chưa có số liệu NV1')
  assert.equal(dataStatusText(null), NO_DATA)
  assert.equal(matchConfidenceText('exact'), 'Khớp chính xác tên chương trình')
  assert.equal(matchConfidenceText('partial'), 'Khớp tương ứng (tên gần đúng)')
  assert.equal(matchConfidenceText(null), null)
})

test('A7: the series keeps every year, sorting ascending, with nulls intact', () => {
  const series = buildYearSeries([YEAR_2026, YEAR_2024, YEAR_2025])
  assert.deepEqual(
    series.map((row) => row.year),
    [2024, 2025, 2026]
  )
  assert.equal(series[2].enrolled, null, 'a missing N stays null, never 0')
  assert.equal(series[2].quota, 300)
  assert.equal(series[0].overQuota, true)
  assert.equal(series[1].nv1, null)
  assert.equal(series[1].cutoff, 29.19)
  assert.deepEqual(buildYearSeries([]), [])
})

test('A8: chartMax covers the tallest bar and tolerates an empty chart', () => {
  const series = buildYearSeries([YEAR_2024, YEAR_2025])
  assert.ok(chartMax(series) >= 330)
  assert.equal(chartMax([]), 1)
  // A year with neither Q nor N must not divide by zero or collapse the scale.
  const allNull = buildYearSeries([{ year: 2027, quota: null, enrolledCount: null }])
  assert.equal(chartMax(allNull), 1)
})

test('A9: the indicator matrix has one row per indicator and one cell per year', () => {
  const matrix = buildIndicatorMatrix([YEAR_2024, YEAR_2025, YEAR_2026])
  assert.equal(matrix.length, 6)
  const byKey = Object.fromEntries(matrix.map((row) => [row.key, row]))
  assert.equal(byKey.quota.cells.length, 3)
  assert.equal(byKey.quota.cells.map((c) => c.year).join(','), '2024,2025,2026')
  // D row must be no-data for every year of the pilot data.
  for (const cell of byKey.nv1InterestRatio.cells) {
    assert.equal(cell.display, NO_DATA)
    assert.equal(cell.noData, true)
  }
  // B row keeps 103.1% for 2024.
  assert.equal(byKey.fulfillmentRate.cells[0].display, '103.1%')
  assert.equal(byKey.fulfillmentRate.cells[0].flagged, true)
  // 2026 has no cutoff at all.
  assert.equal(byKey.cutoff.cells[2].display, NO_DATA)
  assert.equal(byKey.cutoff.cells[2].noData, true)
})
