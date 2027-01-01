const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const {
  resolveFrontendPaths,
  resolveListenConfig,
  resolveJwtSecret,
  resolveBaseUrl,
  getPaymentConfig,
  safeSecretEqual
} = require('./lib/server-runtime');

const { pool, query, withTransaction, getDbMode } = require('./db/pool');
const { initDatabase, getTehranDateString, getServerSyllabusIndex } = require('./db/schema');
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
  CONCEPT_ID_REGEX,
  REVIEW_CONFIDENCE_THRESHOLD,
  VALID_REVIEW_STATUSES,
  SUBJECT_CODE_TO_DB_ID,
  validateConceptIds,
  autoTagRecordClosedSet,
  determineReviewStatus,
  computeConceptPriority,
  getRoutedSubjectCodes
} = require('./public/syllabus-engine');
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
  generateStudyCapsule,
  aiAutoTagQuestionClosedSet,
  aiAutoTagBatchMultiPass,
  generateStructuredLessonForConcept
} = require('./lib/ai-question-engine');
const {
  generateMnemonics,
  parseSpeechTranscriptToSteps,
  transcribeAudioToSteps
} = require('./lib/mnemonic-engine');

function resolveRecordTaxonomy(input, { strictExplicit = false } = {}) {
  const idx = getServerSyllabusIndex();
  const explicitRaw = input.conceptIds ?? input.concept_ids;
  const hasExplicitField = explicitRaw !== undefined && explicitRaw !== null;
  if (hasExplicitField) {
    const arr = Array.isArray(explicitRaw)
      ? explicitRaw
      : (typeof explicitRaw === 'string' && explicitRaw.trim() ? explicitRaw.split(/[,;\s]+/) : []);
    if (arr.length > 0) {
      const { validIds, rejectedIds } = validateConceptIds(arr, idx);
      if (strictExplicit && rejectedIds.length > 0) {
        const err = new Error(`شناسه(های) نامعتبر خارج از سرفصل قفل‌شده دوره ۵۴: ${rejectedIds.join(', ')}`);
        err.status = 400;
        throw err;
      }
      if (validIds.length > 0) {
        const conf = Number.isFinite(Number(input.mappingConfidence ?? input.mapping_confidence))
          ? Math.max(0, Math.min(1, Number(input.mappingConfidence ?? input.mapping_confidence)))
          : 0.96;
        const explicitStatus = VALID_REVIEW_STATUSES.includes(input.reviewStatus || input.review_status)
          ? (input.reviewStatus || input.review_status)
          : determineReviewStatus(validIds, conf);
        return {
          concept_ids: validIds.slice(0, 5),
          mapping_confidence: Number(conf.toFixed(3)),
          review_status: explicitStatus
        };
      }
    } else if (strictExplicit) {
      return {
        concept_ids: [],
        mapping_confidence: 0,
        review_status: 'unmapped'
      };
    }
  }
  const auto = autoTagRecordClosedSet(idx, input);
  return {
    concept_ids: auto.concept_ids,
    mapping_confidence: auto.mapping_confidence,
    review_status: auto.review_status
  };
}

const app = express();
const rawTrustProxy = String(process.env.TRUST_PROXY ?? '1').trim().toLowerCase();
const trustProxyValue = rawTrustProxy === 'false' || rawTrustProxy === '0'
  ? false
  : (rawTrustProxy === 'true'
    ? true
    : (/^\d+$/.test(rawTrustProxy) ? Number(rawTrustProxy) : 1));
app.set('trust proxy', trustProxyValue);

const FRONTEND_PATHS = resolveFrontendPaths(__dirname);
const { secret: JWT_SECRET, ephemeral: JWT_SECRET_EPHEMERAL, weak: JWT_SECRET_WEAK } = resolveJwtSecret(process.env);
if (JWT_SECRET_EPHEMERAL) {
  console.warn('⚠️ JWT_SECRET is not set in environment; using an ephemeral signing key for this process.');
} else if (JWT_SECRET_WEAK) {
  console.warn('⚠️ JWT_SECRET is shorter than 32 bytes; use a strong secret (>=32 bytes) before production.');
}

// Precomputed dummy bcrypt hash to equalize login response time when user is not found
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10);

function getAdminMasterCode() {
  return String(process.env.ADMIN_MASTER_CODE || '').trim();
}

function auditLog(action, req, details = {}) {
  console.info('[AUDIT]', JSON.stringify({
    ts: new Date().toISOString(),
    action,
    actorId: req?.user?.id || null,
    actorRole: req?.user?.role || null,
    ip: req?.ip || null,
    ...details
  }));
}

function isDemoModeEnabled() {
  return (
    String(process.env.ENABLE_DEMO_ACCOUNTS || '').trim().toLowerCase() === 'true' &&
    Boolean(String(process.env.DEMO_USER_PASSWORD || '').trim())
  );
}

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
  return jwt.sign(
    { id: user.id, role: user.role, tv: Number(user.token_version || 1) },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function sanitizeImageUrl(url) {
  if (!url) return null;
  const s = String(url).trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s) || /^\/(?!\/)/.test(s)) return s.slice(0, 1000);
  return null;
}

function escapeLike(input, maxLen = 120) {
  const s = String(input || '').trim().slice(0, maxLen);
  return s.replace(/[\\%_]/g, '\\$&');
}

function parseStrictInt(raw, min, max) {
  let n;
  if (typeof raw === 'number') {
    n = raw;
  } else if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    n = Number(raw.trim());
  } else {
    return null;
  }
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function parseStrictChoiceIndex(raw) {
  return parseStrictInt(raw, 0, 3);
}

const TTL_CACHE = new Map();
const CATALOG_CACHE_TTL_MS = 60 * 1000;

function getCachedValue(key) {
  const entry = TTL_CACHE.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    TTL_CACHE.delete(key);
    return null;
  }
  return entry.value;
}

function setCachedValue(key, value, ttlMs = CATALOG_CACHE_TTL_MS) {
  TTL_CACHE.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function invalidateCatalogCaches() {
  TTL_CACHE.delete('syllabus_stats_base');
  TTL_CACHE.delete('features_catalog_base');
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
      COUNT(*) FILTER (WHERE p.next_review_at IS NOT NULL AND p.next_review_at <= NOW())::int AS due_review_count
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
const isProduction = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'", 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      mediaSrc: ["'self'", 'blob:', 'data:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      workerSrc: ["'self'", 'blob:'],
      upgradeInsecureRequests: null
    }
  },
  crossOriginEmbedderPolicy: false,
}));
app.use(compression());
const allowedCorsOrigins = String(process.env.CORS_ORIGIN || '')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);
app.use(cors(
  allowedCorsOrigins.length > 0
    ? { origin: allowedCorsOrigins }
    : (isProduction ? { origin: false } : undefined)
));
const defaultJsonParser = express.json({ limit: '512kb' });
const largeJsonParser = express.json({ limit: '10mb' });
const LARGE_JSON_ROUTES = new Set([
  '/api/admin/questions/bulk',
  '/api/mnemonic/transcribe-audio'
]);
app.use((req, res, next) => {
  if (req.method === 'POST' && LARGE_JSON_ROUTES.has(req.path)) {
    return largeJsonParser(req, res, next);
  }
  return defaultJsonParser(req, res, next);
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'تعداد تلاش‌های احراز هویت بیش از حد مجاز است. لطفاً ۱۵ دقیقه دیگر تلاش کنید.' }
});

const publicReadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'تعداد درخواست‌ها در دقیقه بیش از حد مجاز است. کمی صبر کنید.' }
});

const quizGenLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'تعداد درخواست‌های ساخت آزمون در دقیقه بیش از حد مجاز است. کمی صبر کنید.' }
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'تعداد درخواست‌های استاد هوشمند در دقیقه به سقف رسید. کمی صبر کنید.' }
});

const mnemonicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 24,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'تعداد درخواست‌های سرواژه‌ساز هوشمند در دقیقه به سقف رسید. لطفاً چند لحظه بعد تلاش کنید.' }
});

const audioLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'تعداد درخواست‌های تبدیل صدا به متن در دقیقه به سقف رسید. لطفاً چند لحظه بعد تلاش کنید.' }
});

const adminBatchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'سقف درخواست‌های دسته‌ای ادمین در ۱۵ دقیقه به پایان رسید. کمی صبر کنید.' }
});

const adminAiBatchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'سقف درخواست‌های برچسب‌گذاری هوشمند در ۱۵ دقیقه به پایان رسید. کمی صبر کنید.' }
});

const adminDestructiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'تعداد عملیات‌های حذف گروهی در ۱۵ دقیقه به سقف رسید.' }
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
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    req.user = null;
    req.tokenExpired = true;
    return next();
  }
  try {
    const { rows } = await query(
      'SELECT id, name, phone, role, vip_until, streak, last_active_date, xp, token_version, created_at FROM users WHERE id = $1',
      [payload.id]
    );
    if (rows[0] && Number(rows[0].token_version || 1) === Number(payload.tv || 1)) {
      req.user = rows[0];
    } else {
      req.user = null;
      req.tokenExpired = true;
    }
    return next();
  } catch (err) {
    console.error('Auth DB lookup error:', err.message);
    return res.status(503).json({ error: 'خطای موقت در بررسی حساب کاربری. لطفاً دوباره تلاش کنید.' });
  }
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
    const dbMode = getDbMode();
    const payCfg = getPaymentConfig(process.env);
    const hasDatabaseUrl = Boolean(String(process.env.DATABASE_URL || '').trim());
    const isProd = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
    if ((hasDatabaseUrl || isProd) && dbMode !== 'postgres') {
      return res.status(503).json({
        ok: false,
        status: 'degraded',
        db: 'degraded',
        dbMode,
        paymentMode: payCfg.mode
      });
    }
    res.json({ ok: true, status: 'ok', version: '2.0.0', db: 'connected', dbMode, paymentMode: payCfg.mode });
  } catch (err) {
    console.error('Health check failed:', err.message);
    res.status(503).json({ ok: false, status: 'error', db: 'disconnected', dbMode: getDbMode() });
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

    const passwordHash = await bcrypt.hash(password, 10);

    const result = await withTransaction(async (client) => {
      const existing = await client.query('SELECT id FROM users WHERE phone = $1', [phone]);
      if (existing.rows.length > 0) {
        const err = new Error('این شماره موبایل قبلاً ثبت شده است. لطفاً وارد شوید.');
        err.status = 409;
        throw err;
      }

      // Public registration MUST always start as 'user' with no VIP (never auto-promote via ADMIN_PHONES)
      let role = 'user';
      let adminGrantedByCode = false;
      let usedMasterCode = false;
      let usedInviteCode = null;

      if (adminCode) {
        const masterCode = getAdminMasterCode();
        const isMaster = safeSecretEqual(adminCode, masterCode);
        if (!isMaster) {
          const codeRes = await client.query(
            `UPDATE admin_codes SET used_count = used_count + 1
             WHERE UPPER(code) = $1 AND active = TRUE AND used_count < max_uses
             RETURNING code`,
            [adminCode.toUpperCase()]
          );
          if (codeRes.rows.length === 0) {
            const err = new Error('کد فعال‌سازی ادمین نامعتبر یا منقضی شده است.');
            err.status = 400;
            throw err;
          }
          usedInviteCode = codeRes.rows[0].code;
        } else {
          usedMasterCode = true;
        }
        role = 'admin';
        adminGrantedByCode = true;
      }

      const id = 'u-' + crypto.randomBytes(6).toString('hex');
      const vipUntil = role === 'admin' ? new Date(Date.now() + 365 * 86400000).toISOString() : null;
      const today = getTehranDateString();

      const { rows } = await client.query(
        `INSERT INTO users (id, name, phone, password_hash, role, vip_until, streak, last_active_date, xp)
         VALUES ($1,$2,$3,$4,$5,$6,1,$7,50)
         RETURNING *`,
        [id, name, phone, passwordHash, role, vipUntil, today]
      );
      return { user: rows[0], adminGrantedByCode, usedMasterCode, usedInviteCode };
    });

    if (result.adminGrantedByCode) {
      auditLog('admin_promoted_register', req, {
        targetUserId: result.user.id,
        viaMaster: result.usedMasterCode,
        inviteCode: result.usedInviteCode
      });
    }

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
    res.status(err.status || 500).json({ error: err.status ? err.message : 'خطا در ثبت‌نام.' });
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const phone = normalizePhone(req.body.phone);
    const password = String(req.body.password || '');

    const { rows } = await query('SELECT * FROM users WHERE phone = $1', [phone]);
    const user = rows[0];
    const hashToCompare = user ? user.password_hash : DUMMY_PASSWORD_HASH;
    const passwordMatches = await bcrypt.compare(password, hashToCompare);
    if (!user || !passwordMatches) {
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

    const { updatedUser, usedMasterCode, usedInviteCode } = await withTransaction(async (client) => {
      const masterCode = getAdminMasterCode();
      const isMaster = safeSecretEqual(code, masterCode);
      let inviteCode = null;
      if (!isMaster) {
        const codeRes = await client.query(
          `UPDATE admin_codes SET used_count = used_count + 1
           WHERE UPPER(code) = $1 AND active = TRUE AND used_count < max_uses
           RETURNING code`,
          [code.toUpperCase()]
        );
        if (codeRes.rows.length === 0) {
          const err = new Error('کد وارد شده نامعتبر یا ظرفیت استفاده از آن تکمیل شده است.');
          err.status = 403;
          throw err;
        }
        inviteCode = codeRes.rows[0].code;
      }

      const nextVip = isUserVip(req.user)
        ? req.user.vip_until
        : new Date(Date.now() + 365 * 86400000).toISOString();

      const { rows } = await client.query(
        `UPDATE users SET role = 'admin', vip_until = $1 WHERE id = $2 RETURNING *`,
        [nextVip, req.user.id]
      );
      return { updatedUser: rows[0], usedMasterCode: isMaster, usedInviteCode: inviteCode };
    });

    auditLog('admin_promoted_unlock', req, {
      targetUserId: updatedUser.id,
      viaMaster: usedMasterCode,
      inviteCode: usedInviteCode
    });

    res.json({
      token: signToken(updatedUser),
      user: sanitizeUser(updatedUser),
      message: 'کد تایید شد! پنل فرماندهی و مدیریت برای حساب شما باز شد.'
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'خطا در تایید کد.' });
  }
});

// ================= Lightweight Bootstrap (Scales to 5,000+ Questions) =================
app.get('/api/bootstrap', publicReadLimiter, optionalAuth, async (req, res) => {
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

    const payCfg = getPaymentConfig(process.env);
    res.json({
      meta,
      paymentMode: payCfg.mode,
      demoMode: isDemoModeEnabled(),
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
app.get('/api/questions', publicReadLimiter, optionalAuth, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(5, parseInt(req.query.limit, 10) || 20));
    const offset = (page - 1) * limit;
    const subjectId = req.query.subjectId && req.query.subjectId !== 'all' ? String(req.query.subjectId) : null;
    const search = String(req.query.search || '').trim().slice(0, 120);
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
      const escapedSearch = escapeLike(search, 120);
      conditions.push(`(q.stem ILIKE $${pIdx} ESCAPE '\\' OR q.subtopic ILIKE $${pIdx} ESCAPE '\\' OR q.reference ILIKE $${pIdx} ESCAPE '\\' OR q.year ILIKE $${pIdx} ESCAPE '\\')`);
      params.push(`%${escapedSearch}%`);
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
app.post('/api/quiz/generate', quizGenLimiter, optionalAuth, async (req, res) => {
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

    const pCols = `p.is_bookmarked, p.is_doubtful, p.is_blank, p.personal_note, p.explanation_highlights`;
    let rows = [];
    let title = String(req.body.title || '').trim();
    let stageMeta = null;

    if (source === 'concept' && req.body.conceptId) {
      const idx = getServerSyllabusIndex();
      const cid = String(req.body.conceptId || '').trim().toUpperCase();
      if (!CONCEPT_ID_REGEX.test(cid) || !idx.conceptMap.has(cid)) {
        return res.status(400).json({ error: 'شناسه میکرومبحث (concept_id) در سرفصل دوره ۵۴ معتبر نیست.' });
      }
      const concept = idx.conceptMap.get(cid);
      const r = await query(`
        SELECT q.*, ${pCols}
        FROM questions q
        LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
        WHERE q.status = 'published' AND q.concept_ids ? $2
        ORDER BY (CASE WHEN p.answered_at IS NULL THEN 0 ELSE 1 END), RANDOM()
        LIMIT $3
      `, [userId, cid, requestedCount]);
      rows = r.rows;
      title = title || `تست‌های ${concept.title_fa} (${cid})`;
    } else if (source === 'single' && questionId) {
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
      const r = await query(`
        SELECT q.*, ${pCols},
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
      if (bp.subjects.includes('all')) {
        const r = await query(`
          SELECT q.*, ${pCols}
          FROM questions q
          LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
          WHERE q.status = 'published'
          ORDER BY RANDOM()
          LIMIT $2
        `, [userId, limitQ]);
        rows = r.rows;
      } else {
        const r = await query(`
          SELECT q.*, ${pCols}
          FROM questions q
          LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
          WHERE q.status = 'published' AND q.subject_id = ANY($2::text[])
          ORDER BY RANDOM()
          LIMIT $3
        `, [userId, bp.subjects, limitQ]);
        rows = r.rows;
        if (rows.length < Math.min(limitQ, 6)) {
          const picked = rows.map(x => x.id);
          const extra = await query(`
            SELECT q.*, ${pCols}
            FROM questions q
            LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
            WHERE q.status = 'published' AND NOT (q.id = ANY($2::text[]))
            ORDER BY RANDOM()
            LIMIT $3
          `, [userId, picked, Math.max(0, Math.min(limitQ, 10) - rows.length)]);
          rows = [...rows, ...extra.rows];
        }
      }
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

      params.push(requestedCount);
      const r = await query(`
        SELECT q.*, ${pCols}
        FROM questions q
        LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
        WHERE ${conds.join(' AND ')}
        ORDER BY (CASE WHEN p.answered_at IS NULL THEN 0 ELSE 1 END), RANDOM()
        LIMIT $${idx}
      `, params);
      rows = r.rows;
      const modeNames = { subject: 'درسمحور', subtopic: 'مبحث‌محور', review: 'مروری' };
      title = title || `آزمون هوشمند ${modeNames[builderMode]} (${rows.length} تست)`;
    } else if (source === 'national') {
      const subjRes = await query('SELECT id, exam_count FROM subjects ORDER BY sort_order ASC');
      const totalWeight = subjRes.rows.reduce((acc, s) => acc + s.exam_count, 0) || 200;
      const pickedIds = new Set();
      const pickedRows = [];

      for (const s of subjRes.rows) {
        const quota = Math.max(1, Math.round((s.exam_count / totalWeight) * requestedCount));
        const r = await query(`
          SELECT q.*, ${pCols}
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
      if (pickedRows.length < requestedCount) {
        const remaining = requestedCount - pickedRows.length;
        const extra = await query(`
          SELECT q.*, ${pCols}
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
        SELECT q.*, ${pCols}
        FROM user_question_progress p
        JOIN questions q ON q.id = p.question_id
        WHERE p.user_id = $1 AND q.status = 'published'
          AND p.next_review_at IS NOT NULL AND p.next_review_at <= NOW()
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
      if (onlyUnsolved && req.user) {
        conds.push(`p.answered_at IS NULL`);
      }
      params.push(requestedCount);
      const r = await query(`
        SELECT q.*, ${pCols}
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
    const selectedIndex = parseStrictChoiceIndex(req.body.selectedIndex);
    const timeSpentSec = Math.min(3600, Math.max(1, Number(req.body.timeSpentSec) || 15));

    if (selectedIndex === null) {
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
        // Serialize concurrent answer submissions for the same user to avoid double XP / lost FSRS reps
        await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
        const prevRes = await client.query(
          'SELECT * FROM user_question_progress WHERE user_id = $1 AND question_id = $2 FOR UPDATE',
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

        // بروزرسانی پیشرفت کاربر روی concept_idهای متصل به سوال
        const qConceptIds = Array.isArray(q.concept_ids) ? q.concept_ids : [];
        const syllabusIdx = getServerSyllabusIndex();
        for (const cid of qConceptIds) {
          if (!syllabusIdx.conceptMap.has(cid)) continue;
          await client.query(`
            INSERT INTO user_concept_progress (user_id, concept_id, attempts, correct_count, mastery_pct, last_practiced_at)
            VALUES ($1, $2, 1, $3, $4, NOW())
            ON CONFLICT (user_id, concept_id) DO UPDATE SET
              attempts = user_concept_progress.attempts + 1,
              correct_count = user_concept_progress.correct_count + $3,
              mastery_pct = LEAST(100, ROUND(((user_concept_progress.correct_count + $3)::numeric / (user_concept_progress.attempts + 1)) * 100)::smallint),
              last_practiced_at = NOW()
          `, [req.user.id, cid, isCorrect ? 1 : 0, isCorrect ? 100 : 0]);
        }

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

    const nextFsrs = await withTransaction(async (client) => {
      const prevRes = await client.query(
        'SELECT * FROM user_question_progress WHERE user_id = $1 AND question_id = $2 FOR UPDATE',
        [req.user.id, questionId]
      );
      const prev = prevRes.rows[0];
      if (!prev) {
        const err = new Error('ابتدا به این سوال پاسخ دهید.');
        err.status = 404;
        throw err;
      }

      const baseBox = Math.max(0, (prev.fsrs_box || 1) - (prev.is_correct ? 1 : 0));
      const basePrev = { ...prev, fsrs_box: baseBox, fsrs_reps: Math.max(0, (prev.fsrs_reps || 1) - 1) };
      const computed = computeNextFsrs(basePrev, rating !== 'again', rating);
      const safeLapses = (!prev.is_correct && rating === 'again') ? prev.fsrs_lapses : computed.lapses;

      await client.query(`
        UPDATE user_question_progress
        SET fsrs_box = $1, fsrs_reps = $2, fsrs_lapses = $3, next_review_at = $4, last_reviewed_at = NOW()
        WHERE user_id = $5 AND question_id = $6
      `, [computed.box, prev.fsrs_reps, safeLapses, computed.nextReviewAt, req.user.id, questionId]);

      return { ...computed, reps: prev.fsrs_reps, lapses: safeLapses };
    });

    res.json({ fsrs: nextFsrs, message: 'برنامه مرور هوشمند FSRS تنظیم شد.' });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'خطا در تنظیم مرور هوشمند.' });
  }
});

// ================= Exam Mode: Atomic Bulk Submission =================
app.post('/api/quiz/submit-exam', optionalAuth, async (req, res) => {
  try {
    const rawQuestionIds = Array.isArray(req.body.questionIds) ? req.body.questionIds : [];
    const questionIds = Array.from(new Set(rawQuestionIds.map(x => String(x || '').trim()).filter(Boolean))).slice(0, 200);
    const answers = req.body.answers && typeof req.body.answers === 'object' && !Array.isArray(req.body.answers) ? req.body.answers : {};
    const elapsedSec = Math.min(86400, Math.max(1, Number(req.body.elapsedSec) || 60));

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
      const rawSel = Object.hasOwn(answers, qId) ? answers[qId] : undefined;
      const sel = parseStrictChoiceIndex(rawSel);
      const hasSel = sel !== null;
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
        toSave.push({
          qId: q.id,
          subjectId: q.subject_id,
          sel,
          isCorrect,
          conceptIds: Array.isArray(q.concept_ids) ? q.concept_ids : []
        });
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
      const syllabusIdx = getServerSyllabusIndex();
      await withTransaction(async (client) => {
        // Serialize concurrent submissions for the same user to avoid double XP / lost FSRS reps
        await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
        const allIds = [...toSave.map(x => x.qId), ...blankItems.map(x => x.qId)];
        const prevRes = await client.query(
          `SELECT question_id, fsrs_box, fsrs_reps, fsrs_lapses, xp_awarded
           FROM user_question_progress WHERE user_id = $1 AND question_id = ANY($2::text[]) FOR UPDATE`,
          [req.user.id, allIds]
        );
        const prevMap = new Map(prevRes.rows.map(r => [r.question_id, r]));

        const dailyAgg = new Map();
        const conceptAgg = new Map();

        for (const item of toSave) {
          const prev = prevMap.get(item.qId);
          const nextFsrs = computeNextFsrs(prev, item.isCorrect, item.isCorrect ? 'good' : 'again');
          if (!prev || !prev.xp_awarded) {
            xpGained += item.isCorrect ? 15 : 5;
          }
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
          `, [req.user.id, item.qId, item.sel, item.isCorrect, avgSec, nextFsrs.box, nextFsrs.reps, nextFsrs.lapses, nextFsrs.nextReviewAt]);

          const d = dailyAgg.get(item.subjectId) || { tests: 0, correct: 0, wrong: 0, blank: 0, studySeconds: 0 };
          d.tests += 1;
          d.correct += item.isCorrect ? 1 : 0;
          d.wrong += item.isCorrect ? 0 : 1;
          d.studySeconds += Math.min(240, avgSec);
          dailyAgg.set(item.subjectId, d);

          for (const cid of item.conceptIds) {
            if (!syllabusIdx.conceptMap.has(cid)) continue;
            const c = conceptAgg.get(cid) || { attempts: 0, correct: 0 };
            c.attempts += 1;
            c.correct += item.isCorrect ? 1 : 0;
            conceptAgg.set(cid, c);
          }
        }

        // ثبت سوالات سفید/نزده بدون پاک کردن سابقه پاسخگویی قبلی کاربر
        for (const bItem of blankItems) {
          await client.query(`
            INSERT INTO user_question_progress
              (user_id, question_id, is_blank, last_reviewed_at, next_review_at)
            VALUES ($1, $2, TRUE, NOW(), NOW() + INTERVAL '12 hours')
            ON CONFLICT (user_id, question_id) DO UPDATE SET
              is_blank = TRUE,
              last_reviewed_at = NOW(),
              next_review_at = LEAST(
                COALESCE(user_question_progress.next_review_at, NOW() + INTERVAL '12 hours'),
                NOW() + INTERVAL '12 hours'
              )
          `, [req.user.id, bItem.qId]);

          const d = dailyAgg.get(bItem.subjectId) || { tests: 0, correct: 0, wrong: 0, blank: 0, studySeconds: 0 };
          d.blank += 1;
          d.studySeconds += Math.min(60, avgSec);
          dailyAgg.set(bItem.subjectId, d);
        }

        for (const [subjectId, d] of dailyAgg.entries()) {
          await recordDailyActivity(client.query.bind(client), {
            userId: req.user.id,
            subjectId,
            tests: d.tests,
            correct: d.correct,
            wrong: d.wrong,
            blank: d.blank,
            studySeconds: d.studySeconds
          });
        }

        for (const [cid, c] of conceptAgg.entries()) {
          await client.query(`
            INSERT INTO user_concept_progress (user_id, concept_id, attempts, correct_count, mastery_pct, last_practiced_at)
            VALUES ($1, $2, $3, $4, LEAST(100, ROUND(($4::numeric / $3) * 100)::smallint), NOW())
            ON CONFLICT (user_id, concept_id) DO UPDATE SET
              attempts = user_concept_progress.attempts + EXCLUDED.attempts,
              correct_count = user_concept_progress.correct_count + EXCLUDED.correct_count,
              mastery_pct = LEAST(100, ROUND(((user_concept_progress.correct_count + EXCLUDED.correct_count)::numeric / (user_concept_progress.attempts + EXCLUDED.attempts)) * 100)::smallint),
              last_practiced_at = NOW()
          `, [req.user.id, cid, c.attempts, c.correct]);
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

    const qCheck = await query(`SELECT id FROM questions WHERE id = $1 AND status = 'published'`, [questionId]);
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
    const pearlIndex = parseStrictInt(req.body.pearlIndex, 0, 200);
    if (pearlIndex === null) {
      return res.status(400).json({ error: 'شماره نکته نامعتبر است.' });
    }
    const lCheck = await query('SELECT id FROM lessons WHERE id = $1', [lessonId]);
    if (lCheck.rows.length === 0) return res.status(404).json({ error: 'درسنامه یافت نشد.' });

    const list = await withTransaction(async (client) => {
      await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
      const cur = await client.query(
        'SELECT highlights FROM user_lesson_highlights WHERE user_id = $1 AND lesson_id = $2 FOR UPDATE',
        [req.user.id, lessonId]
      );
      const next = Array.isArray(cur.rows[0]?.highlights) ? [...cur.rows[0].highlights] : [];
      const idx = next.indexOf(pearlIndex);
      if (idx >= 0) next.splice(idx, 1);
      else next.push(pearlIndex);

      await client.query(`
        INSERT INTO user_lesson_highlights (user_id, lesson_id, highlights)
        VALUES ($1, $2, $3::jsonb)
        ON CONFLICT (user_id, lesson_id) DO UPDATE SET highlights = EXCLUDED.highlights
      `, [req.user.id, lessonId, JSON.stringify(next)]);
      return next;
    });

    res.json({ highlights: list });
  } catch {
    res.status(500).json({ error: 'خطا در ذخیره هایلایت.' });
  }
});

app.post('/api/progress/merge', requireAuth, async (req, res) => {
  try {
    const guest = req.body.guestProgress;
    if (!guest || typeof guest !== 'object' || Array.isArray(guest)) return res.json({ merged: 0 });

    const answers = guest.answers && typeof guest.answers === 'object' && !Array.isArray(guest.answers)
      ? Object.entries(guest.answers).slice(0, 200)
      : [];
    const bookmarks = Array.isArray(guest.bookmarks) ? guest.bookmarks.slice(0, 200) : [];
    const doubtful = Array.isArray(guest.doubtful) ? guest.doubtful.slice(0, 200) : [];
    const highlights = guest.highlights && typeof guest.highlights === 'object' && !Array.isArray(guest.highlights)
      ? Object.entries(guest.highlights).slice(0, 100)
      : [];
    const notes = guest.notes && typeof guest.notes === 'object' && !Array.isArray(guest.notes)
      ? Object.entries(guest.notes).slice(0, 200)
      : [];
    const expHighlights = guest.expHighlights && typeof guest.expHighlights === 'object' && !Array.isArray(guest.expHighlights)
      ? Object.entries(guest.expHighlights).slice(0, 200)
      : [];

    let mergedCount = 0;

    await withTransaction(async (client) => {
      const qIds = Array.from(new Set([
        ...answers.map(([id]) => id),
        ...bookmarks,
        ...doubtful,
        ...notes.map(([id]) => id),
        ...expHighlights.map(([id]) => id)
      ]));
      if (qIds.length > 0) {
        const validQ = await client.query(
          `SELECT id, correct_index FROM questions WHERE id = ANY($1::text[]) AND status = 'published'`,
          [qIds]
        );
        const validMap = new Map(validQ.rows.map(r => [r.id, Number(r.correct_index)]));

        for (const [qId, ans] of answers) {
          if (!validMap.has(qId) || !ans || typeof ans !== 'object') continue;
          const sel = parseStrictChoiceIndex(ans.selectedIndex);
          if (sel === null) continue;
          const isCorr = sel === validMap.get(qId);
          const ins = await client.query(`
            INSERT INTO user_question_progress (user_id, question_id, selected_index, is_correct, answered_at, fsrs_box, fsrs_reps, next_review_at, xp_awarded)
            VALUES ($1,$2,$3,$4,NOW(),$5,1,$6,TRUE)
            ON CONFLICT (user_id, question_id) DO NOTHING
            RETURNING question_id
          `, [req.user.id, qId, sel, isCorr, isCorr ? 2 : 1, new Date(Date.now() + (isCorr ? 3 : 0.5) * 86400000).toISOString()]);
          if (ins.rows.length > 0) mergedCount++;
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

        for (const [qId, noteRaw] of notes) {
          const note = String(noteRaw || '').trim().slice(0, 2000);
          if (!validMap.has(qId) || !note) continue;
          await client.query(`
            INSERT INTO user_question_progress (user_id, question_id, personal_note)
            VALUES ($1,$2,$3)
            ON CONFLICT (user_id, question_id) DO UPDATE SET
              personal_note = CASE
                WHEN COALESCE(LENGTH(TRIM(user_question_progress.personal_note)), 0) = 0 THEN EXCLUDED.personal_note
                ELSE user_question_progress.personal_note
              END
          `, [req.user.id, qId, note]);
        }

        for (const [qId, hlArr] of expHighlights) {
          const cleanHl = normalizeExplanationHighlights(hlArr);
          if (!validMap.has(qId) || cleanHl.length === 0) continue;
          await client.query(`
            INSERT INTO user_question_progress (user_id, question_id, explanation_highlights)
            VALUES ($1,$2,$3::jsonb)
            ON CONFLICT (user_id, question_id) DO UPDATE SET
              explanation_highlights = CASE
                WHEN jsonb_array_length(user_question_progress.explanation_highlights) = 0 THEN EXCLUDED.explanation_highlights
                ELSE user_question_progress.explanation_highlights
              END
          `, [req.user.id, qId, JSON.stringify(cleanHl)]);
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
    conceptIds: Array.isArray(row.concept_ids) ? row.concept_ids : [],
    mappingConfidence: Number(row.mapping_confidence || 0),
    reviewStatus: row.review_status || 'unmapped',
    rawCapsuleJson: row.raw_capsule_json || null,
    fromDb: true,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// ۱. کاتالوگ مدومایند، کپسول میکرومبحثی، برنامه ۲۱/۱۶ مرحله آزمون و فهرست زیرمباحث برای آزمون‌ساز هوشمند
app.get('/api/features/catalog', publicReadLimiter, optionalAuth, async (req, res) => {
  try {
    const vip = isUserVip(req.user);
    let baseCatalog = getCachedValue('features_catalog_base');

    const [attemptsRes] = await Promise.all([
      req.user
        ? query(`
            SELECT track, stage_number, MAX(score600)::int AS best_score600, MAX(pct)::int AS best_pct, COUNT(*)::int AS attempts, MAX(completed_at) AS last_at
            FROM user_stage_attempts
            WHERE user_id = $1
            GROUP BY track, stage_number
          `, [req.user.id])
        : Promise.resolve({ rows: [] }),
      baseCatalog
        ? Promise.resolve()
        : (async () => {
            const [subtopicRes, dbCapsulesRes] = await Promise.all([
              query(`
                SELECT subject_id, subtopic, COUNT(*)::int AS count
                FROM questions
                WHERE status = 'published'
                GROUP BY subject_id, subtopic
                ORDER BY subject_id ASC, count DESC
              `),
              query(`SELECT * FROM study_capsules ORDER BY updated_at DESC, created_at DESC`)
            ]);
            const dbCapsules = dbCapsulesRes.rows.map(formatStudyCapsuleRow);
            const seenCapKeys = new Set(dbCapsules.flatMap(c => [c.id, c.conceptId].filter(Boolean)));
            const mergedCapsules = [
              ...dbCapsules,
              ...CAPSULES.filter(c => !seenCapKeys.has(c.id))
            ];
            baseCatalog = {
              mindmaps: MINDMAPS,
              capsules: mergedCapsules,
              subtopics: subtopicRes.rows.map(r => ({
                subjectId: r.subject_id,
                subtopic: r.subtopic,
                count: r.count
              }))
            };
            setCachedValue('features_catalog_base', baseCatalog);
          })()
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

    res.json({
      mindmaps: baseCatalog.mindmaps,
      capsules: baseCatalog.capsules,
      examStages: {
        residency: decorateStages(RESIDENCY_STAGE_BLUEPRINTS, 'residency'),
        preintern: decorateStages(PREINTERN_STAGE_BLUEPRINTS, 'preintern')
      },
      subtopics: baseCatalog.subtopics
    });
  } catch (err) {
    console.error('Features catalog error:', err);
    res.status(500).json({ error: 'خطا در دریافت کاتالوگ امکانات.' });
  }
});

// ۲. نمونه تصادفی رایگان پاسخنامه تشریحی (پاسخ تشریحی اما متفاوت!)
app.get('/api/quiz/random-sample', publicReadLimiter, optionalAuth, async (req, res) => {
  try {
    const userId = req.user?.id || '__guest__';
    const r = await query(`
      SELECT q.*, p.is_bookmarked, p.is_doubtful, p.is_blank, p.personal_note, p.explanation_highlights
      FROM questions q
      LEFT JOIN user_question_progress p ON p.question_id = q.id AND p.user_id = $1
      WHERE q.status = 'published' AND q.is_vip = FALSE
      ORDER BY RANDOM()
      LIMIT 1
    `, [userId]);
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
    const qCheck = await query(`SELECT id FROM questions WHERE id = $1 AND status = 'published'`, [questionId]);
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
    const segmentIndex = parseStrictInt(req.body.segmentIndex, 0, 200);
    const color = String(req.body.color || 'amber').trim();
    if (segmentIndex === null) {
      return res.status(400).json({ error: 'شماره بخش پاسخنامه نامعتبر است.' });
    }
    const qCheck = await query(`SELECT id FROM questions WHERE id = $1 AND status = 'published'`, [questionId]);
    if (qCheck.rows.length === 0) return res.status(404).json({ error: 'سوال یافت نشد.' });

    const nextList = await withTransaction(async (client) => {
      await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
      const cur = await client.query(
        'SELECT explanation_highlights FROM user_question_progress WHERE user_id = $1 AND question_id = $2 FOR UPDATE',
        [req.user.id, questionId]
      );
      const updated = toggleExplanationHighlight(cur.rows[0]?.explanation_highlights, segmentIndex, color);

      await client.query(`
        INSERT INTO user_question_progress (user_id, question_id, explanation_highlights)
        VALUES ($1, $2, $3::jsonb)
        ON CONFLICT (user_id, question_id) DO UPDATE SET explanation_highlights = EXCLUDED.explanation_highlights
      `, [req.user.id, questionId, JSON.stringify(updated)]);
      return updated;
    });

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
app.get('/api/review/boxes', publicReadLimiter, optionalAuth, async (req, res) => {
  try {
    if (!req.user) {
      return res.json({
        authenticated: false,
        boxes: { wrong: [], blank: [], hard: [], fsrs: [] }
      });
    }
    const boxLimit = Math.min(200, Math.max(10, parseInt(req.query.limit, 10) || 100));
    const maxScan = 1000;
    const { rows } = await query(`
      SELECT q.id, q.subject_id, q.subtopic, q.difficulty, LEFT(q.stem, 130) AS stem, q.year,
             p.is_correct, p.is_blank, p.is_doubtful, p.is_bookmarked, p.fsrs_box, p.next_review_at, p.answered_at,
             (COALESCE(LENGTH(TRIM(p.personal_note)), 0) > 0) AS has_note
      FROM user_question_progress p
      JOIN questions q ON q.id = p.question_id
      WHERE p.user_id = $1 AND q.status = 'published'
      ORDER BY p.last_reviewed_at DESC NULLS LAST, p.answered_at DESC NULLS LAST
      LIMIT $2
    `, [req.user.id, maxScan]);

    const now = Date.now();
    const mapPreview = r => ({
      id: r.id,
      subjectId: r.subject_id,
      subtopic: r.subtopic,
      difficulty: r.difficulty,
      year: r.year,
      stemPreview: r.stem.length > 120 ? r.stem.slice(0, 120) + '...' : r.stem,
      hasNote: Boolean(r.has_note)
    });

    const wrong = rows.filter(r => r.is_correct === false).slice(0, boxLimit).map(mapPreview);
    const blank = rows.filter(r => r.is_blank === true).slice(0, boxLimit).map(mapPreview);
    const hard = rows.filter(r => r.answered_at !== null && r.difficulty === 'hard').slice(0, boxLimit).map(mapPreview);
    const fsrs = rows.filter(r =>
      r.is_doubtful === true ||
      (r.next_review_at && new Date(r.next_review_at).getTime() <= now) ||
      (r.answered_at !== null && Number(r.fsrs_box) <= 1)
    ).slice(0, boxLimit).map(mapPreview);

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
app.get('/api/bookmarks', publicReadLimiter, optionalAuth, async (req, res) => {
  try {
    if (!req.user) {
      return res.json({ authenticated: false, items: [] });
    }
    const filter = req.query.filter === 'notes' ? 'notes' : 'bookmarks';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(300, Math.max(10, parseInt(req.query.limit, 10) || 200));
    const offset = (page - 1) * limit;
    const whereClause = filter === 'notes'
      ? `p.user_id = $1 AND q.status = 'published' AND COALESCE(LENGTH(TRIM(p.personal_note)), 0) > 0`
      : `p.user_id = $1 AND q.status = 'published' AND p.is_bookmarked = TRUE`;

    const { rows } = await query(`
      SELECT q.id, q.subject_id, q.subtopic, q.year, q.difficulty, LEFT(q.stem, 150) AS stem, q.reference, q.is_vip,
             p.is_correct, p.answered_at, p.is_bookmarked, p.is_doubtful, p.personal_note, p.explanation_highlights
      FROM user_question_progress p
      JOIN questions q ON q.id = p.question_id
      WHERE ${whereClause}
      ORDER BY q.subject_id ASC, q.subtopic ASC, p.answered_at DESC NULLS LAST
      LIMIT $2 OFFSET $3
    `, [req.user.id, limit, offset]);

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
          SELECT p.*, q.subject_id, q.difficulty, q.cycle54_tag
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
      totalBank: totalQRes.rows[0]?.total || 0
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

function checkAiUserAccess(user, runtime, featureLabel = 'سرویس هوش مصنوعی') {
  if (user?.role === 'admin') return { allowed: true };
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
      error: `${featureLabel} ویژه مشترکین VIP است.`
    };
  }
  return { allowed: true };
}

async function reserveAiQuota(userId, limit, usageDate = getTehranDateString()) {
  const safeLimit = Math.max(1, Number(limit) || 1);
  const { rows } = await query(
    `INSERT INTO user_ai_usage (user_id, usage_date, generations_count, updated_at)
     VALUES ($1, $2, 1, NOW())
     ON CONFLICT (user_id, usage_date)
     DO UPDATE SET
       generations_count = user_ai_usage.generations_count + 1,
       updated_at = NOW()
     WHERE user_ai_usage.generations_count < $3
     RETURNING generations_count`,
    [userId, usageDate, safeLimit]
  );
  if (rows.length === 0) {
    return { reserved: false, usageDate };
  }
  return { reserved: true, usedCount: rows[0].generations_count, usageDate };
}

async function releaseAiQuota(userId, usageDate) {
  if (!userId || !usageDate) return;
  try {
    await query(
      `UPDATE user_ai_usage
       SET generations_count = GREATEST(generations_count - 1, 0), updated_at = NOW()
       WHERE user_id = $1 AND usage_date = $2`,
      [userId, usageDate]
    );
  } catch (err) {
    console.warn('Failed to release AI quota slot:', err.message);
  }
}

// ================= AI Clinical Tutor (Auth + VIP Protected + @google/genai / Admin Manual API) =================
app.post('/api/ai/tutor', aiLimiter, requireAuth, async (req, res) => {
  let quotaReserved = false;
  let quotaDate = null;
  try {
    const { questionId, lessonId } = req.body;
    const prompt = String(req.body.prompt || '').trim();
    if (prompt.length < 2 || prompt.length > 1000) {
      return res.status(400).json({ error: 'سوال بالینی خود را بین ۲ تا ۱۰۰۰ کاراکتر وارد کنید.' });
    }

    const aiConfig = await loadAiConfig();
    const runtime = getAiRuntimeStatus(aiConfig);
    const isAdmin = req.user.role === 'admin';
    const access = checkAiUserAccess(req.user, runtime, 'استاد هوشمند');
    if (!access.allowed) {
      return res.status(access.status).json({ error: access.error, vipRequired: access.vipRequired });
    }

    const vip = isUserVip(req.user);
    let question = null;
    let lesson = null;

    if (questionId) {
      const r = await query(`SELECT * FROM questions WHERE id = $1 AND status = 'published'`, [String(questionId)]);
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

    if (!isAdmin) {
      const slot = await reserveAiQuota(req.user.id, runtime.dailyUserQuota);
      if (!slot.reserved) {
        return res.status(429).json({
          error: `سهمیه روزانه شما (${runtime.dailyUserQuota} نوبت استفاده از هوش مصنوعی) به پایان رسیده است. فردا دوباره تلاش کنید.`
        });
      }
      quotaReserved = true;
      quotaDate = slot.usageDate;
    }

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
    if (quotaReserved) await releaseAiQuota(req.user.id, quotaDate);
    res.status(err.status || 500).json({ error: err.status && err.status < 500 ? err.message : 'خطا در پردازش سوال بالینی.' });
  }
});

// ================= Smart Acronym & Mnemonic Generator (سرواژه‌ساز هوشمند) =================
app.post('/api/mnemonic', mnemonicLimiter, requireAuth, async (req, res) => {
  let quotaReserved = false;
  let quotaDate = null;
  try {
    const items = req.body.items ?? req.body.text ?? '';
    const language = req.body.language === 'en' ? 'en' : 'fa';
    const style = ['hybrid', 'acronym', 'sentence'].includes(req.body.style) ? req.body.style : 'hybrid';
    const tone = String(req.body.tone || 'بالینی و فوریت‌ها').trim().slice(0, 80);
    const customHook = String(req.body.customHook || '').trim().slice(0, 60);
    const attemptIndex = Math.max(1, Math.min(20, parseInt(req.body.attemptIndex, 10) || 1));
    const count = Math.max(1, Math.min(4, parseInt(req.body.count, 10) || 3));
    const generatedHistory = Array.isArray(req.body.generatedHistory)
      ? req.body.generatedHistory.map((x) => String(x || '').trim()).filter(Boolean).slice(-40)
      : [];

    const aiConfig = await loadAiConfig();
    const runtime = getAiRuntimeStatus(aiConfig);
    const isAdmin = req.user.role === 'admin';
    const access = checkAiUserAccess(req.user, runtime, 'سرواژه‌ساز هوشمند');
    if (!access.allowed) {
      return res.status(access.status).json({ error: access.error, vipRequired: access.vipRequired });
    }

    if (!isAdmin) {
      const slot = await reserveAiQuota(req.user.id, runtime.dailyUserQuota);
      if (!slot.reserved) {
        return res.status(429).json({
          error: `سهمیه روزانه شما (${runtime.dailyUserQuota} نوبت استفاده از هوش مصنوعی) به پایان رسیده است. فردا دوباره تلاش کنید.`
        });
      }
      quotaReserved = true;
      quotaDate = slot.usageDate;
    }

    const result = await generateMnemonics({
      config: aiConfig,
      items,
      language,
      style,
      tone,
      customHook,
      attemptIndex,
      generatedHistory,
      count
    });

    res.json({
      suggestions: result.suggestions,
      attemptIndex: result.attemptIndex,
      strategy: result.strategy,
      source: result.engineInfo?.mode === 'manual' ? 'manual-api' : 'gemini',
      model: result.engineInfo?.model || 'gemini'
    });
  } catch (err) {
    if (quotaReserved) await releaseAiQuota(req.user.id, quotaDate);
    res.status(err.status || 500).json({
      error: err.status && err.status < 500 ? err.message : 'خطا در تولید سرواژه هوشمند. لطفاً دوباره تلاش کنید.'
    });
  }
});

app.post('/api/mnemonic/parse-speech', mnemonicLimiter, requireAuth, async (req, res) => {
  let quotaReserved = false;
  let quotaDate = null;
  try {
    const transcript = String(req.body.transcript || '').trim();
    const language = req.body.language === 'en' ? 'en' : 'fa';
    if (transcript.length < 3 || transcript.length > 3000) {
      return res.status(400).json({ error: 'متن صوتی باید بین ۳ تا ۳۰۰۰ کاراکتر باشد.' });
    }

    const aiConfig = await loadAiConfig();
    const runtime = getAiRuntimeStatus(aiConfig);
    const isAdmin = req.user.role === 'admin';
    const access = checkAiUserAccess(req.user, runtime, 'مرتب‌سازی هوشمند گفتار');
    if (!access.allowed) {
      return res.status(access.status).json({ error: access.error, vipRequired: access.vipRequired });
    }

    if (!isAdmin) {
      const slot = await reserveAiQuota(req.user.id, runtime.dailyUserQuota);
      if (!slot.reserved) {
        return res.status(429).json({
          error: `سهمیه روزانه شما (${runtime.dailyUserQuota} نوبت استفاده از هوش مصنوعی) به پایان رسیده است. فردا دوباره تلاش کنید.`
        });
      }
      quotaReserved = true;
      quotaDate = slot.usageDate;
    }

    const result = await parseSpeechTranscriptToSteps({
      config: aiConfig,
      transcript,
      language
    });

    res.json({
      steps: result.steps,
      numberedText: result.numberedText,
      detectedTopic: result.detectedTopic,
      source: result.engineInfo?.mode === 'manual' ? 'manual-api' : 'gemini'
    });
  } catch (err) {
    if (quotaReserved) await releaseAiQuota(req.user.id, quotaDate);
    res.status(err.status || 500).json({
      error: err.status && err.status < 500 ? err.message : 'خطا در مرتب‌سازی هوشمند گفتار.'
    });
  }
});

app.post('/api/mnemonic/transcribe-audio', audioLimiter, requireAuth, async (req, res) => {
  let quotaReserved = false;
  let quotaDate = null;
  try {
    const audioBase64 = String(req.body.audioBase64 || '').trim();
    const mimeType = String(req.body.mimeType || 'audio/webm').trim();
    const language = req.body.language === 'en' ? 'en' : 'fa';

    if (!audioBase64) {
      return res.status(400).json({ error: 'داده صوتی ارسال نشده است.' });
    }

    const aiConfig = await loadAiConfig();
    const runtime = getAiRuntimeStatus(aiConfig);
    const isAdmin = req.user.role === 'admin';
    const access = checkAiUserAccess(req.user, runtime, 'تبدیل صدا به متن هوشمند');
    if (!access.allowed) {
      return res.status(access.status).json({ error: access.error, vipRequired: access.vipRequired });
    }

    if (!isAdmin) {
      const slot = await reserveAiQuota(req.user.id, runtime.dailyUserQuota);
      if (!slot.reserved) {
        return res.status(429).json({
          error: `سهمیه روزانه شما (${runtime.dailyUserQuota} نوبت استفاده از هوش مصنوعی) به پایان رسیده است. فردا دوباره تلاش کنید.`
        });
      }
      quotaReserved = true;
      quotaDate = slot.usageDate;
    }

    const result = await transcribeAudioToSteps({
      config: aiConfig,
      audioBase64,
      mimeType,
      language
    });

    res.json({
      transcript: result.transcript,
      steps: result.steps,
      numberedText: result.numberedText,
      detectedTopic: result.detectedTopic,
      source: 'gemini-audio'
    });
  } catch (err) {
    if (quotaReserved) await releaseAiQuota(req.user.id, quotaDate);
    res.status(err.status || 500).json({
      error: err.status && err.status < 500 ? err.message : 'خطا در تبدیل صدا به متن مراحل.'
    });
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
  let quotaReserved = false;
  let quotaDate = null;
  try {
    const aiConfig = await loadAiConfig();
    const runtime = getAiRuntimeStatus(aiConfig);
    const isAdmin = req.user.role === 'admin';
    const vip = isUserVip(req.user);

    const access = checkAiUserAccess(req.user, runtime, 'موتور سوال‌سازی هوشمند');
    if (!access.allowed) {
      return res.status(access.status).json({ error: access.error, vipRequired: access.vipRequired });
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

    if (!isAdmin) {
      const slot = await reserveAiQuota(req.user.id, runtime.dailyUserQuota);
      if (!slot.reserved) {
        return res.status(429).json({
          error: `سهمیه روزانه شما (${runtime.dailyUserQuota} نوبت تولید سوال) به پایان رسیده است. فردا دوباره تلاش کنید.`
        });
      }
      quotaReserved = true;
      quotaDate = slot.usageDate;
    }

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
    if (quotaReserved) await releaseAiQuota(req.user.id, quotaDate);
    res.status(err.status || 500).json({ error: err.status && err.status < 500 ? err.message : 'خطا در تولید سوالات هوشمند.' });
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
    let failedCount = 0;

    await withTransaction(async (client) => {
      for (let i = 0; i < analysis.validQuestions.length; i++) {
        const q = analysis.validQuestions[i].question;
        const stemHash = computeStemHash(q.subjectId, q.stem);
        const newId = 'q-ai-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
        const tax = resolveRecordTaxonomy(q);
        const sp = `sp_ai_save_${i}`;
        await client.query(`SAVEPOINT ${sp}`);
        try {
          const ins = await client.query(
            `INSERT INTO questions
              (id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, stem_hash, options, correct_index, explanation, trap_note, image_url, status, concept_ids, mapping_confidence, review_status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,'published',$16::jsonb,$17,$18)
             ON CONFLICT (stem_hash) DO NOTHING
             RETURNING id`,
            [
              newId, q.subjectId, q.subtopic, q.year, q.difficulty, Boolean(q.isVip), Boolean(q.cycle54Tag),
              q.reference, q.stem, stemHash, JSON.stringify(q.options), q.correctIndex,
              q.explanation, q.trapNote, sanitizeImageUrl(q.imageUrl),
              JSON.stringify(tax.concept_ids), tax.mapping_confidence, tax.review_status
            ]
          );
          await client.query(`RELEASE SAVEPOINT ${sp}`);
          if (ins.rows.length > 0) savedIds.push(ins.rows[0].id);
          else skippedDuplicates++;
        } catch (rowErr) {
          await client.query(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {});
          await client.query(`RELEASE SAVEPOINT ${sp}`).catch(() => {});
          failedCount++;
          console.error('AI save-generated row error:', rowErr.code || rowErr.message);
        }
      }

      if (lessonId && savedIds.length > 0) {
        const lRes = await client.query('SELECT linked_question_ids FROM lessons WHERE id = $1 FOR UPDATE', [lessonId]);
        if (lRes.rows.length > 0) {
          const existing = Array.isArray(lRes.rows[0].linked_question_ids) ? lRes.rows[0].linked_question_ids : [];
          const merged = Array.from(new Set([...existing, ...savedIds])).slice(0, 40);
          await client.query('UPDATE lessons SET linked_question_ids = $1::jsonb, updated_at = NOW() WHERE id = $2', [JSON.stringify(merged), lessonId]);
        }
      }

      if (savedIds.length > 0) {
        await client.query(
          `INSERT INTO app_meta (key, value) VALUES ('questions_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
        );
      }
    });

    if (savedIds.length > 0) invalidateCatalogCaches();

    res.status(201).json({
      savedCount: savedIds.length,
      skippedDuplicates,
      failedCount,
      savedIds,
      message: savedIds.length > 0
        ? `${savedIds.length} سوال هوشمند با موفقیت به بانک سوالات اضافه و به درسنامه متصل شد.`
        : (failedCount > 0
            ? `خطا در ذخیره ${failedCount} سوال در پایگاه داده.`
            : 'تمام سوالات انتخاب‌شده قبلاً در بانک سوالات ثبت شده بودند.')
    });
  } catch (err) {
    console.error('AI save-generated error:', err.message);
    res.status(500).json({ error: 'خطا در ذخیره سوالات هوشمند در بانک تست.' });
  }
});

// ================= AI Clinical Study Capsule Generator (Cycle 54 — 1406) =================
app.post('/api/ai/generate-capsule', aiLimiter, requireAuth, async (req, res) => {
  let quotaReserved = false;
  let quotaDate = null;
  try {
    const aiConfig = await loadAiConfig();
    const runtime = getAiRuntimeStatus(aiConfig);
    const isAdmin = req.user.role === 'admin';

    const access = checkAiUserAccess(req.user, runtime, 'تولید هوشمند کپسول درسی');
    if (!access.allowed) {
      return res.status(access.status).json({ error: access.error, vipRequired: access.vipRequired });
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

    if (!isAdmin) {
      const slot = await reserveAiQuota(req.user.id, runtime.dailyUserQuota);
      if (!slot.reserved) {
        return res.status(429).json({
          error: `سهمیه روزانه شما (${runtime.dailyUserQuota} نوبت تولید هوشمند) به پایان رسیده است. فردا دوباره تلاش کنید.`
        });
      }
      quotaReserved = true;
      quotaDate = slot.usageDate;
    }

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
    if (quotaReserved) await releaseAiQuota(req.user.id, quotaDate);
    res.status(err.status || 500).json({ error: err.status && err.status < 500 ? err.message : 'خطا در تولید کپسول درسی بالینی.' });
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
    const capsuleTax = resolveRecordTaxonomy({
      subjectId: capsule.subjectId,
      subtopic: capsule.microTopic,
      title: capsule.title,
      summary: capsule.summary,
      reference: capsule.reference,
      conceptIds: Array.isArray(payload.concept_ids || payload.conceptIds)
        ? (payload.concept_ids || payload.conceptIds)
        : (CONCEPT_ID_REGEX.test(String(capsule.conceptId || '').toUpperCase()) ? [String(capsule.conceptId).toUpperCase()] : undefined)
    });
    const { rows } = await query(`
      INSERT INTO study_capsules (
        id, concept_id, subject_id, micro_topic, title, reference, cycle54_chapter,
        duration_min, summary, initial_test, gold_standard, first_line_therapy,
        contraindications, iran_guideline_notes, key_table, takeaways, clinical_traps,
        linked_question_ids, raw_capsule_json, concept_ids, mapping_confidence, review_status, updated_at
      )
      VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15::jsonb,$16::jsonb,$17::jsonb,$18::jsonb,$19::jsonb,$20::jsonb,$21,$22,NOW()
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
        concept_ids = EXCLUDED.concept_ids,
        mapping_confidence = EXCLUDED.mapping_confidence,
        review_status = EXCLUDED.review_status,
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
      JSON.stringify(rawJson),
      JSON.stringify(capsuleTax.concept_ids),
      capsuleTax.mapping_confidence,
      capsuleTax.review_status
    ]);

    invalidateCatalogCaches();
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
    invalidateCatalogCaches();
    res.json({ message: `کپسول «${r.rows[0].concept_id}» حذف شد.` });
  } catch {
    res.status(500).json({ error: 'خطا در حذف کپسول درسی.' });
  }
});

// ================= Payments (Sandbox + Zibal + Zarinpal + 100% Free Coupon) =================
async function activateUserSubscriptionTx(client, userId, days) {
  const { rows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
  const user = rows[0];
  if (!user) {
    const err = new Error('کاربر یافت نشد.');
    err.status = 404;
    throw err;
  }
  const baseTime = user.vip_until && new Date(user.vip_until).getTime() > Date.now()
    ? new Date(user.vip_until).getTime()
    : Date.now();
  const nextVipUntil = new Date(baseTime + days * 86400000).toISOString();
  const upd = await client.query('UPDATE users SET vip_until = $1 WHERE id = $2 RETURNING *', [nextVipUntil, userId]);
  return upd.rows[0];
}

async function validateCouponForUser(exec, rawCode, userId, { lock = false } = {}) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) return { ok: false, status: 400, error: 'کد تخفیف را وارد کنید.' };
  const lockSql = lock ? ' FOR UPDATE' : '';
  const { rows } = await exec(
    `SELECT code, percent, label, max_uses, used_count, expires_at, per_user_limit
     FROM coupons
     WHERE UPPER(code) = $1 AND active = TRUE${lockSql}`,
    [code]
  );
  const coupon = rows[0];
  if (!coupon) return { ok: false, status: 404, error: 'کد تخفیف نامعتبر یا منقضی است.' };
  if (coupon.expires_at && new Date(coupon.expires_at).getTime() <= Date.now()) {
    return { ok: false, status: 410, error: 'مهلت استفاده از این کد تخفیف به پایان رسیده است.' };
  }
  if (coupon.max_uses !== null && coupon.max_uses !== undefined && Number(coupon.used_count || 0) >= Number(coupon.max_uses)) {
    return { ok: false, status: 409, error: 'ظرفیت استفاده از این کد تخفیف تکمیل شده است.' };
  }
  if (userId && coupon.per_user_limit !== null && coupon.per_user_limit !== undefined) {
    const usedByUser = await exec(
      `SELECT COUNT(*)::int AS cnt
       FROM payments
       WHERE user_id = $1
         AND UPPER(coupon_code) = UPPER($2)
         AND (status = 'paid' OR (status = 'pending' AND created_at > NOW() - INTERVAL '15 minutes'))`,
      [userId, coupon.code]
    );
    if ((usedByUser.rows[0]?.cnt || 0) >= Number(coupon.per_user_limit)) {
      return { ok: false, status: 409, error: 'شما از این کد تخفیف به حداکثر دفعات مجاز استفاده کرده‌اید.' };
    }
  }
  return { ok: true, coupon };
}

async function consumeCouponOnPaidTx(client, couponCode) {
  if (!couponCode) return;
  const upd = await client.query(
    `UPDATE coupons
     SET used_count = used_count + 1
     WHERE UPPER(code) = UPPER($1)
       AND active = TRUE
       AND (expires_at IS NULL OR expires_at > NOW())
       AND (max_uses IS NULL OR used_count < max_uses)
     RETURNING code`,
    [couponCode]
  );
  if (upd.rows.length === 0) {
    // User has already completed payment on gateway; track usage if row still exists and warn
    await client.query(
      `UPDATE coupons SET used_count = used_count + 1 WHERE UPPER(code) = UPPER($1)`,
      [couponCode]
    ).catch(() => {});
    console.warn('Coupon consumed past configured cap after paid gateway callback:', couponCode);
  }
}

app.post('/api/payment/coupon', paymentLimiter, requireAuth, async (req, res) => {
  try {
    const result = await validateCouponForUser(query, req.body.code, req.user.id);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    const { code, percent, label } = result.coupon;
    res.json({ coupon: { code, percent, label } });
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
      const cCheck = await validateCouponForUser(query, couponCode, req.user.id);
      if (!cCheck.ok) {
        return res.status(cCheck.status).json({ error: cCheck.error });
      }
      discountPercent = cCheck.coupon.percent;
      appliedCoupon = cCheck.coupon.code;
    }

    const finalAmountToman = Math.max(0, Math.round((plan.price * (100 - discountPercent)) / 100));
    const orderId = 'RP-' + crypto.randomBytes(16).toString('hex').toUpperCase();

    // حالت تخفیف ۱۰۰٪ (رایگان) — فعال‌سازی آنی با مصرف اتمیک کد تخفیف
    if (finalAmountToman === 0) {
      const refId = 'FREE-' + crypto.randomBytes(8).toString('hex').toUpperCase();
      const updatedUser = await withTransaction(async (client) => {
        if (appliedCoupon) {
          const lockedCheck = await validateCouponForUser(client.query.bind(client), appliedCoupon, req.user.id, { lock: true });
          if (!lockedCheck.ok) {
            const err = new Error(lockedCheck.error);
            err.status = lockedCheck.status;
            throw err;
          }
          const cUpd = await client.query(
            `UPDATE coupons
             SET used_count = used_count + 1
             WHERE UPPER(code) = UPPER($1)
               AND active = TRUE
               AND (expires_at IS NULL OR expires_at > NOW())
               AND (max_uses IS NULL OR used_count < max_uses)
             RETURNING code`,
            [appliedCoupon]
          );
          if (cUpd.rows.length === 0) {
            const err = new Error('ظرفیت استفاده از این کد تخفیف تکمیل شده است.');
            err.status = 409;
            throw err;
          }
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

    const payCfg = getPaymentConfig(process.env);
    if (payCfg.mode === 'disabled') {
      return res.status(503).json({ error: 'درگاه پرداخت آنلاین در محیط عملیاتی پیکربندی نشده است (PAYMENT_MODE).' });
    }
    let baseUrl = null;
    if (payCfg.mode === 'zibal' || payCfg.mode === 'zarinpal') {
      if (payCfg.mode === 'zibal' && !payCfg.zibalMerchant) {
        return res.status(503).json({ error: 'درگاه زیبال پیکربندی نشده است (ZIBAL_MERCHANT).' });
      }
      if (payCfg.mode === 'zarinpal' && !payCfg.zarinpalMerchant) {
        return res.status(503).json({ error: 'درگاه زرین‌پال پیکربندی نشده است (ZARINPAL_MERCHANT).' });
      }
      baseUrl = resolveBaseUrl(process.env);
      if (!baseUrl) {
        return res.status(503).json({ error: 'نشانی بازگشت پرداخت (BASE_URL) به‌درستی پیکربندی نشده است.' });
      }
    }

    await query(`
      INSERT INTO payments (id, user_id, user_name, user_phone, plan_id, plan_title, days, original_price, discount_percent, coupon_code, amount_toman, gateway, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending')
    `, [orderId, req.user.id, req.user.name, req.user.phone, plan.id, plan.title, plan.days, plan.price, discountPercent, appliedCoupon, finalAmountToman, payCfg.mode]);

    // درگاه واقعی زیبال (Zibal)
    if (payCfg.mode === 'zibal') {
      try {
        const zResp = await fetchWithTimeout('https://gateway.zibal.ir/v1/request', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            merchant: payCfg.zibalMerchant,
            amount: finalAmountToman * 10,
            callbackUrl: `${baseUrl}/api/payment/callback/zibal?orderId=${encodeURIComponent(orderId)}`,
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
        console.error('Zibal request rejected:', zData.result, zData.message);
        return res.status(502).json({ error: 'خطا در اتصال به درگاه زیبال.' });
      } catch (e) {
        await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [orderId]).catch(() => {});
        console.error('Zibal request error:', e.message);
        return res.status(502).json({ error: 'عدم دسترسی به سرور زیبال.' });
      }
    }

    // درگاه واقعی زرین‌پال (Zarinpal v4 + پشتیبانی از ZARINPAL_SANDBOX)
    if (payCfg.mode === 'zarinpal') {
      try {
        const zpResp = await fetchWithTimeout(payCfg.zarinpalRequestUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            merchant_id: payCfg.zarinpalMerchant,
            amount: finalAmountToman * 10,
            callback_url: `${baseUrl}/api/payment/callback/zarinpal?orderId=${encodeURIComponent(orderId)}`,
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
            paymentUrl: `${payCfg.zarinpalStartPayBase}/${zpData.data.authority}`
          });
        }
        await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [orderId]).catch(() => {});
        console.error('Zarinpal request rejected:', zpData?.data?.code || zpData?.errors);
        return res.status(502).json({ error: 'خطا در اتصال به درگاه زرین‌پال.' });
      } catch (e) {
        await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [orderId]).catch(() => {});
        console.error('Zarinpal request error:', e.message);
        return res.status(502).json({ error: 'عدم دسترسی به زرین‌پال.' });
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
  const payCfg = getPaymentConfig(process.env);
  if (isProduction || payCfg.mode !== 'sandbox') {
    return res.status(403).json({ error: 'درگاه آزمایشی در محیط عملیاتی غیرفعال است.' });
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

      const refId = 'SBX-' + crypto.randomBytes(6).toString('hex').toUpperCase();
      await client.query(
        `UPDATE payments SET status = 'paid', ref_id = $1, paid_at = NOW() WHERE id = $2`,
        [refId, payment.id]
      );
      await consumeCouponOnPaidTx(client, payment.coupon_code);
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
    res.status(err.status || 500).json({ error: err.status ? err.message : 'خطا در تکمیل پرداخت.' });
  }
});

// Callback زیبال (Fail-closed، قفل تراکنش، چک مبلغ و شناسه سفارش، محافظت در برابر خطای موقت شبکه)
app.get('/api/payment/callback/zibal', paymentLimiter, async (req, res) => {
  const orderId = String(req.query.orderId || '').trim();
  const trackIdStr = String(req.query.trackId || '').trim();
  const successStr = String(req.query.success || '').trim();

  if (!orderId) return res.redirect('/?payment=failed');

  try {
    const pCheck = await query('SELECT * FROM payments WHERE id = $1', [orderId]);
    const payment = pCheck.rows[0];
    if (!payment || payment.gateway !== 'zibal') return res.redirect('/?payment=failed');
    if (payment.status === 'paid') {
      return res.redirect(`/?payment=success&ref=${encodeURIComponent(payment.ref_id || '')}`);
    }
    if (payment.status !== 'pending') return res.redirect('/?payment=failed');

    if (successStr !== '1') {
      await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [payment.id]).catch(() => {});
      return res.redirect('/?payment=failed');
    }

    const numericTrackId = Number(trackIdStr);
    if (!/^\d+$/.test(trackIdStr) || !Number.isSafeInteger(numericTrackId) || numericTrackId <= 0) {
      return res.redirect('/?payment=failed');
    }
    // Fail-closed: track_id MUST exist in DB and strictly match callback param
    if (!payment.track_id || String(payment.track_id) !== trackIdStr) {
      return res.redirect('/?payment=failed');
    }

    const dupTrack = await query(
      `SELECT id FROM payments WHERE track_id = $1 AND status = 'paid' AND id <> $2 LIMIT 1`,
      [trackIdStr, payment.id]
    );
    if (dupTrack.rows.length > 0) {
      return res.redirect('/?payment=failed');
    }

    const payCfg = getPaymentConfig(process.env);
    if (!payCfg.zibalMerchant) return res.redirect('/?payment=failed');

    let vResp;
    let vData;
    try {
      vResp = await fetchWithTimeout('https://gateway.zibal.ir/v1/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ merchant: payCfg.zibalMerchant, trackId: numericTrackId })
      }, 15000);
      if (!vResp.ok) {
        console.error('Zibal verify HTTP error:', vResp.status);
        return res.redirect('/?payment=failed');
      }
      vData = await vResp.json();
    } catch (netErr) {
      // Transient network/timeout error: do NOT permanently mark pending payment as failed
      console.error('Zibal verify transient error:', netErr.message);
      return res.redirect('/?payment=failed');
    }

    const expectedRial = Number(payment.amount_toman) * 10;
    const amountOk = vData?.amount !== undefined && vData?.amount !== null && Number(vData.amount) === expectedRial;
    const orderIdOk = vData?.orderId === undefined || vData?.orderId === null || String(vData.orderId) === String(payment.id);

    if ((vData?.result === 100 || vData?.result === 201) && amountOk && orderIdOk) {
      const refId = String(vData.refNumber || trackIdStr);
      const outcome = await withTransaction(async (client) => {
        const upd = await client.query(
          `UPDATE payments SET status = 'paid', ref_id = $1, paid_at = NOW()
           WHERE id = $2 AND status = 'pending'
           RETURNING user_id, days, coupon_code`,
          [refId, payment.id]
        );
        if (upd.rows.length === 0) {
          const cur = await client.query('SELECT status, ref_id FROM payments WHERE id = $1', [payment.id]);
          if (cur.rows[0]?.status === 'paid') {
            return { ok: true, refId: cur.rows[0].ref_id || refId };
          }
          return { ok: false };
        }
        await consumeCouponOnPaidTx(client, upd.rows[0].coupon_code);
        await activateUserSubscriptionTx(client, upd.rows[0].user_id, upd.rows[0].days);
        return { ok: true, refId };
      });
      if (!outcome.ok) return res.redirect('/?payment=failed');
      return res.redirect(`/?payment=success&ref=${encodeURIComponent(outcome.refId)}`);
    }

    // Explicit gateway decline or amount/orderId mismatch
    await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [payment.id]).catch(() => {});
    return res.redirect('/?payment=failed');
  } catch (e) {
    console.error('Zibal callback error:', e.message);
    return res.redirect('/?payment=failed');
  }
});

// Callback زرین‌پال v4 (Fail-closed، قفل تراکنش، چک authority و محافظت در برابر خطای موقت شبکه)
app.get('/api/payment/callback/zarinpal', paymentLimiter, async (req, res) => {
  const orderId = String(req.query.orderId || '').trim();
  const authority = String(req.query.Authority || '').trim();
  const statusStr = String(req.query.Status || '').trim();

  if (!orderId) return res.redirect('/?payment=failed');

  try {
    const pCheck = await query('SELECT * FROM payments WHERE id = $1', [orderId]);
    const payment = pCheck.rows[0];
    if (!payment || payment.gateway !== 'zarinpal') return res.redirect('/?payment=failed');
    if (payment.status === 'paid') {
      return res.redirect(`/?payment=success&ref=${encodeURIComponent(payment.ref_id || '')}`);
    }
    if (payment.status !== 'pending') return res.redirect('/?payment=failed');

    if (statusStr !== 'OK' || !authority) {
      await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [payment.id]).catch(() => {});
      return res.redirect('/?payment=failed');
    }

    // Fail-closed: authority MUST exist in DB and strictly match callback param
    if (!payment.authority || String(payment.authority) !== authority) {
      return res.redirect('/?payment=failed');
    }

    const dupAuth = await query(
      `SELECT id FROM payments WHERE authority = $1 AND status = 'paid' AND id <> $2 LIMIT 1`,
      [authority, payment.id]
    );
    if (dupAuth.rows.length > 0) {
      return res.redirect('/?payment=failed');
    }

    const payCfg = getPaymentConfig(process.env);
    if (!payCfg.zarinpalMerchant) return res.redirect('/?payment=failed');

    let vResp;
    let vData;
    try {
      vResp = await fetchWithTimeout(payCfg.zarinpalVerifyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          merchant_id: payCfg.zarinpalMerchant,
          amount: Number(payment.amount_toman) * 10,
          authority
        })
      }, 15000);
      if (!vResp.ok) {
        console.error('Zarinpal verify HTTP error:', vResp.status);
        return res.redirect('/?payment=failed');
      }
      vData = await vResp.json();
    } catch (netErr) {
      // Transient network/timeout error: do NOT permanently mark pending payment as failed
      console.error('Zarinpal verify transient error:', netErr.message);
      return res.redirect('/?payment=failed');
    }

    const code = vData?.data?.code;
    if (code === 100 || code === 101) {
      const refId = String(vData.data.ref_id || authority);
      const outcome = await withTransaction(async (client) => {
        const upd = await client.query(
          `UPDATE payments SET status = 'paid', ref_id = $1, paid_at = NOW()
           WHERE id = $2 AND status = 'pending'
           RETURNING user_id, days, coupon_code`,
          [refId, payment.id]
        );
        if (upd.rows.length === 0) {
          const cur = await client.query('SELECT status, ref_id FROM payments WHERE id = $1', [payment.id]);
          if (cur.rows[0]?.status === 'paid') {
            return { ok: true, refId: cur.rows[0].ref_id || refId };
          }
          return { ok: false };
        }
        await consumeCouponOnPaidTx(client, upd.rows[0].coupon_code);
        await activateUserSubscriptionTx(client, upd.rows[0].user_id, upd.rows[0].days);
        return { ok: true, refId };
      });
      if (!outcome.ok) return res.redirect('/?payment=failed');
      return res.redirect(`/?payment=success&ref=${encodeURIComponent(outcome.refId)}`);
    }

    // Explicit gateway decline
    await query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [payment.id]).catch(() => {});
    return res.redirect('/?payment=failed');
  } catch (e) {
    console.error('Zarinpal callback error:', e.message);
    return res.redirect('/?payment=failed');
  }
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
      query(`
        SELECT
          COUNT(*)::int AS total_questions,
          COUNT(*) FILTER (WHERE review_status = 'verified')::int AS verified_questions,
          COUNT(*) FILTER (WHERE review_status = 'pending_review')::int AS pending_review_questions,
          COUNT(*) FILTER (WHERE review_status = 'unmapped')::int AS unmapped_questions
        FROM questions
      `),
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
    const masterCode = getAdminMasterCode();

    res.json({
      stats: {
        totalUsers: uStats.rows[0]?.total_users || 0,
        activeVips: uStats.rows[0]?.active_vips || 0,
        adminsCount: uStats.rows[0]?.admins_count || 0,
        totalQuestions: qStats.rows[0]?.total_questions || 0,
        verifiedQuestions: qStats.rows[0]?.verified_questions || 0,
        pendingReviewQuestions: qStats.rows[0]?.pending_review_questions || 0,
        unmappedQuestions: qStats.rows[0]?.unmapped_questions || 0,
        totalLessons: lStats.rows[0]?.total_lessons || 0,
        totalRevenue: Number(pStats.rows[0]?.total_revenue || 0),
        paidCount: pStats.rows[0]?.paid_count || 0
      },
      meta: metaRes.rows[0]?.value || {},
      aiConfig: getAiRuntimeStatus(aiConfig),
      allowedAutoModels: ALLOWED_AUTO_MODELS,
      adminCodes: codesRes.rows.map(c => {
        const isMaster = Boolean(masterCode && safeSecretEqual(c.code, masterCode));
        return {
          code: isMaster ? '***' : c.code,
          label: c.label,
          maxUses: c.max_uses,
          usedCount: c.used_count,
          active: c.active,
          isMaster
        };
      }),
      coupons: couponsRes.rows.map(c => ({
        code: c.code,
        percent: c.percent,
        label: c.label,
        active: c.active,
        maxUses: c.max_uses,
        usedCount: c.used_count,
        expiresAt: c.expires_at,
        perUserLimit: c.per_user_limit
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
    const search = String(req.query.search || '').trim().slice(0, 120);
    const vipFilter = req.query.vip;

    const conds = ['1=1'];
    const params = [];
    let idx = 1;

    if (subjectId) { conds.push(`subject_id = $${idx++}`); params.push(subjectId); }
    if (vipFilter === 'true') { conds.push(`is_vip = TRUE`); }
    else if (vipFilter === 'false') { conds.push(`is_vip = FALSE`); }
    if (search) {
      const escapedSearch = escapeLike(search, 120);
      conds.push(`(stem ILIKE $${idx} ESCAPE '\\' OR subtopic ILIKE $${idx} ESCAPE '\\' OR reference ILIKE $${idx} ESCAPE '\\' OR id ILIKE $${idx} ESCAPE '\\')`);
      params.push(`%${escapedSearch}%`);
      idx++;
    }

    const whereSql = conds.join(' AND ');
    const countRes = await query(`SELECT COUNT(*)::int AS total FROM questions WHERE ${whereSql}`, params);
    const total = countRes.rows[0]?.total || 0;

    const rowsRes = await query(`
      SELECT id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, image_url, status, concept_ids, mapping_confidence, review_status, created_at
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
        status: q.status,
        conceptIds: Array.isArray(q.concept_ids) ? q.concept_ids : [],
        mappingConfidence: Number(q.mapping_confidence || 0),
        reviewStatus: q.review_status || 'unmapped'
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
        status: q.status,
        conceptIds: Array.isArray(q.concept_ids) ? q.concept_ids : [],
        mappingConfidence: Number(q.mapping_confidence || 0),
        reviewStatus: q.review_status || 'unmapped'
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
    const correctIndex = parseStrictChoiceIndex(q.correctIndex);

    if (!subjectId || stem.length < 5 || options.length !== 4 || options.some(o => !o)) {
      return res.status(400).json({ error: 'اطلاعات سوال ناقص است (درس، متن سوال و دقیقاً ۴ گزینه غیرخالی الزامی است).' });
    }
    if (correctIndex === null) {
      return res.status(400).json({ error: 'شماره گزینه صحیح باید بین ۰ تا ۳ باشد.' });
    }

    const stemHash = computeStemHash(subjectId, stem);
    const id = 'q-' + crypto.randomBytes(5).toString('hex');
    const difficulty = ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium';
    const tax = resolveRecordTaxonomy({
      subjectId,
      subtopic: String(q.subtopic || 'عمومی').trim(),
      stem,
      options,
      explanation: String(q.explanation || '').trim(),
      reference: String(q.reference || '').trim(),
      conceptIds: q.conceptIds ?? q.concept_ids,
      mappingConfidence: q.mappingConfidence ?? q.mapping_confidence,
      reviewStatus: q.reviewStatus ?? q.review_status
    }, { strictExplicit: q.conceptIds !== undefined || q.concept_ids !== undefined });

    const { rows } = await query(`
      INSERT INTO questions (id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, stem_hash, options, correct_index, explanation, trap_note, image_url, status, concept_ids, mapping_confidence, review_status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,'published',$16::jsonb,$17,$18)
      RETURNING *
    `, [
      id, subjectId, String(q.subtopic || 'عمومی').trim(), String(q.year || 'تالیفی دوره ۵۴').trim(),
      difficulty, Boolean(q.isVip), Boolean(q.cycle54Tag), String(q.reference || 'رفرنس دوره ۵۴').trim(),
      stem, stemHash, JSON.stringify(options), correctIndex,
      String(q.explanation || '').trim(), String(q.trapNote || '').trim(), sanitizeImageUrl(q.imageUrl),
      JSON.stringify(tax.concept_ids), tax.mapping_confidence, tax.review_status
    ]);

    invalidateCatalogCaches();
    const { stem_hash: _omitStemHash, ...safeQuestion } = rows[0];
    res.status(201).json({ question: safeQuestion, message: 'سوال جدید با موفقیت به بانک آزمون اضافه شد.' });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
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
    const correctIndex = q.correctIndex !== undefined ? parseStrictChoiceIndex(q.correctIndex) : Number(old.correct_index);

    if (stem.length < 5) {
      return res.status(400).json({ error: 'متن سوال باید حداقل ۵ کاراکتر باشد.' });
    }
    if (correctIndex === null || !Array.isArray(options) || options.length !== 4 || options.some(o => !o)) {
      return res.status(400).json({ error: 'گزینه‌ها یا شماره پاسخ صحیح نامعتبر است.' });
    }

    const stemHash = computeStemHash(subjectId, stem);
    const difficulty = ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : old.difficulty;

    let tax = {
      concept_ids: Array.isArray(old.concept_ids) ? old.concept_ids : [],
      mapping_confidence: Number(old.mapping_confidence || 0),
      review_status: old.review_status || 'unmapped'
    };
    if (q.conceptIds !== undefined || q.concept_ids !== undefined) {
      tax = resolveRecordTaxonomy({
        subjectId,
        subtopic: String(q.subtopic ?? old.subtopic).trim(),
        stem,
        options,
        explanation: String(q.explanation ?? old.explanation).trim(),
        reference: String(q.reference ?? old.reference).trim(),
        conceptIds: q.conceptIds ?? q.concept_ids,
        mappingConfidence: q.mappingConfidence ?? q.mapping_confidence ?? 1,
        reviewStatus: q.reviewStatus ?? q.review_status
      }, { strictExplicit: true });
    }

    const { rows } = await query(`
      UPDATE questions SET
        subject_id = $1, subtopic = $2, year = $3, difficulty = $4, is_vip = $5,
        cycle54_tag = $6, reference = $7, stem = $8, stem_hash = $9, options = $10::jsonb,
        correct_index = $11, explanation = $12, trap_note = $13, image_url = $14,
        concept_ids = $15::jsonb, mapping_confidence = $16, review_status = $17, updated_at = NOW()
      WHERE id = $18
      RETURNING *
    `, [
      subjectId, String(q.subtopic ?? old.subtopic).trim(), String(q.year ?? old.year).trim(),
      difficulty, typeof q.isVip === 'boolean' ? q.isVip : old.is_vip,
      typeof q.cycle54Tag === 'boolean' ? q.cycle54Tag : old.cycle54_tag,
      String(q.reference ?? old.reference).trim(), stem, stemHash, JSON.stringify(options),
      correctIndex, String(q.explanation ?? old.explanation).trim(),
      String(q.trapNote ?? old.trap_note).trim(),
      q.imageUrl !== undefined ? sanitizeImageUrl(q.imageUrl) : old.image_url,
      JSON.stringify(tax.concept_ids), tax.mapping_confidence, tax.review_status,
      req.params.id
    ]);

    invalidateCatalogCaches();
    const { stem_hash: _omitStemHash, ...safeQuestion } = rows[0];
    res.json({ question: safeQuestion, message: 'سوال با موفقیت ویرایش شد.' });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.code === '23505') return res.status(409).json({ error: 'متن ویرایش‌شده با یک سوال دیگر در همین درس تکراری است.' });
    if (err.code === '23503') return res.status(400).json({ error: 'شناسه درس انتخاب‌شده نامعتبر است.' });
    res.status(500).json({ error: 'خطا در ویرایش سوال.' });
  }
});

app.delete('/api/admin/questions', requireAdmin, adminDestructiveLimiter, async (req, res) => {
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
        }
      }
      await client.query(
        `INSERT INTO app_meta (key, value) VALUES ('questions_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
      );
      return count;
    });

    if (deletedCount > 0) invalidateCatalogCaches();
    auditLog('admin_questions_bulk_deleted', req, {
      scope: isAllSubjects ? 'all' : rawSubject,
      deletedCount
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
      await client.query(
        `INSERT INTO app_meta (key, value) VALUES ('questions_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
      );
      return true;
    });
    if (!deleted) return res.status(404).json({ error: 'سوال یافت نشد.' });
    invalidateCatalogCaches();
    auditLog('admin_question_deleted', req, { questionId: req.params.id });
    res.json({ message: 'سوال با موفقیت حذف شد.' });
  } catch (err) {
    res.status(500).json({ error: 'خطا در حذف سوال.' });
  }
});

// ورود گروهی هوشمند و تکه‌بندی‌شده (تا ۵۰۰ سوال در هر بسته با نرمال‌سازی، حذف تکرار و جداسازی خطای هر ردیف)
app.post('/api/admin/questions/bulk', requireAdmin, adminBatchLimiter, async (req, res) => {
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
    let verifiedCount = 0;
    let pendingReviewCount = 0;
    let unmappedCount = 0;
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
      const prepared = analysis.validQuestions.map((entry) => {
        const q = entry.question;
        const tax = resolveRecordTaxonomy({
          subjectId: q.subjectId,
          subtopic: q.subtopic,
          stem: q.stem,
          options: q.options,
          explanation: q.explanation,
          reference: q.reference,
          conceptIds: q.conceptIds
        });
        return {
          entry,
          q,
          tax,
          id: 'q-' + crypto.randomBytes(6).toString('hex'),
          stemHash: computeStemHash(q.subjectId, q.stem)
        };
      });

      const CHUNK_SIZE = 25;
      await withTransaction(async (client) => {
        for (let start = 0; start < prepared.length; start += CHUNK_SIZE) {
          const chunk = prepared.slice(start, start + CHUNK_SIZE);
          const spChunk = `sp_bulk_chunk_${start}`;
          try {
            await client.query(`SAVEPOINT ${spChunk}`);
            const valuesSql = [];
            const params = [];
            let p = 1;
            for (const item of chunk) {
              valuesSql.push(`($${p},$${p + 1},$${p + 2},$${p + 3},$${p + 4},$${p + 5},$${p + 6},$${p + 7},$${p + 8},$${p + 9},$${p + 10}::jsonb,$${p + 11},$${p + 12},$${p + 13},$${p + 14},'published',$${p + 15}::jsonb,$${p + 16},$${p + 17})`);
              params.push(
                item.id, item.q.subjectId, item.q.subtopic || 'عمومی', item.q.year || 'تالیفی دوره ۵۴',
                item.q.difficulty, Boolean(item.q.isVip), Boolean(item.q.cycle54Tag), item.q.reference || 'رفرنس دوره ۵۴',
                item.q.stem, item.stemHash, JSON.stringify(item.q.options), item.q.correctIndex,
                item.q.explanation || '', item.q.trapNote || '', sanitizeImageUrl(item.q.imageUrl),
                JSON.stringify(item.tax.concept_ids), item.tax.mapping_confidence, item.tax.review_status
              );
              p += 18;
            }
            const ins = await client.query(`
              INSERT INTO questions (id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, stem_hash, options, correct_index, explanation, trap_note, image_url, status, concept_ids, mapping_confidence, review_status)
              VALUES ${valuesSql.join(',')}
              ON CONFLICT (stem_hash) DO NOTHING
              RETURNING id, review_status
            `, params);
            await client.query(`RELEASE SAVEPOINT ${spChunk}`);

            for (const row of ins.rows) {
              added++;
              if (row.review_status === 'verified') verifiedCount++;
              else if (row.review_status === 'pending_review') pendingReviewCount++;
              else unmappedCount++;
            }
            skippedDuplicates += (chunk.length - ins.rows.length);
          } catch {
            // Fall back to row-by-row isolation only for a failing chunk
            await client.query(`ROLLBACK TO SAVEPOINT ${spChunk}`).catch(() => {});
            await client.query(`RELEASE SAVEPOINT ${spChunk}`).catch(() => {});
            for (let j = 0; j < chunk.length; j++) {
              const item = chunk[j];
              const spRow = `sp_bulk_r_${start}_${j}`;
              try {
                await client.query(`SAVEPOINT ${spRow}`);
                const ins = await client.query(`
                  INSERT INTO questions (id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, stem_hash, options, correct_index, explanation, trap_note, image_url, status, concept_ids, mapping_confidence, review_status)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,'published',$16::jsonb,$17,$18)
                  ON CONFLICT (stem_hash) DO NOTHING
                  RETURNING id
                `, [
                  item.id, item.q.subjectId, item.q.subtopic || 'عمومی', item.q.year || 'تالیفی دوره ۵۴',
                  item.q.difficulty, Boolean(item.q.isVip), Boolean(item.q.cycle54Tag), item.q.reference || 'رفرنس دوره ۵۴',
                  item.q.stem, item.stemHash, JSON.stringify(item.q.options), item.q.correctIndex,
                  item.q.explanation || '', item.q.trapNote || '', sanitizeImageUrl(item.q.imageUrl),
                  JSON.stringify(item.tax.concept_ids), item.tax.mapping_confidence, item.tax.review_status
                ]);
                await client.query(`RELEASE SAVEPOINT ${spRow}`);
                if (ins.rows.length > 0) {
                  added++;
                  if (item.tax.review_status === 'verified') verifiedCount++;
                  else if (item.tax.review_status === 'pending_review') pendingReviewCount++;
                  else unmappedCount++;
                } else {
                  skippedDuplicates++;
                }
              } catch (rowErr) {
                await client.query(`ROLLBACK TO SAVEPOINT ${spRow}`).catch(() => {});
                await client.query(`RELEASE SAVEPOINT ${spRow}`).catch(() => {});
                invalidCount++;
                pushRowError(item.entry.rowNumber, `خطای ثبت در دیتابیس (${rowErr.code || 'DB'})`, item.q.stem);
              }
            }
          }
        }

        if (added > 0) {
          await client.query(
            `INSERT INTO app_meta (key, value) VALUES ('questions_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
          );
        }
      });
    }

    if (added > 0) invalidateCatalogCaches();

    res.json({
      added,
      verifiedCount,
      pendingReviewCount,
      unmappedCount,
      skippedDuplicates,
      invalidCount,
      autoFixedCount,
      errors,
      rowErrors,
      message: `${added} سوال اضافه شد (${verifiedCount} تایید خودکار، ${pendingReviewCount + unmappedCount} در صف بازبینی ادمین، ${skippedDuplicates} تکراری).`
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
        pearls: l.pearls || [], trap: l.trap, ddxTable: l.ddx_table,
        linkedQuestionIds: Array.isArray(l.linked_question_ids) ? l.linked_question_ids : [],
        conceptIds: Array.isArray(l.concept_ids) ? l.concept_ids : [],
        mappingConfidence: Number(l.mapping_confidence || 0),
        reviewStatus: l.review_status || 'unmapped'
      }))
    });
  } catch {
    res.status(500).json({ error: 'خطا در دریافت درسنامه‌ها.' });
  }
});

// تولید هوشمند درسنامه بالینی بر اساس موضوع/زیرموضوع و concept_idهای انتخاب‌شده ادمین
app.post('/api/admin/ai/generate-lesson', requireAdmin, aiLimiter, async (req, res) => {
  try {
    const idx = getServerSyllabusIndex();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawIds = Array.isArray(body.conceptIds)
      ? body.conceptIds
      : (Array.isArray(body.concept_ids) ? body.concept_ids : (body.conceptId ? [body.conceptId] : []));
    const { validIds, rejectedIds } = validateConceptIds(rawIds, idx);
    if (validIds.length === 0) {
      return res.status(400).json({
        error: rejectedIds.length
          ? `شناسه(های) نامعتبر خارج از سرفصل قفل‌شده دوره ۵۴: ${rejectedIds.join(', ')}`
          : 'حداقل یک concept_id معتبر از درختواره سرفصل دوره ۵۴ انتخاب کنید.'
      });
    }

    const selectedConcepts = validIds.slice(0, 5).map((id) => idx.conceptMap.get(id)).filter(Boolean);
    const primaryConcept = selectedConcepts[0];
    const dbSubjectId = SUBJECT_CODE_TO_DB_ID[primaryConcept.subject_code] || 'internal';

    // واکشی سوالات واقعی مرتبط با این concept_idها (اولویت اول) + سوالات هم‌درس
    const qRes = await query(`
      SELECT id, subject_id, year, subtopic, stem, explanation, concept_ids
      FROM questions
      WHERE status = 'published'
        AND (
          concept_ids ?| $1::text[]
          OR subject_id = $2
        )
      ORDER BY
        CASE WHEN concept_ids ?| $1::text[] THEN 0 ELSE 1 END,
        created_at DESC
      LIMIT 12
    `, [validIds.slice(0, 5), dbSubjectId]);

    const aiConfig = await loadAiConfig();
    const generated = await generateStructuredLessonForConcept({
      config: aiConfig,
      syllabusIndex: idx,
      conceptIds: validIds.slice(0, 5),
      customNotes: String(body.customNotes || '').trim(),
      iranGuidelineText: String(body.iranGuidelineText || '').trim(),
      includeDdxTable: body.includeDdxTable !== false,
      cycle54Update: Boolean(body.cycle54Update),
      isVip: Boolean(body.isVip),
      candidateQuestions: qRes.rows
    });

    const linkedSet = new Set(generated.lesson.linkedQuestionIds || []);
    const linkedQuestionsPreview = qRes.rows
      .filter((q) => linkedSet.has(q.id))
      .map((q) => ({
        id: q.id,
        year: q.year,
        subtopic: q.subtopic,
        stemPreview: String(q.stem || '').slice(0, 120) + (String(q.stem || '').length > 120 ? '...' : '')
      }));

    res.json({
      lesson: generated.lesson,
      selectedConcepts: generated.selectedConcepts,
      linkedQuestionsPreview,
      engineInfo: generated.engineInfo,
      message: `درسنامه بالینی برای ${generated.selectedConcepts.map((c) => c.concept_id).join('، ')} با موفقیت تولید شد.`
    });
  } catch (err) {
    console.error('Admin AI generate-lesson error:', err);
    res.status(err.status || 500).json({ error: err.status && err.status < 500 ? err.message : 'خطا در تولید هوشمند درسنامه.' });
  }
});

function sanitizePearls(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map(p => String(p || '').trim().slice(0, 500)).filter(Boolean).slice(0, 50);
}

function sanitizeDdxTable(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.headers)) return null;
  const headers = raw.headers.map(h => String(h || '').trim().slice(0, 120)).filter(Boolean).slice(0, 10);
  if (headers.length === 0) return null;
  const rows = Array.isArray(raw.rows)
    ? raw.rows
        .filter(Array.isArray)
        .slice(0, 40)
        .map(r => headers.map((_, idx) => String(r[idx] ?? '').trim().slice(0, 300)))
    : [];
  return { headers, rows };
}

app.post('/api/admin/lessons', requireAdmin, async (req, res) => {
  try {
    const l = req.body;
    const subjectId = String(l.subjectId || '').trim();
    const title = String(l.title || '').trim();
    if (!subjectId || !title) {
      return res.status(400).json({ error: 'انتخاب درس و عنوان درسنامه الزامی است.' });
    }
    const subjCheck = await query('SELECT id FROM subjects WHERE id = $1', [subjectId]);
    if (subjCheck.rows.length === 0) {
      return res.status(400).json({ error: 'شناسه درس انتخاب‌شده نامعتبر است.' });
    }
    const id = 'les-' + crypto.randomBytes(5).toString('hex');
    const pearls = sanitizePearls(l.pearls);
    const ddxTable = sanitizeDdxTable(l.ddxTable);
    let linkedQuestionIds = [];
    const rawLinked = Array.isArray(l.linkedQuestionIds)
      ? l.linkedQuestionIds.map(String).filter(Boolean).slice(0, 20)
      : [];
    if (rawLinked.length > 0) {
      const existingQ = await query('SELECT id FROM questions WHERE id = ANY($1::text[])', [rawLinked]);
      linkedQuestionIds = existingQ.rows.map((r) => r.id);
    }

    const tax = resolveRecordTaxonomy({
      subjectId,
      subtopic: String(l.subtopic || 'مبحث کلیدی').trim(),
      title,
      summary: `${l.summary || ''} ${l.firstStep || ''} ${l.bestTreatment || ''}`,
      reference: String(l.reference || '').trim(),
      conceptIds: l.conceptIds ?? l.concept_ids
    }, { strictExplicit: l.conceptIds !== undefined || l.concept_ids !== undefined });

    const { rows } = await query(`
      INSERT INTO lessons (id, subject_id, subtopic, title, read_minutes, cycle54_update, is_vip, reference, summary, first_step, best_treatment, pearls, trap, ddx_table, linked_question_ids, concept_ids, mapping_confidence, review_status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14::jsonb,$15::jsonb,$16::jsonb,$17,$18)
      RETURNING *
    `, [
      id, subjectId, String(l.subtopic || 'مبحث کلیدی').trim(), title,
      Math.max(1, Math.min(180, Number(l.readMinutes) || 5)), Boolean(l.cycle54Update), Boolean(l.isVip),
      String(l.reference || 'رفرنس دوره ۵۴').trim(), String(l.summary || '').trim(),
      String(l.firstStep || '').trim(), String(l.bestTreatment || '').trim(),
      JSON.stringify(pearls), String(l.trap || '').trim(), ddxTable ? JSON.stringify(ddxTable) : null,
      JSON.stringify(linkedQuestionIds),
      JSON.stringify(tax.concept_ids), tax.mapping_confidence, tax.review_status
    ]);
    invalidateCatalogCaches();
    res.status(201).json({ lesson: rows[0], message: 'درسنامه بالینی با موفقیت منتشر شد.' });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.code === '23503') return res.status(400).json({ error: 'شناسه درس انتخاب‌شده نامعتبر است.' });
    res.status(500).json({ error: 'خطا در ثبت درسنامه.' });
  }
});

app.put('/api/admin/lessons/:id', requireAdmin, async (req, res) => {
  try {
    const cur = await query('SELECT * FROM lessons WHERE id = $1', [req.params.id]);
    const old = cur.rows[0];
    if (!old) return res.status(404).json({ error: 'درسنامه یافت نشد.' });
    const l = req.body;
    const nextSubjectId = String(l.subjectId || old.subject_id).trim();
    const nextTitle = String(l.title ?? old.title).trim();
    if (!nextTitle) {
      return res.status(400).json({ error: 'عنوان درسنامه نمی‌تواند خالی باشد.' });
    }
    if (l.subjectId && nextSubjectId !== old.subject_id) {
      const subjCheck = await query('SELECT id FROM subjects WHERE id = $1', [nextSubjectId]);
      if (subjCheck.rows.length === 0) {
        return res.status(400).json({ error: 'شناسه درس انتخاب‌شده نامعتبر است.' });
      }
    }
    const pearls = l.pearls !== undefined ? sanitizePearls(l.pearls) : old.pearls;
    const ddxTable = l.ddxTable !== undefined ? sanitizeDdxTable(l.ddxTable) : old.ddx_table;

    let linkedQuestionIds = Array.isArray(old.linked_question_ids) ? old.linked_question_ids : [];
    if (Array.isArray(l.linkedQuestionIds)) {
      const rawLinked = l.linkedQuestionIds.map(String).filter(Boolean).slice(0, 20);
      if (rawLinked.length > 0) {
        const existingQ = await query('SELECT id FROM questions WHERE id = ANY($1::text[])', [rawLinked]);
        linkedQuestionIds = existingQ.rows.map((r) => r.id);
      } else {
        linkedQuestionIds = [];
      }
    }

    let tax = {
      concept_ids: Array.isArray(old.concept_ids) ? old.concept_ids : [],
      mapping_confidence: Number(old.mapping_confidence || 0),
      review_status: old.review_status || 'unmapped'
    };
    if (l.conceptIds !== undefined || l.concept_ids !== undefined) {
      tax = resolveRecordTaxonomy({
        subjectId: nextSubjectId,
        subtopic: String(l.subtopic ?? old.subtopic).trim(),
        title: nextTitle,
        summary: String(l.summary ?? old.summary).trim(),
        conceptIds: l.conceptIds ?? l.concept_ids
      }, { strictExplicit: true });
    }

    const { rows } = await query(`
      UPDATE lessons SET
        subject_id=$1, subtopic=$2, title=$3, read_minutes=$4, cycle54_update=$5, is_vip=$6,
        reference=$7, summary=$8, first_step=$9, best_treatment=$10, pearls=$11::jsonb, trap=$12,
        ddx_table=$13::jsonb, linked_question_ids=$14::jsonb,
        concept_ids=$15::jsonb, mapping_confidence=$16, review_status=$17, updated_at=NOW()
      WHERE id=$18 RETURNING *
    `, [
      nextSubjectId, String(l.subtopic ?? old.subtopic).trim(),
      nextTitle, Math.max(1, Math.min(180, Number(l.readMinutes) || old.read_minutes)),
      typeof l.cycle54Update === 'boolean' ? l.cycle54Update : old.cycle54_update,
      typeof l.isVip === 'boolean' ? l.isVip : old.is_vip,
      String(l.reference ?? old.reference).trim(), String(l.summary ?? old.summary).trim(),
      String(l.firstStep ?? old.first_step).trim(), String(l.bestTreatment ?? old.best_treatment).trim(),
      JSON.stringify(pearls), String(l.trap ?? old.trap).trim(),
      ddxTable ? JSON.stringify(ddxTable) : null, JSON.stringify(linkedQuestionIds),
      JSON.stringify(tax.concept_ids), tax.mapping_confidence, tax.review_status, req.params.id
    ]);
    invalidateCatalogCaches();
    res.json({ lesson: rows[0], message: 'درسنامه ویرایش شد.' });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.code === '23503') return res.status(400).json({ error: 'شناسه درس انتخاب‌شده نامعتبر است.' });
    res.status(500).json({ error: 'خطا در ویرایش درسنامه.' });
  }
});

app.delete('/api/admin/lessons/:id', requireAdmin, async (req, res) => {
  try {
    const r = await query('DELETE FROM lessons WHERE id = $1 RETURNING id', [req.params.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'درسنامه یافت نشد.' });
    invalidateCatalogCaches();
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
    const search = String(req.query.search || '').trim().slice(0, 120);

    const where = search ? `WHERE name ILIKE $1 ESCAPE '\\' OR phone ILIKE $1 ESCAPE '\\'` : '';
    const params = search ? [`%${escapeLike(search, 120)}%`] : [];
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
    let roleChangedTo = null;
    let vipDaysGranted = null;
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
        await client.query('UPDATE users SET role = $1, token_version = token_version + 1 WHERE id = $2', [req.body.role, targetId]);
        roleChangedTo = req.body.role;
      }

      if (typeof req.body.grantVipDays === 'number' && Number.isFinite(req.body.grantVipDays)) {
        const safeDays = Math.min(3650, req.body.grantVipDays);
        if (safeDays <= 0) {
          await client.query('UPDATE users SET vip_until = NULL WHERE id = $1', [targetId]);
          vipDaysGranted = 0;
        } else {
          await activateUserSubscriptionTx(client, targetId, safeDays);
          vipDaysGranted = safeDays;
        }
      }

      const finalRes = await client.query('SELECT * FROM users WHERE id = $1', [targetId]);
      return finalRes.rows[0];
    });
    auditLog('admin_user_updated', req, {
      targetUserId: targetId,
      roleChangedTo,
      vipDaysGranted
    });
    res.json({ user: sanitizeUser(updated), message: 'تغییرات کاربر اعمال شد.' });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : 'خطا در ویرایش کاربر.' });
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
    auditLog('admin_code_created', req, { code, maxUses, label });
    res.status(201).json({ adminCode: rows[0], message: `کد ادمین ${code} ساخته شد.` });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'این کد قبلاً ثبت شده است.' });
    res.status(500).json({ error: 'خطا در ساخت کد ادمین.' });
  }
});

app.delete('/api/admin/codes/:code', requireAdmin, async (req, res) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!code) return res.status(400).json({ error: 'کد ادمین نامعتبر است.' });
    const r = await query('DELETE FROM admin_codes WHERE UPPER(code) = $1 RETURNING code', [code]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'کد ادمین یافت نشد.' });
    auditLog('admin_code_deleted', req, { code: r.rows[0].code });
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
    if (!code) return res.status(400).json({ error: 'کد تخفیف را وارد کنید.' });

    const { rows } = await query(`
      INSERT INTO coupons (code, percent, label, active)
      VALUES ($1,$2,$3,TRUE)
      ON CONFLICT (code) DO UPDATE SET percent = EXCLUDED.percent, label = EXCLUDED.label, active = TRUE
      RETURNING *
    `, [code, percent, label]);
    auditLog('admin_coupon_created', req, { code, percent, label });
    res.status(201).json({ coupon: rows[0], message: `کد تخفیف ${code} (${percent}٪) فعال شد.` });
  } catch {
    res.status(500).json({ error: 'خطا در ثبت کد تخفیف.' });
  }
});

app.delete('/api/admin/coupons/:code', requireAdmin, async (req, res) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!code) return res.status(400).json({ error: 'کد تخفیف نامعتبر است.' });
    const r = await query('DELETE FROM coupons WHERE UPPER(code) = $1 RETURNING code', [code]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'کد تخفیف یافت نشد.' });
    auditLog('admin_coupon_deleted', req, { code: r.rows[0].code });
    res.json({ message: 'کد تخفیف حذف شد.' });
  } catch {
    res.status(500).json({ error: 'خطا در حذف کد تخفیف.' });
  }
});

// تنظیمات تاریخ آزمون و متادیتا از پنل مدیریت
app.patch('/api/admin/meta', requireAdmin, async (req, res) => {
  try {
    const cur = await query(`SELECT value FROM app_meta WHERE key = 'main'`);
    const oldMeta = cur.rows[0]?.value || {};
    let nextExamDate = oldMeta.examDate;
    if (req.body.examDate !== undefined && String(req.body.examDate).trim() !== '') {
      const candidate = String(req.body.examDate).trim();
      const parsedMs = Date.parse(candidate);
      if (!Number.isFinite(parsedMs)) {
        return res.status(400).json({ error: 'فرمت تاریخ آزمون نامعتبر است (مثال معتبر: 2027-05-06T08:00:00+03:30).' });
      }
      nextExamDate = candidate;
    }
    const nextMeta = {
      ...oldMeta,
      version: '2.0.0',
      examCycle: Number(req.body.examCycle) || oldMeta.examCycle || 54,
      examDate: nextExamDate,
      appName: req.body.appName ? String(req.body.appName).trim().slice(0, 100) : (oldMeta.appName || 'رزیدنت‌پرو ۵۴')
    };
    await query(
      `INSERT INTO app_meta (key, value, updated_at) VALUES ('main', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [JSON.stringify(nextMeta)]
    );
    auditLog('admin_meta_updated', req, { examCycle: nextMeta.examCycle, examDate: nextMeta.examDate });
    res.json({ meta: nextMeta, message: 'تنظیمات سیستم ذخیره شد.' });
  } catch {
    res.status(500).json({ error: 'خطا در ذخیره تنظیمات.' });
  }
});

function getSafeUrlOrigin(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return null;
  try {
    return new URL(s).origin;
  } catch {
    return null;
  }
}

// تنظیمات ورود و اتصال API هوش مصنوعی (ویژه ادمین — بدون ذخیره یا نمایش کلید در مرورگر)
app.get('/api/admin/ai-config', requireAdmin, async (req, res) => {
  try {
    const cfg = await loadAiConfig();
    res.json({ aiConfig: getAiRuntimeStatus(cfg), allowedAutoModels: ALLOWED_AUTO_MODELS });
  } catch {
    res.status(500).json({ error: 'خطا در دریافت تنظیمات API هوش مصنوعی.' });
  }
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
    auditLog('admin_ai_config_updated', req, {
      mode: nextCfg.mode,
      autoModel: nextCfg.autoModel,
      customBaseUrl: nextCfg.customBaseUrl,
      customModel: nextCfg.customModel,
      userAccess: nextCfg.userAccess,
      dailyUserQuota: nextCfg.dailyUserQuota
    });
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

    if (candidateCfg.mode === 'manual') {
      const targetUrl = candidateCfg.customBaseUrl || String(process.env.CUSTOM_AI_BASE_URL || '').trim();
      const targetOrigin = getSafeUrlOrigin(targetUrl);
      const allowedOrigins = new Set(
        [
          getSafeUrlOrigin(existing.customBaseUrl),
          getSafeUrlOrigin(process.env.CUSTOM_AI_BASE_URL)
        ].filter(Boolean)
      );
      if (!targetOrigin || !allowedOrigins.has(targetOrigin)) {
        return res.status(400).json({
          ok: false,
          error: 'برای جلوگیری از افشای کلید سرور، تست اتصال دستی فقط برای مبدا (Origin) ذخیره‌شده یا تنظیم‌شده در CUSTOM_AI_BASE_URL مجاز است.'
        });
      }
    }

    const result = await testAiConnection(candidateCfg);
    auditLog('admin_ai_config_tested', req, { mode: result.mode, model: result.model, ok: true });
    res.json({
      ...result,
      message: `اتصال به سرویس هوش مصنوعی (${result.mode === 'manual' ? 'API دستی' : 'API خودکار برنامه'} · ${result.model}) با موفقیت تایید شد (${result.latencyMs}ms).`
    });
  } catch (err) {
    res.status(err.status || 502).json({ ok: false, error: err.status && err.status < 500 ? err.message : 'تست اتصال ناموفق بود.' });
  }
});

// ================= Cycle 54 Taxonomy, High-Yield Engine & Admin Review Queue =================

app.get('/api/syllabus/stats', publicReadLimiter, optionalAuth, async (req, res) => {
  try {
    const idx = getServerSyllabusIndex();
    let baseStats = getCachedValue('syllabus_stats_base');

    const [progRes] = await Promise.all([
      req.user
        ? query(`SELECT concept_id, attempts, correct_count, mastery_pct, last_practiced_at FROM user_concept_progress WHERE user_id = $1`, [req.user.id])
        : Promise.resolve({ rows: [] }),
      baseStats
        ? Promise.resolve()
        : (async () => {
            const [qRes, lRes, cRes] = await Promise.all([
              query(`SELECT id, year, concept_ids, review_status FROM questions WHERE status = 'published'`),
              query(`SELECT id, concept_ids FROM lessons`),
              query(`SELECT id, concept_ids FROM study_capsules`)
            ]);

            const questionsByConcept = {};
            const lessonCounts = {};
            const capsuleCounts = {};
            let verifiedQuestions = 0;
            let pendingReviewQuestions = 0;
            let unmappedQuestions = 0;

            for (const q of qRes.rows) {
              if (q.review_status === 'verified') verifiedQuestions += 1;
              else if (q.review_status === 'pending_review') pendingReviewQuestions += 1;
              else unmappedQuestions += 1;

              const ids = Array.isArray(q.concept_ids) ? q.concept_ids : [];
              for (const cid of ids) {
                if (!idx.conceptMap.has(cid)) continue;
                if (!questionsByConcept[cid]) questionsByConcept[cid] = [];
                questionsByConcept[cid].push({ id: q.id, year: q.year });
              }
            }

            for (const l of lRes.rows) {
              const ids = Array.isArray(l.concept_ids) ? l.concept_ids : [];
              for (const cid of ids) {
                if (!idx.conceptMap.has(cid)) continue;
                lessonCounts[cid] = (lessonCounts[cid] || 0) + 1;
              }
            }

            for (const c of cRes.rows) {
              const ids = Array.isArray(c.concept_ids) ? c.concept_ids : [];
              for (const cid of ids) {
                if (!idx.conceptMap.has(cid)) continue;
                capsuleCounts[cid] = (capsuleCounts[cid] || 0) + 1;
              }
            }

            const conceptBase = {};
            let conceptsWithQuestions = 0;
            for (const concept of idx.concepts) {
              const linked = questionsByConcept[concept.concept_id] || [];
              if (linked.length > 0) conceptsWithQuestions += 1;
              const priority = computeConceptPriority(concept, linked);
              conceptBase[concept.concept_id] = {
                questionCount: linked.length,
                lessonCount: lessonCounts[concept.concept_id] || 0,
                capsuleCount: capsuleCounts[concept.concept_id] || 0,
                priorityScore: priority.score,
                rawFormulaScore: priority.rawFormulaScore,
                usedFallback: priority.usedFallback,
                priorityTier: priority.priorityTier,
                yearCounts: priority.counts
              };
            }

            baseStats = {
              schemaVersion: idx.schema_version,
              examCycle: idx.exam_cycle,
              totals: {
                ...idx.totals,
                conceptsWithQuestions,
                totalPublishedQuestions: qRes.rows.length,
                verifiedQuestions,
                pendingReviewQuestions,
                unmappedQuestions
              },
              conceptBase
            };
            setCachedValue('syllabus_stats_base', baseStats);
          })()
    ]);

    const userProgressMap = new Map();
    for (const p of progRes.rows) {
      userProgressMap.set(p.concept_id, {
        attempts: Number(p.attempts || 0),
        correctCount: Number(p.correct_count || 0),
        masteryPct: Number(p.mastery_pct || 0),
        lastPracticedAt: p.last_practiced_at || null
      });
    }

    const byConcept = {};
    let masteredConcepts = 0;
    for (const concept of idx.concepts) {
      const base = baseStats.conceptBase[concept.concept_id];
      const uProg = userProgressMap.get(concept.concept_id) || { attempts: 0, correctCount: 0, masteryPct: 0, lastPracticedAt: null };
      if (uProg.attempts > 0 && uProg.masteryPct >= 75) masteredConcepts += 1;
      byConcept[concept.concept_id] = {
        ...base,
        masteryPct: uProg.masteryPct,
        attempts: uProg.attempts,
        correctCount: uProg.correctCount
      };
    }

    res.json({
      schemaVersion: baseStats.schemaVersion,
      examCycle: baseStats.examCycle,
      totals: {
        ...baseStats.totals,
        masteredConcepts
      },
      byConcept
    });
  } catch (err) {
    console.error('Syllabus stats error:', err);
    res.status(500).json({ error: 'خطا در محاسبه آمار درختواره سرفصل دوره ۵۴.' });
  }
});

app.get('/api/syllabus/concept/:conceptId', optionalAuth, async (req, res) => {
  try {
    const idx = getServerSyllabusIndex();
    const cid = String(req.params.conceptId || '').trim().toUpperCase();
    if (!CONCEPT_ID_REGEX.test(cid) || !idx.conceptMap.has(cid)) {
      return res.status(404).json({ error: 'شناسه میکرومبحث در سرفصل قفل‌شده دوره ۵۴ یافت نشد.' });
    }
    const concept = idx.conceptMap.get(cid);

    const [qRes, lRes, cRes, pRes] = await Promise.all([
      query(`
        SELECT id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, stem, mapping_confidence, review_status
        FROM questions
        WHERE status = 'published' AND concept_ids ? $1
        ORDER BY created_at DESC
        LIMIT 50
      `, [cid]),
      query(`
        SELECT id, subject_id, subtopic, title, read_minutes, cycle54_update, is_vip, reference
        FROM lessons
        WHERE concept_ids ? $1
        ORDER BY created_at DESC
        LIMIT 20
      `, [cid]),
      query(`
        SELECT id, concept_id, subject_id, micro_topic, title, duration_min, reference
        FROM study_capsules
        WHERE concept_ids ? $1 OR UPPER(concept_id) = $1
        ORDER BY updated_at DESC
        LIMIT 12
      `, [cid]),
      req.user
        ? query(`SELECT attempts, correct_count, mastery_pct, last_practiced_at FROM user_concept_progress WHERE user_id = $1 AND concept_id = $2`, [req.user.id, cid])
        : Promise.resolve({ rows: [] })
    ]);

    const priority = computeConceptPriority(concept, qRes.rows);
    const crossLinks = concept.cross_links
      .map((targetId) => idx.conceptMap.get(targetId))
      .filter(Boolean)
      .map((target) => ({
        concept_id: target.concept_id,
        title_fa: target.title_fa,
        title_en: target.title_en,
        subject_code: target.subject_code,
        subject_fa: target.subject_fa,
        chapter_fa: target.chapter_fa,
        exam_weight_hint: target.exam_weight_hint
      }));

    res.json({
      concept: {
        concept_id: concept.concept_id,
        title_fa: concept.title_fa,
        title_en: concept.title_en,
        aliases: concept.aliases,
        exam_weight_hint: concept.exam_weight_hint,
        subject_code: concept.subject_code,
        subject_fa: concept.subject_fa,
        subject_en: concept.subject_en,
        official_source: concept.official_source,
        dbSubjectId: concept.dbSubjectId,
        chapter_code: concept.chapter_code,
        chapter_fa: concept.chapter_fa,
        chapter_en: concept.chapter_en
      },
      priority,
      crossLinks,
      userProgress: pRes.rows[0] ? {
        attempts: Number(pRes.rows[0].attempts || 0),
        correctCount: Number(pRes.rows[0].correct_count || 0),
        masteryPct: Number(pRes.rows[0].mastery_pct || 0),
        lastPracticedAt: pRes.rows[0].last_practiced_at
      } : { attempts: 0, correctCount: 0, masteryPct: 0, lastPracticedAt: null },
      questions: qRes.rows.map((q) => ({
        id: q.id,
        subjectId: q.subject_id,
        subtopic: q.subtopic,
        year: q.year,
        difficulty: q.difficulty,
        isVip: Boolean(q.is_vip),
        cycle54Tag: Boolean(q.cycle54_tag),
        stemPreview: String(q.stem || '').slice(0, 160) + (String(q.stem || '').length > 160 ? '...' : ''),
        mappingConfidence: Number(q.mapping_confidence || 0),
        reviewStatus: q.review_status
      })),
      lessons: lRes.rows.map((l) => ({
        id: l.id,
        subjectId: l.subject_id,
        subtopic: l.subtopic,
        title: l.title,
        readMinutes: l.read_minutes,
        cycle54Update: Boolean(l.cycle54_update),
        isVip: Boolean(l.is_vip),
        reference: l.reference
      })),
      capsules: cRes.rows.map((c) => ({
        id: c.id,
        conceptId: c.concept_id,
        subjectId: c.subject_id,
        microTopic: c.micro_topic,
        title: c.title,
        durationMin: c.duration_min,
        reference: c.reference
      }))
    });
  } catch (err) {
    console.error('Concept detail error:', err);
    res.status(500).json({ error: 'خطا در دریافت جزئیات میکرومبحث.' });
  }
});

// صف بازبینی ادمین (سوالات با mapping_confidence < 0.85 یا unmapped)
app.get('/api/admin/taxonomy/review-queue', requireAdmin, async (req, res) => {
  try {
    const idx = getServerSyllabusIndex();
    const statusFilter = String(req.query.status || 'needs_review').trim();
    const subjectId = req.query.subjectId && req.query.subjectId !== 'all' ? String(req.query.subjectId).trim() : null;
    const search = String(req.query.search || '').trim().slice(0, 120);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(5, parseInt(req.query.limit, 10) || 20));
    const offset = (page - 1) * limit;

    const conds = ['1=1'];
    const params = [];
    let pIdx = 1;

    if (statusFilter === 'needs_review') {
      conds.push(`(review_status IN ('pending_review', 'unmapped') OR mapping_confidence < $${pIdx++})`);
      params.push(REVIEW_CONFIDENCE_THRESHOLD);
    } else if (VALID_REVIEW_STATUSES.includes(statusFilter)) {
      conds.push(`review_status = $${pIdx++}`);
      params.push(statusFilter);
    }

    if (subjectId) {
      conds.push(`subject_id = $${pIdx++}`);
      params.push(subjectId);
    }

    if (search) {
      const escapedSearch = escapeLike(search, 120);
      conds.push(`(stem ILIKE $${pIdx} ESCAPE '\\' OR subtopic ILIKE $${pIdx} ESCAPE '\\' OR id ILIKE $${pIdx} ESCAPE '\\')`);
      params.push(`%${escapedSearch}%`);
      pIdx++;
    }

    const whereSql = conds.join(' AND ');
    const [summaryRes, countRes, rowsRes] = await Promise.all([
      query(`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE review_status = 'verified')::int AS verified,
          COUNT(*) FILTER (WHERE review_status = 'pending_review')::int AS pending_review,
          COUNT(*) FILTER (WHERE review_status = 'unmapped')::int AS unmapped
        FROM questions
      `),
      query(`SELECT COUNT(*)::int AS cnt FROM questions WHERE ${whereSql}`, params),
      query(`
        SELECT id, subject_id, subtopic, year, stem, options, explanation, reference, concept_ids, mapping_confidence, review_status, created_at
        FROM questions
        WHERE ${whereSql}
        ORDER BY
          CASE review_status WHEN 'unmapped' THEN 0 WHEN 'pending_review' THEN 1 ELSE 2 END ASC,
          mapping_confidence ASC,
          created_at DESC
        LIMIT $${pIdx} OFFSET $${pIdx + 1}
      `, [...params, limit, offset])
    ]);

    const items = rowsRes.rows.map((q) => {
      const currentIds = Array.isArray(q.concept_ids) ? q.concept_ids.filter((id) => idx.conceptMap.has(id)) : [];
      const suggestion = autoTagRecordClosedSet(idx, {
        subjectId: q.subject_id,
        subtopic: q.subtopic,
        stem: q.stem,
        options: Array.isArray(q.options) ? q.options : [],
        explanation: q.explanation,
        reference: q.reference
      });
      return {
        id: q.id,
        subjectId: q.subject_id,
        routedSubjectCodes: getRoutedSubjectCodes(q.subject_id),
        subtopic: q.subtopic,
        year: q.year,
        stem: q.stem,
        conceptIds: currentIds,
        conceptDetails: currentIds.map((id) => ({
          concept_id: id,
          title_fa: idx.conceptMap.get(id)?.title_fa || id,
          subject_code: idx.conceptMap.get(id)?.subject_code || ''
        })),
        mappingConfidence: Number(q.mapping_confidence || 0),
        reviewStatus: q.review_status || 'unmapped',
        suggestedCandidates: suggestion.candidates.slice(0, 4)
      };
    });

    const totalFiltered = countRes.rows[0]?.cnt || 0;
    res.json({
      threshold: REVIEW_CONFIDENCE_THRESHOLD,
      summary: summaryRes.rows[0] || { total: 0, verified: 0, pending_review: 0, unmapped: 0 },
      items,
      pagination: { page, limit, total: totalFiltered, totalPages: Math.max(1, Math.ceil(totalFiltered / limit)) }
    });
  } catch (err) {
    console.error('Admin review queue error:', err);
    res.status(500).json({ error: 'خطا در دریافت صف بازبینی تگ‌های سرفصل.' });
  }
});

// تایید یا اصلاح دستی concept_ids یک سوال توسط ادمین (فقط از مجموعه قفل‌شده)
app.patch('/api/admin/taxonomy/questions/:id', requireAdmin, async (req, res) => {
  try {
    const idx = getServerSyllabusIndex();
    const qId = String(req.params.id || '').trim();
    const cur = await query('SELECT id, concept_ids, mapping_confidence, review_status FROM questions WHERE id = $1', [qId]);
    if (cur.rows.length === 0) {
      return res.status(404).json({ error: 'سوال مورد نظر یافت نشد.' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawIds = body.conceptIds ?? body.concept_ids;
    const { validIds, rejectedIds } = validateConceptIds(rawIds || [], idx);
    if (rejectedIds.length > 0) {
      return res.status(400).json({
        error: `شناسه(های) خارج از سرفصل قفل‌شده دوره ۵۴ مجاز نیستند: ${rejectedIds.join(', ')}`
      });
    }

    const finalIds = validIds.slice(0, 5);
    const requestedStatus = VALID_REVIEW_STATUSES.includes(body.reviewStatus || body.review_status)
      ? (body.reviewStatus || body.review_status)
      : null;

    let reviewStatus;
    let confidence;
    if (finalIds.length === 0) {
      reviewStatus = 'unmapped';
      confidence = 0;
    } else if (requestedStatus === 'verified' || !requestedStatus) {
      reviewStatus = 'verified';
      confidence = 1.0;
    } else {
      confidence = Number.isFinite(Number(body.mappingConfidence))
        ? Math.max(0, Math.min(1, Number(body.mappingConfidence)))
        : Number(cur.rows[0].mapping_confidence || 0.7);
      reviewStatus = requestedStatus;
    }

    const { rows } = await query(`
      UPDATE questions
      SET concept_ids = $1::jsonb, mapping_confidence = $2, review_status = $3, updated_at = NOW()
      WHERE id = $4
      RETURNING id, concept_ids, mapping_confidence, review_status
    `, [JSON.stringify(finalIds), confidence, reviewStatus, qId]);

    invalidateCatalogCaches();
    res.json({
      question: {
        id: rows[0].id,
        conceptIds: rows[0].concept_ids,
        mappingConfidence: Number(rows[0].mapping_confidence || 0),
        reviewStatus: rows[0].review_status
      },
      message: reviewStatus === 'verified'
        ? `تگ‌گذاری سوال تایید نهایی شد (${finalIds.join('، ')}).`
        : 'وضعیت برچسب سوال بروزرسانی شد.'
    });
  } catch (err) {
    console.error('Patch question taxonomy error:', err);
    res.status(500).json({ error: 'خطا در بروزرسانی تگ‌های سوال.' });
  }
});

// فهرست کامل صف هدف برای برچسب‌گذاری کامل کل بانک (مرتب‌شده بر اساس درس جهت حداکثر سرعت و دقت AI)
app.get('/api/admin/taxonomy/auto-tag-queue', requireAdmin, async (req, res) => {
  try {
    const scope = String(req.query.scope || 'needs_review').trim();
    const subjectId = req.query.subjectId && req.query.subjectId !== 'all' ? String(req.query.subjectId).trim() : null;

    const conds = [];
    const params = [];
    let pIdx = 1;

    if (scope === 'unmapped') {
      conds.push(`review_status = 'unmapped'`);
    } else if (scope === 'pending_review') {
      conds.push(`review_status = 'pending_review'`);
    } else if (scope === 'needs_review') {
      conds.push(`(review_status IN ('unmapped', 'pending_review') OR mapping_confidence < $${pIdx++})`);
      params.push(REVIEW_CONFIDENCE_THRESHOLD);
    }
    // scope === 'all' => کل سوالات بانک (حتی برای بازبینی چنددوره‌ای مجدد)

    if (subjectId) {
      conds.push(`subject_id = $${pIdx++}`);
      params.push(subjectId);
    }

    const whereClause = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const r = await query(
      `SELECT id, subject_id, review_status
       FROM questions
       ${whereClause}
       ORDER BY subject_id ASC, CASE review_status WHEN 'unmapped' THEN 0 WHEN 'pending_review' THEN 1 ELSE 2 END, id ASC`,
      params
    );

    const bySubjectMap = new Map();
    const questionIds = [];
    for (const row of r.rows) {
      questionIds.push(row.id);
      bySubjectMap.set(row.subject_id, (bySubjectMap.get(row.subject_id) || 0) + 1);
    }

    res.json({
      scope,
      subjectId: subjectId || 'all',
      total: questionIds.length,
      questionIds,
      bySubject: Array.from(bySubjectMap.entries()).map(([sid, count]) => ({ subjectId: sid, count }))
    });
  } catch (err) {
    console.error('Auto-tag queue error:', err);
    res.status(500).json({ error: 'خطا در دریافت لیست کامل صف برچسب‌گذاری.' });
  }
});

// اجرای موتور برچسب‌گذاری بسته‌مجموعه چنددوره (۲ یا ۳ دور بررسی AI + بازبینی مستقل + داوری نهایی)
app.post('/api/admin/taxonomy/auto-tag', requireAdmin, (req, res, next) => {
  return req.body?.mode === 'ai'
    ? adminAiBatchLimiter(req, res, next)
    : adminBatchLimiter(req, res, next);
}, async (req, res) => {
  try {
    const idx = getServerSyllabusIndex();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const mode = body.mode === 'ai' ? 'ai' : 'deterministic';
    const scope = String(body.scope || 'needs_review').trim();
    const passes = Math.max(2, Math.min(3, parseInt(body.passes, 10) || 2));
    const subjectId = body.subjectId && body.subjectId !== 'all' ? String(body.subjectId).trim() : null;
    const maxBatch = mode === 'ai' ? 10 : 250;
    const questionIds = Array.isArray(body.questionIds)
      ? body.questionIds.map(String).filter(Boolean).slice(0, maxBatch)
      : null;
    const limit = Math.min(maxBatch, Math.max(1, parseInt(body.limit, 10) || (mode === 'ai' ? 6 : 120)));

    let targetRows = [];
    if (questionIds && questionIds.length > 0) {
      const r = await query(
        `SELECT id, subject_id, subtopic, stem, options, explanation, reference
         FROM questions
         WHERE id = ANY($1::text[])
         ORDER BY subject_id ASC, id ASC`,
        [questionIds]
      );
      targetRows = r.rows;
    } else {
      const conds = [];
      const params = [];
      let pIdx = 1;
      if (scope === 'unmapped') {
        conds.push(`review_status = 'unmapped'`);
      } else if (scope === 'pending_review') {
        conds.push(`review_status = 'pending_review'`);
      } else if (scope !== 'all') {
        conds.push(`(review_status IN ('unmapped', 'pending_review') OR mapping_confidence < $${pIdx++})`);
        params.push(REVIEW_CONFIDENCE_THRESHOLD);
      }
      if (subjectId) {
        conds.push(`subject_id = $${pIdx++}`);
        params.push(subjectId);
      }
      params.push(limit);
      const whereClause = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const r = await query(
        `SELECT id, subject_id, subtopic, stem, options, explanation, reference
         FROM questions
         ${whereClause}
         ORDER BY subject_id ASC, CASE review_status WHEN 'unmapped' THEN 0 WHEN 'pending_review' THEN 1 ELSE 2 END, created_at DESC
         LIMIT $${pIdx}`,
        params
      );
      targetRows = r.rows;
    }

    let verifiedCount = 0;
    let pendingCount = 0;
    let unmappedCount = 0;
    let consensusCount = 0;
    let correctedInAuditCount = 0;
    let usedFallbackCount = 0;
    let fallbackError = null;
    let engineInfo = null;
    const processed = [];

    if (mode === 'ai' && targetRows.length > 0) {
      const aiConfig = await loadAiConfig();
      const batchOut = await aiAutoTagBatchMultiPass({
        config: aiConfig,
        syllabusIndex: idx,
        questions: targetRows,
        passes
      });
      engineInfo = batchOut.engineInfo;
      fallbackError = batchOut.lastFallbackError;

      const updates = targetRows.map((q) => {
        const result = batchOut.resultsById.get(q.id) || autoTagRecordClosedSet(idx, {
          subjectId: q.subject_id,
          subtopic: q.subtopic,
          stem: q.stem,
          options: Array.isArray(q.options) ? q.options : [],
          explanation: q.explanation,
          reference: q.reference
        });
        return { q, result };
      });

      await withTransaction(async (client) => {
        for (const { q, result } of updates) {
          await client.query(
            `UPDATE questions
             SET concept_ids = $1::jsonb, mapping_confidence = $2, review_status = $3, updated_at = NOW()
             WHERE id = $4`,
            [JSON.stringify(result.concept_ids), result.mapping_confidence, result.review_status, q.id]
          );
        }
      });

      for (const { q, result } of updates) {
        if (result.review_status === 'verified') verifiedCount += 1;
        else if (result.review_status === 'pending_review') pendingCount += 1;
        else unmappedCount += 1;
        if (result.consensus) consensusCount += 1;
        if (result.changedInAudit) correctedInAuditCount += 1;
        if (result.source === 'deterministic_fallback') usedFallbackCount += 1;

        processed.push({
          id: q.id,
          subjectId: q.subject_id,
          conceptIds: result.concept_ids,
          mappingConfidence: result.mapping_confidence,
          reviewStatus: result.review_status,
          passesRun: result.passesRun || passes,
          consensus: Boolean(result.consensus),
          changedInAudit: Boolean(result.changedInAudit),
          auditNote: result.auditNote || '',
          source: result.source || 'ai_multipass',
          routedSubjectCodes: result.routedSubjectCodes || []
        });
      }
    } else if (targetRows.length > 0) {
      const updates = targetRows.map((q) => ({
        q,
        result: autoTagRecordClosedSet(idx, {
          subjectId: q.subject_id,
          subtopic: q.subtopic,
          stem: q.stem,
          options: Array.isArray(q.options) ? q.options : [],
          explanation: q.explanation,
          reference: q.reference
        })
      }));

      await withTransaction(async (client) => {
        for (const { q, result } of updates) {
          await client.query(
            `UPDATE questions
             SET concept_ids = $1::jsonb, mapping_confidence = $2, review_status = $3, updated_at = NOW()
             WHERE id = $4`,
            [JSON.stringify(result.concept_ids), result.mapping_confidence, result.review_status, q.id]
          );
        }
      });

      for (const { q, result } of updates) {
        if (result.review_status === 'verified') verifiedCount += 1;
        else if (result.review_status === 'pending_review') pendingCount += 1;
        else unmappedCount += 1;

        processed.push({
          id: q.id,
          subjectId: q.subject_id,
          conceptIds: result.concept_ids,
          mappingConfidence: result.mapping_confidence,
          reviewStatus: result.review_status,
          passesRun: 1,
          consensus: false,
          changedInAudit: false,
          source: 'deterministic',
          routedSubjectCodes: result.routedSubjectCodes || []
        });
      }
    }

    if (processed.length > 0) invalidateCatalogCaches();

    res.json({
      mode,
      passes: mode === 'ai' ? passes : 1,
      processedCount: processed.length,
      verifiedCount,
      pendingCount,
      unmappedCount,
      consensusCount,
      correctedInAuditCount,
      usedFallbackCount,
      fallbackError,
      engineInfo,
      items: processed,
      message: `${processed.length} سوال برچسب‌گذاری شد (${verifiedCount} تایید قطعی، ${correctedInAuditCount} اصلاح در دور بازبینی، ${pendingCount} نیازمند بررسی، ${unmappedCount} بدون تطابق).`
    });
  } catch (err) {
    console.error('Auto-tag taxonomy error:', err);
    res.status(err.status || 500).json({ error: err.status && err.status < 500 ? err.message : 'خطا در اجرای موتور برچسب‌گذاری بسته‌مجموعه.' });
  }
});

// ================= Unmatched API 404 Guard (BEFORE Static & SPA Fallback) =================
app.all(['/api', '/api/*'], (req, res) => {
  res.status(404).json({ error: 'مسیر API درخواستی یافت نشد.' });
});

// ================= Static Frontend Serving (AFTER all /api/* routes) =================
app.use(express.static(FRONTEND_PATHS.frontendDir, {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    const normalized = filePath.replace(/\\/g, '/');
    if (normalized.includes('/assets/fonts/')) {
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      return;
    }
    if (normalized.includes('/assets/visuals/')) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return;
    }
    if (
      normalized.endsWith('/sw.js') ||
      normalized.endsWith('.html') ||
      normalized.endsWith('.js') ||
      normalized.endsWith('.mjs') ||
      normalized.endsWith('.css') ||
      normalized.endsWith('/manifest.json')
    ) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
  }
}));

app.use('/vendor/three', express.static(FRONTEND_PATHS.threeVendorDir, {
  maxAge: '7d',
  immutable: true
}));

// ================= SPA Fallback Routing =================
app.get('*', (req, res) => {
  if (req.path === '/api' || req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'مسیر API درخواستی یافت نشد.' });
  }
  res.sendFile(FRONTEND_PATHS.indexHtmlPath, (err) => {
    if (err && !res.headersSent) {
      console.error('Failed to send index.html:', err.message);
      res.status(err.statusCode === 404 ? 404 : 500).json({ error: 'خطا در بارگذاری صفحه اصلی.' });
    }
  });
});

// ================= Global JSON Error Middleware =================
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400 && 'body' in err)) {
    return res.status(400).json({ error: 'ساختار JSON ارسالی نامعتبر است.' });
  }
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    return res.status(413).json({ error: 'حجم داده ارسالی بیش از حد مجاز است.' });
  }
  console.error('Unhandled request error:', err?.stack || err?.message || err);
  return res.status(500).json({ error: 'خطای داخلی سرور رخ داد.' });
});

// ================= Boot Server & Graceful Shutdown (Passenger + Standard Node Compatible) =================
let serverInstance = null;
let startPromise = null;
let shutdownPromise = null;
let lifecycleHandlersRegistered = false;

async function shutdown(signal) {
  if (shutdownPromise) return shutdownPromise;
  console.info(`ℹ️ Received ${signal}; shutting down gracefully...`);
  shutdownPromise = (async () => {
    const forceTimer = setTimeout(() => {
      console.error('⚠️ Graceful shutdown timed out; forcing exit.');
      process.exit(1);
    }, 10000);
    if (typeof forceTimer.unref === 'function') forceTimer.unref();

    try {
      if (serverInstance) {
        await new Promise((resolve) => serverInstance.close(() => resolve()));
        serverInstance = null;
        startPromise = null;
      }
      await pool.end();
    } catch (err) {
      console.error('Error during graceful shutdown:', err.message);
    } finally {
      clearTimeout(forceTimer);
    }
  })();
  return shutdownPromise;
}

function registerLifecycleHandlers() {
  if (lifecycleHandlersRegistered) return;
  lifecycleHandlersRegistered = true;

  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, () => {
      shutdown(sig).finally(() => process.exit(0));
    });
  }

  process.on('unhandledRejection', (reason) => {
    console.error('❌ Unhandled promise rejection:', reason);
  });

  process.on('uncaughtException', (err) => {
    console.error('❌ Uncaught exception:', err);
    shutdown('uncaughtException').finally(() => process.exit(1));
  });
}

async function start() {
  if (serverInstance) return serverInstance;
  if (startPromise) return startPromise;

  registerLifecycleHandlers();

  startPromise = (async () => {
    await initDatabase();
    const listenCfg = resolveListenConfig(process.env);
    const payCfg = getPaymentConfig(process.env);

    return new Promise((resolve, reject) => {
      const onListen = () => {
        const label = listenCfg.isPassenger
          ? `Phusion Passenger (${listenCfg.target})`
          : listenCfg.host
            ? `http://${listenCfg.host}:${listenCfg.target}`
            : String(listenCfg.target);
        console.log(`🚀 ResiPro PWA v2.0 running on ${label} (Payment: ${payCfg.mode})`);
        if (String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production' && payCfg.mode === 'sandbox') {
          console.warn('⚠️ PAYMENT_MODE is unset or "sandbox" in production; switch to PAYMENT_MODE=zibal|zarinpal and configure BASE_URL before accepting live payments.');
        }
        resolve(serverInstance);
      };

      try {
        serverInstance = listenCfg.host
          ? app.listen(listenCfg.target, listenCfg.host, onListen)
          : app.listen(listenCfg.target, onListen);
        serverInstance.once('error', (listenErr) => {
          startPromise = null;
          serverInstance = null;
          reject(listenErr);
        });
      } catch (err) {
        startPromise = null;
        reject(err);
      }
    });
  })();

  try {
    return await startPromise;
  } catch (err) {
    startPromise = null;
    console.error('❌ Failed to start server:', err);
    if (require.main === module) {
      process.exit(1);
    }
    throw err;
  }
}

if (require.main === module && process.env.SKIP_SERVER_AUTOSTART !== '1') {
  start();
}

module.exports = { app, start, shutdown };
