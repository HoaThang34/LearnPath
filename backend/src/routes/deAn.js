const express = require('express');
const router = express.Router();
const { getDb, queryAll, queryOne } = require('../database/db');
const { parsePagination, parseYear } = require('./queryParams');

// GET /api/de-an — both years by default; optional ?nam=2026|2027 filter.
router.get('/', async (req, res) => {
  try {
    await getDb();
    const { search } = req.query;
    const pagination = parsePagination(req.query, { defaultLimit: 100 });
    if (pagination.error) {
      return res.status(400).json({ error: pagination.error });
    }
    const year = parseYear(req.query);
    if (year.error) {
      return res.status(400).json({ error: year.error });
    }

    let sql = 'SELECT id, ma_truong, ten_truong, nam FROM de_an_tuyen_sinh WHERE 1=1';
    const params = [];

    if (search) {
      sql += ' AND (ma_truong LIKE ? OR ten_truong LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }
    if (year.nam !== undefined) {
      sql += ' AND nam = ?';
      params.push(year.nam);
    }

    sql += ' ORDER BY ten_truong, nam DESC LIMIT ? OFFSET ?';
    params.push(pagination.limit, pagination.offset);

    let countSql = 'SELECT COUNT(*) as total FROM de_an_tuyen_sinh WHERE 1=1';
    const countParams = [];
    if (search) {
      countSql += ' AND (ma_truong LIKE ? OR ten_truong LIKE ?)';
      countParams.push(`%${search}%`, `%${search}%`);
    }
    if (year.nam !== undefined) {
      countSql += ' AND nam = ?';
      countParams.push(year.nam);
    }

    const results = queryAll(sql, params);
    const totalRow = queryOne(countSql, countParams);
    res.json({ data: results, total: totalRow?.total || 0 });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/de-an/:maTruong — newest year by default; ?nam= picks one.
router.get('/:maTruong', async (req, res) => {
  try {
    await getDb();
    const year = parseYear(req.query);
    if (year.error) {
      return res.status(400).json({ error: year.error });
    }

    const result = year.nam !== undefined
      ? queryOne('SELECT * FROM de_an_tuyen_sinh WHERE ma_truong = ? AND nam = ?', [
          req.params.maTruong,
          year.nam,
        ])
      : queryOne(
          'SELECT * FROM de_an_tuyen_sinh WHERE ma_truong = ? ORDER BY nam DESC, id DESC LIMIT 1',
          [req.params.maTruong]
        );

    if (!result) {
      return res.status(404).json({ error: 'Khong tim thay truong' });
    }

    res.json({ data: result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
