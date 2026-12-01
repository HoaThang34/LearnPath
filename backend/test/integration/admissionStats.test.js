'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:5173';
process.env.LEARNPATH_AUTH_DB_PATH = path.join(
  os.tmpdir(),
  `learnpath-admission-stats-auth-${process.pid}-${Date.now()}.db`
);
process.env.LEARNPATH_DB_PATH = path.join(
  os.tmpdir(),
  `learnpath-admission-stats-main-${process.pid}-${Date.now()}.db`
);

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const initSqlJs = require('sql.js');

const authRoutes = require('../../src/routes/auth');
const statsRoutes = require('../../src/routes/tinhHinhTuyenSinh');
const { requireAuth, requirePasswordChanged } = require('../../src/auth/session');
const { getDb, queryOne, runSql } = require('../../src/database/db');
const { getAuthDb } = require('../../src/auth/authDb');
const { ensureProgramStatsSchema } = require('../../src/database/programStatsSchema');
const { hasStatsTable, resetTableCheckCache, getAdmissionStats } = require('../../src/admission/store');

const AUTH_DB_PATH = process.env.LEARNPATH_AUTH_DB_PATH;
const MAIN_DB_PATH = process.env.LEARNPATH_DB_PATH;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));
app.use('/api/auth', authRoutes);
app.use('/api/tinh-hinh-tuyen-sinh', requireAuth, requirePasswordChanged, statsRoutes);
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  return res.status(500).json({ error: 'Đã xảy ra lỗi máy chủ.' });
});

let server;
let baseUrl;

function readCookie(response, name = 'lp_session') {
  const headers =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  for (const header of headers) {
    const pair = header.split(';')[0];
    const separator = pair.indexOf('=');
    if (separator === -1) continue;
    if (pair.slice(0, separator).trim() !== name) continue;
    return pair.slice(separator + 1).trim();
  }
  return null;
}

async function request(pathname, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body;
  if (options.body !== undefined) {
    body = JSON.stringify(options.body);
    headers['Content-Type'] = 'application/json';
  }
  if (options.cookie) headers.Cookie = `lp_session=${options.cookie}`;
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: options.method || 'GET',
    headers,
    body,
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (error) {
      data = text;
    }
  }
  return { response, data };
}

async function register(username) {
  const { response, data } = await request('/api/auth/register', {
    method: 'POST',
    body: { username, password: 'MatKhau123', passwordConfirm: 'MatKhau123' },
  });
  assert.equal(response.status, 201, JSON.stringify(data));
  return readCookie(response);
}

function seedRow(overrides) {
  const row = {
    ma_truong: 'BKA',
    program_name: 'CNTT: Khoa học Máy tính',
    program_key: 'BKA|CNTT: Khoa học Máy tính',
    program_code: 'IT1',
    standard_major_code: '7480201',
    standard_major_name: 'Khoa học máy tính',
    year: 2025,
    admission_round: 'dai_hoc_chinh_quy',
    quota: 300,
    admitted_count: 305,
    confirmed_count: null,
    enrolled_count: 299,
    nv1_count: null,
    cutoff_score: 29.19,
    cutoff_scale: 30,
    cutoff_method: 'THPT',
    cutoff_scores_json: JSON.stringify([
      { method: 'THPT', score: 29.19, scale: 30 },
      { method: 'DGTD', score: 79.5, scale: 100 },
    ]),
    fulfillment_rate: 99.67,
    nv1_interest_ratio: null,
    yoy_enrollment_growth: -9.39,
    yoy_growth_reason: null,
    over_quota: 0,
    is_new_program: 0,
    data_status: 'no_nv1_data',
    source_type: 'school_published',
    source_name: 'Thông tin tuyển sinh ĐH chính quy 2026 – ĐHBK Hà Nội',
    source_url: null,
    imported_at: Date.now(),
    ...overrides,
  };
  const columns = Object.keys(row);
  runSql(
    `INSERT INTO program_admission_stats (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    columns.map((c) => row[c])
  );
}

test('tinh-hinh-tuyen-sinh API integration', async (t) => {
  t.before(async () => {
    await getAuthDb();
    // Create an empty admission DB (schema-only) — never the real learnpath.db.
    const db = await getDb({ createIfMissing: true });
    ensureProgramStatsSchema(db);
    db.run('CREATE TABLE IF NOT EXISTS truong (ma_truong TEXT PRIMARY KEY, ten_truong TEXT)');
    const { saveDb } = require('../../src/database/db');
    saveDb();
    runSql('INSERT INTO truong (ma_truong, ten_truong) VALUES (?, ?)', [
      'BKA',
      'Đại Học Bách Khoa Hà Nội',
    ]);
    seedRow({});
    seedRow({
      year: 2024,
      quota: 320,
      enrolled_count: 330,
      admitted_count: 335,
      cutoff_score: 28.53,
      fulfillment_rate: 103.13,
      over_quota: 1,
      yoy_enrollment_growth: null,
      yoy_growth_reason: 'thieu_nam_truoc',
    });
    seedRow({
      year: 2026,
      quota: 300,
      enrolled_count: null,
      admitted_count: null,
      cutoff_score: null,
      cutoff_scale: null,
      cutoff_method: null,
      cutoff_scores_json: '[]',
      fulfillment_rate: null,
      yoy_enrollment_growth: null,
      yoy_growth_reason: 'thieu_nam_hien_tai',
      data_status: 'partial',
    });
    resetTableCheckCache();
    server = app.listen(0);
    await once(server, 'listening');
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  t.after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(AUTH_DB_PATH, { force: true });
    fs.rmSync(MAIN_DB_PATH, { force: true });
    for (const name of fs.readdirSync(os.tmpdir())) {
      if (
        name.startsWith(path.basename(MAIN_DB_PATH)) ||
        name.startsWith(path.basename(AUTH_DB_PATH))
      ) {
        if (name.endsWith('.tmp') || name.endsWith('.previous')) {
          fs.rmSync(path.join(os.tmpdir(), name), { force: true });
        }
      }
    }
  });

  await t.test('requires a session', async () => {
    const { response } = await request('/api/tinh-hinh-tuyen-sinh');
    assert.equal(response.status, 401);
  });

  const suffix = Date.now();
  const cookie = await register(`stats_${suffix}`);

  await t.test('returns all programs of a school with 3 years', async () => {
    const { response, data } = await request('/api/tinh-hinh-tuyen-sinh?ma_truong=BKA', {
      cookie,
    });
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.available, true);
    assert.equal(data.school.tenTruong, 'Đại Học Bách Khoa Hà Nội');
    assert.equal(data.programs.length, 1);
    const years = data.programs[0].years;
    assert.deepEqual(
      years.map((y) => y.year),
      [2024, 2025, 2026]
    );
    assert.equal(data.totals.length, 3);
    assert.equal(data.labels.fulfillmentRate, 'Tỷ lệ thực hiện chỉ tiêu');
  });

  await t.test('keeps over-quota B visible and flags it', async () => {
    const { data } = await request('/api/tinh-hinh-tuyen-sinh?ma_truong=BKA&year=2024', {
      cookie,
    });
    const year = data.programs[0].years[0];
    assert.equal(year.fulfillmentRate, 103.13);
    assert.equal(year.overQuota, true);
  });

  await t.test('never invents D: missing NV1 stays NO_DATA', async () => {
    const { data } = await request('/api/tinh-hinh-tuyen-sinh?ma_truong=BKA', { cookie });
    for (const program of data.programs) {
      for (const year of program.years) {
        assert.equal(year.nv1InterestRatio, null);
        assert.equal(year.nv1Status, 'NO_DATA');
      }
    }
  });

  await t.test('quota-only 2026 row is partial with no B', async () => {
    const { data } = await request('/api/tinh-hinh-tuyen-sinh?ma_truong=BKA&year=2026', {
      cookie,
    });
    const year = data.programs[0].years[0];
    assert.equal(year.dataStatus, 'partial');
    assert.equal(year.fulfillmentRate, null);
    assert.equal(year.quota, 300);
    assert.equal(year.yoyGrowthReason, 'thieu_nam_hien_tai');
  });

  await t.test('all method cutoffs are preserved alongside the primary one', async () => {
    const { data } = await request('/api/tinh-hinh-tuyen-sinh?ma_truong=BKA&year=2025', {
      cookie,
    });
    const year = data.programs[0].years[0];
    assert.equal(year.cutoff.score, 29.19);
    assert.equal(year.cutoff.method, 'THPT');
    assert.equal(year.cutoff.all.length, 2);
  });

  await t.test('major_name mode reports match confidence', async () => {
    const exact = await request(
      '/api/tinh-hinh-tuyen-sinh?ma_truong=BKA&major_name=CNTT: Khoa học Máy tính',
      { cookie }
    );
    assert.equal(exact.response.status, 200);
    assert.equal(exact.data.match.confidence, 'exact');
    assert.equal(exact.data.programs.length, 1);

    const standard = await request(
      '/api/tinh-hinh-tuyen-sinh?ma_truong=BKA&major_name=Khoa học máy tính',
      { cookie }
    );
    assert.equal(standard.data.match.confidence, 'standard');

    const none = await request('/api/tinh-hinh-tuyen-sinh?ma_truong=BKA&major_name=Ngành Không Tồn Tại', {
      cookie,
    });
    assert.equal(none.data.match.confidence, null);
    assert.equal(none.data.programs.length, 0);
  });

  await t.test('program_key mode returns one program across years', async () => {
    const { data } = await request(
      '/api/tinh-hinh-tuyen-sinh?program_key=' + encodeURIComponent('BKA|CNTT: Khoa học Máy tính'),
      { cookie }
    );
    assert.equal(data.programs.length, 1);
    assert.equal(data.programs[0].years.length, 3);
    assert.equal(data.programs[0].programCode, 'IT1');
  });

  await t.test('school with no data still answers 200', async () => {
    const { response, data } = await request('/api/tinh-hinh-tuyen-sinh?ma_truong=XXX', {
      cookie,
    });
    assert.equal(response.status, 200);
    assert.equal(data.available, true);
    assert.equal(data.programs.length, 0);
    assert.equal(data.totals.length, 0);
  });

  await t.test('invalid query parameters are 400', async () => {
    const badYear = await request('/api/tinh-hinh-tuyen-sinh?year=abc', { cookie });
    assert.equal(badYear.response.status, 400);
    const badLimit = await request('/api/tinh-hinh-tuyen-sinh?limit=0', { cookie });
    assert.equal(badLimit.response.status, 400);
    const badOffset = await request('/api/tinh-hinh-tuyen-sinh?offset=-2', { cookie });
    assert.equal(badOffset.response.status, 400);
  });

  await t.test('meta documents fixed labels and disclaimers', async () => {
    const { response, data } = await request('/api/tinh-hinh-tuyen-sinh/meta', { cookie });
    assert.equal(response.status, 200);
    assert.equal(data.labels.fulfillmentRate, 'Tỷ lệ thực hiện chỉ tiêu');
    assert.equal(data.nv1Status.NO_DATA, 'NO_DATA');
    assert.ok(data.disclaimers.some((d) => d.includes('không phải độ hot')));
    assert.ok(data.indicators.find((i) => i.key === 'nv1InterestRatio'));
  });

  await t.test('source metadata is returned for provenance', async () => {
    const { data } = await request('/api/tinh-hinh-tuyen-sinh?ma_truong=BKA', { cookie });
    assert.equal(data.sources.length, 1);
    assert.equal(data.sources[0].type, 'school_published');
    assert.ok(data.sources[0].name.includes('ĐHBK'));
  });

  // Runs last: it drops the table, so every data assertion must already be done.
  await t.test('store reports unavailable when the table is missing', async () => {
    const db = await getDb();
    resetTableCheckCache();
    db.run('DROP TABLE program_admission_stats');
    resetTableCheckCache();
    assert.equal(hasStatsTable(), false);

    const { response, data } = await request('/api/tinh-hinh-tuyen-sinh?ma_truong=BKA', {
      cookie,
    });
    assert.equal(response.status, 200, 'missing data is not an error');
    assert.equal(data.available, false);
    assert.equal(data.reason, 'chua_co_bang_tinh_hinh_tuyen_sinh');
    assert.ok(String(data.message).includes('import-program-stats'));

    const direct = getAdmissionStats({ ma_truong: 'BKA' });
    assert.equal(direct.available, false);

    // Restore so the module-level cache is not left false for other files.
    ensureProgramStatsSchema(db);
    resetTableCheckCache();
    assert.equal(hasStatsTable(), true);
  });
});
