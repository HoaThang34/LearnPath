'use strict';

// /api/snapshots — longitudinal assessment snapshots (plan §3.2).
//
// All handlers are owner-scoped: every store call takes `req.user.id`, so a
// guessed snapshot id still returns 404 for another user.

const express = require('express');

const {
  captureSnapshot,
  listSnapshots,
  getSnapshot,
  compareSnapshots,
  SNAPSHOT_SOURCES,
} = require('../snapshot/store');

const router = express.Router();

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function parsePaging(query) {
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    const error = new Error('limit phải là số nguyên từ 1 đến 100.');
    error.statusCode = 400;
    return { error };
  }
  if (!Number.isInteger(offset) || offset < 0) {
    const error = new Error('offset phải là số nguyên không âm.');
    error.statusCode = 400;
    return { error };
  }
  return { limit, offset };
}

// GET /api/snapshots — newest-first list for the signed-in user.
router.get('/', (req, res) => {
  try {
    const paging = parsePaging(req.query);
    if (paging.error) return res.status(400).json({ error: paging.error.message });
    const result = listSnapshots(req.user.id, paging);
    return res.json(result);
  } catch (error) {
    console.error('[snapshots] list failed:', error);
    return res.status(500).json({ error: 'Không thể tải danh sách mốc thời gian.' });
  }
});

// GET /api/snapshots/compare?first=1&second=2 — structured diff of two marks.
router.get('/compare', (req, res) => {
  try {
    const first = parseId(req.query.first);
    const second = parseId(req.query.second);
    if (!first || !second) {
      return res.status(400).json({ error: 'Cần hai mã mốc thời gian hợp lệ (first, second).' });
    }
    if (first === second) {
      return res.status(400).json({ error: 'Hai mốc thời gian phải khác nhau.' });
    }
    const comparison = compareSnapshots(req.user.id, first, second);
    if (!comparison) {
      return res.status(404).json({ error: 'Không tìm thấy một trong hai mốc thời gian.' });
    }
    return res.json(comparison);
  } catch (error) {
    console.error('[snapshots] compare failed:', error);
    return res.status(500).json({ error: 'Không thể so sánh hai mốc thời gian.' });
  }
});

// POST /api/snapshots — manual capture. Also used by the AI Agent to record
// an on-demand mark when the user asks for one.
router.post('/', async (req, res) => {
  try {
    const source = req.body && req.body.source ? String(req.body.source) : 'manual';
    if (!SNAPSHOT_SOURCES.includes(source)) {
      return res.status(400).json({
        error: `Loại snapshot không hợp lệ. Chỉ chấp nhận: ${SNAPSHOT_SOURCES.join(', ')}.`,
      });
    }
    const attemptId = req.body && req.body.attemptId !== undefined ? req.body.attemptId : null;
    const result = await captureSnapshot(req.user.id, source, { attemptId });
    return res.status(result.created ? 201 : 200).json(result);
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
    console.error('[snapshots] capture failed:', error);
    return res.status(500).json({ error: 'Không thể tạo mốc thời gian mới.' });
  }
});

// GET /api/snapshots/:id — full detail including major fit rows.
router.get('/:id', (req, res) => {
  try {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Mã mốc thời gian không hợp lệ.' });
    const detail = getSnapshot(req.user.id, id);
    if (!detail) return res.status(404).json({ error: 'Không tìm thấy mốc thời gian.' });
    return res.json(detail);
  } catch (error) {
    console.error('[snapshots] get failed:', error);
    return res.status(500).json({ error: 'Không thể tải chi tiết mốc thời gian.' });
  }
});

module.exports = router;
