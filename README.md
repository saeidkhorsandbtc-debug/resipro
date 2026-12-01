# رزیدنت‌پرو ۵۴ — نسخه ۲.۰ (PostgreSQL + پشتیبانی ۵۰۰۰+ سوال)

نسخه ۲.۰ به‌طور کامل برای مقیاس **۵,۰۰۰+ سوال**، هوش مصنوعی بالینی و دیپلوی پایدار و امن روی **Render (با پشتیبانی از `render.yaml` Blueprint) + PostgreSQL رایگان (Neon / Supabase / Render Postgres)** بازنویسی و سخت‌سازی شده است.

---

## مهم‌ترین قابلیت‌ها و تغییرات نسخه ۲.۰

- **دیتابیس دائمی PostgreSQL + حالت توسعه داخلی (PGlite):**
  - جایگزینی کامل فایل‌های محلی با جداول نرمال‌سازی‌شده و ایندکس‌گذاری‌شده PostgreSQL (از جمله ایندکس‌های `pg_trgm` در PostgreSQL واقعی).
  - در محیط توسعه (`NODE_ENV=development`) اگر `DATABASE_URL` خالی باشد، دیتابیس داخلی در-حافظه (**PGlite**) بدون نیاز به نصب Postgres اجرا می‌شود.
  - در محیط Production (`NODE_ENV=production` روی Render)، اتصال به PostgreSQL واقعی (`DATABASE_URL`) **الزامی** است و قابلیت تلاش مجدد (تا ۳ بار) هنگام بوت سرور پیاده‌سازی شده است.
- **معماری آماده ۵,۰۰۰+ سوال:**
  - سبک‌سازی `/api/bootstrap` و صفحه‌بندی، جستجو و فیلتر سروری در مرکز تست و پنل مدیریت
  - ساخت آزمون هوشمند و شبیه‌ساز وزنی ۲۰۰ سوالی در سرور (`/api/quiz/generate`)
  - ایمپورت تکه‌بندی‌شده فایل **JSON و CSV** (بسته‌های ۱۰۰تایی، تشخیص هدرهای بدون حساسیت به حروف کوچک/بزرگ، حذف خودکار سوالات تکراری با `stem_hash` و گزارش دقیق خطای سطرها)
- **امنیت، پرداخت و سخت‌سازی Production:**
  - پیاده‌سازی امن و قفل تراکنش (`FOR UPDATE` + ایندکس یکتا) روی درگاه‌های **زیبال** و **زرین‌پال**
  - پشتیبانی از کد تخفیف **۱۰۰٪**، سقف استفاده (`max_uses`) و ثبت استفاده هر کاربر
  - اجباری‌شدن `JWT_SECRET` در Production، حذف رمزهای پیش‌فرض ادمین/دمو در Production، محدودیت نرخ درخواست (Rate Limiting)، تنظیم `CORS_ORIGIN` و هدرهای امنیتی Helmet CSP
  - مسیر بررسی سلامت سرویس روی `GET /api/health` برای Health Check خودکار Render
- **موتور آزمون، FSRS و دستیار هوشمند AI:**
  - ثبت یکجای پاسخ‌برگ در پایان آزمون شبیه‌ساز (تفکیک سوالات نزده و پاسخ‌داده‌شده) و تایمر دقیق بدون دریفت
  - کارت‌های مرور هوشمند FSRS (دوباره / سخت / مسلط)، کپسول‌های مطالعاتی، تحلیل ۷روزه به وقت تهران (`Asia/Tehran`) و ادغام خودکار پیشرفت مهمان (شامل یادداشت‌ها و هایلایت‌ها) پس از ورود
  - استاد هوشمند، تولید سوال و کپسول مطالعاتی با **Gemini API** (پیش‌فرض `gemini-4-hydrogen`) یا API دستی سازگار با OpenAI، همراه با سهمیه روزانه و بازگشت سهمیه در خطاهای سرور

---

## راهنمای دیپلوی روی Render

پیش‌نیاز: **Node.js `>=18.0.0`** و یک دیتابیس PostgreSQL (پیشنهاد رایگان: [Neon.tech](https://neon.tech) یا Supabase).

### گام ۱: ساخت دیتابیس PostgreSQL (مثلاً در Neon.tech)
1. در [neon.tech](https://neon.tech) یک پروژه رایگان بسازید.
2. رشته اتصال **Connection String** با فرمت `postgresql://...` را کپی کنید.

### گام ۲: دیپلوی روی Render.com (دو روش)

#### روش الف (پیشنهادی): دیپلوی خودکار با Blueprint (`render.yaml`)
این مخزن دارای فایل [render.yaml](render.yaml) است که تنظیمات زیر را به‌صورت خودکار انجام می‌دهد:
- **Runtime:** `node` (Plan: `free`)
- **Build Command:** `npm install`
- **Start Command:** `npm start`
- **Health Check Path:** `/api/health`
- **تولید خودکار `JWT_SECRET`** و تنظیم پیش‌فرض `NODE_ENV=production`، `PG_SSL=true`، `PAYMENT_MODE=sandbox` و `GEMINI_MODEL=gemini-4-hydrogen`

مراحل:
1. کد را روی ریپوزیتوری **GitHub** خود Push کنید.
2. در داشبورد Render وارد **New + -> Blueprint** شوید و ریپوزیتوری را انتخاب کنید.
3. هنگام ساخت Blueprint، مقادیر متغیرهای محیطیِ خواسته‌شده (`DATABASE_URL`، `BASE_URL`، `ADMIN_PHONES` و ...) را وارد کنید.

#### روش ب: ساخت دستی Web Service
1. در Render روی **New + -> Web Service** کلیک کرده و ریپوی GitHub را متصل کنید.
2. مقادیر زیر را تنظیم کنید:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
3. متغیرهای محیطی جدول زیر را در بخش **Environment** وارد کنید.

---

## جدول متغیرهای محیطی (Environment Variables) برای Render

| متغیر | وضعیت در Production | مقدار نمونه / پیش‌فرض | توضیحات |
| :--- | :---: | :--- | :--- |
| `NODE_ENV` | الزامی | `production` | حالت اجرایی تولید (غیرفعال‌سازی حساب‌های آزمایشی و اعتبارسنجی سخت‌گیرانه) |
| `DATABASE_URL` | **الزامی** | `postgresql://...` | رشته اتصال PostgreSQL (در Production فالبک به PGlite غیرفعال است) |
| `PG_SSL` | توصیه‌شده | `true` | فعال‌سازی SSL برای دیتابیس (برای `neon.tech`، `supabase.co` و `render.com` خودکار هم تشخیص داده می‌شود) |
| `PG_POOL_MAX` | اختیاری | `10` | حداکثر تعداد کانکشن‌های هم‌زمان Pool دیتابیس |
| `JWT_SECRET` | **الزامی** | رشته تصادفی ≥ ۳۲ کاراکتر | کلید امضای توکن‌ها؛ در `render.yaml` خودکار ساخته می‌شود. بدون آن سرور در Production اجرا نمی‌شود |
| `BASE_URL` | **الزامی** | `https://your-app.onrender.com` | آدرس عمومی سرویس روی Render (برای لینک بازگشت درگاه پرداخت، HTTPS CSP و CORS) |
| `CORS_ORIGIN` | اختیاری | `https://your-domain.com` | دامنه‌های مجاز اضافی با ویرگول جدا شوند (مبدا `BASE_URL` به‌طور خودکار مجاز است) |
| `ADMIN_PHONES` | توصیه‌شده | `0912xxxxxxx` | شماره موبایل ادمین اولیه (در Production بدون این مقدار و رمز زیر، ادمین پیش‌فرض ساخته نمی‌شود) |
| `ADMIN_DEFAULT_PASSWORD` | توصیه‌شده | رمز قوی دلخواه | رمز عبور حساب ادمین اولیه برای `ADMIN_PHONES` |
| `ADMIN_MASTER_CODE` | توصیه‌شده | کد اختصاصی دلخواه | کد مستر برای ارتقا یا فعال‌سازی پنل مدیریت از داخل برنامه |
| `ENABLE_DEMO_ACCOUNTS` | اختیاری | `false` | در Production به‌صورت پیش‌فرض خاموش است؛ فقط برای تست با `true` فعال کنید |
| `PAYMENT_MODE` | الزامی | `sandbox` \| `zibal` \| `zarinpal` | حالت درگاه پرداخت (برای تست `sandbox`) |
| `ZIBAL_MERCHANT` | در حالت `zibal` | کلید مرچنت زیبال | مرچنت‌کد درگاه زیبال |
| `ZARINPAL_MERCHANT` | در حالت `zarinpal` | کلید مرچنت زرین‌پال | مرچنت‌کد درگاه زرین‌پال |
| `GEMINI_API_KEY` | اختیاری (برای AI) | کلید Google Gemini | فعال‌سازی استاد هوشمند و تولید سوال/کپسول با AI |
| `GEMINI_MODEL` | اختیاری | `gemini-4-hydrogen` | مدل پیش‌فرض Gemini (`gemini-4-hydrogen` یا `gemini-3.1-flash-lite`) |
| `CUSTOM_AI_API_KEY` | اختیاری | کلید API دستی | در صورت استفاده از سرویس OpenAI-compatible شخصی توسط ادمین |
| `CUSTOM_AI_BASE_URL` | اختیاری | `https://...` | آدرس HTTPS سرویس AI سفارشی |
| `CUSTOM_AI_MODEL` | اختیاری | نام مدل سفارشی | نام مدل برای API سفارشی |

> **نکته مهم درباره اولین اجرای Render:**
> 1. جداول دیتابیس و داده‌های پایه در اولین بوت به‌صورت خودکار ساخته می‌شوند (`db/schema.js`).
> 2. در محیط `production` رمزهای پیش‌فرض توسعه (`09120000000` / `admin1234` و کد `RESIPRO-ADMIN-54`) غیرفعال هستند؛ بنابراین پیش از اولین اجرا حتماً `ADMIN_PHONES` + `ADMIN_DEFAULT_PASSWORD` و/یا `ADMIN_MASTER_CODE` را تنظیم کنید.
> 3. پس از استقرار، سلامت سرویس از طریق `https://<your-app>.onrender.com/api/health` قابل بررسی است (`{"status":"ok","version":"2.0.0","db":"connected",...}`).

---

## اجرای محلی و تست (Local Development)

برای اجرا روی سیستم شخصی (با دیتابیس داخلی PGlite یا PostgreSQL محلی):

```bash
cp .env.example .env
npm install
npm start
```

بررسی کیفیت کد و اجرای تست‌ها:

```bash
npm run lint    # بررسی سینتکس تمام فایل‌های JS
npm run build   # بررسی بیلد فایل‌های سرور و ماژول‌ها
npm test        # اجرای تست‌های واحد و یکپارچه (node --test)
```

---

## فرمت ورود گروهی تا ۵,۰۰۰ سوال (CSV یا JSON)

در تب **پنل ادمین -> سوالات -> ورود گروهی (JSON / CSV)** می‌توانید فایل اکسل ذخیره‌شده با فرمت **CSV (UTF-8)** یا فایل **JSON** را مستقیماً آپلود کنید. سیستم به‌صورت خودکار فایل را در بسته‌های **۱۰۰تایی** ارسال کرده، سوالات تکراری را تشخیص و رد می‌کند و گزارش دقیق خطاها را نمایش می‌دهد.

ستون‌های CSV استاندارد:
`subjectId,subtopic,year,difficulty,reference,stem,opt0,opt1,opt2,opt3,correctIndex,explanation,trapNote,isVip,cycle54Tag,imageUrl`
