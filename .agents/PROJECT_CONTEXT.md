# PROJECT_CONTEXT — LearnPath

> Read this to understand **what the product does, where the data comes from, how it runs, and where its limits are**.
> API/schema details are in `ARCHITECTURE.md`.

## 1. Goal and users

- **Product**: LearnPath — a career and university-admission guidance website.
- **Users**: Vietnamese high-school students and parents.
- **Core value**: look up admission proposals, benchmark scores, exam blocks, and THPTQG 2026 score ranking.
- **Current scope**: admission data is read-only for normal users and editable by admins through a hidden `/admin` area. Quản trị viên có thể:
  + Chỉnh sửa đề án tuyển sinh (`de_an_tuyen_sinh`: mã trường, tên trường, nội dung Markdown với tab xem trước, nguồn).
  + Chỉnh sửa điểm chuẩn (`diem_chuan`: mã trường, tên trường, ngành, tổ hợp môn, điểm chuẩn, ghi chú, năm, phương thức xét tuyển).
  + Thêm dữ liệu mới (thêm thủ công) cho toàn bộ 5 bảng dữ liệu tuyển sinh (`khoi_thi`, `truong`, `diem_chuan`, `diem_thi_thptqg`, `de_an_tuyen_sinh`).
  + Chỉnh sửa trọng số ba thành phần của 12 khối ngành (L/H/M) và mức ưu tiên môn r ∈ {1,2,3,4} trong tab “Trọng số 12 khối” của `/admin_career`; ghi JSON có backup + audit, không đổi schema auth DB.
  Home and auth pages are public; accounts, sessions, admins, and audit live in a separate auth DB. Normal users cannot access admin APIs.
- **Out of scope for now**: application submission, admission-probability prediction, multi-year comparison, self-service password reset, email verification, MFA/TOTP, admin MFA.

## 2. Features

| Page | Route | What it does | Main API |
|---|---|---|---|
| Home | `/` | Introduction, four feature cards, usage guide, marketing stats | None |
| Login | `/dang-nhap` | Username/password login; returns to the protected page | `/api/auth/login`, `/api/auth/me` |
| Register | `/dang-ky` | Create account with password confirmation; auto-login | `/api/auth/register` |
| Change password | `/doi-mat-khau` | Change password; mandatory after an admin-issued temporary password | `/api/auth/change-password` |
| Admin | `/admin` (hidden) | Separate admin login; overview, user management, admission CRUD (chỉnh sửa đề án tuyển sinh, chỉnh sửa điểm chuẩn, thêm mới thủ công cả 5 bảng), audit | `/api/admin/*` |
| Admission proposals | `/de-an` | Pick a school → read Markdown and table of contents (login required) | `/api/de-an`, `/api/de-an/:maTruong` |
| Benchmark scores | `/diem-chuan` | Pick a method → filter/sort → paginated table (login required) | `/api/diem-chuan`, `/phuong-thuc`, `/stats`, `/compare` |
| Exam blocks | `/khoi-thi` | Pick a block → school → majors; compare 2–5 majors (login required) | `/api/khoi-thi`, `/api/khoi-thi/:maKhoi` |
| Ranking lookup | `/thu-hang` | Enter scores → THPTQG, ĐGNL (HSA) and ĐGTD (TSA) rank and distribution charts (login required) | `/api/diem-thi/ranking`, `/api/diem-thi/stats`, `/api/diem-thi/hsa/*`, `/api/diem-thi/tsa/*` |
| Personal Profile | `/thong-tin-ca-nhan` | Xem/điền thông tin: họ tên, lớp, trường, điểm các môn, chứng chỉ (IELTS, TSA, HSA...), mục tiêu, tổ hợp thi 3 môn, freestyle | `/api/auth/profile` |
| Onboarding Survey | `/khao-sat` | Khảo sát thông tin tuyển sinh khởi đầu: câu hỏi cố định lưu vào profile, câu hỏi custom của admin lưu vào `khac` (định dạng `Câu hỏi - Câu trả lời`) | `/api/auth/survey/questions`, `/api/auth/survey/submit` |
| Career analysis | `/phan-tich-nang-luc` | Nhập điểm theo môn/kỳ/năm, chọn snapshot, xem fit theo rubric có độ phủ, khám phá và lưu lựa chọn điểm chuẩn 2025; ba tỉ lệ phù hợp (học lực/tính cách/tổng thể) và ma trận 3×2 | `/api/career/*` |
| Interest discovery | `/kham-pha-so-thich`, `/lam-bai`, `/ket-qua` | 108 câu (60 RIASEC + 48 cặp), lưu nháp 10 chặng, chấm điểm, diễn giải thận trọng | `/api/interest/*` |

Notes:

- The five feature routes and their data APIs require a valid `lp_session` cookie. `/api/health` and `/api/auth/*` are public.
- `/admin` uses a separate admin cookie and CSRF token; it is lazy-loaded, noindex, and not linked from the public UI. A normal user session never grants admin access.
- Users with `mustChangePassword` are redirected to `/doi-mat-khau` before any protected page or data API.
- The Benchmark scores page no longer exposes `nhom_nganh`; the backend endpoint and the ignored query parameter remain for legacy compatibility.
- The Exam blocks page labels the source count as “trường xét tuyển” and shows the actual number of joined schools with score data.
- The ranking page displays a warning that the current calculation is not a subject-combination ranking.

## 3. Tech stack and runtime

| Layer | Technology |
|---|---|
| Frontend | React 18.2 + Vite 5 + Tailwind 3; local shadcn-style components |
| Routing / HTTP | react-router-dom 6; axios with base URL `/api` |
| Charts / Markdown | Recharts; react-markdown + remark-gfm + rehype-raw |
| Backend | Express 4 + `sql.js` 1.10 (SQLite compiled to WebAssembly) |
| Admission DB | `backend/database/learnpath.db` (~109 MiB), not committed; public APIs read it, admins write through a guarded engine |
| Auth DB | `backend/database/auth.db` (small, auto-created if missing, not committed; present with real data, schema v12), writable |
| Import | `backend/src/database/init.js` |
| Auth | Custom username/password; Node `crypto` scrypt; server-side sessions; separate admin auth/CSRF/audit; `sql.js` auth DB; user profile |
| Tests / lint / CI | Committed backend `node:test` suite (315 tests) + frontend `node:test` suite (40 tests) + GitHub Actions (tests/build/audit); lint and E2E not committed |

Runtime facts:

- `sql.js` loads the admission DB file into RAM at startup. Public requests never write it; admin CRUD writes through a serialized backup/transaction/`quick_check`/atomic-save/reload engine.
- The auth DB is a separate `sql.js` file. Registration/login/logout, admin auth, user management, and audit write only that file.
- Vite proxies `/api` to `http://localhost:3001` in development.
- Production needs a reverse proxy for `/api`, HTTPS, an SPA fallback to `index.html`, the correct `APP_ORIGIN`, and production secrets for admin CSRF/IP hashing.
- The backend refuses to start if the admission DB is missing. It does not create an old schema (fixed in KI-01).
- The auth DB schema is versioned with `PRAGMA user_version = 12`; older versions are migrated with a backup. An incompatible or incomplete auth DB stops startup.
- Interest module: 108 items (60 RIASEC + 48 pairs) seeded from `backend/src/data/interest_instrument_v1.json`; scoring is pure and versioned. Pair items store `leftKey`/`rightKey` per row; odd items put the first letter on the left, even on the right. Missing answers are not zero.
- Career match: `hocLucFit` uses the percentile of the student's self-reported exam total against the national distribution; `tinhCachFit` is histogram intersection over complete RIASEC groups; `tongHopFit` is the weighted pair and is null if either component is null. `pBench` is the share of candidates at or above a total and is never an admission probability.
- Three-component major-group fit (added 2026-11-01): `F_m = w_L,g·L_m + w_H,g·H_m + w_M,g·M_m`, all three on a 0–100 scale.
  - `L_m` = `10 × Σ a_mj·x_j` with `a_mj = r_mj / Σ r_mj` and `r ∈ {4 cốt lõi, 3 quan trọng, 2 liên quan, 1 hỗ trợ}` per subject (`backend/src/career/hocLuc.js`; data in `career_subject_priorities.json`, 143 rows matching 143 valid rubric rows 1:1).
  - `H_m` reuses `tinhCachFit`.
  - `M_m = 50·(1 + Σ c·t·x / Σ c)` with `x = D/24` (`backend/src/career/mbti.js`). The per-major `c`/`t` profile is **not invented**: `career_mbti_profile.json` has `status = chua_xac_dinh`, so `M_m = null` with reason `thieu_ho_so_mbti` until a reviewed profile exists.
  - Weights come from pairwise matrices normalised by the row geometric mean (Crawford–Williams/RAND) and live in `career_group_weights.json` (12 groups; CNTT = 0.54994561 / 0.24021087 / 0.20984352, so +20 M points adds 4.1969). All config files are produced by `backend/scripts/derive-career-weights.js` (dry-run by default, `--write` to apply); after an admin edit, `--write` refuses to overwrite `career_group_weights.json` or `career_subject_priorities.json` unless `--force` is passed.
  - A missing component keeps `groupFit` null and exposes `groupFitPartial` (re-normalised over the present weights), `groupFitCoverage`, `groupFitMissing` and `groupReasons`. The legacy `reasons` array is unchanged.
  - `GET /api/career/group-config` (user) and `GET /api/admin/career/group-config` (admin) return the 12 groups, the MBTI profile state and the priority config; the admin panel shows them in the “Trọng số 12 khối” tab. Admin writes: `PUT /api/admin/career/group-config/groups` (partial list of `{ code, wHocLuc, wHolland, wMbti }`; each triple positive, sum 1 ± 0.002) and `PUT /api/admin/career/group-config/priorities` (`{ key, priorities: { subject: r } }`; same subject set, integer r 1–4); `GET /api/admin/career/group-config/priorities` lists all 143 rows with an opaque `key`. Writes go through `backend/src/career/configStore.js`: validate → JSON backup in `backend/database/backups/` (5 newest per file) → atomic replace → `clearCache()` → audit (`admin.career.group_weights.update`, `admin.career.subject_priorities.update`). The JSON files remain the source of truth; the auth DB schema is unchanged. A no-op save returns `changed: false` and writes no audit row.
- Display fix: the bipolar MBTI bar used `(D+24)/48`, which put a positive `D` (first letter) on the right. It is now `100·(24−D)/48` with the first letter on the left; the backend `D = Σ(even) − Σ(odd)` sign is unchanged.
- Bipolar charts (2026-11-01): `frontend/src/lib/bipolar.js` is the single source for the sign rule (`axisPercent`, `formatD`, `describePair`). `BipolarAxisChart.jsx` renders one combined diverging chart for all four pairs on the result page (left = first letter/+24, right = second letter/−24, centre = 0, D column with the lean); `BipolarBars` in `InterestChart.jsx` reuses the same helpers. Regression test `frontend/test/bipolar.test.js` (B1–B7) pins `+24 → 0 %`, `−24 → 100 %`, and the screenshot values (`E–I D=−9` right, `S–N`/`T–F` centre, `J–P D=+2` left). Run with `cd frontend && npm test`.
- M-0 normalized `edumind_rubrics.json`: 143 valid rubrics, 2 excluded (`entryScore > 30`), thresholds ≤ 10 and summing to `entryScore`; see `RUBRIC_CHANGELOG.md`.
- Rubric-derived set counts (verified 2026-11-01): 143 valid rows, 132 distinct major names, 141 distinct school–major pairs, 19 distinct normalised subject-weight multisets, 62 distinct (subject, weight) sets. The “79 bộ trọng số” figure in the brief is **not reproducible** from the current rubric file (see KI-26).
- Default user cookie: `lp_session`, HttpOnly, SameSite=Lax, Path=/, 7 days, `Secure` when `NODE_ENV=production`.
- Default admin cookie: `lp_admin_session` (`__Host-lp_admin_session` in production), HttpOnly, SameSite=Strict, Path=/, 8 h absolute/30 min idle, `Secure` in production.
- If behind a trusted reverse proxy, set `TRUST_PROXY=1`; otherwise leave it unset to avoid spoofed client IPs.
- AI agent provider (2026-12-02): OpenAI-compatible `https://api.taphoaai.info.vn/v1/chat/completions`, model `claude-fable-5`, key stored in `backend/.env` under the legacy `OLLAMA_*` env names. No SDK dependency; native tool calls map to the existing read-only tool registry. Outbound DNS prefers IPv4 (`ipv4first`), kept as a safe default from the previous provider.
- Admission statistics (2026-12-01): `program_admission_stats` (admission DB, additive) stores one row per program × year × round with `program_key = ma_truong|program_name`. `GET /api/tinh-hinh-tuyen-sinh` returns only the Q/N/B/D/G indicators with server-fixed Vietnamese labels; a missing table answers `200 { available: false }` instead of a 500. Pilot data: 192 rows for ĐHBK Hà Nội (2024–2026). **B = "Tỷ lệ thực hiện chỉ tiêu" (never "độ hot"), D = "Chưa có dữ liệu" when `nv1Status = NO_DATA` (never inferred from Q or N), fit ratios are never "% đỗ".**
- Longitudinal snapshots (2026-12-01): `assessment_snapshots` + `snapshot_major_fits` (auth DB v12) freeze the user's Holland/MBTI/academic/target inputs with a `content_hash` over **inputs only** (derived major fits excluded). Capture hooks fire on interest submit and on `PUT /api/career/scores|exam-scores`; a no-change re-save returns `created: false, reason: 'unchanged'`. `GET /api/snapshots/compare?first=&second=` returns a structured diff; `/so-sanh-tien-trinh` renders it and hands off to `/tro-ly-ai?compare=a,b`.

### Authentication and access

- Register fields: username, password, password confirmation. Username is 3–32 ASCII letters/digits/`.`/`_`/`-`, starting and ending with a letter/digit. Password is 8–128 characters with at least one letter and one digit.
- Password hashes use scrypt (`N=32768, r=8, p=1`) with a 16-byte random salt. Login is case-insensitive for the username.
- Sessions are server-side; the auth DB stores only SHA-256 hashes of random session tokens. Logout deletes the current session. Changing a password revokes other sessions.
- User statuses: `active`, `locked`, `deleted` (soft delete keeps the username and can be restored). Locked/deleted users cannot log in; sessions are revoked on lock/delete.
- Admin-created users and password resets set `must_change_password`; data APIs return `403 PASSWORD_CHANGE_REQUIRED` until the user changes it at `/doi-mat-khau`.
- Login rate limits: 5 failures per IP+username and 30 failures per IP per 15 minutes. Registration is limited to 10 attempts per IP per hour. Admin login is 5 per IP+username and 20 per IP per 15 minutes. Limits are in-memory per process.
- Registration auto-logs in the new account. Duplicate usernames return 409 (this reveals that a username exists; login errors stay generic).
- Admins are separate accounts created only via `cd backend && npm run admin:create -- --username <name>`. Admin sessions use a separate cookie, CSRF header, and audit log; there is no public admin registration or admin-management API.
- Not implemented yet: self-service password reset, email verification, MFA/TOTP, admin MFA, CAPTCHA.

## 4. Data sources

| Source | Format | Source count | Target table |
|---|---|---|---|
| `data/de_an_tuyen_sinh/` | Markdown | 307 files (year 2026) | `de_an_tuyen_sinh` (`nam = 2026`) |
| `data/de_an_tuyen_sinh_2027/` | Markdown | 18 files (year 2027) | `de_an_tuyen_sinh` (`nam = 2027`) |
| `data/diem_chuan/scraped_tuyensinh*.json` | JSON | 37 school keys / 2,617 mark entries | `diem_chuan` |
| `data/diem_thptqg_2026/diem_thi_THPTQG_2026.csv` | CSV (UTF-8 BOM) | 1,131,975 rows | `diem_thi_thptqg` |
| `data/khoi_thi/theo_khoi_thi/` | TXT | 260 files → **245 in the live DB**; parser now produces **281** | `khoi_thi` |
| `data/khoi_thi/theo_truong/` | TXT | 260 files | `truong` |
| `data/tinh_hinh_tuyen_sinh/*.pdf` (HUST §13 + Bảng 1) | PDF parsed with `pdf-parse@1.1.1` | 192 program-year rows (62×2024, 63×2025, 67×2026) | `program_admission_stats` |

Live DB snapshot (2026-10-23):

- 1,131,975 candidates; 2,617 score rows; 307 proposals; 260 schools; 245 blocks; 192 `program_admission_stats` rows (BKA pilot).

Live DB snapshot (2026-12-03, after the 2027 proposals migration):

- 325 proposals across 307 schools: 307 rows `nam = 2026` + 18 rows `nam = 2027` (18 schools have both years, 289 only 2026); unique index `idx_de_an_ma_nam (ma_truong, nam)`.
- 35 distinct score codes/names; only 33 join to `truong`; 227 of 260 schools have no score data.
- 853 score rows have an empty `to_hop_mon`.
- All 2,617 `diem_chuan` rows have `nam = 2025`, while the UI/product branding says 2026.
- 6 candidate rows have all score fields null.
- 0 score cells are zero in the live DB because the old parser converted `0` to `NULL`.
- A fresh import with the fixed parser produces 12 zero score cells and 5 all-null rows. Those values are not live until a rebuild.

## 5. Domain definitions

### Benchmark score methods

The `phuong_thuc` values are:

1. `Điểm thi THPT`
2. `Điểm ĐGNL HSA`
3. `Điểm ĐGTD TSA`
4. `Điểm ĐGNL V-ACT`
5. `Chứng chỉ SAT`

Each method has a different scale. The UI shows the corresponding scale and warns that scores from different methods must not be compared directly.

### `to_hop_mon`

`diem_chuan.to_hop_mon` is a text field containing one or more subject-block codes such as `A00`, `A01`, `D01`. The API uses `LIKE '%code%'` for block filtering. Empty values cannot be filtered by block.

### `so_truong` vs joined schools

`khoi_thi.so_truong` is the count of schools listed in the source block file. It is **not** the number of schools that have score data for that block. For A00 the source count is 232, while only 25 schools join to `diem_chuan` in the live DB. The UI now shows both meanings separately.

### `so_nganh`

`so_nganh` in `/api/khoi-thi/:maKhoi` is the number of distinct majors for a school in that block, compared case-insensitively. The source data contains capitalization variants such as “Kỹ thuật Điện” and “Kỹ thuật điện”.

### Ranking

The current ranking API sums every subject supplied by the user and compares that total with the sum of **all** subject scores for every candidate. This is not a ranking within a subject combination. The UI discloses the limitation; the calculation is still open (KI-02).

## 6. Known data limits

- Five school codes are mapped incorrectly: `HCP→HCH`, `MTU→MTC`, `NHB→NVH`, `SKH→SKD`, `UEF→KSA`. These rows currently belong to unrelated schools.
- `DNV` and `FPT` have score rows but are missing from `truong`.
- 47 proposal codes are missing from `truong`.
- 5 wrong mappings + 2 orphans affect 251 score rows (212 + 39).
- 15 block files were skipped by the old importer; the fixed parser recovers 36 codes and skips only one file with no block code.
- The live DB has not been rebuilt with the fixed importer.

Details and status: `KNOWN_ISSUES.md`.

## 7. Current status

- Username/password auth is implemented: register, login, logout, `/me`, change password, protected feature routes, protected data APIs, rate limits, and security headers.
- Forced password change, locked/deleted user handling, and session revocation are implemented.
- A hidden admin panel is implemented: separate admin auth/CSRF/session policy, overview, user management (create/bulk/edit/lock/unlock/restore/reset/soft delete), admission CRUD on all five tables, and an audit log.
- Admin data writes use a serialized engine with backup, transaction, `quick_check`, atomic save, reload, and write-block on failure. Backups are capped at 5.
- Auth verification passed: 206/206 backend tests; admin E2E smoke on temp DBs; production cookie flags.
- Frontend build passes: main JS ~1,249 kB (gzip ~369 kB); `InterestRunner` and `InterestResult` are lazy chunks; `AdminPage` ~121 kB. The >500 kB main-chunk warning remains (KI-11).
- Main pages have error states instead of empty catches.
- Pagination is validated and returns 400 for invalid values.
- `de-an` returns the real total count.
- Admission stats + longitudinal snapshots (2026-12-01): `GET /api/tinh-hinh-tuyen-sinh` (+ `/meta`), `GET|POST /api/snapshots`, `GET /api/snapshots/:id`, `GET /api/snapshots/compare`; `/so-sanh-tien-trinh` page; 3 read-only agent tools (`get_user_snapshots`, `compare_two_snapshots`, `get_program_admission_context`); capture hooks on interest submit and career score saves.
- `so_nganh` uses case-insensitive distinct majors.
- Data mapping, coverage, ranking semantics, and the real DB rebuild still need user approval.
- The real `backend/database/auth.db` is now v7 with 13 users, 1 admin, 108 interest items, 8 weight rows, and 7 config keys. It was migrated from v6 and reseeded with the normalized rubrics on 2026-10-31; backups are `auth.db.v6-backup-20261031130214132` and `auth.db.pre-m0-20261031130214177`. The historical v1→v2 migration cause is not established; a v1 backup exists. Tests use temp auth DBs.
- The admission DB hash was unchanged after tests/smoke (`C06329AD8FBB3B8FCC87FAEEB16D5B9ECEA9E8DCB2A19E660B24824ED0ED0F05`).
- No commit, push, or PR has been made.
