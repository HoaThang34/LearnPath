'use strict';

// Content and seed coverage for the career simulation scripts:
//   - every JSON script in src/data/simulations must be structurally complete,
//   - the four unlocked majors (IT-SE, ME-ROBOT, LOG-01, BME-01) must be
//     seeded as playable cards (no "Sắp ra mắt" placeholder left),
//   - admission numbers must come from the real 30-point THPT scale and the
//     BME-01 linked courses must exist in the published curriculum,
//   - submit-round must accept a tuned PID preset and reject the untouched
//     default sliders, so the round still requires actual tuning.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

process.env.NODE_ENV = 'test';
process.env.APP_ORIGIN = 'http://localhost:5173';
process.env.LEARNPATH_AUTH_DB_PATH = path.join(
  os.tmpdir(),
  `learnpath-sim-seeds-${process.pid}-${Date.now()}.db`
);

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const careerSimulationRoutes = require('../../src/routes/careerSimulation');
const { getAuthDb, runSql, listSimulationSeedFiles } = require('../../src/auth/authDb');
const {
  listSimulations,
  getSimulationByCode,
} = require('../../src/careerSimulation/simulationStore');

const DB_PATH = process.env.LEARNPATH_AUTH_DB_PATH;
const NEW_CODES = ['IT-SE', 'ME-ROBOT', 'LOG-01', 'BME-01'];
const ALL_CODES = ['EE-E1', ...NEW_CODES];
const SUPPORTED_ROUND_TYPES = ['troubleshooting', 'logic_sequencer', 'pid_tuning'];

const seeds = listSimulationSeedFiles().map((file) => ({
  file,
  name: path.basename(file),
  data: JSON.parse(fs.readFileSync(file, 'utf8')),
}));

function seedFor(code) {
  const found = seeds.find((item) => item.data.majorCode === code);
  assert.ok(found, `Missing seed script for ${code}`);
  return found.data;
}

test('seed scripts: structure, round types and real admission numbers', () => {
  assert.equal(seeds.length, 5, 'Expected one script per playable major');
  assert.deepEqual(
    seeds.map((item) => item.data.majorCode).sort(),
    [...ALL_CODES].sort()
  );

  const badgeIds = new Set();
  for (const { name, data } of seeds) {
    for (const key of [
      'majorCode',
      'majorName',
      'industryCluster',
      'badgeTitle',
      'overview',
      'dayInLife',
      'gameRounds',
      'realityCheck',
      'riasecMapping',
      'admissionReference',
    ]) {
      assert.ok(data[key], `${name}: missing ${key}`);
    }

    assert.ok(data.overview.estimatedMinutes > 0, `${name}: estimatedMinutes required`);
    assert.ok(
      Array.isArray(data.overview.roles) && data.overview.roles.length >= 3,
      `${name}: at least 3 roles`
    );
    assert.ok(data.overview.salaryLadder.length >= 3, `${name}: salary ladder`);
    assert.ok(data.dayInLife.length >= 5, `${name}: day in life slots`);
    assert.equal(data.gameRounds.length, 3, `${name}: exactly 3 rounds`);
    assert.deepEqual(
      data.gameRounds.map((round) => round.type),
      SUPPORTED_ROUND_TYPES,
      `${name}: rounds must follow the three supported engines in order`
    );

    // Admission numbers must stay on the real THPT scale (0 - 30).
    const admission = data.admissionReference;
    assert.equal(admission.schoolCode, 'BKA', `${name}: admission school`);
    assert.ok(admission.targetBlocks.length > 0, `${name}: target blocks`);
    assert.ok(admission.benchmarkHistory.length > 0, `${name}: benchmark history`);
    for (const row of admission.benchmarkHistory) {
      assert.equal(typeof row.year, 'number', `${name}: benchmark year`);
      assert.ok(row.score > 0 && row.score <= 30, `${name}: score ${row.score} off the 30-point scale`);
    }

    // Badges must stay unique across the whole hub.
    for (const round of data.gameRounds) {
      assert.ok(round.badgeAwarded?.id, `${name}: round ${round.roundId} badge`);
      assert.ok(!badgeIds.has(round.badgeAwarded.id), `${name}: duplicate badge ${round.badgeAwarded.id}`);
      badgeIds.add(round.badgeAwarded.id);
    }

    // PID round sanity: the physical axis must contain target and start value.
    // Defaults mirror PidTuningLab (axis 100-250, start 165) so a script that
    // relies on the built-in oven wording still passes.
    const pid = data.gameRounds.find((round) => round.type === 'pid_tuning');
    const ui = pid.ui || {};
    const axisMin = Number.isFinite(ui.axisMin) ? ui.axisMin : 100;
    const axisMax = Number.isFinite(ui.axisMax) ? ui.axisMax : 250;
    const initialValue = Number.isFinite(ui.initialValue) ? ui.initialValue : 165;
    assert.ok(axisMin < axisMax, `${name}: PID axis order`);
    assert.ok(
      pid.targetValue > axisMin && pid.targetValue < axisMax,
      `${name}: target outside the graph axis`
    );
    assert.ok(
      initialValue > axisMin && initialValue < axisMax,
      `${name}: initial value outside the graph axis`
    );
    for (const knob of ['kp', 'ki', 'kd']) {
      const value = pid.optimalPID[knob];
      assert.ok(value >= 0 && value <= 100, `${name}: optimalPID.${knob} must fit the 0-100 slider`);
    }
  }

  // Only the automation script renders the 3D factory hero.
  assert.equal(seedFor('EE-E1').overview.showFactory3d, true);
  for (const code of NEW_CODES) {
    assert.ok(!seedFor(code).overview.showFactory3d, `${code}: no 3D hero`);
    assert.ok(
      seedFor(code).admissionReference.note,
      `${code}: admission provenance note is required`
    );
  }

  // Linked courses may only point at courses that really exist in the
  // published Bách khoa curriculum (Kỹ thuật Y sinh, mã ET2).
  const curriculum = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../../src/data/curriculum_bka.json'), 'utf8')
  );
  const et2 = curriculum.find((major) => major.majorCode === 'ET2');
  assert.ok(et2, 'ET2 curriculum missing');
  const et2Courses = new Map(
    (et2.semesters || []).flatMap((semester) =>
      (semester.courses || []).map((course) => [course.code, course])
    )
  );
  for (const round of seedFor('BME-01').gameRounds) {
    assert.ok(round.linkedCourse, `BME-01 round ${round.roundId} must link a real course`);
    const course = et2Courses.get(round.linkedCourse.code);
    assert.ok(course, `BME-01 links unknown course ${round.linkedCourse.code}`);
    assert.equal(round.linkedCourse.name, course.name, 'linked course name must match the curriculum');
    assert.equal(round.linkedCourse.credits, course.credits, 'linked course credits must match');
    assert.equal(round.linkedCourse.school, 'Đại học Bách khoa Hà Nội');
  }

  // The other three majors have no published curriculum yet - never invent one.
  for (const code of ['IT-SE', 'ME-ROBOT', 'LOG-01']) {
    assert.ok(
      seedFor(code).gameRounds.every((round) => !round.linkedCourse),
      `${code} must not invent linked courses`
    );
  }
});

test('seeded database serves all five majors as playable cards', async () => {
  await getAuthDb();

  const list = listSimulations();
  const byCode = new Map(list.map((item) => [item.majorCode, item]));
  for (const code of ALL_CODES) {
    assert.ok(byCode.has(code), `${code} missing from the hub list`);
  }

  // Seeded scripts replace their "Sắp ra mắt" placeholder completely.
  assert.ok(!list.some((item) => item.status === 'coming_soon'), 'no placeholder cards left');
  assert.ok(!list.some((item) => item.tag === 'Sắp ra mắt'), 'no locked cards left');
  for (const code of ALL_CODES) {
    const card = byCode.get(code);
    assert.equal(card.isPlayable, true, `${code} must be playable`);
    assert.match(card.tag, /^Chơi ngay \(\d+ phút\)$/, `${code} tag`);
    assert.ok(card.rolesCount >= 3, `${code} rolesCount`);
    assert.ok(card.salaryStart, `${code} salaryStart`);
  }

  const bme = getSimulationByCode('BME-01');
  assert.deepEqual(
    bme.gameRounds.map((round) => round.linkedCourse.code),
    ['ET4111', 'ET3303', 'ET2061']
  );

  const it = getSimulationByCode('IT-SE');
  assert.equal(it.overview.estimatedMinutes > 0, true);
  assert.equal(it.gameRounds.length, 3);
  assert.ok(it.gameRounds.every((round) => !round.linkedCourse));
});

test('submit-round: tuned presets win, default sliders lose, unknown type 400', async (t) => {
  const database = await getAuthDb();
  assert.ok(database);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50kb' }));
  app.use('/api/mo-phong-nghe-nghiep', careerSimulationRoutes);

  const server = app.listen(0);
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(DB_PATH, { force: true });
  });

  async function submit(majorCode, json) {
    const response = await fetch(`${baseUrl}/api/mo-phong-nghe-nghiep/${majorCode}/submit-round`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(json),
    });
    assert.equal(response.status, 200, `${majorCode} submit-round status`);
    return response.json();
  }

  for (const code of NEW_CODES) {
    const data = seedFor(code);
    const [round1, round2, round3] = data.gameRounds;

    // Round 1: wrong option rejected, correct option rewarded.
    const wrong = await submit(code, {
      roundId: 1,
      submission: { stepId: 'fix_action', selectedOptionId: 'opt1' },
    });
    assert.equal(wrong.isSuccess, false, `${code}: wrong option must fail`);
    assert.equal(wrong.expEarned, 0);

    const right = await submit(code, {
      roundId: 1,
      submission: { stepId: 'fix_action', selectedOptionId: 'opt3' },
    });
    assert.equal(right.isSuccess, true, `${code}: correct option must pass`);
    assert.equal(right.expEarned, round1.expReward);
    assert.equal(right.badge.id, round1.badgeAwarded.id);

    // Round 2: sequence must match exactly.
    const shuffled = await submit(code, {
      roundId: 2,
      submission: { sequence: ['B5', 'B4', 'B3', 'B2', 'B1'] },
    });
    assert.equal(shuffled.isSuccess, false, `${code}: wrong sequence must fail`);

    const sequence = await submit(code, {
      roundId: 2,
      submission: { sequence: ['B1', 'B2', 'B3', 'B4', 'B5'] },
    });
    assert.equal(sequence.isSuccess, true, `${code}: correct sequence must pass`);
    assert.equal(sequence.expEarned, round2.expReward);

    // Round 3: the shipped preset passes, untouched default sliders do not,
    // which proves the round still requires real tuning.
    const tuned = await submit(code, {
      roundId: 3,
      submission: { ...round3.optimalPID },
    });
    assert.equal(tuned.isSuccess, true, `${code}: optimal preset must pass`);

    const defaults = await submit(code, {
      roundId: 3,
      submission: { kp: 25, ki: 10, kd: 10 },
    });
    assert.equal(defaults.isSuccess, false, `${code}: default sliders must not pass`);
    assert.equal(defaults.expEarned, 0);
  }

  // EE-E1: since KI-30 the shipped mentor preset must win and the untouched
  // defaults must still lose, proved through the real API evaluation.
  const eePid = seedFor('EE-E1').gameRounds.find((round) => round.type === 'pid_tuning');
  const eeTuned = await submit('EE-E1', {
    roundId: eePid.roundId,
    submission: { ...eePid.optimalPID },
  });
  assert.equal(eeTuned.isSuccess, true, 'EE-E1 optimal preset must pass');
  const eeDefaults = await submit('EE-E1', {
    roundId: eePid.roundId,
    submission: { kp: 25, ki: 10, kd: 10 },
  });
  assert.equal(eeDefaults.isSuccess, false, 'EE-E1 default sliders must not pass');

  // A round type the engine does not know must answer 400, never "wrong answer".
  const now = Date.now();
  runSql(
    `INSERT INTO career_simulations
       (major_code, major_name, industry_cluster, badge_title, overview_json, day_in_life_json,
        game_rounds_json, reality_json, riasec_json, admission_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', ?, ?)`,
    [
      'TEST-UNSUPPORTED',
      'Ngành thử vòng không hỗ trợ',
      'Thử nghiệm',
      'Thử nghiệm',
      JSON.stringify({ estimatedMinutes: 1 }),
      JSON.stringify([]),
      JSON.stringify([
        { roundId: 1, type: 'casual_game', title: 'Vòng lạ', description: '', expReward: 100 },
      ]),
      JSON.stringify({}),
      JSON.stringify({}),
      JSON.stringify({}),
      now,
      now,
    ]
  );

  const response = await fetch(
    `${baseUrl}/api/mo-phong-nghe-nghiep/TEST-UNSUPPORTED/submit-round`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roundId: 1, submission: {} }),
    }
  );
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.match(body.error, /chưa được hỗ trợ/);
});

// Mirrors the closed-loop physics of frontend/src/components/simulation/
// PidTuningLab.jsx (50 ms tick, PID clamp, history-based stability) so a
// shipped preset can never be an unwinnable round again. Covers all five
// playable majors, including the EE-E1 preset fixed for KI-30.
function pidStabilizes(pid, knobs, { disturbAt = null, maxTicks = 1500 } = {}) {
  const ui = pid.ui || {};
  const axisMin = Number.isFinite(ui.axisMin) ? ui.axisMin : 100;
  const axisMax = Number.isFinite(ui.axisMax) ? ui.axisMax : 250;
  const span = axisMax - axisMin;
  const ambient = Number.isFinite(ui.ambientValue) ? ui.ambientValue : 25;
  const disturbance = Number.isFinite(ui.disturbanceAmount) ? ui.disturbanceAmount : 35;
  const startValue = Number.isFinite(ui.initialValue) ? ui.initialValue : 165;
  const target = pid.targetValue;

  let value = startValue;
  let integral = 0;
  let lastError = target - value;
  const history = [];

  for (let tick = 1; tick <= maxTicks; tick += 1) {
    if (disturbAt !== null && tick === disturbAt) {
      value = Math.max(axisMin, value - disturbance);
      integral = 0;
      lastError = target - value;
      history.length = 0;
    }

    const error = target - value;
    integral = Math.max(-100, Math.min(100, integral + error * 0.05));
    const derivative = (error - lastError) / 0.05;
    lastError = error;

    const output = Math.max(
      0,
      Math.min(
        100,
        (knobs.kp / 100) * error + (knobs.ki / 100) * integral + (knobs.kd / 100) * derivative
      )
    );

    value = value + output * 0.035 - (value - ambient) * 0.015;
    history.push(value);
    if (history.length > 100) history.shift();

    if (history.length >= 40) {
      const recent = history.slice(-25);
      const maxDiff = Math.max(...recent) - Math.min(...recent);
      const avg = recent.reduce((sum, point) => sum + point, 0) / recent.length;
      if (maxDiff < span / 68 && Math.abs(avg - target) < span / 75) return true;
    }
  }
  return false;
}

test('PID presets of all five majors are winnable and defaults are not', () => {
  for (const code of ALL_CODES) {
    const pid = seedFor(code).gameRounds.find((round) => round.type === 'pid_tuning');
    assert.ok(
      pidStabilizes(pid, pid.optimalPID),
      `${code}: shipped preset must reach stability`
    );
    assert.ok(
      pidStabilizes(pid, pid.optimalPID, { disturbAt: 60 }),
      `${code}: shipped preset must recover from the disturbance`
    );
    assert.equal(
      pidStabilizes(pid, { kp: 25, ki: 10, kd: 10 }),
      false,
      `${code}: untouched default sliders must NOT stabilise`
    );
  }
});
