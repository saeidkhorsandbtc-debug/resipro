# رزیدنت‌پرو ۵۴ — نسخه ۲.۰ (PostgreSQL + پشتیبانی ۵۰۰۰+ سوال)

نسخه ۲.۰ برای مقیاس **۵,۰۰۰+ سوال** و دیپلوی پایدار روی **هاست cPanel (Phusion Passenger + GitHub Actions FTP)** و همچنین **Render + PostgreSQL (Neon / Supabase)** طراحی شده است.

---

## مهم‌ترین ویژگی‌ها
- **دیتابیس دائمی PostgreSQL:** جداول نرمال‌سازی‌شده، ایندکس‌های جزئی یکتا روی پرداخت‌ها، محدودیت‌های `CHECK`، و مهاجرت غیرمخرب سرفصل دوره ۵۴ (`public/assets/syllabus/syllabus_cycle54.json`).
  - در محیط توسعه (وقتی `DATABASE_URL` خالی و `NODE_ENV !== 'production'` باشد)، از **PGlite** داخلی در حافظه استفاده می‌شود.
  - در محیط پروداکشن (`NODE_ENV=production`) یا وقتی `DATABASE_URL` تنظیم شده باشد، سرور در صورت قطع دیتابیس با خطای صریح **Fail-Fast** متوقف می‌شود تا هیچ داده‌ای در حافظه موقت از بین نرود.
- **معماری آماده ۵,۰۰۰+ سوال:**
  - سبک‌سازی کامل `/api/bootstrap` و صفحه‌بندی/جستجوی سروری در مرکز تست و پنل مدیریت
  - ساخت آزمون هوشمند و شبیه‌ساز وزنی ۲۰۰ سوالی در سرور (`/api/quiz/generate`)
  - ایمپورت تکه‌بندی‌شده **JSON / CSV** (بسته‌های ۲۵۰تایی با حذف تکراری با `stem_hash`)
- **امنیت، پرداخت و فونت‌های Self-Hosted:**
  - Callbackهای مقاوم زرین‌پال و زیبال با Idempotency، Rate Limiting، کد تخفیف با سقف استفاده/انقضا/سقف به ازای کاربر
  - احراز هویت `JWT` (`HS256`، حداقل ۳۲ بایت در پروداکشن) + `bcrypt` غیرمسدودکننده
  - CSP سخت‌گیرانه Helmet و فونت/آیکون کاملاً داخلی (`public/assets/fonts/` + `public/fonts.css`) بدون وابستگی به CDN خارجی

---

## راهنمای دیپلوی روی cPanel (Phusion Passenger + GitHub Actions FTP)

1. در cPanel بخش **Setup Node.js App** یک اپلیکیشن Node.js **20+** بسازید:
   - **Application startup file:** `loader.cjs`
   - **Application mode:** `production`
2. متغیرهای محیطی (بخش Environment Variables یا فایل `.env` در ریشه اپ) را تنظیم کنید (لیست کامل در ادامه و `.env.example`).
3. در GitHub ریپوزیتوری، Secrets زیر را برای ورک‌فلو `.github/workflows/deploy-ftp.yml` ست کنید:
   - `FTP_SERVER`، `FTP_USERNAME`، `FTP_PASSWORD`
4. ورک‌فلو پس از `npm ci`، `npm run build` و `npm test` فایل‌ها را آپلود کرده و `tmp/restart.txt` را برای ری‌استارت Phusion Passenger به‌روزرسانی می‌کند.
5. **مهم:** پوشه `node_modules` برای سرعت و سازگاری از آپلود FTP مستثنی است. هر زمان `package.json` یا `package-lock.json` تغییر کرد (از جمله پکیج `three` که از `/vendor/three` سرو می‌شود)، در cPanel روی **Run NPM Install** بزنید (یا از SSH دستور `npm ci --omit=dev` را اجرا کنید) و سپس اپ را Restart کنید.
   - نکته TLS: گزینه `security: loose` در `.github/workflows/deploy-ftp.yml` به‌خاطر عدم تطابق گواهی FTP در هاست‌های اشتراکی cPanel نگه داشته شده؛ در صورت استفاده از hostname اصلی گواهی سرور، می‌توانید آن را به `strict` تغییر دهید.

---

## راهنمای دیپلوی روی Render + PostgreSQL رایگان (Neon)

1. در [neon.tech](https://neon.tech) یک دیتابیس PostgreSQL بسازید و `DATABASE_URL` را کپی کنید.
2. سرویس را با `render.yaml` یا به‌صورت دستی متصل کنید (`Build: npm install` / `Start: npm start` / `Health Check: /api/health`).
3. متغیرهای محیطی زیر را مقداردهی کنید.

---

## متغیرهای محیطی (`.env.example`)

| متغیر | توضیح |
|---|---|
| `PORT` / `HOST` | پورت و هاست اجرا (پیش‌فرض `3000` / `0.0.0.0`؛ در Passenger خودکار) |
| `NODE_ENV` | `development` یا `production` |
| `TRUST_PROXY` | تنظیم `trust proxy` در Express (پیش‌فرض `1`) |
| `SKIP_SERVER_AUTOSTART` | مقدار `1` فقط برای import کردن `server.js` در تست‌ها |
| `DATABASE_URL` | رشته اتصال PostgreSQL (در پروداکشن الزامی) |
| `PG_SSL` | فعال/غیرفعال‌سازی SSL (`true` / `false`) |
| `PG_SSL_REJECT_UNAUTHORIZED` | پیش‌فرض `true`؛ فقط برای گواهی Self-Signed مقدار `false` |
| `PG_POOL_MAX` | حداکثر تعداد اتصال Pool (پیش‌فرض `10`، بازه `1..100`) |
| `JWT_SECRET` | کلید تصادفی امن (در پروداکشن حداقل ۳۲ بایت الزامی) |
| `ADMIN_MASTER_CODE` | کد مستر فعال‌سازی مدیریت |
| `ADMIN_PHONES` | شماره موبایل ادمین اولیه (جداشده با کاما) |
| `ADMIN_DEFAULT_PASSWORD` | رمز عبور حساب ادمین اولیه |
| `ENABLE_DEMO_ACCOUNTS` / `DEMO_USER_PASSWORD` | فقط برای فعال‌سازی اختیاری کاربر تست (در پروداکشن `false`) |
| `CORS_ORIGIN` | دامنه‌های مجاز CORS (جداشده با کاما) |
| `PAYMENT_MODE` | `sandbox` \| `zibal` \| `zarinpal` |
| `BASE_URL` | آدرس کامل HTTPS سایت (برای درگاه‌های زنده `zibal`/`zarinpal` الزامی) |
| `ZIBAL_MERCHANT` / `ZARINPAL_MERCHANT` | مرچنت‌کد درگاه پرداخت |
| `ZARINPAL_SANDBOX` | مقدار `true` فقط برای تست سندباکس زرین‌پال |
| `GEMINI_API_KEY` | کلید API Gemini برای موتور هوش مصنوعی داخلی |
| `GEMINI_MODEL` | مدل مجاز Gemini (`gemini-4-hydrogen` یا `gemini-3.1-flash-lite`) |
| `GEMINI_PROXY_URL` / `GEMINI_PROXY_SECRET` | پروکسی HTTPS اختیاری برای فراخوانی Gemini |
| `CUSTOM_AI_API_KEY` / `CUSTOM_AI_BASE_URL` / `CUSTOM_AI_MODEL` | تنظیمات اختیاری API سازگار با OpenAI |

---

## چک‌لیست نهایی قبل از فروش عمومی (Launch Checklist)
1. تنظیم `NODE_ENV=production`، `DATABASE_URL` دائمی، و `JWT_SECRET` تصادفی ≥ ۳۲ بایت.
2. تنظیم `ADMIN_PHONES` + `ADMIN_DEFAULT_PASSWORD` (یا `ADMIN_MASTER_CODE`) و `ENABLE_DEMO_ACCOUNTS=false`.
3. بارگذاری بانک کامل سوالات و درسنامه‌ها برای هر ۱۷ درس از پنل ادمین (داده seed اولیه فقط نمونه پایه است).
4. تنظیم `BASE_URL=https://your-domain.ir`، واردکردن مرچنت‌کد واقعی، و تغییر `PAYMENT_MODE` از `sandbox` به `zibal` یا `zarinpal` در آخرین مرحله راه‌اندازی.
5. اجرای `npm test` و بررسی `/api/health` (`db: "connected"`, `dbMode: "postgres"`).

---

## فرمت ورود گروهی تا ۵,۰۰۰ سوال (CSV یا JSON)
در تب **پنل ادمین -> سوالات -> ورود گروهی (JSON / CSV)** می‌توانید فایل اکسل ذخیره‌شده با فرمت **CSV (UTF-8)** یا فایل **JSON** را آپلود کنید. ستون‌های CSV استاندارد:
`subjectId,subtopic,year,difficulty,reference,stem,opt0,opt1,opt2,opt3,correctIndex,explanation,trapNote,isVip,cycle54Tag,imageUrl`
