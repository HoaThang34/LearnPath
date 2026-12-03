// Pure helpers for the Đề án tuyển sinh page (kept out of the component so
// they can be unit-tested without a DOM).

/**
 * Group proposal rows (one row per school per year) into one entry per school.
 * Returns [{ ma_truong, ten_truong, years }] sorted by school name, with
 * years sorted newest-first (e.g. [2027, 2026]).
 */
export function groupSchoolsByCode(rows) {
  if (!Array.isArray(rows)) return []
  const byCode = new Map()
  for (const row of rows) {
    if (!row || !row.ma_truong) continue
    let entry = byCode.get(row.ma_truong)
    if (!entry) {
      entry = {
        ma_truong: row.ma_truong,
        ten_truong: row.ten_truong || row.ma_truong,
        years: [],
      }
      byCode.set(row.ma_truong, entry)
    }
    const year = Number(row.nam)
    if (Number.isInteger(year) && !entry.years.includes(year)) {
      entry.years.push(year)
    }
  }
  const groups = [...byCode.values()]
  for (const group of groups) {
    group.years.sort((a, b) => b - a)
  }
  groups.sort((a, b) => a.ten_truong.localeCompare(b.ten_truong, 'vi'))
  return groups
}

/**
 * The year opened by default for a school: its newest proposal year.
 * Falls back to 2027 when the school carries no year information.
 */
export function pickDefaultYear(school) {
  const years = school && Array.isArray(school.years) ? school.years : []
  const valid = years.filter((year) => Number.isInteger(Number(year))).map(Number)
  if (valid.length === 0) return 2027
  return Math.max(...valid)
}
