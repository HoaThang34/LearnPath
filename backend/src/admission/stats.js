'use strict';

// Pure formulas for the "Tình hình tuyển sinh" subsystem (plan §2.2).
//
// Every helper is side-effect free and never invents a value: missing inputs
// return `null` so the API/UI can show "Chưa có dữ liệu" instead of a guess.
//
//   B = fulfillment rate      = enrolled / quota * 100
//   D = NV1 interest ratio    = nv1 / quota            (null without nv1)
//   G = YoY enrollment growth = (N_t - N_t-1) / N_t-1 * 100
//   Δ = student score - historical cutoff
//
// Labels are fixed by the plan: B is "Tỷ lệ thực hiện chỉ tiêu", never "độ hot".

const DATA_STATUS = {
  VERIFIED: 'verified',
  PARTIAL: 'partial',
  NO_NV1: 'no_nv1_data',
};

function isPositiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isNonNegativeNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * B = N / Q * 100 (%). Keeps values above 100 % (over-quota years must stay
 * visible for review) and flags them instead of clamping.
 * Returns null when Q or N is missing/invalid.
 */
function fulfillmentRate(enrolledCount, quota) {
  if (!isPositiveNumber(quota)) return null;
  if (!isNonNegativeNumber(enrolledCount)) return null;
  const value = round((enrolledCount / quota) * 100, 2);
  return { value, overQuota: value > 100 };
}

/**
 * D = V1 / Q (ratio, not a percentage). Returns null — never a substitute
 * computed from admitted_count — when V1 or Q is missing.
 */
function nv1InterestRatio(nv1Count, quota) {
  if (!isPositiveNumber(quota)) return null;
  if (!isNonNegativeNumber(nv1Count)) return null;
  return round(nv1Count / quota, 4);
}

/**
 * G = (N_t - N_t-1) / N_t-1 * 100.
 * Returns { value: null, reason } when the previous year is missing, zero,
 * or the program is new (reason: 'thieu_nam_truoc' | 'nam_truoc_khong_nhap_hoc'
 * | 'nganh_moi').
 */
function yoyEnrollmentGrowth(currentEnrolled, previousEnrolled, { isNewProgram = false } = {}) {
  if (isNewProgram) {
    return { value: null, reason: 'nganh_moi' };
  }
  if (previousEnrolled === null || previousEnrolled === undefined || !Number.isFinite(previousEnrolled)) {
    return { value: null, reason: 'thieu_nam_truoc' };
  }
  if (previousEnrolled === 0) {
    return { value: null, reason: 'nam_truoc_khong_nhap_hoc' };
  }
  if (!isNonNegativeNumber(currentEnrolled)) {
    return { value: null, reason: 'thieu_nam_hien_tai' };
  }
  return { value: round(((currentEnrolled - previousEnrolled) / previousEnrolled) * 100, 2), reason: null };
}

/**
 * Δ = student admission score − historical cutoff. null when either side is
 * missing (never treat a missing cutoff as 0).
 */
function scoreDelta(studentScore, cutoffScore) {
  if (!Number.isFinite(studentScore) || !Number.isFinite(cutoffScore)) return null;
  return round(studentScore - cutoffScore, 2);
}

/**
 * data_status per plan §2.4:
 *   verified     — quota, enrolled and nv1 all present
 *   no_nv1_data  — quota + enrolled present, nv1 missing (show "Chưa có dữ liệu")
 *   partial      — quota or enrolled missing (e.g. a quota-only 2026 row)
 */
function determineDataStatus({ quota, enrolledCount, nv1Count }) {
  const hasQuota = isNonNegativeNumber(quota);
  const hasEnrolled = isNonNegativeNumber(enrolledCount);
  const hasNv1 = isNonNegativeNumber(nv1Count);
  if (hasQuota && hasEnrolled && hasNv1) return DATA_STATUS.VERIFIED;
  if (hasQuota && hasEnrolled) return DATA_STATUS.NO_NV1;
  return DATA_STATUS.PARTIAL;
}

/**
 * Build every stored indicator for one row, given the previous-year row of the
 * same program (may be null). Pure; the ETL stores the returned fields.
 */
function buildIndicators(row, previousRow = null) {
  const rate = fulfillmentRate(row.enrolledCount, row.quota);
  const interest = nv1InterestRatio(row.nv1Count, row.quota);
  const growth = yoyEnrollmentGrowth(row.enrolledCount, previousRow?.enrolledCount ?? null, {
    isNewProgram: Boolean(row.isNewProgram),
  });
  return {
    fulfillmentRate: rate ? rate.value : null,
    overQuota: rate ? rate.overQuota : false,
    nv1InterestRatio: interest,
    yoyEnrollmentGrowth: growth.value,
    yoyGrowthReason: growth.reason,
    isNewProgram: Boolean(row.isNewProgram),
    dataStatus: determineDataStatus(row),
  };
}

module.exports = {
  DATA_STATUS,
  fulfillmentRate,
  nv1InterestRatio,
  yoyEnrollmentGrowth,
  scoreDelta,
  determineDataStatus,
  buildIndicators,
};
