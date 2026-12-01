# Changelog — ResiPro v2 Audit Remediation

**Branch:** `fix/resipro-v2-audit` (pushed to `origin/fix/resipro-v2-audit`; `main` remains untouched at `1338486`)

---

## Step 0 — Audit Plan (`3ee3f40`)
**Commit:** `3ee3f40` — `docs: add comprehensive audit remediation plan`

- Added [plan.md](file:///workspaces/resipro/plan.md) documenting prioritized findings and remediation steps across Phases 1 through 4.

---

## Step 1 — Phase 1: Critical Security, Auth, DB, AI Quota & Guest Merge (`1d91c10`)
**Commit:** `1d91c10` — `fix(phase1): harden payments, admin auth, db fallback, ai quota, and guest merge`

- **Payment verification, concurrency & replay protection (`server.js`, `db/schema.js`):**
  - Added conditional partial unique indexes `idx_payments_track_id_unique` and `idx_payments_authority_unique` on `payments` in [db/schema.js](file:///workspaces/resipro/db/schema.js).
  - Enforced non-empty `track_id` / `authority` match before verifying Zibal/Zarinpal callbacks, marked failed initiation/verification attempts as `failed`, locked payment rows with `FOR UPDATE` inside transactions, and removed silent exception swallowing on payment callbacks in [server.js](file:///workspaces/resipro/server.js).
- **Admin auth & default credentials hardening (`db/schema.js`, `server.js`):**
  - Removed hardcoded admin code fallbacks (`RESIPRO54-ADMIN`) and stopped seeding default `'09120000000'`/`'admin1234'` admin accounts in `NODE_ENV=production` unless `ADMIN_PHONES` + `ADMIN_DEFAULT_PASSWORD` are configured.
  - Replaced non-atomic `admin_codes` check+increment with atomic conditional `UPDATE admin_codes SET used_count = used_count + 1 WHERE code = $1 AND active = TRUE AND used_count < max_uses RETURNING code` inside transactions in `POST /api/auth/register` and `POST /api/auth/unlock-admin`.
- **Production DB connection resilience (`db/pool.js`):**
  - Added 3-attempt exponential retry (`1s`, `2s`) in `ensureBackend()` when `DATABASE_URL` is configured, and disabled silent fallback to in-memory embedded PGlite in `NODE_ENV=production`.
- **Unified AI quota reservation & 5xx rollback (`server.js`):**
  - Extracted `checkAiAccess`, `reserveAiQuota`, and `releaseAiQuotaReservation` and wired them consistently across `/api/ai/tutor`, `/api/ai/status`, `/api/ai/generate-questions`, and `/api/ai/generate-capsule`, rolling back reserved quota on upstream/server `5xx` errors while charging non-admins consistently.
- **Guest notes & explanation highlights merge (`server.js`, `public/app.js`):**
  - Extended `POST /api/progress/merge` to persist `notes` (`personal_note`) and multi-color `expHighlights` (`explanation_highlights`) only when non-empty and for valid published questions.
  - Updated `syncGuestProgressIfAny()` in [public/app.js](file:///workspaces/resipro/public/app.js) to trigger merge when `notes` or `expHighlights` are present in local guest state.

---

## Step 2 — Phase 2a: Backend Logic, FSRS, 7d Analytics & SQL Batching (`2745179`)
**Commit:** `2745179` — `perf(phase2a): fix backend logic, fsrs, 7d analytics, and sql batching`

- **Capsule seed ID fix (`data/features-seed.js`):**
  - Fixed invalid `embeddedQuestionId` on pre-eclampsia capsule from `'q-ob-1'` to `'q-obgyn-1'`.
- **Strict Study Capsule ID filtering (`lib/ai-question-engine.js`):**
  - Updated `normalizeStudyCapsulePayload` to check `candidateMap.has(key)` unconditionally so hallucinated/fabricated `matched_question_ids` are rejected even when `candidateQuestions` is empty.
- **Linked question cleanup on delete (`server.js`):**
  - Cleaned deleted question IDs from `study_capsules.linked_question_ids` (in addition to `lessons.linked_question_ids`) in both `DELETE /api/admin/questions` and `DELETE /api/admin/questions/:id`.
- **`submit-exam` & FSRS fixes (`server.js`):**
  - Deduplicated incoming `questionIds` in `POST /api/quiz/submit-exam`.
  - Separated answered items (`is_blank = FALSE`) from blank items (`is_blank = TRUE`, preserving `answered_at` via `COALESCE` without counting blanks as `totalAnswered`), and preserved `is_blank` accurately on re-answer and `POST /api/quiz/rate`.
  - Protected `POST /api/quiz/rate` against rapid repeat calls artificially inflating `fsrs_box`.
- **Tehran 7-day calendar analytics window (`lib/analytics-engine.js`, `server.js`):**
  - Added `getTehranDateStrNow()` and `getWindowStartDateStr()` and updated `summarizeDailyReport()` and `buildStudyAssistantReport()` to filter `summary7d` and `consistencyScore` (`uniqueStudyDays`) strictly to the 7-day Tehran calendar window `[anchor - 6d, anchor]`.
- **SQL batching & scale optimizations (`server.js`, `db/schema.js`):**
  - Replaced `ORDER BY RANDOM()` and `OFFSET FLOOR(RANDOM())` patterns with ID-first selection (`pickRandomItems`), SQL window ranking (`ROW_NUMBER() OVER (... ORDER BY md5(...))`) for national weighted generation (`computeWeightedNationalQuotas`), ordered batch fetching (`fetchQuestionsByIdsOrdered`), batched multi-row `INSERT ... ON CONFLICT` upserts in `submit-exam`, batched `SAVEPOINT`-guarded bulk imports in `POST /api/admin/questions/bulk`, combined analytics/review-box queries, and optional `pg_trgm` GIN indexes on real PostgreSQL (skipped safely on PGlite).

---

## Step 3 — Phase 2b: Frontend UI, State Cleanup, Filters, Timer & Modals (`451fdac`)
**Commit:** `451fdac` — `fix(phase2b): resolve ui bugs, state cleanup, filters, timer, and modals`

- **2.7.1 Safe guest progress parsing (`public/app.js`):**
  - Added `defaultGuestProgress()` and `loadGuestProgress()` wrapping `JSON.parse` in `try/catch` and normalizing fields, removing corrupted `resipro_guest_progress` payloads safely.
- **2.7.2 Full state reset on logout / account switch (`public/features.js`, `public/app.js`):**
  - Added `resetClientFeatureStates()` in [features.js](file:///workspaces/resipro/public/features.js) (clearing `featureState` caches and `aiGenState` results/answers) and shared `resetSessionState()` in [app.js](file:///workspaces/resipro/public/app.js), invoked on `#profLogoutBtn`, `#authForm`, and `#adminCodeForm`.
- **2.7.3 Quiz Hub filtered quiz launch (`public/app.js`, `server.js`):**
  - Forwarded `search` and `statusFilter` from `#hubRunFilteredBtn` in [app.js](file:///workspaces/resipro/public/app.js) to `POST /api/quiz/generate`.
  - Added `search` (`ILIKE` across `stem`, `subtopic`, `reference`, `year`) and authenticated `statusFilter` (`unsolved`, `wrong`, `bookmarked`, `doubtful`) support to the default `POST /api/quiz/generate` branch in [server.js](file:///workspaces/resipro/server.js).
- **2.7.4 Capsule delete modal (`public/features.js`):**
  - Switched `#capDeleteDbBtn` from `confirmLabel` to `confirmText` and removed the swallowing `try/catch` inside `onConfirm` so failed deletes propagate to `openConfirmSheet` without prematurely closing the modal.
- **2.7.5 Capsule VIP lock & trapNote (`public/features.js`):**
  - Rendered a VIP lock notice with `#capUnlockVipBtn` (`openVipStoreSheet`) instead of interactive highlight toolbars when `eqSol.locked` is true, and rendered `eqSol.trapNote` callouts when unlocked.
- **2.7.6 Guest FSRS & smart review fallback (`public/app.js`, `public/features.js`):**
  - Updated `finishQuizSession` in [app.js](file:///workspaces/resipro/public/app.js) to record `state.guestProgress.fsrs` cards for both answered and blank exam items without polluting `answers` wrong counts.
  - Updated `renderSmartReviewView` guest fallback in [features.js](file:///workspaces/resipro/public/features.js) to populate `boxes.wrong`, `boxes.blank`, and merged due `fsrs` + `doubtful` items.
- **2.7.7 Drift-free timer (`public/app.js`):**
  - Replaced `state.quiz.elapsedSec++` with `Math.max(0, Math.floor((Date.now() - state.quiz.startedAt) / 1000))` and cleared `state.quizTimerInterval` before auto-submitting at `0`.
- **2.7.8 Bulk import row error mapping (`public/app.js`):**
  - Added `chunkStartOffset` tracking in `#startBulkBtn` so server `rowErrors` map back to the original file `rowNumber` in `bulkState.analysis.validQuestions`.
- **2.7.9 Admin forms & VIP grant error handling (`public/app.js`, `server.js`):**
  - Wrapped `[data-grant-vip]` click handler in `try/catch`.
  - Added `stem.length >= 5` / non-empty options client validation in `openQuestionFormSheet` and enforced `stem.length >= 5`, `subjectId`, and foreign-key `23503` handling in `PUT /api/admin/questions/:id`.
  - Added `readMinutes` and `ddxTable` (`ddxTableJson`) inputs/validation in `openLessonFormSheet` and persisted `read_minutes` + `ddx_table` (with non-empty `title`/`subjectId` check) in `PUT /api/admin/lessons/:id`.

---

## Step 4 — Phase 3: API Hardening, Config Alignment & Repo Cleanup (`1ed5705`)
**Commit:** `1ed5705` — `chore(phase3): api hardening, config alignment, and repo cleanup`

- **JSON `404` handler (`server.js`):**
  - Added `app.use('/api', ...)` returning `404` `{ error: 'مسیر API یافت نشد.' }` before the SPA `*` fallback.
- **`examDate` validation (`server.js`):**
  - Validated `examDate` via `Date.parse(...)` (plus integer `examCycle >= 1`) in `PATCH /api/admin/meta`, rejecting invalid dates with `400`.
- **Coupon usage limits (`db/schema.js`, `server.js`, `public/app.js`):**
  - Added `max_uses` and `used_count` columns on `coupons` and created `coupon_redemptions (coupon_code, user_id, order_id, redeemed_at)` in [db/schema.js](file:///workspaces/resipro/db/schema.js).
  - Implemented `validateCouponForUser` and atomic `recordCouponUsageTx` across `POST /api/payment/coupon`, `POST /api/payment/initiate` (including 100%-off instant orders), `POST /api/payment/sandbox-complete`, and Zibal/Zarinpal callbacks, plus `maxUses` / `usedCount` support in admin overview, `POST /api/admin/coupons`, and the admin UI modal in [public/app.js](file:///workspaces/resipro/public/app.js).
- **Production `JWT_SECRET` guard (`server.js`):**
  - Removed ephemeral random secret fallback in `NODE_ENV=production`; process now exits (`process.exit(1)`) if `JWT_SECRET` is unset in production and warns if shorter than 32 characters.
- **`GEMINI_MODEL` & docs alignment (`lib/ai-question-engine.js`, `.env.example`, `render.yaml`, `README.md`):**
  - Read `process.env.GEMINI_MODEL` (if in `ALLOWED_AUTO_MODELS`) as `DEFAULT_AI_CONFIG.autoModel`.
  - Aligned `render.yaml` `GEMINI_MODEL` value to `gemini-4-hydrogen` matching [.env.example](file:///workspaces/resipro/.env.example), and updated bulk chunk docs in [README.md](file:///workspaces/resipro/README.md) from `250` to `100`.
- **Error handling on admin deletes (`server.js`):**
  - Wrapped `DELETE /api/admin/codes/:code` and `DELETE /api/admin/coupons/:code` in `try/catch` returning `404` when absent and `500` on DB error.
- **Case-insensitive CSV/JSON field matching (`public/question-importer.js`, `public/app.js`):**
  - Added `buildLowerKeyMap` fallback to `pickField`, flat option matching, and `extractRawCorrectField` in [public/question-importer.js](file:///workspaces/resipro/public/question-importer.js), and skipped blank header cells in `parseCsvRfc4180` in [public/app.js](file:///workspaces/resipro/public/app.js).
- **CORS & CSP hardening (`server.js`, `.env.example`, `render.yaml`):**
  - Configured env-driven `CORS_ORIGIN` / `BASE_URL` origin allowlist and Helmet `contentSecurityPolicy` directives (`scriptSrc: ["'self'"]`, Google Fonts, `https:` images, `objectSrc: ["'none'"]`).
- **Scripts, lockfile & unreferenced asset cleanup (`package.json`, `package-lock.json`, deleted files):**
  - Added `"test": "node --test"` to [package.json](file:///workspaces/resipro/package.json).
  - Unified lockfile onto [package-lock.json](file:///workspaces/resipro/package-lock.json) and removed unreferenced/duplicate files verified by `grep` and `sha256sum`:
    - `bun.lock`
    - `favicon.ico` (root duplicate of `public/favicon.ico`)
    - `public/assets/aistudio/Screenshot_2026-11-29_144348_e404a9c9.png`
    - `public/assets/aistudio/resident-pro-54-dastyari-1404-booklet-A__2__256da3f4.json`
    - 10 duplicate images under `src/assets/images/` (`clinical_*` and `lineart_*`, SHA-256 identical to `public/assets/visuals/*`)

---

## Step 5 — Phase 4: Integration & Unit Test Suite (`b438d34`)
**Commit:** `b438d34` — `test(phase4): add integration and unit tests for audit fixes`

- **Server testability export (`server.js`):**
  - Guarded auto-start with `if (require.main === module) { start(); }` and exported `{ app, start }`.
- **Integration tests (`server.test.js`):**
  - Added `node:test` + embedded `PGlite` HTTP test suite covering Zibal/Zarinpal callback validation (`NULL` / mismatched IDs, error -> `failed`, concurrent duplicate callback idempotency), `ADMIN_PHONES` + single-use `admin_codes` exhaustion, `/api/progress/merge` `notes` & `expHighlights` persistence/filtering, and `/api/quiz/submit-exam` `questionIds` deduplication + `blankCount` separation.
- **Unit test additions:**
  - [analytics-engine.test.js](file:///workspaces/resipro/lib/analytics-engine.test.js): added 7-day calendar window tests for `summarizeDailyReport` (`summary7d`) and `buildStudyAssistantReport` (`consistencyScore`).
  - [ai-question-engine.test.js](file:///workspaces/resipro/lib/ai-question-engine.test.js): verified `normalizeStudyCapsulePayload` rejects fabricated IDs when `candidateQuestions` is empty.
  - [question-importer.test.js](file:///workspaces/resipro/public/question-importer.test.js): verified case-insensitive CSV/JSON header matching.

---

## Verification Status (as of `b438d34`)
- `npm run lint`: passed (`node --check` on all 11 JS files)
- `npm run build`: passed
- `npm test` (`node --test`): **25/25 passing, 0 failing**
- Branch pushed to `origin/fix/resipro-v2-audit`
