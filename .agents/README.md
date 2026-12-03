# .agents — LearnPath project memory

Purpose: help the next agent/session understand LearnPath **in a few minutes**, find the right files, and make changes through every required layer without reading the whole repository.

> Read `../AGENTS.md` first, then this file. You do not need every document for every task; use the routing table below.

## Choose documents by task

| Task | Read at minimum |
|---|---|
| UI text, style, component | `PROJECT_CONTEXT.md` → `ARCHITECTURE.md` (Frontend) → the page/component |
| Add/change a filter, API, or query | `ARCHITECTURE.md` (API + DB) → `PLAYBOOKS.md` sections 1–3 → the route/page |
| Auth, session, or security change | `ARCHITECTURE.md` (Auth + Admin) → `plans/user-auth.md` / `plans/admin-panel.md` → `TESTING.md` (auth/admin) |
| Admin panel change | `plans/admin-panel.md` → `ARCHITECTURE.md` (Admin) → `TESTING.md` (admin smoke) |
| Data, import, school mapping | `PROJECT_CONTEXT.md` (Data) → `KNOWN_ISSUES.md` → `PLAYBOOKS.md` sections 5–6 |
| Admission statistics (Q/N/B/D/G) or snapshots/history | `ARCHITECTURE.md` (API + DB) → `PLAYBOOKS.md` section 13 → `TESTING.md` §2.9 → the store/route/lib |
| Schema/DB change | `ARCHITECTURE.md` (DB) → `PLAYBOOKS.md` section 4 → `TESTING.md` |
| Bug investigation | `KNOWN_ISSUES.md` → relevant files → `TESTING.md` |
| Subagent work | `AI_RULES.md` (workflow + subagent protocol) |
| Handoff | `PROJECT_STATUS.md` → `AI_RULES.md` (handoff) |

## 30-second overview

- **Product**: LearnPath, a career/education guidance website for Vietnamese high-school students and parents.
- **Scope**: admission data is read-only for users and editable by admins through a hidden `/admin` area (sửa đề án tuyển sinh, sửa điểm chuẩn, thêm dữ liệu mới thủ công); home and auth pages are public.
- **Frontend**: React 18 + Vite 5 + Tailwind 3; 11 protected feature pages plus home, login, register, change password, and a lazy admin area.
- **Backend**: Express 4 + `sql.js`; the admission DB is loaded into RAM and admin writes go through a guarded engine; auth uses a separate small writable auth DB (schema v12).
- **Data**: 325 proposal rows — 307 Markdown files for 2026 plus 18 files in `data/de_an_tuyen_sinh_2027/` (tagged `nam=2027`); 2,617 score rows; 1,131,975 candidates; 260 schools; 245 blocks in the current DB; 192 `program_admission_stats` rows (BKA pilot 2024–2026).
- **Longitudinal layer**: `/api/tinh-hinh-tuyen-sinh` (Q/N/B/D/G) + `/api/snapshots` (frozen marks, `GET /compare`) + a `/so-sanh-tien-trinh` page + 3 read-only agent tools. Fixed labels: B = "Tỷ lệ thực hiện chỉ tiêu" (never "độ hot"), D = "Chưa có dữ liệu" when `nv1Status = NO_DATA` (never inferred), fit ratios are never "% đỗ".
- **Current risk area**: admin/auth operational limits, the unexpected real auth DB migration, data mapping/coverage, ranking semantics, and rubric↔program name ambiguity (KI-28). See `KNOWN_ISSUES.md`.

## Verified facts (2026-10-23)

| Item | Result | Evidence |
|---|---|---|
| Frontend build | Pass | `npm run build`: 3,064 modules; `SoSanhTienTrinh` 17.49 kB (gzip 4.88 kB), `TroLyAI` 47.18 kB, `snapshotHelpers` shared chunk 2.75 kB, `vendor-d3` 88.90 kB (gzip 30.21 kB); main JS 439.37 kB (gzip 115.19 kB); CSS 94.05 kB (gzip 15.19 kB); Vite still warns about the main chunk > 500 kB |
| Backend start | Pass | `Database connected`; `Auth database ready`; `Server running on http://localhost:3001` |
| `/api/health` | 200 public | `{ status: "ok" }` |
| Data APIs without a session | 401 | `/api/de-an`, `/api/diem-chuan`, `/api/khoi-thi`, `/api/diem-thi` |
| `/api/auth/register` + `/api/auth/me` | Pass | Register sets `lp_session`; `/me` returns the user without the password hash |
| Forced password change | Pass | Admin-created/reset accounts get `403 PASSWORD_CHANGE_REQUIRED` until `/doi-mat-khau` succeeds |
| `/api/auth/logout` | Pass | Clears cookie and invalidates the old session |
| Session persistence | Pass | Session survives a backend restart and a browser reload |
| Auth rate limits | Pass | Login and registration return 429 with `Retry-After` |
| User cookie | Pass | `httpOnly`, `sameSite=lax`, `secure`, `path=/`, `maxAge=604800000` in production |
| Admin auth | Pass | Separate cookie (`sameSite=strict`), 8 h absolute, 30 min idle, max 3 sessions, `X-Admin-CSRF` |
| Admin user CRUD | Pass | Create/bulk/edit/lock/unlock/restore/reset/soft delete on temp auth DB |
| Admin data CRUD | Pass | Five tables on temp admission DB; backup, transaction, `quick_check`, atomic reload |
| Admin audit | Pass | Login/user/data actions; secrets stripped; IP hashed; 180-day retention |
| Auth DB path guard | Pass | Same path as the admission DB, including a different letter case on Windows, aborts startup |
| `/api/de-an?limit=2` | 200 authenticated | `total=307`, `data.length=2` |
| `/api/de-an?search=Hà Nội` | 200 authenticated | `total=35` |
| `/api/de-an` invalid pagination | 400 authenticated | `limit=abc`, `limit=0`, `offset=-1`, `limit=1001` all return 400 |
| `/api/diem-chuan?limit=2` | 200 authenticated | `total=2617` |
| `/api/diem-chuan` invalid pagination | 400 authenticated | `limit=abc`, `offset=-1` |
| `/api/khoi-thi/A00` | 200 authenticated | `so_truong=232`; 25 joined schools; BKA `so_nganh=82`; HVN `so_nganh=22` |
| `/api/diem-thi/ranking?toan=8&van=8&ly=8` | 200 authenticated | rank 420,859 of 1,131,975; 7 distribution bins |
| Current DB | Loaded | 245 blocks, 260 schools, 2,617 score rows, 307 proposals, 1,131,975 candidates, **192 `program_admission_stats` rows** (BKA pilot 2024–2026, added additively 2026-12-01) |
| Import source parser | Pass in temp DB | 260 block files → 281 unique codes; 1 file skipped; 12 zero score cells preserved; 5 all-null candidate rows |
| Browser E2E | Pass (temporary scripts) | 16 auth/route/UI checks; 19 admin checks on temp DBs |
| Unit/integration tests | Pass 315/315 | Backend `node:test` suite (shared profile scores, career score/rubric validation, onboarding, target sync, custom questions admin CRUD, schema v12 migration, interest scoring/API/admin, rubric invariants, career match M1–M23, three-component group fit W1–W14 + G1, career config writes U1–U10 + admin API, agent tools/loop/api/detached-run/resume/cancel/memory/prompt, admission-stats store + API, snapshot store/API/hooks); temp auth/admission DBs and temp JSON copies; real admission DB untouched |
| Admin career config | Pass | `GET /api/admin/career/group-config/priorities` lists 143 rows with unique keys; `PUT .../groups` and `PUT .../priorities` validate, back up, write atomically, clear the cache, and audit; no-op saves write nothing; MBTI `c/t` remain null so M stays null |
| Interest instrument | Pass | 60 RIASEC + 48 pairs; 6 groups × 10, 4 pairs × 12 (6 even + 6 odd); per-item `leftKey`/`rightKey`; T1–T14 scoring tests |
| Rubric normalization (M-0) | Pass | 145 rubrics → 143 valid, 2 excluded (`entryScore > 30`); 0 valid L2/L3/L5 errors; `RUBRIC_CHANGELOG.md` |
| Career match M18 | Pass | 143 computable rubrics; median `hocLucFit` 77.6 at 7.0/subject; 33/143 ≥ 95 % |
| CI | Workflow added | `.github/workflows/ci.yml`: backend tests, frontend build, non-blocking audit; not run on GitHub until push |
| Admission DB integrity | Pass | SHA-256 unchanged after API/UI/admin tests (`C06329AD8FBB3B8FCC87FAEEB16D5B9ECEA9E8DCB2A19E660B24824ED0ED0F05`). The **only** deliberate write ever made to the live DB outside admin CRUD is the additive `program_admission_stats` table (192 rows, 2026-12-01, backup `learnpath-20261201-022849-*`, `quick_check=ok`); the 5 pre-existing tables kept their row counts |
| Real auth DB | v12 (migrated 2026-12-01) | 28 users, 1 admin, 108 interest items, 8 weight rows, 7 config keys; v11 added `agent_user_facts` + `chat_messages.status` with backup `auth.db.v10-backup-20261130173730810`; v12 added `assessment_snapshots` + `snapshot_major_fits` with backup `auth.db.v11-backup-20261130192959967` (28 users intact after); historical backups `auth.db.v6-backup-20261031130214132`, `auth.db.v7-backup-20261107113941850`, `auth.db.v8-backup-20261107165802902`, `auth.db.v9-backup-20261107175949592` (KI-24 covers the v1 backup) |
| AI provider | Switched 2026-12-02 | `backend/.env` → `https://api.taphoaai.info.vn/v1`, `claude-fable-5`; real `/chat/completions` chat + tool-call + SSE stream round-trip OK (note: `claude-fable-5.1` is listed by `/v1/models` but returns 404 "not supported by any configured account in this group") |
| AI agent upgrade | Pass 2026-12-01 | Detached runs + resume + self-learning: backend `npm test` 266/266, frontend `npm test` 22/22, `npm run build` pass; live E2E smoke 26/26 (client disconnected mid-run → answer saved `done`, resume stream replayed `done`, foreign attach 404, 2 facts learned, usage counted); real auth DB migrated v10→v11 with backup |
| Admission stats + snapshots (P1/P2) | Pass 2026-12-01 | backend `npm test` **315/315**, `npm run test:db` **14/14**, frontend `npm test` **40/40**, `npm run build` pass. New tests: `admissionStats` unit 8, `snapshots` integration 18, `admissionStats` integration 14, `agentPrompt` 4, `agentTools` 12, frontend `admissionStats` 9 + `snapshotHelpers` 9. Live smoke (temp auth DB + real admission DB): `GET /api/tinh-hinh-tuyen-sinh?ma_truong=BKA` → 200 `available:true`, 72 programs × 2024/2025/2026, every `nv1Status=NO_DATA`, `labels.fulfillmentRate="Tỷ lệ thực hiện chỉ tiêu"`; `major_name=Khoa học máy tính` → `confidence=standard`, unknown name → `programs=[]`; `POST /api/snapshots` → 201 then 200 `unchanged`; `PUT /api/career/scores` → `snapshot.created=true`, identical re-save → `unchanged`, compare → `scoreChanges=1 status=added`; 401 anonymous, 400 bad `year`/`limit`/`source`/duplicate ids, 404 unknown/foreign mark. Real admission DB: only the additive `program_admission_stats` table added (192 rows), old tables unchanged, backup `learnpath-20261201-022849-*`; temp auth DB used for smoke and deleted |
| Đề án tuyển sinh 2027 (F1–F8) | Pass 2026-12-03 | Live migration `backend/scripts/import-de-an-2027.js --apply` (backup `learnpath-backup-20261203-030612.db` in `$env:TEMP`, `quick_check=ok`): `de_an_tuyen_sinh` **325 rows** (307 `nam=2026` + 18 `nam=2027`), 307 distinct schools, unique index `idx_de_an_ma_nam`. API smoke: list `total=325`, `?nam=2027`→18, `?nam=2026`→307, `?nam=abc`→400, detail default `nam=2027`, `?nam=2026`→old content, unknown→404, anonymous→401. Admin smoke (temp DBs): `nam` meta column required 2000–2100, search "2027"→18, POST missing year→400, POST duplicate `(BKA,2027)`→409 `Đề án tuyển sinh đã tồn tại với ma_truong=BKA, nam=2027.`, PATCH conflict→409, backups+audit (`entity=de_an_tuyen_sinh`, create/update/delete). Tests: backend **328/328**, frontend **44/44** + `npm run build` pass; live DB SHA-256 unchanged after every non-F2 phase |

Important: the 281-block result is from a **temporary** database. The live DB still has 245 blocks until the user approves a rebuild and a backup is made.

## File map

| Path | What it is |
|---|---|
| `AGENTS.md` | Entry point and hard rules |
| `.agents/README.md` | This file |
| `.agents/AI_RULES.md` | Workflow, severity levels, subagent rules, checklists |
| `.agents/PROJECT_CONTEXT.md` | Product, users, data sources, runtime limits |
| `.agents/ARCHITECTURE.md` | System diagram, API reference, schema, data flow |
| `.agents/PLAYBOOKS.md` | Step-by-step recipes for common upgrades |
| `.agents/KNOWN_ISSUES.md` | Verified issues, status, evidence, remediation |
| `.agents/TESTING.md` | Commands, smoke matrix, acceptance criteria |
| `.agents/PROJECT_STATUS.md` | Current status and session history |
| `.agents/scripts/inspect-db.js` | Read-only admission DB audit; never writes |
| `plans/user-auth.md` | Reviewed auth plan, threat notes, and test matrix |
| `plans/auth-hardening.md` | Future auth phases; Phase 2 schema must be v3 because v2 is taken by the admin panel |
| `plans/admin-panel.md` | Approved admin panel plan, decisions, APIs, phases, tests, rollback |
| `backend/server.js` | Express startup, admin/auth mounts, protected routes, CORS/security middleware |
| `backend/scripts/admin-create.js` | CLI to create/reset/disable/enable/list admins |
| `backend/src/auth/` | `authDb`, `password`, `session`, `adminAuth`, `adminSession`, `adminAudit`, `rateLimit`, `origin`, `validation` |
| `backend/src/admin/` | `dataSchema`, `dataValidation`, `admissionWrite`, `userAdmin`, `routeUtils`, `errors` |
| `backend/src/database/db.js` | Runtime admission DB loader; no schema creation; exports `DB_PATH`/`reloadDb` |
| `backend/src/database/init.js` | Admission schema source of truth and importer |
| `backend/src/routes/` | `auth`, `admin`, `adminAuth`, `adminUsers`, `adminData`, `adminOverview`, `adminAudit`, `adminSurvey`, `adminCareer`, `adminInterest`, `deAn`, `diemChuan`, `khoiThi`, `diemThi`, `career`, `careerSimulation`, `interest`, `tinhHinhTuyenSinh`, `snapshots`, `queryParams` |
| `backend/src/admission/` | `stats.js` (pure B/D/G/score-delta formulas), `store.js` (read-only `program_admission_stats` access + fixed `LABELS`) |
| `backend/src/snapshot/` | `store.js` (capture/list/get/compare + content-hash dedupe), `hook.js` (`captureAfter` non-fatal capture used by routes) |
| `backend/src/database/programStatsSchema.js` | Shared DDL for `program_admission_stats` (init + importer + tests) |
| `backend/scripts/parse-school-stats-pdf.js` | HUST PDF → `data/tinh_hinh_tuyen_sinh/hust_tuyen_sinh_2024_2026.json` (192 rows) |
| `backend/scripts/import-program-stats.js` | Import program stats; dry-run by default, `--apply` writes with backup + `quick_check` |
| `plans/nang-cap-tuyen-sinh-va-agent-lich-su.md` | The approved upgrade plan (decisions D1–D12, phases F1–F6, progress log §6) |
| `backend/src/interest/` | `content`, `scoring` (pure T1–T14), `interpretation`, `store`, `admin` |
| `backend/src/career/` | `subjects` (block map), `examScores`, `match` (percentile/benchmark/fit/matrix/config), `recommendations` |
| `backend/src/data/interest_instrument_v1.json` | 108-item instrument seed (60 RIASEC + 48 pairs) |
| `backend/scripts/audit-rubrics.js` | Read-only rubric audit (L1–L5) |
| `backend/scripts/normalize-rubrics.js` | M-0 normalization; dry-run by default, `--write` applies |
| `backend/scripts/reseed-rubrics.js` | Re-seed auth DB rubrics; dry-run by default, `--apply` writes with backup |
| `backend/src/curriculum/curriculumStore.js` | Curriculum CRUD store; unique key `LOWER(school_name)+LOWER(major_name)`; validates before any write |
| `backend/src/data/curriculum_bka.json` | 67 ĐHBK Hà Nội (BKA) curriculum programs from official sources (`ts.hust.edu.vn`, catalog PDF); 10 include per-semester courses (621 courses), 57 are `semesters: null` |
| `backend/scripts/seed-curriculum-bka.js` | Validates then upserts `curriculum_bka.json` into auth DB `curriculums` (`node scripts/seed-curriculum-bka.js`); back up `auth.db` first |
| `backend/src/data/simulations/*.json` | Career simulation seeds, one file per major (5 total). Each: `overview` (roles/salary/radars/`estimatedMinutes`), `dayInLife`, 3 `gameRounds` in engine order `troubleshooting` → `logic_sequencer` → `pid_tuning`, `realityCheck`, RIASEC, `admissionReference` (DB `diem_chuan` values + `note` source). `tu_dong_hoa.json` (EE-E1) also sets `overview.showFactory3d` |
| `backend/scripts/seed-career-simulations.js` | Validates then syncs `simulations/*.json` into auth DB `career_simulations`; dry-run by default. `--apply` creates a `<path>.seed-backup-<stamp>` backup first, then inserts missing rows; `--update-existing` additionally overwrites rows whose content drifted from the JSON (deep-compare per column). `LEARNPATH_AUTH_DB_PATH` for temp DBs |
| `backend/src/careerSimulation/simulationStore.js` | Reads simulations from auth DB + `UPCOMING_SIMULATIONS_PLACEHOLDERS` (filtered so a seeded major is never also a placeholder) |
| `backend/src/routes/careerSimulation.js` | `/api/mo-phong-nghe-nghiep/*`: list, detail, `evaluateRound` (400 for unsupported engine; PID tolerance default 35), save-log |
| `backend/test/integration/careerSimulationSeeds.test.js` | Seed contract: 5 files, 3 engines in order, real admission numbers, BME-01 links real ET2 curriculum courses, tuned PID presets win while defaults lose (physics harness mirrors `PidTuningLab.jsx`) |
| `frontend/src/components/simulation/` | `SimulationExperience` (shell), `CabinetTroubleshooter` (`ui.inputPrefix`), `LogicRunner`, `PidTuningLab` (disturbance writes `valueRef` + clears history), `CareerRadarReport` (renders `admissionReference.note`), `Factory3DCanvas` (EE-E1 only) |
| `RUBRIC_CHANGELOG.md` | M-0 change record and rollback notes |
| `frontend/src/context/AuthContext.jsx` | Auth state, login/register/logout/changePassword, 401 handling |
| `frontend/src/components/ProtectedRoute.jsx` | Redirects guests to `/dang-nhap` and preserves the target |
| `frontend/src/pages/AuthPage.jsx` | Login/register form and confirmation validation |
| `frontend/src/pages/ChangePasswordPage.jsx` | Change-password form; used for forced change |
| `frontend/src/pages/AdminPage.jsx` | Lazy admin area: login, shell/nav, overview, users, data, audit |
| `frontend/src/pages/InterestLanding.jsx`, `InterestRunner.jsx`, `InterestResult.jsx` | Interest module; runner/result are lazy |
| `frontend/src/components/interest/` | Likert/bipolar scales, progress, radar + bars |
| `frontend/src/components/career/FitBars.jsx`, `TinhCachMatrix.jsx` | Three fit ratios and 3×2 matrix |
| `frontend/src/components/admin/` | Admin UI components |
| `frontend/src/lib/api.js` | Axios client with credentials and auth methods |
| `frontend/src/lib/adminApi.js` | Admin API client with cookie/CSRF handling |
| `frontend/public/robots.txt` | Disallows `/admin` and `/api/` |
| `data/de_an_tuyen_sinh/` | 307 school proposal Markdown files (year 2026) |
| `data/de_an_tuyen_sinh_2027/` | 18 school proposal Markdown files (year 2027) |
| `data/diem_chuan/` | Score JSON files |
| `data/diem_thptqg_2026/` | Candidate CSV |
| `data/khoi_thi/theo_khoi_thi/` | 260 block files |
| `data/khoi_thi/theo_truong/` | 260 school files |

## Status vocabulary

- **Fixed** — code/data was changed and verified.
- **Mitigated** — the harmful symptom is removed or clearly disclosed, but the root cause remains.
- **Open** — verified and still present.
- **Deferred** — needs a product/data decision or a rebuild.

Do not mark something Fixed because the code “looks right”. Use the evidence section of `KNOWN_ISSUES.md` and repeat the check.

## Documentation rules

- Agent documentation is in English. UI text, business labels, and data values remain Vietnamese.
- Keep current live-DB numbers separate from numbers produced by the import code in a temporary DB.
- Do not copy old counts from a previous session without re-checking them.
- Every claim about a bug should name the command/query and the observed result.
- Do not run destructive commands just to make the docs consistent.

## Safety

- Never run `npm run db:init` on the real admission DB without explicit user approval and a backup.
- For import experiments, use `LEARNPATH_DB_PATH` with a temporary file.
- Admin CRUD creates backups in `backend/database/backups/` (max 5), but they are local only; take an external backup before risky edits.
- Treat `backend/database/auth.db` as real user data: back it up before deleting/replacing it, and never point `LEARNPATH_AUTH_DB_PATH` at `learnpath.db`.
- Use a temporary auth DB for automated auth/admin tests and for `npm run admin:create` experiments; do not create test accounts/admins in a real auth DB.
- The real auth DB currently has 0 admins (KI-24); create the first admin only when the user asks.
- Do not commit or push unless the user asks. Both `.db` files are ignored.
- Stop any background server you started before finishing a session.
