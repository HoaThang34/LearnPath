'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:5173';
process.env.LEARNPATH_AUTH_DB_PATH = path.join(
  os.tmpdir(),
  `learnpath-snapshots-integration-${process.pid}-${Date.now()}.db`
);

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const authRoutes = require('../../src/routes/auth');
const careerRoutes = require('../../src/routes/career');
const snapshotRoutes = require('../../src/routes/snapshots');
const { requireAuth, requirePasswordChanged } = require('../../src/auth/session');
const { getAuthDb, queryAll, queryOne } = require('../../src/auth/authDb');
const { saveAcademicScores } = require('../../src/auth/career');
const { saveExamScores } = require('../../src/career/examScores');
const { captureSnapshot, listSnapshots, getSnapshot, compareSnapshots } = require('../../src/snapshot/store');

const DB_PATH = process.env.LEARNPATH_AUTH_DB_PATH;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));
app.use('/api/auth', authRoutes);
app.use('/api/career', careerRoutes);
app.use('/api/snapshots', requireAuth, requirePasswordChanged, snapshotRoutes);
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

test('snapshots API integration', async (t) => {
  t.before(async () => {
    await getAuthDb();
    server = app.listen(0);
    await once(server, 'listening');
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  t.after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(DB_PATH, { force: true });
    const prefix = path.basename(DB_PATH);
    for (const name of fs.readdirSync(os.tmpdir())) {
      if (name.startsWith(prefix) && (name.endsWith('.tmp') || name.endsWith('.previous'))) {
        fs.rmSync(path.join(os.tmpdir(), name), { force: true });
      }
    }
  });

  await t.test('requires a session', async () => {
    const { response } = await request('/api/snapshots');
    assert.equal(response.status, 401);
  });

  const suffix = Date.now();
  const cookieA = await register(`snap_a_${suffix}`);
  const cookieB = await register(`snap_b_${suffix}`);
  const userIdA = Number(
    queryOne('SELECT id FROM users WHERE username = ?', [`snap_a_${suffix}`]).id
  );
  const userIdB = Number(
    queryOne('SELECT id FROM users WHERE username = ?', [`snap_b_${suffix}`]).id
  );

  let firstId;
  let secondId;
  let thirdId;

  await t.test('manual capture creates the first mark', async () => {
    const { response, data } = await request('/api/snapshots', {
      method: 'POST',
      cookie: cookieA,
      body: { source: 'manual' },
    });
    assert.equal(response.status, 201, JSON.stringify(data));
    assert.equal(data.created, true);
    assert.ok(data.snapshotId > 0);
    firstId = data.snapshotId;

    const rows = queryAll('SELECT * FROM assessment_snapshots WHERE user_id = ?', [userIdA]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].source, 'manual');
    assert.ok(rows[0].content_hash.length === 64);
  });

  await t.test('capturing again without any change is skipped', async () => {
    const { response, data } = await request('/api/snapshots', {
      method: 'POST',
      cookie: cookieA,
      body: { source: 'manual' },
    });
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.created, false);
    assert.equal(data.reason, 'unchanged');
    assert.equal(data.snapshotId, firstId);
    assert.equal(
      queryAll('SELECT id FROM assessment_snapshots WHERE user_id = ?', [userIdA]).length,
      1
    );
  });

  await t.test('saving profile scores creates a second mark', async () => {
    await saveAcademicScores(userIdA, [
      { subject: 'Toán', term: 'Kỳ 1', classLevel: '12', scoreType: 'average', score: 8.5 },
    ]);
    const { response, data } = await request('/api/snapshots', {
      method: 'POST',
      cookie: cookieA,
      body: { source: 'profile_update' },
    });
    assert.equal(response.status, 201, JSON.stringify(data));
    assert.equal(data.created, true);
    secondId = data.snapshotId;
    assert.notEqual(secondId, firstId);
  });

  await t.test('profile save endpoint runs the automatic hook', async () => {
    const before = queryAll('SELECT id FROM assessment_snapshots WHERE user_id = ?', [userIdA]).length;
    const { response, data } = await request('/api/career/scores', {
      method: 'PUT',
      cookie: cookieA,
      body: {
        scores: [
          { subject: 'Toán', term: 'Kỳ 1', classLevel: '12', scoreType: 'average', score: 9 },
        ],
      },
    });
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.ok(data.snapshot, 'route must surface the capture result');
    assert.equal(data.snapshot.created, true);
    thirdId = data.snapshot.snapshotId;
    const after = queryAll('SELECT id FROM assessment_snapshots WHERE user_id = ?', [userIdA]).length;
    assert.equal(after, before + 1);
    // Re-saving identical scores must not add another mark.
    const repeat = await request('/api/career/scores', {
      method: 'PUT',
      cookie: cookieA,
      body: {
        scores: [
          { subject: 'Toán', term: 'Kỳ 1', classLevel: '12', scoreType: 'average', score: 9 },
        ],
      },
    });
    assert.equal(repeat.response.status, 200);
    assert.equal(repeat.data.snapshot.created, false);
    assert.equal(repeat.data.snapshot.reason, 'unchanged');
  });

  await t.test('exam score save also hooks a capture', async () => {
    const { response, data } = await request('/api/career/exam-scores', {
      method: 'PUT',
      cookie: cookieA,
      body: { scores: [{ block: 'A00', score: 24 }] },
    });
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.ok(data.snapshot);
    assert.equal(data.snapshot.created, true);
  });

  await t.test('list returns newest first with major counts', async () => {
    const { response, data } = await request('/api/snapshots?limit=10', { cookie: cookieA });
    assert.equal(response.status, 200);
    assert.ok(data.total >= 3);
    assert.equal(data.snapshots.length, data.total);
    assert.ok(data.snapshots[0].createdAt >= data.snapshots[1].createdAt);
    assert.ok(typeof data.snapshots[0].majorCount === 'number');
    // List must never leak content payloads (detail-only).
    assert.equal(data.snapshots[0].hollandScores, undefined);
    assert.equal(data.snapshots[0].academicProfile, undefined);
  });

  await t.test('detail returns content and major fit rows', async () => {
    const { response, data } = await request(`/api/snapshots/${secondId}`, { cookie: cookieA });
    assert.equal(response.status, 200);
    assert.equal(data.snapshot.id, secondId);
    assert.ok(Array.isArray(data.snapshot.academicProfile.scores));
    assert.ok(data.snapshot.academicProfile.scores.length > 0);
    assert.ok(Array.isArray(data.majors));
    // Major rows are derived, so an empty list is valid — but the field exists.
    assert.equal(typeof data.snapshot.contentHash, 'string');
  });

  await t.test('compare diffs two marks of the same user', async () => {
    const { response, data } = await request(
      `/api/snapshots/compare?first=${secondId}&second=${thirdId}`,
      { cookie: cookieA }
    );
    assert.equal(response.status, 200, JSON.stringify(data));
    assert.equal(data.from.id, secondId);
    assert.equal(data.to.id, thirdId);
    assert.ok(data.academic.scores.length > 0, 'score change must be reported');
    const change = data.academic.scores.find((row) => row.subject === 'Toán');
    assert.ok(change, 'Toán change present');
    assert.equal(change.before, 8.5);
    assert.equal(change.after, 9);
    assert.equal(change.delta, 0.5);
    assert.equal(change.status, 'changed');
    assert.equal(data.summary.identical, false);
    assert.equal(data.summary.scoreChanges >= 1, true);
  });

  await t.test('compare against the pre-score mark reports an added subject', async () => {
    const { response, data } = await request(
      `/api/snapshots/compare?first=${firstId}&second=${secondId}`,
      { cookie: cookieA }
    );
    assert.equal(response.status, 200, JSON.stringify(data));
    const change = data.academic.scores.find((row) => row.subject === 'Toán');
    assert.ok(change, 'Toán appears as added');
    assert.equal(change.status, 'added');
    assert.equal(change.before, null);
    assert.equal(change.after, 8.5);
    assert.equal(change.delta, null, 'delta must stay null when one side is missing');
  });

  await t.test('compare validates its parameters', async () => {
    const missing = await request('/api/snapshots/compare', { cookie: cookieA });
    assert.equal(missing.response.status, 400);
    const same = await request(`/api/snapshots/compare?first=${firstId}&second=${firstId}`, {
      cookie: cookieA,
    });
    assert.equal(same.response.status, 400);
  });

  await t.test('another user cannot read or compare these marks', async () => {
    const detail = await request(`/api/snapshots/${firstId}`, { cookie: cookieB });
    assert.equal(detail.response.status, 404);
    const compare = await request(
      `/api/snapshots/compare?first=${firstId}&second=${secondId}`,
      { cookie: cookieB }
    );
    assert.equal(compare.response.status, 404);
    const list = await request('/api/snapshots', { cookie: cookieB });
    assert.equal(list.response.status, 200);
    assert.equal(list.data.total, 0, 'user B must see no marks at all');
  });

  await t.test('unknown mark id returns 404 for the owner too', async () => {
    const { response } = await request('/api/snapshots/999999', { cookie: cookieA });
    assert.equal(response.status, 404);
  });

  await t.test('invalid source is rejected', async () => {
    const { response, data } = await request('/api/snapshots', {
      method: 'POST',
      cookie: cookieA,
      body: { source: 'hacked' },
    });
    assert.equal(response.status, 400);
    assert.ok(String(data.error).includes('không hợp lệ'));
  });

  await t.test('invalid paging is rejected', async () => {
    const { response } = await request('/api/snapshots?limit=999', { cookie: cookieA });
    assert.equal(response.status, 400);
    const badOffset = await request('/api/snapshots?offset=-1', { cookie: cookieA });
    assert.equal(badOffset.response.status, 400);
  });

  await t.test('store-level RBAC: no query path omits user_id', () => {
    // Direct store calls with a foreign user must not see A's marks.
    assert.equal(getSnapshot(userIdB, firstId), null);
    assert.equal(compareSnapshots(userIdB, firstId, secondId), null);
    assert.equal(listSnapshots(userIdB).total, 0);
    assert.equal(listSnapshots(userIdA).total >= 3, true);
  });

  await t.test('captureSnapshot rejects bad input', async () => {
    await assert.rejects(() => captureSnapshot(0, 'manual'), /userId/);
    await assert.rejects(() => captureSnapshot(userIdA, 'nope'), /không hợp lệ/);
  });
});
