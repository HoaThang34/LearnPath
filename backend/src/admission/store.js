'use strict';

// Read-only access to `program_admission_stats` (plan §3.1).
//
// The table is additive to the admission DB; every helper here tolerates a
// database that has not been migrated yet by returning an explicit
// `available: false` instead of throwing, so the UI can say
// "Chưa có dữ liệu tình hình tuyển sinh" rather than a 500.
//
// Indicators are read as stored (computed once by the ETL) — the API never
// re-derives B/D/G from raw columns, so the DB stays the single source of
// truth for what was imported.

const { queryAll, queryOne } = require('../database/db');
const { scoreDelta } = require('./stats');

const TABLE = 'program_admission_stats';

// Fixed labels from the plan: B is never "độ hot"/"sức nóng".
const LABELS = {
  fulfillmentRate: 'Tỷ lệ thực hiện chỉ tiêu',
  nv1InterestRatio: 'Mức quan tâm NV1',
  yoyEnrollmentGrowth: 'Xu hướng nhập học',
  scoreDelta: 'Chênh lệch điểm',
  noData: 'Chưa có dữ liệu',
};

const NV1_STATUS = {
  NO_DATA: 'NO_DATA',
  AVAILABLE: 'AVAILABLE',
};

function normalizeName(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

let tableCheckCache;

/**
 * True when the running admission DB actually has the table. Cached per
 * process because the schema only changes when the DB file is replaced.
 */
function hasStatsTable() {
  if (tableCheckCache !== undefined) return tableCheckCache;
  try {
    const row = queryOne(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      [TABLE]
    );
    tableCheckCache = Boolean(row);
  } catch (error) {
    // getDb() has not been awaited yet, or the DB is mid-reload.
    tableCheckCache = false;
  }
  return tableCheckCache;
}

function resetTableCheckCache() {
  tableCheckCache = undefined;
}

function toYearRow(row) {
  const nv1 = row.nv1_interest_ratio;
  return {
    year: Number(row.year),
    admissionRound: row.admission_round,
    quota: row.quota === null || row.quota === undefined ? null : Number(row.quota),
    admittedCount:
      row.admitted_count === null || row.admitted_count === undefined
        ? null
        : Number(row.admitted_count),
    confirmedCount:
      row.confirmed_count === null || row.confirmed_count === undefined
        ? null
        : Number(row.confirmed_count),
    enrolledCount:
      row.enrolled_count === null || row.enrolled_count === undefined
        ? null
        : Number(row.enrolled_count),
    nv1Count: row.nv1_count === null || row.nv1_count === undefined ? null : Number(row.nv1_count),
    fulfillmentRate:
      row.fulfillment_rate === null || row.fulfillment_rate === undefined
        ? null
        : Number(row.fulfillment_rate),
    overQuota: Boolean(Number(row.over_quota || 0)),
    nv1InterestRatio: nv1 === null || nv1 === undefined ? null : Number(nv1),
    // NO_DATA is what the agent tool reports; the UI maps it to
    // "Chưa có dữ liệu". Never inferred from admitted_count.
    nv1Status: nv1 === null || nv1 === undefined ? NV1_STATUS.NO_DATA : NV1_STATUS.AVAILABLE,
    yoyEnrollmentGrowth:
      row.yoy_enrollment_growth === null || row.yoy_enrollment_growth === undefined
        ? null
        : Number(row.yoy_enrollment_growth),
    yoyGrowthReason: row.yoy_growth_reason || null,
    cutoff:
      row.cutoff_score === null || row.cutoff_score === undefined
        ? null
        : {
            score: Number(row.cutoff_score),
            scale: row.cutoff_scale === null || row.cutoff_scale === undefined ? null : Number(row.cutoff_scale),
            method: row.cutoff_method || null,
            all: parseCutoffs(row.cutoff_scores_json),
          },
    dataStatus: row.data_status,
    isNewProgram: Boolean(Number(row.is_new_program || 0)),
  };
}

function parseCutoffs(json) {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('[admission-stats] cutoff_scores_json is not valid JSON:', error.message);
    return [];
  }
}

function groupPrograms(rows) {
  const byKey = new Map();
  for (const row of rows) {
    const key = row.program_key;
    if (!byKey.has(key)) {
      byKey.set(key, {
        programKey: key,
        programName: row.program_name,
        programCode: row.program_code || null,
        standardMajorCode: row.standard_major_code || null,
        standardMajorName: row.standard_major_name || null,
        schoolCode: row.ma_truong,
        years: [],
      });
    }
    byKey.get(key).years.push(toYearRow(row));
  }
  const programs = [...byKey.values()];
  for (const program of programs) {
    program.years.sort((a, b) => a.year - b.year);
  }
  programs.sort((a, b) =>
    String(a.programName || '').localeCompare(String(b.programName || ''), 'vi')
  );
  return programs;
}

/** Per-year totals used by the 3-year chart header. */
function buildTotals(programs) {
  const byYear = new Map();
  for (const program of programs) {
    for (const year of program.years) {
      if (!byYear.has(year.year)) {
        byYear.set(year.year, { year: year.year, programs: 0, quota: 0, enrolled: 0, missingEnrolled: 0 });
      }
      const bucket = byYear.get(year.year);
      bucket.programs += 1;
      if (year.quota !== null) bucket.quota += year.quota;
      if (year.enrolledCount !== null) bucket.enrolled += year.enrolledCount;
      else bucket.missingEnrolled += 1;
    }
  }
  return [...byYear.values()].sort((a, b) => a.year - b.year);
}

function getSourceMeta(rows) {
  const seen = new Map();
  for (const row of rows) {
    const key = [row.source_type, row.source_name, row.source_url].join('|');
    if (!seen.has(key)) {
      seen.set(key, {
        type: row.source_type || null,
        name: row.source_name || null,
        url: row.source_url || null,
      });
    }
  }
  return [...seen.values()];
}

function schoolInfo(maTruong) {
  if (!maTruong) return null;
  try {
    const row = queryOne('SELECT ma_truong, ten_truong FROM truong WHERE ma_truong = ?', [maTruong]);
    return row ? { maTruong: row.ma_truong, tenTruong: row.ten_truong } : { maTruong, tenTruong: null };
  } catch (error) {
    return { maTruong, tenTruong: null };
  }
}

/**
 * Best-effort mapping from a rubric major name (CareerMap drawer) to a
 * program row. Returns { program, confidence } with confidence in
 * `exact | standard | partial | null`. Partial matches are surfaced to the
 * caller so the UI can say the data is "tương ứng" instead of exact.
 */
function findProgramByMajorName(maTruong, majorName) {
  const query = normalizeName(majorName);
  if (!query) return { program: null, confidence: null };

  const rows = queryAll(
    `SELECT * FROM ${TABLE} WHERE ma_truong = ? ORDER BY year DESC`,
    [maTruong]
  );
  if (rows.length === 0) return { program: null, confidence: null };
  const programs = groupPrograms(rows);

  const exact = programs.find((p) => normalizeName(p.programName) === query);
  if (exact) return { program: exact, confidence: 'exact' };

  const standard = programs.find((p) => normalizeName(p.standardMajorName) === query);
  if (standard) return { program: standard, confidence: 'standard' };

  const partial =
    programs.find((p) => {
      const name = normalizeName(p.programName);
      return name.includes(query) || query.includes(name);
    }) ||
    programs.find((p) => {
      const name = normalizeName(p.standardMajorName);
      return Boolean(name) && (name.includes(query) || query.includes(name));
    });
  if (partial) return { program: partial, confidence: 'partial' };

  return { program: null, confidence: null };
}

/**
 * GET /api/tinh-hinh-tuyen-sinh
 *
 *   ?ma_truong=BKA              school filter (optional)
 *   &program_key=BKA|CNTT...    one program, all years
 *   &major_name=...             match a rubric major name (with confidence)
 *   &year=2025                  restrict to one year
 *   &limit=&offset=             pagination over programs
 */
function getAdmissionStats(query = {}) {
  if (!hasStatsTable()) {
    return {
      available: false,
      reason: 'chua_co_bang_tinh_hinh_tuyen_sinh',
      message:
        'Bảng tình hình tuyển sinh chưa được nhập vào cơ sở dữ liệu. Chạy ' +
        'scripts/import-program-stats.js để nạp dữ liệu.',
      data: null,
    };
  }

  const maTruong = typeof query.ma_truong === 'string' ? query.ma_truong.trim().slice(0, 32) : '';
  const programKey =
    typeof query.program_key === 'string' ? query.program_key.trim().slice(0, 300) : '';
  const majorName =
    typeof query.major_name === 'string' ? query.major_name.trim().slice(0, 300) : '';
  const yearRaw = query.year;
  const year =
    yearRaw === undefined || yearRaw === '' || yearRaw === null ? null : Number(yearRaw);
  if (year !== null && !Number.isInteger(year)) {
    const error = new Error('year must be an integer');
    error.statusCode = 400;
    throw error;
  }

  const limitRaw = query.limit === undefined ? 200 : Number(query.limit);
  const offsetRaw = query.offset === undefined ? 0 : Number(query.offset);
  if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 500) {
    const error = new Error('limit must be an integer between 1 and 500');
    error.statusCode = 400;
    throw error;
  }
  if (!Number.isInteger(offsetRaw) || offsetRaw < 0) {
    const error = new Error('offset must be a non-negative integer');
    error.statusCode = 400;
    throw error;
  }

  const clauses = [];
  const params = [];
  if (maTruong) {
    clauses.push('ma_truong = ?');
    params.push(maTruong);
  }
  if (programKey) {
    clauses.push('program_key = ?');
    params.push(programKey);
  }
  if (year !== null) {
    clauses.push('year = ?');
    params.push(year);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  // When a single program is requested, pagination must not split its years.
  const paged = Boolean(programKey);
  const rows = paged
    ? queryAll(`SELECT * FROM ${TABLE} ${where} ORDER BY program_name, year`, params)
    : queryAll(
        `SELECT * FROM ${TABLE} ${where} ORDER BY program_name, year LIMIT ? OFFSET ?`,
        [...params, limitRaw, offsetRaw]
      );

  const programs = groupPrograms(rows);

  // major_name mode: narrow to the single best match and report confidence.
  if (majorName && !programKey) {
    const found = findProgramByMajorName(maTruong, majorName);
    const match = {
      query: majorName,
      confidence: found.confidence,
      programKey: found.program ? found.program.programKey : null,
      programName: found.program ? found.program.programName : null,
    };
    const narrowed = found.program ? [found.program] : [];
    // Re-read the raw rows of the matched program so sources stay accurate.
    const matchedRows = found.program
      ? queryAll(
          `SELECT * FROM ${TABLE} WHERE program_key = ?${year !== null ? ' AND year = ?' : ''} ORDER BY year`,
          year !== null ? [found.program.programKey, year] : [found.program.programKey]
        )
      : [];
    return {
      available: true,
      data: {
        school: schoolInfo(maTruong || (found.program && found.program.schoolCode)),
        match,
        programs: narrowed,
        totals: buildTotals(narrowed),
        sources: getSourceMeta(matchedRows),
        labels: LABELS,
        year,
      },
    };
  }

  const totalRows = paged
    ? programs.length
    : Number(
        queryOne(`SELECT COUNT(*) AS total FROM ${TABLE} ${where}`, params)?.total || 0
      );

  return {
    available: true,
    data: {
      school: schoolInfo(maTruong),
      match: null,
      programs,
      totals: buildTotals(programs),
      sources: getSourceMeta(rows),
      labels: LABELS,
      year,
      pagination: { total: totalRows, limit: limitRaw, offset: offsetRaw },
    },
  };
}

/**
 * Δ for one row: student score − that year's cutoff (null when either side
 * is missing). Exposed so the panel and the agent tool share one formula.
 */
function scoreDeltaForRow(yearRow, studentScore) {
  if (!yearRow || !yearRow.cutoff) return null;
  return scoreDelta(Number(studentScore), yearRow.cutoff.score);
}

module.exports = {
  LABELS,
  NV1_STATUS,
  TABLE,
  hasStatsTable,
  resetTableCheckCache,
  getAdmissionStats,
  findProgramByMajorName,
  scoreDeltaForRow,
  normalizeName,
};
