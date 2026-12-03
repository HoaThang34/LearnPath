# KNOWN_ISSUES — Verified bugs and risks

> Last verified: **2026-12-02**.
> Priority: **P0** = broken build/data loss/security; **P1** = wrong result or broken core feature; **P2** = UX/performance/edge case; **P3** = cosmetic/docs.
> Status: **Fixed** = changed and verified; **Mitigated** = harmful symptom removed/disclosed, root cause remains; **Open** = verified and unresolved; **Deferred** = needs a product/data decision.

All fixes below are in the working tree only. Nothing has been committed or pushed.

## Summary

| ID | Priority | Area | Summary | Status |
|---|---|---|---|---|
| KI-01 | P1 | DB/bootstrap | `db.js` created an old schema when the DB was missing | Fixed |
| KI-02 | P1 | Ranking | 3-subject total compared with all-subject total; top score bin drops >= 30 | Resolved |
| KI-03a | P1 | Data mapping | 5 school codes mapped to wrong schools; 2 orphan codes | Open |
| KI-03b | P1 | Data coverage | 33/260 schools join to score data; 47 proposals absent from `truong` | Open |
| KI-03c | P1 | Data import | Old parser skipped 15 block files; fixed code parses 281 blocks | Fixed in code; rebuild pending |
| KI-03d | P1 | Data/UI | `so_truong` source count differs from joined school count | Mitigated |
| KI-03e | P2 | Data | 853/2,617 score rows have empty `to_hop_mon` | Open |
| KI-04 | P1 | Data/UI | `nhom_nganh` filter was a no-op | Mitigated |
| KI-05 | P2 | API | `de-an` returned page size as `total` | Fixed |
| KI-06 | P2 | API | No pagination validation; invalid values reached SQLite | Fixed |
| KI-07 | P2 | UI | Benchmark scores search/clear/reset/race issues | Fixed |
| KI-08 | P2 | UI | Admission proposals page could show stale data or fail silently | Fixed |
| KI-09 | P2 | UI | `Button asChild` used without Slot support | Fixed |
| KI-10 | P2 | Media | Autoplay fallback could reject unhandled | Mitigated |
| KI-11 | P2 | Performance | Main JS chunk reduced from 1,275 kB to 350.43 kB (gzip 96 kB) with `manualChunks` | Fixed |
| KI-12 | P2 | Quality | 170 backend tests/CI; lint and E2E still missing | Mitigated |
| KI-13 | P2 | Error handling | Empty catches left blank UI/import failures | Fixed |
| KI-14 | P3 | Data | `so_nganh` counted rows/case variants, not distinct majors | Fixed |
| KI-15 | P1 | Data/product | All score rows use `nam = 2025` while the UI says 2026 | Open |
| KI-16 | P2 | Deploy | No production proxy/SPA fallback/health config | Open |
| KI-17 | P1 | Import | Old CSV parser lost zero scores and mishandled quoted fields | Fixed in code; rebuild pending |
| KI-18 | P2 | Security | CORS/auth/rate limits added; request logging, CSP, raw HTML remain | Mitigated |
| KI-19 | P2 | Stats | Stats mix score scales and use inconsistent distinct counts | Open |
| KI-20 | P3 | Assets | 4.1 MB intro video; no compression/lazy strategy | Open |
| KI-21 | P2 | UI/Markdown | TOC IDs broke on duplicate headings | Fixed |
| KI-22 | P2 | Auth/ops | Auth is single-process; no self-service reset/MFA; duplicate username reveals existence | Open |
| KI-23 | P2 | Admin/ops | Admin panel is single-process; writes block on reload failure; MFA absent | Open |
| KI-24 | P1 | Auth DB state | Real `auth.db` was migrated v1→v2 outside the test suite; 0 admins | Mitigated |
| KI-25 | P2 | Performance | First `/api/career/recommendations` request scans `diem_thi_thptqg` per rubric combo; cached 10 min | Open |
| KI-26 | P3 | Docs/data | Mathematical proof shows 62/64 sets across 143/145 rubrics; 79 was an early unnormalized draft | Resolved |
| KI-27 | P3 | AI chat UI | Switching conversation / starting a new chat is still blocked while a turn is streaming (only leaving the page resumes) | Deferred |
| KI-28 | P2 | Career map | Rubric major name can resolve to a different program than the drawer's score | Open |
| KI-29 | P2 | Simulation data | Simulation benchmarks quote `diem_chuan` rows that differ from the official HUST PDF for ME1/EM-E14/ET2 | Mitigated |
| KI-30 | P1 | Simulation game | EE-E1 PID round: shipped `optimalPID` never stabilises, so the mentor hint loses | Fixed |
| KI-31 | P2 | AI provider | New gateway (`api.taphoaai.info.vn`) returns malformed non-stream `tool_calls.arguments` (leading `{}`); the default streaming path is valid | Open |
| KI-32 | P2 | Data coverage | AIS (Học viện Quốc tế) has no source page, so there is no 2026 **or** 2027 proposal for it (18 of the 19 schools collected for 2027 made it in) | Open |

## Data snapshot

Live DB (`backend/database/learnpath.db`):

- 1,131,975 candidates; 2,617 score rows; 325 proposals (307 × 2026 + 18 × 2027, 307 distinct schools); 260 schools; 245 blocks.
- 35 distinct score school codes/display names; only 33 join to `truong`.
- 227 of 260 `truong` rows have no score rows.
- 853 score rows have empty `to_hop_mon`.
- All 2,617 score rows have `nam = 2025`.
- 0 zero score cells; 6 candidate rows have all score fields null.
- Ranking example `toan=8&van=8&ly=8` returns rank 420,859 of 1,131,975.

Observation (2026-12-03): the live DB already had **281** `khoi_thi` rows *before* the 2027 proposals
migration (verified from the pre-migration backup `learnpath-backup-20261203-030612.db`), while
`inspect-db.js` still compares against a 245 baseline and `AGENTS.md` says "the live DB still has 245
until a rebuild is approved" (KI-03c). A rebuild evidently happened outside this session. Left unchanged
here — re-baselining a rebuild needs user approval (rule: ask first).

Temporary import with the fixed code (`LEARNPATH_DB_PATH`):

- 281 blocks; 260 schools; 2,617 score rows; 325 proposals (307 × 2026 + 18 × 2027); 1,131,975 candidates.
- 12 zero score cells; 5 all-null candidate rows.
- 1 block file skipped because it has no block code.

Auth/admin verification (2026-10-23):

- Temporary auth and admission DBs only for tests/smoke; the real `backend/database/learnpath.db` hash stayed unchanged.
- Backend suite: 206/206 tests passed (auth, admin auth/CSRF/session, user CRUD, admission CRUD, CLI, schema v7/migration, three-component group fit, career config writes).
- Admin E2E smoke: 19 checks passed (login/CSRF, user create/login/forced change, data CRUD, bulk, lock/unlock, audit redaction, logout) on temp DBs.
- Headless Chrome E2E from the auth session: 16 checks passed (redirects, register confirmation, cookie/storage, reload, logout, login, mobile menu, console).
- Production cookie flags and clear-cookie flags matched.
- **Real auth DB migration**: `backend/database/auth.db` is now v2 (69,632 bytes, 1 user, 0 sessions, 0 admins, SHA-256 `210F8C45E4A32DDAAF80F2B7977F4ED970E071C08EAAD2B2CBAEB45F183A3577`). A v1 backup exists at `backend/database/auth.db.v1-backup-20261023141514808` (32,768 bytes, 1 user, 0 sessions). Cause not established; do not restore/overwrite without approval. See KI-24.

## Details

### KI-01 — DB bootstrap schema drift (Fixed)

**Was**: `db.js` created an old `diem_chuan`/`khoi_thi` schema when the DB file was missing, saved it, and let the app start. That schema did not match `init.js`.

**Fix**:

- Removed all `CREATE TABLE` statements from `db.js`.
- `getDb()` now throws an actionable error when the DB is missing.
- Added `getDb({ createIfMissing: true })` for the importer only.
- Added `LEARNPATH_DB_PATH` for isolated import tests.

**Evidence**:

```text
EXPECTED ERROR: Database not found at ...\definitely-missing-learnpath.db.
Run "npm run db:init" in backend/ to create and import it.
```

The real DB was not modified.

### KI-02 — Ranking semantics and distribution (Resolved)

**Problem**:

- The API sums the subjects the user entered.
- It compares that total with `COALESCE(all 9 subjects, 0)` for every candidate.
- The `27-30` bin uses `total < 30`, so candidates with totals >= 30 are excluded.
- There are 110,632 candidates with all-subject total >= 30 in the live DB.

**Current mitigation**: the ranking page displays a warning that the result is not a subject-combination ranking and is for reference only.

**Resolution**: Implemented 4-subject requirement according to GDPT 2018 regulations: exactly 2 compulsory subjects (Toán, Ngữ văn) and exactly 2 elective subjects from 7 options (Lý, Hóa, Sinh, Sử, Địa, Ngoại ngữ, Tin học). Strict score validation (0-10 per subject) and locking rules enforced both on frontend and backend (`GET /api/diem-thi/ranking`). Distribution bins normalized to 0-40 scale across 7 bins (`['35-40', '30-35', '25-30', '20-25', '15-20', '10-15', '0-10']`) covering 100% of candidates (1,131,975 candidates) with user score highlighting.

### KI-03a — Wrong school mappings / orphan codes (Open)

| Source name | Current code | Correct code | Rows affected |
|---|---|---|---|
| Học viện Hành chính Quốc gia | `HCP` | `HCH` | 50 |
| ĐH Mỹ thuật Công nghiệp | `MTU` | `MTC` | 7 |
| Nhạc viện Hà Nội | `NHB` | `NVH` | 8 |
| ĐH Sân khấu - Điện ảnh Hà Nội | `SKH` | `SKD` | 27 |
| ĐH Kinh tế TP.HCM | `UEF` | `KSA` | 120 |

The five wrong mappings affect 212 rows. `DNV` (32 rows) and `FPT` (7 rows) are orphan codes, affecting another 39 rows. `HCP`, `MTU`, `NHB`, `SKH`, and `UEF` currently belong to unrelated schools; the correct target codes (`HCH`, `KSA`, `MTC`, `NVH`, `SKD`) either have zero rows or are absent from `truong`.

**Fix plan**: update the abbreviation table, add the missing target school rows, add `DNV`/`FPT`, rebuild in a temporary DB, verify, then request approval for the real rebuild.

### KI-03b — Score coverage and proposal/school mismatch (Open)

- `diem_chuan` has 35 distinct score codes/names.
- Only 33 of them join to the current `truong`; `DNV` and `FPT` are orphans.
- 227 of 260 `truong` rows have no score rows.
- 47 proposal codes from `de_an_tuyen_sinh` are absent from `truong`.

`/api/diem-chuan/stats` reports `tongTruong = 35`, which is `COUNT(DISTINCT truong)` in `diem_chuan`, not the joined coverage. The UI/docs must explain this before showing a coverage percentage.

**Decision needed**: whether to import all proposal schools into `truong`, and whether score coverage should be measured against proposals or block files.

### KI-03c — Block file import (Fixed in code; rebuild pending)

**Was**: the old importer filtered out every block filename containing `(` and only accepted a single code in the header. 15 files were skipped and 36 codes were missing, including `X02`, `K21`, `TH6`, `DK`, `F01`, `TH3`, `H10`, `H11`, `H06`.

**Fix**:

- Parse the file content, not the filename.
- Accept comma/semicolon-separated codes.
- Validate codes with `^[A-Z][0-9A-Z]{1,4}$`.
- Log skipped files and per-file errors.
- Count inserted rows with `getRowsModified()`.

**Evidence**:

- Temp import: `Imported 281 blocks`; one file skipped: `(Ngữ văn, Vật lí, Tiếng Hàn).txt`.
- Live DB still has 245 blocks. `/api/khoi-thi` will stay at 245 until a rebuild.

### KI-03d — `so_truong` vs joined schools (Mitigated)

`khoi_thi.so_truong` is the count of school lines in the source block file. It is not a join count. For A00: `so_truong = 232`, joined schools = 25. Across the live DB, 244 of 245 blocks have a source count that differs from the joined score-school count.

**Mitigation**: the Exam blocks page labels the source number as “trường xét tuyển” and shows the actual joined count separately.

**Still open**: the API field name remains misleading for consumers that do not read the UI.

### KI-03e — Empty `to_hop_mon` (Open)

853 of 2,617 score rows have `NULL` or empty `to_hop_mon`. They disappear from block filters. This is a source-data issue; fixing it requires a data mapping decision, not a UI patch.

### KI-04 — No-op `nhom_nganh` filter (Mitigated)

The backend endpoint returns five static cluster names and ignores the query parameter. The Benchmark scores page no longer exposes the filter. `getNhomNganh()` and `/api/diem-chuan/nhom-nganh` remain as legacy code. Do not re-add the UI control until the backend has a real major-group mapping.

### KI-05 — Admission proposals `total` (Fixed)

`/api/de-an` now runs a separate `COUNT(*)` with the same search filter and returns the real total.

**Evidence**: `limit=2` → `total=307`, `data.length=2`; `search=Hà Nội` → `total=35`.

### KI-06 — Pagination validation (Fixed)

Added `backend/src/routes/queryParams.js`. `de-an` and `diem-chuan` return 400 for invalid `limit`/`offset` instead of passing `NaN` or negative values to SQLite.

**Evidence**:

```text
de-an?limit=abc -> 400
de-an?limit=0 -> 400
de-an?offset=-1 -> 400
de-an?limit=1001 -> 400
diem-chuan?limit=abc -> 400
diem-chuan?offset=-1 -> 400
```

### KI-07 — Benchmark scores page search/clear/race (Fixed)

- Removed the non-functional `nhom_nganh` filter.
- Added `searchNonce` so pressing search while already on page 1 still refetches.
- `clearFilters` resets search, sort, block filter, and page.
- A request-id guard prevents a late response from replacing a newer method/filter selection.
- Added loading, empty, and error states.
- `clearFilters` is no longer rendered when no filter is active.

**Verification**: `npm run build` passes (2,661 modules). A temporary headless Chrome E2E passed 16 auth/route checks; it is not a committed harness, so re-check the UI manually after changes.

### KI-08 — Admission proposals page state (Fixed)

The original “stale detail on normal navigation” claim was not reproduced. A real race/error-state issue existed:

- Detail is cleared before a new request.
- A request-id guard ignores late responses.
- Errors show a retry action.
- Going back invalidates the in-flight request.

### KI-09 — `Button asChild` (Fixed)

`frontend/src/components/ui/button.jsx` has no Slot implementation. The home page used `Button asChild` with `Link` twice; the links were not rendered correctly.

**Fix**: use `Link` with `buttonVariants(...)`. No `asChild` usages remain.

### KI-10 — Intro video autoplay fallback (Mitigated)

Unmuted autoplay is attempted first with full volume. If rejected by browser autoplay policy, it falls back to muted playback with a global gesture listener (`click`, `touchstart`, `pointerdown`, `keydown`) and a pulsing UI hint so the sound is unmuted seamlessly on the first interaction. The video file is still 4,120,347 bytes and has no compression strategy (see KI-20).

### KI-11 — Bundle size (Fixed)

**Was**: The main JS chunk exceeded 1,275 kB, triggering Vite's chunk size warning (> 500 kB).

**Fix**: Configured `manualChunks` in `frontend/vite.config.js` to isolate large dependencies (`vendor-recharts`, `vendor-d3`, `vendor-markdown`, `vendor-lucide`).

**Evidence**: Main chunk `index-*.js` reduced to **350.43 kB** (gzip 96.16 kB) — no warnings.

Previous build:

```text
3,037 modules transformed
dist/assets/InterestRunner-*.js    16.70 kB | gzip   5.96 kB
dist/assets/InterestResult-*.js    36.01 kB | gzip  10.03 kB
dist/assets/AdminPage-*.js        121.39 kB | gzip  30.79 kB
dist/assets/index-*.js          1,249.10 kB | gzip 369.15 kB
dist/assets/index-*.css            55.24 kB | gzip   9.50 kB
```

Vite warns that the main JS chunk is > 500 kB. `/admin` is already lazy-loaded; consider route-level `React.lazy`/dynamic imports for Recharts and Markdown. This is not a correctness bug.

### KI-12 — No committed tests/lint/CI (Mitigated)

Backend tests are committed under `backend/test/` (10 files, 78 tests) covering password, validation, origin, rate limit, session parsing, auth API, auth DB v2/migration, admin auth/CSRF/session, admin user CRUD, admission CRUD, and the admin CLI. `backend/package.json` has `test`, `test:unit`, `test:integration`, and `test:db`; `.github/workflows/ci.yml` runs backend tests, the frontend build, and a non-blocking dependency audit. Tests use temporary auth and admission DBs and do not touch the real ones.

Still missing:

- API integration tests for the public admission data routes (success/400/404) with an authenticated session.
- An import smoke test against a temporary admission DB in CI.
- Frontend unit/E2E tests; the production build is covered in CI.
- Lint/format checks.
- Committed admin browser E2E (the 19-check smoke was manual/temporary).

### KI-13 — Empty catches (Fixed)

Removed empty catches from the four main pages and from the school/proposal import loops. Errors now log and, where applicable, show a Vietnamese error state. `grep` found no remaining empty `catch` blocks in `backend/` or `frontend/src`.

### KI-14 — `so_nganh` (Fixed)

`/api/khoi-thi/:maKhoi` now groups rows in JS and counts distinct major names case-insensitively. This handles capitalization variants in the source.

**Evidence**: A00 → BKA 82, HVN 22, GHA 97, HTC 25; `so_truong=232`, joined=25.

`/api/diem-chuan/stats` still uses exact-case `COUNT(DISTINCT nganh) = 1297` (KI-19).

### KI-15 — Year 2025 vs 2026 (Open)

All 2,617 score rows have `nam = 2025`; the UI and product name say 2026. This is a data/product decision. Do not change the year silently.

### KI-16 — Production deployment (Open)

No reverse proxy, SPA fallback, TLS, health check, process manager, or CI deployment configuration exists. Production auth/admin additionally requires HTTPS, `NODE_ENV=production`, the correct `APP_ORIGIN`, production `ADMIN_CSRF_SECRET`/`ADMIN_IP_HASH_SECRET`, and optionally `ADMIN_ALLOWED_IPS`; `TRUST_PROXY=1` is safe only behind a trusted proxy. The current setup is local-development only.

### KI-17 — CSV/zero-score import (Fixed in code; rebuild pending)

**Was**:

- The hand-written CSV splitter broke on quoted commas.
- `parseFloat(value) || null` converted a valid `0` to `null`.

**Fix**:

- `csv-parse/sync` with BOM, columns, trimming, and quoted-field support.
- `toNumber()` preserves `0` and returns `null` only for blank/invalid values.

**Evidence**:

| Metric | Live DB (old import) | Temp DB (fixed import) |
|---|---|---|
| Zero score cells | 0 | 12 |
| All-null candidate rows | 6 | 5 |
| Candidates | 1,131,975 | 1,131,975 |

A real rebuild is required to apply this to the live DB.

### KI-18 — Security/deployment hardening (Mitigated)

**Fixed in this session**:

- Admission data APIs and feature routes require an authenticated session.
- CORS now uses an explicit origin allowlist with credentials; auth/admin POSTs additionally reject untrusted `Origin`.
- Added auth/admin rate limits, a 10 kB JSON body limit (2 MB for admin), security headers, and generic login errors.
- Passwords use scrypt; cookies are HttpOnly/SameSite=Lax (admin: Strict) and `Secure` in production; sessions store only token hashes.
- Admin area has a separate cookie, CSRF token, optional IP allowlist, audit log with hashed IPs, and no public link; `/admin` is noindex and disallowed in `robots.txt`.

**Still open**:

- `rehypeRaw` renders raw HTML from proposal Markdown. The source is currently trusted project data; sanitize it if proposals ever become user-generated.
- No CSP and no request logging.
- Rate limits are in-memory per process; they are not shared across instances.
- Admin MFA/TOTP is not implemented.
- Do not expose the API publicly without HTTPS, correct `APP_ORIGIN`, production admin secrets, and these residual controls.

### KI-19 — Stats semantics (Open)

`/api/diem-chuan/stats`:

- `tongTruong` = distinct display names in `diem_chuan` (35), not joined coverage.
- `tongNganh` = exact-case distinct major names (1,297); case-insensitive would be lower.
- `diemCaoNhat`, `diemThapNhat`, `diemTrungBinh` mix SAT, THPT, HSA, TSA, and V-ACT scales.
- `diemThapNhat` ignores zero values with `WHERE diem_chuan > 0`.

These values need a product definition before being shown as a single summary.

### KI-20 — Intro video/assets (Open)

`frontend/public/video_intro.mp4` is 4,120,347 bytes (~3.9 MiB). It is loaded as a full-screen intro and is not compressed or lazily loaded. Consider a shorter/compressed clip or a poster-first strategy.

### KI-21 — TOC duplicate heading IDs (Fixed)

**Was**: `extractHeadings` and the custom heading components generated IDs independently. Duplicate headings received the same ID, so every TOC link jumped to the first occurrence. The custom components also derived the ID from only the first child node, so formatted headings could mismatch the TOC.

**Scope**: 27 of 307 proposal files contain duplicate headings. Examples: BKA has four repeated “I. Chương trình chuẩn”; CMC repeats “1. Cơ sở Hà Nội”; DDT, GHA, HCH, HTC, and others repeat section titles.

**Fix**:

- Added `rehype-slug` to the Markdown pipeline.
- Added `github-slugger` to `extractHeadings`, using the same slugger and sequential order as rehype-slug.
- Heading components now pass through the generated `id`.
- Fenced code blocks are skipped during TOC extraction.

**Verification**: `npm run build` passes (2,661 modules). A server-render check with two repeated headings produced matching IDs in the TOC and HTML (`i-chương-trình-chuẩn` and `i-chương-trình-chuẩn-1`). A browser click-through of duplicate TOC entries is still recommended.

### KI-22 — Auth operational limits (Open)

The auth feature is secure for a single-process local/demo deployment, but these limits remain:

- **Single process assumption**: `sql.js` keeps the auth DB in RAM and writes the whole file. Two backend processes writing the same `auth.db` can overwrite each other. Run one process or move to a shared database before horizontal scaling.
- **In-memory rate limits**: counters reset on restart and are not shared across instances.
- **Username enumeration**: `POST /api/auth/register` returns `409` for an existing username. Login stays generic. This is an intentional usability tradeoff; switch to a generic response if enumeration becomes a concern.
- **No self-service recovery**: no forgot-password flow, email verification, MFA/TOTP, or CAPTCHA. Admin-issued temporary passwords and `change-password` are the current recovery path.
- **Operational**: back up `auth.db`; keep it out of web roots; use HTTPS, `NODE_ENV=production`, and the real `APP_ORIGIN`.
- **Residual web hardening**: no CSP and no request logging (KI-18).

### KI-23 — Admin panel operational limits (Open)

- **Single process**: `sql.js` loads the whole admission DB (~109 MiB) into RAM. Admin writes are serialized only within one process; multiple backend processes must not write the same DB file.
- **Write-block is manual recovery**: if the atomic save/reload fails, the engine blocks further writes and returns `503`. The operator must inspect/restore the DB and restart the server; there is no automatic rollback to the last backup.
- **Local backups only**: `backend/database/backups/` keeps at most 5 files. There is no offsite copy, encryption, or scheduled retention. A disk failure loses both the DB and its backups.
- **Force delete leaves dependents**: after explicit confirmation, deleting a referenced `truong` removes the school row but does not cascade or rewrite `diem_chuan`/`de_an_tuyen_sinh` references. They become orphans by design; the audit records `admin.data.force_delete`.
- **No admin MFA**: a stolen admin password plus a valid origin is enough to log in. TOTP is deferred to optional Phase 6.
- **Audit is not tamper-evident**: entries are append-only through the app and retained 180 days, but a filesystem-level attacker can edit `auth.db`.
- **CLI default path**: `npm run admin:create` reads/writes the real `auth.db` unless `LEARNPATH_AUTH_DB_PATH` is set. Always set a temp path for experiments.

### KI-24 — Real auth DB migrated v1→v2 outside the test suite (Mitigated)

**Observed 2026-10-23**:

- `backend/database/auth.db` (read-only inspection, 2026-10-31): `user_version = 7`, 13 users, 1 admin,
  108 interest items, 8 weight rows, 7 config keys. It was migrated v6→v7 and reseeded with the normalized
  rubrics on 2026-10-31.
- Backups: `auth.db.v6-backup-20261031130214132` (pre-migration) and
  `auth.db.pre-m0-20261031130214177` (pre-reseed). Historical v1 backup:
  `auth.db.v1-backup-20261023141514808` (32,768 bytes, v1, 1 user, 0 sessions).
- Older baseline: `%TEMP%\learnpath-auth-baseline-20261023-194414.db` (32,768 bytes, v1, 1 user, 1 session).

**Impact**: the real users and the admin are preserved. Tests and smoke runs used temp DBs and did not cause the
original migration.

**Cause**: the v1→v2 migration cause is not established. Do not claim a specific cause without evidence.

**Mitigation**: backups exist; docs disclose the state; the app is at v7. **Decision (2026-10-23): keep the
migrated file; do not restore v1.**

## KI-25 — First recommendations request scans the admission DB (Open)

`backend/src/career/match.js` builds per-combo totals from `diem_thi_thptqg` on the first request for each
admission block used by the rubrics (12 combos). The first call takes roughly 1–2 seconds and keeps the sorted
totals in memory for 10 minutes. Later calls are served from the cache. The scan is read-only and does not
touch `learnpath.db` on disk.

**Remediation**: precompute the histograms/totals at startup or persist per-combo stats in a small table.
Until then, avoid calling `/api/career/recommendations` in tight loops and keep the 10-minute TTL.

## KI-26 — The “79 bộ trọng số môn” figure is not reproducible (Resolved / Documented)

The change brief states that the rubric file yields 145 school–major rows, 132 major names and **79 distinct
subject-weight sets**. The first two match `backend/src/data/edumind_rubrics.json`; the third does not.

Measured on 2026-11-01 over the 143 valid rows (`isValid !== false`):

| Definition | Count |
|---|---|
| Distinct (subject, weight) sets | 62 |
| Distinct weight multisets (weight only, sorted) | 19 |
| Distinct (subject, priority `r`) sets | 40 |
| Distinct major names | 132 |
| Distinct school–major pairs | 141 |
| Valid rubric rows | 143 (145 total, 2 excluded) |

A brute-force scan over integer/half-step quantization (0,025 · 0,05 · 0,1 · 0,2), ordered vs sorted, with and
without subject names, thresholds, admission block, major group and major name never produced 79. The real
import also reports **62** distinct weight sets, not 79.

**Impact**: none on the implemented model. `L_m` uses per-subject priorities (4/3/2/1) and matches all 143 rows
1:1; the group weights are independent of this count. Only the written claim in the brief is unsupported.

**Remediation**: ask the brief's author which definition produces 79 (e.g. a different rubric snapshot, a
filter on `isValid`, or a grouping by major family). Until then, documents cite the measured counts above.

## KI-27 — Chat UI blocks conversation switching during an active run (Deferred)

Observed 2026-12-01 while upgrading the agent to detached runs: `frontend/src/pages/TroLyAI.jsx` still returns
early from `handleSelectConversation` / `handleNewChat` when `isStreaming` is true. The 2026-12-01 upgrade made
**leaving the page** safe (the run continues server-side and the next visit resumes it, see
`plans/nang-cap-ai-agent.md`), but switching to another conversation mid-answer in the same tab remains blocked.

**Impact**: cosmetic/UX only. No data is lost and no run is cancelled by the guard.

**Remediation (deferred)**: allow switching while streaming by keeping one SSE subscription per run in a ref
map, re-attaching when the user returns to that conversation (`GET /api/agent/chat/:runId/events` already
supports it), and showing a "đang trả lời" badge in the sidebar. Needs a product decision on what the composer
should accept while another run is active.

## KI-28 — Rubric major name can match a different program than the drawer's score (Open)

Observed 2026-12-01 while wiring `AdmissionStatsPanel` into the CareerMap drawer. Two independent name lookups
serve the same card:

- the fit/`entryScore` card resolves the rubric major name against `diem_chuan` / `edumind_rubrics.json`;
- the new stats panel resolves the same name against `program_admission_stats` via
  `findProgramByMajorName()` in `backend/src/admission/store.js`, which reports `confidence`
  (`exact` → `standard` → `partial` → `null`).

The pilot data proves the two can disagree: `major_name=Khoa học máy tính` returns `confidence = "standard"`
(not `exact`), i.e. only the normalised `standard_major_name` matched, and the selected program's campus/round
may differ from the `diem_chuan` row shown next to it. `partial` widens the gap further (substring match).

**Impact**: the user may read a cutoff/N/Q for one program while the fit card quotes another program's
`entryScore`. No number is invented — every value comes from its own table — but they can describe different
programs on the same card.

**Mitigation (already in place)**: the API reports `match.confidence` instead of pretending the match is
exact, and the UI shows "Khớp tương ứng (tên gần đúng)" for `standard`/`partial`. B/D/G labels and
`Chưa có dữ liệu` are unaffected.

**Remediation (deferred)**: give both lookups one shared resolver keyed on a canonical major code
(`standard_major_code`), or show the matched program name + campus explicitly in the panel header so the user
can see which program each number belongs to. Needs a product decision on whether `diem_chuan` and
`program_admission_stats` must be joined on `program_key`.

## KI-29 — Simulation benchmarks can differ from the official HUST cutoff table (Mitigated)

Observed 2026-12-02 while writing the four new simulation seeds. The `admissionReference.benchmarkHistory`
values come from the live `diem_chuan` table (nam = 2025, thi THPT), but the official HUST admission-information
PDF in the repo quotes a different 2025 THPT cutoff for three of the four programs:

| Major | Simulation JSON (DB `diem_chuan`) | HUST PDF, "Năm 2025" THPT | Program |
|---|---|---|---|
| IT-SE | 27.97 (IT-E6) | **27.97 — matches** | Công nghệ thông tin (Việt - Nhật) |
| ME-ROBOT | 28.47 (ME1) | **27.90** | Kỹ thuật Cơ điện tử |
| LOG-01 | 25.06 (EM-E14) | **23.71** | Logistics và Quản lý chuỗi cung ứng (CT tiên tiến) |
| BME-01 | 27.15 (ET2) | **26.32** | Kỹ thuật Y sinh |

**Evidence**: `pdf-parse` extraction of `data/tinh_hinh_tuyen_sinh/source/thong-tin-tuyen-sinh-dai-hoc-2026f.pdf`
(the "Năm 2025 | Năm 2024 — Điểm trúng tuyển/Thang điểm xét" table). Column order was verified against rows the
two sources agree on: EE2 2025 = 28.48 and EE-E8 2025 = 28.12 match the live DB, and ITE6 2025 = 27.97 matches
the IT-SE JSON. So the mismatch is limited to ME1, EM-E14, and ET2 — exactly the rows flagged when the seeds
were written.

**Impact**: a user comparing the simulation brief with the official HUST PDF sees two different numbers for the
same program. No value is invented — each number comes from its own source — but the sources disagree. It is not
known which admission round or scrape produced the DB rows.

**Mitigation (in place)**: every benchmark row renders `admissionReference.note`, which states the source
("Số liệu lấy từ bảng điểm chuẩn của trường, phương thức thi THPT năm 2025 …"). IT-SE additionally discloses
that the DB has no exact "Kỹ thuật phần mềm" row at BKA and quotes the nearest program.

**Remediation (deferred)**: decide which source is authoritative for the UI (DB `diem_chuan` vs the official PDF)
and align them, or show both with explicit labels. Needs a product decision; do not silently change either
number.

## KI-30 — EE-E1 PID round ships a losing mentor preset (Fixed)

Observed and fixed 2026-12-02 with a physics harness that replicates `PidTuningLab.jsx` exactly (50 ms tick, PID clamp,
integral clamp ±100, history 100, stability = 40+ points with last 25 in `span/68` band and `|avg−target| < span/75`,
defaults for EE-E1: axis 100–250 °C, ambient 25, disturbance 35, start 165, target 200):

| Sliders | Clean run | After disturbance at tick 60 |
|---|---|---|
| Old shipped `optimalPID` `{60, 30, 45}` | **failed** | **failed** |
| New shipped `optimalPID` `{60, 75, 45}` | passes | passes |
| Untouched default `{25, 10, 10}` | fails (by design) | fails |

A grid scan around the candidate (kp 50–70 × ki 65–85 × kd 35–55) shows **75/125** winning combos, all with
`ki ≥ 75` — a wide plateau, so `{60, 75, 45}` is not a knife-edge point. The old preset sat outside the
plateau (`ki = 30`), which is why the "⚡ Gợi ý Mentor" button handed the user a preset that could never satisfy
its own win condition.

**Fix (approved by the user 2026-12-02)**:

- `backend/src/data/simulations/tu_dong_hoa.json`: `optimalPID` → `{ kp: 60, ki: 75, kd: 45 }`.
- `backend/scripts/seed-career-simulations.js`: gained `--update-existing` (deep-compares each content column and
  overwrites only the drifted ones) and now creates a real `<path>.seed-backup-<stamp>` copy before the first
  write — the previous version claimed "a backup is created first" without creating one.
- Real `auth.db` updated via `node scripts/seed-career-simulations.js --apply --update-existing`; backup
  `backend/database/auth.db.seed-backup-20261201231041`. Read-back: EE-E1 `{"kp":60,"ki":75,"kd":45}`, all five
  majors `published`, 0 placeholder cards.
- Tests: `careerSimulationSeeds.test.js` now runs the PID harness over **all five** majors (preset wins clean +
  disturbed, defaults lose) and submits EE-E1 round 3 through the real API; `careerSimulationApi.test.js` reads the
  preset from the seed JSON instead of hardcoding it.

**Evidence**: backend suite 319/319 passing after the change.

## KI-31 — New AI gateway returns malformed tool arguments in non-stream mode (Open)

Observed 2026-12-02 while switching the agent provider to `https://api.taphoaai.info.vn/v1`
(model `claude-fable-5`). Direct Node smoke tests against the real gateway (temporary scripts, not committed):

| Request | HTTP | `tool_calls.arguments` |
|---|---|---|
| `stream: false` + `tools` (2 runs) | 200, `finish_reason=tool_calls` | `{}{"city": "Ha Noi"}` — `JSON.parse` fails ("Unexpected non-whitespace character after JSON at position 2") |
| `stream: true` + `tools` (backend default) | 200, `text/event-stream`, `finish_reason=tool_calls` | `{"city":"Ha Noi"}` — parses OK |

Also note: the model id `claude-fable-5.1` is listed by `GET /v1/models` but every `/v1/chat/completions`
call answers `404 {"error":{"message":"Model \"claude-fable-5.1\" is not supported by any configured account in this group"}}`;
`claude-fable-5` works.

**Impact**: the default path (`AGENT_UPSTREAM_STREAM` unset → `stream: true`) is unaffected. The legacy
single-shot request (`AGENT_UPSTREAM_STREAM=0`) and the "retry once without streaming" fallback after a 4xx
would send the malformed string to `parseArguments` in `backend/src/agent/tools.js`, which raises
`ToolInputError`; `executeTool` converts it into an `{ error }` tool result for the model, so the turn
degrades (the model answers without the tool or retries) instead of crashing.

**Mitigation (in place)**: streaming is the default; tool-argument parse failures are surfaced to the model
as a Vietnamese error message and logged — never swallowed.

**Remediation (deferred)**: either harden `parseArguments` (tolerate the gateway's `{}` prefix) or drop the
non-stream fallback for this gateway. Needs user agreement because it changes agent behaviour.

## KI-32 — AIS has no admission proposal for 2026 or 2027 (Open)

Observed 2026-12-03 while collecting the 2027 proposals (`plans/de-an-tuyen-sinh-2027.md`, decision D8).

**Evidence**: `data/de_an_tuyen_sinh_2027/` was built from the source site's sitemap; 18 of the 19 target
schools have a proposal page. For AIS (Học viện Quốc tế) the sitemap has no detail page and 7 guessed URLs
all return 404. There is also no `[AIS]` file in the 2026 set (`data/de_an_tuyen_sinh/`), so the school has
no row at all in `de_an_tuyen_sinh` for either year and does not appear on the Đề án page.

**Impact**: users cannot look up AIS proposals; `GET /api/de-an/AIS` → 404 (honest — no data to show).

**Remediation**: when the source publishes a page, save it as `[AIS] - [Tên trường].md` in
`data/de_an_tuyen_sinh_2027/` (UTF-8, no BOM) and re-run `node backend/scripts/import-de-an-2027.js --apply`
(the `WHERE NOT EXISTS` guard makes it idempotent), or rebuild with `npm run db:init` after approval.
Alternatively add the school's official PDF/Markdown as a new year folder per PLAYBOOKS §4.

## Out of scope / not changed

- The live admission DB was not rebuilt.
- The real school mappings and missing school rows were not edited.
- The ranking calculation was not changed.
- The score year was not changed.
- Tests and admin smoke used temporary auth/admission DBs. The real `auth.db` was found migrated to v2 (KI-24); it has 0 admins and no test accounts were added.
- No commit, push, or PR was made.
