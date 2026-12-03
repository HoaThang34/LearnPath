'use strict';

// Additive migration for de_an_tuyen_sinh: add the `nam` column and import
// the 18 admission proposals collected for 2027. The existing 2026 rows are
// never touched (they backfill to nam = 2026 via the column default).
//
// Usage:
//   node scripts/import-de-an-2027.js                  # dry run (default)
//   node scripts/import-de-an-2027.js --apply          # write to the DB
//
// Safety rules (AGENTS.md):
//   - Dry run by default; nothing is written without --apply.
//   - Writes go through admissionWrite.writeAdmission: backup, transaction,
//     PRAGMA quick_check, atomic file replacement.
//   - The schema change is additive (ALTER TABLE ... ADD COLUMN); the DB is
//     never rebuilt (no db:init).
//   - Rows are inserted with a WHERE NOT EXISTS guard on (ma_truong, nam)
//     so re-running the script never duplicates data.

const fs = require('fs');
const path = require('path');
const { writeAdmission } = require('../src/admin/admissionWrite');

const DATA_DIR = path.join(__dirname, '../../data/de_an_tuyen_sinh_2027');
const YEAR = 2027;

function parseProposal(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const filename = path.basename(filePath, '.md');
  const match = filename.match(/\[(\w+)\]\s*-\s*\[(.+?)\]/);
  const sourceMatch = content.match(
    /\*\*Nguồn tham khảo:\*\*\s*\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/
  );
  return {
    ma_truong: match ? match[1] : '',
    ten_truong: match ? match[2] : filename,
    noi_dung: content,
    // D7: 2027 rows carry the source URL; 2026 rows keep ''.
    nguon: sourceMatch ? sourceMatch[1] : '',
  };
}

function listProposals() {
  if (!fs.existsSync(DATA_DIR)) {
    throw new Error(`Source folder not found: ${DATA_DIR}`);
  }
  const files = fs
    .readdirSync(DATA_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort();
  return files.map((file) => ({ file, ...parseProposal(path.join(DATA_DIR, file)) }));
}

function readTableState(db) {
  const table = db.exec(
    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='de_an_tuyen_sinh'"
  );
  if (!table.length || !table[0].values[0][0]) {
    throw new Error('de_an_tuyen_sinh table not found in the database');
  }
  const info = db.exec('PRAGMA table_info(de_an_tuyen_sinh)');
  const columns = info.length ? info[0].values.map((row) => row[1]) : [];
  const total = db.exec('SELECT COUNT(*) FROM de_an_tuyen_sinh')[0].values[0][0];
  const byYearSql = columns.includes('nam')
    ? 'SELECT nam, COUNT(*) FROM de_an_tuyen_sinh GROUP BY nam ORDER BY nam'
    : "SELECT NULL, COUNT(*) FROM de_an_tuyen_sinh";
  const byYear = db.exec(byYearSql);
  const existing2027 = columns.includes('nam')
    ? db.exec(`SELECT COUNT(*) FROM de_an_tuyen_sinh WHERE nam = ${YEAR}`)[0].values[0][0]
    : 0;
  const duplicateKeys = columns.includes('nam')
    ? db.exec(
        'SELECT COUNT(*) FROM (SELECT ma_truong, nam FROM de_an_tuyen_sinh GROUP BY ma_truong, nam HAVING COUNT(*) > 1)'
      )[0].values[0][0]
    : 0;
  const duplicateCodes = db.exec(
    'SELECT COUNT(*) FROM (SELECT ma_truong FROM de_an_tuyen_sinh GROUP BY ma_truong HAVING COUNT(*) > 1)'
  )[0].values[0][0];
  return { columns, total, byYear: byYear.length ? byYear[0].values : [], existing2027, duplicateKeys, duplicateCodes };
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');

  const proposals = listProposals();
  const invalid = proposals.filter((p) => !p.ma_truong);
  if (invalid.length) {
    throw new Error(
      `Cannot parse school code from: ${invalid.map((p) => p.file).join(', ')}`
    );
  }

  const { getDb } = require('../src/database/db');
  const db = await getDb();
  const state = readTableState(db);

  console.log(`Source: ${DATA_DIR} (${proposals.length} files, year ${YEAR})`);
  console.log(`Table: de_an_tuyen_sinh — ${state.total} rows`);
  console.log(`Columns: ${state.columns.join(', ')}`);
  for (const [nam, count] of state.byYear) {
    console.log(`  nam=${nam === null ? '(no column)' : nam}: ${count} rows`);
  }
  console.log(`Rows for ${YEAR} already present: ${state.existing2027}`);
  console.log(`Duplicate (ma_truong, nam) keys: ${state.duplicateKeys}`);
  console.log(`Schools with more than one row: ${state.duplicateCodes}`);

  if (state.duplicateKeys > 0) {
    throw new Error(
      'Duplicate (ma_truong, nam) keys exist; the unique index would fail. Clean them first.'
    );
  }

  const pending = [];
  for (const row of proposals) {
    const exists = state.columns.includes('nam')
      ? db.exec(
          `SELECT COUNT(*) FROM de_an_tuyen_sinh WHERE ma_truong = '${row.ma_truong.replace(/'/g, "''")}' AND nam = ${YEAR}`
        )[0].values[0][0]
      : 0;
    if (!exists) pending.push(row);
  }
  console.log(`Rows to insert: ${pending.length} of ${proposals.length}`);
  for (const row of pending) {
    console.log(`  + [${row.ma_truong}] ${row.ten_truong} (nguon: ${row.nguon || 'empty'})`);
  }

  if (!apply) {
    console.log('\nDry run only. Re-run with --apply to write (a backup is created first).');
    return;
  }

  const inserted = await writeAdmission(
    (wdb) => {
      const info = wdb.exec('PRAGMA table_info(de_an_tuyen_sinh)');
      const columns = info.length ? info[0].values.map((row) => row[1]) : [];
      if (!columns.includes('nam')) {
        wdb.run('ALTER TABLE de_an_tuyen_sinh ADD COLUMN nam INTEGER NOT NULL DEFAULT 2026');
      }
      // Existing rows keep their year: everything without a tag is 2026 data.
      wdb.run('UPDATE de_an_tuyen_sinh SET nam = 2026 WHERE nam IS NULL');

      let count = 0;
      const stmt = wdb.prepare(
        'INSERT INTO de_an_tuyen_sinh (ma_truong, ten_truong, noi_dung, nguon, nam) ' +
          'SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS ' +
          '(SELECT 1 FROM de_an_tuyen_sinh WHERE ma_truong = ? AND nam = ?)'
      );
      for (const row of pending) {
        stmt.run([row.ma_truong, row.ten_truong, row.noi_dung, row.nguon, YEAR, row.ma_truong, YEAR]);
        count += wdb.getRowsModified();
      }
      stmt.free();

      wdb.run(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_de_an_ma_nam ON de_an_tuyen_sinh(ma_truong, nam)'
      );
      return count;
    },
    { backup: true, reason: 'import-de-an-2027' }
  );

  console.log(`\nInserted ${inserted} rows (backup created, quick_check passed).`);
  console.log('Restart the backend if it is running so it reloads the database.');
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Migration failed:', error.message);
    process.exit(1);
  });
}

module.exports = { parseProposal, listProposals, DATA_DIR, YEAR };
