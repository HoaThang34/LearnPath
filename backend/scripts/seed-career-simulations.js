'use strict';

// Inserts the career simulation scripts from src/data/simulations/*.json into
// the auth database. The schema already exists (v10), so this script is the
// only way to add a simulation to an existing database.
//
//   node scripts/seed-career-simulations.js                    # dry-run, no writes
//   node scripts/seed-career-simulations.js --apply            # backup + insert missing
//   node scripts/seed-career-simulations.js --apply --update-existing
//                                                              # + overwrite rows whose
//                                                              #   content drifted from
//                                                              #   the seed JSON
//
// Existing major_code rows are never modified unless --update-existing is
// passed, so the default run is safe to re-run. Every write run copies
// auth.db to <path>.seed-backup-<stamp> before the first change.

const fs = require('node:fs');
const { isDeepStrictEqual } = require('node:util');
const {
  AUTH_DB_PATH,
  getAuthDb,
  queryAll,
  runSql,
  saveAuthDb,
  listSimulationSeedFiles,
  seedCareerSimulationDefaults,
} = require('../src/auth/authDb');

const APPLY = process.argv.includes('--apply');
const UPDATE_EXISTING = process.argv.includes('--update-existing');
const DRY_RUN = !APPLY;
const SUPPORTED_ROUND_TYPES = ['troubleshooting', 'logic_sequencer', 'pid_tuning'];

const CONTENT_COLUMNS = [
  ['major_name', 'majorName'],
  ['industry_cluster', 'industryCluster'],
  ['badge_title', 'badgeTitle'],
  ['overview_json', 'overview'],
  ['day_in_life_json', 'dayInLife'],
  ['game_rounds_json', 'gameRounds'],
  ['reality_json', 'realityCheck'],
  ['riasec_json', 'riasecMapping'],
  ['admission_json', 'admissionReference'],
];

function loadSeeds() {
  const files = listSimulationSeedFiles();
  if (files.length === 0) {
    throw new Error('No simulation seed files found in src/data/simulations.');
  }

  return files.map((file) => {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      throw new Error(`${file}: invalid JSON (${error.message})`);
    }
    if (!data || !data.majorCode || !data.majorName || !data.industryCluster) {
      throw new Error(`${file}: missing majorCode / majorName / industryCluster`);
    }
    if (!Array.isArray(data.gameRounds) || data.gameRounds.length === 0) {
      throw new Error(`${file}: gameRounds must be a non-empty array`);
    }
    for (const round of data.gameRounds) {
      if (!SUPPORTED_ROUND_TYPES.includes(round.type)) {
        throw new Error(
          `${file}: round ${round.roundId} has unsupported type "${round.type}" ` +
            `(expected one of ${SUPPORTED_ROUND_TYPES.join(', ')})`
        );
      }
    }
    return { file, data };
  });
}

// Returns the content columns of a stored row that differ from the seed.
function driftedColumns(row, data) {
  const drifted = [];
  for (const [column, key] of CONTENT_COLUMNS) {
    const stored = column.endsWith('_json') ? JSON.parse(row[column]) : row[column];
    if (!isDeepStrictEqual(stored, data[key])) drifted.push(column);
  }
  return drifted;
}

function createBackup() {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').replace(/\..+/, '');
  const backupPath = `${AUTH_DB_PATH}.seed-backup-${stamp}`;
  fs.copyFileSync(AUTH_DB_PATH, backupPath);
  return backupPath;
}

async function main() {
  const seeds = loadSeeds();
  console.log(`Auth DB: ${AUTH_DB_PATH}`);
  console.log(`Simulation scripts found: ${seeds.length}`);

  let existingRows = new Map();
  if (DRY_RUN) {
    if (!fs.existsSync(AUTH_DB_PATH)) {
      throw new Error(`Auth DB not found at ${AUTH_DB_PATH}.`);
    }
    const initSqlJs = require('sql.js');
    const SQL = await initSqlJs();
    const db = new SQL.Database(fs.readFileSync(AUTH_DB_PATH));
    const stmt = db.prepare('SELECT major_code, major_name, industry_cluster, badge_title, overview_json, day_in_life_json, game_rounds_json, reality_json, riasec_json, admission_json FROM career_simulations');
    while (stmt.step()) {
      const row = stmt.getAsObject();
      existingRows.set(String(row.major_code).toLowerCase(), row);
    }
    stmt.free();
    db.close();
  } else {
    await getAuthDb();
    for (const row of queryAll(
      `SELECT major_code, major_name, industry_cluster, badge_title, overview_json,
              day_in_life_json, game_rounds_json, reality_json, riasec_json, admission_json
         FROM career_simulations`
    )) {
      existingRows.set(String(row.major_code).toLowerCase(), row);
    }
  }

  const missing = [];
  const drifted = [];
  for (const { file, data } of seeds) {
    const row = existingRows.get(data.majorCode.toLowerCase());
    if (!row) {
      missing.push({ file, data });
      continue;
    }
    const columns = driftedColumns(row, data);
    if (columns.length > 0) drifted.push({ file, data, columns });
  }

  for (const { data } of seeds) {
    const state = missing.some((item) => item.data.majorCode === data.majorCode)
      ? DRY_RUN
        ? 'WILL INSERT'
        : 'inserted'
      : drifted.some((item) => item.data.majorCode === data.majorCode)
        ? UPDATE_EXISTING
          ? DRY_RUN
            ? 'WILL UPDATE'
            : 'updated'
          : 'already in DB (kept as is; pass --update-existing to sync)'
        : 'already in DB (in sync)';
    console.log(`  ${data.majorCode.padEnd(10)} ${data.majorName} — ${state}`);
  }

  if (drifted.length > 0 && !UPDATE_EXISTING && !DRY_RUN) {
    console.log(
      `\nNote: ${drifted.length} existing row(s) differ from the seed JSON ` +
        `(e.g. ${drifted[0].data.majorCode}: ${drifted[0].columns.join(', ')}). ` +
        'They were left untouched.'
    );
  }

  if (DRY_RUN) {
    console.log(`\nMissing simulations: ${missing.length}. Drifted rows: ${drifted.length}.`);
    console.log(
      'Dry run only. Re-run with --apply to write ' +
        '(a backup of auth.db is created first).'
    );
    return;
  }

  const willUpdate = UPDATE_EXISTING ? drifted : [];
  if (missing.length === 0 && willUpdate.length === 0) {
    console.log('\nNothing to write. Auth DB untouched.');
    return;
  }

  const backupPath = createBackup();
  console.log(`Backup created: ${backupPath}`);

  // Same idempotent routine used by the schema bootstrap (inserts only).
  seedCareerSimulationDefaults(await getAuthDb());

  for (const { data, columns } of willUpdate) {
    const assignments = columns.map((column) => `${column} = ?`).join(', ');
    const values = columns.map((column) => {
      const entry = CONTENT_COLUMNS.find(([col]) => col === column);
      const value = data[entry[1]];
      return column.endsWith('_json') ? JSON.stringify(value) : value;
    });
    runSql(
      `UPDATE career_simulations SET ${assignments}, updated_at = ? WHERE major_code = ?`,
      [...values, Date.now(), data.majorCode]
    );
    console.log(`  Updated ${data.majorCode}: ${columns.join(', ')}`);
  }

  saveAuthDb();
  console.log(
    `\nMissing simulations inserted: ${missing.length}. ` +
      `Rows updated: ${willUpdate.length}. Auth DB saved.`
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
