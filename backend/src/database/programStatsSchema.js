'use strict';

// Single source of truth for the `program_admission_stats` DDL.
// Used by database/init.js (full rebuild) and by
// scripts/import-program-stats.js (additive migration on an existing DB),
// so the two paths can never drift apart.

const PROGRAM_ADMISSION_STATS_DDL = `
  CREATE TABLE IF NOT EXISTS program_admission_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ma_truong TEXT NOT NULL,
    program_name TEXT NOT NULL,
    program_key TEXT NOT NULL,
    program_code TEXT,
    standard_major_code TEXT,
    standard_major_name TEXT,
    year INTEGER NOT NULL,
    admission_round TEXT NOT NULL DEFAULT 'dai_hoc_chinh_quy',
    quota INTEGER,
    admitted_count INTEGER,
    confirmed_count INTEGER,
    enrolled_count INTEGER,
    nv1_count INTEGER,
    cutoff_score REAL,
    cutoff_scale INTEGER,
    cutoff_method TEXT,
    cutoff_scores_json TEXT,
    fulfillment_rate REAL,
    nv1_interest_ratio REAL,
    yoy_enrollment_growth REAL,
    yoy_growth_reason TEXT,
    over_quota INTEGER DEFAULT 0,
    is_new_program INTEGER DEFAULT 0,
    data_status TEXT NOT NULL DEFAULT 'partial',
    source_type TEXT,
    source_name TEXT,
    source_url TEXT,
    imported_at INTEGER NOT NULL
  )
`;

const PROGRAM_ADMISSION_STATS_INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_program_stats_key_year ON program_admission_stats(program_key, year)',
  'CREATE INDEX IF NOT EXISTS idx_program_stats_ma_truong ON program_admission_stats(ma_truong)',
  'CREATE INDEX IF NOT EXISTS idx_program_stats_year ON program_admission_stats(year)',
];

function ensureProgramStatsSchema(db) {
  db.run(PROGRAM_ADMISSION_STATS_DDL);
  for (const statement of PROGRAM_ADMISSION_STATS_INDEXES) db.run(statement);
}

module.exports = { PROGRAM_ADMISSION_STATS_DDL, PROGRAM_ADMISSION_STATS_INDEXES, ensureProgramStatsSchema };
