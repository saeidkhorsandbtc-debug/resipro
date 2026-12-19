# Full Debugging Session — Report

**Date:** 2026-12-19 · **Scope:** entire repo (`server.js`, `db/`, `lib/`, `data/`, `public/`, deploy configs)
**Method:** syntax checks on every JS file · the 34 existing `node:test` unit tests · live HTTP probes against a booted server (~150 requests covering auth, quiz, payments, admin, AI, static files, malformed input) · jsdom end-to-end UI pass over every view · `npm audit` · static audit for SQL injection / XSS sinks / secrets.

Baseline before fixes: all 34 unit tests passed, `npm audit` clean — the bugs below were runtime/API-contract issues that unit tests did not cover.

---

## Fixed in this session

| # | Severity | Bug | Evidence (before) | Fix |
|---|----------|-----|-------------------|-----|
| 1 | **Critical** | Silent fallback to in-memory PGlite when `DATABASE_URL` is set but unreachable; `/api/health` still reported `db:"connected"` while all data would vanish on restart | Booted with bogus `DATABASE_URL` → served seeded data, health `connected` | `db/pool.js`: in production a configured-but-unreachable DB now fails loudly (opt-out via `ALLOW_PGLITE_FALLBACK=true`); health returns honest `db`/`dbMode` |
| 2 | **High** | `Number(req.body.selectedIndex)` coercion: `null`→option 0, `true`→option 1, `[]`→0 accepted by `/api/quiz/answer` (awarded 15 XP, recorded wrong/correct attempt); same class in `submit-exam`, `progress/merge`, highlight endpoints, admin question create/update (`correctIndex:null` silently became 0) | Live probes: `selectedIndex:null` → 200 `isCorrect:true, xpDelta:15` | New `parseStrictInt/parseBoundedInt` in `lib/server-runtime.js` applied at all those sites; canonical digit strings still accepted |
| 3 | **High** | `submit-exam` duplicate question IDs multiplied score & XP (same question ×10 → `xpGained:150`, `score600:600`) | Live probe ×10 duplicate | Dedupe IDs (order-preserving) before counting/saving |
| 4 | **High** | Sandbox payment: a cancelled order could then be completed and activate VIP (only `paid` was checked) | Cancel → complete → VIP +30 days | `sandbox-complete` refuses `failed` orders with 409 |
| 5 | **High** | AI cost bypasses: `/api/ai/tutor` ignored the admin `userAccess` policy and daily quota entirely; `/api/mnemonic*` allowed **anonymous** Gemini calls (24/min/IP) | Direct API calls as non-VIP/anon reached the engine | Tutor now enforces access policy + quota like generate-questions/capsule; mnemonic endpoints require auth (UI falls back to local generation for guests) |
| 6 | **Medium** | Malformed JSON / oversized bodies returned Express' default **HTML stack page** with absolute server paths | Live probe: 400/413 HTML with `at JSON.parse (/home/user/...)` | JSON error handlers (400/413 + final API error handler) returning `{error}` only |
| 7 | **Medium** | Wildcard CORS (`Access-Control-Allow-Origin: *` for any origin) whenever `CORS_ORIGIN` unset | Preflight from `evil.example.com` → `*` | Default same-origin only; cross-origin deployments must set `CORS_ORIGIN` |
| 8 | **Medium** | Invalid coupon at payment initiate silently ignored → user charged full price; gateway failures left orphan `pending` payments forever | Initiate with bogus coupon → 200 full price | Invalid coupon → 400; pending order marked `failed` on 503/502 gateway paths |
| 9 | **Medium** | `GEMINI_MODEL` env var (set in `render.yaml`) was **never read** — deploys silently ran the default model | Code audit: no reader of the env var | `getAiRuntimeStatus` honors a sane `GEMINI_MODEL` pattern override |
| 10 | **Medium** | Phone validation rejected common formats (`+98912…`, dashed) — Persian-digit-only normalization | Live probe: `+98…`/`0912-…` → 400 | Shared canonical `normalizePhone` (in `lib/server-runtime.js`) handling `+98/0098/98`, separators, fa/ar digits; also used for seeded-admin phone in `db/schema.js` (Persian-digit `ADMIN_PHONES` previously produced an un-loginable admin) |
| 11 | **Low** | Login skipped bcrypt for unknown phones → timing enumeration of registered numbers; sync bcrypt blocked the event loop | Code audit | Always compare (dummy hash for unknown users); async `bcrypt.hash/compare` in auth + seeding |
| 12 | **Low** | Rotating `ADMIN_MASTER_CODE` had no effect — old plaintext code stayed valid forever (`ON CONFLICT DO NOTHING`) | Code audit | Rotation-aware seeding: old master row removed when env code changes |
| 13 | **Low** | `DELETE /api/admin/codes|coupons` had no try/catch — a DB error would hang the request (Express 4 async) | Code audit | try/catch → JSON 500 |
| 14 | **Low** | Frontend: failed `/api/bootstrap` left a blank shell (no view rendered) | jsdom boot with API down | `bootstrapApp` catch now renders current view (empty state) + toast |
| 15 | **Process** | No `npm test` script (34 tests existed but unwired); `build` syntax-checked only a subset (missed `server-runtime.js`, `syllabus-engine.js`, `sw.js`, `loader.cjs`…); no `.gitignore` (repo had none — `node_modules`/`.env` committable); no `package-lock.json` (floating deps, broken CI cache key); FTP deploy workflow ran no tests | `package.json`, workflow audit | Added `test` script (46 tests incl. new live-server regression suite), full-coverage `build`/`lint`, `.gitignore`, committed `package-lock.json`, CI now runs `npm test` before deploy |

New tests: `server.regression.test.js` (live server: coercion rejection, submit-exam dedupe XP, cancel-then-complete 409, invalid coupon 400, malformed-JSON shape, mnemonic 401, tutor VIP gating, `+98` registration), pool fail-fast subprocess test, parser/normalizer unit tests. **46/46 pass.**

### Behavior changes to be aware of
- Mnemonic generator/speech endpoints now require login (guests still get the UI's local fallback).
- AI tutor counts toward the same daily quota as question/capsule generation and respects the admin access setting.
- Browser calls from other origins now need `CORS_ORIGIN` (the PWA itself is same-origin, unaffected).
- Production + reachable-but-wrong `DATABASE_URL` → the process exits with a clear error instead of serving ephemeral data (set `ALLOW_PGLITE_FALLBACK=true` for throwaway demos only).

---

## Verified safe (probed, no bug found)

- **SQL injection:** every query is parameterized; template interpolations are allowlisted constants (`pCols`, static `whereSql` fragments, generated savepoint names).
- **Path traversal / file disclosure:** `/../server.js`, `/%2e%2e/.env`, `/.git/config` etc. return the SPA shell, never files.
- **Auth:** `alg:none` and wrong-secret forged JWTs rejected; duplicate registration 409; admin routes 403 for regular users; cross-user payment completion 404; progress/bookmarks strictly scoped to the token owner (IDOR probes clean).
- **VIP enforcement:** VIP lesson detail 403; explanations/trap notes withheld for locked questions in generate/answer/submit paths.
- **Payment idempotency (gateways):** double `sandbox-complete` does not double-extend; Zibal/Zarinpal callbacks re-check `status='pending'` under `FOR UPDATE` and verify amount/track/authority server-side.
- **Frontend XSS:** stems/options/notes/names/AI mnemonic cards render through `esc()`; tutor reply uses `textContent`. All views render error-free in jsdom E2E.
- **Bulk import:** savepoint-per-row works on PGlite; `stem_hash` dedupe, per-row errors, student/regular-user 403.
- **`npm audit`:** 0 vulnerabilities. No hardcoded secrets found in the repo.

---

## Open findings / recommendations (not changed — need a product decision)

1. **No CSP** (`helmet({contentSecurityPolicy:false})`) with JWT in `localStorage`. Current escaping is good, but a future unescaped sink becomes full account/access theft. Recommend a tuned CSP (inline theme script in `index.html` needs care) — or ideally httpOnly cookies.
2. **cPanel FTP deploy excludes `node_modules`** — on a stock Passenger setup the app would fail to `require('express')` and `/vendor/three` (3D scenes) would 404 unless the host runs `npm install`. Confirm the cPanel setup installs deps; Render path is unaffected.
3. **Zibal callback fails open on missing amount:** `amountOk = vData.amount === undefined || …` accepts a verify response without an amount. Tighten to require an exact match.
4. **Abandoned `pending` payments** (user never returns from gateway) accumulate forever — add an expiry sweep. Payment callbacks also have no rate limiting (gateway verify hammering).
5. **Coupon economics:** codes are reusable without per-user/per-code use limits (a 100% code = free VIP for everyone, forever), and unauthenticated `POST /api/payment/coupon` is a code oracle (rate-limited, but short codes like `RESI54` are guessable when distributed).
6. **Stats integrity (minor gaming):** re-answering in study mode overwrites correctness (accuracy can be "fixed" after seeing the answer); concept attempts increment on every repeat; `/api/activity/study-time` is clamp-per-call but repeatable without a rate limit; non-VIP attempts on locked VIP questions still record XP/FSRS progress.
7. **API contract quirks:** `/api/quiz/generate` with `count:0`/`"abc"` silently defaults to 20; `limit` is clamped to a minimum of 5; wrong-method requests return 404 (not 405).
8. **Performance at 5,000+ questions:** `/api/syllabus/stats` and `/api/features/catalog` scan/return full tables per request (no cache); bootstrap returns all lessons. Fine at current scale; add caching when the bank grows.
9. **SSRF surface (admin-configured custom AI URL):** literal private IPs blocked well, but DNS-rebinding/redirect-to-internal is not fully excluded. Admin-only setting, low practical risk.
10. **Service worker:** precache is all-or-nothing with a swallowed `catch` — one 404 (e.g. three.js on cPanel) silently empties the cache; cache version string must be bumped manually per release.
11. **Default AI model** `gemini-4-hydrogen` (used when `GEMINI_MODEL` unset) will 404 on accounts where it doesn't exist (engine maps it to a friendly error). Pin `GEMINI_MODEL` per environment.
12. `esc()` doesn't escape single quotes — attribute contexts in templates use double quotes throughout, but keep that invariant.
