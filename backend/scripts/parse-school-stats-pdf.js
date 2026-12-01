'use strict';

// Parse the school-published admission PDF (HUST "Thông tin tuyển sinh đại học
// chính quy 2026") into the canonical ETL source file for
// `program_admission_stats`.
//
// Usage:
//   node scripts/parse-school-stats-pdf.js [--pdf <path>] [--out <path>]
//
// The parser is deliberately conservative about merged cells (plan §2.3/§6):
//   - Quota (Q) and enrolled (N) are read ONCE per program-year, from the
//     first method row of the block. Integers found on later method rows are
//     ignored and flagged (QUOTA_IN_METHOD_ROW) so they can never be summed
//     twice across admission methods.
//   - Page furniture (page numbers, repeated table headers) is stripped
//     before row segmentation.
//   - Year order differs between sections (section 13: 2025→2024,
//     ĐTTX section 10: 2024→2025) and is read from the section header.
//   - Every anomaly is written to the report; nothing is silently dropped.

const fs = require('fs');
const path = require('path');
const pdfParse = require('pdf-parse');

const DEFAULT_PDF = path.join(
  __dirname,
  '../../data/tinh_hinh_tuyen_sinh/source/thong-tin-tuyen-sinh-dai-hoc-2026f.pdf'
);
const DEFAULT_OUT = path.join(
  __dirname,
  '../../data/tinh_hinh_tuyen_sinh/hust_tuyen_sinh_2024_2026.json'
);

const SOURCE_META = {
  schoolCode: 'BKA',
  schoolName: 'Đại học Bách khoa Hà Nội',
  sourceType: 'school_published',
  sourceName:
    'Thông tin tuyển sinh đại học chính quy năm 2026 — Đại học Bách khoa Hà Nội (Nghị quyết 40/NQ-ĐHBK)',
  sourceUrl:
    'https://hust.edu.vn/uploads/sys/tuyen-sinh/2023_06/thong-tin-tuyen-sinh-dai-hoc-2026f.pdf',
};

const METHODS = ['XTTN', 'DGTD', 'THPT'];

// ------------------------------------------------------------------ helpers

function normalizeLine(line) {
  return String(line).replace(/\s+/g, ' ').trim();
}

const HEADER_EXACT = new Set([
  'TT', 'Mã', 'xét', 'tuyển', 'Tên', 'chương', 'trình,', 'ngành,', 'nhóm', 'ngành',
  'Phương', 'thức', 'sinh', 'Chỉ', 'tiêu', 'Số', 'nhập', 'học', 'Điểm trúng',
  'tuyển/Thang', 'điểm xét', 'Ghi', 'chú', 'Tên chương', 'trình, ngành,',
  'nhóm ngành xét', 'nhóm ngành', 'Tên ngành, nhóm', 'Tên ngành', 'Mã ngành,',
  'mã ngành', 'Tổng', 'cộng', 'TT Mã', 'Mã xét',
]);
const HEADER_PREFIX = /^(TT|Mã|xét|tuyển|Tên|chương|trình|nhóm|ngành|Phương|thức|sinh|Chỉ|tiêu|Số|nhập|học|Điểm|trúng|tuyển\/Thang|điểm|Ghi|chú|Năm 20\d\d)([,\s]|$)/;

function isHeaderCandidate(line) {
  const text = normalizeLine(line);
  if (!text || text.length > 24) return false;
  if (HEADER_EXACT.has(text)) return true;
  if (/^Năm 20\d\d/.test(text)) return true;
  // Lower-case header fragments only: real program names start capitalised.
  if (HEADER_PREFIX.test(text) && text === text.toLocaleLowerCase('vi')) return true;
  return false;
}

/** Strip repeated table headers and the page-number line above them. */
function stripPageFurniture(lines) {
  const keep = [];
  const flags = [];
  let i = 0;
  while (i < lines.length) {
    if (isHeaderCandidate(lines[i])) {
      let j = i;
      while (j < lines.length && (isHeaderCandidate(lines[j]) || normalizeLine(lines[j]) === '')) j += 1;
      const runLength = lines.slice(i, j).filter((l) => normalizeLine(l) !== '').length;
      if (runLength >= 4) {
        // Drop a bare page-number line immediately above the header run
        // (blank lines between them are common at page bottoms).
        let start = i;
        for (let k = i - 1; k >= 0 && k >= i - 15; k -= 1) {
          const text = normalizeLine(lines[k]);
          if (text === '') continue;
          if (/^\d{1,3}$/.test(text)) start = k;
          break;
        }
        // `keep` may already be shorter than `lines` (earlier strips), so drop
        // by distance from the header run, not by absolute index.
        const dropCount = i - start;
        if (dropCount > 0 && keep.length >= dropCount) keep.length -= dropCount;
        flags.push({ type: 'HEADER_REPEAT', line: i + 1, tokens: runLength });
        i = j;
        continue;
      }
    }
    keep.push(lines[i]);
    i += 1;
  }
  return { lines: keep, flags };
}

function tokenizeRowLines(lines) {
  // Returns tokens: { kind: 'text'|'int'|'cutoff'|'method'|'code7', value, line }
  const tokens = [];
  const methodRe = new RegExp(`\\b(${METHODS.join('|')})\\b`, 'g');
  const cutoffRe = /\b(\d{1,3}(?:[.,]\d{1,2})?)\/(\d{1,3})\b/g;
  lines.forEach((raw, idx) => {
    let text = normalizeLine(raw);
    if (!text) return;
    const lineNo = idx;
    // "Chương trình mới năm 20XX" must stay one text token: otherwise the year
    // is tokenized as an integer and would be read as a quota value.
    const newProgramNote = text.match(/Chương trình mới năm 20\d\d/);
    if (newProgramNote) {
      tokens.push({ kind: 'text', value: newProgramNote[0], line: lineNo });
      text = text.replace(newProgramNote[0], ' ');
    }
    // Split out methods and cutoffs first, keeping the remaining text chunks.
    const marks = [];
    let m;
    methodRe.lastIndex = 0;
    while ((m = methodRe.exec(text)) !== null) {
      marks.push({ start: m.index, end: m.index + m[0].length, kind: 'method', value: m[1] });
    }
    cutoffRe.lastIndex = 0;
    while ((m = cutoffRe.exec(text)) !== null) {
      marks.push({
        start: m.index,
        end: m.index + m[0].length,
        kind: 'cutoff',
        value: { score: Number(m[1].replace(',', '.')), scale: Number(m[2]) },
      });
    }
    marks.sort((a, b) => a.start - b.start);
    let cursor = 0;
    for (const mark of marks) {
      pushText(text.slice(cursor, mark.start), tokens, lineNo);
      tokens.push({ kind: mark.kind, value: mark.value, line: lineNo });
      cursor = mark.end;
    }
    pushText(text.slice(cursor), tokens, lineNo);
  });
  return tokens;
}

function pushText(chunk, tokens, lineNo) {
  const text = normalizeLine(chunk);
  if (!text) return;
  // Split numeric runs ("160 164", "1 67 FL4"-style leftovers) into ints.
  const parts = text.split(/\s+/);
  for (const part of parts) {
    if (/^\d{7}$/.test(part)) {
      // Vietnamese standard major codes are exactly 7 digits (e.g. 7420202).
      tokens.push({ kind: 'code7', value: part, line: lineNo });
    } else if (/^\d{1,6}$/.test(part)) {
      tokens.push({ kind: 'int', value: Number(part), line: lineNo });
    } else {
      tokens.push({ kind: 'text', value: part, line: lineNo });
    }
  }
}

function findSection(lines, startRegex, endRegex, fromIndex = 0) {
  let start = -1;
  for (let i = fromIndex; i < lines.length; i += 1) {
    if (startRegex.test(normalizeLine(lines[i]))) { start = i; break; }
  }
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (endRegex.test(normalizeLine(lines[i]))) { end = i; break; }
  }
  return { start, end };
}

function detectYearOrder(lines, start, end) {
  for (let i = start; i < Math.min(end, start + 60); i += 1) {
    const text = normalizeLine(lines[i]);
    const y2025 = text.indexOf('Năm 2025');
    const y2024 = text.indexOf('Năm 2024');
    if (y2025 >= 0 && y2024 >= 0) return y2025 < y2024 ? [2025, 2024] : [2024, 2025];
    if (y2025 >= 0) return [2025, 2024];
    if (y2024 >= 0) return [2024, 2025];
  }
  return [2025, 2024];
}

// ------------------------------------------------- two-year section parser

function isBlockStart(token, prevToken) {
  // "<TT> <CODE>" where CODE is uppercase alnum 2-10 chars, and the previous
  // token is not a plain word (avoids swallowing numbers mid-row).
  return (
    token.kind === 'int' &&
    prevToken &&
    false // replaced below by line-based detection
  );
}

/**
 * Segment a two-year section into program blocks using line structure:
 * a block starts at a line matching "^\d{1,3} <CODE>" (TT + mã xét tuyển).
 */
function segmentBlocks(sectionLines, offsetLine) {
  const startRe = /^(\d{1,3})\s+([A-Z][A-Z0-9]{1,9})(?=\s|$)/;
  const blocks = [];
  let current = null;
  sectionLines.forEach((raw, idx) => {
    const text = normalizeLine(raw);
    if (!text) return;
    const match = text.match(startRe);
    // A real row always has a code followed by end-of-line or a name, and the
    // code is not a method/header word.
    if (match && !METHODS.includes(match[2]) && match[2] !== 'TT') {
      if (current) blocks.push(current);
      current = {
        tt: Number(match[1]),
        code: match[2],
        startLine: offsetLine + idx,
        lines: [text.slice(match[0].length)],
      };
      return;
    }
    if (current) current.lines.push(text);
  });
  if (current) blocks.push(current);
  return blocks;
}

function parseTwoYearSection(lines, start, end, yearOrder, admissionRound, report) {
  const sectionLines = lines.slice(start, end);
  const blocks = segmentBlocks(sectionLines, start);
  const rows = [];
  const newProgramYears = {};
  for (const block of blocks) {
    const tokens = tokenizeRowLines(block.lines);
    if (!tokens.length) continue;

    // Split: text before first 7-digit code = program name; after = standard
    // major code + name; then method sections.
    let code7Index = tokens.findIndex((t) => t.kind === 'code7');
    const programTokens = code7Index >= 0 ? tokens.slice(0, code7Index) : [];
    let rest = code7Index >= 0 ? tokens.slice(code7Index + 1) : tokens.slice();

    const programName = programTokens
      .filter((t) => t.kind === 'text')
      .map((t) => t.value)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!programName) {
      // The name cell can be lost across a page break (merged cell). Keep the
      // row and flag it; the post-pass fills the name from other sections.
      report.flags.push({ type: 'MISSING_PROGRAM_NAME', code: block.code, line: block.startLine });
    }

    // Standard major name: text until the first method marker.
    const firstMethod = rest.findIndex((t) => t.kind === 'method');
    const beforeMethods = firstMethod >= 0 ? rest.slice(0, firstMethod) : rest;
    rest = firstMethod >= 0 ? rest.slice(firstMethod) : [];
    const majorCodeToken = beforeMethods.find((t) => t.kind === 'code7');
    const majorName = beforeMethods
      .filter((t) => t.kind === 'text')
      .map((t) => t.value)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Split remaining tokens into method sections.
    const sections = [];
    let currentSection = null;
    for (const token of rest) {
      if (token.kind === 'method') {
        currentSection = { method: token.value, tokens: [] };
        sections.push(currentSection);
      } else if (currentSection) {
        currentSection.tokens.push(token);
      } else {
        // data before any method marker (rare) -> synthetic section
        currentSection = { method: null, tokens: [token] };
        sections.push(currentSection);
      }
    }

    const rowByYear = {};
    yearOrder.forEach((year) => {
      rowByYear[year] = {
        ...SOURCE_META,
        programCode: block.code,
        programName,
        standardMajorCode: majorCodeToken ? majorCodeToken.value : null,
        standardMajorName: majorName || null,
        year,
        admissionRound,
        quota: null,
        admittedCount: null,
        confirmedCount: null,
        enrolledCount: null,
        nv1Count: null,
        cutoffScores: [],
        isNewProgram: false,
        notes: [],
      };
    });

    let quotaRead = false;
    sections.forEach((section, sectionIndex) => {
      const ints = section.tokens.filter((t) => t.kind === 'int').map((t) => t.value);
      const cutoffs = section.tokens.filter((t) => t.kind === 'cutoff').map((t) => t.value);
      const texts = section.tokens.filter((t) => t.kind === 'text').map((t) => t.value);

      // Notes such as "Chương trình mới năm 2025".
      const note = texts.join(' ');
      const newMatch = note.match(/Chương trình mới năm (20\d\d)/);
      if (newMatch) {
        const year = Number(newMatch[1]);
        if (rowByYear[year]) rowByYear[year].isNewProgram = true;
        else newProgramYears[block.code] = year; // note references a year outside this section
        rowByYear[yearOrder[0]].notes.push(note);
      } else if (note && sectionIndex === 0) {
        rowByYear[yearOrder[0]].notes.push(note);
      }

      // --- merged-cell rule: Q/N only from the FIRST method section ---
      if (ints.length) {
        if (quotaRead || sectionIndex > 0) {
          report.flags.push({
            type: 'QUOTA_IN_METHOD_ROW',
            code: block.code,
            year: null,
            method: section.method,
            values: ints,
            line: block.startLine,
          });
        } else {
          quotaRead = true;
          // ints before the first cutoff belong to yearOrder[0], the rest to
          // yearOrder[1].
          const firstCutoffPos = section.tokens.findIndex((t) => t.kind === 'cutoff');
          const beforeCutoff = [];
          const afterCutoff = [];
          if (firstCutoffPos < 0) {
            beforeCutoff.push(...ints);
          } else {
            let seenCutoff = false;
            for (const token of section.tokens) {
              if (token.kind === 'cutoff') { seenCutoff = true; continue; }
              if (token.kind !== 'int') continue;
              (seenCutoff ? afterCutoff : beforeCutoff).push(token.value);
            }
          }
          assignQuotaEnrolled(rowByYear[yearOrder[0]], beforeCutoff, block, report);
          assignQuotaEnrolled(rowByYear[yearOrder[1]], afterCutoff, block, report);
        }
      }

      // --- cutoffs: k-th cutoff in a method section -> yearOrder[k] ---
      if (cutoffs.length) {
        if (cutoffs.length !== yearOrder.length) {
          report.flags.push({
            type: cutoffs.length === 1 ? 'SINGLE_CUTOFF' : 'CUTOFF_COUNT_MISMATCH',
            code: block.code,
            method: section.method,
            count: cutoffs.length,
            expected: yearOrder.length,
            line: block.startLine,
          });
        }
        cutoffs.forEach((cutoff, k) => {
          const year = yearOrder[Math.min(k, yearOrder.length - 1)];
          rowByYear[year].cutoffScores.push({
            method: section.method,
            score: cutoff.score,
            scale: cutoff.scale,
          });
        });
      } else if (section.method) {
        report.flags.push({
          type: 'NO_CUTOFF_FOR_METHOD',
          code: block.code,
          method: section.method,
          line: block.startLine,
        });
      }
    });

    yearOrder.forEach((year) => rows.push(rowByYear[year]));
  }
  report.newProgramYears = { ...(report.newProgramYears || {}), ...newProgramYears };
  return rows;
}

function assignQuotaEnrolled(row, ints, block, report) {
  if (!ints.length) return;
  // Safety net: values in the calendar-year range are never quotas.
  const safe = ints.filter((value) => !(value >= 1900 && value <= 2100));
  if (safe.length !== ints.length) {
    report.flags.push({
      type: 'YEAR_LIKE_INTEGER_DROPPED',
      code: block.code,
      year: row.year,
      values: ints.filter((value) => value >= 1900 && value <= 2100),
      line: block.startLine,
    });
  }
  if (!safe.length) return;
  if (safe.length > 2) {
    report.flags.push({
      type: 'EXTRA_INTEGERS',
      code: block.code,
      year: row.year,
      values: safe,
      line: block.startLine,
    });
  }
  row.quota = Number.isFinite(safe[0]) ? safe[0] : null;
  row.enrolledCount = safe.length > 1 && Number.isFinite(safe[1]) ? safe[1] : null;
}

// ------------------------------------------------------- Bảng 1 (2026 quota)

function parseQuotaTable(lines, start, end, report) {
  const rows = [];
  const startRe = /^(\d{1,3})\s+([A-Z][A-Z0-9]{1,9})(?=\s|$)/;
  let current = null;
  const flush = () => {
    if (!current) return;
    const tokens = tokenizeRowLines(current.lines);
    const code7Index = tokens.findIndex((t) => t.kind === 'code7');
    if (code7Index < 0) {
      report.flags.push({ type: 'QUOTA_ROW_MISSING_MAJOR_CODE', code: current.code, line: current.startLine });
      current = null;
      return;
    }
    const programName = tokens
      .slice(0, code7Index)
      .filter((t) => t.kind === 'text')
      .map((t) => t.value)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    const after = tokens.slice(code7Index + 1);
    // First calendar-year-safe integer after the standard major code = quota
    // (merged across the method lines that follow).
    const quotaIndex = after.findIndex(
      (t) => t.kind === 'int' && !(t.value >= 1900 && t.value <= 2100)
    );
    if (quotaIndex < 0) {
      report.flags.push({ type: 'QUOTA_ROW_MISSING_QUOTA', code: current.code, programName, line: current.startLine });
      current = null;
      return;
    }
    const quota = after[quotaIndex].value;
    const laterInts = after.slice(quotaIndex + 1).filter((t) => t.kind === 'int').map((t) => t.value);
    if (laterInts.length) {
      report.flags.push({
        type: 'QUOTA_IN_METHOD_ROW',
        code: current.code,
        year: 2026,
        values: laterInts,
        line: current.startLine,
      });
    }
    const majorName = after
      .slice(0, quotaIndex)
      .filter((t) => t.kind === 'text')
      .map((t) => t.value)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    rows.push({
      ...SOURCE_META,
      programCode: current.code,
      programName,
      standardMajorCode: tokens[code7Index].value,
      standardMajorName: majorName || null,
      year: 2026,
      admissionRound: 'dai_hoc_chinh_quy',
      quota,
      admittedCount: null,
      confirmedCount: null,
      enrolledCount: null,
      nv1Count: null,
      cutoffScores: [],
      isNewProgram: false,
      notes: [],
    });
    current = null;
  };

  for (let i = start; i < end; i += 1) {
    const text = normalizeLine(lines[i]);
    if (!text) continue;
    const match = text.match(startRe);
    if (match && !METHODS.includes(match[2]) && match[2] !== 'TT' && !/^\d\.\s/.test(text)) {
      flush();
      current = { tt: Number(match[1]), code: match[2], startLine: i, lines: [text.slice(match[0].length)] };
      continue;
    }
    if (current) current.lines.push(text);
  }
  flush();
  return rows;
}

// --------------------------------------------------------------------- main

async function parsePdf(pdfPath) {
  const data = await pdfParse(fs.readFileSync(pdfPath));
  const rawLines = data.text.split('\n');
  const { lines, flags } = stripPageFurniture(rawLines);
  const report = { flags, sections: {}, totals: {} };

  const rows = [];

  // Section 13: regular undergraduate, years 2025 → 2024.
  const sec13 = findSection(
    lines,
    /^13\.\s*Thông tin về tuyển sinh của 2 năm gần nhất/,
    /^III\.\s*TUYỂN SINH ĐÀO TẠO ĐẠI HỌC HÌNH THỨC/
  );
  if (!sec13) {
    report.flags.push({ type: 'SECTION_NOT_FOUND', section: '13' });
  } else {
    const yearOrder = detectYearOrder(lines, sec13.start, sec13.end);
    report.sections.sec13 = { start: sec13.start, end: sec13.end, yearOrder };
    rows.push(...parseTwoYearSection(lines, sec13.start, sec13.end, yearOrder, 'dai_hoc_chinh_quy', report));
  }

  // Section 10 (ĐTTX / VLVH): intentionally NOT parsed. Its table has a
  // different shape (program codes such as "EE1.P-LT;" with vi characters,
  // quota+enrolled packed on one line, no cutoff columns), and the pilot
  // scope of the plan is regular undergraduate admission (section 13 +
  // Bảng 1). Recorded so the omission is visible in the report.
  const sec10 = findSection(
    lines,
    /^10\.\s*Thông tin về tuyển sinh của 2 năm gần nhất/,
    /^\s*$/
  );
  if (sec10) {
    report.sections.sec10 = { start: sec10.start, skipped: true };
    report.flags.push({
      type: 'SECTION_SKIPPED',
      section: '10-ĐTTX',
      reason: 'format_khac_khong_phu_hop_pilot_dai_hoc_chinh_quy',
    });
  }

  // Bảng 1: 2026 quotas.
  const b1 = findSection(lines, /^Bảng 1\.\s*Bảng thông tin các mã tuyển sinh/, /^Bảng 2\./);
  if (!b1) {
    report.flags.push({ type: 'SECTION_NOT_FOUND', section: 'Bảng 1' });
  } else {
    const quotaRows = parseQuotaTable(lines, b1.start, b1.end, report);
    report.sections.bang1 = { start: b1.start, end: b1.end, rows: quotaRows.length };
    rows.push(...quotaRows);
  }

  // ---- reconciliation report -------------------------------------------
  // (totals are computed from `kept` after the post-pass below)

  // ---- post-pass --------------------------------------------------------
  // 1. Fill program names lost across page breaks from any row that has one.
  const nameByCode = {};
  for (const row of rows) {
    if (row.programName && !nameByCode[row.programCode]) nameByCode[row.programCode] = row.programName;
  }
  for (const row of rows) {
    if (!row.programName && nameByCode[row.programCode]) {
      row.programName = nameByCode[row.programCode];
      report.flags.push({ type: 'PROGRAM_NAME_RECOVERED', code: row.programCode, year: row.year });
    }
  }

  // 2. "Chương trình mới năm YYYY": mark that year, and drop rows for earlier
  //    years (the program did not exist yet, so an empty row would be a lie).
  for (const [code, year] of Object.entries(report.newProgramYears || {})) {
    for (const row of rows) {
      if (row.programCode !== code) continue;
      if (row.year === year) {
        row.isNewProgram = true;
        row.notes.push(`Chương trình mới năm ${year}`);
      }
    }
  }

  // 3. Drop rows with no quota, no enrollment and no cutoff at all.
  const kept = [];
  for (const row of rows) {
    const hasQuota = Number.isFinite(row.quota);
    const hasEnrolled = Number.isFinite(row.enrolledCount);
    const hasCutoff = row.cutoffScores.length > 0;
    if (!hasQuota && !hasEnrolled && !hasCutoff) {
      report.flags.push({
        type: 'EMPTY_ROW_DROPPED',
        code: row.programCode,
        year: row.year,
        round: row.admissionRound,
      });
      continue;
    }
    kept.push(row);
  }

  // Totals per round|year, computed from the final row set.
  const byRoundYear = {};
  for (const row of kept) {
    const key = `${row.admissionRound}|${row.year}`;
    byRoundYear[key] = byRoundYear[key] || { programs: 0, quota: 0, enrolled: 0, withCutoff: 0 };
    byRoundYear[key].programs += 1;
    if (Number.isFinite(row.quota)) byRoundYear[key].quota += row.quota;
    if (Number.isFinite(row.enrolledCount)) byRoundYear[key].enrolled += row.enrolledCount;
    if (row.cutoffScores.length) byRoundYear[key].withCutoff += 1;
  }
  report.totals = byRoundYear;

  // Duplicate detection (same program + year + round must be unique).
  const seen = new Set();
  for (const row of kept) {
    const key = `${row.admissionRound}|${row.year}|${row.programCode}`;
    if (seen.has(key)) {
      report.flags.push({ type: 'DUPLICATE_ROW', key, programCode: row.programCode, year: row.year });
    }
    seen.add(key);
  }

  const flagCounts = {};
  for (const flag of report.flags) flagCounts[flag.type] = (flagCounts[flag.type] || 0) + 1;
  report.flagCounts = flagCounts;

  return { rows: kept, report };
}

async function main() {
  const args = process.argv.slice(2);
  const readArg = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
  };
  const pdfPath = path.resolve(readArg('--pdf', DEFAULT_PDF));
  const outPath = path.resolve(readArg('--out', DEFAULT_OUT));

  const { rows, report } = await parsePdf(pdfPath);

  const payload = {
    ...SOURCE_META,
    generatedAt: new Date().toISOString(),
    generator: 'backend/scripts/parse-school-stats-pdf.js',
    sourceFile: path.relative(path.join(__dirname, '../..'), pdfPath).replace(/\\/g, '/'),
    rows,
  };
  fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  console.log(`Parsed ${rows.length} rows -> ${outPath}`);
  console.log('Totals by round|year:');
  for (const [key, value] of Object.entries(report.totals)) {
    console.log(
      `  ${key}: programs=${value.programs} quotaSum=${value.quota} enrolledSum=${value.enrolled} rowsWithCutoff=${value.withCutoff}`
    );
  }
  console.log('Flag counts:');
  for (const [type, count] of Object.entries(report.flagCounts)) console.log(`  ${type}: ${count}`);
  const reportPath = outPath.replace(/\.json$/, '.report.json');
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`Report -> ${reportPath}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Parse failed:', error);
    process.exit(1);
  });
}

module.exports = { parsePdf, stripPageFurniture, segmentBlocks, parseQuotaTable, SOURCE_META };
