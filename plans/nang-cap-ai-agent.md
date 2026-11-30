# Kế hoạch nâng cấp AI Agent — Tự học cá nhân hóa + Chạy nền/đón tiếp câu trả lời

> **Ngày lập:** 2026-12-01 · **Phân loại:** L2 → **L3** (nâng auth DB schema v10 → v11, thêm endpoint, đổi hành vi luồng chat).
> **Trạng thái:** ĐÃ DUYỆT (người dùng chọn: bộ nhớ sự kiện có cấu trúc · chạy nền + nối lại được · triển khai trọn cả 2 tính năng).
> **Mục tiêu:** (A) AI Agent tự học thông tin người dùng từ chat và cá nhân hóa câu trả lời; (B) sửa lỗi "chạy ngầm/mất câu trả lời": hỏi dở thoát ra thì câu vẫn chạy nền và lưu, quay lại thấy nội dung tới đâu hiện tới đó.

---

## 0. Tóm tắt một phút

**Hi trạng đã xác minh trong code:**

- `backend/src/routes/agent.js` (dòng 156–161): `res.on('close')` → `controller.abort('client_closed')`. **Client đóng kết nối là hủy cả lượt hỏi → mất câu trả lời.** Câu hỏi của người dùng cũng chưa được lưu lúc này (chỉ lưu ở cuối qua `saveExchange`) nên thoát giữa chừng là **mất cả câu hỏi**.
- `backend/src/agent/ollama.js` (dòng 62): `stream: false` — server chỉ nhận được **toàn bộ** câu trả lời sau cùng, nên không thể hiện dần "tới đâu hiện tới đó".
- `frontend/src/pages/TroLyAI.jsx`: đổi route (bấm sang trang khác) làm component unmount nhưng `fetch` **không bị hủy** → SSE vẫn chạy trong nền, câu trả lời lưu xuống DB trong khi UI không còn hiển thị; quay lại trang không có cơ chế "nối lại" → người dùng thấy lỗi "trợ lý đang trả lời câu hỏi trước" (409 `AGENT_BUSY`) hoặc mất dấu câu trả lời.
- `backend/src/agent/prompt.js`: system prompt **không có bất kỳ thông tin cá nhân nào** đã học từ các lần chat trước (chỉ có dữ liệu lấy realtime qua tool).

**Thay đổi đề xuất:**

1. **A — Bộ nhớ cá nhân có cấu trúc:** bảng `agent_user_facts` (auth DB v11) + module trích xuất sự kiện bằng LLM sau mỗi lượt trả lời xong (`memory.js`), bơm vào system prompt, UI "Bộ nhớ" cho người dùng xem/xoá.
2. **B — Chạy nền + nối lại:** tách "lượt chạy (run)" khỏi kết nối HTTP. Câu hỏi và câu trả lời (kèm `status = running|done|error`) được ghi vào DB **ngay từ đầu**, lượt chạy tự chạy nền với timeout riêng, SSE của client chỉ là một "khán giả" — đóng trang không hủy chạy. Thêm `GET /api/agent/chat/active` + `GET /api/agent/chat/:runId/events` để UI nối lại và hiển thị dần nội dung (upstream chuyển sang `stream: true` khi có `onDelta`).

---

## 1. Mục tiêu và phạm vi

### 1.1. Mục tiêu

| # | Mục tiêu | Thước đo |
|---|---|---|
| G1 | Hỏi dở mà thoát trang/không mất câu hỏi lẫn câu trả lời | Test integration: client hủy fetch giữa chừng → thấy message user + assistant đầy đủ, `status=done` |
| G2 | Quay lại trang thấy câu trả lời đang chạy tiếp từ chỗ cũ | `GET /chat/active` trả run đang chạy; UI nối SSE và hiển thị dần `delta` |
| G3 | Câu trả lời hiện dần từng phần (không phải chờ xong mới thấy) | Upstream `stream: true` khi có `onDelta`; UI nhận `event: delta` |
| G4 | Agent học được sự kiện cá nhân từ chat và dùng để cá nhân hóa | `agent_user_facts` có dữ liệu sau lượt chat; system prompt có khối "THÔNG TIN ĐÃ HỌC" |
| G5 | Người dùng kiểm soát được bộ nhớ (xem + xoá) | UI "Bộ nhớ" + `GET/DELETE /api/agent/memory` |
| G6 | Không phá gì đang chạy | `cd backend && npm test` xanh; `cd frontend && npm run build` xanh; auth DB tự migration có backup; `learnpath.db` không đổi |

### 1.2. Trong phạm vi

- Auth DB **v11** (additive): bảng `agent_user_facts`, cột `chat_messages.status`.
- Backend: `agent/runs.js` (mới), `agent/memory.js` (mới), sửa `ollama.js`, `loop.js`, `prompt.js`, `store.js`, `routes/agent.js`.
- Frontend: `lib/api.js`, `pages/TroLyAI.jsx`, `components/agent/MemoryPanel.jsx` (mới), `MessageBubble.jsx` (render trạng thái).
- Tests: unit (`ollama` streaming, `memory`, `prompt`) + integration (chạy nền, nối lại, memory CRUD).
- Docs: `.agents/ARCHITECTURE.md`, `.agents/README.md`, `AGENTS.md`, `.agents/PROJECT_STATUS.md`.

### 1.3. Ngoài phạm vi

- **Không** RAG/vector/hybrid search, ** không** fine-tune, **không** thêm dependency mới.
- **Không** đổi hợp đồng các endpoint hiện có (`status`, `consent`, `conversations*` — chỉ *thêm* field `status` vào message, thêm endpoint mới).
- **Không** cho phép đổi cuộc trò chuyện đang streaming (giữ guard `if (isStreaming) return` như hiện tại) — chỉ xử lý thoát trang/quay lại.
- **Không** đụng `learnpath.db`, không rebuild, không commit/push.
- **Không** lưu thông tin nhạy cảm (mật khẩu, token) vào `agent_user_facts`; chỉ trích từ nội dung người dùng tự nói trong chat.

---

## 2. Thiết kế A — Tự học cá nhân hóa (bộ nhớ sự kiện)

### 2.1. Schema (auth DB v11, additive)

```sql
CREATE TABLE IF NOT EXISTS agent_user_facts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  category   TEXT NOT NULL,          -- mã enum, xem 2.3
  fact       TEXT NOT NULL,          -- một sự kiện ngắn (≤160 ký tự), tiếng Việt
  source     TEXT NOT NULL DEFAULT 'chat',  -- 'chat' | 'manual'
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, category, fact),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_agent_user_facts_user ON agent_user_facts(user_id, updated_at);
```

- `SCHEMA_VERSION` 10 → **11**; `migrateSchema` nhận thêm nhánh `version <= 10` → `createAgentMemorySchema()` (bao gồm `ensureColumn(chat_messages, 'status', "TEXT NOT NULL DEFAULT 'done'")`). Migration vẫn đi qua `backupBeforeMigration` + `BEGIN/COMMIT` như hiện trạng.
- `verifySchema` thêm `agent_user_facts` vào danh sách bảng bắt buộc.
- Cột `chat_messages.status`: `'running' | 'done' | 'error'` (mặc định `'done'`, enforce ở code — tránh CHECK phức tạp trong `ALTER TABLE`).

### 2.2. Vòng đời trích xuất

```
lượt chat xong (status=done)
   → runs.js gọi memory.learnFromTurn({userMessage, assistantMessage}) (fire-and-forget, .catch(log))
   → memory.js gọi LLM với prompt JSON nghiêm ngặt → [{category, fact}]
   → validate: enum category, ≤160 ký tự, tối đa 6 sự kiện/lượt, bỏ trùng (so khớp đã normalize)
   → store.upsertFacts() (INSERT … ON CONFLICT DO UPDATE updated_at), giữ tối đa 60 sự kiện/người (cũ nhất bị xóa)
```

- **Không bao giờ** làm hỏng lượt chat: mọi lỗi trích xuất chỉ `console.error`, không gửi về client.
- Bật/tắt bằng `AGENT_MEMORY_ENABLED` (mặc định bật; `'0'` để tắt).
- Ngược dòng: `buildSystemPrompt({ facts })` chèn khối:

```
THÔNG TIN ĐÃ HỌC VỀ NGƯỜI DÙNG (từ các lần trò chuyện trước, có thể đã cũ — hãy xác nhận lại nếu người dùng nói khác):
- [Ngành quan tâm] Muốn học Công nghệ thông tin
- [Khu vực] Ưu tiên trường ở Hà Nội
```

### 2.3. Enum category (một nguồn duy nhất ở `memory.js`, UI lấy label từ API)

`muc_tieu` (mục tiêu nghề nghiệp) · `nganh_quan_tam` (ngành quan tâm) · `khu_vuc` (khu vực/trường quan tâm) · `hoc_luc` (học lực/tổ hợp) · `so_thich` (sở thích) · `nguyen_vong` (nguyện vọng/pinned) · `lo_ngai` (nỗi lo/cần hỗ trợ) · `thong_tin_ca_nhan` (lớp/trường/quê…) · `khác`.

### 2.4. API mới

| Method | Path | Hành vi |
|---|---|---|
| GET | `/api/agent/memory` | `{ data: { facts: [{id, category, label, fact, source, updatedAt}] } }` — yêu cầu consent |
| DELETE | `/api/agent/memory/:id` | Xoá 1 sự kiện (chỉ của chính mình) → 204 |
| DELETE | `/api/agent/memory` | Xoá toàn bộ → 204 |

---

## 3. Thiết kế B — Chạy nền + nối lại câu trả lời

### 3.1. Nguyên tắc

> **Kết nối HTTP chỉ là khán giả.** Lượt chạy (run) sống độc lập trong `runs.js`, tự quản timeout, tự ghi DB. Client đóng → chỉ hủy đăng ký nghe; client mở lại → đăng ký nghe tiếp từ seq/event đã có.

### 3.2. Lifecycle (run)

```
POST /chat (validate như cũ: consent, daily limit, burst, 1-run-per-user)
  → store.startExchange(): INSERT conversation (nếu mới) + message user + message assistant(status='running', content='')
  → runs.startRun() trả về { runId (=assistantMessageId), conversationId }
  → response SSE: event: run {runId, conversationId} rồi attach(runId) → nhận event đến done/error thì đóng response
  → res.on('close') CHỈ detach (không abort) — khác hẳn hiện trạng

execute() (tự chạy nền, không gắn với res):
  → timer timeout cfg.timeoutMs riêng (AbortController của run)
  → runAgentTurn(history, message, facts) với onEvent/onDelta
  → flush DB có tiết lưu: content mỗi ~400ms/600 ký tự, artifacts/trace mỗi 500ms
  → xong: status='done', ghi usage (+1 request, +tokens) → emit 'done' → memory.learnFromTurn()
  → lỗi: status='error', content='⚠️ **Lỗi:** …' → ghi usage (+1 request) → emit 'error'
  → ghi lịch sử model chỉ lấy status='done' (lỗi/dở dang không vào history)
```

### 3.3. Endpoint mới

| Method | Path | Hành vi |
|---|---|---|
| GET | `/api/agent/chat/active` | Run đang chạy của user (in-memory) → `{ data: { run: {runId, conversationId, statusText, content, artifacts, trace} \| null } }`. Nếu DB còn row `status='running'` mà **không** có run sống (server restart) → đánh dấu `error` ("Máy chủ gặp sự cố giữa chừng…") rồi trả `null` |
| GET | `/api/agent/chat/:runId/events` | SSE nối lại: replay event đã có (mảng `run.events`, seq tăng dần) rồi nhận event trực tiếp đến terminal. Run đã xong → phát snapshot cuối từ memory/DB rồi đóng. Chỉ được attach run của chính mình, khác user → 404 |
| POST | `/api/agent/chat/:runId/cancel` | Nút "Dừng": hủy run (abort upstream), ghi `status='error'`, content "Bạn đã dừng trả lời." → 204/404 |

SSE event: `run` · `status` · `artifact` · `delta` (nội dung tích lũy hiện tại) · `message` (nội dung cuối, giữ tương thích) · `done` · `error`. Giữ nguyên `event: status/message/done` để test hiện hữu không vỡ.

### 3.4. Upstream streaming (`ollama.js`)

- Chỉ bật `stream: true` khi caller truyền `onDelta` **và** `AGENT_UPSTREAM_STREAM !== '0'` (cờ dự phòng tắt nóng).
- Parser: đọc `response.body` theo SSE (`data:` / `[DONE]`), tích lũy `delta.content` và `delta.tool_calls` theo `index` (ghép mảnh `function.arguments`), `usage` lấy từ chunk có `usage`.
- **Fallback an toàn:** response là `application/json` (provider/mocks không stream) → xử lý như cũ. Streaming request mà trả lỗi 4xx → retry **một lần** không stream.
- `AI C1` hiện tại vẫn assert `body.stream === false` khi **không** có `onDelta` → không đổi hành vi mặc định.

### 3.5. Frontend (`TroLyAI.jsx`)

- **Mount:** sau khi tải status + danh sách chat → `GET /chat/active`. Nếu có run: mở conversation tương ứng (tin nhắn đã có `content` + `status` từ DB) → `streamAgentRun(runId)` tiếp nhận `delta/status/artifact/done/error`.
- **Gửi tin:** giữ nguyên SSE POST; thêm handler `run` → set `conversationId` sớm (thoát trang thì tin nhắn đã nằm trong DB từ đầu).
- **Unmount:** hủy kết nối SSE của client (`AbortController`) — server vẫn chạy; không còn "chạy ngầm vô hình" trên UI.
- **Quay lại:** mount mới → resume như trên → "tới đâu hiện tới đó".
- **Nút Dừng:** gọi `POST /chat/:runId/cancel` thay vì chỉ abort client.
- Guard cũ `if (isStreaming) return` khi đổi cuộc trò chuyện **giữ nguyên** (ngoài phạm vi).

### 3.6. Sửa lỗi phụ带 theo (ghi nhận, không sửa ngoài phạm vi)

- Ghi vào `.agents/KNOWN_ISSUES.md` nếu phát hiện thêm trong lúc thi công.

---

## 4. File thay đổi

| Layer | File | Thay đổi |
|---|---|---|
| DB | `backend/src/auth/authDb.js` | `SCHEMA_VERSION=11`, `createAgentMemorySchema`, migration v10→v11, `verifySchema` |
| DB/API | `backend/src/agent/store.js` | `startExchange`, `updateAssistantMessage`, `finishExchange`, `failExchange`, `getActiveRunRow`, `clearStaleRunning`, `listFacts/upsertFacts/deleteFact/clearFacts`, `getHistoryForModel` chỉ lấy `status='done'` |
| API | `backend/src/agent/runs.js` *(mới)* | Quản lý run nền: start/attach/detach/cancel, event log + seq, flush DB tiết lưu, timeout |
| API | `backend/src/agent/memory.js` *(mới)* | Trích xuất/validate/upsert sự kiện, label category |
| API | `backend/src/agent/ollama.js` | `onDelta` + parse SSE + fallback JSON + retry |
| API | `backend/src/agent/loop.js` | Truyền `onDelta` → event `delta`; nhận `facts` |
| API | `backend/src/agent/prompt.js` | `buildSystemPrompt({ facts })` |
| API | `backend/src/routes/agent.js` | `/chat` chạy nền; endpoint `chat/active`, `chat/:runId/events`, `chat/:runId/cancel`, `memory*` |
| Client | `frontend/src/lib/api.js` | `readSse` dùng chung; `streamAgentChat` (thêm `run`/`delta`), `streamAgentRun`, `getAgentActiveRun`, `*AgentMemory`, `cancelAgentRun` |
| UI | `frontend/src/pages/TroLyAI.jsx` | Resume khi mount, hủy kết nối khi unmount, nút Dừng → cancel, panel Bộ nhớ |
| UI | `frontend/src/components/agent/MemoryPanel.jsx` *(mới)* | Danh sách sự kiện + xoá + giải thích "Trợ lý học từ trò chuyện" |
| UI | `frontend/src/components/agent/MessageBubble.jsx` | Render `status: running/error` (nếu chưa có nội dung) |
| Test | `backend/test/unit/agentChatClient.test.js`, `agentMemory.test.js` *(mới)*, `agentPrompt*` | Streaming parser, trích xuất, prompt facts |
| Test | `backend/test/integration/agentApi.test.js` | Chạy nền khi client hủy, resume, active, cancel, memory CRUD |
| Docs | `.agents/ARCHITECTURE.md`, `.agents/README.md`, `AGENTS.md`, `.agents/PROJECT_STATUS.md` | Endpoint mới, schema v11, test mới |

---

## 5. Pha triển khai

1. **P1 — Schema v11 + store** (auth DB, additive, migration có backup).
2. **P2 — Runs nền + route**: `runs.js`, tái lập `/chat`, endpoint active/events/cancel.
3. **P3 — Streaming upstream**: `ollama.js` + `loop.js` + `prompt.js` (facts).
4. **P4 — Memory**: `memory.js` + endpoint + bơm prompt.
5. **P5 — Frontend**: api.js → TroLyAI resume/unmount/cancel → MemoryPanel → MessageBubble.
6. **P6 — Test + docs**: unit/integration, `npm test`, `npm run build`, cập nhật `.agents/*`.

Mỗi phase phải xanh test trước khi sang phase kế.

---

## 6. Kiểm thử & nghiệm thu

```powershell
cd backend
npm test                       # toàn bộ (hiện 252) + test mới phải xanh
cd frontend
npm run build                  # phải pass
```

Test mới tối thiểu:

| ID | Ca | Bằng chứng |
|---|---|---|
| B-A1 | Client hủy fetch giữa chừng → run vẫn xong, DB có user+assistant `done` | integration |
| B-A2 | `GET /chat/active` = run đang chạy, sau xong = `null`; server restart giả lập (row `running` mồ côi) → chuyển `error` | integration |
| B-A3 | `GET /chat/:runId/events` sau khi run xong vẫn nhận `message`+`done` | integration |
| B-A4 | `POST /chat/:runId/cancel` → run kết thúc `error`, usage +1 | integration |
| B-A5 | User khác attach run/đọc conversation → 404 (giữ nguyên cách ly) | integration |
| B-S1 | Parse SSE có mảnh `tool_calls` ghép đúng; response JSON fallback; retry khi 4xx | unit |
| A-1 | Trích xuất: JSON hỏng → `[]` không ném; category lạ → `khác`; quá 6 → cắt; trùng → bỏ | unit |
| A-2 | Prompt có khối "THÔNG TIN ĐÃ HỌC" khi có facts, không có khi `facts=[]` | unit |
| A-3 | `GET/DELETE /api/agent/memory` (consent + cách ly user) | integration |
| G6 | `learnpath.db` hash không đổi; auth DB migration v10→v11 có backup | manual/inspect |

Smoke thủ công: gửi câu hỏi → đóng tab giữa chừng → mở lại → thấy câu trả lời chạy tiếp; mở "Bộ nhớ" thấy sự kiện mới sau vài câu chat.

---

## 7. Rủi ro & rollback

| # | Rủi ro | Giảm thiểu |
|---|---|---|
| R1 | Provider không hỗ trợ `stream:true` khi có `tools` | Cờ `AGENT_UPSTREAM_STREAM=0`; retry không stream khi 4xx; fallback `application/json` |
| R2 | Migration v11 hỏng auth DB thật | `backupBeforeMigration` + transaction; test migration trên temp DB; không đụng `learnpath.db` |
| R3 | Trích xuất bịa sự kiện | Chỉ giữ ≤6/lượt, ≤160 ký tự, enum category; user xem/xoá được; prompt nói "có thể đã cũ" |
| R4 | Run nền "ma" sau restart chiếm `AGENT_BUSY` | `getActiveRunRow` phát hiện row `running` mồ côi → chuyển `error` khi đọc |
| R5 | Ghi DB liên tục làm chậm | Flush tiết lưu (400–500ms), thao tác trong 1 mutation |
| R6 | Tốn token cho lượt trích xuất | Tắt bằng `AGENT_MEMORY_ENABLED=0`; bỏ qua câu quá ngắn |

**Rollback:** code revert về commit trước; schema v11 là additive — có thể hạ `SCHEMA_VERSION` về 10 và bỏ bảng (auth DB backup `auth.db.v10-backup-*` do migration tự tạo). Không có thay đổi dữ liệu admissions.

---

## 8. Quyết định đã duyệt

| ID | Quyết định | Lựa chọn |
|---|---|---|
| D1 | Mức "tự học" | Bộ nhớ sự kiện có cấu trúc (`agent_user_facts`), không RAG |
| D2 | Hành vi khi thoát trang | Chạy nền + nối lại, hiển thị dần tới đó hiện tới đó |
| D3 | Phạm vi | Plan + triển khai trọn cả 2 tính năng (kèm migration auth DB v11) |
