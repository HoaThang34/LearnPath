'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:5173';
process.env.LEARNPATH_AUTH_DB_PATH = path.join(
  os.tmpdir(),
  `learnpath-dean-api-auth-${process.pid}-${Date.now()}.db`
);
process.env.LEARNPATH_DB_PATH = path.join(
  os.tmpdir(),
  `learnpath-dean-api-main-${process.pid}-${Date.now()}.db`
);

const test = require('node:test');
const { after, before } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const initSqlJs = require('sql.js');

const authRoutes = require('../../src/routes/auth');
const deAnRoutes = require('../../src/routes/deAn');
const { requireAuth, requirePasswordChanged } = require('../../src/auth/session');
const { getAuthDb } = require('../../src/auth/authDb');
const { getDb } = require('../../src/database/db');

const AUTH_DB = process.env.LEARNPATH_AUTH_DB_PATH;
const MAIN_DB = process.env.LEARNPATH_DB_PATH;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));
app.use('/api/auth', authRoutes);
app.use('/api/de-an', requireAuth, requirePasswordChanged, deAnRoutes);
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
  if (options.cookie) headers.Cookie = `lp_session=${options.cookie}`;
  if (!headers.Origin) headers.Origin = 'http://localhost:5173';
  return fetch(`${baseUrl}${pathname}`, {
    method: options.method || 'GET',
    headers,
  });
}

async function registerUser(username, password = 'Password123') {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:5173',
    },
    body: JSON.stringify({ username, password, passwordConfirm: password }),
  });
  assert.equal(res.status, 201);
  return readCookie(res);
}

before(async () => {
  await getAuthDb();

  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE de_an_tuyen_sinh (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ma_truong TEXT,
      ten_truong TEXT,
      noi_dung TEXT,
      nguon TEXT,
      nam INTEGER NOT NULL DEFAULT 2026
    );
  `);
  const stmt = db.prepare(
    'INSERT INTO de_an_tuyen_sinh (ma_truong, ten_truong, noi_dung, nguon, nam) VALUES (?, ?, ?, ?, ?)'
  );
  stmt.run(['BKA', 'Đại học Bách khoa Hà Nội', 'noi-dung-2026', '', 2026]);
  stmt.run(['BKA', 'Đại học Bách khoa Hà Nội', 'noi-dung-2027', 'https://example.com/bka', 2027]);
  stmt.run(['QSA', 'Đại học An Giang', 'noi-dung-qsa-2026', '', 2026]);
  stmt.free();
  fs.writeFileSync(MAIN_DB, Buffer.from(db.export()));
  db.close();
  await getDb();

  server = app.listen(0);
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  if (server) server.close();
  for (const file of [AUTH_DB, MAIN_DB]) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      // best-effort cleanup of temp databases
    }
  }
});

test('de-an API: requires a session', async () => {
  const res = await request('/api/de-an');
  assert.equal(res.status, 401);
});

test('de-an API: list returns both years with the nam field', async () => {
  const cookie = await registerUser('dean_list_user');
  const res = await request('/api/de-an', { cookie });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.total, 3);
  assert.deepEqual(
    body.data.map((row) => [row.ma_truong, row.nam]),
    [
      ['QSA', 2026],
      ['BKA', 2027],
      ['BKA', 2026],
    ]
  );
});

test('de-an API: ?nam filters the list', async () => {
  const cookie = await registerUser('dean_year_user');
  const res2027 = await request('/api/de-an?nam=2027', { cookie });
  assert.equal(res2027.status, 200);
  const body2027 = await res2027.json();
  assert.equal(body2027.total, 1);
  assert.equal(body2027.data[0].ma_truong, 'BKA');

  const res2026 = await request('/api/de-an?nam=2026', { cookie });
  assert.equal(res2026.status, 200);
  const body2026 = await res2026.json();
  assert.equal(body2026.total, 2);
});

test('de-an API: invalid ?nam returns 400', async () => {
  const cookie = await registerUser('dean_invalid_year_user');
  const res = await request('/api/de-an?nam=abc', { cookie });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /nam/);
});

test('de-an API: detail defaults to the newest year', async () => {
  const cookie = await registerUser('dean_detail_user');
  const res = await request('/api/de-an/BKA', { cookie });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.nam, 2027);
  assert.equal(body.data.noi_dung, 'noi-dung-2027');
  assert.equal(body.data.nguon, 'https://example.com/bka');
});

test('de-an API: detail ?nam=2026 returns the old proposal', async () => {
  const cookie = await registerUser('dean_detail_2026_user');
  const res = await request('/api/de-an/BKA?nam=2026', { cookie });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.nam, 2026);
  assert.equal(body.data.noi_dung, 'noi-dung-2026');
});

test('de-an API: unknown school or year returns 404', async () => {
  const cookie = await registerUser('dean_404_user');
  const unknown = await request('/api/de-an/ZZZZ', { cookie });
  assert.equal(unknown.status, 404);
  const wrongYear = await request('/api/de-an/QSA?nam=2027', { cookie });
  assert.equal(wrongYear.status, 404);
  const badYear = await request('/api/de-an/BKA?nam=abc', { cookie });
  assert.equal(badYear.status, 400);
});
