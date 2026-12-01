// Pure helpers for the "So sánh tiến trình" page and the TroLyAI ?compare= hand-off.
//
// Contract notes:
// - A snapshot is a frozen photo of the past; these helpers only format what
//   the API returned and never invent a change (no value → "Chưa có dữ liệu").
// - `parseCompareParam` accepts exactly "first,second" (or "first-second").

export const NO_DATA = 'Chưa có dữ liệu';

export const RIASEC_ORDER = ['R', 'I', 'A', 'S', 'E', 'C'];

export const RIASEC_LABELS = {
  R: 'Thực tế',
  I: 'Nghiên cứu',
  A: 'Nghệ thuật',
  S: 'Xã hội',
  E: 'Quản lý',
  C: 'Nghiệp vụ',
};

export const SOURCE_LABELS = {
  interest_submit: 'Nộp bài trắc nghiệm',
  profile_update: 'Cập nhật điểm',
  manual: 'Tạo thủ công',
};

export const MBTI_PAIR_LABELS = {
  EI: 'Hướng ngoại — Hướng nội',
  SN: 'Cảm nhận — Trực giác',
  TF: 'Tư duy — Cảm xúc',
  JP: 'Phán đoán — Nhận thức',
};

/** Snapshot source → Vietnamese label (unknown source stays raw). */
export function sourceLabel(source) {
  return SOURCE_LABELS[source] || source || NO_DATA;
}

/** Epoch ms → "01/12/2026, 14:30" (locale-aware, falls back to raw). */
export function formatMarkTime(timestamp) {
  if (!timestamp) return NO_DATA;
  try {
    return new Date(Number(timestamp)).toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch (error) {
    return NO_DATA;
  }
}

/**
 * "12,5" / "+0,5" / "Chưa có dữ liệu" — Vietnamese decimal comma, true minus.
 * `null`/`undefined` never become 0.
 */
export function formatDelta(value, { signed = false, suffix = '' } = {}) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return NO_DATA;
  const num = Number(value);
  const text = Math.abs(num)
    .toFixed(1)
    .replace('.', ',');
  if (!signed) return `${text}${suffix}`;
  if (num === 0) return `0,0${suffix}`;
  return `${num > 0 ? '+' : '−'}${text}${suffix}`;
}

/**
 * Parse the `?compare=` query value. Accepts only `<id>,<id>` (comma, hyphen
 * or space separator). Returns { first, second } — positive integers, distinct
 * — or null when it is not a usable pair.
 */
export function parseCompareParam(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!/^\d{1,10}[\s,\-]\d{1,10}$/.test(trimmed)) return null
  const [first, second] = trimmed.split(/[\s,\-]/).map(Number)
  if (!Number.isInteger(first) || !Number.isInteger(second)) return null
  if (first <= 0 || second <= 0 || first === second) return null
  return { first, second }
}

/** The question the "Hỏi AI Agent" button sends for a pair of marks. */
export function buildCompareMessage(first, second) {
  return (
    `Hãy dùng công cụ so sánh hai mốc thời gian #${first} và #${second} của mình ` +
    `và giải thích: điểm Holland, xu hướng tính cách, điểm học bạ/điểm thi, ngành mục tiêu ` +
    `và điểm phù hợp đã thay đổi gì. Nếu không có gì đổi, nói rõ là không có thay đổi.`
  );
}

/** RIASEC axes in fixed order for the overlaid radar (missing → null, not 0). */
export function hollandAxes(hollandScores) {
  const groups = (hollandScores && Array.isArray(hollandScores.groups) ? hollandScores.groups : []);
  const byCode = new Map(groups.map((g) => [g.code, g]));
  return RIASEC_ORDER.map((code) => {
    const found = byCode.get(code);
    return {
      code,
      label: RIASEC_LABELS[code],
      sum: found && found.sum !== null && found.sum !== undefined ? Number(found.sum) : null,
      mean: found && found.mean !== null && found.mean !== undefined ? Number(found.mean) : null,
      answered: found && found.answered !== null && found.answered !== undefined ? Number(found.answered) : null,
    };
  });
}

/** True when both sides of the radar carry at least one usable value. */
export function hasRadarData(...hollandPayloads) {
  return hollandPayloads.some((payload) => hollandAxes(payload).some((axis) => axis.sum !== null));
}

/** Pair rows for the MBTI diff table (label + delta text ready to render). */
export function mbtiPairRows(pairs = []) {
  return pairs.map((pair) => ({
    ...pair,
    label: MBTI_PAIR_LABELS[pair.code] || pair.title || pair.code,
    beforeText: formatDelta(pair.before, { signed: true }),
    afterText: formatDelta(pair.after, { signed: true }),
    deltaText: pair.leanChanged
      ? 'Đổi chiều'
      : pair.delta === null || pair.delta === undefined
        ? NO_DATA
        : formatDelta(pair.delta, { signed: true }),
    changed: Boolean(pair.leanChanged || (pair.delta !== null && pair.delta !== 0)),
  }));
}

/** Summary chips for the compare header. Only reports what the API returned. */
export function summaryChips(summary = {}) {
  const chips = [];
  if (summary.hollandChanged) chips.push({ key: 'holland', text: 'Mã Holland đã đổi', tone: 'changed' });
  if (summary.mbtiChanged) chips.push({ key: 'mbti', text: 'Xu hướng tính cách đã đổi', tone: 'changed' });
  if (summary.scoreChanges) {
    chips.push({ key: 'scores', text: `${summary.scoreChanges} thay đổi điểm`, tone: 'changed' });
  }
  if (summary.targetChanges) {
    chips.push({
      key: 'targets',
      text: `${summary.targetChanges} thay đổi ngành mục tiêu`,
      tone: 'changed',
    });
  }
  if (summary.majorChanges) {
    chips.push({ key: 'majors', text: `${summary.majorChanges} ngành đổi điểm phù hợp`, tone: 'changed' });
  }
  if (summary.identical) chips.push({ key: 'identical', text: 'Không có gì thay đổi', tone: 'same' });
  return chips;
}

/** Oldest-first ordering so the two pickers read "cũ → mới". */
export function orderByTime(snapshots = []) {
  return [...snapshots].sort((a, b) => a.createdAt - b.createdAt || a.id - b.id);
}

/** Default selection: oldest mark as "cũ", newest as "mới". */
export function defaultPair(snapshots = []) {
  const ordered = orderByTime(snapshots);
  if (ordered.length < 2) return null;
  return { first: ordered[0].id, second: ordered[ordered.length - 1].id };
}
