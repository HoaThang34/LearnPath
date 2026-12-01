# Kế hoạch nâng cấp (bản thực thi 2026-12-01): Dữ liệu Tuyển sinh & AI Agent lưu trữ lịch sử

> Nguồn gốc: `c:\Users\Admin\Downloads\ke_hoach_nang_cap_he_thong_learnpath.md` (bản đề xuất).
> Bản này là **plan đã được đọc lại, đối chiếu với code thật và chỉnh sửa để khả thi**, dùng làm tài liệu
> thực thi duy nhất cho phiên làm việc 2026-12-01. Tiến độ được cập nhật ngay trong mục 6.
>
> **Phân loại**: L3 (schema auth DB v11→v12, thêm bảng vào admission DB) + L2 (API/UI mới).
> Người dùng đã ủy quyền toàn quyền tự quyết và thực hiện, không hỏi lại. Mọi thay đổi schema đều **additive**
> (không xoá/dòng dữ liệu nào), có backup trước khi ghi, và có rollback.

---

## 1. Hai trụ cột (giữ nguyên tinh thần bản đề xuất)

1. **Trụ cột 1 — "Tình hình tuyển sinh & Mức quan tâm ngành học"**: bảng `program_admission_stats`
   cấp `trường – chương trình – năm`, các chỉ số $B$ (tỷ lệ thực hiện chỉ tiêu), $D$ (mức quan tâm NV1),
   $G$ (xu hướng nhập học), $\Delta$ (chênh lệch điểm), hiển thị **cạnh** điểm phù hợp $F$, không cộng dồn.
2. **Trụ cột 2 — AI Agent lưu trữ & so sánh lịch sử**: `assessment_snapshots` + `snapshot_major_fits`,
   capture khi nộp bài test / cập nhật hồ sơ, 3 tool chỉ đọc mới, prompt mới, UI so sánh 2 mốc.

## 2. Quyết định kỹ thuật (tự trả lời các điểm mơ hồ)

| # | Câu hỏi | Quyết định | Lý do |
|---|---|---|---|
| D1 | Bảng `program_admission_stats` đặt ở DB nào? | **Admission DB** (`learnpath.db`) — đúng như plan | Nguồn dữ liệu tuyển sinh; đọc qua `getDb()` giống 5 bảng hiện có |
| D2 | `school_id`/`program_id` (plan) dùng số nguyên? | Dùng **`ma_truong` (TEXT)** + `program_name`; khoá định danh `program_key = maTruong\|programName` | Hệ thống không có bảng `program`; mọi bảng hiện có join bằng `ma_truong`. Tạo bảng `program` chỉ để phục vụ 1 FK là thừa |
| D3 | `snapshot_major_fits.program_id`? | Dùng **`program_key`** + các cột đọc thẳng (`school_code`, `major_name`, `admission_block`, `method`, `year`) | Cùng lý do D2; khoá = khoá rubric/selection hiện có |
| D4 | Bảng snapshot đặt ở DB nào? | **Auth DB**, migration **v11 → v12** | Dữ liệu cá nhân (điểm, tính cách) phải gắn `user_id`, đi theo cơ chế backup/migration sẵn có |
| D5 | Nguồn dữ liệu pilot? | PDF chính thức **"Thông tin tuyển sinh ĐH chính quy 2026 – ĐHBK Hà Nội"** (đã tải về `data/tinh_hinh_tuyen_sinh/source/`), mục **13. Thông tin về tuyển sinh của 2 năm gần nhất** (2025 & 2024: chỉ tiêu, số nhập học, điểm trúng tuyển/3 thang điểm) + **Bảng 1** (chỉ tiêu 2026) | Plan trích đúng tài liệu; mục 13 chứa đủ $Q$, $N$, điểm chuẩn theo từng phương thức. **Không có số NV1** → $D$ = `Chưa có dữ liệu` (đúng tinh thần plan) |
| D6 | Parser PDF? | Thêm dependency `pdf-parse@1.1.1` (pure JS, không native) + script `parse-school-stats-pdf.js` có **quy tắc ô gộp**: chỉ đọc $Q$/$N$ từ dòng đầu của mỗi khối chương trình, các dòng phương thức sau chỉ mang điểm; chống cộng trùng; báo cáo cờ cần soát tay | Plan yêu cầu rõ "kiểm tra ô gộp và chống cộng trùng"; `pdf-parse` trích text tiếng Việt tốt (đã thử: 51 trang, 70.442 ký tự) |
| D7 | Số năm dữ liệu? | 2024, 2025 (mục 13) + 2026 (chỉ tiêu Bảng 1, chưa có nhập học → `partial`). Biểu đồ 3 năm: cột $Q$ 2024–2026, đường $N$ 2024–2025 | Đủ 3 mốc theo đề xuất mà không bịa số |
| D8 | AI backend? | Vẫn **OpenAI-compatible `motapis.com/v1` / `deepseek-v4-flash`** (không phải Ollama local như plan gọi tên) | Thực tế hệ thống đã chuyển 2026-11-23; tool-calling giữ nguyên |
| D9 | Chỗ nào là "trang chi tiết ngành"? | Ngăn kéo chi tiết trong **Bản đồ ngành** (`/phan-tich-nang-luc` → `CareerMap` drawer), ngay dưới thẻ "Độ phù hợp năng lực" | Hiện không có trang chi tiết ngành độc lập; drawer là nơi duy nhất có $F$ cạnh điểm chuẩn |
| D10 | Snapshot chụp ở đâu? | Tự động: (a) nộp bài trắc nghiệm sở thích, (b) lưu điểm học bạ / điểm thi tổ hợp — có **bỏ qua nếu không có gì đổi**; Thủ công: `POST /api/snapshots` | Plan: "mỗi khi hoàn thành bài test hoặc cập nhật hồ sơ"; skip-if-unchanged chống spam snapshot |
| D11 | Biểu đồ dùng thư viện nào? | **D3** cho biểu đồ cột/đường 3 năm và radar chồng lớp (đúng plan); không thêm dependency mới | `d3@7.9.0` đã có trong frontend |
| D12 | Trang so sánh? | Trang mới **`/so-sanh-tien-trinh`** (lazy, protected) + nút "Hỏi AI Agent phân tách sự thay đổi" nhảy sang `/tro-ly-ai?compare=a,b` | Plan mô tả 1 giao diện riêng; tách trang để không quá tải `/kham-pha-so-thich/ket-qua` |

## 3. Thiết kế dữ liệu

### 3.1 `program_admission_stats` (admission DB — thêm vào `init.js`)

```
id, ma_truong, program_name, program_key, year, admission_round,
quota(Q), admitted_count(A), confirmed_count, enrolled_count(N), nv1_count(V1, NULL),
cutoff_score, score_scale,
fulfillment_rate(B), nv1_interest_ratio(D, NULL), yoy_enrollment_growth(G, NULL),
is_new_program, data_status('verified'|'partial'|'no_nv1_data'),
source_type('school_published'|'moet_hemis'), source_name, source_url, imported_at,
UNIQUE(ma_truong, program_name, year, admission_round, cutoff_scale_key)
```

Chỉ số tính sẵn tại thời điểm ghi (ETL), đúng công thức plan, với ngoại lệ:
- $B > 100\%$ → giữ nguyên số gốc, thêm cờ `over_quota=1` (giải thích, không mặc định "hấp dẫn hơn").
- Thiếu $V_1$ → `nv1_interest_ratio = NULL`, `data_status='no_nv1_data'`, UI hiện **"Chưa có dữ liệu"**,
  **cấm** suy ra từ $A$.
- $N_{t-1}=0$ hoặc ngành mới → `yoy_enrollment_growth = NULL` + `is_new_program=1`.

### 3.2 `assessment_snapshots` + `snapshot_major_fits` (auth DB, v12)

```
assessment_snapshots: id, user_id, created_at, source('interest_submit'|'profile_update'|'manual'),
attempt_id, mbti_type, mbti_scores_json, holland_code, holland_scores_json,
academic_profile_json, target_majors_json, cutoff_reference_year, content_hash, captured_json(meta)

snapshot_major_fits: id, snapshot_id, program_key, school_code, school_name, major_name,
admission_block, method, year, fit_score(F), academic_fit(L), holland_fit(H), mbti_fit(M),
cutoff_score_snapshot, score_delta(Δ), no_fit_reason
```

`content_hash` = hash của (holland, mbti, điểm, ngành mục tiêu) → nếu giống snapshot cuối thì **không tạo**
tránh trùng lặp khi lưu hồ sơ không đổi.

### 3.3 Công thức (module thuần `backend/src/admission/stats.js`)

$B = N/Q\times100$; $D = V_1/Q$ (NULL nếu thiếu); $G = (N_t-N_{t-1})/N_{t-1}\times100$ (NULL nếu $N_{t-1}=0$);
$\Delta = T_{học sinh} - \text{điểm chuẩn}$ (NULL nếu thiếu một bên);
$F = a_gL+b_gH+c_gM$ (dùng `groupFit` sẵn có, không đổi); **không** dùng $R=(1-\lambda)F+\lambda T$ trong giai đoạn này.

## 4. Lộ trình thực thi (6 giai đoạn, chạy tuần tự)

| Giai đoạn | Công việc | Đầu ra / nghiệm thu |
|---|---|---|
| **F1 — Schema & ETL** | `init.js` + bảng mới; auth DB v12; `parse-school-stats-pdf.js`; `import-program-stats.js` (dry-run mặc định, backup + atomic khi `--apply`); dữ liệu pilot HUST JSON; migration additive cho DB thật | JSON pilot + báo cáo parse (cờ ô gộp); DB thật có bảng (backup tồn tại) |
| **F2 — Backend & API** | `admission/stats.js` (unit test edge cases), `admission/store.js`, route `GET /api/tinh-hinh-tuyen-sinh`; `snapshot/store.js`, route `/api/snapshots` (list/get/compare/capture), hook capture ở submit bài test + lưu điểm | API smoke 200/400/401; backend test xanh |
| **F3 — AI Agent** | 3 tool `get_user_snapshots`, `compare_two_snapshots`, `get_program_admission_context` (RBAC bằng `ctx.userId`); prompt: nhãn "Tỷ lệ thực hiện chỉ tiêu", cấm suy $D$ từ $A$, hướng dẫn so sánh 2 snapshot | `agentTools` test mới; lint prompt |
| **F4 — Frontend** | `api.js`; `AdmissionStatsPanel` (D3 cột+đường 3 năm, nhãn nguồn, tooltip); trang `/so-sanh-tien-trinh` (radar D3 chồng lớp + bảng so sánh + nút Hỏi AI); nối TroLyAI `?compare=`; nav + link từ kết quả sở thích | `npm run build`, `npm test` xanh |
| **F5 — Nghiệm thu & tài liệu** | `cd backend && npm test`; `cd frontend && npm test && npm run build`; API smoke theo `TESTING.md`; cập nhật `AGENTS.md`, `.agents/README|ARCHITECTURE|PROJECT_CONTEXT|TESTING|KNOWN_ISSUES|PROJECT_STATUS` | Báo cáo có bằng chứng |
| **F6 — Báo cáo & tắt máy** | Báo cáo cuối + cập nhật plan này; **tắt máy** (`shutdown /s /t 120`) | Máy tắt sau khi hoàn tất |

## 5. Rủi ro & kiểm soát (giữ từ plan gốc)

- **Cộng trùng số liệu (ô gộp)**: parser chỉ đọc $Q$/$N$ dòng đầu khối; phát hiện lặp → cờ + chống cộng.
  Kiểm tra đối soát: tổng $N$ 2025 của HUST so với tổng Bảng 1 (2026) — bất thường thì báo, không im lặng.
- **"Độ hot" hiểu nhầm**: nhãn cố định *"Tỷ lệ thực hiện chỉ tiêu"*, tooltip + system prompt nhấn mạnh.
- **LLM suy diễn NV1**: tool trả `nv1_status: "NO_DATA"`; prompt cấm suy $D$ từ $A$.
- **Bảo mật dữ liệu lịch sử**: mọi truy vấn snapshot lọc theo `req.user.id` / `ctx.userId`; test isolation.
- **Không đụng dữ liệu thật ngoài phần được phê duyệt**: không `db:init`, không xoá gì; admission DB chỉ
  **thêm bảng** qua script có backup; auth DB migration v12 có backup tự động của `authDb.js`.

## 6. TIẾN ĐỘ (cập nhật liên tục)

- [x] **Đọc tài liệu** `.agents/*` + `AGENTS.md`, đọc plan gốc.
- [x] **Baseline**: `git status --short` sạch, `git log -1` = `721575c update memorys`, nhánh `main`.
- [x] **Khảo sát code**: tools registry, prompt, interest submit, authDb migration, init.js, routes, UI.
- [x] **Thử parse PDF HUST**: `pdf-parse` trích xuất OK (51 trang, 70.442 ký tự, tiếng Việt đúng);
      xác định mục 13 là nguồn dữ liệu pilot.
- [x] **F1 — Schema & ETL**: (xem mục "Nhật ký F1" bên dưới)
- [x] **F2 — Backend & API**: (xem mục "Nhật ký F2" bên dưới)
- [x] **F3 — AI Agent**: (xem mục "Nhật ký F3" bên dưới)
- [x] **F4 — Frontend**: (xem mục "Nhật ký F4" bên dưới)
- [x] **F5 — Nghiệm thu & tài liệu**: (xem mục "Nhật ký F5" bên dưới)
- [x] **F6 — Báo cáo & tắt máy**: (xem mục "Nhật ký F6" bên dưới)

### Nhật ký F1 (hoàn thành 2026-12-01)

**Kết quả: cả 2 schema migration + ETL pilot đều xanh, DB thật đã migrate có backup.**

1. **Auth DB v11 → v12** (`backend/src/auth/authDb.js`):
   - `SCHEMA_VERSION = 12`; thêm `createSnapshotSchema()` (bảng `assessment_snapshots`
     + `snapshot_major_fits`, index theo `user_id, created_at` và `snapshot_id`).
   - Nối vào `createSchema`, `verifySchema` (required tables), và nhánh migration
     `if (version <= 11)` trong `migrateSchema` (vòng lặp `version >= 1 && version <= 11`).
   - **DB thật đã migrate**: backup `auth.db.v11-backup-20261130192959967` tự tạo,
     `user_version=12`, 28 users giữ nguyên, 2 bảng mới tồn tại.
   - Tests: thêm test v1→v12 init + test migration v11→v12 (`test/db/authDb.test.js`).
     `npm run test:db` = **14/14 pass**.

2. **Admission DB — bảng `program_admission_stats`**:
   - Nguồn DDL duy nhất: `backend/src/database/programStatsSchema.js`
     (dùng chung bởi `init.js` và script import — không thể lệch nhau).
   - `init.js`: DROP/CREATE + `ensureProgramStatsSchema(db)` (full rebuild path).
   - Script migration additive: `backend/scripts/import-program-stats.js`
     (dry-run mặc định, `--apply` qua engine `writeAdmission`: backup + transaction
     + `quick_check` + ghi atomic; idempotent — re-apply không nhân bản).
   - **DB thật đã ghi**: 192 rows, backup `learnpath-20261201-022849-*` tồn tại
     (backup KHÔNG có bảng mới → chứng minh additive), 5 bảng cũ giữ nguyên
     counts (281/260/2617/1131975/307), `quick_check=ok`.

3. **Parser PDF** (`backend/scripts/parse-school-stats-pdf.js`, dependency `pdf-parse@1.1.1`):
   - Nguồn: PDF chính thức HUST "Thông tin tuyển sinh ĐH chính quy 2026" (51 trang),
     mục 13 (ĐH chính quy 2025+2024) + Bảng 1 (chỉ tiêu 2026).
   - Xử lý ô gộp/lặp: strip lặp header + số trang (kèm khoảng trắng), chỉ đọc Q/N
     từ dòng đầu khối phương thức (cờ `QUOTA_IN_METHOD_ROW` nếu gặp số ở dòng sau),
     chống năm lạc vào quota (`YEAR_LIKE_INTEGER_DROPPED`), gộp tên chương trình
     bị mất do ngắt trang (`PROGRAM_NAME_RECOVERED`), drop row rỗng
     (`EMPTY_ROW_DROPPED`), đánh dấu 6 chương trình mới.
   - Kết quả: **192 rows** (62×2024 + 63×2025 + 67×2026), 0 row rỗng, 0 trùng lặp.
   - Đối soát: quotaSum 2024=10785 → 2025=10240 → 2026=9640; IT1 khớp số công bố
     (2025 THPT 29.19/30, 2024 28.53/30); N/Q ≈ 1.0 nhất quán qua các năm.
   - **Không bịa số**: 100% row có `source_type=school_published`, NV1 không có
     trong PDF → tất cả `nv1_interest_ratio=NULL` + `data_status=no_nv1_data`
     (UI sẽ hiện "Chưa có dữ liệu", đúng như plan D5).

4. **Module công thức** `backend/src/admission/stats.js` (thuần, không side-effect):
   - `fulfillmentRate` (B, >100% giữ nguyên + cờ `overQuota`), `nv1InterestRatio`
     (D, NULL khi thiếu V1 — **không** suy từ A), `yoyEnrollmentGrowth` (G, 4 lý do
     null: `thieu_nam_truoc`/`nam_truoc_khong_nhap_hoc`/`thieu_nam_hien_tai`/`nganh_moi`),
     `scoreDelta` (Δ, NULL khi thiếu một bên), `determineDataStatus`, `buildIndicators`.
   - Unit test `test/unit/admissionStats.test.js`: **8/8 pass**.

5. **Số liệu pilot đã vào DB thật**: 192 rows (BKA), kiểm chứng bằng SQL:
   `IT1 2024 B=103.13 over_quota=1`, `IT1 2025 B=99.67 G=-9.39`,
   `IT1 2026 partial (chưa có nhập học)`.

**Rủi ro đã kiểm soát**: không chạy `db:init`; cả 2 DB thật đều có backup trước
khi ghi; backend/portal không đang chạy (port 3001/5173 trống) nên không có
bản RAM nào ghi đè.

### Nhật ký F2 (hoàn thành 2026-12-01)

**Kết quả: 2 API mới + capture hook hoạt động; `npm test` backend = 307/307 pass.**

1. **`GET /api/tinh-hinh-tuyen-sinh`** (`backend/src/admission/store.js` + `backend/src/routes/tinhHinhTuyenSinh.js`):
   - Module đọc thuần: `getAdmissionStats`, `findProgramByMajorName` (3 mức khớp
     `exact|standard|partial` + `confidence` trả về cho UI), `scoreDeltaForRow`,
     `hasStatsTable()` (cache — bảng chưa import → **200** với
     `available:false` + lý do, không phải 500).
   - Query: `ma_truong`, `program_key`, `major_name`, `year`, `limit`, `offset`
     (validate 400 khi sai); response luôn kèm `labels` cố định
     (`fulfillmentRate: "Tỷ lệ thực hiện chỉ tiêu"`), `totals` theo năm, `sources`.
   - `GET .../meta`: 4 chỉ số + công thức + 3 disclaimer ("B không phải độ hot",
     "D thiếu dữ liệu thì Chưa có dữ liệu, không suy từ A", "tỉ lệ phù hợp không phải % đỗ").
   - **Không bịa số**: mọi giá trị thiếu → `null` + `nv1Status: "NO_DATA"`.

2. **`/api/snapshots`** (`backend/src/snapshot/store.js` + `backend/src/routes/snapshots.js`):
   - `captureSnapshot(userId, source, {attemptId})`: đóng băng Holland + cặp MBTI
     + điểm học bạ/điểm thi + ngành mục tiêu + top 15 ngành có `fit_score`
     (`groupFit` → fallback `tongHopFit`), `score_delta = tStudent − điểm chuẩn`.
   - `content_hash` (sha256 của **chỉ input người dùng**, không gồm fit suy ra)
     → giống snapshot cuối thì **không ghi** (`reason:'unchanged'`) — chống spam.
   - `listSnapshots` / `getSnapshot` / `compareSnapshots`: mọi truy vấn lọc
     `user_id` (RBAC); compare trả `holland/mbti/academic/targets/majors` diff
     + `summary.identical`.
   - Routes: `GET /` (list, paging validate), `GET /:id`, `GET /compare?first&second`
     (400 nếu thiếu/trùng, 404 nếu không thuộc chủ), `POST /` (201 tạo / 200 skip,
     400 nếu `source` sai).

3. **Capture hook** (`backend/src/snapshot/hook.js` `captureAfter`):
   - Nối vào **route** (không đụng store → tránh cycle): `POST /api/interest/attempt/:id/submit`,
     `PUT /api/career/scores`, `PUT /api/career/exam-scores`.
   - Non-fatal: lỗi snapshot chỉ thêm field `snapshot` vào response + `console.error`,
     không làm hỏng thao tác chính đã commit.
   - Re-save điểm y hệt → `snapshot.created=false, reason='unchanged'`.

4. **Tests mới**:
   - `test/integration/admissionStats.test.js` — **14/14** (401, 3 năm, over-quota
     giữ >100%, `NO_DATA`, partial 2026, cutoff đa phương thức, 3 mức match,
     400 tham số sai, meta, bảng thiếu → `available:false`).
   - `test/integration/snapshots.test.js` — **18/18** (401, tạo/bỏ qua, hook tự động,
     list/detail/compare, validate, **RBAC cross-user 404 + list rỗng**,
     `captureSnapshot` reject input sai).
   - `backend npm test` = **307/307 pass** (baseline 266 → +8 unit F1 + 33 integration F2).

### Nhật ký F3 (hoàn thành 2026-12-01)

**Kết quả: 3 tool mới + 2 nguyên tắc prompt; `npm test` backend = 315/315 pass.**

1. **Registry tool** (`backend/src/agent/tools.js`) — thêm 3 tool **read-only**, mọi
   truy vấn đi qua `ctx.userId` (mô hình không bao giờ tự truyền user id):
   - `get_user_snapshots` — liệt kê mốc (`listSnapshots`) hoặc chi tiết 1 mốc
     (`getSnapshot`); trả `artifacts` kiểu `links` trỏ sang `/so-sanh-tien-trinh`.
     Không có dữ liệu → `coDuLieu:false` + lý do (mốc tự tạo khi nộp trắc nghiệm/lưu điểm).
   - `compare_two_snapshots` — `compareSnapshots(ctx.userId, first, second)`:
     400 khi thiếu/trùng mã mốc (`ToolInputError`), `coDuLieu:false` khi mốc
     không thuộc chủ; trả Holland/MBTI/điểm/ngành mục tiêu/điểm phù hợp +
     `tongKet` + `cacThayDoi` (tiếng Việt) — **chỉ đúng những gì hai mốc ghi lại**.
   - `get_program_admission_context` — `getAdmissionStats({ma_truong, program_key,
     major_name, year})`: luôn kèm `nhanChiTieu` (nhãn B cố định),
     `nv1_status` (`NO_DATA` → dữ liệu D là `null` trong data, `"Chưa có dữ liệu"`
     trong artifact table), `lyDoGNull`, `ghiChu` cấm diễn giải B thành độ hot.
     Bảng chưa import → `coDuLieu:false` + lý do; không khớp ngành → `doKhop:null`.
   - `PAGE_LINKS` thêm `compareHistory` (`/so-sanh-tien-trinh`) và `admissionStats`.
2. **Prompt** (`backend/src/agent/prompt.js`) — thêm 2 nguyên tắc (12, 13):
   - **12 — Tình hình tuyển sinh**: B = N/Q không phải độ hot/xác suất trúng tuyển;
     `nv1_status = "NO_DATA"` ⇒ D là "Chưa có dữ liệu", **cấm suy D từ số trúng
     tuyển/chỉ tiêu**, cấm suy độ cạnh tranh từ B.
   - **13 — Lịch sử & so sánh**: snapshot là ảnh chụp quá khứ; chỉ nêu thay đổi
     tool trả về; hai mốc giống nhau ⇒ nói "không có thay đổi", cấm bịa tiến bộ;
     gợi ý trang `/so-sanh-tien-trinh`.
3. **Tests**:
   - `test/unit/agentTools.test.js` mở rộng (12/12): seed 2 dòng
     `program_admission_stats` (B + G + `NO_DATA`), `ensureProgramStatsSchema`
     vào DB tạm; test B over-quota 103.13 giữ nguyên, D = null không bị suy,
     artifact table D → "Chưa có dữ liệu"; unknown major / thiếu tham số → 400
     (`ToolInputError`); RBAC: user khác không thấy mốc, list rỗng.
   - `test/unit/agentPrompt.test.js` — **4/4**: 2 nguyên tắc mới có mặt, ngày
     `2026-12-01`, không lộ `OLLAMA_API_KEY`.
   - `backend npm test` = **315/315 pass** (307 → +4 prompt + 4 tool).

### Nhật ký F4 (hoàn thành 2026-12-01)

**Kết quả: UI 2 trụ dựng xong; `frontend npm test` = 40/40, `npm run build` pass (3.064 module).**

1. **API client** (`frontend/src/lib/api.js`) — thêm `getAdmissionStats`,
   `getAdmissionStatsMeta`, `getSnapshots`, `getSnapshotDetail`,
   `compareTwoSnapshots`, `createSnapshot` (tất cả `withCredentials: true`).
2. **Lib thuần** (không đặt quy tắc định dạng trong component):
   - `frontend/src/lib/admissionStats.js` — `NO_DATA`, `INDICATOR_LABELS`,
     `DISCLAIMERS`, `formatPercent`/`formatSigned` (số âm dùng dấu trừ thật −),
     `nv1Value` (NO_DATA thắng số lạ → D không bao giờ bị suy),
     `fulfillmentValue`, `yoyValue` (giữ `reason` cho G null),
     `buildIndicatorRows`, `buildYearSeries` (null giữ nguyên, không thành 0),
     `buildIndicatorMatrix`, `chartMax` (không chia 0 khi toàn null).
   - `frontend/src/lib/snapshotHelpers.js` — `RIASEC_ORDER/LABELS`,
     `sourceLabel`, `formatMarkTime`, `formatDelta` (dấu phẩy thập phân),
     `parseCompareParam` (chỉ cặp id nguyên > 0, khác nhau),
     `buildCompareMessage` (đủ 2 mốc + "không có thay đổi"),
     `hollandAxes` (sắp đúng thứ tự RIASEC, thiếu nhóm → null),
     `mbtiPairRows`, `summaryChips`, `orderByTime`, `defaultPair`.
3. **Panel tình hình tuyển sinh** — `frontend/src/components/career/AdmissionStatsPanel.jsx`
   (fetch theo `ma_truong` + `major_name`), D3 cột Q + đường N cho 3 năm
   (2024–2026), ma trận chỉ tiêu × năm, dòng nguồn/trạng thái dữ liệu,
   3 DISCLAIMERS cố định; trạng thái loading / lỗi (nút thử lại) /
   `available:false` / không khớp ngành. Nối vào `CareerMap.jsx` ngay dưới
   thẻ F trong ngăn kéo chi tiết.
4. **Trang so sánh** — `frontend/src/pages/SoSanhTienTrinh.jsx` (lazy, route
   `/so-sanh-tien-trinh` trong `App.jsx`, mục menu "So sánh tiến trình" trong
   `Layout.jsx`): danh sách mốc, 2 select, nút so sánh, chip tóm tắt, radar
   RIASEC D3 chồng lấn 2 lớp (chỉ vẽ khi cả 2 mốc đủ 6 nhóm), bảng Holland /
   4 trục MBTI / điểm / mục tiêu / ngành phù hợp, trạng thái rỗng ("Tạo mốc
   đầu tiên"), deep-link `?compare=`/`?first=&second=`.
5. **Bàn giao AI** — nút "Hỏi AI Agent" → `/tro-ly-ai?compare=a,b`;
   `TroLyAI.jsx` parse param, chờ `status.consented` + không streaming rồi
   `handleSendMessage(buildCompareMessage(...))` **đúng một lần** (ref guard),
   `setSearchParams({}, { replace: true })` để reload không gửi lại.
6. **Link phụ** — thẻ "Tiến trình của bạn" trong `InterestResult.jsx` trỏ sang
   `/so-sanh-tien-trinh`.
7. **Tests frontend mới** (node:test, ESM): `frontend/test/admissionStats.test.js`
   (A1–A9) + `frontend/test/snapshotHelpers.test.js` (S1–S9) → **40/40 pass**;
   `npm run build` pass, `SoSanhTienTrinh` là chunk lazy riêng (17,49 kB).

### Nhật ký F5 (hoàn thành 2026-12-01)

**Kết quả: toàn bộ nghiệm thu xanh; tài liệu cập nhật; smoke live 29 checks.**

1. **Test**:
   - `cd backend && npm test` = **315/315 pass**; `npm run test:db` = **14/14**;
     thêm assert capture hook vào `test/integration/interest.test.js`
     (submit → `snapshot.created=true`, `source=interest_submit`;
     submit lại → `created=false, reason=unchanged`, không tạo dòng trùng).
   - `cd frontend && npm test` = **40/40 pass**; `npm run build` pass
     (3.064 module, main JS 439,37 kB, CSS 94,05 kB).
2. **API smoke live** (auth DB tạm `%TEMP%\learnpath-f5-smoke-auth.db`,
   admission DB thật **chỉ đọc**; server dev dừng + DB tạm xoá sau đó):
   - 401 cho khách trên cả 2 API mới; register/me 201/200.
   - `GET /api/tinh-hinh-tuyen-sinh?ma_truong=BKA` → `available:true`,
     **72 chương trình**, năm 2024/2025/2026, mọi `nv1Status=NO_DATA`,
     `labels.fulfillmentRate = "Tỷ lệ thực hiện chỉ tiêu"`;
     `meta.disclaimers` = 3; `major_name=Khoa học máy tính` → `confidence=standard`,
     tên lạ → `programs=[]`; `year=abc`/`limit=0` → 400.
   - `POST /api/snapshots` → 201 rồi `created:false reason=unchanged`;
     `PUT /api/career/scores` → `snapshot.created=true`, lưu y hệt →
     `unchanged`, đổi điểm → mốc mới; compare → `scoreChanges=1 status=added`;
     `source=hacked`/id trùng → 400, mốc lạ → 404, thiếu compare → 400.
   - Lỗi phát hiện & xử lý trong smoke: body tiếng Việt cần
     `charset=utf-8` (không thì `PUT /api/career/scores` trả 400 do lệch mã) —
     đã chạy lại đúng, không phải lỗi sản phẩm.
3. **Tài liệu** (mọi tầng theo hard rule 4):
   - `AGENTS.md` — auth DB v12, 192 dòng stats, 11 trang UI, 3 tool agent,
     số test 315/40, ghi chú nhãn B/D.
   - `.agents/ARCHITECTURE.md` — API `tinh-hinh-tuyen-sinh` + `snapshots`,
     hook capture, DDL `program_admission_stats`, auth DB v12 (2 bảng snapshot),
     tool registry + prompt rule 12/13, bất biến dữ liệu (D null, B ≠ độ hot,
     pilot chỉ BKA, khớp tên ngành → KI-28), route `/so-sanh-tien-trinh`.
   - `.agents/PROJECT_CONTEXT.md` — schema v12, 315/40 test, nguồn dữ liệu PDF,
     192 dòng, 2 khối kiến trúc mới.
   - `.agents/TESTING.md` — §2.1 cập nhật bảng test, **§2.9 smoke stats/snapshot
     (9 nhóm check)**, checklist UI mới, số module build mới.
   - `.agents/PLAYBOOKS.md` — **mục 13** "Extend admission statistics or
     longitudinal snapshots" (quy trình 6 bước cho mỗi lớp).
   - `.agents/KNOWN_ISSUES.md` — **KI-28** (tên ngành rubric có thể khớp chương
     trình khác `entryScore` trong ngăn kéo; đã bật `match.confidence`).
   - `.agents/README.md` — bảng fact, trạng thái verify, file map mới.
   - `.agents/PROJECT_STATUS.md` — Session 8 + dòng update log v1.7.0.
4. **Dọn dẹp**: xoá probe tạm `tmp_pdf_probe.js`, `backend/tmp_probe2.js`;
   port 3001 giải phóng; DB smoke tạm xoá.
5. **Không thay đổi**: không commit/push/PR; không `db:init`; không sửa bảng
   admission cũ; không đổi hợp đồng API cũ.

### Nhật ký F6 (hoàn thành 2026-12-01)

**Kết quả: báo cáo nghiệm thu đã gửi; toàn bộ 6 giai đoạn F1–F6 hoàn tất.**

- **Bằng chứng cuối**: backend `npm test` **315/315**, `npm run test:db` **14/14**;
  frontend `npm test` **40/40**, `npm run build` **pass** (3.064 module,
  `SoSanhTienTrinh` chunk lazy riêng); smoke live **29 checks** (§2.9 TESTING.md).
- **Dữ liệu**: admission DB thật chỉ **thêm** bảng `program_admission_stats`
  (192 dòng, backup `learnpath-20261201-022849-*`, `quick_check=ok`, 5 bảng cũ
  giữ nguyên 281/260/2617/1131975/307); auth DB thật ở **v12**
  (backup `auth.db.v11-backup-20261130192959967`, 28 users).
- **Tài liệu**: `AGENTS.md` + 7 tệp `.agents/*` + plan này (Nhật ký F1–F6).
- **Vệ sinh**: không còn `tmp_*` probe, port 3001 đã giải phóng, DB smoke tạm
  đã xoá, server nền đã dừng.
- **Không commit/push/PR** (hard rule 1). Máy tắt theo yêu cầu
  (`shutdown /s /t 120`) sau khi báo cáo.
