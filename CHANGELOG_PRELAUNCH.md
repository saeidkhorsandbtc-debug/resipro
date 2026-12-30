# گزارش تغییرات و آماده‌سازی پیش از انتشار عمومی (Pre-Launch Changelog)

این سند خلاصه کامل اصلاحات امنیتی، پایداری، بهینه‌سازی و آماده‌سازی دیپلوی انجام‌شده پیش از عرضه عمومی **رزیدنت‌پرو ۵۴** در دو فاز را ثبت می‌کند.

---

## فاز ۱ — رفع موارد Critical و High، پاک‌سازی فایل‌ها و Self-Host کردن فونت‌ها (Commit `8981e97`)

### ۱. امنیت بک‌اند و احراز هویت
- حذف ارتقای خودکار به ادمین و اعطای اشتراک VIP در `POST /api/auth/register`؛ ثبت‌نام عمومی همیشه با نقش `user` و بدون VIP ایجاد می‌شود (`server.js`).
- الزامی‌شدن `JWT_SECRET` با طول حداقل ۳۲ بایت در محیط `NODE_ENV=production` و تعیین صریح `{ algorithms: ['HS256'] }` در `jwt.verify` (`lib/server-runtime.js`, `server.js`).
- تبدیل `bcrypt.hashSync` / `bcrypt.compareSync` به حالت غیرمسدودکننده (`async`) و افزودن مقایسه با هش ساختگی برای جلوگیری از timing user enumeration.
- پنهان‌سازی مقدار واقعی `ADMIN_MASTER_CODE` در `GET /api/admin/overview`، مقایسه غیرحساس به حروف بزرگ/کوچک و ثبت لاگ‌های ممیزی `[AUDIT]`.
- پیاده‌سازی سهمیه اتمی هوش مصنوعی (`reserveAiQuota` / `releaseAiQuota`) در تمام مسیرهای AI (`tutor`, `generate-questions`, `generate-capsule`, `mnemonic`).
- جلوگیری از فوروارد شدن `CUSTOM_AI_API_KEY` به دامنه‌های ذخیره‌نشده در `POST /api/admin/ai-config/test`.
- فعال‌سازی **CSP** سخت‌گیرانه در `helmet` و محدودسازی **CORS** در محیط پروداکشن (`CORS_ORIGIN`).
- مقاوم‌سازی پرداخت‌ها: `orderId` تصادفی ۱۲۸ بیتی، بررسی دقیق `gateway`/`track_id`/`authority`/`amount` در callbackهای زیبال و زرین‌پال، نیاز به `BASE_URL` معتبر HTTPS در درگاه‌های زنده و Rate Limit اختصاصی روی callbackها.
- رفع نشت SSRF در `lib/ai-question-engine.js` (نرمال‌سازی نقطه انتهایی دامنه، مسدودسازی کامل بازه‌های خصوصی IPv4/IPv6، بررسی DNS با `assertSafeExternalUrl` و `redirect: 'error'`).

### ۲. پایگاه‌داده و پایداری (`db/pool.js`, `db/schema.js`, `data/features-seed.js`)
- جلوگیری از Fallback بی‌صدا به دیتابیس موقت حافظه‌ای PGlite وقتی `DATABASE_URL` تنظیم شده یا `NODE_ENV=production` است (**Fail-Fast**) و گزارش دقیق `dbMode` در `/api/health`.
- پیش‌فرض‌کردن تایید گواهی TLS (`rejectUnauthorized: true`) در اتصال SSL به PostgreSQL با احترام به `sslmode` و `PG_SSL` / `PG_SSL_REJECT_UNAUTHORIZED`.
- افزودن ایندکس‌های جزئی یکتا روی `payments(track_id)` و `payments(authority)`، ایندکس `payments(status)` و محدودیت‌های `CHECK` با `NOT VALID`.
- اصلاح مرجع خراب کپسول `cap-ob-preeclampsia` از `q-ob-1` به `q-obgyn-1`.
- اصلاح `isMultiStatement()` (نادیده‌گرفتن `;` داخل رشته‌ها و کامنت‌ها) و پاک‌سازی صحیح منابع در `pool.end()`.

### ۳. فونت‌ها و آیکون‌های Self-Hosted، PWA و پاک‌سازی دارایی‌ها
- انتقال کامل فونت‌های `Vazirmatn`، `IBM Plex Mono` و `Material Symbols Rounded` به `public/assets/fonts/` و حذف وابستگی به CDN خارجی گوگل (`public/fonts.css`, `public/index.html`).
- انتقال اسکریپت boot اولیه به `public/boot.js` و حذف handlerهای درون‌خطی (`onerror=`) برای سازگاری کامل با CSP سخت‌گیرانه.
- محافظت از `localStorage` / `JSON.parse` و مدیریت کامل خروج و پاسخ `401` در `public/app.js`.
- جلوگیری از ریلود خودکار Service Worker حین آزمون فعال و رفع Fallback اشتباه `index.html` روی فایل‌های `.js`/`.css`/`.json`.
- حذف فایل‌های غیرضروری و حساس از مخزن و مسیر عمومی: اسکرین‌شات رقیب، فایل خام دفترچه آزمون ۱۴۰۴، نسخه تکراری `src/assets/images/` (۵.۷۷ مگابایت)، ۵ کاور استفاده‌نشده (۳.۴۲ مگابایت) و `favicon.ico` ریشه.
- جایگزینی `public/favicon.ico` با یک فایل `.ico` چندسایزه واقعی (`16/32/48px`، حدود `7.2 KB`).
- انتقال `syllabus_cycle54.json` به `public/assets/syllabus/syllabus_cycle54.json` و انتقال تست‌های کلاینت به پوشه `tests/`.
- افزودن `.gitignore`، تولید `package-lock.json`، ارتقای `engines.node` به `>=20.0.0`، افزودن اسکریپت `npm test` و به‌روزرسانی ورک‌فلو `.github/workflows/deploy-ftp.yml`.

---

## فاز ۲ — مقاوم‌سازی Medium و Low، بهینه‌سازی و هماهنگی مستندات

### ۱. کد تخفیف، هم‌زمانی و دقت آزمون (`server.js`, `db/schema.js`, `lib/server-runtime.js`)
- افزودن ستون‌های افزایشی به جدول `coupons` (`max_uses`, `used_count`, `expires_at`, `per_user_limit`) همراه با قفل `chk_coupons_uses` و ایندکس‌های غیرحساس به حروف بزرگ/کوچک روی `admin_codes(UPPER(code))` و `coupons(UPPER(code))`.
- الزامی‌شدن احراز هویت (`requireAuth`) روی `POST /api/payment/coupon` و افزایش اتمی `used_count` پس از پرداخت/تکمیل رایگان.
- سخت‌گیری در `POST /api/quiz/submit-exam`: حذف شناسه‌های تکراری، اعتبارسنجی دقیق گزینه‌ها (مقادیر `""` یا `false` به‌عنوان **سفید/نزده** ثبت می‌شوند نه گزینه صفر) و همگام‌سازی `user_concept_progress`.
- جلوگیری از اعطای تکراری XP و گم‌شدن هایلایت‌ها با تراکنش و `FOR UPDATE`.
- محدودسازی `optionalAuth` فقط به بررسی JWT (عدم تبدیل خطای DB به `401`) و حذف انتخاب `password_hash`.
- فرار دادن کاراکترهای `%`، `_` و `\` در جستجوهای `ILIKE`، افزودن کش TTL کوتاه برای `/api/syllabus/stats` و `/api/features/catalog`، افزودن Rate Limit روی مسیرهای پرترافیک و صفحه‌بندی امن بوکمارک‌ها و باکس‌های مرور.
- کاهش سقف پیش‌فرض بدنه JSON به `512kb` و حفظ سقف `10mb` فقط برای `/api/admin/questions/bulk` و `/api/mnemonic/transcribe-audio`.
- افزودن Error Middleware سراسری JSON (`400` برای JSON خراب، `413` برای حجم بیش از حد، `500` عمومی فارسی)، خاموش‌سازی تمیز روی `SIGTERM`/`SIGINT`، پیکربندی `TRUST_PROXY` و مقایسه ثابت‌زمان `safeSecretEqual` با هش SHA-256.
- افزودن `lessons_seeded` و `coupons_seeded` در `app_meta`، هش غیرمسدودکننده `bcrypt.hash` در seed اولیه، اجرای خارج از تراکنش و تکه‌ای `migrateTaxonomyData()`، افزودن `query_timeout: 30000` در `db/pool.js` و تکمیل لیست هر ۱۲ درس مینور در مرحله ۱۵ (`data/features-seed.js`).

### ۲. بهینه‌سازی تصاویر و به‌روزرسانی مستندات
- فشرده‌سازی بدون افت محسوس ۵ تصویر فعال `public/assets/visuals/lineart-*.jpg` با حفظ نام و ابعاد `1376x768`: کاهش مجموع حجم از **`2,409 KB` به `384 KB` (`84.1%` صرفه‌جویی)**.
- به‌روزرسانی `.env.example`، `render.yaml`، `README.md`، `metadata.json` و `name-branding.md` (همگام‌سازی نسخه کش `resipro-v19-cache`).

### ۳. بهبود موتورهای هوش مصنوعی، تحلیل، کُدینگ ذهنی و رابط کاربری
- تکمیل timeout، مدیریت خطای دقیق‌تر، جداسازی صحیح JSON، تقویت نرمال‌سازی فارسی/عربی و جلوگیری از دستکاری تاریخچه در `lib/ai-question-engine.js` و `lib/mnemonic-engine.js`.
- دقیق‌ترکردن محاسبه پنجره ۷/۱۴ روزه، حذف دوباره‌شماری سوالات سفید و مقاوم‌سازی تقسیم جملات در `lib/analytics-engine.js`.
- بهبود دسترس‌پذیری (`aria-*`, مدیریت فوکوس، کیبورد)، اضافه کردن متادیتای SEO/OG و `<noscript>`، حذف رمز پیش‌فرض تست از ظاهر کلاینت، بهبود کنتراست تم تاریک/AMOLED و سازگاری با safe-area آیفون در `public/`.
- ارتقای `CACHE_NAME` در `public/sw.js` به `resipro-v19-cache`.

---

## نتایج راستی‌آزمایی نهایی (Verification)
- **`npm run build`**: **PASS**
- **`npm run lint`**: **PASS**
- **`npm test`**: **۶۰/۶۰ تست پاس شده (۰ خطا)**
  - `db/pool.test.js`: 4/4
  - `lib/ai-question-engine.test.js`: 14/14
  - `lib/analytics-engine.test.js`: 10/10
  - `lib/mnemonic-engine.test.js`: 9/9
  - `lib/server-runtime.test.js`: 7/7
  - `tests/icons.test.js`: 3/3
  - `tests/question-importer.test.js`: 7/7
  - `tests/syllabus-engine.test.js`: 6/6
- **بررسی ایستا**:
  - `0` اسکریپت درون‌خطی در `public/index.html`، `0` صفت `on*=` در HTML، `0` ارجاع به `fonts.googleapis`/`fonts.gstatic`، `0` بلوک خالی `catch {}` در `server.js`.
  - تمامی `31/31` دارایی لیست‌شده در `public/sw.js` (`STATIC_ASSETS`) روی دیسک موجودند.
  - توازن آکولادهای `public/styles.css` تایید شد (`end=0, min=0`).
- **تست دود زنده سرور (Live Smoke Test روی PGlite)**:
  - `GET /api/health` → `200` (`ok: true`, `dbMode: "pglite"`, `paymentMode: "sandbox"`)
  - `GET /` → `200` به همراه هدر CSP، متادیتای OG/description و `<noscript>`
  - `GET /assets/fonts/vazirmatn-arabic.woff2` → `200` (`immutable`, `font/woff2`)
  - `GET /assets/visuals/lineart-hero.jpg` → `200` (`max-age=86400`, `69,418 B`)
  - JSON خراب در `POST /api/auth/login` → `400` JSON؛ بدنه `600 KB` → `413` JSON
  - بدنه `600 KB` روی `/api/admin/questions/bulk` و `/api/mnemonic/transcribe-audio` (بدون احراز هویت) → `401` JSON (تایید مسیر پارسر `10mb`)
  - چرخه کامل ثبت‌نام ← کد تخفیف `RESI54` ← `initiate` ← `sandbox-complete` → `200`, `isVip: true` و افزایش `coupons.used_count` از `0` به `1`
  - `POST /api/quiz/submit-exam` با شناسه تکراری و مقادیر `""`/`false` → Deduplication و امتیازدهی دقیق به‌عنوان **سفید/نزده**
  - `GET /api/questions?search=%25_%25` → فرار صحیح کاراکترهای wildcard (`total: 0`)
  - خروج تمیز با `SIGTERM` (`code: 0`, `44ms`)

---

## تنظیمات عمداً حفظ‌شده (Intentionally Preserved)
- `PAYMENT_MODE: sandbox` در `render.yaml` دست‌نخورده باقی مانده است تا درگاه واقعی توسط مالک پروژه به‌عنوان آخرین گام راه‌اندازی فعال شود.
- `security: loose` در `.github/workflows/deploy-ftp.yml` برای سازگاری با عدم تطابق نام گواهی TLS در هاست اشتراکی cPanel حفظ شده است (در صورت استفاده از hostname اصلی گواهی سرور، قابل تغییر به `strict` است).

---

## چک‌لیست نهایی انتشار روی cPanel
1. در **Setup Node.js App** نسخه Node.js را روی **20+**، فایل شروع را روی `loader.cjs` و حالت اجرا را روی `production` قرار دهید.
2. متغیرهای محیطی الزامی را در cPanel یا فایل `.env` سرور تنظیم کنید: `NODE_ENV=production`، `DATABASE_URL` دائمی، `JWT_SECRET` تصادفی ≥ ۳۲ بایت، `ADMIN_PHONES` + `ADMIN_DEFAULT_PASSWORD` (یا `ADMIN_MASTER_CODE`)، `ENABLE_DEMO_ACCOUNTS=false` و `CORS_ORIGIN`.
3. هر زمان `package.json` یا `package-lock.json` تغییر کرد، در cPanel روی **Run NPM Install** بزنید (یا از SSH دستور `npm ci --omit=dev` را اجرا کنید) تا `node_modules` و `/vendor/three` به‌روز شوند.
4. بانک کامل سوالات و درسنامه‌های هر ۱۷ درس را از طریق پنل ادمین (آپلود گروهی CSV/JSON) بارگذاری کنید.
5. **آخرین گام پیش از فروش:** `BASE_URL` را روی آدرس `https://` نهایی، مرچنت‌کد واقعی (`ZIBAL_MERCHANT` یا `ZARINPAL_MERCHANT`) را ست کرده و `PAYMENT_MODE` را از `sandbox` به `zibal` یا `zarinpal` تغییر دهید.
6. پس از ری‌استارت Passenger، سلامت `/api/health` (`ok: true`, `dbMode: "postgres"`) و خط‌نبودن در لاگ را بررسی کنید.

### یادداشت غیرمسدودکننده
- در `GET /api/admin/overview` (`server.js`)، خروجی `coupons` فعلاً فیلدهای جدید (`usedCount`, `maxUses`, `expiresAt`, `perUserLimit`) را به پنل ادمین برنمی‌گرداند؛ منطق ذخیره و اعمال محدودیت‌ها در دیتابیس و API پرداخت کاملاً فعال است و نمایش آن‌ها در UI می‌تواند در نسخه بعدی اضافه شود.
