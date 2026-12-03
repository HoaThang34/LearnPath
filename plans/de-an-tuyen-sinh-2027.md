# KẾ HOẠCH — Đề án tuyển sinh 2027 (thêm năm dữ liệu, giữ đề án 2026)

- **Trạng thái**: ĐÃ LÊN KẾ HOẠCH — **CHỜ DUYỆT**. Chưa thực hiện thay đổi nào ngoài việc thu thập 18 file Markdown 2027 (xong, nằm ở `data/de_an_tuyen_sinh_2027/`).
- **Ngày lập**: 2026-12-03
- **Mục tiêu**: đưa đề án 2027 vào hệ thống bằng cách thêm cột **năm** vào `de_an_tuyen_sinh`, nạp 18 đề án 2027, giữ nguyên 307 đề án 2026; cả hai năm đều hiển thị trên UI có **tag 2026 / 2027**.
- **Không nằm trong phạm vi**: không sửa/xóa dữ liệu 2026, không rebuild toàn bộ DB (`db:init`), không đụng `diem_chuan`/`khoi_thi`/`truong`, không commit/push.

---

## 1. Hiện trạng đã xác minh (evidence)

| Sự kiện | Kết quả | Bằng chứng |
|---|---|---|
| File 2027 đã thu thập | 18 file trong `data/de_an_tuyen_sinh_2027/`, UTF-8 không BOM, H1 đều "... 2027" | `Get-ChildItem` + validate script (18/18 OK) |
| File 2026 | 307 file trong `data/de_an_tuyen_sinh/` | `Get-ChildItem … -Filter *.md` → 307 |
| Cả 18 mã 2027 đều đã có file 2026 | Đúng 18/18 (BKA, PCH, HCB, HCA, CSH, ANH, KHA, DBG, TQU, LPS, DKC, IUH, DTD, UEF, DCD, TDL, DVL, QSA) | PowerShell match `\[$code\]` |
| Live DB `de_an_tuyen_sinh` | 307 dòng, **0 mã trùng**, chưa có cột `nam` | `node .agents/scripts/inspect-db.js` → "Proposals: 307 rows", "Duplicate proposal codes: 0", `CREATE TABLE … (id, ma_truong, ten_truong, noi_dung, nguon)` |
| Sau khi nạp 2027 | 325 dòng = 307 (nam 2026) + 18 (nam 2027); 307 trường distinct; 18 trường có 2 dòng | 307 + 18, không mã nào trùng năm |
| Học viện Quốc tế (AIS) | **Không có** file 2026 lẫn 2027 (nguồn không có trang chi tiết) → không có gì để thêm | Quét sitemap + 7 URL đoán = 404; không có `[AIS]` trong bộ 2026 |
| `INSERT OR IGNORE` hiện tại | Không chặn trùng (bảng không có UNIQUE) | DDL `init.js:365-371` không có unique |

**Toàn bộ điểm đọc ghi `de_an_tuyen_sinh` (phải rà khi thêm cột):**

| Vị trí | Dòng | Ghi chú |
|---|---|---|
| `backend/src/database/init.js` | 293-318 (`importDeAn`), 365-371 (DDL) | import + schema |
| `backend/src/routes/deAn.js` | 16, 27 (list), 47 (detail `queryOne` không LIMIT) | **Mơ hồ khi 2 dòng/c trường** |
| `backend/src/agent/tools.js` | 488, 491, 495 (`get_de_an_excerpt`) | 491-495: ứng viên trùng tên → 2 dòng cùng mã sẽ thành `canChonTruong` sai |
| `backend/src/routes/adminData.js` | 121 (đếm phụ thuộc khi xóa) | an toàn (đếm tổng) |
| `.agents/scripts/inspect-db.js` | 133 (`expectedCounts.de_an_tuyen_sinh: 307`), 411-420 | cập nhật sau migration |
| Fixtures test | `agentTools.test.js:64,89`; `agentApi.test.js:100`; `adminData.test.js:146,169` | **phải thêm cột `nam`**, nếu không INSERT theo meta sẽ lỗi |
| UI | `DeAnTuyenSinh.jsx:258` (hardcode "năm 2026"), `:294` (`key={school.ma_truong}` — trùng key khi 2 dòng), `TrangChu.jsx:330` và `:1302` (copy "2026") | |

Admin UI (`DataPanel.jsx`, `DataFormDialog.jsx`) sinh form/tổng hợp từ `tableMeta.columns` → chỉ cần thêm mô tả cột vào `dataSchema.js`.

---

## 2. Quyết định cần duyệt (D1–D8)

Khuyến nghị: **duyệt cả bảng theo khuyến nghị** (trừ D2/D6 nếu bạn muốn chọn cách khác).

| ID | Câu hỏi | Khuyến nghị | Phương án khác |
|---|---|---|---|
| **D1** | Kiểu dữ liệu năm | Cột **`nam INTEGER NOT NULL DEFAULT 2026`** trong `de_an_tuyen_sinh` — nhất quán với `diem_chuan.nam` | `tag TEXT` (không khuyến nghị: khó lọc/sắp xếp) |
| **D2** | Vị trí file dữ liệu | **Giữ nguyên** `data/de_an_tuyen_sinh/` (2026) + `data/de_an_tuyen_sinh_2027/` (2027); năm suy ra từ thư mục trong code (`[{folder, nam}]`) — không di chuyển 307 file, ít tài liệu phải sửa | Gom `data/de_an_tuyen_sinh/{2026,2027}/` (sạch hơn nhưng `git mv` 307 file + sửa nhiều tài liệu) |
| **D3** | Cách ghi vào live DB | **Script additive** `backend/scripts/import-de-an-2027.js` (mẫu: `import-program-stats.js`): dry-run mặc định, `--apply` = backup → `ALTER TABLE` + nạp 18 dòng → `quick_check` → ghi atomic. **Không `db:init`.** | Rebuild toàn bộ bằng `db:init` (không khuyến nghị: đổi cả `khoi_thi` 245→281, rủi ro lớn) |
| **D4** | Hợp đồng API (L3 — cần đồng ý) | `GET /api/de-an`: **trả cả hai năm** (`total=325`), thêm field `nam` vào row, thêm **param tùy chọn `?nam=2026|2027`** (invalid → 400). `GET /api/de-an/:maTruong`: thêm **`?nam=`**, mặc định = **năm mới nhất** (`ORDER BY nam DESC, id DESC`). Chỉ **cộng thêm** field/param, không đổi shape `{data,total}` cũ | `?nam` bắt buộc (phá vỡ caller cũ); hoặc default = 2026 (mặc định lỗi thời) |
| **D5** | UI | Bước 1: **1 thẻ / trường**, hiển thị **chip `2027` `2026`** theo năm có dữ liệu. Bước 2: **nút đổi năm** cạnh mã trường, mặc định **2027**, nội dung/TOC tải lại khi đổi năm. | Liệt kê 325 thẻ (18 trường lặp 2 lần) — không khuyến nghị |
| **D6** | Ràng buộc trùng `(ma_truong, nam)` | **Có**: (a) mở rộng `checkUnique` trong `adminData.js` hỗ trợ `uniqueTogether: ['ma_truong','nam']` → 409 khi admin tạo trùng; (b) `CREATE UNIQUE INDEX IF NOT EXISTS idx_de_an_ma_nam ON de_an_tuyen_sinh(ma_truong, nam)` khi migrate | Chỉ (a); hoặc không ràng buộc (phụ thuộc import guard `WHERE NOT EXISTS`) |
| **D7** | Cột `nguon` cho dòng 2027 | **Điền URL nguồn** trích từ dòng `**Nguồn tham khảo:** [url](url)` trong file (dòng 2026 cũ vẫn để `''` — không đụng dữ liệu cũ) | Để `''` cho đồng bộ dòng cũ |
| **D8** | Ghi nhận AIS thiếu dữ liệu | **Ghi vào `.agents/KNOWN_ISSUES.md`** (mục покрытие dữ liệu): AIS chưa có trang nguồn → chưa có đề án 2026/2027 | Bỏ qua |

---

## 3. Thiết kế theo lớp (đúng quy tắc "mọi tầng" của AGENTS.md)

### 3.1 DB / init
- DDL (`init.js`): thêm `nam INTEGER NOT NULL DEFAULT 2026` vào `CREATE TABLE de_an_tuyen_sinh`.
- Import (`importDeAn`): duyệt mảng `[{ dir: 'de_an_tuyen_sinh', nam: 2026 }, { dir: 'de_an_tuyen_sinh_2027', nam: 2027 }]`, `INSERT … (ma_truong, ten_truong, noi_dung, nguon, nam)`, log tách theo năm (`Imported 307 records (2026)`, `Imported 18 records (2027)`). `parseMD` giữ nguyên (regex `[CODE] - [Name].md` khớp cả 2 bộ).
- Live DB: script migration (F2) — `ALTER TABLE … ADD COLUMN nam … DEFAULT 2026` (kiểm tra `PRAGMA table_info` trước), backfill `UPDATE … SET nam=2026 WHERE nam IS NULL`, nạp 18 dòng với guard `WHERE NOT EXISTS (… ma_truong=? AND nam=2027)`, tùy chọn unique index theo D6b.

### 3.2 API — `backend/src/routes/deAn.js`
- List: `SELECT id, ma_truong, ten_truong, nam …`; param `nam` (bắt buộc là integer 2000–2100, sai → `400` theo style `parsePagination`); `countSql` áp cùng filter; `ORDER BY ten_truong, nam DESC`.
- Detail: `?nam=` → `WHERE ma_truong=? AND nam=?`; không có `?nam` → `WHERE ma_truong=? ORDER BY nam DESC, id DESC LIMIT 1` (vẫn 404 khi không có). Response `{ data }` giữ nguyên shape, `nam` có sẵn trong row.

### 3.3 AI agent — `backend/src/agent/tools.js` (`get_de_an_excerpt`)
- Thêm param tùy chọn `year` (2000–2100, sai → `ToolInputError`).
- Query mặc định: `ORDER BY nam DESC LIMIT 1` → trích đoạn **đề án mới nhất**.
- Sửa bug tiềm ẩn: ứng viên theo tên phải `GROUP BY ma_truong` (tránh 2 dòng cùng mã bị báo `canChonTruong`).
- Data trả về thêm `nam`; tiêu đề artifact: `Đề án BKA (2027)`.

### 3.4 Admin — `backend/src/admin/dataSchema.js` (+ `adminData.js` nếu D6)
- Meta `de_an_tuyen_sinh`: thêm `{ name: 'nam', type: 'integer', required: true, nullable: false, min: 2000, max: 2100, sortable: true }`; cân nhắc thêm `'nam'` vào `searchColumns` (gõ "2027" để lọc — kiểm tra smoke vì cột INTEGER dùng `LIKE`).
- Nếu D6a: mở rộng `checkUnique` (`adminData.js:92-109`) đọc `tableMeta.uniqueTogether` → truy vấn 2 cột → `409` thông báo tiếng Việt (`Đề án đã tồn tại cho trường X năm Y`).
- UI admin tự cập nhật theo meta (`DataPanel` cột bảng, `DataFormDialog` ô số + validate); kiểm tra tay ở F6.

### 3.5 UI người dùng
- `frontend/src/lib/api.js:56`: `getDeAnByMaTruong(maTruong, params)` → truyền `{ nam }`.
- Helper thuần mới `frontend/src/lib/deAnHelpers.js` (để test được):
  - `groupSchoolsByCode(rows)` → `[{ ma_truong, ten_truong, years: [2027, 2026] }]`, sắp xếp theo tên;
  - `pickDefaultYear(school)` → năm lớn nhất (mặc định 2027).
- `DeAnTuyenSinh.jsx`:
  - state `selectedYear`; `handleSelectSchool` set mặc định năm mới nhất;
  - Step 1: render từ nhóm đã gộp, `key={ma_truong}` an toàn, chip năm (`2027` nổi bật, `2026` mờ);
  - Step 2: nút `2027 | 2026` đổi năm → gọi API `?nam=` → nạp lại nội dung + TOC (`useMemo` đã key theo `schoolDetail`); badge năm cạnh mã trường;
  - sửa subtitle `:258` → "…các trường đại học, năm 2026–2027" (hoặc bỏ năm cứng);
  - giữ nguyên error/loading/empty state (rule 6).
- `TrangChu.jsx:330` `'Đề án tuyển sinh 2026'` → `'Đề án tuyển sinh 2026–2027'`; `:1302` "năm 2026" → "năm 2026–2027".

---

## 4. Pha triển khai (F1–F9) — làm theo thứ tự

> Mọi pha (trừ F2) phải **không ghi live DB**: chụp `Get-FileHash backend/database/learnpath.db -Algorithm SHA256` trước/sau và đối chiếu.

### F1 — Schema + importer (`init.js`) — isolated
1. `backend/src/database/init.js`: DDL + `importDeAn` như §3.1.
2. Test cách ly (TESTING §5):
   ```powershell
   $tmp = Join-Path $env:TEMP "learnpath-init-test.db"
   Remove-Item $tmp -ErrorAction SilentlyContinue
   $env:LEARNPATH_DB_PATH = $tmp
   node backend/src/database/init.js
   node .agents/scripts/inspect-db.js --db $tmp
   Remove-Item Env:\LEARNPATH_DB_PATH
   ```
3. Kỳ vọng: `Imported 307 records (2026)` + `Imported 18 records (2027)`; temp DB `de_an_tuyen_sinh = 325`; `SELECT nam, COUNT(*) GROUP BY nam` → 2026:307, 2027:18; distinct `ma_truong` = 307. (inspect-db sẽ báo DIFFERS với baseline 307 — đúng dự kiến, sửa ở F9 sau khi live migrate.)

### F2 — Migration live DB (**cần bạn duyệt + backup**) — `backend/scripts/import-de-an-2027.js` (mẫu `import-program-stats.js`)
1. Dry-run mặc định (chỉ đọc): đếm dòng, kiểm tra cột `nam` đã có chưa, liệt kê 18 file, in ra số dòng sẽ thêm.
2. `--apply` (chỉ khi backend đã **dừng**, hoặc chạy xong restart):
   - Chụp backup ra ngoài repo trước (PLAYBOOKS §6):
     ```powershell
     Copy-Item backend\database\learnpath.db "$env:TEMP\learnpath-backup-$(Get-Date -Format yyyyMMdd-HHmmss).db"
     ```
   - Ghi qua `admissionWrite.writeAdmission(mutator, { backup: true, reason: 'import-de-an-2027' })` → tự `BEGIN/COMMIT`, `PRAGMA quick_check`, ghi atomic; **lưu ý**: thư mục `backups/` giữ tối đa 5 file (file cũ nhất bị xóa) nên backup ra `$env:TEMP` ở trên là bắt buộc.
   - Trong mutator: kiểm tra `PRAGMA table_info(de_an_tuyen_sinh)` → `ALTER TABLE de_an_tuyen_sinh ADD COLUMN nam INTEGER NOT NULL DEFAULT 2026` → backfill `UPDATE de_an_tuyen_sinh SET nam = 2026 WHERE nam IS NULL` → insert 18 dòng (`WHERE NOT EXISTS (ma_truong = ? AND nam = 2027)`, `nguon` theo D7) → (D6b) `CREATE UNIQUE INDEX IF NOT EXISTS idx_de_an_ma_nam ON de_an_tuyen_sinh(ma_truong, nam)`.
   - In bảng kiểm tra cuối: tổng 325, 2026:307, 2027:18, `integrity_check = ok`.
3. Restart backend → `node .agents/scripts/inspect-db.js` → `de_an_tuyen_sinh 325 (matches live baseline)` (sau F9 cập nhật expected).
4. **Rollback**: dừng backend → copy file backup ở `$env:TEMP` đè lại `learnpath.db` → chạy lại → về 307 dòng, không cột `nam`.

### F3 — API route — `backend/src/routes/deAn.js`
Như §3.2. Thêm test mới `backend/test/integration/deAnApi.test.js` (dùng pattern đăng ký/cookie session như `snapshots.test.js`, DB fixture tạm): list mặc định `total=325`(fixture: 2 dòng BKA 2026/2027 + 1 dòng trường chỉ có 2026), `?nam=2027`, `?nam=abc` → 400, detail mặc định trả `nam=2027`, `?nam=2026` trả nội dung cũ, mã lạ → 404, không session → 401.

### F4 — Agent tool — `backend/src/agent/tools.js`
Như §3.3. Bổ sung `agentTools.test.js`: fixture thêm cột `nam`; seed BKA 2026 + BKA 2027; assert mặc định lấy 2027, `year: 2026` lấy 2026, `year: 'abc'` → `ToolInputError`, tìm theo tên không còn báo `canChonTruong` sai. Cập nhật fixture `agentApi.test.js:100` (thêm cột `nam`).

### F5 — Admin — `dataSchema.js` (+ `adminData.js` nếu D6a)
Như §3.4. Bổ sung `adminData.test.js`: fixture `CREATE TABLE de_an_tuyen_sinh` thêm `nam INTEGER NOT NULL DEFAULT 2026` (dòng 146) và INSERT (dòng 169); test tạo mới có `nam`; (D6a) tạo trùng `(ma_truong, nam)` → 409; sửa `nam` thành công; list/chi tiết có trường `nam`.

### F6 — API client + UI
Như §3.5. Test mới `frontend/test/deAnHelpers.test.js` (node:test, kiểu `snapshotHelpers.test.js`): gộp nhóm, năm mặc định, sắp xếp. `cd frontend && npm test` + `npm run build`.

### F7 — Smoke tích hợp (backend chạy thật, temp auth DB)
```powershell
# như TESTING §2.4–2.5: đăng ký, giữ session
Invoke-RestMethod "$base/api/de-an?limit=1" -WebSession $session        # total=325
Invoke-RestMethod "$base/api/de-an?nam=2027" -WebSession $session       # total=18
Invoke-RestMethod "$base/api/de-an?nam=2026" -WebSession $session       # total=307
Invoke-RestMethod "$base/api/de-an?nam=abc" -WebSession $session        # 400
Invoke-RestMethod "$base/api/de-an/BKA" -WebSession $session            # data.nam=2027
Invoke-RestMethod "$base/api/de-an/BKA?nam=2026" -WebSession $session   # nội dung 2026
```
Admin smoke trên DB tạm (TESTING §2.7): tab Dữ liệu → bảng Đề án → thấy cột/năm, form có ô năm, thêm/sửa/lưu có backup + audit; UI admin không lỗi console.

### F8 — Test toàn phần
```bash
cd backend && npm test        # tất cả pass (315 + test mới)
cd frontend && npm test && npm run build
```

### F9 — Tài liệu (rule 4: docs là tầng bắt buộc)
| File | Sửa gì |
|---|---|
| `.agents/ARCHITECTURE.md` | Schema `de_an_tuyen_sinh` (+ `nam`); mục API `/api/de-an` (param `nam`, default mới nhất); dòng ~814 "Import proposals from…" → cả 2 thư mục |
| `.agents/README.md` | File map thêm `data/de_an_tuyen_sinh_2027/`; dòng dữ liệu "307 proposals" → "325 đề án / 307 trường (18 trường có cả 2026 lẫn 2027, 289 trường chỉ có 2026)"; thêm 1 dòng "Verified facts" mới có ngày (không sửa dòng lịch sử) |
| `.agents/PROJECT_CONTEXT.md` | Bảng dữ liệu (307 file → 307 + 18) |
| `.agents/PROJECT_STATUS.md` | Bảng dữ liệu + 1 mục lịch sử phiên bản |
| `README.md` (gốc) | `:152` cấu trúc thư mục, `:241` bảng file→bảng |
| `AGENTS.md` | Quick facts "…307 proposals…" → "325 đề án (307 trường; 18 đề án 2027 có tag năm)" |
| `.agents/TESTING.md` | §4 headline `de_an_tuyen_sinh: 307 → 325`; §5 kỳ vọng import (dòng "Imported 307 records" → + dòng 18 records 2027; "307 proposals" → 325); thêm smoke `?nam` vào ma trận |
| `.agents/PLAYBOOKS.md` | §4 (import 2 thư mục, năm do folder quyết định); §11 (form đề án có trường **Năm**) |
| `.agents/scripts/inspect-db.js` | `expectedCounts.de_an_tuyen_sinh: 307 → 325` — sửa **sau** khi live migrate (F2) thành công |
| `.agents/KNOWN_ISSUES.md` | (D8) AIS chưa có nguồn → thiếu đề án 2026/2027 |
| `plans/admin-panel.md` | **Không sửa** (tài liệu lịch sử) |

---

## 5. Rủi ro & giảm thiểu

| Rủi ro | Ảnh hưởng | Giảm thiểu |
|---|---|---|
| Chạy code mới khi DB chưa có cột `nam` | `no such column: nam` → 500 toàn site đề án | **Thứ tự bắt buộc**: F2 (migration) hoàn tất rồi mới chạy backend code F3–F6; ghi rõ trong plan |
| `queryOne` trả dòng ngẫu nhiên khi 2 dòng/c trường | Người dùng xem nhầm năm | Đã rà toàn bộ query (bảng §1); mọi chỗ có `ORDER BY nam DESC` hoặc `?nam` |
| Admin tạo trùng `(trường, năm)` | Dữ liệu trùng lặp | D6: 409 ở admin + unique index ở DB + `WHERE NOT EXISTS` ở import |
| React `key` trùng ở Step 1 | Cảnh báo + render sai | Gộp nhóm theo mã trường (D5) |
| Backup bị thư mục `backups/` tự xóa (giữ 5) | Mất bản rollback | Bắt buộc copy ra `$env:TEMP` trước khi `--apply` |
| Số liệu tài liệu lệch (307 vs 325) | Tài liệu sai | Checklist F9; `inspect-db` expected update **sau** khi live migrate |
| `searchColumns` với cột INTEGER (`nam LIKE ?`) | Admin search lỗi/lạ | Smoke ở F7; nếu lỗi thì bỏ `nam` khỏi `searchColumns` (vẫn giữ cột + sort) |
| AIS không có dữ liệu | 1 trường không có chip 2027 | D8 — ghi KNOWN_ISSUES, chờ nguồn |
| List `limit: 500` của UI | 325 < 500 → ổn; sau này >500 sẽ thiếu | Không cần sửa ngay; ghi chú |

---

## 6. Rollback

1. **Code**: mọi pha đều là thay đổi chưa commit → `git status` xem file, hoàn bằng cách sửa lại/git checkout từng file khi cần (không commit trừ khi bạn yêu cầu).
2. **DB (F2)**: dừng backend → `Copy-Item "$env:TEMP\learnpath-backup-*.db" backend\database\learnpath.db` → start → `inspect-db` phải về `307`, schema không còn `nam`.
3. **Docs**: revert cùng commit với code.

---

## 7. Checklist theo dõi tiến độ

- [x] **D1–D8**: bạn duyệt qua "Tiến hành triển khai plan sau" (khuyến nghị giữ nguyên)
- [x] F1 — `init.js` + test cách ly: 307 (2026) + 18 (2027) = 325 trong DB tạm (đồng thời sửa crash có sẵn `module.exports = { main, initDatabase }`)
- [x] F2 — script migration: dry-run OK → backup `$env:TEMP\learnpath-backup-20261203-030612.db` → `--apply` (18 dòng, quick_check ok) → inspect-db 325 (backend chưa chạy nên không cần restart)
- [x] F3 — `deAn.js` (`?nam` list/detail, `parseYear`) + `deAnApi.test.js` 7/7
- [x] F4 — `tools.js get_de_an_excerpt` (`year`, `GROUP BY ma_truong`, trả `nam`) + fixture/tests agent (agentTools + agentApi)
- [x] F5 — `dataSchema.js` (`nam` required + `searchColumns` + `uniqueTogether`) + `adminData.js` `checkUnique` 409 + fixture/admin tests 15/15
- [x] F6 — `api.js`, `DeAnTuyenSinh.jsx` (chip năm, đổi năm), `TrangChu.jsx`, `deAnHelpers.js` + `deAnHelpers.test.js` 4/4 + build
- [x] F7 — smoke API 10/10 (live DB, temp auth) + admin smoke temp DB 14/14 (409 tiếng Việt, audit, backup) — **UI checklist tay (chip, đổi năm, TOC, console) còn lại cho bạn**
- [x] F8 — `backend npm test` **328/328** / `frontend npm test` **44/44** / `npm run build` toàn bộ pass
- [x] F9 — 10 file tài liệu ở bảng trên (thêm KI-32 AIS + ghi nhận drift `khoi_thi` 245→281 có trước)
- [x] Chụp `Get-FileHash` trước/sau các pha code: hash không đổi ở F1/F3–F9; chỉ F2 ghi DB (đúng dự kiến)
- [x] Báo cáo nghiệm thu: file đã sửa, lệnh đã chạy, kết quả thật, rủi ro còn lại — **không commit/push**

---

## 8. Ghi chú

- 18 file 2027 đã thu thập xong và đếm đúng (18/18 H1 "2027", không HTML/entity sót) — thuộc F0 (hoàn thành trước plan này).
- Script thu thập nằm ngoài repo (`C:\Users\Admin\AppData\Local\Temp\opencode\dean2027\collect.mjs`); **script migration là deliverable của dự án** nên nằm trong `backend/scripts/` (có tiền lệ `import-program-stats.js`).
- Thay đổi này là **L3** (schema + API contract): theo AGENTS.md cần bạn đồng ý ở D1/D3/D4 trước khi thực hiện.
