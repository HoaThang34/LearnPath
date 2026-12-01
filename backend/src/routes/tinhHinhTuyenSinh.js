'use strict';

// GET /api/tinh-hinh-tuyen-sinh — "Tình hình tuyển sinh" (plan §3.1).
//
// Read-only, session-protected (mounted behind requireAuth in server.js).
// The response carries fixed Vietnamese labels so no client can rebrand B as
// "độ hot", and every missing indicator stays null with an explicit status.

const express = require('express');

const { getDb } = require('../database/db');
const { getAdmissionStats, LABELS, NV1_STATUS } = require('../admission/store');

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    await getDb();
    const result = getAdmissionStats(req.query);
    if (!result.available) {
      // Not an error: the table simply has not been imported yet.
      return res.status(200).json({
        available: false,
        reason: result.reason,
        message: result.message,
        data: null,
        labels: LABELS,
      });
    }
    return res.json({ available: true, ...result.data, labels: LABELS });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    console.error('[tinh-hinh-tuyen-sinh] Request failed:', error);
    return res.status(500).json({ error: 'Không thể tải tình hình tuyển sinh.' });
  }
});

// Metadata used by the UI and the agent tool: which indicators exist and
// what their fixed labels are. Keeps the "never say độ hot" rule in one place.
router.get('/meta', (req, res) => {
  res.json({
    labels: LABELS,
    nv1Status: NV1_STATUS,
    indicators: [
      { key: 'fulfillmentRate', formula: 'N / Q * 100', unit: 'percent', label: LABELS.fulfillmentRate },
      { key: 'nv1InterestRatio', formula: 'V1 / Q', unit: 'ratio', label: LABELS.nv1InterestRatio },
      { key: 'yoyEnrollmentGrowth', formula: '(N_t - N_t-1) / N_t-1 * 100', unit: 'percent', label: LABELS.yoyEnrollmentGrowth },
      { key: 'scoreDelta', formula: 'T_student - cutoff', unit: 'score', label: LABELS.scoreDelta },
    ],
    disclaimers: [
      'B là tỷ lệ thực hiện chỉ tiêu, không phải độ hot hay xác suất trúng tuyển.',
      'D chỉ có khi có số nguyện vọng 1; thiếu dữ liệu thì hiển thị "Chưa có dữ liệu", không suy từ số trúng tuyển.',
      'Các tỉ lệ phù hợp năng lực không phải xác suất trúng tuyển.',
    ],
  });
});

module.exports = router;
