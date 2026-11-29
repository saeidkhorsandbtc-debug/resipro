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

const app = express();
app.set('trust proxy', 1);

const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const JWT_SECRET = process.env.JWT_SECRET || (IS_PROD ? crypto.randomBytes(32).toString('hex') : 'resipro-v2-dev-secret-key');
const PAYMENT_MODE = (process.env.PAYMENT_MODE || 'sandbox').toLowerCase();
const DEMO_MODE = process.env.ENABLE_DEMO_ACCOUNTS === 'true' || !IS_PROD;
const ADMIN_MASTER_CODE = (process.env.ADMIN_MASTER_CODE || (IS_PROD ? '' : 'RESIPRO-ADMIN-54')).trim();
const ADMIN_PHONES = (process.env.ADMIN_PHONES || '09120000000')
  .split(',')
  .map(s => normalizePhone(s))
  .filter(Boolean);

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
    isDoubtful: Boolean(row.is_doubtful)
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
      COUNT(*) FILTER (WHERE answered_at IS NOT NULL)::int AS total_answered,
      COUNT(*) FILTER (WHERE is_correct = TRUE)::int AS correct_count,
      COUNT(*) FILTER (WHERE is_correct = FALSE)::int AS wrong_count,
      COUNT(*) FILTER (WHERE is_doubtful = TRUE)::int AS doubtful_count,
      COUNT(*) FILTER (WHERE is_bookmarked = TRUE)::int AS bookmarked_count,
      COUNT(*) FILTER (WHERE (next_review_at IS NOT NULL AND next_review_at <= NOW()) OR (answered_at IS NOT NULL AND fsrs_box <= 1))::int AS due_review_count
    FROM user_question_progress
    WHERE user_id = $1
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
    doubtfulCount: r.doubtful_count || 0,
    bookmarkedCount: r.bookmarked_count || 0,
    dueReviewCount: r.due_review_count || 0,
    accuracy,
    estimatedScore600
  };
}

// ================= Middleware =================
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));
app.use(compression());
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
      res.setHeader('Cache-Control', 'no-cache');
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

      let role = ADMIN_PHONES.includes(phone) ? 'admin' : 'user';
      let adminGrantedByCode = false;

      if (adminCode) {
        const isMaster = Boolean(ADMIN_MASTER_CODE && adminCode === ADMIN_MASTER_CODE);
        const codeRes = await client.query(
          `UPDATE admin_codes SET used_count = used_count + 1
           WHERE code = $1 AND active = TRUE AND used_count < max_uses
           RETURNING code`,
          [adminCode]
        );
        if (codeRes.rows.length === 0 && !isMaster) {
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
      const isMaster = Boolean(ADMIN_MASTER_CODE && code === ADMIN_MASTER_CODE);
      const codeRes = await client.query(
        `UPDATE admin_codes SET used_count = used_count + 1
         WHERE code = $1 AND active = TRUE AND used_count < max_uses
         RETURNING code`,
        [code]
      );
      if (codeRes.rows.length === 0 && !isMaster) {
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
    const maxAllowed = mode === 'exam' ? 200 : 100;
    const requestedCount = Math.min(maxAllowed, Math.max(1, parseInt(req.body.count, 10) || (source === 'national' ? 200 : 20)));
    const userId = req.user?.id || '__guest__';
    const vip = isUserVip(req.user);

    let rows = [];
    let title = String(req.body.title || '').trim();

    if (source === 'single' && questionId) {
      const r = await query(`
        SELECT q.*, p.is_bookmarked, p.is_doubtful
        FROM questions q
        LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
        WHERE q.id = $2 AND q.status = 'published'
      `, [userId, questionId]);
      rows = r.rows;
      title = title || 'تمرین سوال انتخابی';
    } else if (questionIds && questionIds.length > 0) {
      const r = await query(`
        SELECT q.*, p.is_bookmarked, p.is_doubtful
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
      const r = await query(`
        SELECT q.*, p.is_bookmarked, p.is_doubtful,
          CASE
            WHEN q.id = ANY($2::text[]) THEN 1
            WHEN q.subject_id = $3 AND q.subtopic = $4 THEN 2
            WHEN q.subject_id = $3 THEN 3
            ELSE 4
          END AS match_rank
        FROM questions q
        LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
        WHERE q.status = 'published' AND (q.id = ANY($2::text[]) OR q.subject_id = $3)
        ORDER BY match_rank ASC, RANDOM()
        LIMIT $5
      `, [userId, linked, lesson.subject_id, lesson.subtopic, Math.min(requestedCount, 20)]);
      rows = r.rows;
      title = title || `تست‌های ${lesson.subtopic}`;
    } else if (source === 'national') {
      // توزیع وزنی واقعی ۱۷ درس بر اساس بودجه‌بندی ۲۰۰ سوالی دستیاری
      const subjRes = await query('SELECT id, exam_count FROM subjects ORDER BY sort_order ASC');
      const totalWeight = subjRes.rows.reduce((acc, s) => acc + s.exam_count, 0) || 200;
      const pickedIds = new Set();
      const pickedRows = [];

      for (const s of subjRes.rows) {
        const quota = Math.max(1, Math.round((s.exam_count / totalWeight) * requestedCount));
        const r = await query(`
          SELECT q.*, p.is_bookmarked, p.is_doubtful
          FROM questions q
          LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
          WHERE q.status = 'published' AND q.subject_id = $2
          ORDER BY RANDOM()
          LIMIT $3
        `, [userId, s.id, quota]);
        for (const row of r.rows) {
          if (!pickedIds.has(row.id) && pickedRows.length < requestedCount) {
            pickedIds.add(row.id);
            pickedRows.push(row);
          }
        }
      }
      // اگر بانک هنوز کمتر از سهمیه برخی دروس داشت، از بقیه دروس تکمیل می‌کنیم
      if (pickedRows.length < requestedCount) {
        const remaining = requestedCount - pickedRows.length;
        const extra = await query(`
          SELECT q.*, p.is_bookmarked, p.is_doubtful
          FROM questions q
          LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
          WHERE q.status = 'published' AND NOT (q.id = ANY($2::text[]))
          ORDER BY RANDOM()
          LIMIT $3
        `, [userId, Array.from(pickedIds), remaining]);
        pickedRows.push(...extra.rows);
      }
      rows = pickedRows;
      title = title || `شبیه‌ساز آزمون کشوری دوره ۵۴ (${rows.length} سوال)`;
    } else if (source === 'fsrs' && req.user) {
      const r = await query(`
        SELECT q.*, p.is_bookmarked, p.is_doubtful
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
        SELECT q.*, p.is_bookmarked, p.is_doubtful
        FROM user_question_progress p
        JOIN questions q ON q.id = p.question_id
        WHERE p.user_id = $1 AND q.status = 'published' AND (p.is_correct = FALSE OR p.is_doubtful = TRUE)
        ORDER BY p.answered_at DESC NULLS LAST
        LIMIT $2
      `, [userId, requestedCount]);
      rows = r.rows;
      title = title || 'مرور غلط‌ها و شک‌دارها';
    } else if (source === 'bookmarks' && req.user) {
      const r = await query(`
        SELECT q.*, p.is_bookmarked, p.is_doubtful
        FROM user_question_progress p
        JOIN questions q ON q.id = p.question_id
        WHERE p.user_id = $1 AND q.status = 'published' AND p.is_bookmarked = TRUE
        ORDER BY p.answered_at DESC NULLS LAST
        LIMIT $2
      `, [userId, requestedCount]);
      rows = r.rows;
      title = title || 'تست‌های نشان‌شده';
    } else {
      // smart | subject | cycle54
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
      if (onlyUnsolved && req.user) {
        conds.push(`p.answered_at IS NULL`);
      }
      params.push(requestedCount);
      const r = await query(`
        SELECT q.*, p.is_bookmarked, p.is_doubtful
        FROM questions q
        LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
        WHERE ${conds.join(' AND ')}
        ORDER BY (CASE WHEN p.answered_at IS NULL THEN 0 ELSE 1 END), RANDOM()
        LIMIT $${idx}
      `, params);
      rows = r.rows;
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
            (user_id, question_id, selected_index, is_correct, time_spent_sec, answered_at, fsrs_box, fsrs_reps, fsrs_lapses, next_review_at, last_reviewed_at, xp_awarded)
          VALUES ($1,$2,$3,$4,$5,NOW(),$6,$7,$8,$9,NOW(),TRUE)
          ON CONFLICT (user_id, question_id) DO UPDATE SET
            selected_index = EXCLUDED.selected_index,
            is_correct = EXCLUDED.is_correct,
            time_spent_sec = EXCLUDED.time_spent_sec,
            answered_at = NOW(),
            fsrs_box = EXCLUDED.fsrs_box,
            fsrs_reps = EXCLUDED.fsrs_reps,
            fsrs_lapses = EXCLUDED.fsrs_lapses,
            next_review_at = EXCLUDED.next_review_at,
            last_reviewed_at = NOW(),
            xp_awarded = TRUE
        `, [req.user.id, q.id, selectedIndex, isCorrect, timeSpentSec, nextFsrs.box, nextFsrs.reps, nextFsrs.lapses, nextFsrs.nextReviewAt]);

        if (delta > 0) {
          await client.query('UPDATE users SET xp = xp + $1 WHERE id = $2', [delta, req.user.id]);
          req.user.xp = (req.user.xp || 0) + delta;
        }
        await updateStreakIfNeeded(req.user, client);

        return { nextFsrs, delta };
      });

      fsrs = txRes.nextFsrs;
      xpDelta = txRes.delta;
      updatedUser = sanitizeUser(req.user);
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

    const nextFsrs = computeNextFsrs(prev, rating !== 'again', rating);
    await query(`
      UPDATE user_question_progress
      SET fsrs_box = $1, fsrs_lapses = $2, next_review_at = $3, last_reviewed_at = NOW()
      WHERE user_id = $4 AND question_id = $5
    `, [nextFsrs.box, nextFsrs.lapses, nextFsrs.nextReviewAt, req.user.id, questionId]);

    res.json({ fsrs: nextFsrs, message: 'برنامه مرور هوشمند FSRS تنظیم شد.' });
  } catch {
    res.status(500).json({ error: 'خطا در تنظیم مرور هوشمند.' });
  }
});

// ================= Exam Mode: Atomic Bulk Submission =================
app.post('/api/quiz/submit-exam', optionalAuth, async (req, res) => {
  try {
    const questionIds = Array.isArray(req.body.questionIds) ? req.body.questionIds.slice(0, 200) : [];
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

    for (const qId of questionIds) {
      const q = qMap.get(qId);
      if (!q) continue;
      const rawSel = answers[qId];
      const hasSel = rawSel !== undefined && rawSel !== null && Number.isInteger(Number(rawSel)) && Number(rawSel) >= 0 && Number(rawSel) <= 3;
      const sel = hasSel ? Number(rawSel) : null;
      const isCorrect = hasSel ? sel === Number(q.correct_index) : null;

      if (!hasSel) blank++;
      else if (isCorrect) correct++;
      else wrong++;

      if (hasSel) {
        toSave.push({ qId: q.id, sel, isCorrect });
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

    let xpGained = 0;
    let updatedUser = null;

    if (req.user && toSave.length > 0) {
      await withTransaction(async (client) => {
        const prevRes = await client.query(
          `SELECT question_id, fsrs_box, fsrs_reps, fsrs_lapses, xp_awarded
           FROM user_question_progress WHERE user_id = $1 AND question_id = ANY($2::text[])`,
          [req.user.id, toSave.map(x => x.qId)]
        );
        const prevMap = new Map(prevRes.rows.map(r => [r.question_id, r]));

        for (const item of toSave) {
          const prev = prevMap.get(item.qId);
          const nextFsrs = computeNextFsrs(prev, item.isCorrect, item.isCorrect ? 'good' : 'again');
          if (!prev || !prev.xp_awarded) {
            xpGained += item.isCorrect ? 15 : 5;
          }
          await client.query(`
            INSERT INTO user_question_progress
              (user_id, question_id, selected_index, is_correct, time_spent_sec, answered_at, fsrs_box, fsrs_reps, fsrs_lapses, next_review_at, last_reviewed_at, xp_awarded)
            VALUES ($1,$2,$3,$4,$5,NOW(),$6,$7,$8,$9,NOW(),TRUE)
            ON CONFLICT (user_id, question_id) DO UPDATE SET
              selected_index = EXCLUDED.selected_index,
              is_correct = EXCLUDED.is_correct,
              time_spent_sec = EXCLUDED.time_spent_sec,
              answered_at = NOW(),
              fsrs_box = EXCLUDED.fsrs_box,
              fsrs_reps = EXCLUDED.fsrs_reps,
              fsrs_lapses = EXCLUDED.fsrs_lapses,
              next_review_at = EXCLUDED.next_review_at,
              last_reviewed_at = NOW(),
              xp_awarded = TRUE
          `, [req.user.id, item.qId, item.sel, item.isCorrect, avgSec, nextFsrs.box, nextFsrs.reps, nextFsrs.lapses, nextFsrs.nextReviewAt]);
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
    const highlights = guest.highlights && typeof guest.highlights === 'object' ? Object.entries(guest.highlights).slice(0, 100) : [];

    let mergedCount = 0;

    await withTransaction(async (client) => {
      const qIds = Array.from(new Set([...answers.map(([id]) => id), ...bookmarks, ...doubtful]));
      if (qIds.length > 0) {
        const validQ = await client.query('SELECT id, correct_index FROM questions WHERE id = ANY($1::text[])', [qIds]);
        const validMap = new Map(validQ.rows.map(r => [r.id, Number(r.correct_index)]));

        for (const [qId, ans] of answers) {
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

        for (const qId of bookmarks) {
          if (!validMap.has(qId)) continue;
          await client.query(`
            INSERT INTO user_question_progress (user_id, question_id, is_bookmarked)
            VALUES ($1,$2,TRUE)
            ON CONFLICT (user_id, question_id) DO UPDATE SET is_bookmarked = TRUE
          `, [req.user.id, qId]);
        }

        for (const qId of doubtful) {
          if (!validMap.has(qId)) continue;
          await client.query(`
            INSERT INTO user_question_progress (user_id, question_id, is_doubtful, next_review_at)
            VALUES ($1,$2,TRUE,NOW() + INTERVAL '12 hours')
            ON CONFLICT (user_id, question_id) DO UPDATE SET is_doubtful = TRUE
          `, [req.user.id, qId]);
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

// ================= AI Clinical Tutor (Auth + VIP Protected + Timeout) =================
app.post('/api/ai/tutor', aiLimiter, requireAuth, async (req, res) => {
  try {
    const { questionId, lessonId } = req.body;
    const prompt = String(req.body.prompt || '').trim();
    if (prompt.length < 2 || prompt.length > 1000) {
      return res.status(400).json({ error: 'سوال بالینی خود را بین ۲ تا ۱۰۰۰ کاراکتر وارد کنید.' });
    }

    const vip = isUserVip(req.user);
    let question = null;
    let lesson = null;

    if (questionId) {
      const r = await query('SELECT * FROM questions WHERE id = $1', [String(questionId)]);
      question = r.rows[0] || null;
      if (question && question.is_vip && !vip) {
        return res.status(403).json({ error: 'استاد هوشمند برای سوالات VIP فقط برای مشترکین ویژه فعال است.', vipRequired: true });
      }
    }
    if (lessonId) {
      const r = await query('SELECT * FROM lessons WHERE id = $1', [String(lessonId)]);
      lesson = r.rows[0] || null;
      if (lesson && lesson.is_vip && !vip) {
        return res.status(403).json({ error: 'استاد هوشمند برای درسنامه‌های VIP فقط برای مشترکین ویژه فعال است.', vipRequired: true });
      }
    }

    const contextText = question
      ? `سوال دستیاری: ${question.stem}\nگزینه‌ها: ${(question.options || []).join(' | ')}\nپاسخ صحیح: ${(question.options || [])[question.correct_index]}\nمنبع: ${question.reference}\nتوضیح: ${question.explanation}`
      : lesson
        ? `درسنامه: ${lesson.title}\nمنبع: ${lesson.reference}\nنکات: ${(lesson.pearls || []).join(' - ')}`
        : 'آزمون دستیاری پزشکی ایران دوره ۵۴';

    const apiKey = process.env.GEMINI_API_KEY;
    if (apiKey) {
      try {
        const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
        const body = {
          contents: [{
            role: 'user',
            parts: [{
              text: `تو استاد برتر آزمون دستیاری پزشکی ایران (دوره ۵۴ - رفرنس‌های هریسون ۲۲، لارنس ۷، امینوف ۱۱، نلسون ۹، بکمن ۹) هستی. کوتاه، دقیق، بالینی و به فارسی روان پاسخ بده.\n\nزمینه:\n${contextText}\n\nسوال داوطلب:\n${prompt}`
            }]
          }]
        };
        const resp = await fetchWithTimeout(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }, 20000);
        const data = await resp.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return res.json({ reply: text, source: 'gemini' });
      } catch (err) {
        console.error('Gemini API error:', err.message);
      }
    }

    let fallback = 'تحلیل بالینی بر اساس رفرنس دوره ۵۴:\n';
    if (question) {
      fallback += `• نکته کلیدی (${question.reference}): ${question.explanation}\n`;
      if (question.trap_note) fallback += `• تله طراح: ${question.trap_note}\n`;
      fallback += '\n💡 برای فعال‌سازی پاسخ‌گویی زنده هوش مصنوعی، کلید GEMINI_API_KEY را در تنظیمات سرور وارد کنید.';
    } else if (lesson) {
      fallback += `• اولین اقدام: ${lesson.first_step}\n• بهترین درمان: ${lesson.best_treatment}\n• تله آزمون: ${lesson.trap}`;
    } else {
      fallback += 'سوال شما دریافت شد. برای پاسخگویی پیشرفته زنده، کلید GEMINI_API_KEY را در محیط سرور تنظیم کنید.';
    }
    res.json({ reply: fallback, source: 'local-clinical-engine' });
  } catch (err) {
    res.status(500).json({ error: 'خطا در پردازش سوال بالینی.' });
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

app.post('/api/payment/coupon', paymentLimiter, async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    const { rows } = await query('SELECT code, percent, label FROM coupons WHERE UPPER(code) = $1 AND active = TRUE', [code]);
    if (!rows[0]) return res.status(404).json({ error: 'کد تخفیف نامعتبر یا منقضی است.' });
    res.json({ coupon: rows[0] });
  } catch {
    res.status(500).json({ error: 'خطا در بررسی کد تخفیف.' });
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
    if (couponCode) {
      const cRes = await query(
        'SELECT code, percent FROM coupons WHERE UPPER(code) = $1 AND active = TRUE',
        [String(couponCode).trim().toUpperCase()]
      );
      if (cRes.rows[0]) {
        discountPercent = cRes.rows[0].percent;
        appliedCoupon = cRes.rows[0].code;
      }
    }

    const finalAmountToman = Math.max(0, Math.round((plan.price * (100 - discountPercent)) / 100));
    const orderId = 'ORD-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();

    // حالت تخفیف ۱۰۰٪ (رایگان) — فعال‌سازی آنی بدون ارسال مبلغ صفر به درگاه
    if (finalAmountToman === 0) {
      const refId = 'FREE-' + crypto.randomBytes(4).toString('hex').toUpperCase();
      const updatedUser = await withTransaction(async (client) => {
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
        return res.status(502).json({ error: 'خطا در اتصال به درگاه زیبال: ' + (zData.message || zData.result) });
      } catch (e) {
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
        return res.status(502).json({ error: 'خطا در اتصال به درگاه زرین‌پال.' });
      } catch (e) {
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
    console.error('Payment initiate error:', err);
    res.status(500).json({ error: 'خطا در ایجاد سفارش پرداخت.' });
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

// Callback زیبال (با قفل تراکنش، چک مبلغ و جلوگیری از شارژ تکراری)
app.get('/api/payment/callback/zibal', async (req, res) => {
  const { orderId, trackId, success } = req.query;
  if (!orderId || String(success) !== '1') {
    if (orderId) await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [String(orderId)]).catch(() => {});
    return res.redirect('/?payment=failed');
  }

  try {
    const pCheck = await query('SELECT * FROM payments WHERE id = $1', [String(orderId)]);
    const payment = pCheck.rows[0];
    if (!payment) return res.redirect('/?payment=failed');
    if (payment.status === 'paid') return res.redirect(`/?payment=success&ref=${encodeURIComponent(payment.ref_id || '')}`);
    if (payment.track_id && String(payment.track_id) !== String(trackId)) {
      return res.redirect('/?payment=failed');
    }

    const vResp = await fetchWithTimeout('https://gateway.zibal.ir/v1/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchant: process.env.ZIBAL_MERCHANT, trackId: Number(trackId) })
    }, 15000);
    const vData = await vResp.json();

    const expectedRial = payment.amount_toman * 10;
    const amountOk = vData.amount === undefined || Number(vData.amount) === expectedRial;

    if ((vData.result === 100 || vData.result === 201) && amountOk) {
      const refId = String(vData.refNumber || trackId);
      await withTransaction(async (client) => {
        const lock = await client.query('SELECT status, user_id, days FROM payments WHERE id = $1 FOR UPDATE', [payment.id]);
        if (lock.rows[0]?.status !== 'pending') return;
        await client.query(`UPDATE payments SET status = 'paid', ref_id = $1, paid_at = NOW() WHERE id = $2`, [refId, payment.id]);
        await activateUserSubscriptionTx(client, lock.rows[0].user_id, lock.rows[0].days);
      });
      return res.redirect(`/?payment=success&ref=${encodeURIComponent(refId)}`);
    }
  } catch (e) {
    console.error('Zibal verify error:', e.message);
  }
  await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [String(orderId)]).catch(() => {});
  res.redirect('/?payment=failed');
});

// Callback زرین‌پال v4 (جدید و کامل در نسخه ۲.۰)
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
    if (payment.authority && String(payment.authority) !== String(Authority)) {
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

    if (code === 100 || code === 101) {
      const refId = String(vData.data.ref_id || Authority);
      await withTransaction(async (client) => {
        const lock = await client.query('SELECT status, user_id, days FROM payments WHERE id = $1 FOR UPDATE', [payment.id]);
        if (lock.rows[0]?.status !== 'pending') return;
        await client.query(`UPDATE payments SET status = 'paid', ref_id = $1, paid_at = NOW() WHERE id = $2`, [refId, payment.id]);
        await activateUserSubscriptionTx(client, lock.rows[0].user_id, lock.rows[0].days);
      });
      return res.redirect(`/?payment=success&ref=${encodeURIComponent(refId)}`);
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
      adminCodes: codesRes.rows.map(c => ({
        code: c.code, label: c.label, maxUses: c.max_uses, usedCount: c.used_count, active: c.active
      })),
      coupons: couponsRes.rows.map(c => ({
        code: c.code, percent: c.percent, label: c.label, active: c.active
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

    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3 || options.some(o => !o)) {
      return res.status(400).json({ error: 'گزینه‌ها یا شماره پاسخ صحیح نامعتبر است.' });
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
    res.status(500).json({ error: 'خطا در ویرایش سوال.' });
  }
});

app.delete('/api/admin/questions/:id', requireAdmin, async (req, res) => {
  try {
    const deleted = await withTransaction(async (client) => {
      const del = await client.query('DELETE FROM questions WHERE id = $1 RETURNING id', [req.params.id]);
      if (del.rows.length === 0) return false;
      // پاکسازی شناسه‌های یتیم از درسنامه‌ها
      await client.query(`
        UPDATE lessons
        SET linked_question_ids = (
          SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
          FROM jsonb_array_elements_text(linked_question_ids) elem
          WHERE elem <> $1
        )
        WHERE linked_question_ids ? $1
      `, [req.params.id]);
      return true;
    });
    if (!deleted) return res.status(404).json({ error: 'سوال یافت نشد.' });
    res.json({ message: 'سوال با موفقیت حذف شد.' });
  } catch (err) {
    res.status(500).json({ error: 'خطا در حذف سوال.' });
  }
});

// ورود گروهی تکه‌بندی‌شده (Chunked Bulk Import تا ۵۰۰ سوال در هر بسته با حذف خودکار تکرار)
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

    let added = 0;
    let skippedDuplicates = 0;
    let invalidCount = 0;
    const errors = [];

    await withTransaction(async (client) => {
      for (let i = 0; i < items.length; i++) {
        const q = items[i];
        const subjectId = String(q?.subjectId || '').trim();
        const stem = String(q?.stem || '').trim();
        const options = Array.isArray(q?.options) ? q.options.map(x => String(x || '').trim()) : [];
        const correctIndex = Number(q?.correctIndex);

        if (!validSubjects.has(subjectId) || stem.length < 5 || options.length !== 4 || options.some(o => !o) || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) {
          invalidCount++;
          if (errors.length < 10) {
            errors.push(`ردیف ${i + 1}: درس نامعتبر (${subjectId}) یا گزینه/کلید ناقص`);
          }
          continue;
        }

        const stemHash = computeStemHash(subjectId, stem);
        const id = 'q-' + crypto.randomBytes(5).toString('hex');
        const difficulty = ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium';

        const ins = await client.query(`
          INSERT INTO questions (id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, stem_hash, options, correct_index, explanation, trap_note, image_url, status)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,'published')
          ON CONFLICT (stem_hash) DO NOTHING
          RETURNING id
        `, [
          id, subjectId, String(q.subtopic || 'عمومی').trim(), String(q.year || 'تالیفی دوره ۵۴').trim(),
          difficulty, Boolean(q.isVip), Boolean(q.cycle54Tag), String(q.reference || 'رفرنس دوره ۵۴').trim(),
          stem, stemHash, JSON.stringify(options), correctIndex,
          String(q.explanation || '').trim(), String(q.trapNote || '').trim(), sanitizeImageUrl(q.imageUrl)
        ]);

        if (ins.rows.length > 0) added++;
        else skippedDuplicates++;
      }
    });

    res.json({
      added,
      skippedDuplicates,
      invalidCount,
      errors,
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
    const l = req.body;
    const pearls = Array.isArray(l.pearls) ? l.pearls.filter(Boolean) : old.pearls;

    const { rows } = await query(`
      UPDATE lessons SET
        subject_id=$1, subtopic=$2, title=$3, read_minutes=$4, cycle54_update=$5, is_vip=$6,
        reference=$7, summary=$8, first_step=$9, best_treatment=$10, pearls=$11::jsonb, trap=$12, updated_at=NOW()
      WHERE id=$13 RETURNING *
    `, [
      String(l.subjectId || old.subject_id).trim(), String(l.subtopic ?? old.subtopic).trim(),
      String(l.title ?? old.title).trim(), Number(l.readMinutes) || old.read_minutes,
      typeof l.cycle54Update === 'boolean' ? l.cycle54Update : old.cycle54_update,
      typeof l.isVip === 'boolean' ? l.isVip : old.is_vip,
      String(l.reference ?? old.reference).trim(), String(l.summary ?? old.summary).trim(),
      String(l.firstStep ?? old.first_step).trim(), String(l.bestTreatment ?? old.best_treatment).trim(),
      JSON.stringify(pearls), String(l.trap ?? old.trap).trim(), req.params.id
    ]);
    res.json({ lesson: rows[0], message: 'درسنامه ویرایش شد.' });
  } catch {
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
  await query('DELETE FROM admin_codes WHERE code = $1', [req.params.code]);
  res.json({ message: 'کد ادمین حذف شد.' });
});

// مدیریت کدهای تخفیف
app.post('/api/admin/coupons', requireAdmin, async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    const percent = Math.min(100, Math.max(1, Number(req.body.percent) || 15));
    const label = String(req.body.label || 'کد تخفیف ویژه').trim();
    if (!code) return res.status(400).json({ error: 'کد تخفیف را وارد کنید.' });

    const { rows } = await query(`
      INSERT INTO coupons (code, percent, label, active)
      VALUES ($1,$2,$3,TRUE)
      ON CONFLICT (code) DO UPDATE SET percent = EXCLUDED.percent, label = EXCLUDED.label, active = TRUE
      RETURNING *
    `, [code, percent, label]);
    res.status(201).json({ coupon: rows[0], message: `کد تخفیف ${code} (${percent}٪) فعال شد.` });
  } catch {
    res.status(500).json({ error: 'خطا در ثبت کد تخفیف.' });
  }
});

app.delete('/api/admin/coupons/:code', requireAdmin, async (req, res) => {
  await query('DELETE FROM coupons WHERE code = $1', [req.params.code]);
  res.json({ message: 'کد تخفیف حذف شد.' });
});

// تنظیمات تاریخ آزمون و متادیتا از پنل مدیریت
app.patch('/api/admin/meta', requireAdmin, async (req, res) => {
  try {
    const cur = await query(`SELECT value FROM app_meta WHERE key = 'main'`);
    const oldMeta = cur.rows[0]?.value || {};
    const nextMeta = {
      ...oldMeta,
      version: '2.0.0',
      examCycle: Number(req.body.examCycle) || oldMeta.examCycle || 54,
      examDate: req.body.examDate ? String(req.body.examDate).trim() : oldMeta.examDate,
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

// Fallback SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ================= Boot Server =================
async function start() {
  try {
    await initDatabase();
    app.listen(PORT, () => {
      console.log(`🚀 ResiPro PWA v2.0 (PostgreSQL) running on http://localhost:${PORT} (Payment: ${PAYMENT_MODE})`);
    });
  } catch (err) {
    console.error('❌ Failed to start server (PostgreSQL init failed):', err);
    process.exit(1);
  }
}

start();
