// Pure helpers for the "Tình hình tuyển sinh" panel (plan D5–D8, F4).
//
// Hard rules encoded here (they must never drift into the UI layer):
// - B is labelled "Tỷ lệ thực hiện chỉ tiêu" — never "độ hot"/"sức nóng".
// - D (NV1 interest) is null → "Chưa có dữ liệu". It is NEVER derived from
//   quota or admitted counts; `nv1Status === 'NO_DATA'` wins over any number.
// - G (year-over-year growth) keeps its null reason so the UI can explain why.
// - Missing values render as "Chưa có dữ liệu", never as 0.

export const NO_DATA = 'Chưa có dữ liệu';

export const INDICATOR_LABELS = {
  quota: 'Chỉ tiêu (Q)',
  enrolled: 'Số nhập học (N)',
  fulfillmentRate: 'Tỷ lệ thực hiện chỉ tiêu (B)',
  nv1InterestRatio: 'Mức quan tâm NV1 (D)',
  yoyEnrollmentGrowth: 'Xu hướng nhập học (G)',
  cutoff: 'Điểm chuẩn',
};

export const DATA_STATUS_TEXT = {
  complete: 'Đầy đủ',
  partial: 'Một phần (thiếu số liệu)',
  no_nv1_data: 'Chưa có số liệu NV1',
  quota_only: 'Chỉ có chỉ tiêu',
};

export const MATCH_CONFIDENCE_TEXT = {
  exact: 'Khớp chính xác tên chương trình',
  standard: 'Khớp tên ngành chuẩn của Bộ',
  partial: 'Khớp tương ứng (tên gần đúng)',
};

/** "103.1%" / "Chưa có dữ liệu" — never 0 for a missing value. */
export function formatPercent(value, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return NO_DATA;
  const num = Number(value);
  return `${num.toFixed(digits)}%`;
}

/** Signed delta with the true minus sign, or the no-data text. */
export function formatSigned(value, suffix = '') {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return NO_DATA;
  const num = Number(value);
  const body = `${Math.abs(num).toFixed(1)}${suffix}`;
  if (num === 0) return `0.0${suffix}`;
  return num > 0 ? `+${body}` : `−${body}`;
}

/** D for one year row: NO_DATA always beats a stray number. */
export function nv1Value(yearRow) {
  if (!yearRow || yearRow.nv1Status === 'NO_DATA') return null;
  return yearRow.nv1InterestRatio ?? null;
}

/** B for one year row (already a percent as stored). */
export function fulfillmentValue(yearRow) {
  if (!yearRow) return null;
  return yearRow.fulfillmentRate ?? null;
}

/**
 * G with its explanation when null. Returns `{ text, reason }` so the panel
 * can show "Chưa có dữ liệu (thiếu năm trước)" instead of a bare dash.
 */
export function yoyValue(yearRow) {
  if (!yearRow) return { text: NO_DATA, reason: null, value: null };
  const value = yearRow.yoyEnrollmentGrowth ?? null;
  return {
    value,
    reason: yearRow.yoyGrowthReason || null,
    text: value === null ? NO_DATA : formatSigned(value, '%'),
  };
}

export function dataStatusText(status) {
  return DATA_STATUS_TEXT[status] || status || NO_DATA;
}

export function matchConfidenceText(confidence) {
  return confidence ? MATCH_CONFIDENCE_TEXT[confidence] || confidence : null;
}

/** Rows for the indicator table of one year, in fixed order. */
export function buildIndicatorRows(yearRow) {
  if (!yearRow) return [];
  const yoy = yoyValue(yearRow);
  return [
    {
      key: 'quota',
      label: INDICATOR_LABELS.quota,
      value: yearRow.quota ?? null,
      display: yearRow.quota ?? NO_DATA,
      noData: (yearRow.quota ?? null) === null,
    },
    {
      key: 'enrolled',
      label: INDICATOR_LABELS.enrolled,
      value: yearRow.enrolledCount ?? null,
      display: yearRow.enrolledCount ?? NO_DATA,
      noData: (yearRow.enrolledCount ?? null) === null,
    },
    {
      key: 'fulfillmentRate',
      label: INDICATOR_LABELS.fulfillmentRate,
      value: fulfillmentValue(yearRow),
      display: formatPercent(fulfillmentValue(yearRow)),
      noData: fulfillmentValue(yearRow) === null,
      flagged: Boolean(yearRow.overQuota),
      note: yearRow.overQuota ? 'Vượt chỉ tiêu' : null,
    },
    {
      key: 'nv1InterestRatio',
      label: INDICATOR_LABELS.nv1InterestRatio,
      value: nv1Value(yearRow),
      display: nv1Value(yearRow) === null ? NO_DATA : String(nv1Value(yearRow)),
      noData: nv1Value(yearRow) === null,
    },
    {
      key: 'yoyEnrollmentGrowth',
      label: INDICATOR_LABELS.yoyEnrollmentGrowth,
      value: yoy.value,
      display: yoy.value === null && yoy.reason ? `${NO_DATA} (${yoy.reason})` : yoy.text,
      noData: yoy.value === null,
    },
    {
      key: 'cutoff',
      label: INDICATOR_LABELS.cutoff,
      value: yearRow.cutoff ? yearRow.cutoff.score : null,
      display: yearRow.cutoff
        ? `${yearRow.cutoff.score}${yearRow.cutoff.method ? ` (${yearRow.cutoff.method})` : ''}`
        : NO_DATA,
      noData: !yearRow.cutoff,
    },
  ];
}

/**
 * Series for the 3-year chart: bars = Q, line = N. Years missing either side
 * stay in the series (so the axis keeps its years) but carry nulls, which the
 * chart draws as an empty bar / broken line — never as zero.
 */
export function buildYearSeries(years = []) {
  return [...years]
    .sort((a, b) => a.year - b.year)
    .map((row) => ({
      year: row.year,
      quota: row.quota ?? null,
      enrolled: row.enrolledCount ?? null,
      fulfillmentRate: fulfillmentValue(row),
      nv1: nv1Value(row),
      yoy: row.yoyEnrollmentGrowth ?? null,
      cutoff: row.cutoff ? row.cutoff.score : null,
      overQuota: Boolean(row.overQuota),
      dataStatus: row.dataStatus || null,
    }));
}

/** Highest bar the y-axis must cover (at least 1 so an all-null chart works). */
export function chartMax(series = []) {
  const values = series.flatMap((row) => [row.quota, row.enrolled]).filter((v) => v !== null);
  if (!values.length) return 1;
  return Math.max(...values) * 1.15;
}

/**
 * The fixed disclaimers the panel must always show. Sourced from the API
 * (`/meta`) when available; this constant is the offline fallback so the
 * wording can never be lost client-side.
 */
export const DISCLAIMERS = [
  'B là tỷ lệ thực hiện chỉ tiêu (N/Q), không phải độ hot hay xác suất trúng tuyển.',
  'D thiếu số liệu nguyện vọng 1 thì hiển thị "Chưa có dữ liệu" — không suy từ số trúng tuyển.',
  'Tỉ lệ phù hợp là mức đáp ứng yêu cầu của ngành, không phải % đỗ.',
];

export const MATRIX_KEYS = [
  'quota',
  'enrolled',
  'fulfillmentRate',
  'nv1InterestRatio',
  'yoyEnrollmentGrowth',
  'cutoff',
];

/**
 * Indicator × year matrix for the panel table: one row per indicator, one
 * cell per year. Every cell carries `display` already no-data-safe, so the
 * component never formats values itself.
 */
export function buildIndicatorMatrix(years = []) {
  const sorted = [...years].sort((a, b) => a.year - b.year);
  return MATRIX_KEYS.map((key) => {
    const label = INDICATOR_LABELS[key];
    const cells = sorted.map((yearRow) => {
      const row = buildIndicatorRows(yearRow).find((r) => r.key === key);
      return {
        year: yearRow.year,
        display: row ? row.display : NO_DATA,
        noData: row ? Boolean(row.noData) : true,
        flagged: row ? Boolean(row.flagged) : false,
        note: row ? row.note || null : null,
      };
    });
    return { key, label, cells };
  });
}
