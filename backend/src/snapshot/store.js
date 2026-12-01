'use strict';

// Longitudinal assessment snapshots (plan §3.2, auth DB v12).
//
// A snapshot freezes what the system knew about a user at one moment:
// Holland result, MBTI-leaning pairs, academic/exam scores, target majors and
// the top-major fit rows. Two read-only helpers then diff any two snapshots.
//
// Security: every query filters by `user_id`. There is no code path that
// reads a snapshot without the owner's id, so a leaked snapshot id is useless.

const crypto = require('node:crypto');

const { queryAll, queryOne, runSql, runAuthMutation, lastInsertId } = require('../auth/authDb');

const MAX_MAJORS_PER_SNAPSHOT = 15;
const SNAPSHOT_SOURCES = ['interest_submit', 'profile_update', 'manual'];

function parseJson(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (error) {
    console.error('[snapshot] stored JSON is not valid:', error.message);
    return fallback;
  }
}

function stableStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function round(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  const factor = 10 ** digits;
  return Math.round(Number(value) * factor) / factor;
}

function safeNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * The 4-letter leaning code (e.g. "INTJ"). Returns null while any of the
 * four axes is unanswered — an incomplete code is not a personality type.
 */
function deriveMbtiType(part2) {
  const code = part2 && typeof part2.referenceCode === 'string' ? part2.referenceCode : '';
  if (!code || code.length !== 4 || code.includes('?')) return null;
  return code;
}

function buildHollandPayload(interest) {
  if (!interest || !interest.part1) return null;
  const groups = Array.isArray(interest.part1.groups) ? interest.part1.groups : [];
  return {
    code: interest.part1.code || null,
    ranking: Array.isArray(interest.part1.ranking) ? interest.part1.ranking : [],
    groups: groups.map((g) => ({
      code: g.code,
      sum: safeNumber(g.sum),
      answered: safeNumber(g.answered),
      mean: round(g.mean),
    })),
    completeness: interest.completeness ?? null,
    unansweredCount: safeNumber(interest.unansweredCount),
    attemptId: safeNumber(interest.attemptId),
    submittedAt: safeNumber(interest.submittedAt),
  };
}

function buildMbtiPayload(interest) {
  if (!interest || !interest.part2) return null;
  const pairs = Array.isArray(interest.part2.pairs) ? interest.part2.pairs : [];
  return {
    type: deriveMbtiType(interest.part2),
    referenceCode: interest.part2.referenceCode || null,
    pairs: pairs.map((p) => ({
      code: p.code,
      first: p.first,
      second: p.second,
      d: safeNumber(p.d),
      lean: p.lean || null,
      status: p.status || null,
    })),
  };
}

function buildAcademicPayload(userId) {
  // Required lazily: auth/career and career/examScores must not create a
  // require cycle with this module.
  const { getAcademicScores } = require('../auth/career');
  const { getExamScores } = require('../career/examScores');
  const scores = getAcademicScores(userId).map((row) => ({
    subject: row.subject,
    term: row.term,
    classLevel: row.classLevel,
    scoreType: row.scoreType,
    score: round(row.score),
  }));
  const examScores = getExamScores(userId).map((row) => ({
    block: row.block,
    score: round(row.score),
  }));
  return { scores, examScores };
}

function buildTargetPayload(userId) {
  const { getCareerSelections } = require('../auth/career');
  return getCareerSelections(userId).map((row) => ({
    kind: row.kind,
    schoolCode: row.schoolCode || null,
    schoolName: row.schoolName,
    majorName: row.majorName,
    method: row.method,
    admissionBlock: row.admissionBlock || null,
    year: row.year,
  }));
}

/**
 * content_hash covers only the user's own inputs (plan §3.2): Holland, MBTI,
 * scores and target majors. Fitted majors are derived data and are always
 * rebuilt, so a rubric/config change does not make the hash jump.
 */
function computeContentHash({ holland, mbti, academic, targets }) {
  return sha256(
    stableStringify({
      holland: holland
        ? { code: holland.code, groups: holland.groups.map((g) => [g.code, g.sum]) }
        : null,
      mbti: mbti ? { type: mbti.type, pairs: mbti.pairs.map((p) => [p.code, p.d]) } : null,
      academic,
      targets,
    })
  );
}

function fitReason(row) {
  const reasons = [...(row.groupReasons || []), ...(row.reasons || [])];
  return reasons.length ? reasons.join('|') : null;
}

/**
 * Top-major fit rows for a snapshot. Returns [] (never throws) when the
 * recommendation engine cannot run — a snapshot without majors is still a
 * valid comparison point and is flagged through `no_fit_reason`.
 */
async function buildMajorFits(userId, cutoffReferenceYear) {
  try {
    const { buildRecommendations } = require('../career/recommendations');
    const result = await buildRecommendations(userId, { limit: 20, sort: 'tongHop_desc' });
    const rows = (result && result.data ? result.data : []).slice(0, MAX_MAJORS_PER_SNAPSHOT);
    return rows.map((row) => {
      const fitScore =
        row.groupFit !== null && row.groupFit !== undefined
          ? round(row.groupFit)
          : row.tongHopFit !== null && row.tongHopFit !== undefined
            ? round(row.tongHopFit)
            : null;
      const tStudent = safeNumber(row.tStudent);
      const entry = safeNumber(row.effectiveEntryScore ?? row.entryScore);
      return {
        programKey: `${row.schoolCode || ''}|${row.majorName || ''}`,
        schoolCode: row.schoolCode || null,
        schoolName: row.schoolName || null,
        majorName: row.majorName || null,
        admissionBlock: row.admissionBlock || null,
        method: row.method || null,
        year: safeNumber(row.year) ?? cutoffReferenceYear,
        fitScore,
        academicFit: round(row.hocLucIndex),
        hollandFit: round(row.hollandIndex),
        mbtiFit: round(row.mbtiIndex),
        cutoffScoreSnapshot: entry,
        scoreDelta:
          tStudent !== null && entry !== null ? round(tStudent - entry, 2) : null,
        noFitReason: fitScore === null ? fitReason(row) : null,
      };
    });
  } catch (error) {
    console.error('[snapshot] Could not compute major fits:', error.message);
    return [];
  }
}

function latestSnapshotRow(userId) {
  return queryOne(
    `SELECT * FROM assessment_snapshots
      WHERE user_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [userId]
  );
}

/**
 * Capture the current state as a snapshot.
 *
 * Skip-if-unchanged: when the content hash equals the newest snapshot of the
 * same user, nothing is written and `{ created: false, reason: 'unchanged' }`
 * is returned. This is what stops repeated profile saves from flooding the
 * history.
 *
 * @param {number} userId
 * @param {'interest_submit'|'profile_update'|'manual'} source
 * @param {{ attemptId?: number|null, cutoffReferenceYear?: number|null }} [options]
 */
async function captureSnapshot(userId, source, options = {}) {
  if (!Number.isInteger(Number(userId)) || Number(userId) <= 0) {
    throw Object.assign(new Error('userId không hợp lệ.'), { statusCode: 400 });
  }
  if (!SNAPSHOT_SOURCES.includes(source)) {
    throw Object.assign(new Error(`Loại snapshot không hợp lệ: ${source}`), { statusCode: 400 });
  }

  const interest = (() => {
    try {
      const { getLatestResult } = require('../interest/store');
      return getLatestResult(userId);
    } catch (error) {
      console.error('[snapshot] Could not read interest result:', error.message);
      return null;
    }
  })();

  const holland = buildHollandPayload(interest);
  const mbti = buildMbtiPayload(interest);
  const academic = buildAcademicPayload(userId);
  const targets = buildTargetPayload(userId);
  const contentHash = computeContentHash({ holland, mbti, academic, targets });

  const previous = latestSnapshotRow(userId);
  if (previous && previous.content_hash === contentHash) {
    return {
      created: false,
      reason: 'unchanged',
      snapshotId: Number(previous.id),
      createdAt: Number(previous.created_at),
      contentHash,
    };
  }

  const cutoffReferenceYear =
    safeNumber(options.cutoffReferenceYear) !== null
      ? safeNumber(options.cutoffReferenceYear)
      : inferCutoffReferenceYear();
  const majorFits = await buildMajorFits(userId, cutoffReferenceYear);
  const attemptId = safeNumber(options.attemptId) ?? (holland ? holland.attemptId : null);

  const snapshotId = await runAuthMutation(() => {
    runSql(
      `INSERT INTO assessment_snapshots
         (user_id, created_at, source, attempt_id, mbti_type, mbti_scores_json,
          holland_code, holland_scores_json, academic_profile_json,
          target_majors_json, cutoff_reference_year, content_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        Number(userId),
        Date.now(),
        source,
        attemptId,
        mbti ? mbti.type : null,
        mbti ? JSON.stringify(mbti) : null,
        holland ? holland.code : null,
        holland ? JSON.stringify(holland) : null,
        JSON.stringify(academic),
        JSON.stringify(targets),
        cutoffReferenceYear,
        contentHash,
      ]
    );
    const id = lastInsertId();
    for (const fit of majorFits) {
      runSql(
        `INSERT INTO snapshot_major_fits
           (snapshot_id, program_key, school_code, school_name, major_name,
            admission_block, method, year, fit_score, academic_fit, holland_fit,
            mbti_fit, cutoff_score_snapshot, score_delta, no_fit_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          fit.programKey,
          fit.schoolCode,
          fit.schoolName,
          fit.majorName,
          fit.admissionBlock,
          fit.method,
          fit.year,
          fit.fitScore,
          fit.academicFit,
          fit.hollandFit,
          fit.mbtiFit,
          fit.cutoffScoreSnapshot,
          fit.scoreDelta,
          fit.noFitReason,
        ]
      );
    }
    return id;
  });

  return {
    created: true,
    reason: 'captured',
    snapshotId,
    createdAt: Date.now(),
    contentHash,
    majorFitCount: majorFits.length,
  };
}

/**
 * The newest cutoff year available in the admission DB. `diem_chuan` lives
 * there (not in the auth DB), so this reads through `database/db` and falls
 * back to 2025 when the admission DB is unavailable.
 */
function inferCutoffReferenceYear() {
  try {
    const { queryOne } = require('../database/db');
    const row = queryOne('SELECT MAX(nam) AS year FROM diem_chuan');
    return row && row.year ? Number(row.year) : 2025;
  } catch (error) {
    return 2025;
  }
}

function serializeSnapshotRow(row, { includeContent = false } = {}) {
  const base = {
    id: Number(row.id),
    userId: Number(row.user_id),
    createdAt: Number(row.created_at),
    source: row.source,
    attemptId: row.attempt_id === null || row.attempt_id === undefined ? null : Number(row.attempt_id),
    mbtiType: row.mbti_type || null,
    hollandCode: row.holland_code || null,
    cutoffReferenceYear:
      row.cutoff_reference_year === null || row.cutoff_reference_year === undefined
        ? null
        : Number(row.cutoff_reference_year),
    contentHash: row.content_hash || null,
  };
  if (!includeContent) return base;
  return {
    ...base,
    mbtiScores: parseJson(row.mbti_scores_json, null),
    hollandScores: parseJson(row.holland_scores_json, null),
    academicProfile: parseJson(row.academic_profile_json, { scores: [], examScores: [] }),
    targetMajors: parseJson(row.target_majors_json, []),
  };
}

function serializeFitRow(row) {
  return {
    id: Number(row.id),
    programKey: row.program_key,
    schoolCode: row.school_code || null,
    schoolName: row.school_name || null,
    majorName: row.major_name || null,
    admissionBlock: row.admission_block || null,
    method: row.method || null,
    year: row.year === null || row.year === undefined ? null : Number(row.year),
    fitScore: row.fit_score === null || row.fit_score === undefined ? null : Number(row.fit_score),
    academicFit: row.academic_fit === null || row.academic_fit === undefined ? null : Number(row.academic_fit),
    hollandFit: row.holland_fit === null || row.holland_fit === undefined ? null : Number(row.holland_fit),
    mbtiFit: row.mbti_fit === null || row.mbti_fit === undefined ? null : Number(row.mbti_fit),
    cutoffScoreSnapshot:
      row.cutoff_score_snapshot === null || row.cutoff_score_snapshot === undefined
        ? null
        : Number(row.cutoff_score_snapshot),
    scoreDelta:
      row.score_delta === null || row.score_delta === undefined ? null : Number(row.score_delta),
    noFitReason: row.no_fit_reason || null,
  };
}

/** Newest-first list. Never returns content payloads (kept for the detail view). */
function listSnapshots(userId, { limit = 20, offset = 0 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const rows = queryAll(
    `SELECT * FROM assessment_snapshots
      WHERE user_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?`,
    [Number(userId), safeLimit, safeOffset]
  );
  const totalRow = queryOne(
    'SELECT COUNT(*) AS total FROM assessment_snapshots WHERE user_id = ?',
    [Number(userId)]
  );
  const snapshots = rows.map((row) => serializeSnapshotRow(row));
  for (const snapshot of snapshots) {
    snapshot.majorCount = Number(
      queryOne('SELECT COUNT(*) AS total FROM snapshot_major_fits WHERE snapshot_id = ?', [
        snapshot.id,
      ])?.total || 0
    );
  }
  return { snapshots, total: Number(totalRow?.total || 0), limit: safeLimit, offset: safeOffset };
}

/** Full detail for one snapshot (owner-checked). Returns null when absent. */
function getSnapshot(userId, snapshotId) {
  const row = queryOne(
    'SELECT * FROM assessment_snapshots WHERE id = ? AND user_id = ?',
    [Number(snapshotId), Number(userId)]
  );
  if (!row) return null;
  const fits = queryAll(
    'SELECT * FROM snapshot_major_fits WHERE snapshot_id = ? ORDER BY fit_score DESC, major_name',
    [Number(row.id)]
  ).map(serializeFitRow);
  return { snapshot: serializeSnapshotRow(row, { includeContent: true }), majors: fits };
}

function groupByCode(items, codeKey = 'code') {
  const map = new Map();
  for (const item of items || []) map.set(item[codeKey], item);
  return map;
}

function diffHolland(before, after) {
  if (!before && !after) return null;
  const beforeGroups = groupByCode(before ? before.groups : []);
  const afterGroups = groupByCode(after ? after.groups : []);
  const codes = [...new Set([...beforeGroups.keys(), ...afterGroups.keys()])];
  return {
    codeBefore: before ? before.code : null,
    codeAfter: after ? after.code : null,
    codeChanged: (before ? before.code : null) !== (after ? after.code : null),
    groups: codes.map((code) => {
      const b = beforeGroups.get(code);
      const a = afterGroups.get(code);
      const beforeSum = b ? b.sum : null;
      const afterSum = a ? a.sum : null;
      return {
        code,
        before: beforeSum,
        after: afterSum,
        delta:
          beforeSum !== null && afterSum !== null ? round(afterSum - beforeSum, 2) : null,
      };
    }),
    rankBefore: before ? before.ranking : [],
    rankAfter: after ? after.ranking : [],
  };
}

function diffMbti(before, after) {
  if (!before && !after) return null;
  const beforePairs = groupByCode(before ? before.pairs : []);
  const afterPairs = groupByCode(after ? after.pairs : []);
  const codes = [...new Set([...beforePairs.keys(), ...afterPairs.keys()])];
  return {
    typeBefore: before ? before.type : null,
    typeAfter: after ? after.type : null,
    typeChanged: (before ? before.type : null) !== (after ? after.type : null),
    pairs: codes.map((code) => {
      const b = beforePairs.get(code);
      const a = afterPairs.get(code);
      const beforeD = b ? b.d : null;
      const afterD = a ? a.d : null;
      return {
        code,
        title: (a && a.title) || (b && b.title) || null,
        before: beforeD,
        after: afterD,
        delta: beforeD !== null && afterD !== null ? round(afterD - beforeD, 2) : null,
        leanBefore: b ? b.lean : null,
        leanAfter: a ? a.lean : null,
        leanChanged: (b ? b.lean : null) !== (a ? a.lean : null),
      };
    }),
  };
}

function scoreKey(row) {
  return [row.subject || '', row.classLevel || '', row.term || '', row.scoreType || ''].join('|');
}

function diffAcademic(before, after) {
  const beforeScores = before ? before.scores || [] : [];
  const afterScores = after ? after.scores || [] : [];
  const beforeMap = new Map(beforeScores.map((row) => [scoreKey(row), row]));
  const afterMap = new Map(afterScores.map((row) => [scoreKey(row), row]));
  const keys = [...new Set([...beforeMap.keys(), ...afterMap.keys()])];
  const changes = keys
    .map((key) => {
      const b = beforeMap.get(key);
      const a = afterMap.get(key);
      const beforeScore = b ? b.score : null;
      const afterScore = a ? a.score : null;
      return {
        subject: (a && a.subject) || (b && b.subject) || null,
        classLevel: (a && a.classLevel) || (b && b.classLevel) || null,
        term: (a && a.term) || (b && b.term) || null,
        scoreType: (a && a.scoreType) || (b && b.scoreType) || 'average',
        before: beforeScore,
        after: afterScore,
        delta:
          beforeScore !== null && afterScore !== null
            ? round(afterScore - beforeScore, 2)
            : null,
        status: !b ? 'added' : !a ? 'removed' : beforeScore === afterScore ? 'unchanged' : 'changed',
      };
    })
    .filter((row) => row.status !== 'unchanged');

  const beforeExam = new Map(((before && before.examScores) || []).map((r) => [r.block, r.score]));
  const afterExam = new Map(((after && after.examScores) || []).map((r) => [r.block, r.score]));
  const blocks = [...new Set([...beforeExam.keys(), ...afterExam.keys()])];
  const examChanges = blocks
    .map((block) => {
      const beforeScore = beforeExam.has(block) ? beforeExam.get(block) : null;
      const afterScore = afterExam.has(block) ? afterExam.get(block) : null;
      return {
        block,
        before: beforeScore,
        after: afterScore,
        delta:
          beforeScore !== null && afterScore !== null
            ? round(afterScore - beforeScore, 2)
            : null,
        status: beforeScore === null ? 'added' : afterScore === null ? 'removed' : 'changed',
      };
    })
    .filter((row) => row.status !== 'changed' || row.delta !== 0);

  return { scores: changes, examScores: examChanges };
}

function selectionKey(row) {
  return [
    row.schoolCode || '',
    row.schoolName || '',
    row.majorName || '',
    row.method || '',
    row.admissionBlock || '',
    row.year,
    row.kind || '',
  ].join('|');
}

function diffTargets(before, after) {
  const beforeList = before || [];
  const afterList = after || [];
  const beforeMap = new Map(beforeList.map((row) => [selectionKey(row), row]));
  const afterMap = new Map(afterList.map((row) => [selectionKey(row), row]));
  return {
    added: [...afterMap.keys()].filter((k) => !beforeMap.has(k)).map((k) => afterMap.get(k)),
    removed: [...beforeMap.keys()].filter((k) => !afterMap.has(k)).map((k) => beforeMap.get(k)),
    keptCount: [...afterMap.keys()].filter((k) => beforeMap.has(k)).length,
  };
}

function diffMajors(fitsA, fitsB) {
  const mapA = new Map((fitsA || []).map((row) => [row.programKey, row]));
  const mapB = new Map((fitsB || []).map((row) => [row.programKey, row]));
  const keys = [...new Set([...mapA.keys(), ...mapB.keys()])];
  const changed = [];
  const added = [];
  const removed = [];
  for (const key of keys) {
    const a = mapA.get(key);
    const b = mapB.get(key);
    if (!a && b) {
      added.push(b);
      continue;
    }
    if (a && !b) {
      removed.push(a);
      continue;
    }
    const delta =
      a.fitScore !== null && b.fitScore !== null ? round(b.fitScore - a.fitScore, 2) : null;
    if (delta !== 0) {
      changed.push({
        programKey: key,
        majorName: b.majorName || a.majorName,
        schoolName: b.schoolName || a.schoolName,
        admissionBlock: b.admissionBlock || a.admissionBlock,
        before: a.fitScore,
        after: b.fitScore,
        delta,
        scoreDeltaBefore: a.scoreDelta,
        scoreDeltaAfter: b.scoreDelta,
      });
    }
  }
  changed.sort((x, y) => Math.abs(y.delta || 0) - Math.abs(x.delta || 0));
  return { added, removed, changed };
}

/**
 * Diff two snapshots of the same user. Returns null when either snapshot is
 * missing or belongs to someone else.
 */
function compareSnapshots(userId, firstId, secondId) {
  const first = getSnapshot(userId, firstId);
  const second = getSnapshot(userId, secondId);
  if (!first || !second) return null;

  const a = first.snapshot;
  const b = second.snapshot;
  const holland = diffHolland(a.hollandScores, b.hollandScores);
  const mbti = diffMbti(a.mbtiScores, b.mbtiScores);
  const academic = diffAcademic(a.academicProfile, b.academicProfile);
  const targets = diffTargets(a.targetMajors, b.targetMajors);
  const majors = diffMajors(first.majors, second.majors);

  const changes = {
    hollandChanged: Boolean(holland && holland.codeChanged),
    mbtiChanged: Boolean(mbti && mbti.typeChanged),
    academicChanged: academic.scores.length > 0 || academic.examScores.length > 0,
    targetsChanged: targets.added.length > 0 || targets.removed.length > 0,
    majorsChanged: majors.added.length > 0 || majors.removed.length > 0 || majors.changed.length > 0,
  };

  return {
    from: { ...a, majors: first.majors },
    to: { ...b, majors: second.majors },
    changes,
    holland,
    mbti,
    academic,
    targets,
    majors,
    summary: {
      hollandChanged: changes.hollandChanged,
      mbtiChanged: changes.mbtiChanged,
      scoreChanges: academic.scores.length + academic.examScores.length,
      targetChanges: targets.added.length + targets.removed.length,
      majorChanges: majors.added.length + majors.removed.length + majors.changed.length,
      identical: !Object.values(changes).some(Boolean),
    },
  };
}

module.exports = {
  MAX_MAJORS_PER_SNAPSHOT,
  SNAPSHOT_SOURCES,
  captureSnapshot,
  listSnapshots,
  getSnapshot,
  compareSnapshots,
  computeContentHash,
  deriveMbtiType,
  buildHollandPayload,
  buildMbtiPayload,
};
