# نقشه جامع اصلاحات و بهینه‌سازی‌های رزیدنت‌پرو ۵۴ (`resipro`)

این سند نقشه گام‌به‌گام رفع باگ‌ها، حفره‌های امنیتی، نقص‌های منطقی، گلوگاه‌های کارایی و موارد پاک‌سازی استخراج‌شده از بررسی کامل کدبیس است.

---

## فاز ۱ — اصلاحات بحرانی (امنیت، پرداخت، دیتابیس و جلوگیری از ازدست‌رفتن داده)

### ۱.۱ رفع باگ Replay و شارژ تکراری در درگاه‌های زیبال و زرین‌پال
- **فایل‌های هدف:** `server.js` (خطوط `2447–2511` و `2576–2663`)، `db/schema.js` (خطوط `183–205`)
- **مشکل:** در `POST /api/payment/initiate` رکورد سفارش پیش از تماس با درگاه با وضعیت `pending` و مقدار `track_id = NULL` / `authority = NULL` ثبت می‌شود؛ در صورت خطای درگاه (`502`) این رکورد باقی می‌ماند. در callbackهای زیبال (`L2588`) و زرین‌پال (`L2632`) بررسی شناسه فقط وقتی انجام می‌شود که مقدار ستون `NULL` نباشد، نوع `gateway` چک نمی‌شود، `vData.orderId` تطبیق داده نمی‌شود و کدهای تایید مجدد (`201` / `101`) پذیرفته می‌شوند.
- **تغییرات:**
  1. در `POST /api/payment/initiate` هنگام خطا یا پاسخ ناموفق از درگاه زیبال/زرین‌پال، وضعیت سفارش ایجادشده بلافاصله به `failed` تغییر یابد.
  2. در `/api/payment/callback/zibal`:
     - بررسی `payment.gateway === 'zibal'` و الزامی‌بودن مقدار غیرخالی و منطبق `payment.track_id` با `trackId`.
     - بررسی انطباق `vData.orderId` (در صورت بازگشت از زیبال) با `payment.id` و بررسی دقیق `Number(vData.amount) === expectedRial` (حذف `vData.amount === undefined`).
     - پذیرش صرفاً `vData.result === 100` برای تسویه اولیه (و تکیه بر `payment.status === 'paid'` + قفل `FOR UPDATE` برای idempotency داخلی).
  3. در `/api/payment/callback/zarinpal`:
     - بررسی `payment.gateway === 'zarinpal'` و الزامی‌بودن وجود و انطباق `payment.authority` با `Authority`.
     - پذیرش صرفاً `code === 100` برای تسویه اولیه (و تکیه بر وضعیت `paid` برای درخواست‌های تکراری).
  4. افزودن ایندکس یکتای شرطی (`UNIQUE` where `NOT NULL`) روی `payments(track_id)` و `payments(authority)` در `db/schema.js`.

### ۱.۲ بستن حفره ارتقای دسترسی ادمین (`ADMIN_PHONES` و `ADMIN_MASTER_CODE`)
- **فایل‌های هدف:** `server.js` (خطوط `49–53`، `380–398`، `477–498`)، `db/schema.js` (خطوط `325–364`)
- **مشکل:**
  - مقدار پیش‌فرض `'09120000000'` برای `ADMIN_PHONES` حتی در محیط `production` فعال است و در صورت تنظیم‌نشدن `ADMIN_DEFAULT_PASSWORD`، این شماره بدون کاربر در دیتابیس باقی می‌ماند و هر کسی می‌تواند با ثبت‌نام این شماره ادمین شود.
  - متغیر `isMaster` در `/api/auth/register` و `/api/auth/unlock-admin` سقف `max_uses`، وضعیت `active` و حتی حذف‌شدن کد از جدول `admin_codes` را دور می‌زند.
- **تغییرات:**
  1. در `production` اگر `ADMIN_PHONES` صراحتاً تنظیم نشده باشد، آرایه `ADMIN_PHONES` خالی در نظر گرفته شود و شماره‌های `ADMIN_PHONES` فقط در بذر اولیه (یا در صورت داشتن رمز عبور پیش‌فرض / تایید کد ادمین) نقش ادمین بگیرند، نه از طریق ثبت‌نام عمومی.
  2. حذف دور زدن شرط جدول توسط `isMaster`: اعتبارسنجی کد ادمین در `/api/auth/register` و `/api/auth/unlock-admin` صرفاً از طریق کوئری اتمیک `UPDATE admin_codes ... WHERE code = $1 AND active = TRUE AND used_count < max_uses` انجام شود (و در صورت نیاز، مقدار `ADMIN_MASTER_CODE` با `max_uses` مشخص در `db/schema.js` بذرگذاری شود).

### ۱.۳ جلوگیری از Fallback بی‌صدا به PGlite حافظه‌محور در محیط Production
- **فایل هدف:** `db/pool.js` (خطوط `56–87`)
- **مشکل:** اگر `DATABASE_URL` تنظیم شده باشد ولی اتصال اولیه به PostgreSQL خارجی با خطا مواجه شود (مثلاً timeout کوتاه Cold-Start)، `ensureBackend()` برای کل عمر پروسه به `PGlite` درون‌حافظه‌ای سوئیچ می‌کند و تمام داده‌های ثبت‌شده با ری‌استارت از بین می‌روند.
- **تغییرات:**
  1. زمانی که `DATABASE_URL` تعریف شده است (یا `NODE_ENV === 'production'`)، هرگز به PGlite حافظه‌محور Fallback نشود؛ در عوض اتصال اولیه با چند بار Retry کوتاه (مثلاً ۳ تلاش با تاخیر افزایشی) انجام شده و در صورت شکست قطعی، خطا به بالا پرتاب شود تا سرویس با وضعیت نامطمئن بالا نیاید.
  2. استفاده از `PGlite` فقط زمانی مجاز باشد که `DATABASE_URL` خالی بوده و محیط غیرتولیدی (یا تست) باشد.

### ۱.۴ اعمال دسترسی و سهمیه یکپارچه هوش مصنوعی در `/api/ai/tutor` و رفع Race Condition
- **فایل هدف:** `server.js` (خطوط `1886–1930`، `1971–2076`، `2155–2252`)
- **مشکل:** `POST /api/ai/tutor` تنظیمات `ai_config.userAccess` و سهمیه روزانه `user_ai_usage` را بررسی نمی‌کند و هنگام خواندن `questionId` شرط `status = 'published'` ندارد. همچنین در `generate-questions` و `generate-capsule` چک سهمیه قبل از فراخوانی AI و افزایش شمارنده بعد از آن انجام می‌شود (TOCTOU Race Condition).
- **تغییرات:**
  1. استخراج یک helper مشترک برای بررسی دسترسی AI (`checkAndReserveAiQuota(user, aiConfig, today)`):
     - اعمال قوانین `userAccess` (`all` | `vip` | `admin_only`) در هر سه مسیر `/api/ai/tutor`، `/api/ai/generate-questions` و `/api/ai/generate-capsule`.
     - رزرو اتمیک سهمیه پیش از ارسال درخواست به مدل هوش مصنوعی با کوئری شرطی `INSERT ... ON CONFLICT DO UPDATE ... WHERE user_ai_usage.generations_count < $quota` (و بازگشت/کاهش شمارنده در صورت خطای ارتباطی `5xx` با سرویس AI).
  2. افزودن شرط `AND status = 'published'` هنگام بارگذاری `questionId` در `POST /api/ai/tutor`.

### ۱.۵ جلوگیری از حذف یادداشت‌ها و هایلایت‌های پاسخنامه مهمان هنگام ورود/ثبت‌نام
- **فایل‌های هدف:** `public/app.js` (خطوط `2012–2021`)، `server.js` (خطوط `1440–1509`)
- **مشکل:** `syncGuestProgressIfAny()` فیلدهای `notes` و `expHighlights` را بررسی نمی‌کند، `POST /api/progress/merge` آن‌ها را ذخیره نمی‌کند و `clearGuestProgress()` کل آن‌ها را از `localStorage` پاک می‌کند.
- **تغییرات:**
  1. در `public/app.js`: افزودن بررسی `Object.keys(g.notes || {}).length > 0` و `Object.keys(g.expHighlights || {}).length > 0` به شرط `hasAny` در `syncGuestProgressIfAny()`.
  2. در `server.js` (`POST /api/progress/merge`): دریافت `guest.notes` (محدود به ۲۰۰۰ کاراکتر، برش تا ۱۵۰۰ کاراکتر) و `guest.expHighlights` (نرمال‌شده با `normalizeExplanationHighlights`)، اعتبارسنجی وجود `question_id` و ادغام در `user_question_progress` (به‌ترتیب برای `personal_note` و `explanation_highlights` بدون بازنویسی مقادیر غیرخالی قبلی کاربر).

---

## فاز ۲ — باگ‌های منطقی، یکپارچگی داده، کارایی (Performance) و باگ‌های UI

### ۲.۱ اصلاح مرجع سوال کپسول زنان در فایل بذر
- **فایل هدف:** `data/features-seed.js` (خط `833`)
- **تغییر:** تغییر `embeddedQuestionId: 'q-ob-1'` در کپسول `cap-ob-preeclampsia` به `'q-obgyn-1'` (مطابق `data/seed.js:471`).

### ۲.۲ جلوگیری از پذیرش `matched_question_ids` جعلی در کپسول‌ساز هوشمند
- **فایل هدف:** `lib/ai-question-engine.js` (خط `933`)
- **تغییر:** تغییر شرط `if (candidateMap.size === 0 || candidateMap.has(key))` به `if (candidateMap.has(key))` در `normalizeStudyCapsulePayload` تا وقتی لیست سوالات کاندید خالی است، هیچ شناسه نامعتبری از پاسخ LLM پذیرفته نشود.

### ۲.۳ پاک‌سازی `study_capsules.linked_question_ids` هنگام حذف سوال
- **فایل هدف:** `server.js` (خطوط `2910–2966`)
- **تغییر:** در هر دو مسیر `DELETE /api/admin/questions` و `DELETE /api/admin/questions/:id`، علاوه بر `lessons.linked_question_ids`، شناسه‌های حذف‌شده از `study_capsules.linked_question_ids` نیز در همان تراکنش پاک‌سازی شوند.

### ۲.۴ اصلاح ثبت پاسخ آزمون، یکتاسازی `questionIds`، تفکیک `is_blank` و بهبود FSRS
- **فایل‌های هدف:** `server.js` (خطوط `215–227`، `1184–1209`، `1212–1375`)، `lib/analytics-engine.js` (خطوط `167–190`)
- **تغییرات:**
  1. یکتاسازی آرایه `questionIds` در `POST /api/quiz/submit-exam` با حفظ ترتیب (`Array.from(new Set(rawIds.map(String)))`) جهت جلوگیری از احتساب تکراری نمره، فعالیت روزانه و XP.
  2. جلوگیری از شمارش هم‌زمان یک سوال در هر دو دسته `totalAnswered` و `blankCount`: در `buildStudyAssistantReport` (`lib/analytics-engine.js:171`) و `getUserStats` (`server.js:218`) تعریف دقیق یا تفکیک‌شده اعمال شود (مثلاً شمارش `blank` برای مواردی که آخرین وضعیت آن‌ها سفید ثبت شده بدون شمارش تکراری در مخرج `totalAttemptsWithBlank`).
  3. در `POST /api/quiz/rate`: افزودن `fsrs_reps = $...` به کوئری `UPDATE user_question_progress` و محدودکردن امتیازدهی مجدد روی یک سوال در همان نشست کوتاه (جلوگیری از پرش ناگهانی `fsrs_box` با کلیک‌های پیاپی).

### ۲.۵ اصلاح پنجره زمانی ۷ روز اخیر در موتور تحلیل و گزارش روزانه
- **فایل هدف:** `lib/analytics-engine.js` (خطوط `71–150` و `214–215`)
- **تغییر:** محاسبه `summary7d` در `summarizeDailyReport` و `consistencyScore` در `buildStudyAssistantReport` بر اساس ۷ روز تقویمی اخیر منتهی به `todayStr` (محاسبه‌شده به وقت تهران) به‌جای `timeline.slice(-7)` یا شمارش کل روزهای موجود در ۶۰ ردیف اخیر.

### ۲.۶ رفع گلوگاه‌های دیتابیس و مقیاس‌پذیری برای ۵,۰۰۰+ سوال
- **فایل‌های هدف:** `server.js` (خطوط `702, 822–1039, 1291–1347, 1614, 1700–1727, 1832–1864, 2740, 3021–3050, 3159`)، `db/schema.js`
- **تغییرات:**
  1. **دسته‌ای‌کردن تراکنش‌ها (Batch SQL):**
     - بازنویسی `POST /api/quiz/submit-exam` با `unnest(...)` یا multi-row `INSERT ... ON CONFLICT` برای `user_question_progress` و تجمیع آمار روزانه به ازای هر `subject_id` پیش از upsert در `user_daily_activity` (کاهش صدها کوئری به چند کوئری واحد).
     - بازنویسی `POST /api/admin/questions/bulk` با multi-row `INSERT ... ON CONFLICT (stem_hash) DO NOTHING RETURNING stem_hash` و fallback تک‌ردیفی فقط در صورت خطای ساختاری غیرمنتظره، به‌جای `SAVEPOINT` برای تک‌تک سوالات.
  2. **بهینه‌سازی انتخاب تصادفی و `source: 'national'`:**
     - جایگزینی `ORDER BY RANDOM()` در جداول بزرگ با روش بهینه (مثلاً استفاده از window function یکپارچه با `ROW_NUMBER() OVER (PARTITION BY subject_id ...)` برای `national` به‌جای ۱۸ کوئری متوالی، و اصلاح فرمول سهمیه `national` در `count = 20` با توزیع largest-remainder تا دروس انتهایی حذف نشوند؛ همچنین بهینه‌سازی کوئری تصادفی روی شناسه/آفست برای بانک‌های بزرگ).
  3. **فیلتر و خلاصه‌سازی SQL در `/api/review/boxes`:**
     - برش `LEFT(q.stem, 125)` در SQL و حذف انتقال متن کامل سوالات به حافظه Node.js، همراه با فیلتر یا محدودیت منطقی ردیف‌ها.
  4. **بهینه‌سازی جستجوی `ILIKE`:**
     - در PostgreSQL واقعی (`mode === 'postgres'`) ایجاد ایندکس‌های `pg_trgm` (در صورت پشتیبانی) یا مستندسازی و بهینه‌سازی کوئری‌های شمارش/صفحه‌بندی.

### ۲.۷ رفع باگ‌های رابط کاربری و وضعیت کلاینت (`public/app.js` و `public/features.js`)
- **فایل‌های هدف:** `public/app.js`، `public/features.js`
- **تغییرات:**
  1. **محافظت از `JSON.parse` در شروع برنامه (`public/app.js:51`):** ایجاد تابع `loadGuestProgress()` با `try/catch` و مقداردهی پیش‌فرض امن.
  2. **پاک‌سازی کامل وضعیت کلاینت هنگام خروج/تغییر حساب (`public/app.js:2000-2008`):** ریست‌کردن `aiGenState` (`status`, `result`, `capsuleResult`, `lastSavedCapsuleId`)، `featureState` (`reviewBoxes`, `bookmarksItems`, `dailyReport`, `assistantReport`, `activeMindmapId`, `activeCapsuleId`) و `state.adminOverview`.
  3. **اعمال کامل فیلترهای Quiz Hub در `#hubRunFilteredBtn` (`public/app.js:1293-1302` و `server.js:1017-1042`):** ارسال `search` و `statusFilter` (`unsolved`, `wrong`, `doubtful`, `bookmarked`) به `/api/quiz/generate` تا دکمه «شروع ۲۰ تست آموزشی از فیلتر فعلی» دقیقاً مطابق فیلتر فعال عمل کند.
  4. **اصلاح مودال حذف کپسول (`public/features.js:879-895`):** تغییر `confirmLabel` به `confirmText` و حذف `try/catch` سرکوب‌کننده خطا داخل `onConfirm` (یا rethrow خطا) تا `openConfirmSheet` فقط پس از موفقیت بسته شود.
  5. **پشتیبانی از قفل VIP و `trapNote` در تست منتخب کپسول (`public/features.js:847-853`):** نمایش پیام قفل VIP + دکمه ارتقا در صورت `eqSol.locked === true` (به‌جای نمایش نوار هایلایت روی متن خطای قفل) و نمایش `trapNote` برای سوالات بازشده.
  6. **همگام‌سازی FSRS و شک‌دارهای مهمان (`public/app.js:1724-1728` و `public/features.js:1281-1286`):** ذخیره وضعیت `fsrs` در پایان `exam` برای مهمان و خواندن `doubtful`/`fsrs` در `renderSmartReviewView`.
  7. **تایمر دقیق آزمون (`public/app.js:1409-1420`):** محاسبه `elapsedSec` بر اساس `Math.floor((Date.now() - state.quiz.startedAt) / 1000)` برای جلوگیری از کندشدن تایمر در تب‌های پس‌زمینه.
  8. **شماره ردیف دقیق خطاهای سرور در ایمپورت گروهی (`public/app.js:3614-3651`):** نگهداری نگاشت `chunkIndex -> originalRowNumber` و نمایش شماره ردیف واقعی فایل در `serverErrors`.
  9. **تکمیل ویرایش سوال و درسنامه و خطاهای unhandled:**
     - اعتبارسنجی `stem.length >= 5` در `PUT /api/admin/questions/:id` (`server.js:2853`).
     - افزودن فیلد `readMinutes` و `ddx_table` (در صورت ارسال) در `PUT /api/admin/lessons/:id` (`server.js:3113-3139`) و فرم `openLessonFormSheet` (`public/app.js:3684-3734`).
     - افزودن `try/catch` به هندلر `[data-grant-vip]` (`public/app.js:2755-2760`).

---

## فاز ۳ — سخت‌سازی، تنظیمات و پاک‌سازی ریپازیتوری (Low)

1. **پاسخ `404` JSON برای مسیرهای ناموجود `/api/*` (`server.js:3345`):** افزودن `app.use('/api', (req, res) => res.status(404).json({ error: 'مسیر API یافت نشد.' }))` پیش از SPA fallback.
2. **اعتبارسنجی `examDate` در `PATCH /api/admin/meta` (`server.js:3276`):** رد تاریخ نامعتبر با `400` برای جلوگیری از `NaN` در محاسبه `daysLeft`.
3. **محدودسازی مصرف کدهای تخفیف (`db/schema.js` و `server.js:2414-2445`):** افزودن `max_uses` / `used_count` یا جدول/محدودیت مصرف هر کاربر برای جلوگیری از فعال‌سازی نامحدود اشتراک با کد تخفیف ۱۰۰٪.
4. **الزام `JWT_SECRET` در Production (`server.js:46`):** صدور هشدار صریح یا جلوگیری از اجرای ناپایدار با کلید تصادفیِ ازدست‌رونده در هر ری‌استارت.
5. **یکپارچه‌سازی `GEMINI_MODEL` و مستندات ایمپورت:**
   - خواندن `process.env.GEMINI_MODEL` (در صورت قرار داشتن در `ALLOWED_AUTO_MODELS`) به‌عنوان پیش‌فرض `DEFAULT_AI_CONFIG.autoModel` در `lib/ai-question-engine.js` و همسان‌سازی `.env.example` و `render.yaml`.
   - همسان‌سازی عدد بسته ایمپورت در `README.md` با مقدار واقعی کلاینت/سرور.
6. **پوشش خطا در حذف کد ادمین و کد تخفیف (`server.js:3237-3265`):** افزودن `try/catch` به `DELETE /api/admin/codes/:code` و `DELETE /api/admin/coupons/:code`.
7. **حساسیت‌زدایی از حروف سرستون CSV (`public/app.js:3121` و `public/question-importer.js`):** تطبیق case-insensitive سرستون‌های CSV در `parseCsvRfc4180` یا `pickField`.
8. **سخت‌سازی CORS و CSP (`server.js:253-258`):** پشتیبانی از محدودکردن `cors({ origin })` از طریق متغیر محیطی `CORS_ORIGIN` / `BASE_URL` و بررسی تنظیم هدرهای CSP مناسب.
9. **بهداشت مخزن و اسکریپت‌های پروژه:**
   - افزودن اسکریپت `"test"` به `package.json` برای اجرای تمام تست‌های `node --test`.
   - بررسی و پاک‌سازی فایل‌های تکراری/اضافی: `src/assets/images/` (نسخه تکراری `public/assets/visuals/`)، `./favicon.ico` ریشه (تکراری با `public/favicon.ico`)، فایل‌های نمونه `public/assets/aistudio/` (در صورت عدم نیاز به سرو عمومی) و یکسان‌سازی lockfile (`package-lock.json` در برابر `bun.lock`).

---

## فاز ۴ — تست‌های جدید و راستی‌آزمایی نهایی

1. **تست‌های جدید پیشنهادی (با `node:test` + `PGlite`):**
   - تست یکپارچه پرداخت: رد callback با `track_id`/`authority` نامنطبق یا `NULL`، بررسی تغییر وضعیت به `failed` در خطای درگاه، و idempotency در درخواست تکراری.
   - تست یکپارچه احراز هویت ادمین: عدم اعطای ادمین با `ADMIN_MASTER_CODE` منقضی/پرشده و رفتار صحیح `ADMIN_PHONES`.
   - تست ادغام پیشرفت مهمان: ذخیره و بازیابی `notes` و `expHighlights` پس از `/api/progress/merge`.
   - تست `submit-exam`: یکتاسازی `questionIds` و عدم double-counting در `blankCount` + `totalAnswered`.
   - تست واحد `analytics-engine`: محاسبه دقیق `summary7d` و `consistencyScore` با داده‌های قدیمی‌تر از ۷ روز.
   - تست `normalizeStudyCapsulePayload`: رد IDهای جعلی وقتی `candidateQuestions` خالی است.
2. **چک‌لیست اجرای نهایی:**
   - `npm run lint`
   - `npm run build`
   - `npm test` (اجرای تمام فایل‌های `*.test.js`)
   - بررسی وضعیت `git diff` و تست دستی سناریوهای اصلی رابط کاربری.
