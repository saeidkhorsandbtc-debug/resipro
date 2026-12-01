require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const crypto = require('crypto');

const { query, withTransaction } = require('./db/pool');
const { initDatabase, getTehranDateString } = require('./db/schema');
const { computeStemHash } = require('./data/seed');
const {
  MINDMAPS,
  CAPSULES,
  RESIDENCY_STAGE_BLUEPRINTS,
  PREINTERN_STAGE_BLUEPRINTS
} = require('./data/features-seed');
const {
  buildStudyAssistantReport,
  summarizeDailyReport,
  normalizeExplanationHighlights,
  toggleExplanationHighlight
} = require('./lib/analytics-engine');
const { analyzeQuestionsBatch } = require('./public/question-importer');
const {
  ALLOWED_AUTO_MODELS,
  validateSafeHttpsUrl,
  sanitizeAiConfig,
  getAiRuntimeStatus,
  generateTextWithAi,
  generateAlignedQuestions,
  testAiConnection,
  sanitizeConceptId,
  normalizeStudyCapsulePayload,
  generateStudyCapsule
} = require('./lib/ai-question-engine');

const app = express();
app.set('trust proxy', 1);

const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ENV_JWT_SECRET = String(process.env.JWT_SECRET || '').trim();
if (IS_PROD && !ENV_JWT_SECRET) {
  console.error('❌ FATAL: JWT_SECRET environment variable must be set in production.');
  process.exit(1);
}
if (IS_PROD && ENV_JWT_SECRET.length < 32) {
  console.warn('⚠️ WARNING: JWT_SECRET in production should be at least 32 characters long.');
}
const JWT_SECRET = ENV_JWT_SECRET || 'resipro-v2-dev-secret-key';
const PAYMENT_MODE = (process.env.PAYMENT_MODE || 'sandbox').toLowerCase();
const DEMO_MODE = process.env.ENABLE_DEMO_ACCOUNTS === 'true' || !IS_PROD;

// ================= Helpers =================
function normalizePhone(phone) {
  if (!phone) return '';
  const fa = '۰۱۲۳۴۵۶۷۸۹';
  const ar = '٠١٢٣٤٥٦٧٨٩';
  return String(phone)
    .replace(/[۰-۹]/g, d => fa.indexOf(d))
    .replace(/[٠-٩]/g, d => ar.indexOf(d))
    .replace(/\s+/g, '')
    .trim();
}

function getTehranYesterdayString() {
  const d = new Date(Date.now() - 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(d);
}

function isUserVip(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (!user.vip_until) return false;
  return new Date(user.vip_until).getTime() > Date.now();
}

function sanitizeUser(user) {
  if (!user) return null;
  const vip = isUserVip(user);
  const vipDaysLeft = vip && user.vip_until
    ? Math.max(0, Math.ceil((new Date(user.vip_until).getTime() - Date.now()) / 86400000))
    : 0;
  return {
    id: user.id,
    name: user.name,
    phone: user.phone,
    role: user.role,
    isAdmin: user.role === 'admin',
    isVip: vip,
    vipUntil: user.vip_until,
    vipDaysLeft,
    streak: user.streak || 1,
    xp: user.xp || 0,
    createdAt: user.created_at
  };
}

function signToken(user) {
  return jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: '30d' });
}

function sanitizeImageUrl(url) {
  if (!url) return null;
  const s = String(url).trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s) || s.startsWith('/')) return s.slice(0, 1000);
  return null;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function updateStreakIfNeeded(user, client = null) {
  const today = getTehranDateString();
  if (user.last_active_date === today) return user;
  const yesterday = getTehranYesterdayString();
  const nextStreak = user.last_active_date === yesterday ? (user.streak || 1) + 1 : 1;
  const exec = client ? client.query.bind(client) : query;
  await exec(
    `UPDATE users SET streak = $1, last_active_date = $2 WHERE id = $3`,
    [nextStreak, today, user.id]
  );
  user.streak = nextStreak;
  user.last_active_date = today;
  return user;
}

function computeNextFsrs(prev, isCorrect, rating) {
  const prevBox = prev?.fsrs_box || 0;
  const prevReps = prev?.fsrs_reps || 0;
  let lapses = prev?.fsrs_lapses || 0;
  let nextBox = prevBox;
  let intervalDays = 1;

  if (!isCorrect || rating === 'again') {
    nextBox = 1;
    intervalDays = 0.5;
    lapses += 1;
  } else if (rating === 'hard') {
    nextBox = Math.max(1, prevBox);
    intervalDays = 1;
  } else {
    nextBox = Math.min(6, prevBox + 1);
    const intervals = [0, 1, 3, 7, 14, 30, 60];
    intervalDays = intervals[nextBox] || 30;
  }

  return {
    box: nextBox,
    reps: prevReps + 1,
    lapses,
    nextReviewAt: new Date(Date.now() + intervalDays * 86400000).toISOString()
  };
}

async function recordDailyActivity(exec, { userId, subjectId, tests = 0, correct = 0, wrong = 0, blank = 0, studySeconds = 0 }) {
  if (!userId || !subjectId) return;
  const today = getTehranDateString();
  await exec(`
    INSERT INTO user_daily_activity (user_id, activity_date, subject_id, tests_count, correct_count, wrong_count, blank_count, study_seconds)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    ON CONFLICT (user_id, activity_date, subject_id) DO UPDATE SET
      tests_count = user_daily_activity.tests_count + EXCLUDED.tests_count,
      correct_count = user_daily_activity.correct_count + EXCLUDED.correct_count,
      wrong_count = user_daily_activity.wrong_count + EXCLUDED.wrong_count,
      blank_count = user_daily_activity.blank_count + EXCLUDED.blank_count,
      study_seconds = user_daily_activity.study_seconds + EXCLUDED.study_seconds
  `, [userId, today, subjectId, tests, correct, wrong, blank, studySeconds]);
}

function formatQuestionForClient(row, { includeSolution = false, isVipUser = false } = {}) {
  const locked = Boolean(row.is_vip && !isVipUser);
  const base = {
    id: row.id,
    subjectId: row.subject_id,
    subtopic: row.subtopic,
    year: row.year,
    difficulty: row.difficulty,
    isVip: Boolean(row.is_vip),
    locked,
    cycle54Tag: Boolean(row.cycle54_tag),
    reference: row.reference,
    stem: row.stem,
    options: Array.isArray(row.options) ? row.options : [],
    imageUrl: row.image_url || null,
    isBookmarked: Boolean(row.is_bookmarked),
    isDoubtful: Boolean(row.is_doubtful),
    isBlank: Boolean(row.is_blank),
    personalNote: row.personal_note || '',
    explanationHighlights: normalizeExplanationHighlights(row.explanation_highlights)
  };
  if (includeSolution) {
    base.correctIndex = Number(row.correct_index);
    base.explanation = locked
      ? 'پاسخ تشریحی رفرنس‌دار، کادر تله طراح و تحلیل استاد هوشمند مخصوص کاربران اشتراک ویژه (VIP) است.'
      : (row.explanation || '');
    base.trapNote = locked ? null : (row.trap_note || null);
  }
  return base;
}

async function getUserStats(userId) {
  if (!userId) return null;
  const { rows } = await query(`
    SELECT
      COUNT(*) FILTER (WHERE p.answered_at IS NOT NULL)::int AS total_answered,
      COUNT(*) FILTER (WHERE p.is_correct = TRUE)::int AS correct_count,
      COUNT(*) FILTER (WHERE p.is_correct = FALSE)::int AS wrong_count,
      COUNT(*) FILTER (WHERE p.is_blank = TRUE)::int AS blank_count,
      COUNT(*) FILTER (WHERE p.is_doubtful = TRUE)::int AS doubtful_count,
      COUNT(*) FILTER (WHERE p.is_bookmarked = TRUE)::int AS bookmarked_count,
      COUNT(*) FILTER (WHERE p.answered_at IS NOT NULL AND q.difficulty = 'hard')::int AS hard_answered_count,
      COUNT(*) FILTER (WHERE COALESCE(LENGTH(TRIM(p.personal_note)), 0) > 0)::int AS notes_count,
      COUNT(*) FILTER (WHERE (p.next_review_at IS NOT NULL AND p.next_review_at <= NOW()) OR (p.answered_at IS NOT NULL AND p.fsrs_box <= 1))::int AS due_review_count
    FROM user_question_progress p
    JOIN questions q ON q.id = p.question_id
    WHERE p.user_id = $1 AND q.status = 'published'
  `, [userId]);

  const r = rows[0] || {};
  const total = r.total_answered || 0;
  const correct = r.correct_count || 0;
  const wrong = r.wrong_count || 0;
  const accuracy = total ? Math.round((correct / total) * 100) : 0;
  const rawPct = total ? ((correct * 3 - wrong) / (total * 3)) : 0;
  const estimatedScore600 = Math.max(0, Math.round(rawPct * 600));

  return {
    totalAnswered: total,
    correctCount: correct,
    wrongCount: wrong,
    blankCount: r.blank_count || 0,
    doubtfulCount: r.doubtful_count || 0,
    bookmarkedCount: r.bookmarked_count || 0,
    hardAnsweredCount: r.hard_answered_count || 0,
    notesCount: r.notes_count || 0,
    dueReviewCount: r.due_review_count || 0,
    accuracy,
    estimatedScore600
  };
}

// ================= Middleware =================
const allowedCorsOrigins = new Set();
const rawCorsOrigin = String(process.env.CORS_ORIGIN || '').trim();
const allowWildcardCors = rawCorsOrigin === '*';
if (rawCorsOrigin && !allowWildcardCors) {
  for (const entry of rawCorsOrigin.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    try { allowedCorsOrigins.add(new URL(trimmed).origin); }
    catch { allowedCorsOrigins.add(trimmed.replace(/\/+$/, '')); }
  }
}
if (process.env.BASE_URL) {
  try { allowedCorsOrigins.add(new URL(process.env.BASE_URL).origin); } catch {}
}
if (IS_PROD && allowWildcardCors) {
  console.warn('⚠️ CORS_ORIGIN=* در محیط production توصیه نمی‌شود.');
}

const useUpgradeInsecure = IS_PROD && String(process.env.BASE_URL || '').trim().startsWith('https://');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'self'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      upgradeInsecureRequests: useUpgradeInsecure ? [] : null
    }
  },
  crossOriginEmbedderPolicy: false
}));
app.use(compression());
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowWildcardCors) return callback(null, true);
    if (allowedCorsOrigins.size > 0) {
      return callback(null, allowedCorsOrigins.has(origin));
    }
    return callback(null, !IS_PROD);
  }
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (
      filePath.endsWith('sw.js') ||
      filePath.endsWith('.html') ||
      filePath.endsWith('.js') ||
      filePath.endsWith('.css') ||
      filePath.endsWith('manifest.json')
    ) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
  }
}));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'تعداد تلاش‌های احراز هویت بیش از حد مجاز است. لطفاً ۱۵ دقیقه دیگر تلاش کنید.' }
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'تعداد درخواست‌های استاد هوشمند در دقیقه به سقف رسید. کمی صبر کنید.' }
});

const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'درخواست‌های پرداخت/تخفیف بیش از حد مجاز است.' }
});

async function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  req.tokenExpired = false;
  if (!token) {
    req.user = null;
    return next();
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const { rows } = await query('SELECT * FROM users WHERE id = $1', [payload.id]);
    if (rows[0]) {
      req.user = rows[0];
    } else {
      req.user = null;
      req.tokenExpired = true;
    }
  } catch {
    req.user = null;
    req.tokenExpired = true;
  }
  next();
}

function requireAuth(req, res, next) {
  optionalAuth(req, res, () => {
    if (!req.user) {
      return res.status(401).json({
        error: 'لطفاً ابتدا وارد حساب کاربری خود شوید.',
        tokenExpired: req.tokenExpired
      });
    }
    next();
  });
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: 'دسترسی غیرمجاز! این بخش فقط برای مدیران سیستم باز است.' });
    }
    next();
  });
}

// ================= Health Check =================
app.get('/api/health', async (req, res) => {
  try {
    await query('SELECT 1');
    res.json({ status: 'ok', version: '2.0.0', db: 'connected', paymentMode: PAYMENT_MODE });
  } catch (err) {
    res.status(503).json({ status: 'error', db: 'disconnected', message: err.message });
  }
});

// ================= Auth Routes =================
app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const phone = normalizePhone(req.body.phone);
    const password = String(req.body.password || '');
    const adminCode = String(req.body.adminCode || '').trim();

    if (!name || name.length < 2 || name.length > 80) {
      return res.status(400).json({ error: 'نام و نام خانوادگی معتبر وارد کنید.' });
    }
    if (!/^09\d{9}$/.test(phone)) {
      return res.status(400).json({ error: 'شماره موبایل باید ۱۱ رقم و با ۰۹ شروع شود.' });
    }
    if (password.length < 6 || password.length > 100) {
      return res.status(400).json({ error: 'رمز عبور باید بین ۶ تا ۱۰۰ کاراکتر باشد.' });
    }

    const result = await withTransaction(async (client) => {
      const existing = await client.query('SELECT id FROM users WHERE phone = $1', [phone]);
      if (existing.rows.length > 0) {
        const err = new Error('این شماره موبایل قبلاً ثبت شده است. لطفاً وارد شوید.');
        err.status = 409;
        throw err;
      }

      let role = 'user';
      let adminGrantedByCode = false;

      if (adminCode) {
        const codeRes = await client.query(
          `UPDATE admin_codes SET used_count = used_count + 1
           WHERE code = $1 AND active = TRUE AND used_count < max_uses
           RETURNING code`,
          [adminCode]
        );
        if (codeRes.rows.length === 0) {
          const err = new Error('کد فعال‌سازی ادمین نامعتبر یا منقضی شده است.');
          err.status = 400;
          throw err;
        }
        role = 'admin';
        adminGrantedByCode = true;
      }

      const id = 'u-' + crypto.randomBytes(6).toString('hex');
      const passwordHash = bcrypt.hashSync(password, 10);
      const vipUntil = role === 'admin' ? new Date(Date.now() + 365 * 86400000).toISOString() : null;
      const today = getTehranDateString();

      const { rows } = await client.query(
        `INSERT INTO users (id, name, phone, password_hash, role, vip_until, streak, last_active_date, xp)
         VALUES ($1,$2,$3,$4,$5,$6,1,$7,50)
         RETURNING *`,
        [id, name, phone, passwordHash, role, vipUntil, today]
      );
      return { user: rows[0], adminGrantedByCode };
    });

    const token = signToken(result.user);
    res.status(201).json({
      token,
      user: sanitizeUser(result.user),
      adminGrantedByCode: result.adminGrantedByCode,
      message: result.user.role === 'admin'
        ? 'حساب شما با دسترسی مدیریت (Admin) فعال شد!'
        : 'ثبت‌نام با موفقیت انجام شد!'
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'خطا در ثبت‌نام.' });
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const phone = normalizePhone(req.body.phone);
    const password = String(req.body.password || '');

    const { rows } = await query('SELECT * FROM users WHERE phone = $1', [phone]);
    const user = rows[0];
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).json({ error: 'شماره موبایل یا رمز عبور نادرست است.' });
    }

    await updateStreakIfNeeded(user);
    const token = signToken(user);
    res.json({
      token,
      user: sanitizeUser(user),
      message: user.role === 'admin'
        ? 'خوش آمدید! قابلیت‌های پنل مدیریت برای شما فعال است.'
        : 'ورود با موفقیت انجام شد.'
    });
  } catch (err) {
    res.status(500).json({ error: 'خطا در ورود به سیستم.' });
  }
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    await updateStreakIfNeeded(req.user);
    const userStats = await getUserStats(req.user.id);
    res.json({ user: sanitizeUser(req.user), userStats });
  } catch {
    res.status(500).json({ error: 'خطا در دریافت اطلاعات کاربر.' });
  }
});

app.post('/api/auth/unlock-admin', authLimiter, requireAuth, async (req, res) => {
  try {
    const code = String(req.body.code || '').trim();
    if (!code) return res.status(400).json({ error: 'لطفاً کد فعال‌سازی مدیریت را وارد کنید.' });

    if (req.user.role === 'admin') {
      return res.json({
        token: signToken(req.user),
        user: sanitizeUser(req.user),
        message: 'حساب شما از قبل دارای دسترسی مدیریت است.'
      });
    }

    const updatedUser = await withTransaction(async (client) => {
      const codeRes = await client.query(
        `UPDATE admin_codes SET used_count = used_count + 1
         WHERE code = $1 AND active = TRUE AND used_count < max_uses
         RETURNING code`,
        [code]
      );
      if (codeRes.rows.length === 0) {
        const err = new Error('کد وارد شده نامعتبر یا ظرفیت استفاده از آن تکمیل شده است.');
        err.status = 403;
        throw err;
      }

      const nextVip = isUserVip(req.user)
        ? req.user.vip_until
        : new Date(Date.now() + 365 * 86400000).toISOString();

      const { rows } = await client.query(
        `UPDATE users SET role = 'admin', vip_until = $1 WHERE id = $2 RETURNING *`,
        [nextVip, req.user.id]
      );
      return rows[0];
    });

    res.json({
      token: signToken(updatedUser),
      user: sanitizeUser(updatedUser),
      message: 'کد تایید شد! پنل فرماندهی و مدیریت برای حساب شما باز شد.'
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'خطا در تایید کد.' });
  }
});

// ================= Lightweight Bootstrap (Scales to 5,000+ Questions) =================
app.get('/api/bootstrap', optionalAuth, async (req, res) => {
  try {
    const vip = isUserVip(req.user);
    if (req.user) await updateStreakIfNeeded(req.user);

    const [metaRes, subjRes, planRes, lessonRes, totalQRes, userStats] = await Promise.all([
      query(`SELECT value FROM app_meta WHERE key = 'main'`),
      query(`
        SELECT s.*,
          COALESCE(qagg.total_q, 0)::int AS available_questions,
          COALESCE(lagg.total_l, 0)::int AS available_lessons,
          COALESCE(uagg.solved_q, 0)::int AS solved_questions,
          COALESCE(uagg.correct_q, 0)::int AS correct_questions
        FROM subjects s
        LEFT JOIN (
          SELECT subject_id, COUNT(*) AS total_q FROM questions WHERE status = 'published' GROUP BY subject_id
        ) qagg ON qagg.subject_id = s.id
        LEFT JOIN (
          SELECT subject_id, COUNT(*) AS total_l FROM lessons GROUP BY subject_id
        ) lagg ON lagg.subject_id = s.id
        LEFT JOIN (
          SELECT q.subject_id,
            COUNT(*) FILTER (WHERE p.answered_at IS NOT NULL) AS solved_q,
            COUNT(*) FILTER (WHERE p.is_correct = TRUE) AS correct_q
          FROM user_question_progress p
          JOIN questions q ON q.id = p.question_id
          WHERE p.user_id = $1 AND q.status = 'published'
          GROUP BY q.subject_id
        ) uagg ON uagg.subject_id = s.id
        ORDER BY s.sort_order ASC
      `, [req.user ? req.user.id : '__guest__']),
      query(`SELECT * FROM plans ORDER BY sort_order ASC`),
      query(`
        SELECT id, subject_id, subtopic, title, read_minutes, cycle54_update, is_vip, reference, summary, linked_question_ids
        FROM lessons
        ORDER BY created_at DESC
      `),
      query(`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE cycle54_tag = TRUE)::int AS cycle54_count
        FROM questions WHERE status = 'published'
      `),
      getUserStats(req.user?.id)
    ]);

    const meta = metaRes.rows[0]?.value || { version: '2.0.0', examCycle: 54, examDate: '2027-05-06T08:00:00+03:30', appName: 'رزیدنت‌پرو ۵۴' };

    const subjects = subjRes.rows.map(s => ({
      id: s.id,
      name: s.name,
      en: s.en,
      count: s.exam_count,
      weight: s.weight,
      ref: s.ref,
      cycle54New: Boolean(s.cycle54_new),
      color: s.color,
      gradient: s.gradient,
      icon: s.icon,
      availableQuestions: s.available_questions,
      availableLessons: s.available_lessons,
      solvedQuestions: s.solved_questions,
      correctQuestions: s.correct_questions
    }));

    const plans = planRes.rows.map(p => ({
      id: p.id,
      title: p.title,
      subtitle: p.subtitle,
      days: p.days,
      price: p.price,
      oldPrice: p.old_price,
      badge: p.badge,
      popular: Boolean(p.popular),
      features: p.features || []
    }));

    const lessons = lessonRes.rows.map(l => ({
      id: l.id,
      subjectId: l.subject_id,
      subtopic: l.subtopic,
      title: l.title,
      readMinutes: l.read_minutes,
      cycle54Update: Boolean(l.cycle54_update),
      isVip: Boolean(l.is_vip),
      locked: Boolean(l.is_vip && !vip),
      reference: l.reference,
      summary: l.summary,
      linkedQuestionIds: l.linked_question_ids || []
    }));

    res.json({
      meta,
      paymentMode: PAYMENT_MODE,
      demoMode: DEMO_MODE,
      tokenExpired: req.tokenExpired,
      bankStats: {
        totalQuestions: totalQRes.rows[0]?.total || 0,
        cycle54Questions: totalQRes.rows[0]?.cycle54_count || 0,
        totalLessons: lessons.length
      },
      user: sanitizeUser(req.user),
      userStats,
      subjects,
      plans,
      lessons
    });
  } catch (err) {
    console.error('Bootstrap error:', err);
    res.status(500).json({ error: 'خطا در بارگذاری اطلاعات اولیه.' });
  }
});

// ================= Lesson Detail (Server-Side VIP Enforcement) =================
app.get('/api/lessons/:id', optionalAuth, async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM lessons WHERE id = $1', [req.params.id]);
    const l = rows[0];
    if (!l) return res.status(404).json({ error: 'درسنامه یافت نشد.' });

    const vip = isUserVip(req.user);
    if (l.is_vip && !vip) {
      return res.status(403).json({ error: 'این درسنامه ویژه کاربران اشتراک VIP است.', vipRequired: true });
    }

    let highlights = [];
    if (req.user) {
      const hRes = await query(
        'SELECT highlights FROM user_lesson_highlights WHERE user_id = $1 AND lesson_id = $2',
        [req.user.id, l.id]
      );
      highlights = hRes.rows[0]?.highlights || [];
    }

    res.json({
      lesson: {
        id: l.id,
        subjectId: l.subject_id,
        subtopic: l.subtopic,
        title: l.title,
        readMinutes: l.read_minutes,
        cycle54Update: Boolean(l.cycle54_update),
        isVip: Boolean(l.is_vip),
        locked: false,
        reference: l.reference,
        summary: l.summary,
        firstStep: l.first_step,
        bestTreatment: l.best_treatment,
        pearls: l.pearls || [],
        trap: l.trap,
        ddxTable: l.ddx_table || null,
        linkedQuestionIds: l.linked_question_ids || []
      },
      highlights
    });
  } catch (err) {
    res.status(500).json({ error: 'خطا در دریافت درسنامه.' });
  }
});

// ================= Paginated Question Bank Browser =================
app.get('/api/questions', optionalAuth, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(5, parseInt(req.query.limit, 10) || 20));
    const offset = (page - 1) * limit;
    const subjectId = req.query.subjectId && req.query.subjectId !== 'all' ? String(req.query.subjectId) : null;
    const search = String(req.query.search || '').trim();
    const cycle54 = req.query.cycle54 === 'true';
    const difficulty = ['easy', 'medium', 'hard'].includes(req.query.difficulty) ? req.query.difficulty : null;
    const statusFilter = String(req.query.statusFilter || 'all');
    const userId = req.user?.id || null;
    const vip = isUserVip(req.user);

    const conditions = [`q.status = 'published'`];
    const params = [userId || '__guest__'];
    let pIdx = 2;

    if (subjectId) {
      conditions.push(`q.subject_id = $${pIdx++}`);
      params.push(subjectId);
    }
    if (cycle54) {
      conditions.push(`q.cycle54_tag = TRUE`);
    }
    if (difficulty) {
      conditions.push(`q.difficulty = $${pIdx++}`);
      params.push(difficulty);
    }
    if (search) {
      conditions.push(`(q.stem ILIKE $${pIdx} OR q.subtopic ILIKE $${pIdx} OR q.reference ILIKE $${pIdx} OR q.year ILIKE $${pIdx})`);
      params.push(`%${search}%`);
      pIdx++;
    }
    if (userId) {
      if (statusFilter === 'unsolved') conditions.push(`p.answered_at IS NULL`);
      else if (statusFilter === 'wrong') conditions.push(`p.is_correct = FALSE`);
      else if (statusFilter === 'bookmarked') conditions.push(`p.is_bookmarked = TRUE`);
      else if (statusFilter === 'doubtful') conditions.push(`p.is_doubtful = TRUE`);
    }

    const whereSql = conditions.join(' AND ');

    const countRes = await query(`
      SELECT COUNT(*)::int AS total
      FROM questions q
      LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
      WHERE ${whereSql}
    `, params);

    const total = countRes.rows[0]?.total || 0;

    const listParams = [...params, limit, offset];
    const rowsRes = await query(`
      SELECT q.id, q.subject_id, q.subtopic, q.year, q.difficulty, q.is_vip, q.cycle54_tag,
             q.reference, q.stem, q.image_url,
             p.is_correct, p.answered_at, p.is_bookmarked, p.is_doubtful
      FROM questions q
      LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
      WHERE ${whereSql}
      ORDER BY q.created_at DESC, q.id ASC
      LIMIT $${pIdx} OFFSET $${pIdx + 1}
    `, listParams);

    const items = rowsRes.rows.map(r => ({
      id: r.id,
      subjectId: r.subject_id,
      subtopic: r.subtopic,
      year: r.year,
      difficulty: r.difficulty,
      isVip: Boolean(r.is_vip),
      locked: Boolean(r.is_vip && !vip),
      cycle54Tag: Boolean(r.cycle54_tag),
      reference: r.reference,
      stemPreview: r.stem.length > 150 ? r.stem.slice(0, 150) + '...' : r.stem,
      hasImage: Boolean(r.image_url),
      userStatus: r.answered_at ? (r.is_correct ? 'correct' : 'wrong') : 'unsolved',
      isBookmarked: Boolean(r.is_bookmarked),
      isDoubtful: Boolean(r.is_doubtful)
    }));

    res.json({
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      }
    });
  } catch (err) {
    console.error('Questions list error:', err);
    res.status(500).json({ error: 'خطا در دریافت لیست سوالات.' });
  }
});

function pickRandomItems(list, count) {
  const arr = [...list];
  const take = Math.min(Math.max(0, count), arr.length);
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(Math.random() * (arr.length - i));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, take);
}

function computeWeightedNationalQuotas(subjects, requestedCount) {
  if (!subjects.length || requestedCount <= 0) return [];
  const totalWeight = subjects.reduce((acc, s) => acc + Math.max(1, Number(s.exam_count || 1)), 0);
  const entries = subjects.map((s, idx) => {
    const exact = (Math.max(1, Number(s.exam_count || 1)) / totalWeight) * requestedCount;
    const floorVal = Math.floor(exact);
    return { id: s.id, idx, quota: floorVal, remainder: exact - floorVal };
  });
  let allocated = entries.reduce((acc, e) => acc + e.quota, 0);
  const byRem = [...entries].sort((a, b) => (b.remainder - a.remainder) || (a.idx - b.idx));
  let cursor = 0;
  while (allocated < requestedCount && byRem.length > 0) {
    byRem[cursor % byRem.length].quota += 1;
    allocated++;
    cursor++;
  }
  return entries.filter(e => e.quota > 0).map(e => ({ id: e.id, quota: e.quota }));
}

async function fetchQuestionsByIdsOrdered(userId, ids, pCols) {
  if (!ids || ids.length === 0) return [];
  const r = await query(`
    SELECT q.*, ${pCols}
    FROM questions q
    LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
    WHERE q.id = ANY($2::text[]) AND q.status = 'published'
  `, [userId, ids]);
  const byId = new Map(r.rows.map(row => [row.id, row]));
  return ids.map(id => byId.get(id)).filter(Boolean);
}

// ================= Server-Side Quiz Session Generator =================
app.post('/api/quiz/generate', optionalAuth, async (req, res) => {
  try {
    const mode = req.body.mode === 'exam' ? 'exam' : 'study';
    const source = String(req.body.source || 'smart');
    const subjectId = req.body.subjectId && req.body.subjectId !== 'all' ? String(req.body.subjectId) : null;
    const lessonId = req.body.lessonId ? String(req.body.lessonId) : null;
    const questionId = req.body.questionId ? String(req.body.questionId) : null;
    const questionIds = Array.isArray(req.body.questionIds) ? req.body.questionIds.slice(0, 200) : null;
    const onlyUnsolved = Boolean(req.body.onlyUnsolved);
    const search = typeof req.body.search === 'string' ? req.body.search.trim().slice(0, 120) : '';
    const statusFilter = typeof req.body.statusFilter === 'string' ? req.body.statusFilter.trim() : 'all';
    const maxAllowed = mode === 'exam' ? 200 : 100;
    const requestedCount = Math.min(maxAllowed, Math.max(1, parseInt(req.body.count, 10) || (source === 'national' ? 200 : 20)));
    const userId = req.user?.id || '__guest__';
    const vip = isUserVip(req.user);

    const pCols = `p.is_bookmarked, p.is_doubtful, p.is_blank, p.personal_note, p.explanation_highlights`;
    let rows = [];
    let title = String(req.body.title || '').trim();
    let stageMeta = null;

    if (source === 'single' && questionId) {
      const r = await query(`
        SELECT q.*, ${pCols}
        FROM questions q
        LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
        WHERE q.id = $2 AND q.status = 'published'
      `, [userId, questionId]);
      rows = r.rows;
      title = title || 'تمرین سوال انتخابی';
    } else if (questionIds && questionIds.length > 0) {
      const r = await query(`
        SELECT q.*, ${pCols}
        FROM questions q
        LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
        WHERE q.id = ANY($2::text[]) AND q.status = 'published'
      `, [userId, questionIds]);
      rows = r.rows;
      title = title || 'تمرین انتخابی';
    } else if (source === 'lesson' && lessonId) {
      const lRes = await query('SELECT subject_id, subtopic, linked_question_ids, title FROM lessons WHERE id = $1', [lessonId]);
      const lesson = lRes.rows[0];
      if (!lesson) return res.status(404).json({ error: 'درسنامه یافت نشد.' });
      const linked = Array.isArray(lesson.linked_question_ids) ? lesson.linked_question_ids : [];
      const idRes = await query(`
        SELECT q.id,
          CASE
            WHEN q.id = ANY($1::text[]) THEN 1
            WHEN q.subject_id = $2 AND q.subtopic = $3 THEN 2
            WHEN q.subject_id = $2 THEN 3
            ELSE 4
          END AS match_rank
        FROM questions q
        WHERE q.status = 'published' AND (q.id = ANY($1::text[]) OR q.subject_id = $2)
      `, [linked, lesson.subject_id, lesson.subtopic]);
      const tiers = [1, 2, 3, 4];
      const limitLesson = Math.min(requestedCount, 20);
      const pickedIds = [];
      for (const tier of tiers) {
        if (pickedIds.length >= limitLesson) break;
        const tierIds = idRes.rows.filter(r => r.match_rank === tier).map(r => r.id);
        pickedIds.push(...pickRandomItems(tierIds, limitLesson - pickedIds.length));
      }
      rows = await fetchQuestionsByIdsOrdered(userId, pickedIds, pCols);
      title = title || `تست‌های ${lesson.subtopic}`;
    } else if (source === 'stage') {
      const track = req.body.track === 'preintern' ? 'preintern' : 'residency';
      const stageNumber = parseInt(req.body.stageNumber, 10) || 1;
      const list = track === 'preintern' ? PREINTERN_STAGE_BLUEPRINTS : RESIDENCY_STAGE_BLUEPRINTS;
      const bp = list.find(s => s.stage === stageNumber);
      if (!bp) return res.status(404).json({ error: 'مرحله آزمون یافت نشد.' });
      if (!bp.free && !vip) {
        return res.status(403).json({ error: 'این مرحله آزمون تالیفی ویژه کاربران VIP است.', vipRequired: true });
      }
      stageMeta = { track, stageNumber: bp.stage };
      const limitQ = Math.min(requestedCount, bp.targetQ);
      let pickedIds = [];
      if (bp.subjects.includes('all')) {
        const idRes = await query(`SELECT id FROM questions WHERE status = 'published'`);
        pickedIds = pickRandomItems(idRes.rows.map(r => r.id), limitQ);
      } else {
        const idRes = await query(
          `SELECT id FROM questions WHERE status = 'published' AND subject_id = ANY($1::text[])`,
          [bp.subjects]
        );
        pickedIds = pickRandomItems(idRes.rows.map(r => r.id), limitQ);
        if (pickedIds.length < Math.min(limitQ, 6)) {
          const extraRes = await query(
            `SELECT id FROM questions WHERE status = 'published' AND NOT (id = ANY($1::text[]))`,
            [pickedIds]
          );
          const need = Math.max(0, Math.min(limitQ, 10) - pickedIds.length);
          pickedIds = [...pickedIds, ...pickRandomItems(extraRes.rows.map(r => r.id), need)];
        }
      }
      rows = await fetchQuestionsByIdsOrdered(userId, pickedIds, pCols);
      title = title || bp.title;
    } else if (source === 'custom') {
      // آزمون‌ساز هوشمند در ۳ مود: درسمحور | مبحث‌محور | مروری
      const builderMode = ['subject', 'subtopic', 'review'].includes(req.body.builderMode) ? req.body.builderMode : 'subject';
      const subjectIds = Array.isArray(req.body.subjectIds) ? req.body.subjectIds.map(String).filter(Boolean).slice(0, 20) : [];
      const subtopics = Array.isArray(req.body.subtopics) ? req.body.subtopics.map(String).filter(Boolean).slice(0, 40) : [];
      const reviewBuckets = Array.isArray(req.body.reviewBuckets) ? req.body.reviewBuckets.map(String).filter(Boolean) : [];
      const difficulty = ['easy', 'medium', 'hard'].includes(req.body.difficulty) ? req.body.difficulty : null;
      const cycle54Only = Boolean(req.body.cycle54Only);

      const conds = [`q.status = 'published'`];
      const params = [userId];
      let idx = 2;

      if (builderMode === 'subject' && subjectIds.length > 0) {
        conds.push(`q.subject_id = ANY($${idx++}::text[])`);
        params.push(subjectIds);
      } else if (builderMode === 'subtopic' && subtopics.length > 0) {
        conds.push(`q.subtopic = ANY($${idx++}::text[])`);
        params.push(subtopics);
      } else if (builderMode === 'review' && req.user) {
        const reviewOr = [];
        if (reviewBuckets.includes('wrong')) reviewOr.push(`p.is_correct = FALSE`);
        if (reviewBuckets.includes('blank')) reviewOr.push(`p.is_blank = TRUE`);
        if (reviewBuckets.includes('hard')) reviewOr.push(`(p.answered_at IS NOT NULL AND q.difficulty = 'hard')`);
        if (reviewBuckets.includes('doubtful')) reviewOr.push(`p.is_doubtful = TRUE`);
        if (reviewBuckets.includes('bookmarked')) reviewOr.push(`p.is_bookmarked = TRUE`);
        if (reviewOr.length > 0) conds.push(`(${reviewOr.join(' OR ')})`);
      }

      if (difficulty) {
        conds.push(`q.difficulty = $${idx++}`);
        params.push(difficulty);
      }
      if (cycle54Only) {
        conds.push(`q.cycle54_tag = TRUE`);
      }
      if (onlyUnsolved && req.user && builderMode !== 'review') {
        conds.push(`p.answered_at IS NULL`);
      }

      const idRes = await query(`
        SELECT q.id, (CASE WHEN p.answered_at IS NULL THEN 0 ELSE 1 END) AS is_solved
        FROM questions q
        LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
        WHERE ${conds.join(' AND ')}
      `, params);
      const unsolvedIds = idRes.rows.filter(r => r.is_solved === 0).map(r => r.id);
      const solvedIds = idRes.rows.filter(r => r.is_solved === 1).map(r => r.id);
      const pickedIds = pickRandomItems(unsolvedIds, requestedCount);
      if (pickedIds.length < requestedCount) {
        pickedIds.push(...pickRandomItems(solvedIds, requestedCount - pickedIds.length));
      }
      rows = await fetchQuestionsByIdsOrdered(userId, pickedIds, pCols);
      const modeNames = { subject: 'درسمحور', subtopic: 'مبحث‌محور', review: 'مروری' };
      title = title || `آزمون هوشمند ${modeNames[builderMode]} (${rows.length} تست)`;
    } else if (source === 'national') {
      const subjRes = await query('SELECT id, exam_count FROM subjects ORDER BY sort_order ASC');
      const quotas = computeWeightedNationalQuotas(subjRes.rows, requestedCount);
      let pickedIds = [];

      if (quotas.length > 0) {
        const seed = crypto.randomBytes(6).toString('hex');
        const qParams = [seed];
        const qClauses = [];
        let p = 2;
        for (const qt of quotas) {
          qClauses.push(`($${p++}::text, $${p++}::int)`);
          qParams.push(qt.id, qt.quota);
        }
        const natRes = await query(`
          WITH quotas (subject_id, quota) AS (
            VALUES ${qClauses.join(', ')}
          ),
          ranked AS (
            SELECT q.id, q.subject_id,
                   ROW_NUMBER() OVER (PARTITION BY q.subject_id ORDER BY md5(q.id || $1)) AS rn
            FROM questions q
            JOIN quotas qt ON qt.subject_id = q.subject_id
            WHERE q.status = 'published'
          )
          SELECT r.id
          FROM ranked r
          JOIN quotas qt ON qt.subject_id = r.subject_id
          WHERE r.rn <= qt.quota
        `, qParams);
        pickedIds = pickRandomItems(natRes.rows.map(r => r.id), requestedCount);
      }

      if (pickedIds.length < requestedCount) {
        const extraRes = await query(
          `SELECT id FROM questions WHERE status = 'published' AND NOT (id = ANY($1::text[]))`,
          [pickedIds]
        );
        pickedIds.push(...pickRandomItems(extraRes.rows.map(r => r.id), requestedCount - pickedIds.length));
      }

      rows = await fetchQuestionsByIdsOrdered(userId, pickedIds, pCols);
      title = title || `شبیه‌ساز آزمون کشوری دوره ۵۴ (${rows.length} سوال)`;
    } else if (source === 'fsrs' && req.user) {
      const r = await query(`
        SELECT q.*, ${pCols}
        FROM user_question_progress p
        JOIN questions q ON q.id = p.question_id
        WHERE p.user_id = $1 AND q.status = 'published'
          AND ((p.next_review_at IS NOT NULL AND p.next_review_at <= NOW()) OR (p.answered_at IS NOT NULL AND p.fsrs_box <= 1))
        ORDER BY p.next_review_at ASC NULLS FIRST
        LIMIT $2
      `, [userId, requestedCount]);
      rows = r.rows;
      title = title || 'مرور هوشمند FSRS';
    } else if (source === 'mistakes' && req.user) {
      const r = await query(`
        SELECT q.*, ${pCols}
        FROM user_question_progress p
        JOIN questions q ON q.id = p.question_id
        WHERE p.user_id = $1 AND q.status = 'published' AND (p.is_correct = FALSE OR p.is_doubtful = TRUE)
        ORDER BY p.answered_at DESC NULLS LAST
        LIMIT $2
      `, [userId, requestedCount]);
      rows = r.rows;
      title = title || 'مرور غلط‌ها و شک‌دارها';
    } else if (source === 'blank' && req.user) {
      const r = await query(`
        SELECT q.*, ${pCols}
        FROM user_question_progress p
        JOIN questions q ON q.id = p.question_id
        WHERE p.user_id = $1 AND q.status = 'published' AND p.is_blank = TRUE
        ORDER BY p.last_reviewed_at DESC NULLS LAST
        LIMIT $2
      `, [userId, requestedCount]);
      rows = r.rows;
      title = title || 'باکس تست‌های سفید (نزده در آزمون)';
    } else if (source === 'hard' && req.user) {
      const r = await query(`
        SELECT q.*, ${pCols}
        FROM user_question_progress p
        JOIN questions q ON q.id = p.question_id
        WHERE p.user_id = $1 AND q.status = 'published' AND p.answered_at IS NOT NULL AND q.difficulty = 'hard'
        ORDER BY p.answered_at DESC NULLS LAST
        LIMIT $2
      `, [userId, requestedCount]);
      rows = r.rows;
      title = title || 'باکس تست‌های دشوار پاسخ‌داده‌شده';
    } else if (source === 'bookmarks' && req.user) {
      const r = await query(`
        SELECT q.*, ${pCols}
        FROM user_question_progress p
        JOIN questions q ON q.id = p.question_id
        WHERE p.user_id = $1 AND q.status = 'published' AND p.is_bookmarked = TRUE
        ORDER BY p.answered_at DESC NULLS LAST
        LIMIT $2
      `, [userId, requestedCount]);
      rows = r.rows;
      title = title || 'تست‌های نشان‌شده';
    } else {
      const conds = [`q.status = 'published'`];
      const params = [userId];
      let idx = 2;
      if (subjectId) {
        conds.push(`q.subject_id = $${idx++}`);
        params.push(subjectId);
      }
      if (source === 'cycle54') {
        conds.push(`q.cycle54_tag = TRUE`);
      }
      if (search) {
        conds.push(`(q.stem ILIKE $${idx} OR q.subtopic ILIKE $${idx} OR q.reference ILIKE $${idx} OR q.year ILIKE $${idx})`);
        params.push(`%${search}%`);
        idx++;
      }
      if (req.user) {
        if (statusFilter === 'unsolved' || onlyUnsolved) conds.push(`p.answered_at IS NULL`);
        else if (statusFilter === 'wrong') conds.push(`p.is_correct = FALSE`);
        else if (statusFilter === 'bookmarked') conds.push(`p.is_bookmarked = TRUE`);
        else if (statusFilter === 'doubtful') conds.push(`p.is_doubtful = TRUE`);
      }
      const idRes = await query(`
        SELECT q.id, (CASE WHEN p.answered_at IS NULL THEN 0 ELSE 1 END) AS is_solved
        FROM questions q
        LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
        WHERE ${conds.join(' AND ')}
      `, params);
      const unsolvedIds = idRes.rows.filter(r => r.is_solved === 0).map(r => r.id);
      const solvedIds = idRes.rows.filter(r => r.is_solved === 1).map(r => r.id);
      const pickedIds = pickRandomItems(unsolvedIds, requestedCount);
      if (pickedIds.length < requestedCount) {
        pickedIds.push(...pickRandomItems(solvedIds, requestedCount - pickedIds.length));
      }
      rows = await fetchQuestionsByIdsOrdered(userId, pickedIds, pCols);
      title = title || (source === 'cycle54' ? 'تست‌های تغییرات جدید دوره ۵۴' : 'تمرین هوشمند');
    }

    if (rows.length === 0) {
      return res.status(404).json({ error: 'سوالی مطابق فیلتر انتخاب‌شده یافت نشد.' });
    }

    const questions = rows.map(r => formatQuestionForClient(r, { includeSolution: false, isVipUser: vip }));

    res.json({
      sessionId: 'qz-' + crypto.randomBytes(4).toString('hex'),
      mode,
      title,
      stageMeta,
      totalDurationSec: questions.length * 60,
      questions
    });
  } catch (err) {
    console.error('Quiz generate error:', err);
    res.status(500).json({ error: 'خطا در ساخت جلسه آزمون.' });
  }
});

// ================= Study Mode: Check Single Answer (Server-Verified) =================
app.post('/api/quiz/answer', optionalAuth, async (req, res) => {
  try {
    const questionId = String(req.body.questionId || '');
    const selectedIndex = Number(req.body.selectedIndex);
    const timeSpentSec = Math.min(3600, Math.max(1, Number(req.body.timeSpentSec) || 15));

    if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex > 3) {
      return res.status(400).json({ error: 'گزینه انتخابی نامعتبر است.' });
    }

    const qRes = await query(`SELECT * FROM questions WHERE id = $1 AND status = 'published'`, [questionId]);
    const q = qRes.rows[0];
    if (!q) return res.status(404).json({ error: 'سوال یافت نشد.' });

    const isCorrect = selectedIndex === Number(q.correct_index);
    const vip = isUserVip(req.user);
    const locked = Boolean(q.is_vip && !vip);

    let fsrs = null;
    let updatedUser = null;
    let xpDelta = 0;

    if (req.user) {
      const txRes = await withTransaction(async (client) => {
        const prevRes = await client.query(
          'SELECT * FROM user_question_progress WHERE user_id = $1 AND question_id = $2',
          [req.user.id, q.id]
        );
        const prev = prevRes.rows[0];
        const nextFsrs = computeNextFsrs(prev, isCorrect, isCorrect ? 'good' : 'again');
        const shouldAwardXp = !prev || !prev.xp_awarded;
        const delta = shouldAwardXp ? (isCorrect ? 15 : 5) : 0;

        await client.query(`
          INSERT INTO user_question_progress
            (user_id, question_id, selected_index, is_correct, is_blank, time_spent_sec, answered_at, fsrs_box, fsrs_reps, fsrs_lapses, next_review_at, last_reviewed_at, xp_awarded)
          VALUES ($1,$2,$3,$4,FALSE,$5,NOW(),$6,$7,$8,$9,NOW(),TRUE)
          ON CONFLICT (user_id, question_id) DO UPDATE SET
            selected_index = EXCLUDED.selected_index,
            is_correct = EXCLUDED.is_correct,
            is_blank = FALSE,
            time_spent_sec = EXCLUDED.time_spent_sec,
            answered_at = NOW(),
            fsrs_box = EXCLUDED.fsrs_box,
            fsrs_reps = EXCLUDED.fsrs_reps,
            fsrs_lapses = EXCLUDED.fsrs_lapses,
            next_review_at = EXCLUDED.next_review_at,
            last_reviewed_at = NOW(),
            xp_awarded = TRUE
        `, [req.user.id, q.id, selectedIndex, isCorrect, timeSpentSec, nextFsrs.box, nextFsrs.reps, nextFsrs.lapses, nextFsrs.nextReviewAt]);

        await recordDailyActivity(client.query.bind(client), {
          userId: req.user.id,
          subjectId: q.subject_id,
          tests: 1,
          correct: isCorrect ? 1 : 0,
          wrong: isCorrect ? 0 : 1,
          blank: 0,
          studySeconds: Math.min(300, timeSpentSec)
        });

        if (delta > 0) {
          await client.query('UPDATE users SET xp = xp + $1 WHERE id = $2', [delta, req.user.id]);
          req.user.xp = (req.user.xp || 0) + delta;
        }
        await updateStreakIfNeeded(req.user, client);

        return {
          nextFsrs,
          delta,
          personalNote: prev?.personal_note || '',
          explanationHighlights: normalizeExplanationHighlights(prev?.explanation_highlights)
        };
      });

      fsrs = txRes.nextFsrs;
      xpDelta = txRes.delta;
      updatedUser = sanitizeUser(req.user);
      return res.json({
        questionId: q.id,
        isCorrect,
        correctIndex: Number(q.correct_index),
        locked,
        reference: q.reference,
        explanation: locked
          ? 'پاسخ تشریحی رفرنس‌دار، کادر تله طراح و تحلیل استاد هوشمند مخصوص کاربران اشتراک ویژه (VIP) است.'
          : (q.explanation || ''),
        trapNote: locked ? null : (q.trap_note || null),
        personalNote: txRes.personalNote,
        explanationHighlights: txRes.explanationHighlights,
        xpDelta,
        fsrs,
        user: updatedUser
      });
    }

    res.json({
      questionId: q.id,
      isCorrect,
      correctIndex: Number(q.correct_index),
      locked,
      reference: q.reference,
      explanation: locked
        ? 'پاسخ تشریحی رفرنس‌دار، کادر تله طراح و تحلیل استاد هوشمند مخصوص کاربران اشتراک ویژه (VIP) است.'
        : (q.explanation || ''),
      trapNote: locked ? null : (q.trap_note || null),
      personalNote: '',
      explanationHighlights: [],
      xpDelta,
      fsrs,
      user: updatedUser
    });
  } catch (err) {
    console.error('Quiz answer error:', err);
    res.status(500).json({ error: 'خطا در ثبت پاسخ.' });
  }
});

// ================= Study Mode: Manual FSRS Rating =================
app.post('/api/quiz/rate', requireAuth, async (req, res) => {
  try {
    const questionId = String(req.body.questionId || '');
    const rating = String(req.body.rating || '');
    if (!['again', 'hard', 'good'].includes(rating)) {
      return res.status(400).json({ error: 'امتیاز مرور نامعتبر است.' });
    }
    const prevRes = await query(
      'SELECT * FROM user_question_progress WHERE user_id = $1 AND question_id = $2',
      [req.user.id, questionId]
    );
    const prev = prevRes.rows[0];
    if (!prev) return res.status(404).json({ error: 'ابتدا به این سوال پاسخ دهید.' });

    // Prevent rapid repeated rating clicks within 60s from compounding fsrs_box
    const lastRevMs = prev.last_reviewed_at ? new Date(prev.last_reviewed_at).getTime() : 0;
    const answeredMs = prev.answered_at ? new Date(prev.answered_at).getTime() : 0;
    const alreadyManuallyRated = lastRevMs > 0 && ((answeredMs > 0 && lastRevMs - answeredMs >= 2000) || (answeredMs === 0 && Number(prev.fsrs_reps || 0) > 0));
    if (alreadyManuallyRated && Date.now() - lastRevMs < 60000) {
      return res.status(429).json({ error: 'امتیاز مرور این سوال در همین نشست به‌تازگی ثبت شده است.' });
    }

    const nextFsrs = computeNextFsrs(prev, rating !== 'again', rating);
    await query(`
      UPDATE user_question_progress
      SET fsrs_box = $1, fsrs_reps = $2, fsrs_lapses = $3, next_review_at = $4, last_reviewed_at = NOW()
      WHERE user_id = $5 AND question_id = $6
    `, [nextFsrs.box, nextFsrs.reps, nextFsrs.lapses, nextFsrs.nextReviewAt, req.user.id, questionId]);

    res.json({ fsrs: nextFsrs, message: 'برنامه مرور هوشمند FSRS تنظیم شد.' });
  } catch {
    res.status(500).json({ error: 'خطا در تنظیم مرور هوشمند.' });
  }
});

// ================= Exam Mode: Atomic Bulk Submission =================
app.post('/api/quiz/submit-exam', optionalAuth, async (req, res) => {
  try {
    const rawIds = Array.isArray(req.body.questionIds) ? req.body.questionIds.slice(0, 200) : [];
    const questionIds = Array.from(new Set(rawIds.map(id => String(id || '').trim()).filter(Boolean)));
    const answers = req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
    const elapsedSec = Math.max(1, Number(req.body.elapsedSec) || 60);

    if (questionIds.length === 0) {
      return res.status(400).json({ error: 'لیست سوالات آزمون خالی است.' });
    }

    const qRes = await query(
      `SELECT * FROM questions WHERE id = ANY($1::text[]) AND status = 'published'`,
      [questionIds]
    );
    const qMap = new Map(qRes.rows.map(r => [r.id, r]));
    const vip = isUserVip(req.user);

    let correct = 0;
    let wrong = 0;
    let blank = 0;
    const perQuestion = [];
    const toSave = [];
    const blankItems = [];

    for (const qId of questionIds) {
      const q = qMap.get(qId);
      if (!q) continue;
      const rawSel = answers[qId];
      const hasSel = rawSel !== undefined && rawSel !== null && Number.isInteger(Number(rawSel)) && Number(rawSel) >= 0 && Number(rawSel) <= 3;
      const sel = hasSel ? Number(rawSel) : null;
      const isCorrect = hasSel ? sel === Number(q.correct_index) : null;

      if (!hasSel) {
        blank++;
        blankItems.push({ qId: q.id, subjectId: q.subject_id });
      } else if (isCorrect) {
        correct++;
      } else {
        wrong++;
      }

      if (hasSel) {
        toSave.push({ qId: q.id, subjectId: q.subject_id, sel, isCorrect });
      }

      const locked = Boolean(q.is_vip && !vip);
      perQuestion.push({
        id: q.id,
        selectedIndex: sel,
        isCorrect,
        correctIndex: Number(q.correct_index),
        locked,
        reference: q.reference,
        explanation: locked
          ? 'پاسخ تشریحی رفرنس‌دار، کادر تله طراح و تحلیل استاد هوشمند مخصوص کاربران اشتراک ویژه (VIP) است.'
          : (q.explanation || ''),
        trapNote: locked ? null : (q.trap_note || null)
      });
    }

    const total = correct + wrong + blank;
    const pct = total ? Math.max(0, Math.round(((correct * 3 - wrong) / (total * 3)) * 100)) : 0;
    const score600 = Math.round((pct / 100) * 600);
    const avgSec = total ? Math.max(5, Math.round(elapsedSec / total)) : 30;
    const stageMeta = req.body.stageMeta && typeof req.body.stageMeta === 'object' ? req.body.stageMeta : null;

    let xpGained = 0;
    let updatedUser = null;

    if (req.user && (toSave.length > 0 || blankItems.length > 0)) {
      await withTransaction(async (client) => {
        const allIds = [...toSave.map(x => x.qId), ...blankItems.map(x => x.qId)];
        const prevRes = await client.query(
          `SELECT question_id, fsrs_box, fsrs_reps, fsrs_lapses, xp_awarded
           FROM user_question_progress WHERE user_id = $1 AND question_id = ANY($2::text[])`,
          [req.user.id, allIds]
        );
        const prevMap = new Map(prevRes.rows.map(r => [r.question_id, r]));
        const dailyBySubject = new Map();
        const addDaily = (subjectId, { tests = 0, corr = 0, wrg = 0, blnk = 0, sec = 0 }) => {
          if (!subjectId) return;
          const cur = dailyBySubject.get(subjectId) || { tests: 0, corr: 0, wrg: 0, blnk: 0, sec: 0 };
          cur.tests += tests;
          cur.corr += corr;
          cur.wrg += wrg;
          cur.blnk += blnk;
          cur.sec += sec;
          dailyBySubject.set(subjectId, cur);
        };

        if (toSave.length > 0) {
          const valClauses = [];
          const valParams = [];
          let p = 1;
          for (const item of toSave) {
            const prev = prevMap.get(item.qId);
            const nextFsrs = computeNextFsrs(prev, item.isCorrect, item.isCorrect ? 'good' : 'again');
            if (!prev || !prev.xp_awarded) {
              xpGained += item.isCorrect ? 15 : 5;
            }
            valClauses.push(`($${p++},$${p++},$${p++},$${p++},FALSE,$${p++},NOW(),$${p++},$${p++},$${p++},$${p++},NOW(),TRUE)`);
            valParams.push(
              req.user.id, item.qId, item.sel, item.isCorrect, avgSec,
              nextFsrs.box, nextFsrs.reps, nextFsrs.lapses, nextFsrs.nextReviewAt
            );
            addDaily(item.subjectId, {
              tests: 1,
              corr: item.isCorrect ? 1 : 0,
              wrg: item.isCorrect ? 0 : 1,
              sec: Math.min(240, avgSec)
            });
          }

          await client.query(`
            INSERT INTO user_question_progress
              (user_id, question_id, selected_index, is_correct, is_blank, time_spent_sec, answered_at, fsrs_box, fsrs_reps, fsrs_lapses, next_review_at, last_reviewed_at, xp_awarded)
            VALUES ${valClauses.join(', ')}
            ON CONFLICT (user_id, question_id) DO UPDATE SET
              selected_index = EXCLUDED.selected_index,
              is_correct = EXCLUDED.is_correct,
              is_blank = FALSE,
              time_spent_sec = EXCLUDED.time_spent_sec,
              answered_at = NOW(),
              fsrs_box = EXCLUDED.fsrs_box,
              fsrs_reps = EXCLUDED.fsrs_reps,
              fsrs_lapses = EXCLUDED.fsrs_lapses,
              next_review_at = EXCLUDED.next_review_at,
              last_reviewed_at = NOW(),
              xp_awarded = TRUE
          `, valParams);
        }

        if (blankItems.length > 0) {
          const blankClauses = [];
          const blankParams = [];
          let p = 1;
          for (const bItem of blankItems) {
            blankClauses.push(`($${p++},$${p++},TRUE,NOW(),NOW() + INTERVAL '12 hours')`);
            blankParams.push(req.user.id, bItem.qId);
            addDaily(bItem.subjectId, {
              blnk: 1,
              sec: Math.min(60, avgSec)
            });
          }

          await client.query(`
            INSERT INTO user_question_progress
              (user_id, question_id, is_blank, last_reviewed_at, next_review_at)
            VALUES ${blankClauses.join(', ')}
            ON CONFLICT (user_id, question_id) DO UPDATE SET
              is_blank = TRUE,
              last_reviewed_at = NOW(),
              next_review_at = COALESCE(user_question_progress.next_review_at, NOW() + INTERVAL '12 hours')
          `, blankParams);
        }

        if (dailyBySubject.size > 0) {
          const today = getTehranDateString();
          const dClauses = [];
          const dParams = [];
          let p = 1;
          for (const [subjectId, agg] of dailyBySubject.entries()) {
            dClauses.push(`($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++})`);
            dParams.push(req.user.id, today, subjectId, agg.tests, agg.corr, agg.wrg, agg.blnk, agg.sec);
          }
          await client.query(`
            INSERT INTO user_daily_activity (user_id, activity_date, subject_id, tests_count, correct_count, wrong_count, blank_count, study_seconds)
            VALUES ${dClauses.join(', ')}
            ON CONFLICT (user_id, activity_date, subject_id) DO UPDATE SET
              tests_count = user_daily_activity.tests_count + EXCLUDED.tests_count,
              correct_count = user_daily_activity.correct_count + EXCLUDED.correct_count,
              wrong_count = user_daily_activity.wrong_count + EXCLUDED.wrong_count,
              blank_count = user_daily_activity.blank_count + EXCLUDED.blank_count,
              study_seconds = user_daily_activity.study_seconds + EXCLUDED.study_seconds
          `, dParams);
        }

        if (stageMeta && ['residency', 'preintern'].includes(stageMeta.track) && Number.isInteger(Number(stageMeta.stageNumber))) {
          const attId = 'st-' + crypto.randomBytes(5).toString('hex');
          await client.query(`
            INSERT INTO user_stage_attempts (id, user_id, track, stage_number, score600, pct, correct_count, wrong_count, blank_count)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          `, [attId, req.user.id, stageMeta.track, Number(stageMeta.stageNumber), score600, pct, correct, wrong, blank]);
        }

        if (xpGained > 0) {
          await client.query('UPDATE users SET xp = xp + $1 WHERE id = $2', [xpGained, req.user.id]);
          req.user.xp = (req.user.xp || 0) + xpGained;
        }
        await updateStreakIfNeeded(req.user, client);
      });
      updatedUser = sanitizeUser(req.user);
    }

    res.json({
      summary: { total, correct, wrong, blank, pct, score600, xpGained },
      review: perQuestion,
      user: updatedUser
    });
  } catch (err) {
    console.error('Submit exam error:', err);
    res.status(500).json({ error: 'خطا در تصحیح آزمون.' });
  }
});

// ================= Progress Toggles, Highlights & Guest Sync =================
app.post('/api/progress/toggle', requireAuth, async (req, res) => {
  try {
    const type = String(req.body.type || '');
    const questionId = String(req.body.questionId || '');
    if (!['bookmarks', 'doubtful'].includes(type)) {
      return res.status(400).json({ error: 'نوع عملیات نامعتبر است.' });
    }

    const qCheck = await query('SELECT id FROM questions WHERE id = $1', [questionId]);
    if (qCheck.rows.length === 0) return res.status(404).json({ error: 'سوال یافت نشد.' });

    const col = type === 'bookmarks' ? 'is_bookmarked' : 'is_doubtful';
    const nextReviewExpr = type === 'doubtful'
      ? `CASE WHEN NOT user_question_progress.is_doubtful THEN NOW() + INTERVAL '12 hours' ELSE user_question_progress.next_review_at END`
      : `user_question_progress.next_review_at`;

    const { rows } = await query(`
      INSERT INTO user_question_progress (user_id, question_id, ${col}, next_review_at)
      VALUES ($1, $2, TRUE, ${type === 'doubtful' ? `NOW() + INTERVAL '12 hours'` : 'NULL'})
      ON CONFLICT (user_id, question_id) DO UPDATE SET
        ${col} = NOT user_question_progress.${col},
        next_review_at = ${nextReviewExpr}
      RETURNING ${col} AS active
    `, [req.user.id, questionId]);

    res.json({ active: Boolean(rows[0]?.active), type, questionId });
  } catch (err) {
    res.status(500).json({ error: 'خطا در ذخیره وضعیت سوال.' });
  }
});

app.post('/api/progress/highlight', requireAuth, async (req, res) => {
  try {
    const lessonId = String(req.body.lessonId || '');
    const pearlIndex = Number(req.body.pearlIndex);
    if (!Number.isInteger(pearlIndex) || pearlIndex < 0 || pearlIndex > 200) {
      return res.status(400).json({ error: 'شماره نکته نامعتبر است.' });
    }
    const lCheck = await query('SELECT id FROM lessons WHERE id = $1', [lessonId]);
    if (lCheck.rows.length === 0) return res.status(404).json({ error: 'درسنامه یافت نشد.' });

    const cur = await query(
      'SELECT highlights FROM user_lesson_highlights WHERE user_id = $1 AND lesson_id = $2',
      [req.user.id, lessonId]
    );
    const list = Array.isArray(cur.rows[0]?.highlights) ? [...cur.rows[0].highlights] : [];
    const idx = list.indexOf(pearlIndex);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(pearlIndex);

    await query(`
      INSERT INTO user_lesson_highlights (user_id, lesson_id, highlights)
      VALUES ($1, $2, $3::jsonb)
      ON CONFLICT (user_id, lesson_id) DO UPDATE SET highlights = EXCLUDED.highlights
    `, [req.user.id, lessonId, JSON.stringify(list)]);

    res.json({ highlights: list });
  } catch {
    res.status(500).json({ error: 'خطا در ذخیره هایلایت.' });
  }
});

app.post('/api/progress/merge', requireAuth, async (req, res) => {
  try {
    const guest = req.body.guestProgress;
    if (!guest || typeof guest !== 'object') return res.json({ merged: 0 });

    const answers = guest.answers && typeof guest.answers === 'object' ? Object.entries(guest.answers).slice(0, 200) : [];
    const bookmarks = Array.isArray(guest.bookmarks) ? guest.bookmarks.slice(0, 200) : [];
    const doubtful = Array.isArray(guest.doubtful) ? guest.doubtful.slice(0, 200) : [];
    const notes = guest.notes && typeof guest.notes === 'object' ? Object.entries(guest.notes).slice(0, 200) : [];
    const expHighlights = guest.expHighlights && typeof guest.expHighlights === 'object' ? Object.entries(guest.expHighlights).slice(0, 200) : [];
    const highlights = guest.highlights && typeof guest.highlights === 'object' ? Object.entries(guest.highlights).slice(0, 100) : [];

    let mergedCount = 0;

    await withTransaction(async (client) => {
      const qIds = Array.from(new Set([
        ...answers.map(([id]) => String(id)),
        ...bookmarks.map(String),
        ...doubtful.map(String),
        ...notes.map(([id]) => String(id)),
        ...expHighlights.map(([id]) => String(id))
      ].filter(Boolean)));

      if (qIds.length > 0) {
        const validQ = await client.query('SELECT id, correct_index FROM questions WHERE id = ANY($1::text[])', [qIds]);
        const validMap = new Map(validQ.rows.map(r => [r.id, Number(r.correct_index)]));

        for (const [rawQId, ans] of answers) {
          const qId = String(rawQId);
          if (!validMap.has(qId) || !ans) continue;
          const sel = Number(ans.selectedIndex);
          if (!Number.isInteger(sel) || sel < 0 || sel > 3) continue;
          const isCorr = sel === validMap.get(qId);
          await client.query(`
            INSERT INTO user_question_progress (user_id, question_id, selected_index, is_correct, answered_at, fsrs_box, fsrs_reps, next_review_at, xp_awarded)
            VALUES ($1,$2,$3,$4,NOW(),$5,1,$6,TRUE)
            ON CONFLICT (user_id, question_id) DO NOTHING
          `, [req.user.id, qId, sel, isCorr, isCorr ? 2 : 1, new Date(Date.now() + (isCorr ? 3 : 0.5) * 86400000).toISOString()]);
          mergedCount++;
        }

        for (const rawQId of bookmarks) {
          const qId = String(rawQId);
          if (!validMap.has(qId)) continue;
          await client.query(`
            INSERT INTO user_question_progress (user_id, question_id, is_bookmarked)
            VALUES ($1,$2,TRUE)
            ON CONFLICT (user_id, question_id) DO UPDATE SET is_bookmarked = TRUE
          `, [req.user.id, qId]);
        }

        for (const rawQId of doubtful) {
          const qId = String(rawQId);
          if (!validMap.has(qId)) continue;
          await client.query(`
            INSERT INTO user_question_progress (user_id, question_id, is_doubtful, next_review_at)
            VALUES ($1,$2,TRUE,NOW() + INTERVAL '12 hours')
            ON CONFLICT (user_id, question_id) DO UPDATE SET is_doubtful = TRUE
          `, [req.user.id, qId]);
        }

        for (const [rawQId, rawNote] of notes) {
          const qId = String(rawQId);
          if (!validMap.has(qId) || typeof rawNote !== 'string') continue;
          const cleanNote = rawNote.slice(0, 2000).trim().slice(0, 1500);
          if (!cleanNote) continue;
          await client.query(`
            INSERT INTO user_question_progress (user_id, question_id, personal_note)
            VALUES ($1,$2,$3)
            ON CONFLICT (user_id, question_id) DO UPDATE SET
              personal_note = CASE
                WHEN COALESCE(LENGTH(TRIM(user_question_progress.personal_note)), 0) = 0 THEN EXCLUDED.personal_note
                ELSE user_question_progress.personal_note
              END
          `, [req.user.id, qId, cleanNote]);
          mergedCount++;
        }

        for (const [rawQId, rawHl] of expHighlights) {
          const qId = String(rawQId);
          if (!validMap.has(qId)) continue;
          const cleanHl = normalizeExplanationHighlights(rawHl);
          if (cleanHl.length === 0) continue;
          await client.query(`
            INSERT INTO user_question_progress (user_id, question_id, explanation_highlights)
            VALUES ($1,$2,$3::jsonb)
            ON CONFLICT (user_id, question_id) DO UPDATE SET
              explanation_highlights = CASE
                WHEN jsonb_array_length(COALESCE(user_question_progress.explanation_highlights, '[]'::jsonb)) = 0
                  THEN EXCLUDED.explanation_highlights
                ELSE user_question_progress.explanation_highlights
              END
          `, [req.user.id, qId, JSON.stringify(cleanHl)]);
          mergedCount++;
        }
      }

      for (const [lessonId, arr] of highlights) {
        if (!Array.isArray(arr) || arr.length === 0) continue;
        const lCheck = await client.query('SELECT id FROM lessons WHERE id = $1', [lessonId]);
        if (lCheck.rows.length === 0) continue;
        const cleanArr = arr.filter(x => Number.isInteger(x) && x >= 0 && x <= 200);
        if (cleanArr.length === 0) continue;
        await client.query(`
          INSERT INTO user_lesson_highlights (user_id, lesson_id, highlights)
          VALUES ($1,$2,$3::jsonb)
          ON CONFLICT (user_id, lesson_id) DO NOTHING
        `, [req.user.id, lessonId, JSON.stringify(cleanArr)]);
      }
    });

    res.json({ merged: mergedCount });
  } catch (err) {
    console.error('Merge progress error:', err);
    res.status(500).json({ error: 'خطا در همگام‌سازی پیشرفت مهمان.' });
  }
});

// ================= Advanced Features: MedoMind, Capsules, Exam Stages, Smart Review, Daily & 27D Study Assistant =================

function formatStudyCapsuleRow(row) {
  const linked = Array.isArray(row.linked_question_ids) ? row.linked_question_ids : [];
  return {
    id: row.id,
    conceptId: row.concept_id,
    subjectId: row.subject_id,
    microTopic: row.micro_topic || 'مبحث بالینی',
    title: row.title,
    reference: row.reference || row.cycle54_chapter || '',
    cycle54Chapter: row.cycle54_chapter || row.reference || '',
    durationMin: Number(row.duration_min) || 4,
    summary: row.summary || '',
    initialTest: row.initial_test || null,
    goldStandard: row.gold_standard || null,
    firstLineTherapy: row.first_line_therapy || null,
    contraindications: Array.isArray(row.contraindications) ? row.contraindications : [],
    iranGuidelineNotes: row.iran_guideline_notes || null,
    keyTable: row.key_table || null,
    takeaways: Array.isArray(row.takeaways) ? row.takeaways : [],
    clinicalTraps: Array.isArray(row.clinical_traps) ? row.clinical_traps : [],
    linkedQuestionIds: linked,
    embeddedQuestionId: linked[0] || null,
    rawCapsuleJson: row.raw_capsule_json || null,
    fromDb: true,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ۱. کاتالوگ مدومایند، کپسول میکرومبحثی، برنامه ۲۱/۱۶ مرحله آزمون و فهرست زیرمباحث برای آزمون‌ساز هوشمند
app.get('/api/features/catalog', optionalAuth, async (req, res) => {
  try {
    const vip = isUserVip(req.user);
    const [subtopicRes, attemptsRes, dbCapsulesRes] = await Promise.all([
      query(`
        SELECT subject_id, subtopic, COUNT(*)::int AS count
        FROM questions
        WHERE status = 'published'
        GROUP BY subject_id, subtopic
        ORDER BY subject_id ASC, count DESC
      `),
      req.user
        ? query(`
            SELECT track, stage_number, MAX(score600)::int AS best_score600, MAX(pct)::int AS best_pct, COUNT(*)::int AS attempts, MAX(completed_at) AS last_at
            FROM user_stage_attempts
            WHERE user_id = $1
            GROUP BY track, stage_number
          `, [req.user.id])
        : Promise.resolve({ rows: [] }),
      query(`SELECT * FROM study_capsules ORDER BY updated_at DESC, created_at DESC`)
    ]);

    const attMap = new Map(attemptsRes.rows.map(r => [`${r.track}:${r.stage_number}`, r]));
    const decorateStages = (list, track) => list.map(s => {
      const a = attMap.get(`${track}:${s.stage}`);
      return {
        ...s,
        track,
        locked: Boolean(!s.free && !vip),
        bestScore600: a ? a.best_score600 : null,
        bestPct: a ? a.best_pct : null,
        attempts: a ? a.attempts : 0,
        lastAt: a ? a.last_at : null
      };
    });

    const dbCapsules = dbCapsulesRes.rows.map(formatStudyCapsuleRow);
    const seenCapKeys = new Set(dbCapsules.flatMap(c => [c.id, c.conceptId].filter(Boolean)));
    const mergedCapsules = [
      ...dbCapsules,
      ...CAPSULES.filter(c => !seenCapKeys.has(c.id))
    ];

    res.json({
      mindmaps: MINDMAPS,
      capsules: mergedCapsules,
      examStages: {
        residency: decorateStages(RESIDENCY_STAGE_BLUEPRINTS, 'residency'),
        preintern: decorateStages(PREINTERN_STAGE_BLUEPRINTS, 'preintern')
      },
      subtopics: subtopicRes.rows.map(r => ({
        subjectId: r.subject_id,
        subtopic: r.subtopic,
        count: r.count
      }))
    });
  } catch (err) {
    console.error('Features catalog error:', err);
    res.status(500).json({ error: 'خطا در دریافت کاتالوگ امکانات.' });
  }
});

// ۲. نمونه تصادفی رایگان پاسخنامه تشریحی (پاسخ تشریحی اما متفاوت!)
app.get('/api/quiz/random-sample', optionalAuth, async (req, res) => {
  try {
    const userId = req.user?.id || '__guest__';
    const cntRes = await query(`SELECT COUNT(*)::int AS cnt FROM questions WHERE status = 'published' AND is_vip = FALSE`);
    const total = cntRes.rows[0]?.cnt || 0;
    if (total === 0) return res.status(404).json({ error: 'سوال نمونه‌ای یافت نشد.' });

    const offset = Math.floor(Math.random() * total);
    const r = await query(`
      SELECT q.*, p.is_bookmarked, p.is_doubtful, p.is_blank, p.personal_note, p.explanation_highlights
      FROM questions q
      LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
      WHERE q.status = 'published' AND q.is_vip = FALSE
      ORDER BY q.id ASC
      LIMIT 1 OFFSET $2
    `, [userId, offset]);
    const row = r.rows[0];
    if (!row) return res.status(404).json({ error: 'سوال نمونه‌ای یافت نشد.' });
    res.json({
      question: formatQuestionForClient(row, { includeSolution: true, isVipUser: true })
    });
  } catch (err) {
    res.status(500).json({ error: 'خطا در دریافت سوال نمونه.' });
  }
});

// ۳. ذخیره یادداشت / رمزگذاری شخصی روی هر تست
app.post('/api/progress/note', requireAuth, async (req, res) => {
  try {
    const questionId = String(req.body.questionId || '').trim();
    const note = String(req.body.note || '').trim().slice(0, 1500);
    const qCheck = await query('SELECT id FROM questions WHERE id = $1', [questionId]);
    if (qCheck.rows.length === 0) return res.status(404).json({ error: 'سوال یافت نشد.' });

    await query(`
      INSERT INTO user_question_progress (user_id, question_id, personal_note)
      VALUES ($1, $2, $3)
      ON CONFLICT (user_id, question_id) DO UPDATE SET personal_note = EXCLUDED.personal_note
    `, [req.user.id, questionId, note]);

    res.json({ questionId, note, message: note ? 'یادداشت شخصی ذخیره شد.' : 'یادداشت پاک شد.' });
  } catch {
    res.status(500).json({ error: 'خطا در ذخیره یادداشت شخصی.' });
  }
});

// ۴. هایلایت دبل‌تپ و رنگی روی جملات پاسخنامه تشریحی
app.post('/api/progress/explanation-highlight', requireAuth, async (req, res) => {
  try {
    const questionId = String(req.body.questionId || '').trim();
    const segmentIndex = Number(req.body.segmentIndex);
    const color = String(req.body.color || 'amber').trim();
    if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex > 200) {
      return res.status(400).json({ error: 'شماره بخش پاسخنامه نامعتبر است.' });
    }
    const qCheck = await query('SELECT id FROM questions WHERE id = $1', [questionId]);
    if (qCheck.rows.length === 0) return res.status(404).json({ error: 'سوال یافت نشد.' });

    const cur = await query(
      'SELECT explanation_highlights FROM user_question_progress WHERE user_id = $1 AND question_id = $2',
      [req.user.id, questionId]
    );
    const nextList = toggleExplanationHighlight(cur.rows[0]?.explanation_highlights, segmentIndex, color);

    await query(`
      INSERT INTO user_question_progress (user_id, question_id, explanation_highlights)
      VALUES ($1, $2, $3::jsonb)
      ON CONFLICT (user_id, question_id) DO UPDATE SET explanation_highlights = EXCLUDED.explanation_highlights
    `, [req.user.id, questionId, JSON.stringify(nextList)]);

    res.json({ questionId, highlights: nextList });
  } catch {
    res.status(500).json({ error: 'خطا در ذخیره هایلایت پاسخنامه.' });
  }
});

// ۵. ثبت زمان مطالعه درسنامه / کپسول / مدومایند برای گزارش روزانه
app.post('/api/activity/study-time', requireAuth, async (req, res) => {
  try {
    const subjectId = String(req.body.subjectId || '').trim();
    const seconds = Math.min(1800, Math.max(5, parseInt(req.body.seconds, 10) || 60));
    const subCheck = await query('SELECT id FROM subjects WHERE id = $1', [subjectId]);
    if (subCheck.rows.length === 0) return res.status(400).json({ error: 'درس نامعتبر است.' });
    await recordDailyActivity(query, { userId: req.user.id, subjectId, studySeconds: seconds });
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'خطا در ثبت زمان مطالعه.' });
  }
});

// ۶. باکس‌های مرور هوشمند (اشتباه، سفید/نزده، دشوار پاسخ‌داده‌شده، FSRS و شک‌دار)
app.get('/api/review/boxes', optionalAuth, async (req, res) => {
  try {
    if (!req.user) {
      return res.json({
        authenticated: false,
        boxes: { wrong: [], blank: [], hard: [], fsrs: [] }
      });
    }
    const { rows } = await query(`
      SELECT q.id, q.subject_id, q.subtopic, q.difficulty, q.year,
             CASE WHEN LENGTH(q.stem) > 120 THEN LEFT(q.stem, 120) || '...' ELSE q.stem END AS stem_preview,
             COALESCE(LENGTH(TRIM(p.personal_note)), 0) > 0 AS has_note,
             p.is_correct, p.is_blank, p.is_doubtful, p.fsrs_box, p.next_review_at, p.answered_at
      FROM user_question_progress p
      JOIN questions q ON q.id = p.question_id
      WHERE p.user_id = $1 AND q.status = 'published'
        AND (
          p.is_correct = FALSE
          OR p.is_blank = TRUE
          OR p.is_doubtful = TRUE
          OR (p.answered_at IS NOT NULL AND q.difficulty = 'hard')
          OR (p.next_review_at IS NOT NULL AND p.next_review_at <= NOW())
          OR (p.answered_at IS NOT NULL AND p.fsrs_box <= 1)
        )
      ORDER BY p.last_reviewed_at DESC NULLS LAST, p.answered_at DESC NULLS LAST
      LIMIT 600
    `, [req.user.id]);

    const now = Date.now();
    const mapPreview = r => ({
      id: r.id,
      subjectId: r.subject_id,
      subtopic: r.subtopic,
      difficulty: r.difficulty,
      year: r.year,
      stemPreview: r.stem_preview || '',
      hasNote: Boolean(r.has_note)
    });

    const wrong = rows.filter(r => r.is_correct === false).map(mapPreview);
    const blank = rows.filter(r => r.is_blank === true).map(mapPreview);
    const hard = rows.filter(r => r.answered_at !== null && r.difficulty === 'hard').map(mapPreview);
    const fsrs = rows.filter(r =>
      r.is_doubtful === true ||
      (r.next_review_at && new Date(r.next_review_at).getTime() <= now) ||
      (r.answered_at !== null && Number(r.fsrs_box) <= 1)
    ).map(mapPreview);

    res.json({
      authenticated: true,
      boxes: { wrong, blank, hard, fsrs }
    });
  } catch (err) {
    console.error('Review boxes error:', err);
    res.status(500).json({ error: 'خطا در دریافت باکس‌های مرور هوشمند.' });
  }
});

// ۷. صفحه بوکمارک‌ها و یادداشت‌های من با تفکیک مبحثی هوشمند
app.get('/api/bookmarks', optionalAuth, async (req, res) => {
  try {
    if (!req.user) {
      return res.json({ authenticated: false, items: [] });
    }
    const filter = req.query.filter === 'notes' ? 'notes' : 'bookmarks';
    const whereClause = filter === 'notes'
      ? `p.user_id = $1 AND q.status = 'published' AND COALESCE(LENGTH(TRIM(p.personal_note)), 0) > 0`
      : `p.user_id = $1 AND q.status = 'published' AND p.is_bookmarked = TRUE`;

    const { rows } = await query(`
      SELECT q.id, q.subject_id, q.subtopic, q.year, q.difficulty, q.stem, q.reference, q.is_vip,
             p.is_correct, p.answered_at, p.is_bookmarked, p.is_doubtful, p.personal_note, p.explanation_highlights
      FROM user_question_progress p
      JOIN questions q ON q.id = p.question_id
      WHERE ${whereClause}
      ORDER BY q.subject_id ASC, q.subtopic ASC, p.answered_at DESC NULLS LAST
    `, [req.user.id]);

    res.json({
      authenticated: true,
      items: rows.map(r => ({
        id: r.id,
        subjectId: r.subject_id,
        subtopic: r.subtopic,
        year: r.year,
        difficulty: r.difficulty,
        reference: r.reference,
        stemPreview: r.stem.length > 140 ? r.stem.slice(0, 140) + '...' : r.stem,
        isBookmarked: Boolean(r.is_bookmarked),
        isDoubtful: Boolean(r.is_doubtful),
        userStatus: r.answered_at ? (r.is_correct ? 'correct' : 'wrong') : 'unsolved',
        personalNote: r.personal_note || '',
        highlightCount: Array.isArray(r.explanation_highlights) ? r.explanation_highlights.length : 0
      }))
    });
  } catch (err) {
    res.status(500).json({ error: 'خطا در دریافت بوکمارک‌ها.' });
  }
});

// ۸. گزارش و آنالیز مو به موی عملکرد روزانه
app.get('/api/analytics/daily', optionalAuth, async (req, res) => {
  try {
    const subjRes = await query('SELECT id, name, color FROM subjects ORDER BY sort_order ASC');
    const todayStr = getTehranDateString();
    if (!req.user) {
      return res.json({
        authenticated: false,
        report: summarizeDailyReport([], subjRes.rows, todayStr)
      });
    }
    const { rows } = await query(`
      SELECT activity_date, subject_id, tests_count, correct_count, wrong_count, blank_count, study_seconds
      FROM user_daily_activity
      WHERE user_id = $1
      ORDER BY activity_date DESC
      LIMIT 120
    `, [req.user.id]);

    res.json({
      authenticated: true,
      report: summarizeDailyReport(rows, subjRes.rows, todayStr)
    });
  } catch (err) {
    console.error('Daily analytics error:', err);
    res.status(500).json({ error: 'خطا در دریافت گزارش روزانه.' });
  }
});

// ۹. دستیار مطالعه شخصی (تحلیل ۲۷ زمینه + چارت + جدول + نقشه راه شخصی)
app.get('/api/analytics/assistant', optionalAuth, async (req, res) => {
  try {
    const [subjRes, metaRes, totalQRes] = await Promise.all([
      query(`
        SELECT s.*, COALESCE(qagg.cnt, 0)::int AS available_questions
        FROM subjects s
        LEFT JOIN (SELECT subject_id, COUNT(*) AS cnt FROM questions WHERE status = 'published' GROUP BY subject_id) qagg ON qagg.subject_id = s.id
        ORDER BY s.sort_order ASC
      `),
      query(`SELECT value FROM app_meta WHERE key = 'main'`),
      query(`SELECT COUNT(*)::int AS total FROM questions WHERE status = 'published'`)
    ]);

    const meta = metaRes.rows[0]?.value || {};
    const examTs = meta.examDate ? new Date(meta.examDate).getTime() : Date.now() + 150 * 86400000;
    const daysLeft = Math.max(1, Math.ceil((examTs - Date.now()) / 86400000));

    let progressRows = [];
    let dailyRows = [];
    if (req.user) {
      const [pRes, dRes] = await Promise.all([
        query(`
          SELECT p.answered_at, p.is_correct, p.is_blank, p.is_doubtful, p.is_bookmarked,
                 p.time_spent_sec, p.fsrs_box, q.subject_id, q.difficulty, q.cycle54_tag
          FROM user_question_progress p
          JOIN questions q ON q.id = p.question_id
          WHERE p.user_id = $1 AND q.status = 'published'
        `, [req.user.id]),
        query(`
          SELECT activity_date, subject_id, tests_count, study_seconds
          FROM user_daily_activity
          WHERE user_id = $1
          ORDER BY activity_date DESC
          LIMIT 60
        `, [req.user.id])
      ]);
      progressRows = pRes.rows;
      dailyRows = dRes.rows;
    }

    const report = buildStudyAssistantReport({
      subjects: subjRes.rows.map(s => ({
        id: s.id,
        name: s.name,
        weight: s.weight,
        count: s.exam_count,
        cycle54New: Boolean(s.cycle54_new),
        color: s.color,
        availableQuestions: s.available_questions
      })),
      progressRows,
      dailyRows,
      daysLeft,
      totalBank: totalQRes.rows[0]?.total || 0,
      todayStr: getTehranDateString()
    });

    res.json({
      authenticated: Boolean(req.user),
      report
    });
  } catch (err) {
    console.error('Study assistant error:', err);
    res.status(500).json({ error: 'خطا در تحلیل دستیار مطالعه.' });
  }
});

async function loadAiConfig() {
  try {
    const { rows } = await query(`SELECT value FROM app_meta WHERE key = 'ai_config'`);
    return sanitizeAiConfig(rows[0]?.value || {});
  } catch {
    return sanitizeAiConfig({});
  }
}

function checkAiAccess(user, runtime, featureLabel = 'سرویس هوش مصنوعی') {
  if (user.role === 'admin') return { allowed: true };
  const vip = isUserVip(user);
  if (runtime.userAccess === 'admin_only') {
    return {
      allowed: false,
      status: 403,
      error: `${featureLabel} در حال حاضر فقط برای مدیران سیستم فعال است.`
    };
  }
  if (runtime.userAccess === 'vip' && !vip) {
    return {
      allowed: false,
      status: 403,
      vipRequired: true,
      error: `استفاده از ${featureLabel} ویژه مشترکین VIP است.`
    };
  }
  return { allowed: true };
}

async function reserveAiQuota(user, runtime, today) {
  if (user.role === 'admin') return { ok: true, reserved: false };
  const { rows } = await query(
    `INSERT INTO user_ai_usage (user_id, usage_date, generations_count, updated_at)
     VALUES ($1, $2, 1, NOW())
     ON CONFLICT (user_id, usage_date) DO UPDATE
     SET generations_count = user_ai_usage.generations_count + 1, updated_at = NOW()
     WHERE user_ai_usage.generations_count < $3
     RETURNING generations_count`,
    [user.id, today, runtime.dailyUserQuota]
  );
  if (rows.length === 0) {
    return {
      ok: false,
      status: 429,
      error: `سهمیه روزانه شما (${runtime.dailyUserQuota} نوبت استفاده از هوش مصنوعی) به پایان رسیده است. فردا دوباره تلاش کنید.`
    };
  }
  return { ok: true, reserved: true };
}

async function releaseAiQuotaReservation(userId, today) {
  await query(
    `UPDATE user_ai_usage
     SET generations_count = GREATEST(0, generations_count - 1), updated_at = NOW()
     WHERE user_id = $1 AND usage_date = $2`,
    [userId, today]
  );
}

// ================= AI Clinical Tutor (Auth + VIP + Quota Protected + @google/genai / Admin Manual API) =================
app.post('/api/ai/tutor', aiLimiter, requireAuth, async (req, res) => {
  const today = getTehranDateString();
  let quotaReserved = false;
  try {
    const { questionId, lessonId } = req.body;
    const prompt = String(req.body.prompt || '').trim();
    if (prompt.length < 2 || prompt.length > 1000) {
      return res.status(400).json({ error: 'سوال بالینی خود را بین ۲ تا ۱۰۰۰ کاراکتر وارد کنید.' });
    }

    const aiConfig = await loadAiConfig();
    const runtime = getAiRuntimeStatus(aiConfig);
    const access = checkAiAccess(req.user, runtime, 'استاد هوشمند بالینی');
    if (!access.allowed) {
      return res.status(access.status).json({ error: access.error, vipRequired: Boolean(access.vipRequired) });
    }

    const vip = isUserVip(req.user);
    let question = null;
    let lesson = null;

    if (questionId) {
      const r = await query(`SELECT * FROM questions WHERE id = $1 AND status = 'published'`, [String(questionId)]);
      question = r.rows[0] || null;
      if (!question) {
        return res.status(404).json({ error: 'سوال انتخاب‌شده یافت نشد.' });
      }
      if (question.is_vip && !vip) {
        return res.status(403).json({ error: 'استاد هوشمند برای سوالات VIP فقط برای مشترکین ویژه فعال است.', vipRequired: true });
      }
    }
    if (lessonId) {
      const r = await query('SELECT * FROM lessons WHERE id = $1', [String(lessonId)]);
      lesson = r.rows[0] || null;
      if (!lesson) {
        return res.status(404).json({ error: 'درسنامه انتخاب‌شده یافت نشد.' });
      }
      if (lesson.is_vip && !vip) {
        return res.status(403).json({ error: 'استاد هوشمند برای درسنامه‌های VIP فقط برای مشترکین ویژه فعال است.', vipRequired: true });
      }
    }

    const reservation = await reserveAiQuota(req.user, runtime, today);
    if (!reservation.ok) {
      return res.status(reservation.status).json({ error: reservation.error });
    }
    quotaReserved = reservation.reserved;

    const contextText = question
      ? `سوال دستیاری: ${question.stem}\nگزینه‌ها: ${(question.options || []).join(' | ')}\nپاسخ صحیح: ${(question.options || [])[question.correct_index]}\nمنبع: ${question.reference}\nتوضیح: ${question.explanation}`
      : lesson
        ? `درسنامه: ${lesson.title}\nمنبع: ${lesson.reference}\nاولین اقدام: ${lesson.first_step || ''}\nدرمان: ${lesson.best_treatment || ''}\nتله طراح: ${lesson.trap || ''}\nنکات: ${(lesson.pearls || []).join(' - ')}`
        : 'آزمون دستیاری پزشکی ایران دوره ۵۴';

    const { text, engineInfo } = await generateTextWithAi({
      config: aiConfig,
      systemInstruction: 'تو استاد برتر آزمون دستیاری پزشکی ایران (دوره ۵۴ - رفرنس‌های هریسون ۲۲، لارنس ۷، امینوف ۱۱، نلسون ۹، بکمن ۹) هستی. کوتاه، دقیق، بالینی و به فارسی روان پاسخ بده.',
      prompt: `زمینه:\n${contextText}\n\nسوال داوطلب:\n${prompt}`,
      expectJson: false
    });
    res.json({ reply: text, source: engineInfo.mode === 'manual' ? 'manual-api' : 'gemini', model: engineInfo.model });
  } catch (err) {
    if (quotaReserved && (!err.status || err.status >= 500)) {
      await releaseAiQuotaReservation(req.user.id, today).catch(() => {});
    }
    res.status(err.status || 500).json({ error: err.message || 'خطا در پردازش سوال بالینی.' });
  }
});

// ================= AI Residency Question Generator Engine (Lesson + National Exam Alignment) =================
app.get('/api/ai/status', requireAuth, async (req, res) => {
  try {
    const aiConfig = await loadAiConfig();
    const runtime = getAiRuntimeStatus(aiConfig);
    const isAdmin = req.user.role === 'admin';
    const vip = isUserVip(req.user);
    const today = getTehranDateString();

    const [usageRes, countsRes] = await Promise.all([
      query('SELECT generations_count FROM user_ai_usage WHERE user_id = $1 AND usage_date = $2', [req.user.id, today]),
      query(`
        SELECT
          (SELECT COUNT(*)::int FROM lessons) AS total_lessons,
          (SELECT COUNT(*)::int FROM questions WHERE status = 'published') AS total_benchmarks
      `)
    ]);

    const usedToday = usageRes.rows[0]?.generations_count || 0;
    const accessAllowed = isAdmin
      || runtime.userAccess === 'all'
      || (runtime.userAccess === 'vip' && vip);

    res.json({
      enabled: runtime.activeReady,
      accessAllowed,
      userAccess: runtime.userAccess,
      isAdmin,
      usedToday,
      dailyQuota: isAdmin ? 999 : runtime.dailyUserQuota,
      remainingToday: isAdmin ? 999 : Math.max(0, runtime.dailyUserQuota - usedToday),
      totalLessons: countsRes.rows[0]?.total_lessons || 0,
      totalBenchmarks: countsRes.rows[0]?.total_benchmarks || 0
    });
  } catch {
    res.status(500).json({ error: 'خطا در بررسی وضعیت موتور سوال‌سازی هوشمند.' });
  }
});

app.post('/api/ai/generate-questions', aiLimiter, requireAuth, async (req, res) => {
  const today = getTehranDateString();
  let quotaReserved = false;
  try {
    const aiConfig = await loadAiConfig();
    const runtime = getAiRuntimeStatus(aiConfig);
    const isAdmin = req.user.role === 'admin';
    const vip = isUserVip(req.user);

    const access = checkAiAccess(req.user, runtime, 'موتور سوال‌سازی هوشمند');
    if (!access.allowed) {
      return res.status(access.status).json({ error: access.error, vipRequired: Boolean(access.vipRequired) });
    }

    const lessonId = String(req.body.lessonId || '').trim();
    if (!lessonId) {
      return res.status(400).json({ error: 'لطفاً یک درسنامه را به عنوان منبع سوال‌سازی انتخاب کنید.' });
    }

    const lessonRes = await query('SELECT * FROM lessons WHERE id = $1', [lessonId]);
    const lesson = lessonRes.rows[0];
    if (!lesson) {
      return res.status(404).json({ error: 'درسنامه انتخاب‌شده یافت نشد.' });
    }
    if (lesson.is_vip && !vip && !isAdmin) {
      return res.status(403).json({ error: 'این درسنامه ویژه مشترکین VIP است.', vipRequired: true });
    }

    const reservation = await reserveAiQuota(req.user, runtime, today);
    if (!reservation.ok) {
      return res.status(reservation.status).json({ error: reservation.error });
    }
    quotaReserved = reservation.reserved;

    const maxAllowedCount = isAdmin ? 10 : 5;
    const count = Math.max(1, Math.min(maxAllowedCount, Number(req.body.count) || 3));
    const difficulty = ['easy', 'medium', 'hard', 'mixed'].includes(req.body.difficulty)
      ? req.body.difficulty
      : 'mixed';
    const style = ['konkur_mirror', 'clinical_vignette', 'first_step', 'treatment'].includes(req.body.style)
      ? req.body.style
      : 'konkur_mirror';

    const [subjectsRes, candidatesRes] = await Promise.all([
      query('SELECT id, name FROM subjects'),
      query(
        `SELECT id, subject_id, subtopic, year, difficulty, reference, stem, options, correct_index
         FROM questions
         WHERE subject_id = $1 AND status = 'published'
         ORDER BY created_at DESC
         LIMIT 250`,
        [lesson.subject_id]
      )
    ]);

    const validSubjectIds = new Set(subjectsRes.rows.map((s) => s.id));
    const subjectRow = subjectsRes.rows.find((s) => s.id === lesson.subject_id);
    const subjectName = subjectRow ? subjectRow.name : lesson.subject_id;

    const result = await generateAlignedQuestions({
      config: aiConfig,
      lesson,
      subjectName,
      candidateQuestions: candidatesRes.rows,
      validSubjectIds,
      count,
      difficulty,
      style
    });

    res.json({
      lesson: {
        id: lesson.id,
        subjectId: lesson.subject_id,
        subjectName,
        title: lesson.title,
        subtopic: lesson.subtopic,
        reference: lesson.reference
      },
      questions: result.questions,
      benchmarksUsed: result.benchmarksUsed,
      engineInfo: isAdmin ? result.engineInfo : { mode: 'managed' }
    });
  } catch (err) {
    if (quotaReserved && (!err.status || err.status >= 500)) {
      await releaseAiQuotaReservation(req.user.id, today).catch(() => {});
    }
    res.status(err.status || 500).json({ error: err.message || 'خطا در تولید سوالات هوشمند.' });
  }
});

// ذخیره سوالات تولیدشده توسط AI در بانک سوالات عمومی و اتصال به درسنامه (ویژه ادمین)
app.post('/api/admin/ai/save-generated', requireAdmin, async (req, res) => {
  try {
    const rawQuestions = Array.isArray(req.body.questions) ? req.body.questions : [];
    const lessonId = String(req.body.lessonId || '').trim();
    if (!rawQuestions.length || rawQuestions.length > 25) {
      return res.status(400).json({ error: 'حداقل ۱ و حداکثر ۲۵ سوال برای ذخیره ارسال کنید.' });
    }

    const subjRes = await query('SELECT id FROM subjects');
    const validSubjectIds = new Set(subjRes.rows.map((r) => r.id));
    const analysis = analyzeQuestionsBatch(rawQuestions, { validSubjectIds });
    if (analysis.validQuestions.length === 0) {
      return res.status(400).json({ error: 'هیچ سوال معتبری برای ثبت در بانک وجود نداشت.' });
    }

    const savedIds = [];
    let skippedDuplicates = 0;

    await withTransaction(async (client) => {
      for (let i = 0; i < analysis.validQuestions.length; i++) {
        const q = analysis.validQuestions[i].question;
        const stemHash = computeStemHash(q.subjectId, q.stem);
        const newId = 'q-ai-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
        const sp = `sp_ai_save_${i}`;
        await client.query(`SAVEPOINT ${sp}`);
        try {
          const ins = await client.query(
            `INSERT INTO questions
              (id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, stem_hash, options, correct_index, explanation, trap_note, image_url, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,'published')
             ON CONFLICT (stem_hash) DO NOTHING
             RETURNING id`,
            [
              newId, q.subjectId, q.subtopic, q.year, q.difficulty, Boolean(q.isVip), Boolean(q.cycle54Tag),
              q.reference, q.stem, stemHash, JSON.stringify(q.options), q.correctIndex,
              q.explanation, q.trapNote, sanitizeImageUrl(q.imageUrl)
            ]
          );
          await client.query(`RELEASE SAVEPOINT ${sp}`);
          if (ins.rows.length > 0) savedIds.push(ins.rows[0].id);
          else skippedDuplicates++;
        } catch {
          await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
        }
      }

      if (lessonId && savedIds.length > 0) {
        const lRes = await client.query('SELECT linked_question_ids FROM lessons WHERE id = $1', [lessonId]);
        if (lRes.rows.length > 0) {
          const existing = Array.isArray(lRes.rows[0].linked_question_ids) ? lRes.rows[0].linked_question_ids : [];
          const merged = Array.from(new Set([...existing, ...savedIds]));
          await client.query('UPDATE lessons SET linked_question_ids = $1::jsonb, updated_at = NOW() WHERE id = $2', [JSON.stringify(merged), lessonId]);
        }
      }

      if (savedIds.length > 0) {
        await client.query(
          `INSERT INTO app_meta (key, value) VALUES ('questions_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
        );
      }
    });

    res.status(201).json({
      savedCount: savedIds.length,
      skippedDuplicates,
      savedIds,
      message: savedIds.length > 0
        ? `${savedIds.length} سوال هوشمند با موفقیت به بانک سوالات اضافه و به درسنامه متصل شد.`
        : 'تمام سوالات انتخاب‌شده قبلاً در بانک سوالات ثبت شده بودند.'
    });
  } catch {
    res.status(500).json({ error: 'خطا در ذخیره سوالات هوشمند در بانک تست.' });
  }
});

// ================= AI Clinical Study Capsule Generator (Cycle 54 — 1406) =================
app.post('/api/ai/generate-capsule', aiLimiter, requireAuth, async (req, res) => {
  const today = getTehranDateString();
  let quotaReserved = false;
  try {
    const aiConfig = await loadAiConfig();
    const runtime = getAiRuntimeStatus(aiConfig);
    const isAdmin = req.user.role === 'admin';

    const access = checkAiAccess(req.user, runtime, 'تولید هوشمند کپسول درسی');
    if (!access.allowed) {
      return res.status(access.status).json({ error: access.error, vipRequired: Boolean(access.vipRequired) });
    }

    const subjectId = String(req.body.subjectId || '').trim();
    const rawScientificText = String(req.body.rawScientificText || '').trim();
    const iranGuidelineText = String(req.body.iranGuidelineText || '').trim();
    const topicTitle = String(req.body.topicTitle || '').trim().slice(0, 180);
    const cycle54Chapter = String(req.body.cycle54Chapter || '').trim().slice(0, 220);
    const conceptId = String(req.body.conceptId || '').trim().slice(0, 80);
    const linkPastQuestions = req.body.linkPastQuestions !== false;

    if (!subjectId) {
      return res.status(400).json({ error: 'لطفاً درس مرتبط را انتخاب کنید.' });
    }
    if (rawScientificText.length < 30 || rawScientificText.length > 30000) {
      return res.status(400).json({ error: 'متن خام علمی (StatPearls / MSD Manual) باید بین ۳۰ تا ۳۰٬۰۰۰ کاراکتر باشد.' });
    }
    if (iranGuidelineText.length > 15000) {
      return res.status(400).json({ error: 'متن پروتکل کشوری وزارت بهداشت نباید بیشتر از ۱۵٬۰۰۰ کاراکتر باشد.' });
    }

    const subjRes = await query('SELECT id, name FROM subjects WHERE id = $1', [subjectId]);
    const subjectRow = subjRes.rows[0];
    if (!subjectRow) {
      return res.status(400).json({ error: 'کد درس انتخاب‌شده معتبر نیست.' });
    }

    const reservation = await reserveAiQuota(req.user, runtime, today);
    if (!reservation.ok) {
      return res.status(reservation.status).json({ error: reservation.error });
    }
    quotaReserved = reservation.reserved;

    let candidateQuestions = [];
    if (linkPastQuestions) {
      const qRes = await query(
        `SELECT id, subject_id, subtopic, year, difficulty, reference, stem, options, correct_index
         FROM questions
         WHERE subject_id = $1 AND status = 'published'
         ORDER BY created_at DESC
         LIMIT 250`,
        [subjectId]
      );
      candidateQuestions = qRes.rows;
    }

    const result = await generateStudyCapsule({
      config: aiConfig,
      subjectId: subjectRow.id,
      subjectName: subjectRow.name,
      conceptId,
      topicTitle,
      cycle54Chapter,
      rawScientificText,
      iranGuidelineText,
      candidateQuestions
    });

    res.json({
      capsule: result.capsule,
      rawJson: result.rawJson,
      matchedQuestions: result.matchedQuestions,
      pastQuestionsAnalyzed: result.pastQuestionsAnalyzed,
      engineInfo: isAdmin ? result.engineInfo : { mode: 'managed' }
    });
  } catch (err) {
    if (quotaReserved && (!err.status || err.status >= 500)) {
      await releaseAiQuotaReservation(req.user.id, today).catch(() => {});
    }
    res.status(err.status || 500).json({ error: err.message || 'خطا در تولید کپسول درسی بالینی.' });
  }
});

// ذخیره یا بروزرسانی کپسول درسی بالینی در پایگاه‌داده با شناسه یکتای concept_id (ویژه ادمین)
app.post('/api/admin/capsules', requireAdmin, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const payload = body.rawJson && typeof body.rawJson === 'object'
      ? { ...body.rawJson, ...(body.capsule || {}) }
      : (body.capsule && typeof body.capsule === 'object' ? body.capsule : body);

    const subjectId = String(body.subjectId || payload.subject_id || payload.subjectId || '').trim();
    if (!subjectId) {
      return res.status(400).json({ error: 'انتخاب درس برای ثبت کپسول الزامی است.' });
    }
    const subjRes = await query('SELECT id FROM subjects WHERE id = $1', [subjectId]);
    if (subjRes.rows.length === 0) {
      return res.status(400).json({ error: 'کد درس نامعتبر است.' });
    }

    const requestedIds = Array.isArray(payload.matched_question_ids || payload.linkedQuestionIds)
      ? (payload.matched_question_ids || payload.linkedQuestionIds).map(String).filter(Boolean).slice(0, 50)
      : [];

    let validQuestionRows = [];
    if (requestedIds.length > 0) {
      const qCheck = await query(
        'SELECT id, year, subtopic, stem FROM questions WHERE id = ANY($1::text[])',
        [requestedIds]
      );
      validQuestionRows = qCheck.rows;
    }

    const verifiedIds = validQuestionRows.map(r => r.id);
    const sanitizedPayload = {
      ...payload,
      matched_question_ids: verifiedIds,
      linkedQuestionIds: verifiedIds
    };

    const { capsule, rawJson } = normalizeStudyCapsulePayload(sanitizedPayload, {
      subjectId,
      fallbackConceptId: sanitizeConceptId(payload.concept_id || payload.conceptId, subjectId, payload.title),
      fallbackTitle: payload.title,
      fallbackChapter: payload.cycle54_reference || payload.cycle54Chapter || payload.reference,
      candidateQuestions: validQuestionRows
    });

    if (!capsule.title || !capsule.summary) {
      return res.status(400).json({ error: 'عنوان و خلاصه بالینی کپسول برای ثبت در دیتابیس الزامی است.' });
    }

    const newId = 'cap-ai-' + crypto.randomBytes(5).toString('hex');
    const { rows } = await query(`
      INSERT INTO study_capsules (
        id, concept_id, subject_id, micro_topic, title, reference, cycle54_chapter,
        duration_min, summary, initial_test, gold_standard, first_line_therapy,
        contraindications, iran_guideline_notes, key_table, takeaways, clinical_traps,
        linked_question_ids, raw_capsule_json, updated_at
      )
      VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15::jsonb,$16::jsonb,$17::jsonb,$18::jsonb,$19::jsonb,NOW()
      )
      ON CONFLICT (concept_id) DO UPDATE SET
        subject_id = EXCLUDED.subject_id,
        micro_topic = EXCLUDED.micro_topic,
        title = EXCLUDED.title,
        reference = EXCLUDED.reference,
        cycle54_chapter = EXCLUDED.cycle54_chapter,
        duration_min = EXCLUDED.duration_min,
        summary = EXCLUDED.summary,
        initial_test = EXCLUDED.initial_test,
        gold_standard = EXCLUDED.gold_standard,
        first_line_therapy = EXCLUDED.first_line_therapy,
        contraindications = EXCLUDED.contraindications,
        iran_guideline_notes = EXCLUDED.iran_guideline_notes,
        key_table = EXCLUDED.key_table,
        takeaways = EXCLUDED.takeaways,
        clinical_traps = EXCLUDED.clinical_traps,
        linked_question_ids = EXCLUDED.linked_question_ids,
        raw_capsule_json = EXCLUDED.raw_capsule_json,
        updated_at = NOW()
      RETURNING *
    `, [
      newId,
      capsule.conceptId,
      capsule.subjectId,
      capsule.microTopic,
      capsule.title,
      capsule.reference,
      capsule.cycle54Chapter,
      capsule.durationMin,
      capsule.summary,
      capsule.initialTest,
      capsule.goldStandard,
      capsule.firstLineTherapy,
      JSON.stringify(capsule.contraindications || []),
      capsule.iranGuidelineNotes,
      capsule.keyTable ? JSON.stringify(capsule.keyTable) : null,
      JSON.stringify(capsule.takeaways || []),
      JSON.stringify(capsule.clinicalTraps || []),
      JSON.stringify(capsule.linkedQuestionIds || []),
      JSON.stringify(rawJson)
    ]);

    const saved = formatStudyCapsuleRow(rows[0]);
    res.status(201).json({
      capsule: saved,
      message: `کپسول درسی با شناسه یکتای «${saved.conceptId}» در پایگاه‌داده ذخیره شد و به ${saved.linkedQuestionIds.length} سوال متصل گردید.`
    });
  } catch (err) {
    console.error('Save study capsule error:', err);
    res.status(500).json({ error: 'خطا در ذخیره کپسول درسی بالینی.' });
  }
});

app.delete('/api/admin/capsules/:id', requireAdmin, async (req, res) => {
  try {
    const target = String(req.params.id || '').trim();
    const r = await query(
      'DELETE FROM study_capsules WHERE id = $1 OR concept_id = $1 RETURNING id, concept_id',
      [target]
    );
    if (r.rows.length === 0) return res.status(404).json({ error: 'کپسول درسی یافت نشد.' });
    res.json({ message: `کپسول «${r.rows[0].concept_id}» حذف شد.` });
  } catch {
    res.status(500).json({ error: 'خطا در حذف کپسول درسی.' });
  }
});

// ================= Payments (Sandbox + Zibal + Zarinpal + 100% Free Coupon) =================
async function activateUserSubscriptionTx(client, userId, days) {
  const { rows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
  const user = rows[0];
  if (!user) return null;
  const baseTime = user.vip_until && new Date(user.vip_until).getTime() > Date.now()
    ? new Date(user.vip_until).getTime()
    : Date.now();
  const nextVipUntil = new Date(baseTime + days * 86400000).toISOString();
  const upd = await client.query('UPDATE users SET vip_until = $1 WHERE id = $2 RETURNING *', [nextVipUntil, userId]);
  return upd.rows[0];
}

async function validateCouponForUser(couponCode, userId) {
  const code = String(couponCode || '').trim().toUpperCase();
  if (!code) return null;
  const { rows } = await query(
    'SELECT code, percent, label, max_uses, used_count FROM coupons WHERE UPPER(code) = $1 AND active = TRUE',
    [code]
  );
  const coupon = rows[0];
  if (!coupon) {
    const err = new Error('کد تخفیف نامعتبر یا منقضی است.');
    err.status = 404;
    throw err;
  }
  if (coupon.max_uses !== null && Number(coupon.used_count || 0) >= Number(coupon.max_uses)) {
    const err = new Error('ظرفیت استفاده از این کد تخفیف به پایان رسیده است.');
    err.status = 400;
    throw err;
  }
  if (userId) {
    const red = await query(
      'SELECT 1 FROM coupon_redemptions WHERE UPPER(coupon_code) = $1 AND user_id = $2',
      [coupon.code.toUpperCase(), userId]
    );
    if (red.rows.length > 0) {
      const err = new Error('شما قبلاً از این کد تخفیف استفاده کرده‌اید.');
      err.status = 409;
      throw err;
    }
  }
  return coupon;
}

async function recordCouponUsageTx(client, couponCode, userId, orderId, { strict = true } = {}) {
  if (!couponCode) return;
  const code = String(couponCode).trim().toUpperCase();
  const insRed = await client.query(
    `INSERT INTO coupon_redemptions (coupon_code, user_id, order_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (coupon_code, user_id) DO NOTHING
     RETURNING coupon_code`,
    [code, userId, orderId]
  );
  if (insRed.rows.length === 0) {
    if (strict) {
      const err = new Error('شما قبلاً از این کد تخفیف استفاده کرده‌اید.');
      err.status = 409;
      throw err;
    }
    return;
  }
  if (strict) {
    const upd = await client.query(
      `UPDATE coupons SET used_count = used_count + 1
       WHERE UPPER(code) = $1 AND active = TRUE AND (max_uses IS NULL OR used_count < max_uses)
       RETURNING code`,
      [code]
    );
    if (upd.rows.length === 0) {
      const err = new Error('ظرفیت استفاده از این کد تخفیف به پایان رسیده است.');
      err.status = 400;
      throw err;
    }
  } else {
    await client.query(`UPDATE coupons SET used_count = used_count + 1 WHERE UPPER(code) = $1`, [code]);
  }
}

app.post('/api/payment/coupon', paymentLimiter, optionalAuth, async (req, res) => {
  try {
    const coupon = await validateCouponForUser(req.body.code, req.user?.id || null);
    if (!coupon) return res.status(400).json({ error: 'لطفاً کد تخفیف را وارد کنید.' });
    res.json({ coupon: { code: coupon.code, percent: coupon.percent, label: coupon.label } });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'خطا در بررسی کد تخفیف.' });
  }
});

app.post('/api/payment/initiate', paymentLimiter, requireAuth, async (req, res) => {
  try {
    const { planId, couponCode } = req.body;
    const planRes = await query('SELECT * FROM plans WHERE id = $1', [String(planId || '')]);
    const plan = planRes.rows[0];
    if (!plan) return res.status(404).json({ error: 'پلن اشتراک یافت نشد.' });

    let discountPercent = 0;
    let appliedCoupon = null;
    if (couponCode && String(couponCode).trim()) {
      const validCoupon = await validateCouponForUser(couponCode, req.user.id);
      discountPercent = validCoupon.percent;
      appliedCoupon = validCoupon.code;
    }

    const finalAmountToman = Math.max(0, Math.round((plan.price * (100 - discountPercent)) / 100));
    const orderId = 'ORD-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();

    // حالت تخفیف ۱۰۰٪ (رایگان) — فعال‌سازی آنی بدون ارسال مبلغ صفر به درگاه
    if (finalAmountToman === 0) {
      const refId = 'FREE-' + crypto.randomBytes(4).toString('hex').toUpperCase();
      const updatedUser = await withTransaction(async (client) => {
        if (appliedCoupon) {
          await recordCouponUsageTx(client, appliedCoupon, req.user.id, orderId, { strict: true });
        }
        await client.query(`
          INSERT INTO payments (id, user_id, user_name, user_phone, plan_id, plan_title, days, original_price, discount_percent, coupon_code, amount_toman, gateway, status, ref_id, paid_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,'coupon','paid',$11,NOW())
        `, [orderId, req.user.id, req.user.name, req.user.phone, plan.id, plan.title, plan.days, plan.price, discountPercent, appliedCoupon, refId]);
        return activateUserSubscriptionTx(client, req.user.id, plan.days);
      });
      return res.json({
        mode: 'free_activated',
        orderId,
        refId,
        user: sanitizeUser(updatedUser),
        message: `اشتراک ${plan.title} با کد تخفیف ۱۰۰٪ بلافاصله فعال شد!`
      });
    }

    await query(`
      INSERT INTO payments (id, user_id, user_name, user_phone, plan_id, plan_title, days, original_price, discount_percent, coupon_code, amount_toman, gateway, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending')
    `, [orderId, req.user.id, req.user.name, req.user.phone, plan.id, plan.title, plan.days, plan.price, discountPercent, appliedCoupon, finalAmountToman, PAYMENT_MODE]);

    const baseUrl = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');

    // درگاه واقعی زیبال (Zibal)
    if (PAYMENT_MODE === 'zibal' && process.env.ZIBAL_MERCHANT) {
      try {
        const zResp = await fetchWithTimeout('https://gateway.zibal.ir/v1/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            merchant: process.env.ZIBAL_MERCHANT,
            amount: finalAmountToman * 10,
            callbackUrl: `${baseUrl}/api/payment/callback/zibal?orderId=${orderId}`,
            orderId,
            description: `خرید ${plan.title} - رزیدنت‌پرو`
          })
        }, 15000);
        const zData = await zResp.json();
        if (zData.result === 100 && zData.trackId) {
          await query('UPDATE payments SET track_id = $1 WHERE id = $2', [String(zData.trackId), orderId]);
          return res.json({
            mode: 'redirect',
            gateway: 'zibal',
            orderId,
            paymentUrl: `https://gateway.zibal.ir/start/${zData.trackId}`
          });
        }
        await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [orderId]).catch(() => {});
        return res.status(502).json({ error: 'خطا در اتصال به درگاه زیبال: ' + (zData.message || zData.result) });
      } catch (e) {
        await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [orderId]).catch(() => {});
        return res.status(502).json({ error: 'عدم دسترسی به سرور زیبال: ' + e.message });
      }
    }

    // درگاه واقعی زرین‌پال (Zarinpal v4)
    if (PAYMENT_MODE === 'zarinpal' && process.env.ZARINPAL_MERCHANT) {
      try {
        const zpResp = await fetchWithTimeout('https://api.zarinpal.com/pg/v4/payment/request.json', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            merchant_id: process.env.ZARINPAL_MERCHANT,
            amount: finalAmountToman * 10,
            callback_url: `${baseUrl}/api/payment/callback/zarinpal?orderId=${orderId}`,
            description: `خرید ${plan.title} - رزیدنت‌پرو`
          })
        }, 15000);
        const zpData = await zpResp.json();
        if (zpData.data && zpData.data.code === 100 && zpData.data.authority) {
          await query('UPDATE payments SET authority = $1 WHERE id = $2', [String(zpData.data.authority), orderId]);
          return res.json({
            mode: 'redirect',
            gateway: 'zarinpal',
            orderId,
            paymentUrl: `https://www.zarinpal.com/pg/StartPay/${zpData.data.authority}`
          });
        }
        await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [orderId]).catch(() => {});
        return res.status(502).json({ error: 'خطا در اتصال به درگاه زرین‌پال.' });
      } catch (e) {
        await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [orderId]).catch(() => {});
        return res.status(502).json({ error: 'عدم دسترسی به زرین‌پال: ' + e.message });
      }
    }

    // حالت آزمایشی Sandbox
    res.json({
      mode: 'sandbox',
      gateway: 'sandbox',
      orderId,
      amountToman: finalAmountToman,
      planTitle: plan.title,
      days: plan.days
    });
  } catch (err) {
    if (!err.status) console.error('Payment initiate error:', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'خطا در ایجاد سفارش پرداخت.' });
  }
});

app.post('/api/payment/sandbox-complete', paymentLimiter, requireAuth, async (req, res) => {
  if (PAYMENT_MODE !== 'sandbox') {
    return res.status(403).json({ error: 'درگاه آزمایشی غیرفعال است.' });
  }
  try {
    const { orderId, success = true } = req.body;
    const tx = await withTransaction(async (client) => {
      const pRes = await client.query(
        'SELECT * FROM payments WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [String(orderId || ''), req.user.id]
      );
      const payment = pRes.rows[0];
      if (!payment) {
        const err = new Error('سفارش یافت نشد.');
        err.status = 404;
        throw err;
      }
      if (payment.status === 'paid') {
        const uRes = await client.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
        return { alreadyPaid: true, refId: payment.ref_id, user: uRes.rows[0], planTitle: payment.plan_title };
      }
      if (!success) {
        await client.query(`UPDATE payments SET status = 'failed' WHERE id = $1`, [payment.id]);
        return { cancelled: true };
      }

      const refId = 'SBX-' + Math.floor(10000000 + Math.random() * 90000000);
      if (payment.coupon_code) {
        await recordCouponUsageTx(client, payment.coupon_code, req.user.id, payment.id, { strict: true });
      }
      await client.query(
        `UPDATE payments SET status = 'paid', ref_id = $1, paid_at = NOW() WHERE id = $2`,
        [refId, payment.id]
      );
      const updatedUser = await activateUserSubscriptionTx(client, req.user.id, payment.days);
      return { refId, user: updatedUser, planTitle: payment.plan_title };
    });

    if (tx.cancelled) return res.json({ success: false, message: 'تراکنش توسط کاربر لغو شد.' });
    res.json({
      success: true,
      refId: tx.refId,
      user: sanitizeUser(tx.user),
      message: `اشتراک ${tx.planTitle} با موفقیت فعال شد!`
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'خطا در تکمیل پرداخت.' });
  }
});

// Callback زیبال (با قفل تراکنش، چک مبلغ، انطباق شناسه و جلوگیری از شارژ تکراری)
app.get('/api/payment/callback/zibal', async (req, res) => {
  const { orderId, trackId, success } = req.query;
  if (!orderId || !trackId || String(success) !== '1') {
    if (orderId) await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [String(orderId)]).catch(() => {});
    return res.redirect('/?payment=failed');
  }

  try {
    const pCheck = await query('SELECT * FROM payments WHERE id = $1', [String(orderId)]);
    const payment = pCheck.rows[0];
    if (!payment) return res.redirect('/?payment=failed');
    if (payment.status === 'paid') return res.redirect(`/?payment=success&ref=${encodeURIComponent(payment.ref_id || '')}`);
    if (
      payment.status !== 'pending' ||
      payment.gateway !== 'zibal' ||
      !payment.track_id ||
      String(payment.track_id) !== String(trackId)
    ) {
      return res.redirect('/?payment=failed');
    }

    const vResp = await fetchWithTimeout('https://gateway.zibal.ir/v1/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchant: process.env.ZIBAL_MERCHANT, trackId: Number(trackId) })
    }, 15000);
    const vData = await vResp.json();

    const expectedRial = payment.amount_toman * 10;
    const amountOk = vData.amount !== undefined && vData.amount !== null && Number(vData.amount) === expectedRial;
    const orderOk = !vData.orderId || String(vData.orderId) === String(payment.id);

    if (vData.result === 100 && amountOk && orderOk) {
      const refId = String(vData.refNumber || trackId);
      const settled = await withTransaction(async (client) => {
        const lock = await client.query(
          'SELECT status, gateway, track_id, ref_id, user_id, days, coupon_code FROM payments WHERE id = $1 FOR UPDATE',
          [payment.id]
        );
        const locked = lock.rows[0];
        if (!locked) return { ok: false };
        if (locked.status === 'paid') return { ok: true, refId: locked.ref_id || refId };
        if (locked.status !== 'pending' || locked.gateway !== 'zibal' || String(locked.track_id || '') !== String(trackId)) {
          return { ok: false };
        }
        if (locked.coupon_code) {
          await recordCouponUsageTx(client, locked.coupon_code, locked.user_id, payment.id, { strict: false });
        }
        await client.query(`UPDATE payments SET status = 'paid', ref_id = $1, paid_at = NOW() WHERE id = $2`, [refId, payment.id]);
        await activateUserSubscriptionTx(client, locked.user_id, locked.days);
        return { ok: true, refId };
      });
      if (settled.ok) {
        return res.redirect(`/?payment=success&ref=${encodeURIComponent(settled.refId)}`);
      }
      return res.redirect('/?payment=failed');
    }
  } catch (e) {
    console.error('Zibal verify error:', e.message);
  }
  await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [String(orderId)]).catch(() => {});
  res.redirect('/?payment=failed');
});

// Callback زرین‌پال v4 (با قفل تراکنش، انطباق authority و جلوگیری از شارژ تکراری)
app.get('/api/payment/callback/zarinpal', async (req, res) => {
  const { orderId, Authority, Status } = req.query;
  if (!orderId || String(Status) !== 'OK' || !Authority) {
    if (orderId) await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [String(orderId)]).catch(() => {});
    return res.redirect('/?payment=failed');
  }

  try {
    const pCheck = await query('SELECT * FROM payments WHERE id = $1', [String(orderId)]);
    const payment = pCheck.rows[0];
    if (!payment) return res.redirect('/?payment=failed');
    if (payment.status === 'paid') return res.redirect(`/?payment=success&ref=${encodeURIComponent(payment.ref_id || '')}`);
    if (
      payment.status !== 'pending' ||
      payment.gateway !== 'zarinpal' ||
      !payment.authority ||
      String(payment.authority) !== String(Authority)
    ) {
      return res.redirect('/?payment=failed');
    }

    const vResp = await fetchWithTimeout('https://api.zarinpal.com/pg/v4/payment/verify.json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        merchant_id: process.env.ZARINPAL_MERCHANT,
        amount: payment.amount_toman * 10,
        authority: String(Authority)
      })
    }, 15000);
    const vData = await vResp.json();
    const code = vData?.data?.code;

    if (code === 100) {
      const refId = String(vData.data.ref_id || Authority);
      const settled = await withTransaction(async (client) => {
        const lock = await client.query(
          'SELECT status, gateway, authority, ref_id, user_id, days, coupon_code FROM payments WHERE id = $1 FOR UPDATE',
          [payment.id]
        );
        const locked = lock.rows[0];
        if (!locked) return { ok: false };
        if (locked.status === 'paid') return { ok: true, refId: locked.ref_id || refId };
        if (locked.status !== 'pending' || locked.gateway !== 'zarinpal' || String(locked.authority || '') !== String(Authority)) {
          return { ok: false };
        }
        if (locked.coupon_code) {
          await recordCouponUsageTx(client, locked.coupon_code, locked.user_id, payment.id, { strict: false });
        }
        await client.query(`UPDATE payments SET status = 'paid', ref_id = $1, paid_at = NOW() WHERE id = $2`, [refId, payment.id]);
        await activateUserSubscriptionTx(client, locked.user_id, locked.days);
        return { ok: true, refId };
      });
      if (settled.ok) {
        return res.redirect(`/?payment=success&ref=${encodeURIComponent(settled.refId)}`);
      }
      return res.redirect('/?payment=failed');
    }
  } catch (e) {
    console.error('Zarinpal verify error:', e.message);
  }
  await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [String(orderId)]).catch(() => {});
  res.redirect('/?payment=failed');
});

// ================= Admin Panel APIs (Scalable & Paginated) =================
app.get('/api/admin/overview', requireAdmin, async (req, res) => {
  try {
    const [uStats, qStats, lStats, pStats, recentPay, codesRes, couponsRes, metaRes] = await Promise.all([
      query(`
        SELECT
          COUNT(*)::int AS total_users,
          COUNT(*) FILTER (WHERE role = 'admin')::int AS admins_count,
          COUNT(*) FILTER (WHERE role != 'admin' AND vip_until > NOW())::int AS active_vips
        FROM users
      `),
      query(`SELECT COUNT(*)::int AS total_questions FROM questions`),
      query(`SELECT COUNT(*)::int AS total_lessons FROM lessons`),
      query(`
        SELECT
          COALESCE(SUM(amount_toman) FILTER (WHERE status = 'paid'), 0)::bigint AS total_revenue,
          COUNT(*) FILTER (WHERE status = 'paid')::int AS paid_count
        FROM payments
      `),
      query(`SELECT * FROM payments ORDER BY created_at DESC LIMIT 25`),
      query(`SELECT * FROM admin_codes ORDER BY created_at DESC`),
      query(`SELECT * FROM coupons ORDER BY created_at DESC`),
      query(`SELECT value FROM app_meta WHERE key = 'main'`)
    ]);

    const aiConfig = await loadAiConfig();

    res.json({
      stats: {
        totalUsers: uStats.rows[0]?.total_users || 0,
        activeVips: uStats.rows[0]?.active_vips || 0,
        adminsCount: uStats.rows[0]?.admins_count || 0,
        totalQuestions: qStats.rows[0]?.total_questions || 0,
        totalLessons: lStats.rows[0]?.total_lessons || 0,
        totalRevenue: Number(pStats.rows[0]?.total_revenue || 0),
        paidCount: pStats.rows[0]?.paid_count || 0
      },
      meta: metaRes.rows[0]?.value || {},
      aiConfig: getAiRuntimeStatus(aiConfig),
      allowedAutoModels: ALLOWED_AUTO_MODELS,
      adminCodes: codesRes.rows.map(c => ({
        code: c.code, label: c.label, maxUses: c.max_uses, usedCount: c.used_count, active: c.active
      })),
      coupons: couponsRes.rows.map(c => ({
        code: c.code, percent: c.percent, label: c.label, maxUses: c.max_uses, usedCount: c.used_count || 0, active: c.active
      })),
      recentPayments: recentPay.rows.map(p => ({
        id: p.id, userName: p.user_name, userPhone: p.user_phone, planTitle: p.plan_title,
        amountToman: p.amount_toman, status: p.status, gateway: p.gateway, refId: p.ref_id, createdAt: p.created_at
      }))
    });
  } catch (err) {
    console.error('Admin overview error:', err);
    res.status(500).json({ error: 'خطا در دریافت آمار مدیریت.' });
  }
});

// مدیریت سوالات با صفحه‌بندی و جستجو (مناسب ۵۰۰۰+ سوال)
app.get('/api/admin/questions', requireAdmin, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(5, parseInt(req.query.limit, 10) || 25));
    const offset = (page - 1) * limit;
    const subjectId = req.query.subjectId && req.query.subjectId !== 'all' ? String(req.query.subjectId) : null;
    const search = String(req.query.search || '').trim();
    const vipFilter = req.query.vip;

    const conds = ['1=1'];
    const params = [];
    let idx = 1;

    if (subjectId) { conds.push(`subject_id = $${idx++}`); params.push(subjectId); }
    if (vipFilter === 'true') { conds.push(`is_vip = TRUE`); }
    else if (vipFilter === 'false') { conds.push(`is_vip = FALSE`); }
    if (search) {
      conds.push(`(stem ILIKE $${idx} OR subtopic ILIKE $${idx} OR reference ILIKE $${idx} OR id ILIKE $${idx})`);
      params.push(`%${search}%`);
      idx++;
    }

    const whereSql = conds.join(' AND ');
    const countRes = await query(`SELECT COUNT(*)::int AS total FROM questions WHERE ${whereSql}`, params);
    const total = countRes.rows[0]?.total || 0;

    const rowsRes = await query(`
      SELECT id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, image_url, status, created_at
      FROM questions
      WHERE ${whereSql}
      ORDER BY created_at DESC, id ASC
      LIMIT $${idx} OFFSET $${idx + 1}
    `, [...params, limit, offset]);

    res.json({
      items: rowsRes.rows.map(q => ({
        id: q.id,
        subjectId: q.subject_id,
        subtopic: q.subtopic,
        year: q.year,
        difficulty: q.difficulty,
        isVip: Boolean(q.is_vip),
        cycle54Tag: Boolean(q.cycle54_tag),
        reference: q.reference,
        stem: q.stem,
        imageUrl: q.image_url,
        status: q.status
      })),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
    });
  } catch (err) {
    res.status(500).json({ error: 'خطا در دریافت لیست سوالات.' });
  }
});

app.get('/api/admin/questions/:id', requireAdmin, async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM questions WHERE id = $1', [req.params.id]);
    const q = rows[0];
    if (!q) return res.status(404).json({ error: 'سوال یافت نشد.' });
    res.json({
      question: {
        id: q.id,
        subjectId: q.subject_id,
        subtopic: q.subtopic,
        year: q.year,
        difficulty: q.difficulty,
        isVip: Boolean(q.is_vip),
        cycle54Tag: Boolean(q.cycle54_tag),
        reference: q.reference,
        stem: q.stem,
        options: q.options,
        correctIndex: Number(q.correct_index),
        explanation: q.explanation,
        trapNote: q.trap_note,
        imageUrl: q.image_url || '',
        status: q.status
      }
    });
  } catch {
    res.status(500).json({ error: 'خطا در دریافت سوال.' });
  }
});

app.post('/api/admin/questions', requireAdmin, async (req, res) => {
  try {
    const q = req.body;
    const stem = String(q.stem || '').trim();
    const subjectId = String(q.subjectId || '').trim();
    const options = Array.isArray(q.options) ? q.options.map(o => String(o || '').trim()) : [];
    const correctIndex = Number(q.correctIndex);

    if (!subjectId || stem.length < 5 || options.length !== 4 || options.some(o => !o)) {
      return res.status(400).json({ error: 'اطلاعات سوال ناقص است (درس، متن سوال و دقیقاً ۴ گزینه غیرخالی الزامی است).' });
    }
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) {
      return res.status(400).json({ error: 'شماره گزینه صحیح باید بین ۰ تا ۳ باشد.' });
    }

    const stemHash = computeStemHash(subjectId, stem);
    const id = 'q-' + crypto.randomBytes(5).toString('hex');
    const difficulty = ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium';

    const { rows } = await query(`
      INSERT INTO questions (id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, stem_hash, options, correct_index, explanation, trap_note, image_url, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,'published')
      RETURNING *
    `, [
      id, subjectId, String(q.subtopic || 'عمومی').trim(), String(q.year || 'تالیفی دوره ۵۴').trim(),
      difficulty, Boolean(q.isVip), Boolean(q.cycle54Tag), String(q.reference || 'رفرنس دوره ۵۴').trim(),
      stem, stemHash, JSON.stringify(options), correctIndex,
      String(q.explanation || '').trim(), String(q.trapNote || '').trim(), sanitizeImageUrl(q.imageUrl)
    ]);

    res.status(201).json({ question: rows[0], message: 'سوال جدید با موفقیت به بانک آزمون اضافه شد.' });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'این سوال قبلاً با همین متن در بانک ثبت شده است (تکراری).' });
    if (err.code === '23503') return res.status(400).json({ error: 'شناسه درس انتخاب‌شده نامعتبر است.' });
    res.status(500).json({ error: 'خطا در ذخیره سوال.' });
  }
});

app.put('/api/admin/questions/:id', requireAdmin, async (req, res) => {
  try {
    const existingRes = await query('SELECT * FROM questions WHERE id = $1', [req.params.id]);
    const old = existingRes.rows[0];
    if (!old) return res.status(404).json({ error: 'سوال یافت نشد.' });

    const q = req.body;
    const subjectId = String(q.subjectId || old.subject_id).trim();
    const stem = String(q.stem ?? old.stem).trim();
    const options = Array.isArray(q.options) && q.options.length === 4
      ? q.options.map(o => String(o || '').trim())
      : old.options;
    const correctIndex = q.correctIndex !== undefined ? Number(q.correctIndex) : Number(old.correct_index);

    if (!subjectId || stem.length < 5 || !Array.isArray(options) || options.length !== 4 || options.some(o => !o)) {
      return res.status(400).json({ error: 'شناسه درس، متن سوال (حداقل ۵ کاراکتر) و ۴ گزینه غیرخالی الزامی است.' });
    }
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) {
      return res.status(400).json({ error: 'شماره گزینه صحیح نامعتبر است.' });
    }

    const stemHash = computeStemHash(subjectId, stem);
    const difficulty = ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : old.difficulty;

    const { rows } = await query(`
      UPDATE questions SET
        subject_id = $1, subtopic = $2, year = $3, difficulty = $4, is_vip = $5,
        cycle54_tag = $6, reference = $7, stem = $8, stem_hash = $9, options = $10::jsonb,
        correct_index = $11, explanation = $12, trap_note = $13, image_url = $14, updated_at = NOW()
      WHERE id = $15
      RETURNING *
    `, [
      subjectId, String(q.subtopic ?? old.subtopic).trim(), String(q.year ?? old.year).trim(),
      difficulty, typeof q.isVip === 'boolean' ? q.isVip : old.is_vip,
      typeof q.cycle54Tag === 'boolean' ? q.cycle54Tag : old.cycle54_tag,
      String(q.reference ?? old.reference).trim(), stem, stemHash, JSON.stringify(options),
      correctIndex, String(q.explanation ?? old.explanation).trim(),
      String(q.trapNote ?? old.trap_note).trim(),
      q.imageUrl !== undefined ? sanitizeImageUrl(q.imageUrl) : old.image_url,
      req.params.id
    ]);

    res.json({ question: rows[0], message: 'سوال با موفقیت ویرایش شد.' });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'متن ویرایش‌شده با یک سوال دیگر در همین درس تکراری است.' });
    if (err.code === '23503') return res.status(400).json({ error: 'شناسه درس انتخاب‌شده نامعتبر است.' });
    res.status(500).json({ error: 'خطا در ویرایش سوال.' });
  }
});

app.delete('/api/admin/questions', requireAdmin, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.confirmAll !== true) {
      return res.status(400).json({ error: 'تاییدیه حذف گروهی ارسال نشده است.' });
    }
    const rawSubject = typeof body.subjectId === 'string' ? body.subjectId.trim() : 'all';
    const isAllSubjects = !rawSubject || rawSubject === 'all';

    if (!isAllSubjects) {
      const { rows: subjCheck } = await query('SELECT id FROM subjects WHERE id = $1', [rawSubject]);
      if (subjCheck.length === 0) {
        return res.status(400).json({ error: 'کد درس انتخاب‌شده نامعتبر است.' });
      }
    }

    const deletedCount = await withTransaction(async (client) => {
      let count = 0;
      if (isAllSubjects) {
        const del = await client.query('DELETE FROM questions RETURNING id');
        count = del.rows.length;
        await client.query(`UPDATE lessons SET linked_question_ids = '[]'::jsonb WHERE jsonb_array_length(linked_question_ids) > 0`);
        await client.query(`UPDATE study_capsules SET linked_question_ids = '[]'::jsonb, updated_at = NOW() WHERE jsonb_array_length(linked_question_ids) > 0`);
      } else {
        const del = await client.query('DELETE FROM questions WHERE subject_id = $1 RETURNING id', [rawSubject]);
        count = del.rows.length;
        if (count > 0) {
          const deletedIds = del.rows.map((r) => r.id);
          await client.query(`
            UPDATE lessons
            SET linked_question_ids = (
              SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
              FROM jsonb_array_elements_text(linked_question_ids) elem
              WHERE NOT (elem = ANY($1::text[]))
            )
            WHERE jsonb_array_length(linked_question_ids) > 0
          `, [deletedIds]);
          await client.query(`
            UPDATE study_capsules
            SET linked_question_ids = (
              SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
              FROM jsonb_array_elements_text(linked_question_ids) elem
              WHERE NOT (elem = ANY($1::text[]))
            ),
            updated_at = NOW()
            WHERE jsonb_array_length(linked_question_ids) > 0
          `, [deletedIds]);
        }
      }
      await client.query(
        `INSERT INTO app_meta (key, value) VALUES ('questions_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
      );
      return count;
    });

    res.json({
      deletedCount,
      scope: isAllSubjects ? 'all' : rawSubject,
      message: deletedCount > 0
        ? `${deletedCount} سوال با موفقیت حذف شد.`
        : 'سوالی برای حذف وجود نداشت.'
    });
  } catch (err) {
    res.status(500).json({ error: 'خطا در حذف گروهی سوالات.' });
  }
});

app.delete('/api/admin/questions/:id', requireAdmin, async (req, res) => {
  try {
    const deleted = await withTransaction(async (client) => {
      const del = await client.query('DELETE FROM questions WHERE id = $1 RETURNING id', [req.params.id]);
      if (del.rows.length === 0) return false;
      // پاکسازی شناسه‌های یتیم از درسنامه‌ها و کپسول‌ها
      await client.query(`
        UPDATE lessons
        SET linked_question_ids = (
          SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
          FROM jsonb_array_elements_text(linked_question_ids) elem
          WHERE elem <> $1
        )
        WHERE linked_question_ids ? $1
      `, [req.params.id]);
      await client.query(`
        UPDATE study_capsules
        SET linked_question_ids = (
          SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
          FROM jsonb_array_elements_text(linked_question_ids) elem
          WHERE elem <> $1
        ),
        updated_at = NOW()
        WHERE linked_question_ids ? $1
      `, [req.params.id]);
      await client.query(
        `INSERT INTO app_meta (key, value) VALUES ('questions_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
      );
      return true;
    });
    if (!deleted) return res.status(404).json({ error: 'سوال یافت نشد.' });
    res.json({ message: 'سوال با موفقیت حذف شد.' });
  } catch (err) {
    res.status(500).json({ error: 'خطا در حذف سوال.' });
  }
});

// ورود گروهی هوشمند و تکه‌بندی‌شده (تا ۵۰۰ سوال در هر بسته با نرمال‌سازی، حذف تکرار و جداسازی خطای هر ردیف)
app.post('/api/admin/questions/bulk', requireAdmin, async (req, res) => {
  try {
    const items = req.body.questions;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'آرایه‌ای از سوالات ارسال کنید.' });
    }
    if (items.length > 500) {
      return res.status(400).json({ error: 'حداکثر ۵۰۰ سوال در هر بسته مجاز است. سیستم کلاینت فایل‌های بزرگ را خودکار تکه‌بندی می‌کند.' });
    }

    const subjRes = await query('SELECT id FROM subjects');
    const validSubjects = new Set(subjRes.rows.map(s => s.id));

    const indexBase = req.body.indexBase === '0' || req.body.indexBase === '1' ? req.body.indexBase : 'auto';
    const fallbackSubjectId = typeof req.body.fallbackSubjectId === 'string' ? req.body.fallbackSubjectId.trim() : '';

    const analysis = analyzeQuestionsBatch(items, {
      validSubjectIds: validSubjects,
      fallbackSubjectId,
      indexBase
    });

    let added = 0;
    let skippedDuplicates = analysis.summary.duplicatesInFile;
    let invalidCount = analysis.summary.invalid;
    const autoFixedCount = analysis.summary.autoFixed;
    const rowErrors = [];
    const errors = [];

    const pushRowError = (rowNumber, reason, stemPreview) => {
      if (rowErrors.length < 100) {
        rowErrors.push({ rowNumber, reason, stemPreview: String(stemPreview || '').slice(0, 72) });
      }
      if (errors.length < 50) {
        errors.push(`ردیف ${rowNumber}: ${reason}`);
      }
    };

    for (const r of analysis.rows) {
      if (r.status === 'invalid') {
        pushRowError(r.rowNumber, r.errors.join(' | '), r.normalized?.stem || r.raw?.stem || r.raw?.question || '');
      }
    }

    if (analysis.validQuestions.length > 0) {
      const BATCH_SIZE = 100;
      await withTransaction(async (client) => {
        for (let start = 0; start < analysis.validQuestions.length; start += BATCH_SIZE) {
          const batch = analysis.validQuestions.slice(start, start + BATCH_SIZE);
          const batchSp = `sp_bulk_batch_${start}`;
          try {
            await client.query(`SAVEPOINT ${batchSp}`);
            const clauses = [];
            const params = [];
            let p = 1;
            for (const entry of batch) {
              const q = entry.question;
              const stemHash = computeStemHash(q.subjectId, q.stem);
              const id = 'q-' + crypto.randomBytes(6).toString('hex');
              clauses.push(`($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++}::jsonb,$${p++},$${p++},$${p++},$${p++},'published')`);
              params.push(
                id, q.subjectId, q.subtopic || 'عمومی', q.year || 'تالیفی دوره ۵۴',
                q.difficulty, Boolean(q.isVip), Boolean(q.cycle54Tag), q.reference || 'رفرنس دوره ۵۴',
                q.stem, stemHash, JSON.stringify(q.options), q.correctIndex,
                q.explanation || '', q.trapNote || '', sanitizeImageUrl(q.imageUrl)
              );
            }
            const ins = await client.query(`
              INSERT INTO questions (id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, stem_hash, options, correct_index, explanation, trap_note, image_url, status)
              VALUES ${clauses.join(', ')}
              ON CONFLICT (stem_hash) DO NOTHING
              RETURNING id
            `, params);
            await client.query(`RELEASE SAVEPOINT ${batchSp}`);
            added += ins.rows.length;
            skippedDuplicates += batch.length - ins.rows.length;
          } catch {
            try { await client.query(`ROLLBACK TO SAVEPOINT ${batchSp}`); } catch {}
            for (let i = 0; i < batch.length; i++) {
              const entry = batch[i];
              const q = entry.question;
              const rowSp = `sp_bulk_q_${start + i}`;
              try {
                await client.query(`SAVEPOINT ${rowSp}`);
                const stemHash = computeStemHash(q.subjectId, q.stem);
                const id = 'q-' + crypto.randomBytes(6).toString('hex');
                const ins = await client.query(`
                  INSERT INTO questions (id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, stem_hash, options, correct_index, explanation, trap_note, image_url, status)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,'published')
                  ON CONFLICT (stem_hash) DO NOTHING
                  RETURNING id
                `, [
                  id, q.subjectId, q.subtopic || 'عمومی', q.year || 'تالیفی دوره ۵۴',
                  q.difficulty, Boolean(q.isVip), Boolean(q.cycle54Tag), q.reference || 'رفرنس دوره ۵۴',
                  q.stem, stemHash, JSON.stringify(q.options), q.correctIndex,
                  q.explanation || '', q.trapNote || '', sanitizeImageUrl(q.imageUrl)
                ]);
                await client.query(`RELEASE SAVEPOINT ${rowSp}`);
                if (ins.rows.length > 0) added++;
                else skippedDuplicates++;
              } catch (rowErr) {
                try { await client.query(`ROLLBACK TO SAVEPOINT ${rowSp}`); } catch {}
                invalidCount++;
                pushRowError(entry.rowNumber, `خطای ثبت در دیتابیس (${rowErr.code || 'DB'})`, q.stem);
              }
            }
          }
        }
      });
    }

    res.json({
      added,
      skippedDuplicates,
      invalidCount,
      autoFixedCount,
      errors,
      rowErrors,
      message: `${added} سوال اضافه شد (${skippedDuplicates} تکراری رد شد، ${invalidCount} نامعتبر).`
    });
  } catch (err) {
    console.error('Bulk import error:', err);
    res.status(500).json({ error: 'خطا در ورود گروهی سوالات.' });
  }
});

// مدیریت درسنامه‌ها
app.get('/api/admin/lessons', requireAdmin, async (req, res) => {
  try {
    const { rows } = await query('SELECT * FROM lessons ORDER BY created_at DESC');
    res.json({
      items: rows.map(l => ({
        id: l.id, subjectId: l.subject_id, subtopic: l.subtopic, title: l.title,
        readMinutes: l.read_minutes, cycle54Update: Boolean(l.cycle54_update), isVip: Boolean(l.is_vip),
        reference: l.reference, summary: l.summary, firstStep: l.first_step, bestTreatment: l.best_treatment,
        pearls: l.pearls || [], trap: l.trap, ddxTable: l.ddx_table
      }))
    });
  } catch {
    res.status(500).json({ error: 'خطا در دریافت درسنامه‌ها.' });
  }
});

app.post('/api/admin/lessons', requireAdmin, async (req, res) => {
  try {
    const l = req.body;
    if (!l.subjectId || !l.title) {
      return res.status(400).json({ error: 'انتخاب درس و عنوان درسنامه الزامی است.' });
    }
    const id = 'les-' + crypto.randomBytes(5).toString('hex');
    const pearls = Array.isArray(l.pearls) ? l.pearls.filter(Boolean) : [];
    const ddxTable = l.ddxTable && Array.isArray(l.ddxTable.headers) && l.ddxTable.headers.length > 0 ? l.ddxTable : null;

    const { rows } = await query(`
      INSERT INTO lessons (id, subject_id, subtopic, title, read_minutes, cycle54_update, is_vip, reference, summary, first_step, best_treatment, pearls, trap, ddx_table)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14::jsonb)
      RETURNING *
    `, [
      id, String(l.subjectId).trim(), String(l.subtopic || 'مبحث کلیدی').trim(), String(l.title).trim(),
      Number(l.readMinutes) || 5, Boolean(l.cycle54Update), Boolean(l.isVip),
      String(l.reference || 'رفرنس دوره ۵۴').trim(), String(l.summary || '').trim(),
      String(l.firstStep || '').trim(), String(l.bestTreatment || '').trim(),
      JSON.stringify(pearls), String(l.trap || '').trim(), ddxTable ? JSON.stringify(ddxTable) : null
    ]);
    res.status(201).json({ lesson: rows[0], message: 'درسنامه بالینی با موفقیت منتشر شد.' });
  } catch {
    res.status(500).json({ error: 'خطا در ثبت درسنامه.' });
  }
});

app.put('/api/admin/lessons/:id', requireAdmin, async (req, res) => {
  try {
    const cur = await query('SELECT * FROM lessons WHERE id = $1', [req.params.id]);
    const old = cur.rows[0];
    if (!old) return res.status(404).json({ error: 'درسنامه یافت نشد.' });
    const l = req.body || {};
    const subjectId = String(l.subjectId ?? old.subject_id).trim();
    const title = String(l.title ?? old.title).trim();
    if (!subjectId || !title) {
      return res.status(400).json({ error: 'انتخاب درس و عنوان درسنامه الزامی است.' });
    }
    const parsedRead = l.readMinutes !== undefined && l.readMinutes !== '' ? Number(l.readMinutes) : Number(old.read_minutes);
    const readMinutes = Number.isFinite(parsedRead) && parsedRead >= 1 ? Math.min(180, Math.round(parsedRead)) : old.read_minutes;
    const pearls = Array.isArray(l.pearls) ? l.pearls.filter(Boolean) : old.pearls;

    let ddxTableJson = old.ddx_table ? JSON.stringify(old.ddx_table) : null;
    if (l.ddxTable !== undefined) {
      if (l.ddxTable && Array.isArray(l.ddxTable.headers) && l.ddxTable.headers.length > 0 && Array.isArray(l.ddxTable.rows)) {
        ddxTableJson = JSON.stringify({
          headers: l.ddxTable.headers.map(h => String(h || '').trim()),
          rows: l.ddxTable.rows.filter(Array.isArray).map(r => r.map(c => String(c ?? '').trim()))
        });
      } else {
        ddxTableJson = null;
      }
    }

    const { rows } = await query(`
      UPDATE lessons SET
        subject_id=$1, subtopic=$2, title=$3, read_minutes=$4, cycle54_update=$5, is_vip=$6,
        reference=$7, summary=$8, first_step=$9, best_treatment=$10, pearls=$11::jsonb, trap=$12,
        ddx_table=$13::jsonb, updated_at=NOW()
      WHERE id=$14 RETURNING *
    `, [
      subjectId, String(l.subtopic ?? old.subtopic).trim(),
      title, readMinutes,
      typeof l.cycle54Update === 'boolean' ? l.cycle54Update : old.cycle54_update,
      typeof l.isVip === 'boolean' ? l.isVip : old.is_vip,
      String(l.reference ?? old.reference).trim(), String(l.summary ?? old.summary).trim(),
      String(l.firstStep ?? old.first_step).trim(), String(l.bestTreatment ?? old.best_treatment).trim(),
      JSON.stringify(pearls), String(l.trap ?? old.trap).trim(), ddxTableJson, req.params.id
    ]);
    res.json({ lesson: rows[0], message: 'درسنامه ویرایش شد.' });
  } catch (err) {
    if (err.code === '23503') return res.status(400).json({ error: 'شناسه درس انتخاب‌شده نامعتبر است.' });
    res.status(500).json({ error: 'خطا در ویرایش درسنامه.' });
  }
});

app.delete('/api/admin/lessons/:id', requireAdmin, async (req, res) => {
  try {
    const r = await query('DELETE FROM lessons WHERE id = $1 RETURNING id', [req.params.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'درسنامه یافت نشد.' });
    res.json({ message: 'درسنامه حذف شد.' });
  } catch {
    res.status(500).json({ error: 'خطا در حذف درسنامه.' });
  }
});

// مدیریت کاربران با جستجو و صفحه‌بندی
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(5, parseInt(req.query.limit, 10) || 20));
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim();

    const where = search ? `WHERE name ILIKE $1 OR phone ILIKE $1` : '';
    const params = search ? [`%${search}%`] : [];
    const cnt = await query(`SELECT COUNT(*)::int AS total FROM users ${where}`, params);
    const total = cnt.rows[0]?.total || 0;

    const listParams = search ? [...params, limit, offset] : [limit, offset];
    const limitIdx = search ? 2 : 1;
    const rowsRes = await query(
      `SELECT * FROM users ${where} ORDER BY created_at DESC LIMIT $${limitIdx} OFFSET $${limitIdx + 1}`,
      listParams
    );

    res.json({
      items: rowsRes.rows.map(sanitizeUser),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }
    });
  } catch {
    res.status(500).json({ error: 'خطا در دریافت لیست کاربران.' });
  }
});

app.patch('/api/admin/users/:id', requireAdmin, async (req, res) => {
  try {
    const targetId = req.params.id;
    const updated = await withTransaction(async (client) => {
      const r = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [targetId]);
      const target = r.rows[0];
      if (!target) {
        const err = new Error('کاربر یافت نشد.');
        err.status = 404;
        throw err;
      }

      if (req.body.role && ['user', 'admin'].includes(req.body.role)) {
        if (target.id === req.user.id && req.body.role !== 'admin') {
          const err = new Error('نمی‌توانید دسترسی ادمین خودتان را لغو کنید.');
          err.status = 400;
          throw err;
        }
        await client.query('UPDATE users SET role = $1 WHERE id = $2', [req.body.role, targetId]);
      }

      if (typeof req.body.grantVipDays === 'number') {
        if (req.body.grantVipDays <= 0) {
          await client.query('UPDATE users SET vip_until = NULL WHERE id = $1', [targetId]);
        } else {
          await activateUserSubscriptionTx(client, targetId, req.body.grantVipDays);
        }
      }

      const finalRes = await client.query('SELECT * FROM users WHERE id = $1', [targetId]);
      return finalRes.rows[0];
    });
    res.json({ user: sanitizeUser(updated), message: 'تغییرات کاربر اعمال شد.' });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'خطا در ویرایش کاربر.' });
  }
});

// مدیریت کدهای دعوت ادمین
app.post('/api/admin/codes', requireAdmin, async (req, res) => {
  try {
    const label = String(req.body.label || 'کد دعوت همکار ادمین').trim();
    const maxUses = Math.max(1, Math.min(1000, Number(req.body.maxUses) || 1));
    const customCode = String(req.body.code || '').trim().toUpperCase();
    const code = customCode || ('ADM-' + crypto.randomBytes(3).toString('hex').toUpperCase());

    const { rows } = await query(`
      INSERT INTO admin_codes (code, label, max_uses, used_count, active)
      VALUES ($1,$2,$3,0,TRUE) RETURNING *
    `, [code, label, maxUses]);
    res.status(201).json({ adminCode: rows[0], message: `کد ادمین ${code} ساخته شد.` });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'این کد قبلاً ثبت شده است.' });
    res.status(500).json({ error: 'خطا در ساخت کد ادمین.' });
  }
});

app.delete('/api/admin/codes/:code', requireAdmin, async (req, res) => {
  try {
    const r = await query('DELETE FROM admin_codes WHERE code = $1 RETURNING code', [req.params.code]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'کد ادمین یافت نشد.' });
    res.json({ message: 'کد ادمین حذف شد.' });
  } catch {
    res.status(500).json({ error: 'خطا در حذف کد ادمین.' });
  }
});

// مدیریت کدهای تخفیف
app.post('/api/admin/coupons', requireAdmin, async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    const percent = Math.min(100, Math.max(1, Number(req.body.percent) || 15));
    const label = String(req.body.label || 'کد تخفیف ویژه').trim();
    const rawMax = req.body.maxUses;
    const maxUses = rawMax !== undefined && rawMax !== null && String(rawMax).trim() !== ''
      ? Math.max(1, Math.min(100000, parseInt(rawMax, 10) || 1))
      : null;
    if (!code) return res.status(400).json({ error: 'کد تخفیف را وارد کنید.' });

    const { rows } = await query(`
      INSERT INTO coupons (code, percent, label, max_uses, used_count, active)
      VALUES ($1,$2,$3,$4,0,TRUE)
      ON CONFLICT (code) DO UPDATE SET percent = EXCLUDED.percent, label = EXCLUDED.label, max_uses = EXCLUDED.max_uses, active = TRUE
      RETURNING *
    `, [code, percent, label, maxUses]);
    res.status(201).json({ coupon: rows[0], message: `کد تخفیف ${code} (${percent}٪) فعال شد.` });
  } catch {
    res.status(500).json({ error: 'خطا در ثبت کد تخفیف.' });
  }
});

app.delete('/api/admin/coupons/:code', requireAdmin, async (req, res) => {
  try {
    const r = await query('DELETE FROM coupons WHERE UPPER(code) = UPPER($1) RETURNING code', [req.params.code]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'کد تخفیف یافت نشد.' });
    res.json({ message: 'کد تخفیف حذف شد.' });
  } catch {
    res.status(500).json({ error: 'خطا در حذف کد تخفیف.' });
  }
});

// تنظیمات تاریخ آزمون و متادیتا از پنل مدیریت
app.patch('/api/admin/meta', requireAdmin, async (req, res) => {
  try {
    let nextExamDate;
    if (req.body.examDate !== undefined) {
      const trimmedDate = String(req.body.examDate || '').trim();
      const parsedTs = Date.parse(trimmedDate);
      if (!trimmedDate || !Number.isFinite(parsedTs)) {
        return res.status(400).json({ error: 'فرمت تاریخ آزمون نامعتبر است (فرمت معتبر ISO مانند 2027-05-06T08:00:00+03:30 ارسال کنید).' });
      }
      nextExamDate = trimmedDate;
    }

    const cur = await query(`SELECT value FROM app_meta WHERE key = 'main'`);
    const oldMeta = cur.rows[0]?.value || {};
    const parsedCycle = req.body.examCycle !== undefined ? Number(req.body.examCycle) : NaN;
    const nextMeta = {
      ...oldMeta,
      version: '2.0.0',
      examCycle: Number.isInteger(parsedCycle) && parsedCycle >= 1 ? parsedCycle : (oldMeta.examCycle || 54),
      examDate: nextExamDate ?? oldMeta.examDate,
      appName: req.body.appName ? String(req.body.appName).trim() : (oldMeta.appName || 'رزیدنت‌پرو ۵۴')
    };
    await query(
      `INSERT INTO app_meta (key, value, updated_at) VALUES ('main', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [JSON.stringify(nextMeta)]
    );
    res.json({ meta: nextMeta, message: 'تنظیمات سیستم ذخیره شد.' });
  } catch {
    res.status(500).json({ error: 'خطا در ذخیره تنظیمات.' });
  }
});

// تنظیمات ورود و اتصال API هوش مصنوعی (ویژه ادمین — بدون ذخیره یا نمایش کلید در مرورگر)
app.get('/api/admin/ai-config', requireAdmin, async (req, res) => {
  const cfg = await loadAiConfig();
  res.json({ aiConfig: getAiRuntimeStatus(cfg), allowedAutoModels: ALLOWED_AUTO_MODELS });
});

app.patch('/api/admin/ai-config', requireAdmin, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.customBaseUrl !== undefined && String(body.customBaseUrl).trim()) {
      const check = validateSafeHttpsUrl(body.customBaseUrl);
      if (!check.ok) {
        return res.status(400).json({ error: check.error });
      }
    }
    const existing = await loadAiConfig();
    const nextCfg = sanitizeAiConfig({ ...existing, ...body });
    await query(
      `INSERT INTO app_meta (key, value, updated_at) VALUES ('ai_config', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [JSON.stringify(nextCfg)]
    );
    res.json({
      aiConfig: getAiRuntimeStatus(nextCfg),
      message: nextCfg.mode === 'manual'
        ? 'تنظیمات API دستی ادمین ذخیره شد.'
        : 'تنظیمات API خودکار برنامه ذخیره شد.'
    });
  } catch {
    res.status(500).json({ error: 'خطا در ذخیره تنظیمات API هوش مصنوعی.' });
  }
});

app.post('/api/admin/ai-config/test', aiLimiter, requireAdmin, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.customBaseUrl !== undefined && String(body.customBaseUrl).trim()) {
      const check = validateSafeHttpsUrl(body.customBaseUrl);
      if (!check.ok) {
        return res.status(400).json({ error: check.error });
      }
    }
    const existing = await loadAiConfig();
    const candidateCfg = sanitizeAiConfig({ ...existing, ...body });
    const result = await testAiConnection(candidateCfg);
    res.json({
      ...result,
      message: `اتصال به سرویس هوش مصنوعی (${result.mode === 'manual' ? 'API دستی' : 'API خودکار برنامه'} · ${result.model}) با موفقیت تایید شد (${result.latencyMs}ms).`
    });
  } catch (err) {
    res.status(err.status || 502).json({ ok: false, error: err.message || 'تست اتصال ناموفق بود.' });
  }
});

// 404 JSON برای مسیرهای نامعتبر API پیش از SPA fallback
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'مسیر API یافت نشد.' });
});

// Fallback SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ================= Boot Server =================
async function start() {
  try {
    await initDatabase();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 ResiPro PWA v2.0 running on http://0.0.0.0:${PORT} (Payment: ${PAYMENT_MODE})`);
    });
  } catch (err) {
    console.error('❌ Failed to start server (PostgreSQL init failed):', err);
    process.exit(1);
  }
}

if (require.main === module) {
  start();
}

module.exports = { app, start };
