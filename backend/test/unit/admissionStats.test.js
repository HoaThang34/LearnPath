'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DATA_STATUS,
  fulfillmentRate,
  nv1InterestRatio,
  yoyEnrollmentGrowth,
  scoreDelta,
  determineDataStatus,
  buildIndicators,
} = require('../../src/admission/stats');

test('fulfillmentRate computes B = N/Q*100 and keeps over-quota values', () => {
  assert.deepEqual(fulfillmentRate(299, 300), { value: 99.67, overQuota: false });
  assert.deepEqual(fulfillmentRate(330, 320), { value: 103.13, overQuota: true });
  assert.deepEqual(fulfillmentRate(0, 100), { value: 0, overQuota: false });
});

test('fulfillmentRate returns null instead of guessing when inputs are missing', () => {
  assert.equal(fulfillmentRate(null, 300), null);
  assert.equal(fulfillmentRate(299, null), null);
  assert.equal(fulfillmentRate(299, 0), null);
  assert.equal(fulfillmentRate(-1, 300), null);
  assert.equal(fulfillmentRate(Number.NaN, 300), null);
});

test('nv1InterestRatio is D = V1/Q and never falls back to admitted_count', () => {
  assert.equal(nv1InterestRatio(600, 300), 2);
  assert.equal(nv1InterestRatio(0, 300), 0);
  // The plan forbids inferring D from A: missing V1 must stay null.
  assert.equal(nv1InterestRatio(null, 300), null);
  assert.equal(nv1InterestRatio(undefined, 300), null);
  assert.equal(nv1InterestRatio(299, null), null);
});

test('yoyEnrollmentGrowth computes G and explains every null case', () => {
  assert.deepEqual(yoyEnrollmentGrowth(300, 200), { value: 50, reason: null });
  assert.deepEqual(yoyEnrollmentGrowth(100, 200), { value: -50, reason: null });
  assert.deepEqual(yoyEnrollmentGrowth(200, 200), { value: 0, reason: null });
  // N(t-1) = 0 must not divide by zero.
  assert.deepEqual(yoyEnrollmentGrowth(50, 0), { value: null, reason: 'nam_truoc_khong_nhap_hoc' });
  assert.deepEqual(yoyEnrollmentGrowth(50, null), { value: null, reason: 'thieu_nam_truoc' });
  assert.deepEqual(yoyEnrollmentGrowth(50, undefined), { value: null, reason: 'thieu_nam_truoc' });
  assert.deepEqual(yoyEnrollmentGrowth(null, 100), { value: null, reason: 'thieu_nam_hien_tai' });
  // A new program is never compared against a non-existent previous year.
  assert.deepEqual(yoyEnrollmentGrowth(50, 0, { isNewProgram: true }), {
    value: null,
    reason: 'nganh_moi',
  });
});

test('scoreDelta returns null when either side is missing (no zero-cutoff)', () => {
  assert.equal(scoreDelta(28.5, 27.5), 1);
  assert.equal(scoreDelta(27.5, 28.5), -1);
  assert.equal(scoreDelta(null, 27.5), null);
  assert.equal(scoreDelta(28.5, null), null);
  assert.equal(scoreDelta(Number.NaN, 27.5), null);
});

test('determineDataStatus follows the plan matrix', () => {
  assert.equal(determineDataStatus({ quota: 300, enrolledCount: 299, nv1Count: 900 }), DATA_STATUS.VERIFIED);
  // V1 missing -> no_nv1_data: the UI must show "Chưa có dữ liệu", not a guess.
  assert.equal(determineDataStatus({ quota: 300, enrolledCount: 299, nv1Count: null }), DATA_STATUS.NO_NV1);
  // Quota-only year (2026) -> partial.
  assert.equal(determineDataStatus({ quota: 300, enrolledCount: null, nv1Count: null }), DATA_STATUS.PARTIAL);
  assert.equal(determineDataStatus({ quota: null, enrolledCount: null, nv1Count: null }), DATA_STATUS.PARTIAL);
});

test('buildIndicators combines B, D, G, flags and status for one row', () => {
  const current = { quota: 300, enrolledCount: 299, nv1Count: null, isNewProgram: false };
  const previous = { quota: 320, enrolledCount: 330, nv1Count: null };

  const indicators = buildIndicators(current, previous);
  assert.equal(indicators.fulfillmentRate, 99.67);
  assert.equal(indicators.overQuota, false);
  assert.equal(indicators.nv1InterestRatio, null);
  assert.equal(indicators.yoyEnrollmentGrowth, -9.39);
  assert.equal(indicators.yoyGrowthReason, null);
  assert.equal(indicators.dataStatus, DATA_STATUS.NO_NV1);

  // Over-quota year stays visible with a flag, not clamped to 100.
  const over = buildIndicators({ quota: 320, enrolledCount: 330, nv1Count: null }, null);
  assert.equal(over.fulfillmentRate, 103.13);
  assert.equal(over.overQuota, true);
  assert.equal(over.yoyEnrollmentGrowth, null);
  assert.equal(over.yoyGrowthReason, 'thieu_nam_truoc');

  // New program: G is null with reason nganh_moi even if a previous row exists.
  const fresh = buildIndicators(
    { quota: 60, enrolledCount: 55, nv1Count: null, isNewProgram: true },
    { quota: 60, enrolledCount: 60 }
  );
  assert.equal(fresh.isNewProgram, true);
  assert.equal(fresh.yoyEnrollmentGrowth, null);
  assert.equal(fresh.yoyGrowthReason, 'nganh_moi');
});

test('buildIndicators uses the previous row it is given (year-gap filtering lives in the importer)', () => {
  // scripts/import-program-stats.js only passes previousRow when
  // previous.year === row.year - 1; the helper itself is pure arithmetic.
  const indicators = buildIndicators(
    { quota: 100, enrolledCount: 90, nv1Count: null },
    { quota: 100, enrolledCount: 80 }
  );
  assert.equal(indicators.yoyEnrollmentGrowth, 12.5);
});
