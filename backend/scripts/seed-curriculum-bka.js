'use strict';

/**
 * Seed chương trình học cho các ngành Đại học Bách khoa Hà Nội (BKA).
 *
 * Nguồn dữ liệu: backend/src/data/curriculum_bka.json
 * (tổng hợp từ đề án tuyển sinh BKA trong DB + trang chính thức hust.edu.vn).
 *
 * Cách chạy:
 *   node scripts/seed-curriculum-bka.js            # seed vào auth DB mặc định
 *   LEARNPATH_AUTH_DB_PATH=<tmp> node scripts/seed-curriculum-bka.js   # DB tạm
 *
 * Script chỉ ghi qua createCurriculum/updateCurriculum (store chính thức),
 * upsert theo (LOWER(school_name), LOWER(major_name)). Không bao giờ tự bịa dữ liệu:
 * bản ghi thiếu majorName/description/content sẽ bị báo lỗi và bỏ qua.
 */

const fs = require('fs');
const path = require('path');
const { getAuthDb } = require('../src/auth/authDb');
const {
  createCurriculum,
  updateCurriculum,
  getCurriculumBySchoolAndMajor,
} = require('../src/curriculum/curriculumStore');

const SCHOOL_CODE = 'BKA';
const SCHOOL_NAME = 'Đại học Bách khoa Hà Nội';
const DATA_FILE = path.join(__dirname, '..', 'src', 'data', 'curriculum_bka.json');

function loadRecords() {
  if (!fs.existsSync(DATA_FILE)) {
    throw new Error(`Không tìm thấy tệp dữ liệu: ${DATA_FILE}`);
  }
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Tệp dữ liệu không phải JSON hợp lệ: ${err.message}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Tệp dữ liệu phải là một mảng không rỗng.');
  }
  return parsed;
}

function toPayload(record) {
  return {
    schoolCode: SCHOOL_CODE,
    schoolName: SCHOOL_NAME,
    majorCode: String(record.majorCode || '').trim().slice(0, 32),
    majorName: String(record.majorName || '').trim(),
    degreeLevel: String(record.degreeLevel || 'Cử nhân - Kỹ sư').trim().slice(0, 50),
    durationYears: Number(record.durationYears) || 4,
    totalCredits: record.totalCredits == null ? null : Number(record.totalCredits),
    description: String(record.description || '').trim(),
    content: String(record.content || '').trim(),
    semesters: Array.isArray(record.semesters) ? record.semesters : [],
  };
}

async function main() {
  const records = loadRecords();

  // Kiểm tra dữ liệu trước khi ghi: không ghi bản thiếu nội dung.
  const invalid = [];
  const seen = new Map();
  for (const [i, rec] of records.entries()) {
    const majorName = String(rec.majorName || '').trim();
    const label = `#${i + 1} ${rec.majorCode || '?'} ${majorName || '(thiếu tên ngành)'}`;
    if (!majorName) {
      invalid.push(`${label}: thiếu majorName`);
      continue;
    }
    if (!String(rec.description || '').trim()) {
      invalid.push(`${label}: thiếu description`);
    }
    if (!String(rec.content || '').trim()) {
      invalid.push(`${label}: thiếu content`);
    }
    const key = majorName.toLowerCase();
    if (seen.has(key)) {
      invalid.push(`${label}: trùng tên ngành (case-insensitive) với ${seen.get(key)}`);
    }
    seen.set(key, label);
  }
  if (invalid.length) {
    console.error('Dữ liệu không hợp lệ, KHÔNG ghi gì vào DB:');
    for (const line of invalid) console.error('  -', line);
    process.exit(1);
  }

  console.log(`Connecting to auth database... (${records.length} bản ghi nguồn)`);
  await getAuthDb();

  let created = 0;
  let updated = 0;
  let skipped = 0;

  for (const rec of records) {
    const payload = toPayload(rec);
    const existing = getCurriculumBySchoolAndMajor(SCHOOL_NAME, payload.majorName);
    if (existing) {
      await updateCurriculum(existing.id, payload);
      updated += 1;
      console.log(`  [UPDATE id=${existing.id}] ${payload.majorName} (${payload.majorCode || 'không mã'})`);
    } else {
      const row = await createCurriculum(payload);
      created += 1;
      console.log(`  [CREATE id=${row.id}] ${payload.majorName} (${payload.majorCode || 'không mã'})`);
    }
  }

  console.log(`Done! created=${created} updated=${updated} skipped=${skipped}`);
}

main().catch((err) => {
  console.error('Failed to seed BKA curricula:', err);
  process.exit(1);
});
