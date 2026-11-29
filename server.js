require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createInitialDb } = require('./data/seed');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'resipro-cycle54-dev-secret-change-in-prod';
const PAYMENT_MODE = (process.env.PAYMENT_MODE || 'sandbox').toLowerCase();
const ADMIN_PHONES = (process.env.ADMIN_PHONES || '09120000000')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

const DB_PATH = path.join(__dirname, 'data', 'db.json');

// ================= Database Layer (Atomic JSON Persistence) =================
function loadDb() {
  try {
    if (!fs.existsSync(DB_PATH)) {
      const initial = createInitialDb();
      fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('DB load error, recreating seed:', err);
    const initial = createInitialDb();
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
}

let db = loadDb();

function saveDb() {
  const tmpPath = DB_PATH + '.tmp';
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

// ================= Helpers =================
function isUserVip(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (!user.vipUntil) return false;
  return new Date(user.vipUntil).getTime() > Date.now();
}

function sanitizeUser(user) {
  if (!user) return null;
  const vip = isUserVip(user);
  const vipDaysLeft = vip && user.vipUntil
    ? Math.max(0, Math.ceil((new Date(user.vipUntil).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
    : 0;
  return {
    id: user.id,
    name: user.name,
    phone: user.phone,
    role: user.role,
    isAdmin: user.role === 'admin',
    isVip: vip,
    vipUntil: user.vipUntil,
    vipDaysLeft,
    streak: user.streak || 1,
    xp: user.xp || 0,
    createdAt: user.createdAt,
    progress: user.progress || { answers: {}, bookmarks: [], doubtful: [], highlights: {}, fsrs: {} }
  };
}

function signToken(user) {
  return jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: '30d' });
}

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

function updateStreak(user) {
  const today = new Date().toISOString().slice(0, 10);
  if (user.lastActiveDate !== today) {
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    user.streak = user.lastActiveDate === yesterday ? (user.streak || 1) + 1 : 1;
    user.lastActiveDate = today;
  }
}

// ================= Middleware =================
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));
app.use(compression());
app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

function optionalAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    req.user = null;
    return next();
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = db.users.find(u => u.id === payload.id) || null;
  } catch {
    req.user = null;
  }
  next();
}

function requireAuth(req, res, next) {
  optionalAuth(req, res, () => {
    if (!req.user) {
      return res.status(401).json({ error: 'لطفاً ابتدا وارد حساب کاربری خود شوید.' });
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

// ================= Auth Routes =================
app.post('/api/auth/register', (req, res) => {
  const name = String(req.body.name || '').trim();
  const phone = normalizePhone(req.body.phone);
  const password = String(req.body.password || '');
  const adminCode = String(req.body.adminCode || '').trim();

  if (!name || name.length < 2) {
    return res.status(400).json({ error: 'نام و نام خانوادگی معتبر وارد کنید.' });
  }
  if (!/^09\d{9}$/.test(phone)) {
    return res.status(400).json({ error: 'شماره موبایل باید ۱۱ رقم و با ۰۹ شروع شود.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'رمز عبور باید حداقل ۶ کاراکتر باشد.' });
  }
  if (db.users.some(u => u.phone === phone)) {
    return res.status(409).json({ error: 'این شماره موبایل قبلاً ثبت شده است. لطفاً وارد شوید.' });
  }

  let role = ADMIN_PHONES.includes(phone) ? 'admin' : 'user';
  let adminGrantedByCode = false;

  if (adminCode) {
    const codeObj = db.adminCodes.find(c => c.code === adminCode && c.active && c.usedCount < c.maxUses);
    if (!codeObj) {
      return res.status(400).json({ error: 'کد فعال‌سازی ادمین نامعتبر یا منقضی شده است.' });
    }
    codeObj.usedCount += 1;
    role = 'admin';
    adminGrantedByCode = true;
  }

  const newUser = {
    id: 'u-' + crypto.randomBytes(5).toString('hex'),
    name,
    phone,
    passwordHash: bcrypt.hashSync(password, 10),
    role,
    vipUntil: role === 'admin' ? new Date(Date.now() + 365 * 86400000).toISOString() : null,
    streak: 1,
    lastActiveDate: new Date().toISOString().slice(0, 10),
    xp: 50,
    createdAt: new Date().toISOString(),
    progress: { answers: {}, bookmarks: [], doubtful: [], highlights: {}, fsrs: {} }
  };

  db.users.push(newUser);
  saveDb();

  const token = signToken(newUser);
  res.status(201).json({
    token,
    user: sanitizeUser(newUser),
    adminGrantedByCode,
    message: role === 'admin' ? 'حساب شما با دسترسی مدیریت (Admin) فعال شد!' : 'ثبت‌نام با موفقیت انجام شد!'
  });
});

app.post('/api/auth/login', (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const password = String(req.body.password || '');

  const user = db.users.find(u => u.phone === phone);
  if (!user || !bcrypt.compareSync(password, user.passwordHash)) {
    return res.status(401).json({ error: 'شماره موبایل یا رمز عبور نادرست است.' });
  }

  updateStreak(user);
  saveDb();

  const token = signToken(user);
  res.json({
    token,
    user: sanitizeUser(user),
    message: user.role === 'admin' ? 'خوش آمدید! قابلیت‌های پنل مدیریت برای شما فعال است.' : 'ورود با موفقیت انجام شد.'
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  updateStreak(req.user);
  saveDb();
  res.json({ user: sanitizeUser(req.user) });
});

// فعال‌سازی پنل مدیریت برای کاربر لاگین‌شده از طریق کد اختصاصی ادمین
app.post('/api/auth/unlock-admin', requireAuth, (req, res) => {
  const code = String(req.body.code || '').trim();
  if (!code) {
    return res.status(400).json({ error: 'لطفاً کد فعال‌سازی مدیریت را وارد کنید.' });
  }

  if (req.user.role === 'admin') {
    return res.json({
      token: signToken(req.user),
      user: sanitizeUser(req.user),
      message: 'حساب شما از قبل دارای دسترسی مدیریت است.'
    });
  }

  const masterCode = process.env.ADMIN_MASTER_CODE || 'RESIPRO-ADMIN-54';
  const codeObj = db.adminCodes.find(c => c.code === code && c.active && c.usedCount < c.maxUses);

  if (!codeObj && code !== masterCode) {
    return res.status(403).json({ error: 'کد وارد شده نامعتبر یا ظرفیت استفاده از آن تکمیل شده است.' });
  }

  if (codeObj) {
    codeObj.usedCount += 1;
  }

  req.user.role = 'admin';
  if (!isUserVip(req.user)) {
    req.user.vipUntil = new Date(Date.now() + 365 * 86400000).toISOString();
  }
  saveDb();

  res.json({
    token: signToken(req.user),
    user: sanitizeUser(req.user),
    message: 'کد تایید شد! پنل فرماندهی و مدیریت سوالات/درسنامه‌ها برای حساب شما باز شد.'
  });
});

// ================= Bootstrap & Public/VIP Content =================
app.get('/api/bootstrap', optionalAuth, (req, res) => {
  const vip = isUserVip(req.user);

  const lessons = db.lessons.map(l => {
    const locked = Boolean(l.isVip && !vip);
    if (!locked) return { ...l, locked: false };
    return {
      id: l.id,
      subjectId: l.subjectId,
      subtopic: l.subtopic,
      title: l.title,
      readMinutes: l.readMinutes,
      cycle54Update: l.cycle54Update,
      isVip: true,
      locked: true,
      reference: l.reference,
      summary: l.summary,
      linkedQuestionIds: l.linkedQuestionIds || []
    };
  });

  const questions = db.questions.map(q => {
    const locked = Boolean(q.isVip && !vip);
    if (!locked) return { ...q, locked: false };
    return {
      id: q.id,
      subjectId: q.subjectId,
      subtopic: q.subtopic,
      year: q.year,
      difficulty: q.difficulty,
      isVip: true,
      locked: true,
      cycle54Tag: q.cycle54Tag,
      reference: q.reference,
      stem: q.stem,
      options: q.options,
      correctIndex: q.correctIndex,
      explanation: 'پاسخ تشریحی رفرنس‌دار، کادر تله طراح و تحلیل استاد هوشمند مخصوص کاربران اشتراک ویژه (VIP) است.',
      trapNote: null
    };
  });

  // شمارش سوالات و درسنامه‌ها به تفکیک درس
  const subjectsWithStats = db.subjects.map(s => ({
    ...s,
    availableQuestions: db.questions.filter(q => q.subjectId === s.id).length,
    availableLessons: db.lessons.filter(l => l.subjectId === s.id).length
  }));

  res.json({
    meta: db.meta,
    paymentMode: PAYMENT_MODE,
    user: sanitizeUser(req.user),
    subjects: subjectsWithStats,
    plans: db.plans,
    lessons,
    questions
  });
});

// ================= Progress, FSRS Spaced Repetition & Exam =================
app.post('/api/progress/answer', requireAuth, (req, res) => {
  const { questionId, selectedIndex, timeSpentSec = 20, rating } = req.body;
  const question = db.questions.find(q => q.id === questionId);
  if (!question) return res.status(404).json({ error: 'سوال یافت نشد.' });

  const isCorrect = Number(selectedIndex) === Number(question.correctIndex);
  const progress = req.user.progress || (req.user.progress = { answers: {}, bookmarks: [], doubtful: [], highlights: {}, fsrs: {} });

  progress.answers[questionId] = {
    selectedIndex: Number(selectedIndex),
    isCorrect,
    timeSpentSec: Number(timeSpentSec),
    answeredAt: new Date().toISOString()
  };

  // الگوریتم مرور هوشمند FSRS / Leitner تطبیقی
  const prevFsrs = progress.fsrs[questionId] || { box: 0, reps: 0, lapses: 0 };
  let nextBox = prevFsrs.box;
  let intervalDays = 1;

  if (!isCorrect || rating === 'again') {
    nextBox = 1;
    intervalDays = 0.5; // ۱۲ ساعت بعد
    prevFsrs.lapses = (prevFsrs.lapses || 0) + 1;
  } else if (rating === 'hard') {
    nextBox = Math.max(1, prevFsrs.box);
    intervalDays = 1;
  } else {
    nextBox = Math.min(6, prevFsrs.box + 1);
    const intervals = [0, 1, 3, 7, 14, 30, 60];
    intervalDays = intervals[nextBox] || 30;
  }

  progress.fsrs[questionId] = {
    box: nextBox,
    reps: (prevFsrs.reps || 0) + 1,
    lapses: prevFsrs.lapses || 0,
    nextReviewAt: new Date(Date.now() + intervalDays * 86400000).toISOString(),
    lastReviewedAt: new Date().toISOString()
  };

  req.user.xp = (req.user.xp || 0) + (isCorrect ? 15 : 5);
  updateStreak(req.user);
  saveDb();

  res.json({
    isCorrect,
    xp: req.user.xp,
    fsrs: progress.fsrs[questionId],
    user: sanitizeUser(req.user)
  });
});

app.post('/api/progress/toggle', requireAuth, (req, res) => {
  const { type, questionId } = req.body; // type: 'bookmarks' | 'doubtful'
  if (!['bookmarks', 'doubtful'].includes(type)) {
    return res.status(400).json({ error: 'نوع عملیات نامعتبر است.' });
  }
  const progress = req.user.progress || (req.user.progress = { answers: {}, bookmarks: [], doubtful: [], highlights: {}, fsrs: {} });
  const arr = progress[type] || [];
  const idx = arr.indexOf(questionId);
  let active = false;
  if (idx >= 0) {
    arr.splice(idx, 1);
    active = false;
  } else {
    arr.push(questionId);
    active = true;
    // اضافه کردن شک‌دار به صف مرور هوشمند فردا
    if (type === 'doubtful') {
      progress.fsrs[questionId] = {
        box: 1,
        reps: (progress.fsrs[questionId]?.reps || 0),
        lapses: (progress.fsrs[questionId]?.lapses || 0),
        nextReviewAt: new Date(Date.now() + 12 * 3600000).toISOString(),
        lastReviewedAt: new Date().toISOString()
      };
    }
  }
  progress[type] = arr;
  saveDb();
  res.json({ active, list: arr });
});

app.post('/api/progress/highlight', requireAuth, (req, res) => {
  const { lessonId, pearlIndex } = req.body;
  const progress = req.user.progress || (req.user.progress = { answers: {}, bookmarks: [], doubtful: [], highlights: {}, fsrs: {} });
  progress.highlights = progress.highlights || {};
  const list = progress.highlights[lessonId] || [];
  const idx = list.indexOf(pearlIndex);
  if (idx >= 0) list.splice(idx, 1);
  else list.push(pearlIndex);
  progress.highlights[lessonId] = list;
  saveDb();
  res.json({ highlights: list });
});

// ================= AI Clinical Tutor =================
app.post('/api/ai/tutor', optionalAuth, async (req, res) => {
  const { questionId, lessonId, prompt } = req.body;
  if (!prompt || String(prompt).trim().length < 2) {
    return res.status(400).json({ error: 'سوال بالینی خود را وارد کنید.' });
  }

  const question = questionId ? db.questions.find(q => q.id === questionId) : null;
  const lesson = lessonId ? db.lessons.find(l => l.id === lessonId) : null;

  const contextText = question
    ? `سوال دستیاری: ${question.stem}\nگزینه‌ها: ${question.options.join(' | ')}\nپاسخ صحیح: ${question.options[question.correctIndex]}\nمنبع: ${question.reference}\nتوضیح: ${question.explanation}`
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
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) {
        return res.json({ reply: text, source: 'gemini' });
      }
    } catch (err) {
      console.error('Gemini API error:', err.message);
    }
  }

  // پاسخ هوشمند آفلاین در صورت نبود کلید Gemini
  let fallback = `تحلیل بالینی بر اساس رفرنس دوره ۵۴:\n`;
  if (question) {
    fallback += `• نکته کلیدی این تست (${question.reference}): ${question.explanation}\n`;
    if (question.trapNote) fallback += `• تله طراح: ${question.trapNote}\n`;
    fallback += `\n💡 برای فعال‌سازی پاسخ‌گویی نامحدود هوش مصنوعی زنده، کلید GEMINI_API_KEY را در تنظیمات Render وارد کنید.`;
  } else if (lesson) {
    fallback += `• اولین اقدام: ${lesson.firstStep}\n• بهترین درمان: ${lesson.bestTreatment}\n• تله آزمون: ${lesson.trap}`;
  } else {
    fallback += `سوال شما دریافت شد. برای پاسخگویی پیشرفته زنده، کلید GEMINI_API_KEY را در محیط سرور تنظیم کنید.`;
  }

  res.json({ reply: fallback, source: 'local-clinical-engine' });
});

// ================= In-App Payment (Sandbox + Zibal + Zarinpal + Bazaar Hook) =================
app.post('/api/payment/coupon', (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase();
  const coupon = db.coupons.find(c => c.code.toUpperCase() === code && c.active);
  if (!coupon) {
    return res.status(404).json({ error: 'کد تخفیف نامعتبر یا منقضی است.' });
  }
  res.json({ coupon });
});

app.post('/api/payment/initiate', requireAuth, async (req, res) => {
  const { planId, couponCode } = req.body;
  const plan = db.plans.find(p => p.id === planId);
  if (!plan) return res.status(404).json({ error: 'پلن اشتراک یافت نشد.' });

  let discountPercent = 0;
  let appliedCoupon = null;
  if (couponCode) {
    const c = db.coupons.find(x => x.code.toUpperCase() === String(couponCode).trim().toUpperCase() && x.active);
    if (c) {
      discountPercent = c.percent;
      appliedCoupon = c.code;
    }
  }

  const finalAmountToman = Math.max(0, Math.round(plan.price * (100 - discountPercent) / 100));
  const orderId = 'ORD-' + Date.now() + '-' + crypto.randomBytes(2).toString('hex').toUpperCase();

  const payment = {
    id: orderId,
    userId: req.user.id,
    userName: req.user.name,
    userPhone: req.user.phone,
    planId: plan.id,
    planTitle: plan.title,
    days: plan.days,
    originalPrice: plan.price,
    discountPercent,
    couponCode: appliedCoupon,
    amountToman: finalAmountToman,
    gateway: PAYMENT_MODE,
    status: 'pending',
    refId: null,
    createdAt: new Date().toISOString()
  };

  db.payments.unshift(payment);
  saveDb();

  const baseUrl = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;

  // حالت واقعی زیبال (Zibal)
  if (PAYMENT_MODE === 'zibal' && process.env.ZIBAL_MERCHANT) {
    try {
      const zResp = await fetch('https://gateway.zibal.ir/v1/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          merchant: process.env.ZIBAL_MERCHANT,
          amount: finalAmountToman * 10, // ریال
          callbackUrl: `${baseUrl}/api/payment/callback/zibal?orderId=${orderId}`,
          orderId,
          description: `خرید ${plan.title} - رزیدنت‌پرو`
        })
      });
      const zData = await zResp.json();
      if (zData.result === 100 && zData.trackId) {
        payment.trackId = zData.trackId;
        saveDb();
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

  // حالت واقعی زرین‌پال (Zarinpal)
  if (PAYMENT_MODE === 'zarinpal' && process.env.ZARINPAL_MERCHANT) {
    try {
      const zpResp = await fetch('https://api.zarinpal.com/pg/v4/payment/request.json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          merchant_id: process.env.ZARINPAL_MERCHANT,
          amount: finalAmountToman * 10,
          callback_url: `${baseUrl}/api/payment/callback/zarinpal?orderId=${orderId}`,
          description: `خرید ${plan.title} - رزیدنت‌پرو`
        })
      });
      const zpData = await zpResp.json();
      if (zpData.data && zpData.data.code === 100) {
        payment.authority = zpData.data.authority;
        saveDb();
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

  // حالت Sandbox تستی (قابل تست فوری بدون نیاز به درگاه بانکی)
  res.json({
    mode: 'sandbox',
    gateway: 'sandbox',
    orderId,
    amountToman: finalAmountToman,
    planTitle: plan.title,
    days: plan.days
  });
});

function activateUserSubscription(user, days) {
  const baseTime = user.vipUntil && new Date(user.vipUntil).getTime() > Date.now()
    ? new Date(user.vipUntil).getTime()
    : Date.now();
  user.vipUntil = new Date(baseTime + days * 86400000).toISOString();
}

app.post('/api/payment/sandbox-complete', requireAuth, (req, res) => {
  const { orderId, success = true } = req.body;
  const payment = db.payments.find(p => p.id === orderId && p.userId === req.user.id);
  if (!payment) return res.status(404).json({ error: 'سفارش یافت نشد.' });
  if (payment.status === 'paid') {
    return res.json({ success: true, user: sanitizeUser(req.user), refId: payment.refId });
  }

  if (!success) {
    payment.status = 'failed';
    saveDb();
    return res.json({ success: false, message: 'تراکنش توسط کاربر لغو شد.' });
  }

  payment.status = 'paid';
  payment.refId = 'SBX-' + Math.floor(10000000 + Math.random() * 90000000);
  payment.paidAt = new Date().toISOString();
  activateUserSubscription(req.user, payment.days);
  saveDb();

  res.json({
    success: true,
    refId: payment.refId,
    user: sanitizeUser(req.user),
    message: `اشتراک ${payment.planTitle} با موفقیت فعال شد!`
  });
});

// Callback زیبال
app.get('/api/payment/callback/zibal', async (req, res) => {
  const { orderId, trackId, success } = req.query;
  const payment = db.payments.find(p => p.id === orderId);
  if (!payment || String(success) !== '1') {
    return res.redirect('/?payment=failed');
  }
  try {
    const vResp = await fetch('https://gateway.zibal.ir/v1/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchant: process.env.ZIBAL_MERCHANT, trackId: Number(trackId) })
    });
    const vData = await vResp.json();
    if (vData.result === 100 || vData.result === 201) {
      payment.status = 'paid';
      payment.refId = String(vData.refNumber || trackId);
      payment.paidAt = new Date().toISOString();
      const user = db.users.find(u => u.id === payment.userId);
      if (user) activateUserSubscription(user, payment.days);
      saveDb();
      return res.redirect(`/?payment=success&ref=${payment.refId}`);
    }
  } catch (e) {
    console.error('Zibal verify error:', e);
  }
  payment.status = 'failed';
  saveDb();
  res.redirect('/?payment=failed');
});

// ================= Admin Panel APIs (Role-Based & Strict) =================
app.get('/api/admin/overview', requireAdmin, (req, res) => {
  const paidPayments = db.payments.filter(p => p.status === 'paid');
  const totalRevenue = paidPayments.reduce((acc, p) => acc + (p.amountToman || 0), 0);
  const activeVips = db.users.filter(u => isUserVip(u) && u.role !== 'admin').length;
  const adminsCount = db.users.filter(u => u.role === 'admin').length;

  res.json({
    stats: {
      totalUsers: db.users.length,
      activeVips,
      adminsCount,
      totalQuestions: db.questions.length,
      totalLessons: db.lessons.length,
      totalRevenue,
      paidCount: paidPayments.length
    },
    users: db.users.map(sanitizeUser),
    adminCodes: db.adminCodes,
    coupons: db.coupons,
    recentPayments: db.payments.slice(0, 20),
    questions: db.questions,
    lessons: db.lessons
  });
});

// افزودن یا ویرایش سوال
app.post('/api/admin/questions', requireAdmin, (req, res) => {
  const q = req.body;
  if (!q.subjectId || !q.stem || !Array.isArray(q.options) || q.options.length !== 4) {
    return res.status(400).json({ error: 'اطلاعات سوال ناقص است (درس، متن سوال و دقیقاً ۴ گزینه الزامی است).' });
  }
  const newQ = {
    id: 'q-' + crypto.randomBytes(4).toString('hex'),
    subjectId: q.subjectId,
    subtopic: String(q.subtopic || 'عمومی').trim(),
    year: String(q.year || 'تالیفی دوره ۵۴').trim(),
    difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium',
    isVip: Boolean(q.isVip),
    cycle54Tag: Boolean(q.cycle54Tag),
    reference: String(q.reference || 'رفرنس دوره ۵۴').trim(),
    stem: String(q.stem).trim(),
    options: q.options.map(o => String(o).trim()),
    correctIndex: Math.min(3, Math.max(0, Number(q.correctIndex) || 0)),
    explanation: String(q.explanation || '').trim(),
    trapNote: String(q.trapNote || '').trim()
  };
  db.questions.unshift(newQ);
  saveDb();
  res.status(201).json({ question: newQ, message: 'سوال جدید با موفقیت به بانک آزمون اضافه شد.' });
});

app.put('/api/admin/questions/:id', requireAdmin, (req, res) => {
  const idx = db.questions.findIndex(q => q.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: 'سوال یافت نشد.' });
  const q = req.body;
  db.questions[idx] = {
    ...db.questions[idx],
    subjectId: q.subjectId || db.questions[idx].subjectId,
    subtopic: q.subtopic ?? db.questions[idx].subtopic,
    year: q.year ?? db.questions[idx].year,
    difficulty: q.difficulty ?? db.questions[idx].difficulty,
    isVip: typeof q.isVip === 'boolean' ? q.isVip : db.questions[idx].isVip,
    cycle54Tag: typeof q.cycle54Tag === 'boolean' ? q.cycle54Tag : db.questions[idx].cycle54Tag,
    reference: q.reference ?? db.questions[idx].reference,
    stem: q.stem ?? db.questions[idx].stem,
    options: Array.isArray(q.options) && q.options.length === 4 ? q.options : db.questions[idx].options,
    correctIndex: q.correctIndex !== undefined ? Number(q.correctIndex) : db.questions[idx].correctIndex,
    explanation: q.explanation ?? db.questions[idx].explanation,
    trapNote: q.trapNote ?? db.questions[idx].trapNote
  };
  saveDb();
  res.json({ question: db.questions[idx], message: 'سوال با موفقیت ویرایش شد.' });
});

app.delete('/api/admin/questions/:id', requireAdmin, (req, res) => {
  const before = db.questions.length;
  db.questions = db.questions.filter(q => q.id !== req.params.id);
  if (db.questions.length === before) return res.status(404).json({ error: 'سوال یافت نشد.' });
  saveDb();
  res.json({ message: 'سوال حذف شد.' });
});

// ورود گروهی سوالات با JSON
app.post('/api/admin/questions/bulk', requireAdmin, (req, res) => {
  const items = req.body.questions;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'آرایه‌ای از سوالات ارسال کنید.' });
  }
  let added = 0;
  for (const q of items) {
    if (q.subjectId && q.stem && Array.isArray(q.options) && q.options.length === 4) {
      db.questions.unshift({
        id: 'q-' + crypto.randomBytes(4).toString('hex'),
        subjectId: q.subjectId,
        subtopic: q.subtopic || 'عمومی',
        year: q.year || 'تالیفی دوره ۵۴',
        difficulty: q.difficulty || 'medium',
        isVip: Boolean(q.isVip),
        cycle54Tag: Boolean(q.cycle54Tag),
        reference: q.reference || 'رفرنس دوره ۵۴',
        stem: String(q.stem).trim(),
        options: q.options.map(x => String(x).trim()),
        correctIndex: Number(q.correctIndex) || 0,
        explanation: String(q.explanation || '').trim(),
        trapNote: String(q.trapNote || '').trim()
      });
      added++;
    }
  }
  saveDb();
  res.json({ added, message: `${added} سوال به صورت یکجا وارد بانک سوالات شد.` });
});

// افزودن و حذف درسنامه
app.post('/api/admin/lessons', requireAdmin, (req, res) => {
  const l = req.body;
  if (!l.subjectId || !l.title) {
    return res.status(400).json({ error: 'انتخاب درس و عنوان درسنامه الزامی است.' });
  }
  const newLesson = {
    id: 'les-' + crypto.randomBytes(4).toString('hex'),
    subjectId: l.subjectId,
    subtopic: String(l.subtopic || 'مبحث کلیدی').trim(),
    title: String(l.title).trim(),
    readMinutes: Number(l.readMinutes) || 5,
    cycle54Update: Boolean(l.cycle54Update),
    isVip: Boolean(l.isVip),
    reference: String(l.reference || 'رفرنس دوره ۵۴').trim(),
    summary: String(l.summary || '').trim(),
    firstStep: String(l.firstStep || '').trim(),
    bestTreatment: String(l.bestTreatment || '').trim(),
    pearls: Array.isArray(l.pearls) ? l.pearls.filter(Boolean) : [],
    trap: String(l.trap || '').trim(),
    ddxTable: l.ddxTable && Array.isArray(l.ddxTable.headers) && l.ddxTable.headers.length > 0 ? l.ddxTable : null,
    linkedQuestionIds: []
  };
  db.lessons.unshift(newLesson);
  saveDb();
  res.status(201).json({ lesson: newLesson, message: 'درسنامه بالینی با موفقیت منتشر شد.' });
});

app.delete('/api/admin/lessons/:id', requireAdmin, (req, res) => {
  const before = db.lessons.length;
  db.lessons = db.lessons.filter(l => l.id !== req.params.id);
  if (db.lessons.length === before) return res.status(404).json({ error: 'درسنامه یافت نشد.' });
  saveDb();
  res.json({ message: 'درسنامه حذف شد.' });
});

// مدیریت کاربران (تغییر نقش ادمین یا شارژ VIP دستی)
app.patch('/api/admin/users/:id', requireAdmin, (req, res) => {
  const target = db.users.find(u => u.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'کاربر یافت نشد.' });

  if (req.body.role && ['user', 'admin'].includes(req.body.role)) {
    if (target.id === req.user.id && req.body.role !== 'admin') {
      return res.status(400).json({ error: 'نمی‌توانید دسترسی ادمین خودتان را لغو کنید.' });
    }
    target.role = req.body.role;
  }

  if (typeof req.body.grantVipDays === 'number') {
    if (req.body.grantVipDays <= 0) {
      target.vipUntil = null;
    } else {
      activateUserSubscription(target, req.body.grantVipDays);
    }
  }

  saveDb();
  res.json({ user: sanitizeUser(target), message: 'تغییرات کاربر اعمال شد.' });
});

// ساخت و مدیریت کدهای دعوت ادمین
app.post('/api/admin/codes', requireAdmin, (req, res) => {
  const label = String(req.body.label || 'کد دعوت همکار ادمین').trim();
  const maxUses = Math.max(1, Number(req.body.maxUses) || 1);
  const customCode = String(req.body.code || '').trim().toUpperCase();
  const code = customCode || ('ADM-' + crypto.randomBytes(3).toString('hex').toUpperCase());

  if (db.adminCodes.some(c => c.code === code)) {
    return res.status(409).json({ error: 'این کد قبلاً ثبت شده است.' });
  }

  const entry = {
    code,
    label,
    maxUses,
    usedCount: 0,
    active: true,
    createdAt: new Date().toISOString()
  };
  db.adminCodes.unshift(entry);
  saveDb();
  res.status(201).json({ adminCode: entry, message: `کد ادمین ${code} ساخته شد.` });
});

app.delete('/api/admin/codes/:code', requireAdmin, (req, res) => {
  db.adminCodes = db.adminCodes.filter(c => c.code !== req.params.code);
  saveDb();
  res.json({ message: 'کد ادمین حذف شد.' });
});

// مدیریت کد تخفیف
app.post('/api/admin/coupons', requireAdmin, (req, res) => {
  const code = String(req.body.code || '').trim().toUpperCase();
  const percent = Math.min(100, Math.max(5, Number(req.body.percent) || 15));
  const label = String(req.body.label || 'کد تخفیف ویژه').trim();
  if (!code) return res.status(400).json({ error: 'کد تخفیف را وارد کنید.' });

  const idx = db.coupons.findIndex(c => c.code === code);
  const obj = { code, percent, label, active: true };
  if (idx >= 0) db.coupons[idx] = obj;
  else db.coupons.unshift(obj);
  saveDb();
  res.status(201).json({ coupon: obj, message: `کد تخفیف ${code} (${percent}٪) فعال شد.` });
});

app.delete('/api/admin/coupons/:code', requireAdmin, (req, res) => {
  db.coupons = db.coupons.filter(c => c.code !== req.params.code);
  saveDb();
  res.json({ message: 'کد تخفیف حذف شد.' });
});

// Fallback SPA route
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`🚀 ResiPro PWA Server running on http://localhost:${PORT} (Mode: ${PAYMENT_MODE})`);
});
