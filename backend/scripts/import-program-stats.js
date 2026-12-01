'use strict';

// Import parsed school admission statistics (program_admission_stats).
//
// Usage:
//   node scripts/import-program-stats.js                  # dry run (default)
//   node scripts/import-program-stats.js --apply          # write to the DB
//   node scripts/import-program-stats.js --json <path>    # alternate source
//
// Safety rules (AGENTS.md):
//   - Dry run by default; nothing is written without --apply.
//   - Writes go through admissionWrite.writeAdmission: first-write backup,
//     transaction, PRAGMA quick_check, atomic file replacement.
//   - The table is created additively (CREATE TABLE IF NOT EXISTS) so an
//     existing admission DB is never rebuilt (no db:init).
//   - Indicators (B, D, G) are recomputed here from raw Q/N so they always
//     match backend/src/admission/stats.js; missing inputs stay NULL.

const fs = require('fs');
const path = require('path');
const { writeAdmission } = require('../src/admin/admissionWrite');
const { ensureProgramStatsSchema } = require('../src/database/programStatsSchema');
const { buildIndicators } = require('../src/admission/stats');

const DEFAULT_JSON = path.join(
  __dirname,
  '../../data/tinh_hinh_tuyen_sinh/hust_tuyen_sinh_2024_2026.json'
);

function normalizeName(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function programKey(row) {
  return `${row.schoolCode}|${normalizeName(row.programName)}`;
}

/**
 * Pick the representative cutoff for Δ comparisons: THPT (scale 30) first —
 * it matches the scale used by academic/exam scores — then any scale-30
 * method, then the first available. All methods stay in cutoff_scores_json.
 */
function pickPrimaryCutoff(cutoffs) {
  if (!Array.isArray(cutoffs) || cutoffs.length === 0) {
    return { score: null, scale: null, method: null };
  }
  const thpt = cutoffs.find((c) => c.method === 'THPT');
  const scale30 = cutoffs.find((c) => c.scale === 30);
  const chosen = thpt || scale30 || cutoffs[0];
  return { score: chosen.score, scale: chosen.scale, method: chosen.method };
}

function buildDbRows(sourceRows, importedAt) {
  // Group by program so G (YoY growth) can see the previous year.
  const byKey = new Map();
  for (const row of sourceRows) {
    const key = programKey(row);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(row);
  }

  const dbRows = [];
  for (const [key, rows] of byKey) {
    const sorted = [...rows].sort((a, b) => a.year - b.year);
    for (let i = 0; i < sorted.length; i += 1) {
      const row = sorted[i];
      const previous = i > 0 ? sorted[i - 1] : null;
      // Only the immediately previous calendar year counts as "previous".
      const previousRow = previous && previous.year === row.year - 1 ? previous : null;
      const indicators = buildIndicators(
        {
          quota: row.quota,
          enrolledCount: row.enrolledCount,
          nv1Count: row.nv1Count ?? null,
          isNewProgram: row.isNewProgram,
        },
        previousRow
          ? { quota: previous.quota, enrolledCount: previous.enrolledCount, nv1Count: previous.nv1Count ?? null }
          : null
      );
      const cutoff = pickPrimaryCutoff(row.cutoffScores);
      dbRows.push({
        ma_truong: row.schoolCode,
        program_name: normalizeName(row.programName),
        program_key: key,
        program_code: row.programCode ?? null,
        standard_major_code: row.standardMajorCode ?? null,
        standard_major_name: normalizeName(row.standardMajorName) || null,
        year: row.year,
        admission_round: row.admissionRound,
        quota: Number.isFinite(row.quota) ? row.quota : null,
        admitted_count: Number.isFinite(row.admittedCount) ? row.admittedCount : null,
        confirmed_count: Number.isFinite(row.confirmedCount) ? row.confirmedCount : null,
        enrolled_count: Number.isFinite(row.enrolledCount) ? row.enrolledCount : null,
        nv1_count: Number.isFinite(row.nv1Count) ? row.nv1Count : null,
        cutoff_score: cutoff.score,
        cutoff_scale: cutoff.scale,
        cutoff_method: cutoff.method,
        cutoff_scores_json: JSON.stringify(row.cutoffScores || []),
        fulfillment_rate: indicators.fulfillmentRate,
        nv1_interest_ratio: indicators.nv1InterestRatio,
        yoy_enrollment_growth: indicators.yoyEnrollmentGrowth,
        yoy_growth_reason: indicators.yoyGrowthReason,
        over_quota: indicators.overQuota ? 1 : 0,
        is_new_program: indicators.isNewProgram ? 1 : 0,
        data_status: indicators.dataStatus,
        source_type: row.sourceType ?? null,
        source_name: row.sourceName ?? null,
        source_url: row.sourceUrl ?? null,
        imported_at: importedAt,
        _key: key,
      });
    }
  }
  return dbRows;
}

const INSERT_COLUMNS = [
  'ma_truong', 'program_name', 'program_key', 'program_code',
  'standard_major_code', 'standard_major_name', 'year', 'admission_round',
  'quota', 'admitted_count', 'confirmed_count', 'enrolled_count', 'nv1_count',
  'cutoff_score', 'cutoff_scale', 'cutoff_method', 'cutoff_scores_json',
  'fulfillment_rate', 'nv1_interest_ratio', 'yoy_enrollment_growth',
  'yoy_growth_reason', 'over_quota', 'is_new_program', 'data_status',
  'source_type', 'source_name', 'source_url', 'imported_at',
];

function insertRow(db, row) {
  const placeholders = INSERT_COLUMNS.map(() => '?').join(', ');
  db.run(
    `INSERT INTO program_admission_stats (${INSERT_COLUMNS.join(', ')}) VALUES (${placeholders})`,
    INSERT_COLUMNS.map((column) => row[column] ?? null)
  );
}

function summarize(rows) {
  const byYear = {};
  let nv1Missing = 0;
  let overQuota = 0;
  let newPrograms = 0;
  for (const row of rows) {
    byYear[row.year] = byYear[row.year] || { rows: 0, quota: 0, enrolled: 0 };
    byYear[row.year].rows += 1;
    if (Number.isFinite(row.quota)) byYear[row.year].quota += row.quota;
    if (Number.isFinite(row.enrolled_count)) byYear[row.year].enrolled += row.enrolled_count;
    if (row.nv1_interest_ratio === null) nv1Missing += 1;
    if (row.over_quota) overQuota += 1;
    if (row.is_new_program) newPrograms += 1;
  }
  return { byYear, nv1Missing, overQuota, newPrograms };
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const jsonIndex = args.indexOf('--json');
  const jsonPath = jsonIndex >= 0 && args[jsonIndex + 1]
    ? path.resolve(args[jsonIndex + 1])
    : DEFAULT_JSON;

  if (!fs.existsSync(jsonPath)) {
    throw new Error(`Source JSON not found: ${jsonPath}. Run scripts/parse-school-stats-pdf.js first.`);
  }

  const payload = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  if (!Array.isArray(payload.rows) || payload.rows.length === 0) {
    throw new Error(`Source JSON has no rows: ${jsonPath}`);
  }

  const importedAt = Date.now();
  const dbRows = buildDbRows(payload.rows, importedAt);
  const summary = summarize(dbRows);

  console.log(`Source: ${jsonPath}`);
  console.log(`Rows to import: ${dbRows.length} (${Object.keys(summary.byYear).length} years)`);
  for (const [year, value] of Object.entries(summary.byYear).sort()) {
    console.log(
      `  ${year}: rows=${value.rows} quotaSum=${value.quota} enrolledSum=${value.enrolled}`
    );
  }
  console.log(
    `  data: nv1_missing=${summary.nv1Missing} over_quota=${summary.overQuota} new_programs=${summary.newPrograms}`
  );

  if (!apply) {
    console.log('\nDry run only. Re-run with --apply to write (a backup is created first).');
    return;
  }

  const result = await writeAdmission(
    (db) => {
      ensureProgramStatsSchema(db);
      // Idempotent re-import: replace this source's rows instead of duplicating.
      const existing = db.exec(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='program_admission_stats'"
      );
      if (!existing.length || !existing[0].values[0][0]) {
        throw new Error('program_admission_stats table was not created');
      }
      db.run(
        `DELETE FROM program_admission_stats
          WHERE source_type = ? AND source_name = ?`,
        [payload.sourceType ?? null, payload.sourceName ?? null]
      );
      for (const row of dbRows) insertRow(db, row);
      return dbRows.length;
    },
    { backup: true, reason: 'import-program-stats' }
  );

  console.log(`\nImported ${result} rows (backup created, quick_check passed).`);
  console.log('Restart the backend if it is running so it reloads the database.');
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Import failed:', error.message);
    process.exit(1);
  });
}

module.exports = { buildDbRows, pickPrimaryCutoff, programKey, normalizeName };
