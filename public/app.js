/* =====================================================================
   رزیدنت‌پرو ۵۴ — نسخه ۲.۰ (PostgreSQL + آماده ۵۰۰۰+ سوال + موتور آزمون امن)
   ===================================================================== */

function safeStorageGet(key, fallback = null) {
  try {
    const val = localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

function safeStorageSet(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeStorageRemove(key) {
  try {
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

function safeJsonParse(raw, fallback) {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed === null || typeof parsed !== 'object' ? fallback : parsed;
  } catch {
    return fallback;
  }
}

function createEmptyGuestProgress() {
  return { answers: {}, bookmarks: [], doubtful: [], highlights: {}, fsrs: {}, notes: {}, expHighlights: {} };
}

function readInitialGuestProgress() {
  const empty = createEmptyGuestProgress();
  const parsed = safeJsonParse(safeStorageGet('resipro_guest_progress', ''), null);
  if (!parsed || Array.isArray(parsed)) return empty;
  return {
    answers: parsed.answers && typeof parsed.answers === 'object' && !Array.isArray(parsed.answers) ? parsed.answers : {},
    bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
    doubtful: Array.isArray(parsed.doubtful) ? parsed.doubtful : [],
    highlights: parsed.highlights && typeof parsed.highlights === 'object' && !Array.isArray(parsed.highlights) ? parsed.highlights : {},
    fsrs: parsed.fsrs && typeof parsed.fsrs === 'object' && !Array.isArray(parsed.fsrs) ? parsed.fsrs : {},
    notes: parsed.notes && typeof parsed.notes === 'object' && !Array.isArray(parsed.notes) ? parsed.notes : {},
    expHighlights: parsed.expHighlights && typeof parsed.expHighlights === 'object' && !Array.isArray(parsed.expHighlights) ? parsed.expHighlights : {}
  };
}

function readInitialMotion() {
  try {
    const saved = safeStorageGet('resipro_motion_v1');
    if (saved === 'on' || saved === 'off') return saved === 'on';
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  } catch {}
  return true;
}

const state = {
  token: safeStorageGet('resipro_token', null) || null,
  theme: safeStorageGet('resipro_theme_v3', 'light') || 'light',
  motionEnabled: readInitialMotion(),
  focusMode: false,
  deferredPrompt: null,
  currentTab: 'home',
  currentView: 'home',
  viewHistory: [],
  meta: null,
  bankStats: { totalQuestions: 0, cycle54Questions: 0, totalLessons: 0 },
  paymentMode: 'sandbox',
  demoMode: false,
  user: null,
  userStats: null,
  subjects: [],
  plans: [],
  lessons: [],
  // فیلترها و صفحه‌بندی
  subjectFilterMode: 'all',
  lessonSubjectFilter: 'all',
  quizHub: {
    subjectId: 'all',
    search: '',
    statusFilter: 'all',
    cycle54: false,
    page: 1,
    limit: 20,
    items: [],
    pagination: { page: 1, limit: 20, total: 0, totalPages: 1 },
    loading: false
  },
  // درسنامه فعال
  activeLessonId: null,
  activeLessonData: null,
  activeLessonHighlights: [],
  readerFontSize: Number(safeStorageGet('resipro_font_size', '15.5')) || 15.5,
  // آزمون فعال
  quiz: null,
  quizTimerInterval: null,
  // پنل ادمین
  adminTab: 'overview',
  adminOverview: null,
  adminQ: { page: 1, limit: 20, subjectId: 'all', search: '', items: [], pagination: { page: 1, total: 0, totalPages: 1 } },
  adminU: { page: 1, limit: 20, search: '', items: [], pagination: { page: 1, total: 0, totalPages: 1 } },
  adminLessons: [],
  bulkUploadActive: false,
  // پیشرفت محلی مهمان
  guestProgress: readInitialGuestProgress()
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

function sanitizeImageUrl(rawUrl) {
  const s = String(rawUrl ?? '').trim();
  if (!s) return '';
  if (/^\/(?!\/)/.test(s)) return s;
  try {
    const parsed = new URL(s, window.location.origin);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {}
  return '';
}

function isSafePaymentUrl(rawUrl) {
  const s = String(rawUrl ?? '').trim();
  if (!s) return false;
  if (/^\/(?!\/)/.test(s)) return true;
  try {
    const parsed = new URL(s);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function faNum(n) {
  return Number(n || 0).toLocaleString('fa-IR');
}

function saveGuestProgress() {
  safeStorageSet('resipro_guest_progress', JSON.stringify(state.guestProgress));
}

function clearGuestProgress() {
  state.guestProgress = createEmptyGuestProgress();
  safeStorageRemove('resipro_guest_progress');
}

// ================= IndexedDB کش آفلاین درسنامه‌ها =================
const idbHelper = (() => {
  const DB_NAME = 'resipro_offline_v2';
  const STORE = 'lessons';
  let dbPromise = null;

  function open() {
    if (!('indexedDB' in window)) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    return dbPromise;
  }

  return {
    async putLesson(lesson) {
      const db = await open();
      if (!db || !lesson?.id) return;
      return new Promise((res) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(lesson);
        tx.oncomplete = () => res();
        tx.onerror = () => res();
      });
    },
    async getLesson(id) {
      const db = await open();
      if (!db) return null;
      return new Promise((res) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(id);
        req.onsuccess = () => res(req.result || null);
        req.onerror = () => res(null);
      });
    },
    async clearAll() {
      const db = await open();
      if (!db) return;
      return new Promise((res) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).clear();
        tx.oncomplete = () => res();
        tx.onerror = () => res();
      });
    }
  };
})();

// ================= پاک‌سازی کامل نشست کاربری (خروج / خطای ۴۰۱) =================
async function clearSessionState({ clearOffline = true, navigateHomeIfAdmin = true } = {}) {
  state.token = null;
  state.user = null;
  state.userStats = null;
  safeStorageRemove('resipro_token');

  state.activeLessonId = null;
  state.activeLessonData = null;
  state.activeLessonHighlights = [];

  if (state.quizTimerInterval) {
    clearInterval(state.quizTimerInterval);
    state.quizTimerInterval = null;
  }
  state.quiz = null;

  state.quizHub.statusFilter = 'all';
  state.quizHub.page = 1;

  state.adminTab = 'overview';
  state.adminOverview = null;
  state.adminQ = { page: 1, limit: 20, subjectId: 'all', search: '', items: [], pagination: { page: 1, total: 0, totalPages: 1 } };
  state.adminU = { page: 1, limit: 20, search: '', items: [], pagination: { page: 1, total: 0, totalPages: 1 } };
  state.adminLessons = [];

  if (clearOffline) {
    await idbHelper.clearAll().catch(() => {});
  }
  if (typeof updateHeaderAndNav === 'function') {
    updateHeaderAndNav();
  }
  if (navigateHomeIfAdmin && state.currentView === 'admin' && typeof navigate === 'function') {
    navigate('home', { pushHistory: false });
  }
}

// ================= ارتباط با سرور =================
async function api(path, options = {}) {
  const { timeoutMs = 25000, signal: externalSignal, ...fetchOptions } = options;
  const headers = { 'Content-Type': 'application/json', ...(fetchOptions.headers || {}) };
  const sentToken = Boolean(state.token);
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timedOut = false;
  let timeoutId = null;
  const onExternalAbort = () => { if (controller) controller.abort(externalSignal.reason); };
  if (controller) {
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort(externalSignal.reason);
      else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    if (timeoutMs > 0) {
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }
  }

  let res;
  try {
    res = await fetch(path, { ...fetchOptions, headers, ...(controller ? { signal: controller.signal } : {}) });
  } catch (err) {
    if (timedOut) {
      const tErr = new Error('زمان پاسخ‌گویی سرور به پایان رسید؛ لطفاً اتصال اینترنت را بررسی کنید.');
      tErr.status = 408;
      throw tErr;
    }
    throw err;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }

  const data = await res.json().catch(() => ({}));
  const isAuthCredentialEndpoint = /^\/api\/auth\/(login|register)(?:[?#]|$)/.test(String(path));
  if (res.status === 401 && !isAuthCredentialEndpoint && (sentToken || data.tokenExpired)) {
    if (!state._clearingSession) {
      state._clearingSession = true;
      Promise.resolve(clearSessionState({ clearOffline: true, navigateHomeIfAdmin: true }))
        .finally(() => { state._clearingSession = false; });
    }
  }
  if (!res.ok) {
    const err = new Error(data.error || 'خطا در ارتباط با سرور');
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// ================= Toast / Snackbar =================
function showToast(message, type = 'info') {
  const box = $('#toastContainer');
  if (!box) return;
  Array.from(box.children).forEach((child) => {
    if (child.id !== 'swUpdateToast') child.remove();
  });
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const icon = type === 'success' ? 'check_circle' : type === 'error' ? 'error' : 'info';
  const color = type === 'success' ? '#34d399' : type === 'error' ? '#fb7185' : '#38bdf8';
  el.innerHTML = `<span class="material-symbols-rounded" style="font-size:20px;color:${color}">${icon}</span><span>${esc(message)}</span>`;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(12px)';
    el.style.transition = 'all 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2400);
}

// ================= انیمیشن کنفتی (با احترام به کلید پویانمایی) =================
let confettiRafId = null;

function launchConfetti() {
  if (!state.motionEnabled) return;
  const canvas = $('#confettiCanvas');
  if (!canvas) return;
  if (confettiRafId !== null) {
    cancelAnimationFrame(confettiRafId);
    confettiRafId = null;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const colors = ['#38bdf8', '#34d399', '#f59e0b', '#ec4899', '#a855f7', '#ffffff'];
  const pieces = Array.from({ length: 85 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * 140,
    w: 6 + Math.random() * 6,
    h: 9 + Math.random() * 7,
    vx: (Math.random() - 0.5) * 4.5,
    vy: 3.2 + Math.random() * 4.5,
    rot: Math.random() * 360,
    vrot: (Math.random() - 0.5) * 10,
    color: colors[Math.floor(Math.random() * colors.length)],
    alpha: 1
  }));
  let frame = 0;
  function step() {
    if (!state.motionEnabled) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      confettiRafId = null;
      return;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let alive = false;
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.08;
      p.rot += p.vrot;
      if (frame > 75) p.alpha -= 0.02;
      if (p.alpha > 0 && p.y < canvas.height + 30) {
        alive = true;
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rot * Math.PI) / 180);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
    }
    frame++;
    if (alive && frame < 140) {
      confettiRafId = requestAnimationFrame(step);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      confettiRafId = null;
    }
  }
  confettiRafId = requestAnimationFrame(step);
}

// ================= موتور کاشی زنده ویندوز فون (LiveTileEngine) =================
const LiveTileEngine = (() => {
  let intervalId = null;
  let kickTimeoutId = null;
  let cursor = 0;

  function stopTimers() {
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
    if (kickTimeoutId) {
      clearTimeout(kickTimeoutId);
      kickTimeoutId = null;
    }
  }

  function setTileFace(tile, nextIndex) {
    const faces = $$('.live-tile-face', tile);
    if (faces.length < 2) return;
    const target = ((nextIndex % faces.length) + faces.length) % faces.length;
    const current = Number(tile.dataset.faceIndex || 0);
    if (current === target) return;

    faces.forEach((face, idx) => {
      face.classList.remove('is-exiting');
      if (idx === current) {
        face.classList.remove('is-active');
        face.classList.add('is-exiting');
      } else if (idx === target) {
        face.classList.add('is-active');
      } else {
        face.classList.remove('is-active');
      }
    });

    tile.dataset.faceIndex = String(target);
    $$('.live-dot', tile).forEach((dot, idx) => {
      dot.classList.toggle('active', idx === target);
    });
  }

  function resetAllToPrimary() {
    const root = $('#view-home');
    if (!root) return;
    $$('.metro-tile[data-live-faces]', root).forEach((tile) => {
      const faces = $$('.live-tile-face', tile);
      faces.forEach((face, idx) => {
        face.classList.remove('is-exiting');
        face.classList.toggle('is-active', idx === 0);
      });
      tile.dataset.faceIndex = '0';
      $$('.live-dot', tile).forEach((dot, idx) => dot.classList.toggle('active', idx === 0));
    });
  }

  function stepCycle() {
    if (!state.motionEnabled || state.currentView !== 'home' || document.hidden) {
      stopTimers();
      return;
    }
    const tiles = $$('#view-home .metro-tile[data-live-faces]');
    if (!tiles.length) return;

    const first = tiles[cursor % tiles.length];
    const secondIdx = (cursor + Math.max(2, Math.floor(tiles.length / 2))) % tiles.length;
    const second = tiles[secondIdx];

    if (first) setTileFace(first, Number(first.dataset.faceIndex || 0) + 1);
    if (second && second !== first) setTileFace(second, Number(second.dataset.faceIndex || 0) + 1);
    cursor = (cursor + 1) % tiles.length;
  }

  function sync() {
    stopTimers();
    if (!state.motionEnabled) {
      resetAllToPrimary();
      return;
    }
    if (state.currentView !== 'home' || document.hidden) return;
    const tiles = $$('#view-home .metro-tile[data-live-faces]');
    if (!tiles.length) return;

    kickTimeoutId = setTimeout(() => {
      if (state.motionEnabled && state.currentView === 'home' && !document.hidden) {
        stepCycle();
      }
    }, 1500);
    intervalId = setInterval(stepCycle, 2600);
  }

  return { sync, stopTimers, resetAllToPrimary, setTileFace };
})();

document.addEventListener('visibilitychange', () => LiveTileEngine.sync());

// ================= کنترل جهانی پویانمایی (تنظیمات روشن / خاموش) =================
function applyMotionSetting(enabled, { silent = false, persist = true } = {}) {
  state.motionEnabled = Boolean(enabled);
  const mode = state.motionEnabled ? 'on' : 'off';
  document.documentElement.setAttribute('data-motion', mode);
  if (persist) {
    safeStorageSet('resipro_motion_v1', mode);
  }

  if (!state.motionEnabled) {
    $$('.fluent-lit').forEach(el => el.classList.remove('fluent-lit'));
    const canvas = $('#confettiCanvas');
    if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  }

  $$('[data-motion-toggle]').forEach(btn => {
    btn.setAttribute('aria-checked', state.motionEnabled ? 'true' : 'false');
  });
  $$('[data-motion-status]').forEach(el => {
    el.textContent = state.motionEnabled ? 'روشن · پویانمایی و کاشی زنده فعال' : 'خاموش · حالت سریع و ثابت';
    el.classList.toggle('is-off', !state.motionEnabled);
  });

  LiveTileEngine.sync();
  window.Medical3D?.setMotionEnabled(state.motionEnabled);
  if (!silent) {
    showToast(
      state.motionEnabled
        ? 'پویانمایی‌ها و کاشی‌های زنده مترو فعال شدند'
        : 'پویانمایی‌ها خاموش شدند؛ حالت سریع و بدون حرکت فعال است',
      'info'
    );
  }
}

// ================= افکت لمسی iOS + نور ردیاب Fluent Reveal =================
document.addEventListener('pointerdown', (e) => {
  if (!state.motionEnabled) return;
  const host = e.target.closest('.ripple-host, .tile, .metro-tile, .subject-tile, .lesson-card, .btn, .option-btn, .capsule-card, .review-box-card');
  if (!host) return;
  const rect = host.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 0.82;
  const wave = document.createElement('span');
  wave.className = 'ripple-wave';
  wave.style.width = wave.style.height = `${size}px`;
  wave.style.left = `${e.clientX - rect.left - size / 2}px`;
  wave.style.top = `${e.clientY - rect.top - size / 2}px`;
  if (!host.style.position) host.style.position = 'relative';
  host.style.overflow = 'hidden';
  host.appendChild(wave);
  setTimeout(() => wave.remove(), 540);
});

(function initFluentReveal() {
  if (typeof window === 'undefined' || !window.matchMedia) return;
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  let activeEl = null;
  document.addEventListener('pointermove', (e) => {
    if (!state.motionEnabled) {
      if (activeEl) {
        activeEl.classList.remove('fluent-lit');
        activeEl = null;
      }
      return;
    }
    const target = e.target.closest('.tile, .metro-tile, .subject-tile, .capsule-card, .review-box-card, .side-nav-btn, .btn');
    if (activeEl && activeEl !== target) {
      activeEl.classList.remove('fluent-lit');
      activeEl = null;
    }
    if (!target) return;
    const rect = target.getBoundingClientRect();
    target.style.setProperty('--mx', `${(e.clientX - rect.left).toFixed(1)}px`);
    target.style.setProperty('--my', `${(e.clientY - rect.top).toFixed(1)}px`);
    target.classList.add('fluent-lit');
    activeEl = target;
  }, { passive: true });
  document.addEventListener('pointerleave', () => {
    if (activeEl) {
      activeEl.classList.remove('fluent-lit');
      activeEl = null;
    }
  });
})();

// ================= Bottom Sheet =================
let sheetCloseTimer = null;
let lastFocusedBeforeSheet = null;

function isSheetOpen() {
  const overlay = $('#sheetOverlay');
  return Boolean(overlay && !overlay.classList.contains('hidden') && overlay.classList.contains('open'));
}

function openSheet(title, htmlContent, opts = {}) {
  if (sheetCloseTimer !== null) {
    clearTimeout(sheetCloseTimer);
    sheetCloseTimer = null;
  }
  const overlay = $('#sheetOverlay');
  if (!isSheetOpen()) {
    lastFocusedBeforeSheet = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  $('#sheetTitle').textContent = title;
  $('#sheetContent').innerHTML = htmlContent;
  $('#sheetContent').scrollTop = 0;
  const sheet = $('#bottomSheet');
  if (sheet) sheet.classList.toggle('sheet-wide', Boolean(opts.wide));
  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => {
    overlay.classList.add('open');
    const closeBtn = $('#sheetCloseBtn');
    if (closeBtn && typeof closeBtn.focus === 'function') {
      closeBtn.focus({ preventScroll: true });
    }
  });
}

function closeSheet() {
  const overlay = $('#sheetOverlay');
  if (sheetCloseTimer !== null) {
    clearTimeout(sheetCloseTimer);
    sheetCloseTimer = null;
  }
  overlay.classList.remove('open');
  overlay.setAttribute('aria-hidden', 'true');
  const focusTarget = lastFocusedBeforeSheet;
  lastFocusedBeforeSheet = null;
  sheetCloseTimer = setTimeout(() => {
    sheetCloseTimer = null;
    overlay.classList.add('hidden');
    $('#bottomSheet')?.classList.remove('sheet-wide');
    if (focusTarget && document.contains(focusTarget) && typeof focusTarget.focus === 'function') {
      focusTarget.focus({ preventScroll: true });
    }
  }, 280);
}

$('#sheetCloseBtn').addEventListener('click', closeSheet);
$('#sheetOverlay').addEventListener('click', (e) => {
  if (e.target === $('#sheetOverlay')) closeSheet();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isSheetOpen()) {
    e.preventDefault();
    closeSheet();
  }
});

// ================= مدیریت ۳ تم مطالعه (روشن کلینیکال / کاغذی / شبانه) =================
const THEME_META = {
  light: { label: 'روشن', icon: 'theme-light', color: '#f6f8fb', toast: 'حالت روشن پزشکی-دانشگاهی فعال شد' },
  paper: { label: 'کاغذی', icon: 'theme-paper', color: '#f7f3ea', toast: 'حالت کاغذی مطالعه طولانی فعال شد' },
  dark: { label: 'شبانه', icon: 'theme-dark', color: '#0b111c', toast: 'حالت شبانه کشیک فعال شد' }
};

function renderIconSafe(name, opts = {}) {
  return typeof medIcon === 'function' ? medIcon(name, opts) : '';
}

function renderSubjectIconSafe(subjectId, opts = {}) {
  return typeof subjectIcon === 'function' ? subjectIcon(subjectId, opts) : '';
}

function getSubjectToneSafe(subjectId) {
  return window.MedIcons?.subjectTone ? window.MedIcons.subjectTone(subjectId) : 'accent';
}

function applyTheme(theme) {
  const safe = THEME_META[theme] ? theme : 'light';
  state.theme = safe;
  document.documentElement.setAttribute('data-theme', safe);
  safeStorageSet('resipro_theme_v3', safe);
  const meta = THEME_META[safe];
  const iconEl = $('#themeIcon');
  const labelEl = $('#themeLabel');
  if (iconEl) {
    iconEl.innerHTML = renderIconSafe(meta.icon, { size: 18 });
    iconEl.classList.remove('ico-pop-once');
    void iconEl.offsetWidth;
    iconEl.classList.add('ico-pop-once');
  }
  if (labelEl) labelEl.textContent = meta.label;
  $('#metaThemeColor')?.setAttribute('content', meta.color);
  $$('[data-set-theme]').forEach(btn => {
    const active = btn.dataset.setTheme === safe;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  });
  window.Medical3D?.setTheme(safe);
}

function applyReadingFontSize(sizePx) {
  const clamped = Math.min(20, Math.max(13, Number(sizePx) || 15.5));
  state.readerFontSize = clamped;
  document.documentElement.style.setProperty('--reading-font-size', `${clamped}px`);
  safeStorageSet('resipro_font_size', String(clamped));
}

function setFocusMode(enabled, { silent = false } = {}) {
  state.focusMode = Boolean(enabled);
  $('#appShell')?.classList.toggle('study-focus-mode', state.focusMode);
  const btn = $('#focusModeToggleBtn');
  if (btn) {
    btn.classList.toggle('active', state.focusMode);
    const lbl = btn.querySelector('.util-btn-label');
    const ic = $('#focusModeIcon', btn);
    if (lbl) lbl.textContent = state.focusMode ? 'خروج از تمرکز' : 'تمرکز';
    if (ic) ic.innerHTML = renderIconSafe(state.focusMode ? 'focus-exit' : 'focus', { size: 18 });
  }
  if (!silent) {
    showToast(state.focusMode ? 'حالت مطالعه بدون حواس‌پرتی فعال شد' : 'نمای استاندارد بازیابی شد');
  }
}

function renderSkeletonGrid(count = 4, { withChart = false } = {}) {
  return `
    ${withChart ? `<div class="skeleton-card" style="margin-bottom:14px;"><div class="skeleton-line lg"></div><div class="skeleton-chart"></div></div>` : ''}
    <div class="skeleton-grid">
      ${Array.from({ length: count }).map(() => `
        <div class="skeleton-card">
          <div class="skeleton-line sm"></div>
          <div class="skeleton-line lg"></div>
          <div class="skeleton-line md"></div>
        </div>
      `).join('')}
    </div>
  `;
}

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || (e.key !== 'Enter' && e.key !== ' ')) return;
  const el = e.target;
  if (!(el instanceof Element)) return;
  if (!el.matches('[role="button"][tabindex="0"]')) return;
  e.preventDefault();
  el.click();
});

function renderStudyUtilityBar() {
  const sz = state.readerFontSize;
  const activeScale = sz <= 14 ? 'sm' : sz >= 17 ? 'lg' : 'md';
  return `
    <div class="study-toolbar">
      <div class="study-toolbar-group">
        <span style="font-size:0.74rem;font-weight:700;color:var(--text-secondary);">اندازه متن:</span>
        <div class="font-scale-seg" role="group" aria-label="اندازه فونت مطالعه">
          <button type="button" class="font-scale-btn ${activeScale === 'sm' ? 'active' : ''}" data-font-size="14">A-</button>
          <button type="button" class="font-scale-btn ${activeScale === 'md' ? 'active' : ''}" data-font-size="15.5">A</button>
          <button type="button" class="font-scale-btn ${activeScale === 'lg' ? 'active' : ''}" data-font-size="18">A+</button>
        </div>
      </div>
      <div class="study-toolbar-group">
        <div class="theme-seg-control" style="padding:3px;" role="radiogroup" aria-label="حالت مطالعه">
          <button type="button" role="radio" aria-checked="${state.theme === 'light' ? 'true' : 'false'}" class="theme-seg-btn ${state.theme === 'light' ? 'active' : ''}" data-set-theme="light" style="min-height:30px;padding:0 9px;font-size:0.71rem;">روشن</button>
          <button type="button" role="radio" aria-checked="${state.theme === 'paper' ? 'true' : 'false'}" class="theme-seg-btn ${state.theme === 'paper' ? 'active' : ''}" data-set-theme="paper" style="min-height:30px;padding:0 9px;font-size:0.71rem;">کاغذی</button>
          <button type="button" role="radio" aria-checked="${state.theme === 'dark' ? 'true' : 'false'}" class="theme-seg-btn ${state.theme === 'dark' ? 'active' : ''}" data-set-theme="dark" style="min-height:30px;padding:0 9px;font-size:0.71rem;">شبانه</button>
        </div>
        <button type="button" class="util-btn ${state.focusMode ? 'active' : ''}" data-inline-focus-toggle="1" style="min-height:34px;padding:4px 10px;">
          ${renderIconSafe(state.focusMode ? 'focus-exit' : 'focus', { size: 17 })}
          <span>${state.focusMode ? 'خروج از تمرکز' : 'حالت تمرکز'}</span>
        </button>
      </div>
    </div>
  `;
}

function bindStudyUtilityBar(rootEl) {
  $$('[data-font-size]', rootEl).forEach(btn => btn.addEventListener('click', () => {
    applyReadingFontSize(Number(btn.dataset.fontSize));
    $$('[data-font-size]', rootEl).forEach(b => b.classList.toggle('active', b === btn));
  }));
  $$('[data-set-theme]', rootEl).forEach(btn => btn.addEventListener('click', () => {
    applyTheme(btn.dataset.setTheme);
    showToast(THEME_META[state.theme].toast);
  }));
  $('[data-inline-focus-toggle]', rootEl)?.addEventListener('click', () => {
    setFocusMode(!state.focusMode);
    if (state.currentView === 'lesson-reader') renderLessonReader();
    else if (state.currentView === 'quiz-runner') renderQuizRunner();
  });
}

$('#themeToggleBtn')?.addEventListener('click', () => {
  const order = ['light', 'paper', 'dark'];
  const next = order[(order.indexOf(state.theme) + 1) % order.length];
  applyTheme(next);
  showToast(THEME_META[next].toast);
});

$$('#desktopSidebar [data-set-theme]').forEach(btn => {
  btn.addEventListener('click', () => {
    applyTheme(btn.dataset.setTheme);
    showToast(THEME_META[state.theme].toast);
  });
});

$('#focusModeToggleBtn')?.addEventListener('click', () => {
  setFocusMode(!state.focusMode);
  if (state.currentView === 'lesson-reader') renderLessonReader();
  else if (state.currentView === 'quiz-runner') renderQuizRunner();
});

applyReadingFontSize(state.readerFontSize);

// ================= ناوبری (همگام‌سازی موبایل و سایدبار دسکتاپ) =================
function updateHeaderAndNav() {
  const isRootTab = ['home', 'lessons', 'quiz-hub', 'analytics', 'profile'].includes(state.currentView);
  const isStudyView = ['quiz-runner', 'lesson-reader'].includes(state.currentView);

  if (!isStudyView && state.focusMode) {
    setFocusMode(false, { silent: true });
  }

  $('#topBackBtn').classList.toggle('hidden', isRootTab);
  $('#bottomNav').classList.toggle('nav-hidden', isStudyView || state.focusMode);
  $('#focusModeToggleBtn')?.classList.toggle('hidden', !isStudyView);

  const u = state.user;
  $('#headerVipChip').classList.toggle('hidden', !(u && u.isVip));
  $('#headerAdminChip').classList.toggle('hidden', !(u && u.isAdmin));
  $('#quickAdminBtn').classList.toggle('hidden', !(u && u.isAdmin));

  const sidebarSub = $('#sidebarUserSub');
  if (sidebarSub) {
    sidebarSub.textContent = u ? `دکتر ${u.name}${u.isVip ? ' · اشتراک VIP' : ''}` : 'آزمون دستیاری دوره ۵۴';
  }

  const appName = state.meta?.appName || 'رزیدنت‌پرو ۵۴';
  const titles = {
    home: [appName, u ? `سلام دکتر ${u.name}` : `بانک ${faNum(state.bankStats.totalQuestions)} تست دوره ۵۴`],
    lessons: ['درسنامه‌های بالینی', 'خلاصه‌های High-Yield و جداول DDx'],
    'lesson-reader': ['مطالعه درسنامه', 'نمای مطالعه استاندارد با هایلایتر'],
    'quiz-hub': ['مرکز تست و آزمون', `بانک ${faNum(state.bankStats.totalQuestions)} سوال با جستجو و فیلتر`],
    'quiz-runner': ['جلسه آزمون فعال', state.quiz?.mode === 'exam' ? 'شبیه‌ساز کشوری (+۳ / -۱)' : 'حالت آموزشی و مرور FSRS'],
    analytics: ['مرور هوشمند و آمار', 'الگوریتم FSRS و نقشه حرارتی دروس'],
    profile: ['حساب کاربری و تنظیمات', u ? u.phone : 'ورود، اشتراک VIP و تنظیمات پویانمایی'],
    admin: ['پنل فرماندهی ادمین', 'مدیریت بانک تست، درسنامه و کاربران'],
    mindmaps: ['مدومایند بالینی', 'مایندمپ‌های سریع و کوییز پره‌مایندمپ'],
    capsules: ['کپسول میکرومبحثی', 'خلاصه، جدول جمع‌بندی و تست منتخب'],
    'exam-stages': ['آزمون‌های تالیفی مرحله‌ای', '۲۱ مرحله دستیاری و ۱۶ مرحله پره‌انترنی'],
    'smart-review': ['باکس‌های مرور هوشمند', 'تست‌های اشتباه، سفید، دشوار و FSRS'],
    bookmarks: ['بوکمارک‌ها و یادداشت‌ها', 'تفکیک مبحثی هوشمند و یادداشت شخصی'],
    'daily-report': ['گزارش عملکرد روزانه', 'آنالیز ساعت مطالعه و تعداد تست'],
    'study-assistant': ['دستیار مطالعه شخصی', 'تحلیل ۲۷ زمینه، چارت و نقشه راه ۷روزه'],
    'ai-generator': ['موتور سوال‌ساز هوشمند کنکوری', 'تولید تست بالینی از درسنامه با تطبیق سوالات واقعی کشوری'],
    syllabus: ['درختواره سرفصل دوره ۵۴', '۱۹ سرفصل استاندارد · ۱۱۰ فصل · ۴۶۷ میکرومبحث با امتیاز High-Yield']
  };
  const [t, s] = titles[state.currentView] || titles.home;
  $('#headerTitle').textContent = t;
  $('#headerSubtitle').textContent = s;

  $$('.nav-item').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === state.currentTab));
  $$('[data-side-view]').forEach(btn => {
    const v = btn.dataset.sideView;
    const isAct = state.currentView === v || (isStudyView && v === state.currentTab);
    btn.classList.toggle('active', isAct);
  });
}

function navigate(viewName, { pushHistory = true } = {}) {
  if (viewName === 'admin' && !(state.user && state.user.isAdmin)) {
    showToast('این بخش فقط پس از ورود با حساب ادمین باز می‌شود.', 'error');
    return;
  }
  if (state.currentView === 'quiz-runner' && viewName !== 'quiz-runner') {
    clearInterval(state.quizTimerInterval);
  }
  if (pushHistory && state.currentView && state.currentView !== viewName) {
    state.viewHistory.push(state.currentView);
  }
  state.currentView = viewName;
  if (['home', 'lessons', 'quiz-hub', 'analytics', 'profile'].includes(viewName)) {
    state.currentTab = viewName;
  }

  $$('.app-view').forEach(v => v.classList.remove('active'));
  $(`#view-${viewName}`)?.classList.add('active');
  $('#appBody').scrollTop = 0;

  updateHeaderAndNav();
  renderCurrentView();
  LiveTileEngine.sync();
  window.Medical3D?.setView(viewName);
}

$('#topBackBtn').addEventListener('click', () => {
  const prev = state.viewHistory.pop() || state.currentTab || 'home';
  navigate(prev, { pushHistory: false });
});

$$('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    state.viewHistory = [];
    navigate(btn.dataset.tab, { pushHistory: false });
  });
});

$$('[data-side-view]').forEach(btn => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.sideView;
    if (['home', 'lessons', 'quiz-hub', 'analytics', 'profile'].includes(target)) {
      state.viewHistory = [];
      navigate(target, { pushHistory: false });
    } else {
      navigate(target);
    }
  });
});

$('#sidebarBuilderBtn')?.addEventListener('click', () => {
  if (typeof openSmartExamBuilderSheet === 'function') openSmartExamBuilderSheet();
});

$('#sidebarMnemonicBtn')?.addEventListener('click', () => {
  if (typeof openMnemonicModal === 'function') openMnemonicModal();
});

$('#quickMnemonicBtn')?.addEventListener('click', () => {
  if (typeof openMnemonicModal === 'function') openMnemonicModal();
});

$('#quickAdminBtn').addEventListener('click', () => navigate('admin'));

// ================= محاسبه آمار کلی (سرور + فال‌بک مهمان) =================
function getMetrics() {
  const examTs = state.meta?.examDate ? new Date(state.meta.examDate).getTime() : Date.now() + 150 * 86400000;
  const daysLeft = Math.max(1, Math.ceil((examTs - Date.now()) / 86400000));

  if (state.user && state.userStats) {
    return { ...state.userStats, daysLeft };
  }

  const ansEntries = Object.values(state.guestProgress.answers || {});
  const totalAnswered = ansEntries.length;
  const correctCount = ansEntries.filter(a => a.isCorrect).length;
  const wrongCount = totalAnswered - correctCount;
  const accuracy = totalAnswered ? Math.round((correctCount / totalAnswered) * 100) : 0;
  const rawPct = totalAnswered ? ((correctCount * 3 - wrongCount) / (totalAnswered * 3)) : 0;
  const estimatedScore600 = Math.max(0, Math.round(rawPct * 600));
  const now = Date.now();
  const dueReviewCount = Object.values(state.guestProgress.fsrs || {}).filter(v => new Date(v.nextReviewAt).getTime() <= now || v.box <= 1).length;

  return {
    totalAnswered,
    correctCount,
    wrongCount,
    doubtfulCount: (state.guestProgress.doubtful || []).length,
    bookmarkedCount: (state.guestProgress.bookmarks || []).length,
    dueReviewCount,
    accuracy,
    estimatedScore600,
    daysLeft
  };
}

// ================= ویو ۱: منوی خانه کاشی زنده مترو + آکریلیک فلوئنت =================
function buildLiveTileMarkup({ id, sizeCls, tone, idx, action, dir = 'up', footerHint = '', faces = [] }) {
  const isLive = faces.length > 1;
  const dotsHtml = isLive
    ? `<span class="live-dots" aria-hidden="true">${faces.map((_, i) => `<span class="live-dot ${i === 0 ? 'active' : ''}"></span>`).join('')}</span>`
    : '';

  return `
    <button
      type="button"
      class="metro-tile ${sizeCls} metro-tone-${tone}"
      id="${esc(id)}"
      data-home-action="${esc(action)}"
      style="--tile-idx:${idx};"
      ${isLive ? `data-live-faces="${faces.length}" data-face-index="0" data-live-dir="${esc(dir)}"` : ''}
    >
      <div class="live-tile-viewport">
        ${faces.map((faceHtml, i) => `
          <div class="live-tile-face ${i === 0 ? 'is-active' : ''}">
            ${faceHtml}
          </div>
        `).join('')}
      </div>
      ${(isLive || footerHint) ? `
        <div class="metro-tile-footer">
          <span class="metro-live-hint">${esc(footerHint)}</span>
          ${dotsHtml}
        </div>` : ''}
    </button>
  `;
}

function getFilteredHomeSubjects() {
  return state.subjects.filter(s => {
    if (state.subjectFilterMode === 'top5') return ['internal', 'pediatrics', 'surgery', 'obgyn', 'infectious'].includes(s.id);
    if (state.subjectFilterMode === 'c54') return s.cycle54New;
    return true;
  });
}

function renderHomeSubjectsHtml() {
  return getFilteredHomeSubjects().map((s, idx) => {
    const pct = s.availableQuestions ? Math.round((s.solvedQuestions / s.availableQuestions) * 100) : 0;
    const tone = getSubjectToneSafe(s.id);
    return `
      <div class="subject-tile" role="button" tabindex="0" data-subject-open="${esc(s.id)}" style="--subj-idx:${idx};">
        <div class="subject-tile-top">
          <div class="subject-icon tone-${tone}">
            ${renderSubjectIconSafe(s.id, { size: 21 })}
          </div>
          <span class="subject-weight tabular-nums">${faNum(s.availableQuestions)} تست</span>
        </div>
        <div class="subject-name">${esc(s.name)}</div>
        <div class="subject-ref">${esc(s.ref)}</div>
        ${s.cycle54New ? '<div class="subject-c54-note">منبع جدید دوره ۵۴</div>' : ''}
        <div class="subject-prog-bar">
          <span class="prog-tone-${tone}" style="width:${Math.max(pct, s.availableQuestions ? 5 : 0)}%;"></span>
        </div>
      </div>
    `;
  }).join('');
}

let homeDelegationBound = false;
function bindHomeDelegation() {
  if (homeDelegationBound) return;
  const homeRoot = $('#view-home');
  if (!homeRoot) return;
  homeDelegationBound = true;

  homeRoot.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const roleBtn = e.target.closest('[role="button"][data-home-action]');
    if (!roleBtn) return;
    e.preventDefault();
    roleBtn.click();
  });

  homeRoot.addEventListener('click', (e) => {
    const sfilterBtn = e.target.closest('[data-sfilter]');
    if (sfilterBtn) {
      state.subjectFilterMode = sfilterBtn.dataset.sfilter;
      $$('[data-sfilter]', homeRoot).forEach(b => b.classList.toggle('active', b === sfilterBtn));
      const grid = $('#homeSubjectGrid', homeRoot);
      if (grid) grid.innerHTML = renderHomeSubjectsHtml();
      return;
    }

    const subjEl = e.target.closest('[data-subject-open]');
    if (subjEl) {
      openSubjectActionSheet(subjEl.dataset.subjectOpen);
      return;
    }

    const actionEl = e.target.closest('[data-home-action]');
    if (!actionEl) return;
    switch (actionEl.dataset.homeAction) {
      case 'smart-start':
        launchQuizFromServer({ mode: 'study', source: 'smart', count: 20, title: 'تمرین هوشمند امروز' });
        break;
      case 'random-sample':
        if (typeof openRandomSampleQuestionSheet === 'function') openRandomSampleQuestionSheet();
        break;
      case 'vip':
        openVipStoreSheet();
        break;
      case 'admin':
        navigate('admin');
        break;
      case 'smart-review':
        navigate('smart-review');
        break;
      case 'exam-sim':
        openNationalExamSheet();
        break;
      case 'cycle54':
        launchQuizFromServer({ mode: 'study', source: 'cycle54', count: 25, title: 'تست‌های تغییرات جدید دوره ۵۴' });
        break;
      case 'lessons':
        navigate('lessons');
        break;
      case 'study-assistant':
        navigate('study-assistant');
        break;
      case 'mindmaps':
        navigate('mindmaps');
        break;
      case 'syllabus':
        navigate('syllabus');
        break;
      case 'capsules':
        navigate('capsules');
        break;
      case 'builder':
        if (typeof openSmartExamBuilderSheet === 'function') openSmartExamBuilderSheet();
        break;
      case 'mnemonic':
        if (typeof openMnemonicModal === 'function') openMnemonicModal();
        break;
      case 'ai-generator':
        navigate('ai-generator');
        break;
      case 'exam-stages':
        navigate('exam-stages');
        break;
      case 'daily-report':
        navigate('daily-report');
        break;
      case 'bookmarks':
        navigate('bookmarks');
        break;
    }
  });
}

function renderHome() {
  const m = getMetrics();
  const u = state.user;
  const ringCircumference = 2 * Math.PI * 34;
  const dashOffset = ringCircumference * (1 - Math.min(1, m.estimatedScore600 / 600));
  const reviewPool = (m.wrongCount || 0) + (m.blankCount || 0) + (m.doubtfulCount || 0);

  const metroTiles = [
    // ۱) کاشی بزرگ ۲×۲: باکس‌های مرور هوشمند + FSRS
    buildLiveTileMarkup({
      id: 'tileMistakes',
      sizeCls: 'metro-lg',
      tone: 'rose',
      idx: 0,
      action: 'smart-review',
      dir: 'up',
      footerHint: 'مرور هوشمند خطاها و شک‌دارها',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-rose has-3d-slot" data-3d-icon="fsrs" data-3d-tone="rose">${renderIconSafe('review-boxes', { size: 24 })}</div>
            <span class="metro-kicker rose tabular-nums">${faNum(m.dueReviewCount)} کارت FSRS</span>
          </div>
          <div>
            <div class="metro-big-stat tabular-nums">${faNum(reviewPool)}</div>
            <div class="metro-title" style="margin-top:4px;">باکس‌های مرور هوشمند</div>
            <div class="metro-sub">مرور فوری تست‌های اشتباه، سفید و دشوار با الگوریتم فاصله‌دار</div>
          </div>
          <div class="metro-mini-metrics tabular-nums">
            <div class="metro-mini-cell"><span>اشتباه</span><strong>${faNum(m.wrongCount || 0)}</strong></div>
            <div class="metro-mini-cell"><span>شک‌دار</span><strong>${faNum(m.doubtfulCount || 0)}</strong></div>
            <div class="metro-mini-cell"><span>دقت کل</span><strong>${faNum(m.accuracy || 0)}٪</strong></div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-accent">${renderIconSafe('fsrs', { size: 24 })}</div>
            <span class="metro-kicker accent">کارت زنده امروز</span>
          </div>
          <div>
            <div class="metro-big-stat tabular-nums" style="color:var(--accent);">${faNum(m.dueReviewCount)}</div>
            <div class="metro-title" style="margin-top:4px;">سوال آماده مرور FSRS</div>
            <div class="metro-sub">مرور به‌موقع قبل از فراموشی، ماندگاری نکات بالینی را تا ۲ برابر بالا می‌برد.</div>
          </div>
          <div class="metro-mini-metrics tabular-nums">
            <div class="metro-mini-cell"><span>پاسخ کل</span><strong>${faNum(m.totalAnswered || 0)}</strong></div>
            <div class="metro-mini-cell"><span>صحیح</span><strong>${faNum(m.correctCount || 0)}</strong></div>
            <div class="metro-mini-cell"><span>نشان</span><strong>${faNum(m.bookmarkedCount || 0)}</strong></div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-emerald">${renderIconSafe('bolt', { size: 24 })}</div>
            <span class="metro-kicker emerald">هدف دوره ۵۴</span>
          </div>
          <div>
            <div class="metro-big-stat tabular-nums" style="color:var(--emerald-text);">${faNum(m.estimatedScore600)}</div>
            <div class="metro-title" style="margin-top:4px;">تراز تخمینی از ۶۰۰</div>
            <div class="metro-sub">با بستن تست‌های باکس اشتباه، جهش تراز در ۲ هفته اخیر سریع‌تر می‌شود.</div>
          </div>
          <div class="metro-mini-metrics tabular-nums">
            <div class="metro-mini-cell"><span>باقی‌مانده</span><strong>${faNum(m.daysLeft)} روز</strong></div>
            <div class="metro-mini-cell"><span>پیوسته</span><strong>${faNum(u?.streak || 1)}</strong></div>
            <div class="metro-mini-cell"><span>مرور</span><strong>آماده</strong></div>
          </div>
        `
      ]
    }),

    // ۲) کاشی عریض ۲×۱: درختواره سرفصل دوره ۵۴
    buildLiveTileMarkup({
      id: 'tileSyllabus',
      sizeCls: 'metro-wide',
      tone: 'accent',
      idx: 1,
      action: 'syllabus',
      dir: 'side',
      footerHint: '۱۹ سرفصل استاندارد · ۱۱۰ فصل',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-accent has-3d-slot" data-3d-icon="syllabus" data-3d-tone="accent">${renderIconSafe('specialties', { size: 22 })}</div>
            <span class="metro-kicker accent tabular-nums">۴۶۷ مبحث</span>
          </div>
          <div>
            <div class="metro-title">درختواره سرفصل دوره ۵۴</div>
            <div class="metro-sub">جستجوی آنی کلیدواژه بالینی، پیوندهای افتراقی و امتیاز High-Yield</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-emerald">${renderIconSafe('cycle54', { size: 22 })}</div>
            <span class="metro-kicker emerald">اولویت ادوار</span>
          </div>
          <div>
            <div class="metro-title">نقشه مباحث پرتکرار ۱۴۰۱–۱۴۰۵</div>
            <div class="metro-sub">انتقال مستقیم از هر concept_id به تست‌ها و تشخیص‌های افتراقی</div>
          </div>
        `
      ]
    }),

    // ۳) کاشی عریض ۲×۱: آزمون‌ساز ۳موده
    buildLiveTileMarkup({
      id: 'tileSmartBuilder',
      sizeCls: 'metro-wide',
      tone: 'violet',
      idx: 2,
      action: 'builder',
      dir: 'up',
      footerHint: 'شخصی‌سازی کامل',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-violet has-3d-slot" data-3d-icon="builder" data-3d-tone="violet">${renderIconSafe('builder', { size: 22 })}</div>
            <span class="metro-kicker violet">۳ مود</span>
          </div>
          <div>
            <div class="metro-title">آزمون‌ساز هوشمند</div>
            <div class="metro-sub">ساخت آزمون درسمحور، مبحث‌محور و مروری متناسب با سطح فعلی</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-violet">${renderIconSafe('quiz', { size: 22 })}</div>
            <span class="metro-kicker violet tabular-nums">${faNum(state.bankStats.totalQuestions)} تست</span>
          </div>
          <div>
            <div class="metro-title">انتخاب دقیق فصل و رفرنس</div>
            <div class="metro-sub">فیلتر منابع ۵۴، سطح سختی و زمان‌بندی استاندارد کشوری</div>
          </div>
        `
      ]
    }),

    // ۴) کاشی مربعی ۱×۱: کپسول میکرومبحثی
    buildLiveTileMarkup({
      id: 'tileCapsules',
      sizeCls: 'metro-sq',
      tone: 'emerald',
      idx: 3,
      action: 'capsules',
      dir: 'up',
      footerHint: 'مرور سریع',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-emerald has-3d-slot" data-3d-icon="capsule" data-3d-tone="emerald">${renderIconSafe('capsules', { size: 21 })}</div>
            <span class="metro-kicker emerald">میکرومبحث</span>
          </div>
          <div>
            <div class="metro-title">کپسول میکرومبحثی</div>
            <div class="metro-sub">خلاصه ۲ دقیقه‌ای + تست</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-emerald">${renderIconSafe('ddx', { size: 21 })}</div>
            <span class="metro-kicker emerald">جمع‌بندی</span>
          </div>
          <div>
            <div class="metro-title">جداول کلینیکال</div>
            <div class="metro-sub">تثبیت سریع قبل از آزمون</div>
          </div>
        `
      ]
    }),

    // ۵) کاشی مربعی ۱×۱: مدومایند بالینی
    buildLiveTileMarkup({
      id: 'tileMindmaps',
      sizeCls: 'metro-sq',
      tone: 'accent',
      idx: 4,
      action: 'mindmaps',
      dir: 'up',
      footerHint: 'الگوریتم بالین',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-accent has-3d-slot" data-3d-icon="mindmap" data-3d-tone="accent">${renderIconSafe('mindmaps', { size: 21 })}</div>
            <span class="metro-kicker accent">مایندمپ</span>
          </div>
          <div>
            <div class="metro-title">مدومایند بالینی</div>
            <div class="metro-sub">الگوریتم + کوییز فوری</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-accent">${renderIconSafe('bolt', { size: 21 })}</div>
            <span class="metro-kicker accent">پره‌مایندمپ</span>
          </div>
          <div>
            <div class="metro-title">درخت تصمیم تشخیصی</div>
            <div class="metro-sub">مرور تصویری رویکرد به بیمار</div>
          </div>
        `
      ]
    }),

    // ۶) کاشی عریض ۲×۱: شبیه‌ساز کشوری
    buildLiveTileMarkup({
      id: 'tileExamSim',
      sizeCls: 'metro-wide',
      tone: 'violet',
      idx: 5,
      action: 'exam-sim',
      dir: 'side',
      footerHint: 'کارنامه + نمره منفی',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-violet has-3d-slot" data-3d-icon="exam-sim" data-3d-tone="violet">${renderIconSafe('exam-sim', { size: 22 })}</div>
            <span class="metro-kicker mono-num">+3 / -1</span>
          </div>
          <div>
            <div class="metro-title">شبیه‌ساز کشوری دوره ۵۴</div>
            <div class="metro-sub">آزمون وزنی ۲۰ تا ۲۰۰ سوالی مطابق بودجه‌بندی ۱۷ درس دستیاری</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-violet">${renderIconSafe('analytics', { size: 22 })}</div>
            <span class="metro-kicker violet tabular-nums">${faNum(m.estimatedScore600)} / ۶۰۰</span>
          </div>
          <div>
            <div class="metro-title">سنجش تراز واقعی با تایمر</div>
            <div class="metro-sub">تحلیل دقیق پاسخ‌ها بلافاصله پس از اتمام جلسه آزمون</div>
          </div>
        `
      ]
    }),

    // ۷) کاشی عریض ۲×۱: درسنامه + DDx
    buildLiveTileMarkup({
      id: 'tileLessons',
      sizeCls: 'metro-wide',
      tone: 'emerald',
      idx: 6,
      action: 'lessons',
      dir: 'up',
      footerHint: 'آفلاین + هایلایتر',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-emerald">${renderIconSafe('ddx', { size: 22 })}</div>
            <span class="metro-kicker emerald tabular-nums">${faNum(state.lessons.length)} مبحث</span>
          </div>
          <div>
            <div class="metro-title">درسنامه + DDx</div>
            <div class="metro-sub">جداول تشخیص افتراقی، تله طراح و مطالعه آفلاین</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-emerald">${renderIconSafe('lessons', { size: 22 })}</div>
            <span class="metro-kicker emerald">۴ رنگ هایلایت</span>
          </div>
          <div>
            <div class="metro-title">اقدام اول و درمان انتخابی</div>
            <div class="metro-sub">تکست استاندارد کنکوری با نشانه‌گذاری سریع نکات طلایی</div>
          </div>
        `
      ]
    }),

    // ۸) کاشی مربعی ۱×۱: تغییرات دوره ۵۴
    buildLiveTileMarkup({
      id: 'tileCycle54',
      sizeCls: 'metro-sq',
      tone: 'amber',
      idx: 7,
      action: 'cycle54',
      dir: 'up',
      footerHint: 'منابع جدید',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-amber">${renderIconSafe('cycle54', { size: 21 })}</div>
            <span class="metro-kicker amber tabular-nums">${faNum(state.bankStats.cycle54Questions)} تست</span>
          </div>
          <div>
            <div class="metro-title">تغییرات دوره ۵۴</div>
            <div class="metro-sub">هریسون ۲۲، لارنس ۷</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-amber">${renderIconSafe('bolt', { size: 21 })}</div>
            <span class="metro-kicker amber">آپدیت ۱۴۰۶</span>
          </div>
          <div>
            <div class="metro-title">امینوف ۱۱ و سیم‌فروش ۴</div>
            <div class="metro-sub">تست‌های هدفمند تغییرات</div>
          </div>
        `
      ]
    }),

    // ۹) کاشی مربعی ۱×۱: سوال‌ساز هوشمند از درسنامه
    buildLiveTileMarkup({
      id: 'tileAiGenerator',
      sizeCls: 'metro-sq',
      tone: 'emerald',
      idx: 8,
      action: 'ai-generator',
      dir: 'up',
      footerHint: 'طراحی هوشمند',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-emerald has-3d-slot" data-3d-icon="ai-gen" data-3d-tone="emerald">${renderIconSafe('assistant', { size: 21 })}</div>
            <span class="metro-kicker emerald">AI کنکوری</span>
          </div>
          <div>
            <div class="metro-title">سوال‌ساز از درسنامه</div>
            <div class="metro-sub">تولید کیس بالینی جدید</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-emerald">${renderIconSafe('quiz', { size: 21 })}</div>
            <span class="metro-kicker emerald">استاندارد ۵۴</span>
          </div>
          <div>
            <div class="metro-title">تطبیق با ادوار کشوری</div>
            <div class="metro-sub">تحلیل ۴ گزینه با رفرنس</div>
          </div>
        `
      ]
    }),

    // ۱۰) کاشی مربعی ۱×۱: مرور هوشمند FSRS
    buildLiveTileMarkup({
      id: 'tileFsrs',
      sizeCls: 'metro-sq',
      tone: 'accent',
      idx: 9,
      action: 'smart-review',
      dir: 'up',
      footerHint: 'تکرار فاصله‌دار',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-accent">${renderIconSafe('fsrs', { size: 21 })}</div>
            <span class="metro-kicker accent tabular-nums">${faNum(m.dueReviewCount)} کارت</span>
          </div>
          <div>
            <div class="metro-title">مرور FSRS</div>
            <div class="metro-sub">برنامه مرور امروز شما</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-accent">${renderIconSafe('review-boxes', { size: 21 })}</div>
            <span class="metro-kicker accent">تثبیت بلندمدت</span>
          </div>
          <div>
            <div class="metro-title">الگوریتم هوشمند حافظه</div>
            <div class="metro-sub">اولویت بر اساس سختی تست</div>
          </div>
        `
      ]
    }),

    // ۱۱) کاشی مربعی ۱×۱: آزمون‌های تالیفی ۲۱ / ۱۶ مرحله
    buildLiveTileMarkup({
      id: 'tileExamStages',
      sizeCls: 'metro-sq',
      tone: 'amber',
      idx: 10,
      action: 'exam-stages',
      dir: 'up',
      footerHint: 'برنامه مرحله‌ای',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-amber">${renderIconSafe('stages', { size: 21 })}</div>
            <span class="metro-kicker amber">۲۱ / ۱۶ مرحله</span>
          </div>
          <div>
            <div class="metro-title">آزمون‌های تالیفی</div>
            <div class="metro-sub">دستیاری و پره‌انترنی</div>
          </div>
        `
      ]
    }),

    // ۱۲) کاشی عریض ۲×۱: دستیار مطالعه ۲۷بعدی
    buildLiveTileMarkup({
      id: 'tileHeatmap',
      sizeCls: 'metro-wide',
      tone: 'accent',
      idx: 11,
      action: 'study-assistant',
      dir: 'side',
      footerHint: 'تحلیل راداری ۲۷ شاخص',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-accent">${renderIconSafe('assistant', { size: 22 })}</div>
            <span class="metro-kicker accent">۲۷ زمینه</span>
          </div>
          <div>
            <div class="metro-title">دستیار مطالعه شخصی</div>
            <div class="metro-sub">چارت راداری، جدول ۲۷ شاخص بالینی و نقشه راه ۷روزه</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-accent">${renderIconSafe('analytics', { size: 22 })}</div>
            <span class="metro-kicker accent tabular-nums">دقت ${faNum(m.accuracy || 0)}٪</span>
          </div>
          <div>
            <div class="metro-title">رصد نقاط قوت و ضعف دروس</div>
            <div class="metro-sub">توزیع مطالعه هوشمند بر اساس ضرایب واقعی آزمون دستیاری</div>
          </div>
        `
      ]
    }),

    // ۱۳) کاشی عریض ۲×۱: عملکرد روزانه
    buildLiveTileMarkup({
      id: 'tileDailyReport',
      sizeCls: 'metro-wide',
      tone: 'amber',
      idx: 12,
      action: 'daily-report',
      dir: 'up',
      footerHint: 'روند روزانه',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-amber">${renderIconSafe('daily-report', { size: 22 })}</div>
            <span class="metro-kicker amber tabular-nums">${faNum(u?.streak || 1)} روز استریک</span>
          </div>
          <div>
            <div class="metro-title">عملکرد روزانه</div>
            <div class="metro-sub">ثبت اتوماتیک ساعت مطالعه و تعداد تست به تفکیک درس</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-amber">${renderIconSafe('streak', { size: 22 })}</div>
            <span class="metro-kicker amber tabular-nums">${faNum(m.totalAnswered || 0)} پاسخ</span>
          </div>
          <div>
            <div class="metro-title">آمار پیوستگی مطالعه</div>
            <div class="metro-sub">پایش عملکرد هفتگی و مقایسه با میانگین رقبای دوره ۵۴</div>
          </div>
        `
      ]
    }),

    // ۱۴) کاشی عریض ۲×۱: بوکمارک و یادداشت
    buildLiveTileMarkup({
      id: 'tileBookmarks',
      sizeCls: 'metro-wide',
      tone: 'rose',
      idx: 13,
      action: 'bookmarks',
      dir: 'up',
      footerHint: 'مرور نشان‌شده‌ها',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-rose">${renderIconSafe('bookmarks', { size: 22 })}</div>
            <span class="metro-kicker rose tabular-nums">${faNum(m.bookmarkedCount || 0)} نشان</span>
          </div>
          <div>
            <div class="metro-title">بوکمارک و یادداشت</div>
            <div class="metro-sub">تفکیک مبحثی هوشمند همراه با یادداشت و رمزگذاری شخصی</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-rose">${renderIconSafe('lessons', { size: 22 })}</div>
            <span class="metro-kicker rose">آرشیو شخصی</span>
          </div>
          <div>
            <div class="metro-title">نکات طلایی و هایلایت‌ها</div>
            <div class="metro-sub">دسترسی سریع به تمام یادداشت‌های بالینی در هنگام مطالعه</div>
          </div>
        `
      ]
    }),

    // ۱۵) کاشی عریض ۲×۱: سرواژه‌ساز هوشمند (Acronym & Mnemonic Generator)
    buildLiveTileMarkup({
      id: 'tileMnemonic',
      sizeCls: 'metro-wide',
      tone: 'emerald',
      idx: 14,
      action: 'mnemonic',
      dir: 'up',
      footerHint: 'تایپ صوتی + AI',
      faces: [
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-emerald">${renderIconSafe('mnemonic', { size: 22 })}</div>
            <span class="metro-kicker emerald">حافظه‌یار هوشمند</span>
          </div>
          <div>
            <div class="metro-title">سرواژه‌ساز هوشمند</div>
            <div class="metro-sub">تبدیل مراحل بالینی به سرواژه و جمله یادآور فارسی و انگلیسی با تایپ صوتی</div>
          </div>
        `,
        `
          <div class="metro-head-row">
            <div class="metro-icon-badge tone-accent">${renderIconSafe('mnemonic', { size: 22 })}</div>
            <span class="metro-kicker accent">ضدتکرار هوشمند</span>
          </div>
          <div>
            <div class="metro-title">تولید مجدد با ایده‌های تازه</div>
            <div class="metro-sub">ذخیره مستقیم در یادداشت تست‌ها و خلاصه‌های بالینی نرم‌افزار</div>
          </div>
        `
      ]
    })
  ];

  $('#view-home').innerHTML = `
    <div class="hero-editorial fluent-hero-panel">
      <div class="hero-editorial-body">
        <div>
          <div class="hero-meta-strip tabular-nums">
            <span class="hero-meta-streak">
              ${renderIconSafe('streak', { size: 16 })}
              ${faNum(u?.streak || 1)} روز پیوسته
            </span>
            <span class="hero-meta-sep" aria-hidden="true">·</span>
            <span>${faNum(m.daysLeft)} روز تا آزمون دوره ۵۴</span>
            <span class="hero-meta-sep" aria-hidden="true">·</span>
            <span class="hero-meta-strong">${faNum(state.bankStats.totalQuestions)} تست فعال</span>
          </div>

          <div class="hero-main-row" style="margin-top:10px;">
            <div>
              <h1 class="hero-heading">${u ? `دکتر ${esc(u.name)}، جلسه مطالعه امروز آماده است` : 'دستیار هوشمند آزمون دستیاری دوره ۵۴'}</h1>
              <p class="hero-desc">${m.totalAnswered
                ? `دقت کل شما ${faNum(m.accuracy)}٪ در ${faNum(m.totalAnswered)} تست پاسخ‌داده‌شده است. با مرور هوشمند FSRS نقاط ضعف را تثبیت کنید.`
                : 'مطالعه عمیق منابع دوره ۵۴ همراه با پاسخنامه تشریحی رفرنس‌دار، هایلایت چهاررنگ، کپسول‌های میکرومبحثی و کاشی‌های زنده مترو.'}</p>
            </div>
            <div class="score-ring-wrap" title="تراز تخمینی از ۶۰۰">
              <svg class="score-ring-svg" viewBox="0 0 80 80">
                <defs>
                  <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stop-color="#0d5c91"/>
                    <stop offset="100%" stop-color="#047857"/>
                  </linearGradient>
                </defs>
                <circle class="ring-track" cx="40" cy="40" r="34"></circle>
                <circle class="ring-fill" cx="40" cy="40" r="34" stroke-dasharray="${ringCircumference}" stroke-dashoffset="${dashOffset}"></circle>
              </svg>
              <div class="ring-center">
                <span class="ring-val">${faNum(m.estimatedScore600)}</span>
                <span class="ring-max">از ۶۰۰</span>
              </div>
            </div>
          </div>
        </div>

        <div class="hero-actions">
          <button type="button" class="btn btn-primary" id="heroStartSmartBtn" data-home-action="smart-start">
            ${renderIconSafe('bolt', { size: 19 })}
            شروع ۲۰ تست هوشمند
          </button>
          <button type="button" class="btn btn-ghost" id="heroRandomSampleBtn" data-home-action="random-sample">
            ${renderIconSafe('shuffle', { size: 19 })}
            نمونه رندوم رایگان
          </button>
        </div>
      </div>

      <div class="hero-visual-slot lineart-art-frame has-3d-slot" data-3d-icon="hero-helix" data-3d-tone="accent" data-3d-hero="1">
        <div class="visual-fallback-icon">${renderIconSafe('brand-ecg', { size: 46 })}</div>
        <img src="/assets/visuals/lineart-hero.jpg" alt="تصویرسازی خطی پزشکی گوشی، نوار قلب و کتاب بالینی رزیدنت‌پرو ۵۴" referrerpolicy="no-referrer" />
      </div>
    </div>

    ${u?.isAdmin ? `
    <div class="metro-tile metro-full metro-tone-emerald" role="button" tabindex="0" style="margin-bottom:14px;" id="homeAdminTile" data-home-action="admin">
      <div class="tile-row-flex">
        <div style="display:flex;align-items:center;gap:12px;">
          <div class="metro-icon-badge tone-emerald" style="margin:0;">
            ${renderIconSafe('admin', { size: 22 })}
          </div>
          <div>
            <div class="metro-title" style="color:var(--emerald-text);">پنل فرماندهی مدیریت (ادمین)</div>
            <div class="metro-sub">ایمپورت ۵۰۰۰+ تست، برچسب‌گذاری چنددوره سرفصل، تولید درسنامه AI و مدیریت کاربران</div>
          </div>
        </div>
        <span class="material-symbols-rounded tile-chevron" style="color:var(--emerald-text);">chevron_left</span>
      </div>
    </div>` : ''}

    <div class="section-head" style="margin-top:6px;">
      <h2>${renderIconSafe('home', { size: 20 })}میز کار زنده مترو · ابزارهای مطالعه و آزمون</h2>
      <button type="button" class="section-link" id="homeRandomSampleBtn" data-home-action="random-sample">تست با هایلایت رنگی</button>
    </div>

    <div class="metro-grid">
      ${metroTiles.join('')}
    </div>

    ${!u?.isVip ? `
    <div class="metro-tile metro-full metro-tone-amber" role="button" tabindex="0" style="margin-bottom:16px;" id="homeVipBanner" data-home-action="vip">
      <div class="tile-row-flex">
        <div style="display:flex;align-items:center;gap:12px;">
          <div class="metro-icon-badge tone-amber" style="margin:0;">${renderIconSafe('crown', { size: 22 })}</div>
          <div>
            <div class="metro-title" style="color:var(--accent);">پکیج جامع VIP دوره ۵۴</div>
            <div class="metro-sub">دسترسی نامحدود به پاسخ‌های تشریحی رفرنس‌دار، درسنامه‌های ویژه و آزمون‌های مرحله‌ای</div>
          </div>
        </div>
        <span class="btn btn-primary" style="padding:8px 14px;min-height:40px;font-size:0.78rem;flex-shrink:0;">مشاهده پلن‌ها</span>
      </div>
    </div>` : ''}

    <div class="section-head">
      <h2>${renderIconSafe('specialties', { size: 20 })}۱۷ درس آزمون دستیاری (دوره ۵۴)</h2>
      <span style="font-size:0.74rem;color:var(--text-muted);" class="tabular-nums">${faNum(state.bankStats.totalQuestions)} تست فعال</span>
    </div>

    <div class="chip-scroll">
      <button type="button" class="filter-chip ${state.subjectFilterMode === 'all' ? 'active' : ''}" data-sfilter="all">همه ۱۷ درس</button>
      <button type="button" class="filter-chip ${state.subjectFilterMode === 'top5' ? 'active' : ''}" data-sfilter="top5">۵ درس پرضریب (۶۱.۵٪)</button>
      <button type="button" class="filter-chip ${state.subjectFilterMode === 'c54' ? 'active' : ''}" data-sfilter="c54">تغییرات جدید ۵۴</button>
    </div>

    <div class="subject-grid" id="homeSubjectGrid">
      ${renderHomeSubjectsHtml()}
    </div>
  `;

  const heroImg = $('#view-home .hero-visual-slot img');
  if (heroImg) {
    heroImg.addEventListener('error', () => { heroImg.style.display = 'none'; }, { once: true });
    if (heroImg.complete && heroImg.naturalWidth === 0) heroImg.style.display = 'none';
  }
  bindHomeDelegation();
  LiveTileEngine.sync();
  window.Medical3D?.mountHomeSlots($('#view-home'));
}

function openNationalExamSheet() {
  openSheet('شبیه‌ساز آزمون کشوری دوره ۵۴', `
    <p style="font-size:0.8rem;color:var(--text-secondary);line-height:1.7;margin-bottom:14px;">
      سوالات به‌صورت <strong>وزنی و متناسب با بودجه‌بندی واقعی ۱۷ درس دستیاری</strong> از سرور انتخاب می‌شوند. پاسخ‌نامه در پایان آزمون به‌صورت یکجا با نمره منفی (+۳ / -۱) تصحیح می‌شود.
    </p>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;">
      <button class="btn btn-primary" data-exam-cnt="20">آزمون سریع ۲۰ سوال</button>
      <button class="btn btn-primary" data-exam-cnt="50">آزمون جامع ۵۰ سوال</button>
      <button class="btn btn-emerald" data-exam-cnt="100">شبیه‌ساز ۱۰۰ سوال</button>
      <button class="btn btn-gold" data-exam-cnt="200">آزمون کامل ۲۰۰ سوال</button>
    </div>
  `);
  $$('[data-exam-cnt]').forEach(btn => btn.addEventListener('click', () => {
    const cnt = Number(btn.dataset.examCnt);
    closeSheet();
    launchQuizFromServer({ mode: 'exam', source: 'national', count: cnt, title: `شبیه‌ساز کشوری (${faNum(cnt)} سوال)` });
  }));
}

function openSubjectActionSheet(subjectId) {
  const s = state.subjects.find(x => x.id === subjectId);
  if (!s) return;
  const tone = getSubjectToneSafe(s.id);

  openSheet(s.name, `
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px;">
      <div class="tile-icon-box tone-${tone}" style="margin:0;">
        ${renderSubjectIconSafe(s.id, { size: 23 })}
      </div>
      <div>
        <div style="font-weight:800;font-size:0.95rem;">${esc(s.name)} (سهم آزمون: ${faNum(s.count)} سوال)</div>
        <div style="font-size:0.74rem;color:var(--text-secondary);margin-top:2px;">منبع ۵۴: ${esc(s.ref)}</div>
      </div>
    </div>
    <div style="display:grid;gap:9px;">
      <button class="btn btn-primary btn-full" id="sheetGoQuiz">
        ${renderIconSafe('quiz', { size: 19 })}
        شروع ۲۰ تست آموزشی ${esc(s.name)} (${faNum(s.availableQuestions)} موجود)
      </button>
      <button class="btn btn-emerald btn-full" id="sheetGoLessons">
        ${renderIconSafe('lessons', { size: 19 })}
        مطالعه درسنامه‌های ${esc(s.name)} (${faNum(s.availableLessons)} مبحث)
      </button>
      <button class="btn btn-ghost btn-full" id="sheetGoExam">
        ${renderIconSafe('exam-sim', { size: 19 })}
        آزمون زمان‌دار ${esc(s.name)} (۲۰ سوال | +۳ / -۱)
      </button>
    </div>
  `);

  $('#sheetGoQuiz').addEventListener('click', () => {
    closeSheet();
    if (!s.availableQuestions) return showToast('هنوز تستی برای این درس ثبت نشده است.');
    launchQuizFromServer({ mode: 'study', source: 'subject', subjectId, count: 20, title: `بانک تست ${s.name}` });
  });
  $('#sheetGoLessons').addEventListener('click', () => {
    closeSheet();
    state.lessonSubjectFilter = subjectId;
    navigate('lessons');
  });
  $('#sheetGoExam').addEventListener('click', () => {
    closeSheet();
    if (!s.availableQuestions) return showToast('هنوز تستی برای این درس ثبت نشده است.');
    launchQuizFromServer({ mode: 'exam', source: 'subject', subjectId, count: 20, title: `آزمون مبحثی ${s.name}` });
  });
}

// ================= ویو ۲ و ۳: درسنامه‌ها و خواننده بالینی =================
function renderLessons() {
  const filtered = state.lessonSubjectFilter === 'all'
    ? state.lessons
    : state.lessons.filter(l => l.subjectId === state.lessonSubjectFilter);
  const usedSubjectIds = new Set(state.lessons.map(l => l.subjectId));

  $('#view-lessons').innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;">
      <button type="button" class="btn btn-emerald" style="font-size:0.76rem;padding:10px 8px;" id="lessonsRandomFreeBtn">
        ${renderIconSafe('shuffle', { size: 18 })}
        درسنامه تصادفی رایگان
      </button>
      <button type="button" class="btn btn-primary" style="font-size:0.76rem;padding:10px 8px;" id="lessonsOpenCapsulesBtn">
        ${renderIconSafe('capsules', { size: 18 })}
        کپسول میکرومبحثی
      </button>
    </div>

    <div class="tile tile-wide" role="button" tabindex="0" style="margin-bottom:12px;padding:12px 14px;" id="lessonsOpenMindmapsBtn">
      <div class="tile-row-flex">
        <div style="display:flex;align-items:center;gap:12px;">
          <div class="tile-icon-box tone-accent" style="margin:0;">
            ${renderIconSafe('mindmaps', { size: 22 })}
          </div>
          <div>
            <div class="tile-title" style="font-size:0.88rem;">مدومایند — مایندمپ‌های بالینی + کوییز پره‌مایندمپ</div>
            <div class="tile-sub">مرور تصویری سریع الگوریتم‌های پره‌انترنی و دستیاری</div>
          </div>
        </div>
        <span class="material-symbols-rounded tile-chevron" style="color:var(--text-muted);">chevron_left</span>
      </div>
    </div>

    <div class="chip-scroll">
      <button class="filter-chip ${state.lessonSubjectFilter === 'all' ? 'active' : ''}" data-lfilter="all">همه درسنامه‌ها (${faNum(state.lessons.length)})</button>
      ${state.subjects.filter(s => usedSubjectIds.has(s.id)).map(s => `
        <button class="filter-chip ${state.lessonSubjectFilter === s.id ? 'active' : ''}" data-lfilter="${esc(s.id)}">${esc(s.name)}</button>
      `).join('')}
    </div>

    ${filtered.length ? `<div class="cards-responsive-grid">${filtered.map(l => {
      const sub = state.subjects.find(s => s.id === l.subjectId);
      return `
        <div class="lesson-card" role="button" tabindex="0" data-open-lesson="${esc(l.id)}">
          <div class="lesson-meta-row">
            <span class="tag tag-accent">${esc(sub?.name || l.subjectId)}</span>
            <span class="tag tag-violet">${esc(l.subtopic)}</span>
            ${l.cycle54Update ? '<span class="tag tag-amber">آپدیت دوره ۵۴</span>' : ''}
            ${l.isVip ? `<span class="tag tag-vip">${l.locked ? 'ویژه VIP' : 'VIP باز شده'}</span>` : '<span class="tag tag-free">رایگان</span>'}
          </div>
          <div class="lesson-title">${esc(l.title)}</div>
          <div class="lesson-summary">${esc(l.summary)}</div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-top:10px;font-size:0.72rem;color:var(--text-muted);" class="tabular-nums">
            <span>${esc(l.reference)}</span>
            <span>${faNum(l.readMinutes || 5)} دقیقه مطالعه</span>
          </div>
        </div>
      `;
    }).join('')}</div>` : `<div class="empty-state"><span class="material-symbols-rounded">menu_book</span><p>درسنامه‌ای یافت نشد.</p></div>`}
  `;

  $('#lessonsRandomFreeBtn')?.addEventListener('click', () => { if (typeof openRandomFreeLesson === 'function') openRandomFreeLesson(); });
  $('#lessonsOpenCapsulesBtn')?.addEventListener('click', () => navigate('capsules'));
  $('#lessonsOpenMindmapsBtn')?.addEventListener('click', () => navigate('mindmaps'));

  $$('[data-lfilter]').forEach(btn => btn.addEventListener('click', () => {
    state.lessonSubjectFilter = btn.dataset.lfilter;
    renderLessons();
  }));

  $$('[data-open-lesson]').forEach(card => card.addEventListener('click', () => openLessonDetail(card.dataset.openLesson)));
}

async function openLessonDetail(lessonId) {
  const preview = state.lessons.find(x => x.id === lessonId);
  if (preview?.locked) {
    showToast('این درسنامه ویژه کاربران اشتراک VIP است.', 'info');
    return openVipStoreSheet();
  }
  state.activeLessonId = lessonId;
  state.activeLessonData = null;
  navigate('lesson-reader');

  try {
    const res = await api(`/api/lessons/${encodeURIComponent(lessonId)}`);
    state.activeLessonData = res.lesson;
    state.activeLessonHighlights = state.user ? (res.highlights || []) : (state.guestProgress.highlights?.[lessonId] || []);
    idbHelper.putLesson(res.lesson);
    if (typeof trackStudyTimeSilent === 'function') trackStudyTimeSilent(res.lesson.subjectId, 90);
    renderLessonReader();
  } catch (err) {
    if (err.status === 403 && err.data?.vipRequired) {
      navigate('lessons', { pushHistory: false });
      return openVipStoreSheet();
    }
    // فال‌بک آفلاین از IndexedDB
    const offline = await idbHelper.getLesson(lessonId);
    if (offline) {
      state.activeLessonData = offline;
      state.activeLessonHighlights = state.guestProgress.highlights?.[lessonId] || [];
      showToast('درسنامه از حافظه آفلاین بارگذاری شد.');
      renderLessonReader();
    } else {
      showToast(err.message, 'error');
      navigate('lessons', { pushHistory: false });
    }
  }
}

function renderLessonReader() {
  const container = $('#view-lesson-reader');
  const l = state.activeLessonData;
  if (!l) {
    container.innerHTML = `<div class="study-reading-wrap">${renderSkeletonGrid(2, { withChart: true })}</div>`;
    return;
  }
  const sub = state.subjects.find(s => s.id === l.subjectId);
  const highlights = state.activeLessonHighlights || [];

  container.innerHTML = `
    <div class="study-reading-wrap">
      ${renderStudyUtilityBar()}

      <div class="reader-box">
        <div class="lesson-meta-row">
          <span class="tag tag-accent">${esc(sub?.name || l.subjectId)}</span>
          <span class="tag tag-violet">${esc(l.subtopic)}</span>
          ${l.cycle54Update ? '<span class="tag tag-amber">تغییر جدید دوره ۵۴</span>' : ''}
        </div>
        <h2 style="font-size:1.15rem;font-weight:900;line-height:1.5;margin-bottom:6px;text-wrap:balance;">${esc(l.title)}</h2>
        <div style="font-size:0.78rem;color:var(--text-secondary);margin-bottom:14px;">منبع مرجع: ${esc(l.reference)}</div>

        ${l.firstStep ? `
        <div class="clinical-callout callout-first">
          <div class="callout-title" style="color:var(--accent);"><span class="material-symbols-rounded" style="font-size:18px;">bolt</span>اولین اقدام تشخیصی / اورژانسی</div>
          <div class="callout-text selectable-text">${esc(l.firstStep)}</div>
        </div>` : ''}

        ${l.bestTreatment ? `
        <div class="clinical-callout callout-treat">
          <div class="callout-title" style="color:var(--emerald-text);"><span class="material-symbols-rounded" style="font-size:18px;">healing</span>بهترین درمان (Gold Standard)</div>
          <div class="callout-text selectable-text">${esc(l.bestTreatment)}</div>
        </div>` : ''}

        ${l.trap ? `
        <div class="clinical-callout callout-trap">
          <div class="callout-title" style="color:var(--rose-text);"><span class="material-symbols-rounded" style="font-size:18px;">warning</span>تله طراح سوال دستیاری</div>
          <div class="callout-text selectable-text">${esc(l.trap)}</div>
        </div>` : ''}
      </div>

      <div class="reader-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
          <div style="font-weight:800;font-size:0.92rem;display:flex;align-items:center;gap:6px;">
            <span class="material-symbols-rounded" style="color:var(--amber-text);font-size:20px;">star</span>
            نکات طلایی (High-Yield Pearls)
          </div>
          <span style="font-size:0.72rem;color:var(--text-muted);">برای هایلایت روی هر نکته کلیک کنید</span>
        </div>
        ${(l.pearls || []).map((p, idx) => `
          <div class="pearl-item ${highlights.includes(idx) ? 'highlighted' : ''}" data-pearl-idx="${idx}">
            <span class="pearl-bullet">◆</span>
            <span class="selectable-text">${esc(p)}</span>
          </div>
        `).join('')}
      </div>

      ${l.ddxTable ? `
      <div class="reader-box">
        <div style="font-weight:800;font-size:0.92rem;margin-bottom:10px;display:flex;align-items:center;gap:6px;">
          <span class="material-symbols-rounded" style="color:var(--accent);font-size:20px;">table_chart</span>
          جدول تشخیص افتراقی (DDx)
        </div>
        <div class="ddx-wrap">
          <table class="ddx-table">
            <thead><tr>${l.ddxTable.headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
            <tbody>${l.ddxTable.rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
          </table>
        </div>
      </div>` : ''}

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px;">
        <button class="btn btn-primary" id="readerPracticeBtn">
          <span class="material-symbols-rounded">quiz</span>
          تست‌های این مبحث
        </button>
        <button class="btn btn-ghost" id="readerAiBtn">
          <span class="material-symbols-rounded" style="color:var(--violet-text);">auto_awesome</span>
          سوال از استاد AI
        </button>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:9px;">
        <button class="btn btn-emerald" id="readerAiGenBtn">
          <span class="material-symbols-rounded">psychology</span>
          تست هوشمند کنکوری
        </button>
        <button class="btn btn-ghost" id="readerMnemonicBtn">
          <span class="med-ico-slot" data-med-icon="mnemonic" data-med-size="18">${renderIconSafe('mnemonic', { size: 18 })}</span>
          سرواژه‌ساز از نکات
        </button>
      </div>
    </div>
  `;

  bindStudyUtilityBar(container);

  $$('[data-pearl-idx]').forEach(el => {
    el.addEventListener('click', async () => {
      const idx = Number(el.dataset.pearlIdx);
      el.classList.toggle('highlighted');
      if (state.user) {
        try {
          const res = await api('/api/progress/highlight', { method: 'POST', body: JSON.stringify({ lessonId: l.id, pearlIndex: idx }) });
          state.activeLessonHighlights = res.highlights;
        } catch {}
      } else {
        const arr = state.guestProgress.highlights[l.id] || [];
        const i = arr.indexOf(idx);
        if (i >= 0) arr.splice(i, 1); else arr.push(idx);
        state.guestProgress.highlights[l.id] = arr;
        state.activeLessonHighlights = arr;
        saveGuestProgress();
      }
    });
  });

  $('#readerPracticeBtn')?.addEventListener('click', () => {
    launchQuizFromServer({ mode: 'study', source: 'lesson', lessonId: l.id, count: 15, title: `تست‌های ${l.subtopic}` });
  });
  $('#readerAiBtn')?.addEventListener('click', () => openAiTutorSheet({ lessonId: l.id, contextTitle: l.title }));
  $('#readerAiGenBtn')?.addEventListener('click', () => {
    if (typeof openAiGeneratorForLesson === 'function') openAiGeneratorForLesson(l.id);
    else navigate('ai-generator');
  });
  $('#readerMnemonicBtn')?.addEventListener('click', () => {
    if (typeof openMnemonicModal !== 'function') return;
    const pearls = Array.isArray(l.pearls) ? l.pearls.slice(0, 6) : [];
    const prefillText = pearls.length >= 2
      ? pearls.map((p, idx) => `${faNum(idx + 1)}. ${p}`).join('\n')
      : '';
    openMnemonicModal({
      lessonId: l.id,
      contextTitle: `خلاصه درسنامه: ${l.title}`,
      prefillText
    });
  });
}

// ================= ویو ۴: مرکز تست با صفحه‌بندی و جستجو (مناسب ۵۰۰۰+ سوال) =================
let quizSearchTimer = null;
let quizHubReqId = 0;

async function fetchQuizHubPage() {
  const reqId = ++quizHubReqId;
  const qh = state.quizHub;
  qh.loading = true;
  renderQuizHubListOnly();
  try {
    const params = new URLSearchParams({
      page: String(qh.page),
      limit: String(qh.limit),
      subjectId: qh.subjectId,
      statusFilter: qh.statusFilter
    });
    if (qh.search.trim()) params.set('search', qh.search.trim());
    if (qh.cycle54) params.set('cycle54', 'true');
    const res = await api(`/api/questions?${params.toString()}`);
    if (reqId !== quizHubReqId) return;
    qh.items = res.items || [];
    qh.pagination = res.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 };
  } catch (err) {
    if (reqId !== quizHubReqId) return;
    showToast(err.message, 'error');
  } finally {
    if (reqId === quizHubReqId) {
      qh.loading = false;
      renderQuizHubListOnly();
    }
  }
}

function renderQuizHub() {
  const m = getMetrics();
  const qh = state.quizHub;

  $('#view-quiz-hub').innerHTML = `
    <div class="tile tile-wide hero-tile" style="margin-bottom:14px;" id="hubStartExam">
      <div class="tile-row-flex">
        <div>
          <div class="hero-kicker">
            ${renderIconSafe('exam-sim', { size: 16 })}
            تایمر کشوری · نمره منفی (+۳ / -۱) · تخمین رتبه
          </div>
          <div class="tile-title" style="font-size:1.05rem;">شبیه‌ساز آزمون کشوری دوره ۵۴</div>
          <div class="tile-sub">انتخاب وزنی ۲۰ تا ۲۰۰ سوال از بانک ${faNum(state.bankStats.totalQuestions)} تستی با کارنامه تحلیلی</div>
        </div>
        <button type="button" class="btn btn-primary" style="min-height:42px;padding:9px 16px;">
          ${renderIconSafe('play', { size: 18 })}
          شروع آزمون
        </button>
      </div>
    </div>

    <div class="bento-grid" style="margin-bottom:14px;">
      <div class="tile" role="button" tabindex="0" id="hubOpenBuilder">
        <div class="tile-head-row">
          <div class="tile-icon-box tone-violet">${renderIconSafe('builder', { size: 22 })}</div>
          <span class="tile-kicker violet">۳ مود هوشمند</span>
        </div>
        <div class="tile-title">آزمون‌ساز هوشمند</div>
        <div class="tile-sub">درسمحور، مبحث‌محور و مروری شخصی‌سازی‌شده</div>
      </div>

      <div class="tile" role="button" tabindex="0" id="hubOpenStages">
        <div class="tile-head-row">
          <div class="tile-icon-box tone-amber">${renderIconSafe('stages', { size: 22 })}</div>
          <span class="tile-kicker amber tabular-nums">۲۱ / ۱۶ مرحله</span>
        </div>
        <div class="tile-title">آزمون‌های تالیفی</div>
        <div class="tile-sub">برنامه مبحثی دستیاری و پره‌انترنی</div>
      </div>

      <div class="tile" role="button" tabindex="0" id="hubStartStudy">
        <div class="tile-head-row">
          <div class="tile-icon-box tone-accent">${renderIconSafe('shuffle', { size: 22 })}</div>
          <span class="tile-kicker accent">رایگان</span>
        </div>
        <div class="tile-title">نمونه رندوم رایگان</div>
        <div class="tile-sub">مشاهده یک پاسخ تشریحی کامل با هایلایت ۴رنگ</div>
      </div>

      <div class="tile" role="button" tabindex="0" id="hubStartMistakes">
        <div class="tile-head-row">
          <div class="tile-icon-box tone-rose">${renderIconSafe('review-boxes', { size: 22 })}</div>
          <span class="tile-kicker rose tabular-nums">${faNum(m.wrongCount + (m.blankCount || 0) + m.doubtfulCount)} تست</span>
        </div>
        <div class="tile-title">باکس‌های مرور هوشمند</div>
        <div class="tile-sub">تست‌های اشتباه، سفید، دشوار و بوکمارک‌ها</div>
      </div>
    </div>

    <div class="section-head">
      <h2>${renderIconSafe('search', { size: 20 })}کاوشگر بانک سوالات</h2>
    </div>

    <div class="search-bar-row">
      <input id="hubSearchInput" class="form-input" placeholder="جستجو در متن سوال، مبحث، رفرنس یا سال..." value="${esc(qh.search)}" />
    </div>

    <div class="chip-scroll">
      <button class="filter-chip ${qh.subjectId === 'all' ? 'active' : ''}" data-qsub="all">همه دروس (${faNum(state.bankStats.totalQuestions)})</button>
      ${state.subjects.filter(s => s.availableQuestions > 0).map(s => `
        <button class="filter-chip ${qh.subjectId === s.id ? 'active' : ''}" data-qsub="${esc(s.id)}">${esc(s.name)} (${faNum(s.availableQuestions)})</button>
      `).join('')}
    </div>

    <div class="chip-scroll">
      <button class="filter-chip ${qh.statusFilter === 'all' ? 'active' : ''}" data-qst="all">همه وضعیت‌ها</button>
      ${state.user ? `
        <button class="filter-chip ${qh.statusFilter === 'unsolved' ? 'active' : ''}" data-qst="unsolved">حل‌نشده</button>
        <button class="filter-chip ${qh.statusFilter === 'wrong' ? 'active' : ''}" data-qst="wrong">غلط‌ها</button>
        <button class="filter-chip ${qh.statusFilter === 'doubtful' ? 'active' : ''}" data-qst="doubtful">شک‌دارها</button>
        <button class="filter-chip ${qh.statusFilter === 'bookmarked' ? 'active' : ''}" data-qst="bookmarked">نشان‌شده</button>
      ` : ''}
      <button class="filter-chip ${qh.cycle54 ? 'active' : ''}" id="hubToggleC54">فقط تغییرات ۵۴</button>
    </div>

    <button class="btn btn-primary btn-full" style="margin-bottom:12px;" id="hubRunFilteredBtn">
      <span class="material-symbols-rounded">play_circle</span>
      شروع ۲۰ تست آموزشی از فیلتر فعلی
    </button>

    <div id="quizHubListArea"></div>
  `;

  $('#hubStartExam')?.addEventListener('click', openNationalExamSheet);
  $('#hubOpenBuilder')?.addEventListener('click', () => { if (typeof openSmartExamBuilderSheet === 'function') openSmartExamBuilderSheet(); });
  $('#hubOpenStages')?.addEventListener('click', () => navigate('exam-stages'));
  $('#hubStartStudy')?.addEventListener('click', () => { if (typeof openRandomSampleQuestionSheet === 'function') openRandomSampleQuestionSheet(); });
  $('#hubStartMistakes')?.addEventListener('click', () => navigate('smart-review'));
  $('#hubRunFilteredBtn')?.addEventListener('click', () => {
    launchQuizFromServer({
      mode: 'study',
      source: qh.cycle54 ? 'cycle54' : 'subject',
      subjectId: qh.subjectId,
      onlyUnsolved: qh.statusFilter === 'unsolved',
      count: 20,
      title: qh.subjectId === 'all' ? 'تمرین بانک سوالات' : `تمرین ${state.subjects.find(s => s.id === qh.subjectId)?.name || ''}`
    });
  });

  $('#hubSearchInput')?.addEventListener('input', (e) => {
    qh.search = e.target.value;
    qh.page = 1;
    clearTimeout(quizSearchTimer);
    quizSearchTimer = setTimeout(fetchQuizHubPage, 350);
  });

  $$('[data-qsub]').forEach(btn => btn.addEventListener('click', () => {
    qh.subjectId = btn.dataset.qsub;
    qh.page = 1;
    renderQuizHub();
  }));
  $$('[data-qst]').forEach(btn => btn.addEventListener('click', () => {
    qh.statusFilter = btn.dataset.qst;
    qh.page = 1;
    renderQuizHub();
  }));
  $('#hubToggleC54')?.addEventListener('click', () => {
    qh.cycle54 = !qh.cycle54;
    qh.page = 1;
    renderQuizHub();
  });

  fetchQuizHubPage();
}

function renderQuizHubListOnly() {
  const area = $('#quizHubListArea');
  if (!area) return;
  const qh = state.quizHub;
  if (qh.loading) {
    area.innerHTML = renderSkeletonGrid(4);
    return;
  }
  if (!qh.items.length) {
    area.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">search_off</span><p>سوالی با این فیلتر پیدا نشد.</p></div>`;
    return;
  }

  const startNum = (qh.pagination.page - 1) * qh.pagination.limit;
  area.innerHTML = `
    ${qh.items.map((q, i) => {
      const sub = state.subjects.find(s => s.id === q.subjectId);
      return `
        <div class="lesson-card" role="button" tabindex="0" data-jump-q="${esc(q.id)}" style="padding:13px;">
          <div class="lesson-meta-row">
            <span class="tag tag-accent">${esc(sub?.name || q.subjectId)}</span>
            <span class="tag tag-violet">${esc(q.year)}</span>
            ${q.cycle54Tag ? '<span class="tag tag-amber">دوره ۵۴</span>' : ''}
            ${q.hasImage ? '<span class="tag tag-accent">🖼 تصویردار</span>' : ''}
            ${q.isVip ? `<span class="tag tag-vip">${q.locked ? '🔒 VIP' : '★ VIP'}</span>` : ''}
            ${q.userStatus === 'correct' ? '<span class="tag tag-free">✓ صحیح</span>' : q.userStatus === 'wrong' ? '<span class="tag tag-rose">✕ غلط</span>' : ''}
          </div>
          <div style="font-size:0.83rem;line-height:1.65;">${faNum(startNum + i + 1)}. ${esc(q.stemPreview)}</div>
        </div>
      `;
    }).join('')}

    <div class="pagination-bar">
      <button class="btn btn-ghost" style="padding:7px 12px;font-size:0.76rem;" id="qhPrevBtn" ${qh.pagination.page <= 1 ? 'disabled' : ''}>قبلی</button>
      <span>صفحه ${faNum(qh.pagination.page)} از ${faNum(qh.pagination.totalPages)} (${faNum(qh.pagination.total)} سوال)</span>
      <button class="btn btn-ghost" style="padding:7px 12px;font-size:0.76rem;" id="qhNextBtn" ${qh.pagination.page >= qh.pagination.totalPages ? 'disabled' : ''}>بعدی</button>
    </div>
  `;

  $$('[data-jump-q]', area).forEach(el => el.addEventListener('click', () => {
    const idx = qh.items.findIndex(x => x.id === el.dataset.jumpQ);
    const ids = qh.items.slice(Math.max(0, idx), Math.max(0, idx) + 20).map(x => x.id);
    launchQuizFromServer({ mode: 'study', source: 'batch', questionIds: ids, title: 'تمرین سوالات انتخابی' });
  }));

  $('#qhPrevBtn', area)?.addEventListener('click', () => { qh.page = Math.max(1, qh.page - 1); fetchQuizHubPage(); $('#appBody').scrollTop = 260; });
  $('#qhNextBtn', area)?.addEventListener('click', () => { qh.page = Math.min(qh.pagination.totalPages, qh.page + 1); fetchQuizHubPage(); $('#appBody').scrollTop = 260; });
}

// ================= موتور اجرای آزمون و تست (ویو ۵) =================
async function launchQuizFromServer(payload) {
  try {
    showToast('در حال آماده‌سازی سوالات...');
    const session = await api('/api/quiz/generate', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    clearInterval(state.quizTimerInterval);
    state.quiz = {
      sessionId: session.sessionId,
      mode: session.mode,
      title: session.title,
      stageMeta: session.stageMeta || null,
      questions: session.questions,
      index: 0,
      answers: {},       // qId -> selectedIndex
      solutions: {},     // qId -> { isCorrect, correctIndex, locked, explanation, trapNote, reference, rated }
      struck: {},        // qId -> Set
      startedAt: Date.now(),
      qStartedAt: Date.now(),
      elapsedSec: 0,
      totalDurationSec: session.totalDurationSec,
      finished: false,
      submitting: false,
      examSummary: null,
      animateNext: true
    };
    navigate('quiz-runner');

    state.quizTimerInterval = setInterval(() => {
      if (!state.quiz || state.quiz.finished) return clearInterval(state.quizTimerInterval);
      state.quiz.elapsedSec++;
      const timerEl = $('#quizTimerText');
      if (timerEl) {
        const sec = state.quiz.mode === 'exam'
          ? Math.max(0, state.quiz.totalDurationSec - state.quiz.elapsedSec)
          : state.quiz.elapsedSec;
        timerEl.textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
        if (state.quiz.mode === 'exam' && sec <= 0) finishQuizSession();
      }
    }, 1000);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderQuizRunner() {
  const qz = state.quiz;
  if (!qz) return navigate('quiz-hub', { pushHistory: false });
  if (qz.finished) return renderQuizSummary();
  if (!Array.isArray(qz.questions) || qz.questions.length === 0) {
    $('#view-quiz-runner').innerHTML = `
      <div class="empty-state">
        <span class="material-symbols-rounded">search_off</span>
        <p>سوالی برای این جلسه آزمون یافت نشد.</p>
        <button type="button" class="btn btn-primary" id="emptyQuizBackBtn" style="margin-top:10px;">بازگشت به مرکز تست</button>
      </div>
    `;
    $('#emptyQuizBackBtn')?.addEventListener('click', () => navigate('quiz-hub', { pushHistory: false }));
    return;
  }
  if (qz.index < 0 || qz.index >= qz.questions.length) qz.index = 0;

  const q = qz.questions[qz.index];
  if (!q) return navigate('quiz-hub', { pushHistory: false });
  const options = Array.isArray(q.options) ? q.options : [];
  const sub = state.subjects.find(s => s.id === q.subjectId);
  const selected = qz.answers[q.id];
  const sol = qz.solutions[q.id];
  const struckSet = qz.struck[q.id] || new Set();
  const letters = ['الف', 'ب', 'ج', 'د'];
  const pct = Math.round(((qz.index + 1) / qz.questions.length) * 100);
  const shouldAnim = qz.animateNext;
  qz.animateNext = false;
  const safeImgUrl = sanitizeImageUrl(q.imageUrl);

  const secDisplay = qz.mode === 'exam'
    ? Math.max(0, qz.totalDurationSec - qz.elapsedSec)
    : qz.elapsedSec;
  const mm = String(Math.floor(secDisplay / 60)).padStart(2, '0');
  const ss = String(secDisplay % 60).padStart(2, '0');

  const showSplitSolution = qz.mode === 'study' && Boolean(sol);

  $('#view-quiz-runner').innerHTML = `
    <div class="quiz-topbar">
      <div style="display:flex;align-items:center;gap:12px;">
        <span class="tabular-nums" style="font-size:0.84rem;font-weight:800;color:var(--accent);">سوال ${faNum(qz.index + 1)} از ${faNum(qz.questions.length)}</span>
        <span class="mono-num" style="font-size:0.8rem;font-weight:700;display:flex;align-items:center;gap:4px;color:var(--text-secondary);">
          <span class="material-symbols-rounded" style="font-size:17px;color:${qz.mode === 'exam' ? 'var(--amber)' : 'var(--accent)'};">timer</span>
          <span id="quizTimerText">${mm}:${ss}</span>
        </span>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <button type="button" class="icon-btn small ${q.isDoubtful ? 'admin-glow' : ''}" id="toggleDoubtBtn" title="تگ شک‌دار (ارسال به مرور هوشمند)" aria-label="نشان‌گذاری به‌عنوان شک‌دار">
          <span class="material-symbols-rounded" style="font-size:18px;color:${q.isDoubtful ? 'var(--amber-text)' : ''};">help</span>
        </button>
        <button type="button" class="icon-btn small" id="toggleBookBtn" title="نشان‌کردن تست" aria-label="نشان‌کردن تست">
          <span class="material-symbols-rounded" style="font-size:18px;color:${q.isBookmarked ? 'var(--accent)' : ''};">${q.isBookmarked ? 'bookmark' : 'bookmark_border'}</span>
        </button>
        ${qz.mode === 'exam' ? `<button type="button" class="pill-btn" style="background:var(--rose-soft);color:var(--rose-text);border-color:var(--rose-border);" id="finishExamEarlyBtn" ${qz.submitting ? 'disabled' : ''}>ثبت و پایان</button>` : ''}
      </div>
    </div>

    ${qz.submitError ? `
      <div class="bulk-alert bulk-alert-err" role="alert" style="margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <span>ثبت پاسخنامه انجام نشد: ${esc(qz.submitError)}</span>
        <button type="button" class="btn btn-primary" id="retryFinishExamBtn" style="padding:6px 12px;min-height:36px;font-size:0.78rem;">تلاش مجدد ثبت آزمون</button>
      </div>
    ` : ''}

    ${renderStudyUtilityBar()}

    <div class="quiz-progress-track">
      <div class="quiz-progress-fill" style="width:${pct}%;"></div>
    </div>

    <div class="quiz-split-grid ${showSplitSolution ? 'has-solution' : ''}">
      <div class="quiz-primary-col">
        <div class="question-card ${shouldAnim ? 'anim-enter' : ''}" id="swipeQuestionCard">
          <div class="lesson-meta-row">
            <span class="tag tag-accent">${esc(sub?.name || q.subjectId)}</span>
            <span class="tag tag-violet">${esc(q.subtopic)}</span>
            <span class="tag">${esc(q.year)}</span>
            ${q.cycle54Tag ? '<span class="tag tag-amber">منبع ۵۴</span>' : ''}
          </div>
          <div class="question-stem selectable-text">${esc(q.stem)}</div>
          ${safeImgUrl ? `<img src="${esc(safeImgUrl)}" alt="تصویر بالینی سوال" class="question-clinical-img" referrerpolicy="no-referrer" loading="lazy" />` : ''}
          <div style="font-size:0.72rem;color:var(--text-muted);margin-top:10px;">
            ${qz.mode === 'exam' ? 'کلیک مجدد روی گزینه انتخابی آن را به حالت «نزده» برمی‌گرداند.' : 'برای خط‌زدن گزینه‌های غلط روی آیکون چشم کنار هر گزینه بزنید.'}
          </div>
        </div>

        <div id="optionsList">
          ${options.map((opt, idx) => {
            let cls = '';
            if (struckSet.has(idx) && !sol) cls += ' struck';
            if (qz.mode === 'exam' && selected === idx) {
              cls += ' selected';
            } else if (qz.mode === 'study' && sol) {
              if (idx === sol.correctIndex) cls += ' correct';
              else if (idx === selected) cls += ' wrong';
            }
            return `
              <div class="option-btn ${cls}" data-opt-idx="${idx}">
                <span class="opt-letter">${letters[idx] || faNum(idx + 1)}</span>
                <span class="opt-text">${esc(opt)}</span>
                <button type="button" class="opt-strike-btn" data-strike-idx="${idx}" title="خط زدن گزینه غلط" aria-label="خط زدن گزینه ${letters[idx] || faNum(idx + 1)}">
                  <span class="material-symbols-rounded" style="font-size:18px;">visibility_off</span>
                </button>
              </div>
            `;
          }).join('')}
        </div>

        <div class="quiz-actions-bar">
          <button type="button" class="btn btn-ghost" style="flex:1;" id="prevQBtn" ${(qz.index === 0 || qz.submitting) ? 'disabled' : ''}>
            <span class="material-symbols-rounded">arrow_forward</span>
            قبلی
          </button>
          <button type="button" class="btn btn-primary" style="flex:2;" id="nextQBtn" ${qz.submitting ? 'disabled' : ''}>
            ${qz.index === qz.questions.length - 1 ? (qz.mode === 'exam' ? 'تصحیح و کارنامه نهایی' : 'پایان و مشاهده کارنامه') : 'سوال بعدی'}
            <span class="material-symbols-rounded">arrow_back</span>
          </button>
        </div>
      </div>

      ${showSplitSolution ? `
      <div class="quiz-explanation-col">
        <div class="reader-box" style="margin-bottom:0;">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid var(--border-subtle);">
            <span style="font-size:0.82rem;font-weight:800;color:${selected === sol.correctIndex ? 'var(--emerald-text)' : 'var(--rose-text)'};">
              ${selected === undefined ? `پاسخ صحیح: گزینه ${letters[sol.correctIndex] || faNum((sol.correctIndex || 0) + 1)}` : selected === sol.correctIndex ? '✓ پاسخ صحیح ثبت شد' : `✕ پاسخ صحیح: گزینه ${letters[sol.correctIndex] || faNum((sol.correctIndex || 0) + 1)}`}
            </span>
            <span style="font-size:0.74rem;color:var(--text-muted);">${esc(sol.reference || q.reference)}</span>
          </div>

          ${sol.locked ? `
            <div style="padding:14px;border-radius:12px;background:var(--amber-soft);border:1px solid var(--amber-border);margin-bottom:12px;text-align:center;">
              <p style="font-size:0.82rem;line-height:1.7;margin-bottom:10px;color:var(--amber-text);">${esc(sol.explanation)}</p>
              <button type="button" class="btn btn-gold" id="unlockFromQuizBtn" style="padding:8px 16px;min-height:40px;font-size:0.78rem;">باز کردن پاسخ تشریحی (VIP)</button>
            </div>
          ` : `
            ${typeof renderInteractiveExplanationHtml === 'function'
              ? renderInteractiveExplanationHtml(q.id, sol.explanation, sol.explanationHighlights ?? q.explanationHighlights)
              : `<p class="selectable-text" style="font-size:var(--reading-font-size);line-height:1.85;margin-bottom:10px;">${esc(sol.explanation)}</p>`}
            ${sol.trapNote ? `
              <div class="clinical-callout callout-trap" style="margin-bottom:10px;">
                <div class="callout-title" style="color:var(--rose-text);"><span class="material-symbols-rounded" style="font-size:17px;">warning</span>تله طراح سوال</div>
                <div class="callout-text">${esc(sol.trapNote)}</div>
              </div>` : ''}
            ${typeof renderPersonalNoteBoxHtml === 'function'
              ? renderPersonalNoteBoxHtml(q.id, sol.personalNote ?? q.personalNote)
              : ''}
          `}

          ${state.user ? `
            <div style="font-size:0.74rem;color:var(--text-secondary);margin-bottom:5px;font-weight:700;">تنظیم فاصله مرور هوشمند (FSRS):</div>
            <div class="fsrs-bar">
              <button type="button" class="fsrs-btn again ${sol.rated === 'again' ? 'picked' : ''}" data-fsrs-rate="again">دوباره (۱۲ ساعت)</button>
              <button type="button" class="fsrs-btn hard ${sol.rated === 'hard' ? 'picked' : ''}" data-fsrs-rate="hard">سخت (۱ روز)</button>
              <button type="button" class="fsrs-btn good ${sol.rated === 'good' ? 'picked' : ''}" data-fsrs-rate="good">مسلط (فاصله بیشتر)</button>
            </div>
          ` : ''}

          <button type="button" class="btn btn-ghost btn-full" id="quizAiTutorBtn">
            <span class="material-symbols-rounded" style="color:var(--accent);">auto_awesome</span>
            پرسش از استاد هوشمند بالینی درباره این تست
          </button>
        </div>
      </div>
      ` : ''}
    </div>
  `;

  const runnerEl = $('#view-quiz-runner');
  bindStudyUtilityBar(runnerEl);

  const qImg = $('.question-clinical-img', runnerEl);
  if (qImg) {
    qImg.addEventListener('error', () => { qImg.style.display = 'none'; }, { once: true });
    if (qImg.complete && qImg.naturalWidth === 0) qImg.style.display = 'none';
  }

  $('#retryFinishExamBtn', runnerEl)?.addEventListener('click', () => {
    qz.submitError = null;
    finishQuizSession();
  });

  if (showSplitSolution && !sol.locked) {
    if (typeof bindInteractiveExplanation === 'function') {
      bindInteractiveExplanation(runnerEl, q.id, (hl) => {
        q.explanationHighlights = hl;
        sol.explanationHighlights = hl;
      });
    }
    if (typeof bindPersonalNoteBox === 'function') {
      bindPersonalNoteBox(runnerEl, q.id, (note) => {
        q.personalNote = note;
        sol.personalNote = note;
      });
    }
  }

  $$('[data-strike-idx]', runnerEl).forEach(btn => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const idx = Number(btn.dataset.strikeIdx);
    if (!qz.struck[q.id]) qz.struck[q.id] = new Set();
    if (qz.struck[q.id].has(idx)) qz.struck[q.id].delete(idx);
    else qz.struck[q.id].add(idx);
    renderQuizRunner();
  }));

  $$('[data-opt-idx]', runnerEl).forEach(btn => btn.addEventListener('click', async () => {
    const idx = Number(btn.dataset.optIdx);
    if (qz.mode === 'study') {
      if (qz.solutions[q.id] || qz.submitting) return;
      qz.submitting = true;
      qz.answers[q.id] = idx;
      const spent = Math.max(2, Math.round((Date.now() - qz.qStartedAt) / 1000));
      try {
        const res = await api('/api/quiz/answer', {
          method: 'POST',
          body: JSON.stringify({ questionId: q.id, selectedIndex: idx, timeSpentSec: spent })
        });
        if (state.quiz !== qz) return;
        qz.solutions[q.id] = res;
        if (res.personalNote !== undefined) q.personalNote = res.personalNote;
        if (res.explanationHighlights !== undefined) q.explanationHighlights = res.explanationHighlights;
        if (res.user) state.user = res.user;
        else {
          state.guestProgress.answers[q.id] = { selectedIndex: idx, isCorrect: res.isCorrect, answeredAt: new Date().toISOString() };
          state.guestProgress.fsrs[q.id] = { box: res.isCorrect ? 2 : 1, nextReviewAt: new Date(Date.now() + (res.isCorrect ? 3 : 0.5) * 86400000).toISOString() };
          saveGuestProgress();
        }
      } catch (err) {
        if (state.quiz === qz) delete qz.answers[q.id];
        showToast(err.message, 'error');
      } finally {
        qz.submitting = false;
        if (state.currentView === 'quiz-runner' && state.quiz === qz) {
          renderQuizRunner();
        }
      }
      return;
    }

    // حالت آزمون شبیه‌ساز: ذخیره محلی تا پایان آزمون (بدون ثبت زودهنگام در سرور)
    if (qz.submitting) return;
    if (qz.answers[q.id] === idx) delete qz.answers[q.id];
    else qz.answers[q.id] = idx;
    renderQuizRunner();
  }));

  $$('[data-fsrs-rate]', runnerEl).forEach(btn => btn.addEventListener('click', async () => {
    const rating = btn.dataset.fsrsRate;
    const rateBtns = $$('[data-fsrs-rate]', runnerEl);
    rateBtns.forEach(b => { b.disabled = true; });
    try {
      await api('/api/quiz/rate', { method: 'POST', body: JSON.stringify({ questionId: q.id, rating }) });
      if (state.quiz !== qz) return;
      if (qz.solutions[q.id]) qz.solutions[q.id].rated = rating;
      showToast('زمان مرور بعدی FSRS تنظیم شد.', 'success');
      if (state.currentView === 'quiz-runner') renderQuizRunner();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      rateBtns.forEach(b => { b.disabled = false; });
    }
  }));

  $('#toggleBookBtn', runnerEl)?.addEventListener('click', () => toggleFlag('bookmarks', q));
  $('#toggleDoubtBtn', runnerEl)?.addEventListener('click', () => toggleFlag('doubtful', q));
  $('#finishExamEarlyBtn', runnerEl)?.addEventListener('click', finishQuizSession);
  $('#unlockFromQuizBtn', runnerEl)?.addEventListener('click', openVipStoreSheet);
  $('#quizAiTutorBtn', runnerEl)?.addEventListener('click', () => openAiTutorSheet({ questionId: q.id, contextTitle: `سوال ${sub?.name || ''}` }));

  $('#prevQBtn', runnerEl)?.addEventListener('click', () => {
    if (qz.submitting) return;
    if (qz.index > 0) { qz.index--; qz.qStartedAt = Date.now(); qz.animateNext = true; renderQuizRunner(); }
  });
  $('#nextQBtn', runnerEl)?.addEventListener('click', () => {
    if (qz.submitting) return;
    if (qz.index < qz.questions.length - 1) { qz.index++; qz.qStartedAt = Date.now(); qz.animateNext = true; renderQuizRunner(); }
    else finishQuizSession();
  });

  // سوایپ هوشمند (نادیده گرفتن هنگام انتخاب متن، اسکرول عمودی یا در حال ارسال)
  const card = $('#swipeQuestionCard', runnerEl);
  let touchStartX = 0;
  let touchStartY = 0;
  card?.addEventListener('touchstart', (e) => {
    touchStartX = e.changedTouches[0].clientX;
    touchStartY = e.changedTouches[0].clientY;
  }, { passive: true });
  card?.addEventListener('touchend', (e) => {
    if (qz.submitting) return;
    if (window.getSelection && window.getSelection().toString().trim().length > 0) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 75 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx > 0 && qz.index < qz.questions.length - 1) { qz.index++; qz.qStartedAt = Date.now(); qz.animateNext = true; renderQuizRunner(); }
      else if (dx < 0 && qz.index > 0) { qz.index--; qz.qStartedAt = Date.now(); qz.animateNext = true; renderQuizRunner(); }
    }
  }, { passive: true });
}

async function toggleFlag(type, q) {
  if (state.user) {
    try {
      const res = await api('/api/progress/toggle', { method: 'POST', body: JSON.stringify({ type, questionId: q.id }) });
      if (type === 'bookmarks') q.isBookmarked = res.active;
      else q.isDoubtful = res.active;
      showToast(type === 'doubtful'
        ? (res.active ? 'به صف مرور هوشمند فردا اضافه شد' : 'از شک‌دارها حذف شد')
        : (res.active ? 'تست نشان شد' : 'نشان برداشته شد'));
    } catch (err) {
      showToast(err.message, 'error');
    }
  } else {
    const arr = state.guestProgress[type] || [];
    const i = arr.indexOf(q.id);
    const active = i < 0;
    if (active) arr.push(q.id); else arr.splice(i, 1);
    state.guestProgress[type] = arr;
    if (type === 'bookmarks') q.isBookmarked = active;
    else q.isDoubtful = active;
    saveGuestProgress();
  }
  renderQuizRunner();
}

async function finishQuizSession() {
  clearInterval(state.quizTimerInterval);
  const qz = state.quiz;
  if (!qz || qz.finished || qz.submitting) return;

  if (qz.mode === 'exam') {
    qz.submitting = true;
    qz.submitError = null;
    renderQuizRunner();
    try {
      const res = await api('/api/quiz/submit-exam', {
        method: 'POST',
        body: JSON.stringify({
          questionIds: qz.questions.map(q => q.id),
          answers: qz.answers,
          elapsedSec: qz.elapsedSec,
          stageMeta: qz.stageMeta || null
        })
      });
      if (state.quiz !== qz) return;
      qz.examSummary = res.summary;
      for (const item of res.review || []) {
        qz.solutions[item.id] = item;
        if (!state.user && item.selectedIndex !== null) {
          state.guestProgress.answers[item.id] = { selectedIndex: item.selectedIndex, isCorrect: item.isCorrect, answeredAt: new Date().toISOString() };
        }
      }
      if (!state.user) saveGuestProgress();
      if (res.user) state.user = res.user;
      qz.finished = true;
      qz.submitError = null;
      if (res.summary.pct >= 60) launchConfetti();
      bootstrapApp({ silent: true });
    } catch (err) {
      if (state.quiz === qz) {
        qz.submitError = err.message || 'خطا در ثبت پاسخنامه';
      }
      showToast(err.message || 'خطا در ثبت پاسخنامه', 'error');
    } finally {
      qz.submitting = false;
      if (state.currentView === 'quiz-runner' && state.quiz === qz) {
        renderQuizRunner();
      }
    }
    return;
  }

  // پایان حالت آموزشی
  let correct = 0, wrong = 0, blank = 0;
  for (const q of qz.questions) {
    const sol = qz.solutions[q.id];
    if (!sol) blank++;
    else if (sol.isCorrect) correct++;
    else wrong++;
  }
  const total = qz.questions.length;
  const rawRatio = total ? (correct * 3 - wrong) / (total * 3) : 0;
  const pct = Math.max(0, Math.round(rawRatio * 100));
  const score600 = Math.max(0, Math.round(rawRatio * 600));
  qz.examSummary = { total, correct, wrong, blank, pct, score600 };
  qz.finished = true;
  if (pct >= 60) launchConfetti();
  bootstrapApp({ silent: true });
  renderQuizRunner();
}

function renderQuizSummary() {
  const qz = state.quiz;
  const s = qz.examSummary || { total: qz.questions.length, correct: 0, wrong: 0, blank: qz.questions.length, pct: 0, score600: 0 };
  const estRank = s.score600 >= 480 ? 'زیر ۱۵۰ کشوری (بورد برتر)' : s.score600 >= 380 ? '۱۵۰ تا ۹۰۰ کشوری (قبولی عالی)' : s.score600 >= 280 ? '۹۰۰ تا ۳۵۰۰ کشوری' : 'نیاز به مرور هدفمند FSRS';

  $('#view-quiz-runner').innerHTML = `
    <div class="tile tile-wide hero-tile" style="text-align:center;padding:24px 18px;margin-bottom:14px;">
      <span class="tag tag-amber" style="margin-bottom:8px;">کارنامه هوشمند ${esc(qz.title)}</span>
      <div class="tabular-nums" style="font-size:2.4rem;font-weight:900;line-height:1.1;margin:6px 0;color:var(--text-primary);">${faNum(s.score600)} <span style="font-size:1rem;color:var(--text-muted);">/ ۶۰۰</span></div>
      <div class="tabular-nums" style="font-size:0.88rem;color:var(--emerald-text);font-weight:800;margin-bottom:4px;">درصد با نمره منفی: ${faNum(s.pct)}٪</div>
      <div style="font-size:0.8rem;color:var(--text-secondary);">تخمین جایگاه: ${estRank}</div>
      ${s.xpGained ? `<div class="tabular-nums" style="margin-top:6px;font-size:0.76rem;color:var(--amber-text);font-weight:700;">+${faNum(s.xpGained)} امتیاز XP ثبت شد</div>` : ''}
    </div>

    <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr);">
      <div class="kpi-card" style="text-align:center;"><div class="kpi-lbl">صحیح (+۳)</div><div class="kpi-val" style="color:var(--emerald-text);">${faNum(s.correct)}</div></div>
      <div class="kpi-card" style="text-align:center;"><div class="kpi-lbl">غلط (-۱)</div><div class="kpi-val" style="color:var(--rose-text);">${faNum(s.wrong)}</div></div>
      <div class="kpi-card" style="text-align:center;"><div class="kpi-lbl">نزده (۰)</div><div class="kpi-val" style="color:var(--text-secondary);">${faNum(s.blank)}</div></div>
    </div>

    <div style="display:grid;gap:9px;margin-top:14px;">
      <button class="btn btn-primary btn-full" id="reviewAllAnswersBtn">
        <span class="material-symbols-rounded">fact_check</span>
        مرور پاسخ‌نامه تشریحی این آزمون
      </button>
      <button class="btn btn-ghost btn-full" id="backHomeFromSummary">
        <span class="material-symbols-rounded">home</span>
        بازگشت به داشبورد کاشی‌ها
      </button>
    </div>
  `;

  $('#reviewAllAnswersBtn').addEventListener('click', () => {
    qz.mode = 'study';
    qz.finished = false;
    qz.index = 0;
    qz.animateNext = true;
    renderQuizRunner();
  });
  $('#backHomeFromSummary').addEventListener('click', () => navigate('home', { pushHistory: false }));
}

// ================= ویو ۶: آمار، مرور FSRS و نقشه حرارتی =================
function renderAnalytics() {
  const m = getMetrics();
  const activeSubjects = state.subjects.filter(s => s.availableQuestions > 0);

  $('#view-analytics').innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-lbl">نمره تخمینی فعلی</div>
        <div class="kpi-val" style="color:var(--accent);">${faNum(m.estimatedScore600)} <span style="font-size:0.75rem;color:var(--text-muted);">/ ۶۰۰</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">درصد دقت کل</div>
        <div class="kpi-val" style="color:var(--emerald-text);">${faNum(m.accuracy)}٪</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">تست‌های پاسخ‌داده</div>
        <div class="kpi-val">${faNum(m.totalAnswered)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">صف مرور هوشمند FSRS</div>
        <div class="kpi-val" style="color:var(--amber-text);">${faNum(m.dueReviewCount)}</div>
      </div>
    </div>

    <div class="bento-grid" style="margin-bottom:16px;">
      <div class="tile" role="button" tabindex="0" id="anOpenAssistant">
        <div class="tile-head-row">
          <div class="tile-icon-box tone-accent">${renderIconSafe('assistant', { size: 22 })}</div>
          <span class="tile-kicker accent">۲۷ زمینه</span>
        </div>
        <div class="tile-title">دستیار مطالعه شخصی</div>
        <div class="tile-sub">چارت راداری، جدول ۲۷ شاخص و نقشه راه ۷روزه</div>
      </div>

      <div class="tile" role="button" tabindex="0" id="anOpenDaily">
        <div class="tile-head-row">
          <div class="tile-icon-box tone-amber">${renderIconSafe('daily-report', { size: 22 })}</div>
          <span class="tile-kicker amber">اتوماتیک</span>
        </div>
        <div class="tile-title">گزارش عملکرد روزانه</div>
        <div class="tile-sub">ساعت مطالعه و تعداد تست به تفکیک درس</div>
      </div>

      <div class="tile" role="button" tabindex="0" id="anOpenSmartReview">
        <div class="tile-head-row">
          <div class="tile-icon-box tone-rose">${renderIconSafe('review-boxes', { size: 22 })}</div>
          <span class="tile-kicker rose tabular-nums">${faNum(m.wrongCount + (m.blankCount || 0) + m.dueReviewCount)} کارت</span>
        </div>
        <div class="tile-title">باکس‌های مرور هوشمند</div>
        <div class="tile-sub">اشتباه، سفید (نزده)، دشوار و FSRS</div>
      </div>

      <div class="tile" role="button" tabindex="0" id="anOpenBookmarks">
        <div class="tile-head-row">
          <div class="tile-icon-box tone-violet">${renderIconSafe('bookmarks', { size: 22 })}</div>
          <span class="tile-kicker violet tabular-nums">${faNum(m.bookmarkedCount || 0)} نشان</span>
        </div>
        <div class="tile-title">بوکمارک و یادداشت‌ها</div>
        <div class="tile-sub">تفکیک مبحثی هوشمند + رمزگذاری شخصی</div>
      </div>
    </div>

    <div class="section-head">
      <h2>${renderIconSafe('streak', { size: 20 })}نقشه حرارتی تسلط بر دروس</h2>
    </div>

    <div class="heatmap-grid">
      ${activeSubjects.map(s => {
        const pct = s.solvedQuestions ? Math.round((s.correctQuestions / s.solvedQuestions) * 100) : null;
        const textClr = pct === null ? 'var(--text-muted)' : pct >= 75 ? 'var(--emerald-text)' : pct >= 45 ? 'var(--amber-text)' : 'var(--rose-text)';
        const barClr = pct === null ? 'var(--border-strong)' : pct >= 75 ? 'var(--emerald)' : pct >= 45 ? 'var(--amber)' : 'var(--rose)';
        const status = pct === null ? 'شروع نشده' : pct >= 75 ? 'تسلط بالا' : pct >= 45 ? 'نیاز به تمرین' : 'نقطه ضعف بحرانی';
        return `
          <div class="heat-cell">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="font-size:0.84rem;">${esc(s.name)}</strong>
              <span class="tabular-nums" style="font-size:0.78rem;font-weight:800;color:${textClr};">${pct === null ? '—' : faNum(pct) + '٪'}</span>
            </div>
            <div class="tabular-nums" style="font-size:0.7rem;color:var(--text-muted);margin-top:4px;">${status} (${faNum(s.solvedQuestions)} از ${faNum(s.availableQuestions)})</div>
            <div class="heat-bar"><span style="width:${pct ?? 6}%;background:${barClr};"></span></div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  $('#anOpenAssistant')?.addEventListener('click', () => navigate('study-assistant'));
  $('#anOpenDaily')?.addEventListener('click', () => navigate('daily-report'));
  $('#anOpenSmartReview')?.addEventListener('click', () => navigate('smart-review'));
  $('#anOpenBookmarks')?.addEventListener('click', () => navigate('bookmarks'));
}

// ================= ویو ۷: پروفایل و تنظیمات ظاهر و پویانمایی =================
function renderAppearanceSettingsCard() {
  const sz = state.readerFontSize;
  const activeScale = sz <= 14 ? 'sm' : sz >= 17 ? 'lg' : 'md';
  return `
    <div class="settings-card" id="appearanceSettingsCard">
      <div class="settings-card-head">
        <div class="settings-card-title">
          ${renderIconSafe('builder', { size: 20 })}
          <span>تنظیمات ظاهر، پویانمایی و تجربه مطالعه</span>
        </div>
        <span class="motion-status-text ${state.motionEnabled ? '' : 'is-off'}" data-motion-status="1">
          ${state.motionEnabled ? 'روشن · پویانمایی و کاشی زنده فعال' : 'خاموش · حالت سریع و ثابت'}
        </span>
      </div>

      <div class="settings-row">
        <div class="settings-row-info">
          <div class="settings-row-label">پویانمایی‌ها و کاشی‌های زنده مترو</div>
          <div class="settings-row-desc">فعال یا غیرفعال‌سازی چرخش لایو تایل‌های منوی خانه، موج لمس و جلوه‌های حرکتی کل برنامه</div>
        </div>
        <button
          type="button"
          class="motion-switch"
          id="profMotionToggleBtn"
          role="switch"
          aria-checked="${state.motionEnabled ? 'true' : 'false'}"
          aria-label="تغییر وضعیت پویانمایی‌ها و کاشی‌های زنده"
          data-motion-toggle="1"
        >
          <span class="motion-switch-thumb"></span>
        </button>
      </div>

      <div class="settings-row">
        <div class="settings-row-info">
          <div class="settings-row-label">حالت نمایش و نور صفحه</div>
          <div class="settings-row-desc">انتخاب تم روشن کلینیکال، کاغذی بدون نور آبی یا شبانه کشیک</div>
        </div>
        <div class="theme-seg-control" style="min-width:210px;" role="radiogroup" aria-label="تم نمایش">
          <button type="button" role="radio" aria-checked="${state.theme === 'light' ? 'true' : 'false'}" class="theme-seg-btn ${state.theme === 'light' ? 'active' : ''}" data-set-theme="light">روشن</button>
          <button type="button" role="radio" aria-checked="${state.theme === 'paper' ? 'true' : 'false'}" class="theme-seg-btn ${state.theme === 'paper' ? 'active' : ''}" data-set-theme="paper">کاغذی</button>
          <button type="button" role="radio" aria-checked="${state.theme === 'dark' ? 'true' : 'false'}" class="theme-seg-btn ${state.theme === 'dark' ? 'active' : ''}" data-set-theme="dark">شبانه</button>
        </div>
      </div>

      <div class="settings-row">
        <div class="settings-row-info">
          <div class="settings-row-label">اندازه متن درسنامه و تست</div>
          <div class="settings-row-desc">تنظیم مقیاس فونت پاسخنامه تشریحی و متن سوالات</div>
        </div>
        <div class="font-scale-seg" role="group" aria-label="اندازه فونت">
          <button type="button" class="font-scale-btn ${activeScale === 'sm' ? 'active' : ''}" data-prof-font="14">A-</button>
          <button type="button" class="font-scale-btn ${activeScale === 'md' ? 'active' : ''}" data-prof-font="15.5">A</button>
          <button type="button" class="font-scale-btn ${activeScale === 'lg' ? 'active' : ''}" data-prof-font="18">A+</button>
        </div>
      </div>

      <div class="settings-row">
        <div class="settings-row-info">
          <div class="settings-row-label">بروزرسانی کش آفلاین (PWA)</div>
          <div class="settings-row-desc">پاک‌سازی درسنامه‌های ذخیره‌شده محلی و دریافت آخرین نسخه سرویس‌ورکر</div>
        </div>
        <button type="button" class="util-btn" id="profRefreshCacheBtn">
          ${renderIconSafe('download', { size: 17 })}
          <span>تازه‌سازی کش</span>
        </button>
      </div>
    </div>
  `;
}

function bindAppearanceSettingsCard(rootEl) {
  if (!rootEl) return;
  $('#profMotionToggleBtn', rootEl)?.addEventListener('click', () => {
    applyMotionSetting(!state.motionEnabled);
  });
  $$('[data-set-theme]', rootEl).forEach(btn => {
    btn.addEventListener('click', () => {
      applyTheme(btn.dataset.setTheme);
      showToast(THEME_META[state.theme].toast);
    });
  });
  $$('[data-prof-font]', rootEl).forEach(btn => {
    btn.addEventListener('click', () => {
      applyReadingFontSize(Number(btn.dataset.profFont));
      $$('[data-prof-font]', rootEl).forEach(b => b.classList.toggle('active', b === btn));
      showToast('اندازه متن مطالعه ذخیره شد.', 'success');
    });
  });
  $('#profRefreshCacheBtn', rootEl)?.addEventListener('click', async () => {
    await idbHelper.clearAll();
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
      if (reg) await reg.update().catch(() => {});
    }
    showToast('کش آفلاین درسنامه‌ها تازه‌سازی شد.', 'success');
  });
}

function renderProfile() {
  const u = state.user;
  const view = $('#view-profile');
  if (!u) {
    view.innerHTML = `
      <div class="tile tile-wide hero-tile" style="text-align:center;padding:24px 18px;margin-bottom:14px;">
        <div class="brand-avatar" style="margin:0 auto 12px;width:58px;height:58px;border-radius:18px;">
          ${renderIconSafe('profile', { size: 30 })}
        </div>
        <div style="font-size:1.1rem;font-weight:900;margin-bottom:6px;color:var(--text-primary);">ورود به حساب رزیدنت‌پرو ۵۴</div>
        <div style="font-size:0.8rem;color:var(--text-secondary);margin-bottom:16px;">برای ذخیره ابری پیشرفت FSRS، خرید اشتراک VIP یا باز کردن پنل مدیریت وارد شوید.</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;max-width:360px;margin:0 auto;">
          <button type="button" class="btn btn-primary" id="profOpenLoginBtn">ورود به حساب</button>
          <button type="button" class="btn btn-emerald" id="profOpenRegBtn">ثبت‌نام سریع</button>
        </div>
      </div>

      ${renderAppearanceSettingsCard()}

      <div class="tile tile-wide" role="button" tabindex="0" id="profVipPreview">
        <div class="tile-row-flex">
          <div style="display:flex;align-items:center;gap:12px;">
            <div class="tile-icon-box tone-amber" style="margin:0;">${renderIconSafe('crown', { size: 22 })}</div>
            <div>
              <div class="tile-title" style="color:var(--amber-text);">تعرفه اشتراک‌های VIP دوره ۵۴</div>
              <div class="tile-sub">مشاهده پلن‌ها و پرداخت آنلاین</div>
            </div>
          </div>
          <span class="material-symbols-rounded tile-chevron" style="color:var(--amber-text);">chevron_left</span>
        </div>
      </div>
    `;
    $('#profOpenLoginBtn').addEventListener('click', () => openAuthSheet('login'));
    $('#profOpenRegBtn').addEventListener('click', () => openAuthSheet('register'));
    $('#profVipPreview').addEventListener('click', openVipStoreSheet);
    bindAppearanceSettingsCard(view);
    return;
  }

  view.innerHTML = `
    <div class="tile tile-wide hero-tile" style="margin-bottom:12px;">
      <div class="tile-row-flex">
        <div style="display:flex;align-items:center;gap:12px;">
          <div class="brand-avatar" style="width:52px;height:52px;border-radius:16px;font-size:1.2rem;font-weight:900;">${esc(String(u.name || 'ک').slice(0, 1))}</div>
          <div>
            <div style="font-size:1.02rem;font-weight:900;color:var(--text-primary);">${esc(u.name || 'کاربر')}</div>
            <div class="mono-num" style="font-size:0.8rem;color:var(--text-secondary);">${esc(u.phone)}</div>
            <div style="display:flex;gap:6px;margin-top:6px;">
              ${u.isVip ? `<span class="mini-chip vip">VIP فعال (${faNum(u.vipDaysLeft)} روز)</span>` : '<span class="mini-chip" style="background:var(--bg-surface-2);color:var(--text-secondary);border:1px solid var(--border-subtle);">کاربر عادی</span>'}
              ${u.isAdmin ? '<span class="mini-chip admin">ADMIN</span>' : ''}
            </div>
          </div>
        </div>
        <div style="text-align:center;">
          <div class="tabular-nums" style="font-size:1.25rem;font-weight:900;color:var(--amber-text);">${faNum(u.xp)}</div>
          <div style="font-size:0.68rem;color:var(--text-muted);">امتیاز XP</div>
        </div>
      </div>
    </div>

    ${renderAppearanceSettingsCard()}

    <div style="display:grid;gap:10px;">
      ${u.isAdmin ? `
        <div class="tile tile-holo" role="button" tabindex="0" id="profOpenAdminHub">
          <div class="tile-row-flex">
            <div style="display:flex;align-items:center;gap:11px;">
              <span class="material-symbols-rounded" style="font-size:26px;color:var(--emerald-text);">admin_panel_settings</span>
              <div>
                <div class="tile-title" style="color:var(--emerald-text);">ورود به پنل فرماندهی مدیریت</div>
                <div class="tile-sub">مدیریت بانک سوالات ۵۰۰۰+، درسنامه‌ها، کاربران و تخفیف‌ها</div>
              </div>
            </div>
            <span class="material-symbols-rounded" style="color:var(--emerald-text);">chevron_left</span>
          </div>
        </div>` : `
        <div class="tile" role="button" tabindex="0" id="profUnlockAdminCodeBtn">
          <div class="tile-row-flex">
            <div style="display:flex;align-items:center;gap:11px;">
              <span class="material-symbols-rounded" style="font-size:24px;color:var(--accent);">vpn_key</span>
              <div>
                <div class="tile-title">کد فعال‌سازی دسترسی ادمین</div>
                <div class="tile-sub">مخصوص مدیران و طراحان سوال برای باز کردن پنل مدیریت</div>
              </div>
            </div>
            <span class="material-symbols-rounded" style="color:var(--text-muted);">chevron_left</span>
          </div>
        </div>`}

      <div class="tile" role="button" tabindex="0" id="profVipStoreBtn">
        <div class="tile-row-flex">
          <div style="display:flex;align-items:center;gap:11px;">
            <span class="material-symbols-rounded" style="font-size:24px;color:var(--amber-text);">workspace_premium</span>
            <div>
              <div class="tile-title">${u.isVip ? 'تمدید یا ارتقای اشتراک VIP' : 'خرید اشتراک ویژه (پرداخت درون‌برنامه‌ای)'}</div>
              <div class="tile-sub">درگاه امن شاپرک + پشتیبانی از کد تخفیف</div>
            </div>
          </div>
          <span class="material-symbols-rounded" style="color:var(--text-muted);">chevron_left</span>
        </div>
      </div>

      <button type="button" class="btn btn-danger btn-full" id="profLogoutBtn">
        <span class="material-symbols-rounded">logout</span>
        خروج از حساب کاربری
      </button>
    </div>
  `;

  bindAppearanceSettingsCard(view);
  $('#profOpenAdminHub')?.addEventListener('click', () => navigate('admin'));
  $('#profUnlockAdminCodeBtn')?.addEventListener('click', openAdminUnlockSheet);
  $('#profVipStoreBtn')?.addEventListener('click', openVipStoreSheet);
  $('#profLogoutBtn')?.addEventListener('click', async () => {
    await clearSessionState({ clearOffline: true, navigateHomeIfAdmin: false });
    showToast('از حساب کاربری خارج شدید.');
    bootstrapApp();
  });
}

// ================= احراز هویت (بدون افشای رمز ادمین + ادغام پیشرفت مهمان) =================
async function syncGuestProgressIfAny() {
  const g = state.guestProgress;
  const hasAny = Object.keys(g.answers || {}).length > 0 || (g.bookmarks || []).length > 0 || (g.doubtful || []).length > 0 || Object.keys(g.highlights || {}).length > 0 || Object.keys(g.notes || {}).length > 0 || Object.keys(g.expHighlights || {}).length > 0;
  if (!hasAny) return;
  try {
    const res = await api('/api/progress/merge', { method: 'POST', body: JSON.stringify({ guestProgress: g }) });
    clearGuestProgress();
    if (res.merged > 0) showToast(`${faNum(res.merged)} تمرین قبلی شما به حسابتان منتقل شد.`, 'success');
  } catch {}
}

function openAuthSheet(mode = 'login') {
  const isReg = mode === 'register';
  openSheet(isReg ? 'ثبت‌نام در رزیدنت‌پرو ۵۴' : 'ورود به حساب کاربری', `
    <form id="authForm">
      ${isReg ? `
        <div class="form-group">
          <label class="form-label">نام و نام خانوادگی</label>
          <input class="form-input" name="name" placeholder="مثلاً: دکتر علی رضایی" required />
        </div>` : ''}
      <div class="form-group">
        <label class="form-label">شماره موبایل</label>
        <input class="form-input" name="phone" type="tel" dir="ltr" placeholder="0912..." required />
      </div>
      <div class="form-group">
        <label class="form-label">رمز عبور</label>
        <input class="form-input" name="password" type="password" dir="ltr" placeholder="حداقل ۶ کاراکتر" required />
      </div>
      ${isReg ? `
        <div class="form-group">
          <label class="form-label">کد اختصاصی ادمین (اختیاری)</label>
          <input class="form-input" name="adminCode" dir="ltr" placeholder="فقط در صورت داشتن کد مدیریت" />
        </div>` : ''}
      <button type="submit" class="btn btn-primary btn-full" id="authSubmitBtn">${isReg ? 'ساخت حساب کاربری' : 'ورود امن'}</button>
    </form>

    <div style="margin-top:12px;text-align:center;">
      <button class="section-link" id="switchAuthModeBtn">
        ${isReg ? 'قبلاً ثبت‌نام کرده‌اید؟ وارد شوید' : 'حساب کاربری ندارید؟ ثبت‌نام سریع'}
      </button>
    </div>

    ${!isReg && state.demoMode ? `
      <div style="margin-top:14px;padding:11px;border-radius:14px;background:var(--bg-surface-2);font-size:0.73rem;color:var(--text-secondary);line-height:1.7;">
        <strong>حساب تستی کاربر عادی (محیط آزمایشی):</strong><br/>
        • شماره: <code dir="ltr">09121111111</code> / رمز عبور تنظیم‌شده در سرور
      </div>` : ''}
  `);

  $('#switchAuthModeBtn').addEventListener('click', () => openAuthSheet(isReg ? 'login' : 'register'));

  $('#authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#authSubmitBtn');
    btn.disabled = true;
    const payload = Object.fromEntries(new FormData(e.target).entries());
    try {
      const res = await api(isReg ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      state.token = res.token;
      safeStorageSet('resipro_token', res.token);
      closeSheet();
      showToast(res.message, 'success');
      if (res.user?.isAdmin) launchConfetti();
      await syncGuestProgressIfAny();
      await bootstrapApp();
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  });
}

function openAdminUnlockSheet() {
  openSheet('فعال‌سازی دسترسی مدیریت (Admin)', `
    <p style="font-size:0.8rem;color:var(--text-secondary);line-height:1.7;margin-bottom:14px;">
      کد اختصاصی مدیریت خود را وارد کنید تا بلافاصله <strong>پنل فرماندهی ادمین</strong> روی حساب شما فعال شود.
    </p>
    <form id="adminCodeForm">
      <div class="form-group">
        <label class="form-label">کد فعال‌سازی ادمین</label>
        <input class="form-input" name="code" dir="ltr" required style="text-align:center;font-weight:800;letter-spacing:1px;" />
      </div>
      <button type="submit" class="btn btn-emerald btn-full" id="adminCodeSubmitBtn"><span class="material-symbols-rounded">lock_open</span>تایید و باز کردن پنل</button>
    </form>
  `);
  $('#adminCodeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#adminCodeSubmitBtn');
    if (btn?.disabled) return;
    if (btn) btn.disabled = true;
    const code = new FormData(e.target).get('code');
    try {
      const res = await api('/api/auth/unlock-admin', { method: 'POST', body: JSON.stringify({ code }) });
      state.token = res.token;
      safeStorageSet('resipro_token', res.token);
      closeSheet();
      launchConfetti();
      showToast(res.message, 'success');
      await bootstrapApp();
      navigate('admin');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

// ================= فروشگاه VIP (آپدیت درجا بدون پرش اسکرول + پشتیبانی تخفیف ۱۰۰٪) =================
function openVipStoreSheet() {
  let selectedPlanId = state.plans.find(p => p.popular)?.id || state.plans[0]?.id;
  let appliedCoupon = null;

  openSheet('خرید اشتراک ویژه VIP دوره ۵۴', `<div id="vipStoreBody"></div>`);

  function renderStoreBody() {
    const host = $('#vipStoreBody');
    if (!host) return;
    const plan = state.plans.find(p => p.id === selectedPlanId) || state.plans[0];
    if (!plan) return;
    const discountPct = appliedCoupon?.percent || 0;
    const finalPrice = Math.max(0, Math.round((plan.price * (100 - discountPct)) / 100));
    const payModeLabel = state.paymentMode === 'sandbox'
      ? 'آزمایشی (Sandbox)'
      : String(state.paymentMode || 'online').toUpperCase();

    host.innerHTML = `
      <div style="margin-bottom:12px;">
        ${state.plans.map(p => `
          <div class="plan-tile ${p.id === selectedPlanId ? 'selected' : ''}" role="button" tabindex="0" data-pick-plan="${esc(p.id)}">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <div>
                <strong style="font-size:0.9rem;">${esc(p.title)}</strong>
                <div style="font-size:0.71rem;color:var(--text-secondary);">${esc(p.subtitle)}</div>
              </div>
              <span class="tag ${p.popular ? 'tag-vip' : 'tag-accent'}">${esc(p.badge)}</span>
            </div>
            <div style="display:flex;align-items:baseline;gap:8px;margin-top:8px;">
              <span style="font-size:1.1rem;font-weight:900;color:var(--amber-text);">${faNum(p.price)} تومان</span>
              <span style="font-size:0.75rem;text-decoration:line-through;color:var(--text-muted);">${faNum(p.oldPrice)}</span>
            </div>
          </div>
        `).join('')}
      </div>

      <div style="background:var(--bg-surface-2);border-radius:16px;padding:12px;margin-bottom:12px;">
        <div style="font-size:0.76rem;font-weight:800;margin-bottom:6px;">امکانات این پلن:</div>
        ${(plan.features || []).map(f => `<div style="font-size:0.76rem;color:var(--text-secondary);margin-bottom:4px;">✓ ${esc(f)}</div>`).join('')}
      </div>

      <div style="display:flex;gap:7px;margin-bottom:12px;align-items:center;">
        <input id="couponInput" class="form-input" dir="ltr" placeholder="کد تخفیف (مثلاً RESI54)" value="${esc(appliedCoupon?.code || '')}" />
        <button type="button" class="btn btn-ghost" id="applyCouponBtn" style="flex-shrink:0;">اعمال</button>
        ${appliedCoupon ? `<button type="button" class="btn btn-danger" id="clearCouponBtn" style="flex-shrink:0;padding:8px 10px;" aria-label="حذف کد تخفیف" title="حذف کد تخفیف">حذف</button>` : ''}
      </div>

      <button type="button" class="btn ${finalPrice === 0 ? 'btn-emerald' : 'btn-gold'} btn-full" id="payNowBtn">
        <span class="material-symbols-rounded">${finalPrice === 0 ? 'verified' : 'credit_card'}</span>
        ${finalPrice === 0 ? 'فعال‌سازی رایگان اشتراک (تخفیف ۱۰۰٪)' : `پرداخت آنلاین ${faNum(finalPrice)} تومان${discountPct ? ` (${faNum(discountPct)}٪ تخفیف)` : ''}`}
      </button>
      <div style="text-align:center;font-size:0.69rem;color:var(--text-muted);margin-top:8px;">
        حالت درگاه فعلی: ${esc(payModeLabel)} • فعال‌سازی آنی
      </div>
    `;

    $$('[data-pick-plan]', host).forEach(el => el.addEventListener('click', () => {
      selectedPlanId = el.dataset.pickPlan;
      renderStoreBody();
    }));

    $('#clearCouponBtn', host)?.addEventListener('click', () => {
      appliedCoupon = null;
      showToast('کد تخفیف حذف شد.', 'info');
      renderStoreBody();
    });

    $('#applyCouponBtn', host).addEventListener('click', async () => {
      const code = $('#couponInput', host).value.trim();
      if (!code) {
        if (appliedCoupon) {
          appliedCoupon = null;
          showToast('کد تخفیف حذف شد.', 'info');
          renderStoreBody();
        }
        return;
      }
      const btn = $('#applyCouponBtn', host);
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const res = await api('/api/payment/coupon', { method: 'POST', body: JSON.stringify({ code }) });
        appliedCoupon = res.coupon;
        showToast(`کد تخفیف ${res.coupon.percent}٪ اعمال شد!`, 'success');
        renderStoreBody();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (btn && document.contains(btn)) btn.disabled = false;
      }
    });

    $('#payNowBtn', host).addEventListener('click', async () => {
      if (!state.user) {
        showToast('برای خرید اشتراک ابتدا وارد حساب خود شوید.', 'info');
        return openAuthSheet('login');
      }
      const btn = $('#payNowBtn', host);
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const res = await api('/api/payment/initiate', {
          method: 'POST',
          body: JSON.stringify({ planId: selectedPlanId, couponCode: appliedCoupon?.code || null })
        });
        if (res.mode === 'free_activated') {
          closeSheet();
          launchConfetti();
          showToast(res.message, 'success');
          await bootstrapApp();
          return;
        }
        if (res.mode === 'redirect' && res.paymentUrl) {
          if (!isSafePaymentUrl(res.paymentUrl)) {
            throw new Error('آدرس درگاه پرداخت نامعتبر است.');
          }
          window.location.href = res.paymentUrl;
          return;
        }
        openSandboxGatewaySheet(res);
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    });
  }

  renderStoreBody();
}

function openSandboxGatewaySheet(order) {
  openSheet('درگاه پرداخت شاپرک (Sandbox)', `
    <div style="background:var(--bg-surface-2);border-radius:18px;padding:15px;margin-bottom:14px;text-align:center;">
      <span class="tag tag-accent" style="margin-bottom:8px;">شماره سفارش: ${esc(order.orderId)}</span>
      <div style="font-size:0.9rem;font-weight:800;margin-bottom:4px;">${esc(order.planTitle)}</div>
      <div style="font-size:1.35rem;font-weight:900;color:var(--emerald-text);">${faNum(order.amountToman)} تومان</div>
    </div>
    <div style="display:grid;gap:9px;">
      <button type="button" class="btn btn-emerald btn-full" id="sbxSuccessBtn"><span class="material-symbols-rounded">verified</span>تکمیل پرداخت موفق و فعال‌سازی VIP</button>
      <button type="button" class="btn btn-danger btn-full" id="sbxCancelBtn">انصراف از پرداخت</button>
    </div>
  `);

  const setBothDisabled = (disabled) => {
    const s = $('#sbxSuccessBtn');
    const c = $('#sbxCancelBtn');
    if (s) s.disabled = disabled;
    if (c) c.disabled = disabled;
  };

  $('#sbxSuccessBtn').addEventListener('click', async () => {
    if ($('#sbxSuccessBtn')?.disabled) return;
    setBothDisabled(true);
    try {
      const res = await api('/api/payment/sandbox-complete', { method: 'POST', body: JSON.stringify({ orderId: order.orderId, success: true }) });
      closeSheet();
      launchConfetti();
      showToast(`${res.message} (رهگیری: ${res.refId})`, 'success');
      await bootstrapApp();
    } catch (err) {
      showToast(err.message, 'error');
      setBothDisabled(false);
    }
  });
  $('#sbxCancelBtn').addEventListener('click', async () => {
    if ($('#sbxCancelBtn')?.disabled) return;
    setBothDisabled(true);
    try {
      await api('/api/payment/sandbox-complete', { method: 'POST', body: JSON.stringify({ orderId: order.orderId, success: false }) }).catch(() => {});
      closeSheet();
      showToast('پرداخت لغو شد.', 'error');
    } finally {
      setBothDisabled(false);
    }
  });
}

// ================= استاد هوشمند بالینی (با قفل ارسال هم‌زمان + بررسی VIP) =================
function openAiTutorSheet({ questionId = null, lessonId = null, contextTitle = '' }) {
  if (!state.user) {
    showToast('برای استفاده از استاد هوشمند ابتدا وارد حساب کاربری خود شوید.');
    return openAuthSheet('login');
  }
  let isBusy = false;

  openSheet('استاد هوشمند بالینی (دوره ۵۴)', `
    <div class="tag tag-violet" style="margin-bottom:10px;">موضوع: ${esc(contextTitle)}</div>
    <div id="aiReplyBox" class="selectable-text" style="background:var(--bg-surface-2);border-radius:16px;padding:13px;min-height:90px;font-size:0.83rem;line-height:1.8;margin-bottom:12px;white-space:pre-line;">
      سوال بالینی خود را بپرسید؛ مثلاً «چرا بقیه گزینه‌ها غلط هستند؟» یا «این بیماری را با تشخیص افتراقی اصلی مقایسه کن».
    </div>
    <div class="chip-scroll" style="margin-bottom:10px;">
      <button class="filter-chip ai-quick" data-prompt="چرا گزینه‌های دیگر غلط هستند؟ خلاصه بگو">چرا بقیه گزینه‌ها غلطند؟</button>
      <button class="filter-chip ai-quick" data-prompt="یک رمز یا نکته حفظی سریع برای این مبحث بگو">نکته حفظی سریع</button>
      <button class="filter-chip ai-quick" data-prompt="تله طراح سوال در این مبحث چیست؟">تله طراح چیست؟</button>
    </div>
    <form id="aiForm" style="display:flex;gap:7px;">
      <input id="aiPromptInput" class="form-input" placeholder="سوال بالینی خود را بنویسید..." required />
      <button type="submit" class="btn btn-primary" id="aiSubmitBtn" style="flex-shrink:0;">ارسال</button>
    </form>
  `);

  async function askAi(prompt) {
    if (isBusy) return;
    isBusy = true;
    const submitBtn = $('#aiSubmitBtn');
    if (submitBtn) submitBtn.disabled = true;
    $$('.ai-quick').forEach(b => (b.disabled = true));
    $('#aiReplyBox').textContent = 'در حال تحلیل بالینی بر اساس رفرنس‌های دوره ۵۴...';
    try {
      const res = await api('/api/ai/tutor', {
        method: 'POST',
        body: JSON.stringify({ questionId, lessonId, prompt })
      });
      $('#aiReplyBox').textContent = res.reply;
    } catch (err) {
      $('#aiReplyBox').textContent = 'خطا: ' + err.message;
      if (err.status === 403 && err.data?.vipRequired) {
        showToast('این قابلیت برای محتوای VIP ویژه مشترکین است.', 'info');
      }
    } finally {
      isBusy = false;
      if (submitBtn) submitBtn.disabled = false;
      $$('.ai-quick').forEach(b => (b.disabled = false));
    }
  }

  $$('.ai-quick').forEach(btn => btn.addEventListener('click', () => askAi(btn.dataset.prompt)));
  $('#aiForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = $('#aiPromptInput').value.trim();
    if (val) askAi(val);
  });
}

// ================= ویو ۸: پنل فرماندهی ادمین v2 (۵ تبی، صفحه‌بندی، ویرایش و ایمپورت ۵۰۰۰ سوال) =================
let admSearchTimer = null;

async function renderAdmin() {
  if (!(state.user && state.user.isAdmin)) return navigate('home', { pushHistory: false });
  const container = $('#view-admin');
  container.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال بارگذاری پنل مدیریت...</p></div>`;

  try {
    state.adminOverview = await api('/api/admin/overview');
  } catch (err) {
    showToast(err.message, 'error');
    return navigate('home', { pushHistory: false });
  }

  const d = state.adminOverview;
  const needsReviewCount = (d.stats.pendingReviewQuestions || 0) + (d.stats.unmappedQuestions || 0);
  container.innerHTML = `
    <div class="admin-tabs">
      <button class="admin-tab-btn ${state.adminTab === 'overview' ? 'active' : ''}" data-atab="overview">داشبورد</button>
      <button class="admin-tab-btn ${state.adminTab === 'questions' ? 'active' : ''}" data-atab="questions">سوالات (${faNum(d.stats.totalQuestions)})</button>
      <button class="admin-tab-btn ${state.adminTab === 'taxonomy' ? 'active' : ''}" data-atab="taxonomy">صف بازبینی تگ‌ها (${faNum(needsReviewCount)})</button>
      <button class="admin-tab-btn ${state.adminTab === 'lessons' ? 'active' : ''}" data-atab="lessons">درسنامه</button>
      <button class="admin-tab-btn ${state.adminTab === 'users' ? 'active' : ''}" data-atab="users">کاربران</button>
      <button class="admin-tab-btn ${state.adminTab === 'settings' ? 'active' : ''}" data-atab="settings">تنظیمات</button>
    </div>
    <div id="adminTabBody"></div>
  `;

  $$('[data-atab]').forEach(btn => btn.addEventListener('click', () => {
    state.adminTab = btn.dataset.atab;
    renderAdmin();
  }));

  if (state.adminTab === 'overview') renderAdminOverviewTab(d);
  else if (state.adminTab === 'questions') renderAdminQuestionsTab();
  else if (state.adminTab === 'taxonomy') {
    if (typeof renderAdminTaxonomyQueueTab === 'function') renderAdminTaxonomyQueueTab();
  }
  else if (state.adminTab === 'lessons') renderAdminLessonsTab();
  else if (state.adminTab === 'users') renderAdminUsersTab(d);
  else if (state.adminTab === 'settings') renderAdminSettingsTab(d);
}

function renderAdminOverviewTab(d) {
  const body = $('#adminTabBody');
  body.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-lbl">کل کاربران</div><div class="kpi-val">${faNum(d.stats.totalUsers)}</div></div>
      <div class="kpi-card"><div class="kpi-lbl">مشترکین فعال VIP</div><div class="kpi-val" style="color:var(--amber-text);">${faNum(d.stats.activeVips)}</div></div>
      <div class="kpi-card"><div class="kpi-lbl">درآمد کل (تومان)</div><div class="kpi-val" style="color:var(--emerald-text);">${faNum(d.stats.totalRevenue)}</div></div>
      <div class="kpi-card"><div class="kpi-lbl">بانک محتوا (تست / درس)</div><div class="kpi-val" style="color:var(--accent);">${faNum(d.stats.totalQuestions)} / ${faNum(d.stats.totalLessons)}</div></div>
    </div>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-bottom:14px;">
      <button class="btn btn-primary" id="admQuickAddQ"><span class="material-symbols-rounded">add_circle</span>تست جدید</button>
      <button class="btn btn-emerald" id="admQuickBulk"><span class="material-symbols-rounded">upload_file</span>ایمپورت ۵۰۰۰ سوال</button>
    </div>

    <div class="section-head"><h2>آخرین تراکنش‌ها</h2></div>
    ${(Array.isArray(d.recentPayments) ? d.recentPayments : []).length ? d.recentPayments.map(p => `
      <div class="admin-list-item">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:0.83rem;">${esc(p.userName)} (${esc(p.userPhone)})</strong>
          <span class="tag ${p.status === 'paid' ? 'tag-free' : 'tag-rose'}">${p.status === 'paid' ? 'موفق' : 'ناموفق/معلق'}</span>
        </div>
        <div style="font-size:0.73rem;color:var(--text-secondary);margin-top:4px;">${esc(p.planTitle)} — ${faNum(p.amountToman)} تومان (${esc(p.gateway)})</div>
      </div>
    `).join('') : '<div class="admin-list-item" style="text-align:center;color:var(--text-muted);font-size:0.78rem;">هنوز تراکنشی ثبت نشده است.</div>'}
  `;
  $('#admQuickAddQ').addEventListener('click', () => openQuestionFormSheet(null));
  $('#admQuickBulk').addEventListener('click', openBulkImportSheet);
}

function openConfirmSheet({ title, message, previewText = '', confirmText = 'بله، حذف شود', cancelText = 'انصراف', danger = true, onConfirm }) {
  openSheet(title || 'تایید عملیات', `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <p style="font-size:0.86rem;line-height:1.75;color:var(--text-primary);margin:0;">${esc(message)}</p>
      ${previewText ? `<div style="padding:10px 12px;border-radius:12px;background:var(--bg-surface-2);border:1px solid var(--border-subtle);font-size:0.78rem;line-height:1.65;color:var(--text-secondary);">${esc(previewText)}</div>` : ''}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
        <button type="button" class="btn btn-ghost" id="confirmSheetCancelBtn">${esc(cancelText)}</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="confirmSheetOkBtn">${esc(confirmText)}</button>
      </div>
    </div>
  `);
  $('#confirmSheetCancelBtn')?.addEventListener('click', closeSheet);
  $('#confirmSheetOkBtn')?.addEventListener('click', async () => {
    const okBtn = $('#confirmSheetOkBtn');
    const cancelBtn = $('#confirmSheetCancelBtn');
    if (okBtn) {
      okBtn.disabled = true;
      okBtn.textContent = 'در حال انجام...';
    }
    if (cancelBtn) cancelBtn.disabled = true;
    try {
      await onConfirm();
      closeSheet();
    } catch (err) {
      if (okBtn) {
        okBtn.disabled = false;
        okBtn.textContent = confirmText;
      }
      if (cancelBtn) cancelBtn.disabled = false;
      showToast(err.message || 'خطا در انجام عملیات.', 'error');
    }
  });
}

function openDeleteAllQuestionsSheet() {
  const aq = state.adminQ;
  const activeSubject = aq.subjectId !== 'all'
    ? state.subjects.find(s => s.id === aq.subjectId)
    : null;
  const filteredCount = aq.pagination?.total ?? 0;

  openSheet('حذف گروهی سوالات', `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <div style="padding:12px;border-radius:14px;background:var(--rose-soft);border:1px solid rgba(225,29,72,0.22);color:var(--rose-text);font-size:0.82rem;line-height:1.75;">
        <strong>هشدار:</strong> این عملیات غیرقابل بازگشت است و سوابق پاسخ‌دهی کاربران به سوالات حذف‌شده نیز پاک می‌شود.
      </div>
      ${activeSubject ? `
        <div style="padding:10px 12px;border-radius:12px;background:var(--bg-surface-2);font-size:0.8rem;line-height:1.7;">
          فیلتر فعلی روی درس <strong>${esc(activeSubject.name)}</strong> (${faNum(filteredCount)} سوال) فعال است. می‌توانید فقط سوالات همین درس یا کل بانک سوالات را حذف کنید.
        </div>
        <button type="button" class="btn btn-danger btn-full" id="delSubjectQConfirmBtn">
          <span class="material-symbols-rounded">delete_sweep</span>
          حذف تمام سوالات درس ${esc(activeSubject.name)} (${faNum(filteredCount)} سوال)
        </button>
      ` : `
        <p style="font-size:0.84rem;line-height:1.75;color:var(--text-primary);margin:0;">
          آیا مطمئن هستید که می‌خواهید <strong>همه ${faNum(filteredCount)} سوال</strong> موجود در بانک تست را به‌صورت دائمی حذف کنید؟
        </p>
      `}
      <button type="button" class="btn btn-danger btn-full" id="delAllQConfirmBtn" ${activeSubject ? 'style="opacity:0.92;"' : ''}>
        <span class="material-symbols-rounded">delete_forever</span>
        حذف همه سوالات کل بانک تست
      </button>
      <button type="button" class="btn btn-ghost btn-full" id="delAllQCancelBtn">انصراف</button>
    </div>
  `);

  $('#delAllQCancelBtn')?.addEventListener('click', closeSheet);

  const runBulkDelete = async (subjectId, triggerBtn) => {
    const allBtns = $$('#delSubjectQConfirmBtn, #delAllQConfirmBtn, #delAllQCancelBtn');
    allBtns.forEach(b => { b.disabled = true; });
    const origHtml = triggerBtn.innerHTML;
    triggerBtn.textContent = 'در حال حذف سوالات...';
    try {
      const res = await api('/api/admin/questions', {
        method: 'DELETE',
        body: JSON.stringify({ confirmAll: true, subjectId })
      });
      closeSheet();
      showToast(res.message || 'سوالات حذف شدند.', 'success');
      state.adminQ.page = 1;
      await bootstrapApp({ silent: true });
      loadAdminQuestionsPage();
    } catch (err) {
      allBtns.forEach(b => { b.disabled = false; });
      triggerBtn.innerHTML = origHtml;
      showToast(err.message || 'خطا در حذف گروهی سوالات.', 'error');
    }
  };

  $('#delSubjectQConfirmBtn')?.addEventListener('click', (e) => runBulkDelete(aq.subjectId, e.currentTarget));
  $('#delAllQConfirmBtn')?.addEventListener('click', (e) => runBulkDelete('all', e.currentTarget));
}

async function renderAdminQuestionsTab() {
  const body = $('#adminTabBody');
  const aq = state.adminQ;
  body.innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
      <button class="btn btn-primary" id="admAddQBtn"><span class="material-symbols-rounded">add</span>تست جدید</button>
      <button class="btn btn-emerald" id="admBulkQBtn"><span class="material-symbols-rounded">upload_file</span>ایمپورت CSV / JSON</button>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
      <button class="btn btn-ghost" id="admOpenAiGenBtn" style="border-color:rgba(13,92,145,0.28);color:var(--accent);">
        <span class="material-symbols-rounded">psychology</span>سوال‌ساز هوشمند AI
      </button>
      <button class="btn btn-danger" id="admDeleteAllQBtn" disabled>
        <span class="material-symbols-rounded">delete_sweep</span>
        <span id="admDeleteAllQLabel">حذف همه سوالات</span>
      </button>
    </div>
    <div class="search-bar-row">
      <input id="admQSearch" class="form-input" placeholder="جستجو در متن، مبحث یا شناسه سوال..." value="${esc(aq.search)}" />
      <select id="admQSub" class="form-select" style="width:130px;flex-shrink:0;">
        <option value="all">همه دروس</option>
        ${state.subjects.map(s => `<option value="${esc(s.id)}" ${aq.subjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
      </select>
    </div>
    <div id="admQListArea"><div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال بارگذاری...</p></div></div>
  `;

  $('#admAddQBtn').addEventListener('click', () => openQuestionFormSheet(null));
  $('#admBulkQBtn').addEventListener('click', openBulkImportSheet);
  $('#admOpenAiGenBtn').addEventListener('click', () => navigate('ai-generator'));
  $('#admDeleteAllQBtn').addEventListener('click', openDeleteAllQuestionsSheet);
  $('#admQSearch').addEventListener('input', (e) => {
    aq.search = e.target.value;
    aq.page = 1;
    clearTimeout(admSearchTimer);
    admSearchTimer = setTimeout(loadAdminQuestionsPage, 350);
  });
  $('#admQSub').addEventListener('change', (e) => {
    aq.subjectId = e.target.value;
    aq.page = 1;
    loadAdminQuestionsPage();
  });

  loadAdminQuestionsPage();
}

let adminQReqId = 0;

async function loadAdminQuestionsPage() {
  const area = $('#admQListArea');
  if (!area) return;
  const reqId = ++adminQReqId;
  const aq = state.adminQ;
  try {
    const params = new URLSearchParams({ page: String(aq.page), limit: String(aq.limit), subjectId: aq.subjectId });
    if (aq.search.trim()) params.set('search', aq.search.trim());
    const res = await api(`/api/admin/questions?${params.toString()}`);
    if (reqId !== adminQReqId) return;
    aq.items = res.items || [];
    aq.pagination = res.pagination || { page: 1, total: 0, totalPages: 1 };

    const delAllBtn = $('#admDeleteAllQBtn');
    const delAllLbl = $('#admDeleteAllQLabel');
    if (delAllBtn && delAllLbl) {
      const totalInView = aq.pagination.total || 0;
      const activeSub = aq.subjectId !== 'all' ? state.subjects.find(s => s.id === aq.subjectId) : null;
      delAllBtn.disabled = totalInView === 0 && !aq.search.trim();
      delAllLbl.textContent = activeSub
        ? `حذف همه سوالات (${activeSub.name}: ${faNum(totalInView)} سوال)`
        : `حذف همه سوالات (${faNum(totalInView)} سوال)`;
    }

    if (!aq.items.length) {
      area.innerHTML = `<div class="empty-state"><p>سوالی یافت نشد.</p></div>`;
      return;
    }

    area.innerHTML = `
      ${aq.items.map(q => {
        const sub = state.subjects.find(s => s.id === q.subjectId);
        return `
          <div class="admin-list-item">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
              <div style="display:flex;gap:5px;flex-wrap:wrap;">
                <span class="tag tag-accent">${esc(sub?.name || q.subjectId)}</span>
                <span class="tag tag-violet">${esc(q.subtopic)}</span>
                ${q.isVip ? '<span class="tag tag-vip">VIP</span>' : '<span class="tag tag-free">رایگان</span>'}
              </div>
              <div style="display:flex;gap:5px;">
                <button type="button" class="icon-btn small" style="color:var(--accent);" data-edit-q="${esc(q.id)}" title="ویرایش سوال"><span class="material-symbols-rounded" style="font-size:17px;">edit</span></button>
                <button type="button" class="icon-btn small" style="color:var(--rose-text);" data-del-q="${esc(q.id)}" title="حذف سوال"><span class="material-symbols-rounded" style="font-size:17px;">delete</span></button>
              </div>
            </div>
            <div style="font-size:0.8rem;line-height:1.6;">${esc(q.stem.slice(0, 130))}${q.stem.length > 130 ? '...' : ''}</div>
          </div>
        `;
      }).join('')}
      <div class="pagination-bar">
        <button class="btn btn-ghost" style="padding:7px 12px;font-size:0.75rem;" id="admQPrev" ${aq.pagination.page <= 1 ? 'disabled' : ''}>قبلی</button>
        <span>صفحه ${faNum(aq.pagination.page)} از ${faNum(aq.pagination.totalPages)} (${faNum(aq.pagination.total)} سوال)</span>
        <button class="btn btn-ghost" style="padding:7px 12px;font-size:0.75rem;" id="admQNext" ${aq.pagination.page >= aq.pagination.totalPages ? 'disabled' : ''}>بعدی</button>
      </div>
    `;

    $$('[data-edit-q]', area).forEach(btn => btn.addEventListener('click', async () => {
      try {
        const detail = await api(`/api/admin/questions/${encodeURIComponent(btn.dataset.editQ)}`);
        openQuestionFormSheet(detail.question);
      } catch (err) { showToast(err.message, 'error'); }
    }));

    $$('[data-del-q]', area).forEach(btn => btn.addEventListener('click', () => {
      const qId = btn.dataset.delQ;
      const targetQ = aq.items.find(x => x.id === qId);
      const stemPreview = targetQ ? `${targetQ.stem.slice(0, 140)}${targetQ.stem.length > 140 ? '...' : ''}` : '';
      openConfirmSheet({
        title: 'حذف دائمی سوال',
        message: 'آیا از حذف دائمی این سوال مطمئن هستید؟',
        previewText: stemPreview,
        confirmText: 'حذف سوال',
        danger: true,
        onConfirm: async () => {
          await api(`/api/admin/questions/${encodeURIComponent(qId)}`, { method: 'DELETE' });
          showToast('سوال با موفقیت حذف شد.', 'success');
          if (aq.page > 1 && aq.items.length === 1) aq.page--;
          bootstrapApp({ silent: true });
          await loadAdminQuestionsPage();
        }
      });
    }));

    $('#admQPrev', area)?.addEventListener('click', () => { aq.page--; loadAdminQuestionsPage(); });
    $('#admQNext', area)?.addEventListener('click', () => { aq.page++; loadAdminQuestionsPage(); });
  } catch (err) {
    if (reqId !== adminQReqId) return;
    area.innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`;
  }
}

async function renderAdminLessonsTab() {
  const body = $('#adminTabBody');
  body.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال بارگذاری درسنامه‌ها...</p></div>`;
  try {
    const res = await api('/api/admin/lessons');
    state.adminLessons = res.items || [];
    const studioOpen = typeof adminAiLessonState !== 'undefined' && adminAiLessonState.open;
    body.innerHTML = `
      <div class="adm-lessons-action-row">
        <button type="button" class="btn btn-primary" id="admToggleAiLessonStudio">
          <span class="material-symbols-rounded">auto_awesome</span>
          ${studioOpen ? 'بستن استودیو تولید هوشمند درسنامه' : 'تولید هوشمند درسنامه از درختواره (concept_id)'}
        </button>
        <button type="button" class="btn btn-emerald" id="admAddLBtn">
          <span class="material-symbols-rounded">post_add</span>
          انتشار درسنامه دستی جدید
        </button>
      </div>
      <div id="adminAiLessonStudioHost"></div>
      ${state.adminLessons.map(l => {
        const sub = state.subjects.find(s => s.id === l.subjectId);
        const cids = Array.isArray(l.conceptIds) ? l.conceptIds : [];
        return `
          <div class="admin-list-item">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;flex-wrap:wrap;">
              <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
                <span class="tag tag-accent">${esc(sub?.name || l.subjectId)}</span>
                ${l.isVip ? '<span class="tag tag-vip">VIP</span>' : '<span class="tag tag-free">رایگان</span>'}
                ${l.ddxTable?.headers?.length ? '<span class="tag" style="background:var(--bg-surface-2);color:var(--text-secondary);">جدول DDx</span>' : ''}
                ${cids.map(cid => `<code class="adm-lesson-cid">${esc(cid)}</code>`).join('')}
              </div>
              <div style="display:flex;gap:5px;">
                <button class="icon-btn small" style="color:var(--accent);" data-edit-l="${esc(l.id)}"><span class="material-symbols-rounded" style="font-size:17px;">edit</span></button>
                <button class="icon-btn small" style="color:var(--rose-text);" data-del-l="${esc(l.id)}"><span class="material-symbols-rounded" style="font-size:17px;">delete</span></button>
              </div>
            </div>
            <strong style="font-size:0.84rem;">${esc(l.title)}</strong>
          </div>
        `;
      }).join('')}
    `;

    const studioHost = $('#adminAiLessonStudioHost', body);
    if (studioOpen && typeof renderAdminAiLessonStudio === 'function') {
      renderAdminAiLessonStudio(studioHost);
    }

    $('#admToggleAiLessonStudio', body)?.addEventListener('click', () => {
      if (typeof adminAiLessonState === 'undefined' || typeof renderAdminAiLessonStudio !== 'function') return;
      adminAiLessonState.open = !adminAiLessonState.open;
      const btn = $('#admToggleAiLessonStudio', body);
      if (btn) {
        btn.innerHTML = `<span class="material-symbols-rounded">auto_awesome</span>${adminAiLessonState.open ? 'بستن استودیو تولید هوشمند درسنامه' : 'تولید هوشمند درسنامه از درختواره (concept_id)'}`;
      }
      renderAdminAiLessonStudio(studioHost);
    });

    $('#admAddLBtn').addEventListener('click', () => openLessonFormSheet(null));
    $$('[data-edit-l]').forEach(btn => btn.addEventListener('click', () => {
      const target = state.adminLessons.find(x => x.id === btn.dataset.editL);
      if (target) openLessonFormSheet(target);
    }));
    $$('[data-del-l]').forEach(btn => btn.addEventListener('click', () => {
      const lId = btn.dataset.delL;
      const target = state.adminLessons.find(x => x.id === lId);
      openConfirmSheet({
        title: 'حذف درسنامه',
        message: 'آیا از حذف دائمی این درسنامه مطمئن هستید؟',
        previewText: target?.title || '',
        confirmText: 'حذف درسنامه',
        danger: true,
        onConfirm: async () => {
          await api(`/api/admin/lessons/${encodeURIComponent(lId)}`, { method: 'DELETE' });
          showToast('درسنامه حذف شد.', 'success');
          bootstrapApp({ silent: true });
          renderAdminLessonsTab();
        }
      });
    }));
  } catch (err) {
    body.innerHTML = `
      <div class="empty-state">
        <span class="material-symbols-rounded">error_outline</span>
        <p>${esc(err.message || 'خطا در بارگذاری درسنامه‌ها')}</p>
        <button type="button" class="btn btn-primary" id="admLessonsRetryBtn" style="margin-top:10px;">تلاش مجدد</button>
      </div>
    `;
    $('#admLessonsRetryBtn', body)?.addEventListener('click', renderAdminLessonsTab);
    showToast(err.message, 'error');
  }
}

async function renderAdminUsersTab(d) {
  const body = $('#adminTabBody');
  const au = state.adminU;
  const adminCodes = Array.isArray(d.adminCodes) ? d.adminCodes : [];
  body.innerHTML = `
    <div class="reader-box" style="margin-bottom:12px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong style="font-size:0.86rem;">🔑 کدهای بازکردن پنل ادمین</strong>
        <button class="pill-btn install-btn" id="admNewCodeBtn">+ ساخت کد</button>
      </div>
      ${adminCodes.length ? adminCodes.map(c => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:12px;background:var(--bg-surface-2);margin-bottom:6px;">
          <div>
            <code dir="ltr" style="font-weight:900;color:var(--emerald-text);">${esc(c.code)}</code>
            <div style="font-size:0.69rem;color:var(--text-muted);">${esc(c.label)} • مصرف: ${faNum(c.usedCount)} از ${faNum(c.maxUses)}</div>
          </div>
          <button class="icon-btn small" style="color:var(--rose-text);" data-del-code="${esc(c.code)}"><span class="material-symbols-rounded" style="font-size:16px;">delete</span></button>
        </div>
      `).join('') : '<div style="font-size:0.75rem;color:var(--text-muted);">کد ادمینی ثبت نشده است.</div>'}
    </div>

    <div class="search-bar-row">
      <input id="admUSearch" class="form-input" placeholder="جستجوی کاربر با نام یا شماره موبایل..." value="${esc(au.search)}" />
    </div>
    <div id="admUListArea"><div class="empty-state"><span class="material-symbols-rounded">sync</span></div></div>
  `;

  $('#admNewCodeBtn').addEventListener('click', openCreateAdminCodeSheet);
  $$('[data-del-code]').forEach(btn => btn.addEventListener('click', () => {
    const code = btn.dataset.delCode;
    openConfirmSheet({
      title: 'حذف کد ادمین',
      message: 'آیا از حذف این کد بازکردن پنل ادمین مطمئن هستید؟',
      previewText: code,
      confirmText: 'حذف کد',
      danger: true,
      onConfirm: async () => {
        await api(`/api/admin/codes/${encodeURIComponent(code)}`, { method: 'DELETE' });
        showToast('کد ادمین حذف شد.', 'success');
        renderAdmin();
      }
    });
  }));
  $('#admUSearch').addEventListener('input', (e) => {
    au.search = e.target.value;
    au.page = 1;
    clearTimeout(admSearchTimer);
    admSearchTimer = setTimeout(loadAdminUsersPage, 350);
  });

  loadAdminUsersPage();
}

let adminUReqId = 0;

async function loadAdminUsersPage() {
  const area = $('#admUListArea');
  if (!area) return;
  const reqId = ++adminUReqId;
  const au = state.adminU;
  try {
    const params = new URLSearchParams({ page: String(au.page), limit: String(au.limit) });
    if (au.search.trim()) params.set('search', au.search.trim());
    const res = await api(`/api/admin/users?${params.toString()}`);
    if (reqId !== adminUReqId) return;
    au.items = res.items || [];
    au.pagination = res.pagination || { page: 1, total: 0, totalPages: 1 };

    area.innerHTML = `
      ${au.items.map(u => `
        <div class="admin-list-item">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:7px;">
            <div>
              <strong style="font-size:0.84rem;">${esc(u.name)}</strong>
              <div style="font-size:0.72rem;color:var(--text-secondary);">${esc(u.phone)}</div>
            </div>
            <div style="display:flex;gap:5px;">
              ${u.isAdmin ? '<span class="mini-chip admin">ADMIN</span>' : ''}
              ${u.isVip ? `<span class="mini-chip vip">VIP (${faNum(u.vipDaysLeft)} روز)</span>` : ''}
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="pill-btn" style="background:var(--amber-soft);color:var(--amber-text);" data-grant-vip="${esc(u.id)}" data-days="30">+۳۰ روز VIP</button>
            ${u.isVip && !u.isAdmin ? `<button type="button" class="pill-btn" style="background:var(--rose-soft);color:var(--rose-text);" data-grant-vip="${esc(u.id)}" data-days="0">لغو VIP</button>` : ''}
            <button type="button" class="pill-btn" style="background:var(--emerald-soft);color:var(--emerald-text);" data-toggle-role="${esc(u.id)}" data-next-role="${u.isAdmin ? 'user' : 'admin'}">${u.isAdmin ? 'لغو ادمین' : 'ارتقا به ادمین'}</button>
          </div>
        </div>
      `).join('')}
      <div class="pagination-bar">
        <button type="button" class="btn btn-ghost" style="padding:7px 12px;font-size:0.75rem;" id="admUPrev" ${au.pagination.page <= 1 ? 'disabled' : ''}>قبلی</button>
        <span>صفحه ${faNum(au.pagination.page)} از ${faNum(au.pagination.totalPages)} (${faNum(au.pagination.total)} کاربر)</span>
        <button type="button" class="btn btn-ghost" style="padding:7px 12px;font-size:0.75rem;" id="admUNext" ${au.pagination.page >= au.pagination.totalPages ? 'disabled' : ''}>بعدی</button>
      </div>
    `;

    $$('[data-grant-vip]', area).forEach(btn => btn.addEventListener('click', async () => {
      const userId = btn.dataset.grantVip;
      const days = Number(btn.dataset.days);
      const targetUser = au.items.find(x => String(x.id) === String(userId));
      const doUpdate = async () => {
        btn.disabled = true;
        try {
          await api(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'PATCH', body: JSON.stringify({ grantVipDays: days }) });
          showToast(days > 0 ? `${faNum(days)} روز VIP شارژ شد.` : 'اشتراک VIP لغو شد.', 'success');
          loadAdminUsersPage();
        } catch (err) {
          showToast(err.message || 'خطا در بروزرسانی اشتراک VIP.', 'error');
        } finally {
          if (btn && document.contains(btn)) btn.disabled = false;
        }
      };
      if (days === 0) {
        openConfirmSheet({
          title: 'لغو اشتراک VIP',
          message: 'آیا از لغو اشتراک VIP این کاربر مطمئن هستید؟',
          previewText: targetUser ? `${targetUser.name} (${targetUser.phone})` : String(userId),
          confirmText: 'بله، لغو شود',
          danger: true,
          onConfirm: async () => {
            await api(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'PATCH', body: JSON.stringify({ grantVipDays: 0 }) });
            showToast('اشتراک VIP لغو شد.', 'success');
            loadAdminUsersPage();
          }
        });
        return;
      }
      await doUpdate();
    }));

    $$('[data-toggle-role]', area).forEach(btn => btn.addEventListener('click', () => {
      const userId = btn.dataset.toggleRole;
      const nextRole = btn.dataset.nextRole;
      const targetUser = au.items.find(x => String(x.id) === String(userId));
      openConfirmSheet({
        title: nextRole === 'admin' ? 'ارتقا به ادمین' : 'لغو دسترسی ادمین',
        message: nextRole === 'admin'
          ? 'آیا مطمئن هستید که می‌خواهید به این کاربر دسترسی ادمین بدهید؟'
          : 'آیا از لغو دسترسی مدیریت این کاربر مطمئن هستید؟',
        previewText: targetUser ? `${targetUser.name} (${targetUser.phone})` : String(userId),
        confirmText: nextRole === 'admin' ? 'تایید ارتقا' : 'لغو ادمین',
        danger: nextRole !== 'admin',
        onConfirm: async () => {
          btn.disabled = true;
          try {
            await api(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'PATCH', body: JSON.stringify({ role: nextRole }) });
            showToast('نقش کاربری تغییر یافت.', 'success');
            loadAdminUsersPage();
          } finally {
            if (btn && document.contains(btn)) btn.disabled = false;
          }
        }
      });
    }));

    $('#admUPrev', area)?.addEventListener('click', () => { au.page--; loadAdminUsersPage(); });
    $('#admUNext', area)?.addEventListener('click', () => { au.page++; loadAdminUsersPage(); });
  } catch (err) {
    if (reqId !== adminUReqId) return;
    area.innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`;
  }
}

function renderAdminSettingsTab(d) {
  const body = $('#adminTabBody');
  const meta = d.meta || state.meta || {};
  const aiCfg = d.aiConfig || {
    mode: 'auto',
    autoModel: 'gemini-4-hydrogen',
    customBaseUrl: '',
    customModel: '',
    userAccess: 'all',
    dailyUserQuota: 10,
    autoKeyConfigured: false,
    manualKeyConfigured: false,
    activeReady: false
  };
  const allowedModels = Array.isArray(d.allowedAutoModels) && d.allowedAutoModels.length
    ? d.allowedAutoModels
    : ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];

  body.innerHTML = `
    <div class="reader-box" style="margin-bottom:12px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
        <strong style="font-size:0.88rem;display:flex;align-items:center;gap:6px;">
          <span class="material-symbols-rounded" style="color:var(--accent);font-size:19px;">hub</span>
          تنظیمات ورود و اتصال API هوش مصنوعی (ویژه ادمین)
        </strong>
        <span class="tag ${aiCfg.activeReady ? 'tag-free' : 'tag-amber'}">
          ${aiCfg.activeReady ? 'سرویس آماده به کار' : 'نیاز به تنظیم کلید در Secrets'}
        </span>
      </div>

      <div style="font-size:0.76rem;color:var(--text-secondary);line-height:1.75;padding:9px 11px;border-radius:12px;background:var(--bg-surface-2);margin-bottom:12px;">
        کاربران عادی هرگز به تنظیمات API دسترسی ندارند و فقط از موتور سوال‌سازی هوشمند بهره‌مند می‌شوند.
        برای امنیت کامل، کلیدهای API در مرورگر وارد نمی‌شوند و مستقیماً از بخش <strong>Settings → Secrets</strong> سرور خوانده می‌شوند:
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          <span class="tag ${aiCfg.autoKeyConfigured ? 'tag-free' : 'tag-rose'}" dir="ltr">GEMINI_API_KEY: ${aiCfg.autoKeyConfigured ? 'فعال' : 'تنظیم‌نشده'}</span>
          <span class="tag ${aiCfg.manualKeyConfigured ? 'tag-free' : 'tag-amber'}" dir="ltr">CUSTOM_AI_API_KEY: ${aiCfg.manualKeyConfigured ? 'فعال' : 'تنظیم‌نشده'}</span>
        </div>
      </div>

      <form id="admAiConfigForm">
        <div class="form-group">
          <label class="form-label">حالت اتصال API موتور سوال‌سازی</label>
          <select class="form-select" name="mode" id="admAiModeSelect">
            <option value="auto" ${aiCfg.mode === 'auto' ? 'selected' : ''}>API خودکار برنامه (پیشنهادی — Gemini سرور)</option>
            <option value="manual" ${aiCfg.mode === 'manual' ? 'selected' : ''}>اتصال API دستی ادمین (سرور OpenAI-Compatible)</option>
          </select>
        </div>

        <div id="admAiAutoFields" class="${aiCfg.mode === 'manual' ? 'hidden' : ''}">
          <div class="form-group">
            <label class="form-label">مدل خودکار برنامه</label>
            <select class="form-select" name="autoModel">
              ${allowedModels.map(m => `<option value="${esc(m)}" ${aiCfg.autoModel === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}
            </select>
          </div>
        </div>

        <div id="admAiManualFields" class="${aiCfg.mode === 'manual' ? '' : 'hidden'}">
          <div class="form-group">
            <label class="form-label">آدرس پایه سرور API دستی (HTTPS)</label>
            <input class="form-input" name="customBaseUrl" dir="ltr" placeholder="https://openrouter.ai/api/v1" value="${esc(aiCfg.customBaseUrl || '')}" />
            <div style="font-size:0.68rem;color:var(--text-muted);margin-top:4px;">در صورت خالی گذاشتن، از متغیر محیطی CUSTOM_AI_BASE_URL سرور استفاده می‌شود. کلید احراز هویت از CUSTOM_AI_API_KEY در Settings → Secrets خوانده می‌شود.</div>
          </div>
          <div class="form-group">
            <label class="form-label">شناسه مدل در API دستی</label>
            <input class="form-input" name="customModel" dir="ltr" placeholder="مثلاً: openai/gpt-4o-mini یا anthropic/claude-3.5-sonnet" value="${esc(aiCfg.customModel || '')}" />
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div class="form-group">
            <label class="form-label">دسترسی کاربران به سوال‌ساز AI</label>
            <select class="form-select" name="userAccess">
              <option value="all" ${aiCfg.userAccess === 'all' ? 'selected' : ''}>همه کاربران ثبت‌نام‌شده</option>
              <option value="vip" ${aiCfg.userAccess === 'vip' ? 'selected' : ''}>فقط مشترکین VIP</option>
              <option value="admin_only" ${aiCfg.userAccess === 'admin_only' ? 'selected' : ''}>فقط مدیران (ادمین)</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">سهمیه روزانه کاربر عادی</label>
            <input class="form-input" name="dailyUserQuota" type="number" min="1" max="50" value="${esc(aiCfg.dailyUserQuota || 10)}" />
          </div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
          <button type="submit" class="btn btn-primary" id="admSaveAiBtn">
            <span class="material-symbols-rounded">save</span>
            ذخیره تنظیمات API
          </button>
          <button type="button" class="btn btn-emerald" id="admTestAiBtn">
            <span class="material-symbols-rounded">wifi_tethering</span>
            تست اتصال زنده
          </button>
        </div>
        <div id="admAiTestResult" style="margin-top:8px;font-size:0.75rem;"></div>
      </form>
    </div>

    <div class="reader-box" style="margin-bottom:12px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong style="font-size:0.86rem;">🎟️ مدیریت کدهای تخفیف (تا ۱۰۰٪)</strong>
        <button class="pill-btn install-btn" id="admNewCouponBtn">+ کد تخفیف</button>
      </div>
      ${(d.coupons || []).map(c => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:12px;background:var(--bg-surface-2);margin-bottom:6px;">
          <div>
            <code dir="ltr" style="font-weight:900;color:var(--amber-text);">${esc(c.code)}</code>
            <span class="tag tag-free" style="margin-right:6px;">${faNum(c.percent)}٪</span>
            <div style="font-size:0.69rem;color:var(--text-muted);">${esc(c.label)}</div>
          </div>
          <button class="icon-btn small" style="color:var(--rose-text);" data-del-coupon="${esc(c.code)}"><span class="material-symbols-rounded" style="font-size:16px;">delete</span></button>
        </div>
      `).join('') || '<div style="font-size:0.75rem;color:var(--text-muted);">کد تخفیفی ثبت نشده است.</div>'}
    </div>

    <div class="reader-box">
      <strong style="font-size:0.86rem;display:block;margin-bottom:10px;">⚙️ تنظیمات تاریخ آزمون و نام اپ</strong>
      <form id="admMetaForm">
        <div class="form-group"><label class="form-label">نام اپلیکیشن</label><input class="form-input" name="appName" value="${esc(meta.appName || 'رزیدنت‌پرو ۵۴')}" required /></div>
        <div class="form-group"><label class="form-label">دوره آزمون</label><input class="form-input" name="examCycle" type="number" value="${esc(meta.examCycle || 54)}" required /></div>
        <div class="form-group"><label class="form-label">تاریخ آزمون (ISO)</label><input class="form-input" name="examDate" dir="ltr" value="${esc(meta.examDate || '2027-05-06T08:00:00+03:30')}" required /></div>
        <button type="submit" class="btn btn-primary btn-full">ذخیره تنظیمات</button>
      </form>
    </div>
  `;

  const readAiFormPayload = () => {
    const fd = new FormData($('#admAiConfigForm'));
    return {
      mode: fd.get('mode'),
      autoModel: fd.get('autoModel'),
      customBaseUrl: String(fd.get('customBaseUrl') || '').trim(),
      customModel: String(fd.get('customModel') || '').trim(),
      userAccess: fd.get('userAccess'),
      dailyUserQuota: Number(fd.get('dailyUserQuota')) || 10
    };
  };

  $('#admAiModeSelect')?.addEventListener('change', (e) => {
    const isManual = e.target.value === 'manual';
    $('#admAiAutoFields')?.classList.toggle('hidden', isManual);
    $('#admAiManualFields')?.classList.toggle('hidden', !isManual);
  });

  $('#admAiConfigForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const saveBtn = $('#admSaveAiBtn');
    if (saveBtn) saveBtn.disabled = true;
    try {
      const res = await api('/api/admin/ai-config', {
        method: 'PATCH',
        body: JSON.stringify(readAiFormPayload())
      });
      if (state.adminOverview) state.adminOverview.aiConfig = res.aiConfig;
      showToast(res.message || 'تنظیمات API ذخیره شد.', 'success');
      renderAdminSettingsTab(state.adminOverview || d);
    } catch (err) {
      showToast(err.message || 'خطا در ذخیره تنظیمات API.', 'error');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  $('#admTestAiBtn')?.addEventListener('click', async () => {
    const btn = $('#admTestAiBtn');
    const out = $('#admAiTestResult');
    if (btn) btn.disabled = true;
    if (out) out.innerHTML = `<span style="color:var(--text-secondary);">در حال تست اتصال به سرویس هوش مصنوعی...</span>`;
    try {
      const res = await api('/api/admin/ai-config/test', {
        method: 'POST',
        body: JSON.stringify(readAiFormPayload())
      });
      if (out) out.innerHTML = `<div style="padding:8px 10px;border-radius:10px;background:var(--emerald-soft);color:var(--emerald-text);font-weight:700;">${esc(res.message)}</div>`;
      showToast('اتصال هوش مصنوعی برقرار است.', 'success');
    } catch (err) {
      if (out) out.innerHTML = `<div style="padding:8px 10px;border-radius:10px;background:var(--rose-soft);color:var(--rose-text);font-weight:700;">${esc(err.message || 'تست اتصال ناموفق بود.')}</div>`;
      showToast(err.message || 'تست اتصال ناموفق بود.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  $('#admNewCouponBtn').addEventListener('click', () => {
    openSheet('ساخت کد تخفیف جدید', `
      <form id="newCouponForm">
        <div class="form-group"><label class="form-label">کد تخفیف (انگلیسی)</label><input class="form-input" name="code" dir="ltr" placeholder="مثلاً: RESI100" required /></div>
        <div class="form-group"><label class="form-label">درصد تخفیف (۱ تا ۱۰۰)</label><input class="form-input" name="percent" type="number" min="1" max="100" value="25" required /></div>
        <div class="form-group"><label class="form-label">توضیح کوتاه</label><input class="form-input" name="label" value="تخفیف کمپین ویژه" /></div>
        <button type="submit" class="btn btn-emerald btn-full">ثبت کد تخفیف</button>
      </form>
    `);
    $('#newCouponForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = e.target.querySelector('button[type="submit"]');
      if (submitBtn?.disabled) return;
      if (submitBtn) submitBtn.disabled = true;
      const fd = new FormData(e.target);
      try {
        const res = await api('/api/admin/coupons', { method: 'POST', body: JSON.stringify({ code: fd.get('code'), percent: Number(fd.get('percent')), label: fd.get('label') }) });
        closeSheet();
        showToast(res.message, 'success');
        renderAdmin();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (submitBtn && document.contains(submitBtn)) submitBtn.disabled = false;
      }
    });
  });

  $$('[data-del-coupon]').forEach(btn => btn.addEventListener('click', () => {
    const code = btn.dataset.delCoupon;
    openConfirmSheet({
      title: 'حذف کد تخفیف',
      message: 'آیا از حذف این کد تخفیف مطمئن هستید؟',
      previewText: code,
      confirmText: 'حذف کد تخفیف',
      danger: true,
      onConfirm: async () => {
        await api(`/api/admin/coupons/${encodeURIComponent(code)}`, { method: 'DELETE' });
        showToast('کد تخفیف حذف شد.', 'success');
        renderAdmin();
      }
    });
  }));

  $('#admMetaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn?.disabled) return;
    if (submitBtn) submitBtn.disabled = true;
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/admin/meta', { method: 'PATCH', body: JSON.stringify({ appName: fd.get('appName'), examCycle: Number(fd.get('examCycle')), examDate: fd.get('examDate') }) });
      state.meta = res.meta;
      showToast(res.message, 'success');
      updateHeaderAndNav();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (submitBtn && document.contains(submitBtn)) submitBtn.disabled = false;
    }
  });
}

// ================= شیت افزودن / ویرایش سوال =================
function openQuestionFormSheet(existingQ) {
  const isEdit = Boolean(existingQ);
  const q = existingQ || {
    subjectId: state.subjects[0]?.id || 'internal',
    subtopic: '', year: 'تالیفی دوره ۵۴', difficulty: 'medium', reference: '',
    stem: '', options: ['', '', '', ''], correctIndex: 0, explanation: '', trapNote: '',
    imageUrl: '', isVip: false, cycle54Tag: true
  };

  openSheet(isEdit ? 'ویرایش سوال' : 'افزودن تست جدید به بانک آزمون', `
    <form id="qForm">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="form-group">
          <label class="form-label">درس</label>
          <select class="form-select" name="subjectId">
            ${state.subjects.map(s => `<option value="${esc(s.id)}" ${s.id === q.subjectId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">سختی</label>
          <select class="form-select" name="difficulty">
            <option value="easy" ${q.difficulty === 'easy' ? 'selected' : ''}>آسان</option>
            <option value="medium" ${q.difficulty === 'medium' ? 'selected' : ''}>متوسط</option>
            <option value="hard" ${q.difficulty === 'hard' ? 'selected' : ''}>سخت</option>
          </select>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="form-group"><label class="form-label">زیرمبحث</label><input class="form-input" name="subtopic" value="${esc(q.subtopic)}" required /></div>
        <div class="form-group"><label class="form-label">سال / منبع</label><input class="form-input" name="year" value="${esc(q.year)}" /></div>
      </div>
      <div class="form-group"><label class="form-label">رفرنس دقیق</label><input class="form-input" name="reference" value="${esc(q.reference)}" /></div>
      <div class="form-group"><label class="form-label">لینک تصویر بالینی / ECG / رادیولوژی (اختیاری)</label><input class="form-input" name="imageUrl" dir="ltr" placeholder="https://..." value="${esc(q.imageUrl || '')}" /></div>
      <div class="form-group"><label class="form-label">متن کامل سوال</label><textarea class="form-textarea" name="stem" required>${esc(q.stem)}</textarea></div>
      <div class="form-group"><label class="form-label">گزینه الف (0)</label><input class="form-input" name="opt0" value="${esc(q.options?.[0] || '')}" required /></div>
      <div class="form-group"><label class="form-label">گزینه ب (1)</label><input class="form-input" name="opt1" value="${esc(q.options?.[1] || '')}" required /></div>
      <div class="form-group"><label class="form-label">گزینه ج (2)</label><input class="form-input" name="opt2" value="${esc(q.options?.[2] || '')}" required /></div>
      <div class="form-group"><label class="form-label">گزینه د (3)</label><input class="form-input" name="opt3" value="${esc(q.options?.[3] || '')}" required /></div>
      <div class="form-group">
        <label class="form-label">گزینه صحیح</label>
        <select class="form-select" name="correctIndex">
          <option value="0" ${q.correctIndex === 0 ? 'selected' : ''}>گزینه الف (0)</option>
          <option value="1" ${q.correctIndex === 1 ? 'selected' : ''}>گزینه ب (1)</option>
          <option value="2" ${q.correctIndex === 2 ? 'selected' : ''}>گزینه ج (2)</option>
          <option value="3" ${q.correctIndex === 3 ? 'selected' : ''}>گزینه د (3)</option>
        </select>
      </div>
      <div class="form-group"><label class="form-label">پاسخ تشریحی</label><textarea class="form-textarea" name="explanation" required>${esc(q.explanation)}</textarea></div>
      <div class="form-group"><label class="form-label">تله طراح سوال (اختیاری)</label><input class="form-input" name="trapNote" value="${esc(q.trapNote || '')}" /></div>
      <div style="display:flex;gap:14px;margin-bottom:14px;font-size:0.8rem;">
        <label><input type="checkbox" name="isVip" ${q.isVip ? 'checked' : ''} /> مخصوص VIP</label>
        <label><input type="checkbox" name="cycle54Tag" ${q.cycle54Tag ? 'checked' : ''} /> تگ دوره ۵۴</label>
      </div>
      <button type="submit" class="btn btn-primary btn-full">${isEdit ? 'ذخیره تغییرات سوال' : 'ذخیره و انتشار آنی تست'}</button>
    </form>
  `);

  $('#qForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn?.disabled) return;
    if (submitBtn) submitBtn.disabled = true;
    const fd = new FormData(e.target);
    const body = {
      subjectId: fd.get('subjectId'),
      difficulty: fd.get('difficulty'),
      subtopic: fd.get('subtopic'),
      year: fd.get('year'),
      reference: fd.get('reference'),
      imageUrl: fd.get('imageUrl'),
      stem: fd.get('stem'),
      options: [fd.get('opt0'), fd.get('opt1'), fd.get('opt2'), fd.get('opt3')],
      correctIndex: Number(fd.get('correctIndex')),
      explanation: fd.get('explanation'),
      trapNote: fd.get('trapNote'),
      isVip: fd.get('isVip') === 'on',
      cycle54Tag: fd.get('cycle54Tag') === 'on'
    };
    try {
      const res = isEdit
        ? await api(`/api/admin/questions/${encodeURIComponent(q.id)}`, { method: 'PUT', body: JSON.stringify(body) })
        : await api('/api/admin/questions', { method: 'POST', body: JSON.stringify(body) });
      closeSheet();
      showToast(res.message, 'success');
      bootstrapApp({ silent: true });
      if (state.adminTab === 'questions') loadAdminQuestionsPage();
      else renderAdmin();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (submitBtn && document.contains(submitBtn)) submitBtn.disabled = false;
    }
  });
}

// ================= ایمپورتر گروهی تکه‌بندی‌شده تا ۵۰۰۰+ سوال (JSON + CSV) =================
function parseCsvRfc4180(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\r') { /* skip */ }
      else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += ch;
    }
  }
  if (inQuotes) {
    throw new Error('نقل‌قول (") در انتهای فایل CSV بسته نشده است.');
  }
  if (cur.length > 0 || row.length > 0) { row.push(cur); rows.push(row); }
  if (rows.length < 2) return [];

  const headers = rows[0].map(h => h.trim());
  const out = [];
  for (let r = 1; r < rows.length; r++) {
    if (rows[r].every(c => !String(c || '').trim())) continue;
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = (rows[r][idx] || '').trim(); });
    out.push(obj);
  }
  return out;
}

function downloadTextFile(filename, text, mime = 'text/plain;charset=utf-8', opts = {}) {
  const shouldUseBom = typeof opts.withBom === 'boolean'
    ? opts.withBom
    : (/csv/i.test(mime) || /\.csv$/i.test(filename));
  const payload = shouldUseBom ? '\uFEFF' + text : text;
  const blob = new Blob([payload], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openBulkImportSheet() {
  const importer = window.ResiProImporter;
  if (!importer || typeof importer.analyzeQuestionsBatch !== 'function' || typeof importer.parseJsonQuestionsText !== 'function' || typeof importer.chunkQuestionsForUpload !== 'function') {
    showToast('ماژول ایمپورت سوالات بارگذاری نشده است؛ صفحه را رفرش کنید.', 'error');
    return;
  }
  const validSubjectIds = new Set((state.subjects || []).map(s => s.id));
  const subjectNameMap = new Map((state.subjects || []).map(s => [s.id, s.name]));

  const bulkState = {
    sourceLabel: '',
    rawItems: null,
    parseError: null,
    parseNotices: [],
    analysis: null,
    indexBase: 'auto', // 'auto' | '0' | '1'
    fallbackSubjectId: '',
    activeFilter: 'all', // 'all' | 'ready' | 'fixed' | 'invalid' | 'duplicate'
    visibleLimit: 50,
    isUploading: false,
    completed: false,
    uploadGen: 0
  };

  const subjectOptionsHtml = (state.subjects || [])
    .map(s => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.id)})</option>`)
    .join('');

  const subjectGuideChips = (state.subjects || [])
    .map(s => `<button type="button" class="bulk-subj-chip" data-copy-subj="${esc(s.id)}" title="کپی کد ${esc(s.id)}"><span class="bulk-subj-name">${esc(s.name)}</span><code>${esc(s.id)}</code></button>`)
    .join('');

  openSheet('ایمپورت هوشمند سوالات (JSON / CSV)', `
    <div class="bulk-intro-bar">
      <p class="bulk-intro-text">
        فایل <strong>JSON</strong> یا <strong>CSV</strong> خود را انتخاب یا جای‌گذاری کنید. سیستم قبل از ارسال، فرمت‌های رایج (نام فارسی درس، ارقام فارسی، حروف الف-د و BOM) را خودکار تبدیل و خطای دقیق هر ردیف را نمایش می‌دهد.
      </p>
      <div class="bulk-template-actions">
        <button type="button" class="btn btn-ghost bulk-mini-btn" id="dlSampleJson">دانلود قالب JSON</button>
        <button type="button" class="btn btn-ghost bulk-mini-btn" id="dlSampleCsv">دانلود قالب CSV</button>
        <button type="button" class="btn btn-ghost bulk-mini-btn" id="toggleSubjectGuide">راهنمای ۱۷ کد درس</button>
      </div>
    </div>

    <div id="bulkSubjectGuide" class="bulk-guide-panel hidden">
      <div class="bulk-guide-head">برای کپی کد استاندارد هر درس روی آن کلیک کنید (نام فارسی دروس هم خودکار شناسایی می‌شود):</div>
      <div class="bulk-guide-grid">${subjectGuideChips}</div>
    </div>

    <div class="bulk-input-grid">
      <div class="form-group" style="margin-bottom:0;">
        <label class="form-label" for="bulkFileInput">انتخاب فایل (.json یا .csv)</label>
        <input type="file" id="bulkFileInput" accept=".json,.csv,text/csv,application/json" class="form-input" />
      </div>
      <div class="form-group" style="margin-bottom:0;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
          <label class="form-label" for="bulkJsonArea" style="margin:0;">یا جای‌گذاری مستقیم JSON</label>
          <button type="button" class="bulk-link-btn" id="analyzePasteBtn">بررسی و پیش‌نمایش متن</button>
        </div>
        <textarea id="bulkJsonArea" class="form-textarea bulk-json-area" dir="ltr" placeholder='[{"subjectId":"internal","stem":"...","options":["الف","ب","ج","د"],"correctIndex":0,"explanation":"..."}]'></textarea>
      </div>
    </div>

    <div id="bulkDiagnosticsRoot" class="bulk-diagnostics hidden"></div>

    <div class="bulk-footer-actions">
      <button type="button" class="btn btn-emerald btn-full" id="startBulkBtn" disabled>
        <span class="material-symbols-rounded">cloud_upload</span>
        <span id="startBulkLabel">ابتدا فایل یا JSON را بررسی کنید</span>
      </button>
    </div>

    <div id="bulkProgressWrap" class="progress-box hidden">
      <div style="display:flex;justify-content:space-between;font-size:0.76rem;font-weight:800;">
        <span id="bulkProgLabel">در حال ارسال...</span>
        <span id="bulkProgPct" class="tabular-num">0%</span>
      </div>
      <div class="progress-track"><div id="bulkProgFill" class="progress-fill" style="width:0%;"></div></div>
      <div id="bulkProgReport" class="bulk-prog-report"></div>
      <div id="bulkServerErrors" class="bulk-server-errors hidden"></div>
    </div>
  `, { wide: true });

  function getSubjectLabel(id) {
    return subjectNameMap.get(id) || importer?.SUBJECT_NAME_BY_ID?.get(id) || id || 'نامشخص';
  }

  function runAnalysis() {
    if (!bulkState.rawItems) {
      bulkState.analysis = null;
      renderDiagnostics();
      return;
    }
    bulkState.analysis = importer.analyzeQuestionsBatch(bulkState.rawItems, {
      validSubjectIds,
      fallbackSubjectId: bulkState.fallbackSubjectId,
      indexBase: bulkState.indexBase
    });
    renderDiagnostics();
  }

  function getFilteredRows() {
    if (!bulkState.analysis) return [];
    const all = bulkState.analysis.rows;
    if (bulkState.activeFilter === 'ready') return all.filter(r => r.status === 'valid' || r.status === 'fixed');
    if (bulkState.activeFilter === 'fixed') return all.filter(r => r.status === 'fixed');
    if (bulkState.activeFilter === 'invalid') return all.filter(r => r.status === 'invalid');
    if (bulkState.activeFilter === 'duplicate') return all.filter(r => r.status === 'duplicate');
    return all;
  }

  function renderStatusCell(row) {
    if (row.status === 'valid') {
      return `<span class="bulk-state bulk-state-ok"><span class="material-symbols-rounded">check_circle</span>آماده ثبت</span>`;
    }
    if (row.status === 'fixed') {
      return `<span class="bulk-state bulk-state-fix"><span class="material-symbols-rounded">auto_fix_high</span>اصلاح خودکار</span>
        <div class="bulk-row-detail">${esc(row.fixes.join(' · '))}</div>`;
    }
    if (row.status === 'duplicate') {
      return `<span class="bulk-state bulk-state-dup"><span class="material-symbols-rounded">content_copy</span>تکراری (ردیف ${faNum(row.duplicateOfRow)})</span>`;
    }
    return `<span class="bulk-state bulk-state-err"><span class="material-symbols-rounded">error</span>نیازمند اصلاح</span>
      <div class="bulk-row-detail bulk-row-detail-err">${esc(row.errors.join(' | '))}</div>`;
  }

  function renderDiagnostics() {
    const root = $('#bulkDiagnosticsRoot');
    const startBtn = $('#startBulkBtn');
    const startLabel = $('#startBulkLabel');
    if (!root) return;

    if (bulkState.parseError) {
      root.classList.remove('hidden');
      root.innerHTML = `
        <div class="bulk-alert bulk-alert-err" role="alert">
          <span class="material-symbols-rounded">report</span>
          <div>
            <strong>خطا در خواندن ساختار فایل ${esc(bulkState.sourceLabel || '')}</strong>
            <p>${esc(bulkState.parseError)}</p>
          </div>
        </div>
      `;
      startBtn.disabled = true;
      startLabel.textContent = 'ابتدا خطای ساختاری JSON را برطرف کنید';
      return;
    }

    if (!bulkState.analysis) {
      root.classList.add('hidden');
      root.innerHTML = '';
      startBtn.disabled = true;
      startLabel.textContent = 'ابتدا فایل یا JSON را بررسی کنید';
      return;
    }

    const a = bulkState.analysis;
    const s = a.summary;
    const filtered = getFilteredRows();
    const visible = filtered.slice(0, bulkState.visibleLimit);
    const keyLetters = importer.OPTION_LETTERS_FA || ['الف', 'ب', 'ج', 'د'];

    const notices = [...bulkState.parseNotices];
    if (a.autoDetectedOneBased && bulkState.indexBase === 'auto') {
      notices.push('شماره‌گذاری کلید پاسخ ۱ تا ۴ تشخیص داده شد و به‌صورت خودکار به ۰ تا ۳ تبدیل می‌شود (از نوار زیر قابل تغییر است).');
    }

    const noticesHtml = notices.length
      ? `<div class="bulk-alert bulk-alert-info">
          <span class="material-symbols-rounded">auto_awesome</span>
          <div>${notices.map(n => `<div>${esc(n)}</div>`).join('')}</div>
        </div>`
      : '';

    const invalidRowsCount = s.invalid;
    const missingSubjectCount = a.rows.filter(r => r.status === 'invalid' && r.errors.some(e => e.includes('کد درس') || e.includes('نام درس'))).length;

    root.classList.remove('hidden');
    root.innerHTML = `
      <div class="bulk-source-meta">
        <span>منبع: <strong>${esc(bulkState.sourceLabel || 'متن JSON')}</strong></span>
        <span aria-hidden="true">·</span>
        <span>مبنای فعال کلید پاسخ: <strong>${a.effectiveIndexBase === '1' ? '۱ تا ۴' : '۰ تا ۳'}</strong></span>
      </div>

      ${noticesHtml}

      <div class="bulk-kpi-strip">
        <div class="bulk-kpi-item">
          <span class="bulk-kpi-label">کل ردیف‌ها</span>
          <strong class="bulk-kpi-val tabular-num">${faNum(s.total)}</strong>
        </div>
        <div class="bulk-kpi-item kpi-ok">
          <span class="bulk-kpi-label">آماده ثبت</span>
          <strong class="bulk-kpi-val tabular-num">${faNum(s.ready)}</strong>
        </div>
        <div class="bulk-kpi-item kpi-fix">
          <span class="bulk-kpi-label">اصلاح خودکار</span>
          <strong class="bulk-kpi-val tabular-num">${faNum(s.autoFixed)}</strong>
        </div>
        <div class="bulk-kpi-item kpi-dup">
          <span class="bulk-kpi-label">تکراری فایل</span>
          <strong class="bulk-kpi-val tabular-num">${faNum(s.duplicatesInFile)}</strong>
        </div>
        <div class="bulk-kpi-item kpi-err">
          <span class="bulk-kpi-label">نیازمند اصلاح</span>
          <strong class="bulk-kpi-val tabular-num">${faNum(s.invalid)}</strong>
        </div>
      </div>

      <div class="bulk-controls-bar">
        <div class="bulk-control-group">
          <label class="bulk-ctrl-label" for="bulkFallbackSubject">درس پیش‌فرض${missingSubjectCount ? ` (${faNum(missingSubjectCount)} ردیف بی‌درس)` : ''}</label>
          <select id="bulkFallbackSubject" class="form-select bulk-ctrl-select">
            <option value="">بدون درس پیش‌فرض</option>
            ${subjectOptionsHtml}
          </select>
        </div>

        <div class="bulk-control-group">
          <span class="bulk-ctrl-label">مبنای کلید پاسخ (correctIndex)</span>
          <div class="bulk-seg" role="group" aria-label="مبنای کلید پاسخ">
            <button type="button" class="bulk-seg-btn ${bulkState.indexBase === 'auto' ? 'active' : ''}" data-idx-base="auto">خودکار</button>
            <button type="button" class="bulk-seg-btn ${bulkState.indexBase === '0' ? 'active' : ''}" data-idx-base="0">۰ تا ۳</button>
            <button type="button" class="bulk-seg-btn ${bulkState.indexBase === '1' ? 'active' : ''}" data-idx-base="1">۱ تا ۴</button>
          </div>
        </div>
      </div>

      <div class="bulk-filter-row">
        <div class="bulk-filter-tabs" role="tablist">
          <button type="button" class="bulk-tab-btn ${bulkState.activeFilter === 'all' ? 'active' : ''}" data-bfilter="all">همه (${faNum(s.total)})</button>
          <button type="button" class="bulk-tab-btn ${bulkState.activeFilter === 'ready' ? 'active' : ''}" data-bfilter="ready">آماده ثبت (${faNum(s.ready)})</button>
          <button type="button" class="bulk-tab-btn ${bulkState.activeFilter === 'fixed' ? 'active' : ''}" data-bfilter="fixed">اصلاح خودکار (${faNum(s.autoFixed)})</button>
          <button type="button" class="bulk-tab-btn ${bulkState.activeFilter === 'invalid' ? 'active' : ''}" data-bfilter="invalid">خطادار (${faNum(s.invalid)})</button>
          <button type="button" class="bulk-tab-btn ${bulkState.activeFilter === 'duplicate' ? 'active' : ''}" data-bfilter="duplicate">تکراری (${faNum(s.duplicatesInFile)})</button>
        </div>
        ${invalidRowsCount > 0 ? `
          <div class="bulk-err-actions">
            <button type="button" class="bulk-link-btn" id="dlInvalidJsonBtn">دانلود خطادارها (JSON)</button>
            <button type="button" class="bulk-link-btn" id="copyErrorsBtn">کپی گزارش خطا</button>
          </div>
        ` : ''}
      </div>

      <div class="bulk-preview-table-wrap">
        ${visible.length === 0
          ? `<div class="bulk-empty-filter">موردی در این فیلتر وجود ندارد.</div>`
          : `<table class="bulk-preview-table">
              <thead>
                <tr>
                  <th style="width:46px;">ردیف</th>
                  <th style="width:105px;">درس</th>
                  <th>صورت سوال و کلید</th>
                  <th style="width:36%;">وضعیت و جزئیات</th>
                </tr>
              </thead>
              <tbody>
                ${visible.map(row => {
                  const n = row.normalized || {};
                  const subjLabel = n.subjectId ? getSubjectLabel(n.subjectId) : 'نامشخص';
                  const stemText = (n.stem || String(row.raw?.stem || row.raw?.question || '')).trim();
                  const keyBadge = Number.isInteger(n.correctIndex) && n.correctIndex >= 0 && n.correctIndex <= 3
                    ? `گزینه ${keyLetters[n.correctIndex]}`
                    : 'کلید نامعتبر';
                  return `
                    <tr class="bulk-row-${row.status}">
                      <td class="tabular-num bulk-cell-num">${faNum(row.rowNumber)}</td>
                      <td class="bulk-cell-subj">${esc(subjLabel)}</td>
                      <td class="bulk-cell-stem">
                        <div class="bulk-stem-clip">${esc(stemText || '— بدون متن سوال —')}</div>
                        <div class="bulk-stem-meta">${esc(keyBadge)} · ${faNum((n.options || []).filter(Boolean).length)} گزینه</div>
                      </td>
                      <td class="bulk-cell-status">${renderStatusCell(row)}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>`
        }
        ${filtered.length > bulkState.visibleLimit
          ? `<div class="bulk-more-wrap">
              <button type="button" class="btn btn-ghost bulk-mini-btn" id="bulkShowMoreBtn">نمایش ۵۰ ردیف بعدی (باقی‌مانده: ${faNum(filtered.length - bulkState.visibleLimit)})</button>
            </div>`
          : ''}
      </div>
    `;

    // Restore select value & wire controls
    const fbSelect = $('#bulkFallbackSubject');
    if (fbSelect) {
      fbSelect.value = bulkState.fallbackSubjectId;
      fbSelect.addEventListener('change', (ev) => {
        bulkState.fallbackSubjectId = ev.target.value;
        runAnalysis();
      });
    }

    $$('[data-idx-base]', root).forEach(btn => {
      btn.addEventListener('click', () => {
        bulkState.indexBase = btn.dataset.idxBase;
        runAnalysis();
      });
    });

    $$('[data-bfilter]', root).forEach(btn => {
      btn.addEventListener('click', () => {
        bulkState.activeFilter = btn.dataset.bfilter;
        bulkState.visibleLimit = 50;
        renderDiagnostics();
      });
    });

    $('#bulkShowMoreBtn')?.addEventListener('click', () => {
      bulkState.visibleLimit += 50;
      renderDiagnostics();
    });

    $('#dlInvalidJsonBtn')?.addEventListener('click', () => {
      const invalidPayload = a.rows
        .filter(r => r.status === 'invalid')
        .map(r => ({
          ...(r.raw && typeof r.raw === 'object' && !Array.isArray(r.raw) ? r.raw : { rawValue: r.raw }),
          _rowNumber: r.rowNumber,
          _importErrors: r.errors
        }));
      downloadTextFile('resipro-invalid-questions.json', JSON.stringify(invalidPayload, null, 2), 'application/json;charset=utf-8', { withBom: false });
      showToast(`${faNum(invalidPayload.length)} ردیف خطادار دانلود شد.`, 'info');
    });

    $('#copyErrorsBtn')?.addEventListener('click', async () => {
      const report = a.rows
        .filter(r => r.status === 'invalid')
        .map(r => `ردیف ${r.rowNumber}: ${r.errors.join(' | ')}`)
        .join('\n');
      try {
        await navigator.clipboard.writeText(report);
        showToast('گزارش خطاها در کلیپ‌بورد کپی شد.', 'success');
      } catch {
        showToast('امکان کپی خودکار نبود؛ از دکمه دانلود فایل خطادارها استفاده کنید.', 'info');
      }
    });

    if (bulkState.completed) {
      startBtn.disabled = true;
      startLabel.textContent = 'ایمپورت این بسته انجام شد (فایل یا متن جدید وارد کنید)';
    } else if (s.ready > 0) {
      startBtn.disabled = bulkState.isUploading;
      startLabel.textContent = s.invalid > 0
        ? `ایمپورت ${faNum(s.ready)} سوال معتبر (نادیده‌گرفتن ${faNum(s.invalid)} ردیف خطادار)`
        : `ایمپورت ${faNum(s.ready)} سوال معتبر به دیتابیس`;
    } else {
      startBtn.disabled = true;
      startLabel.textContent = s.duplicatesInFile > 0 && s.invalid === 0
        ? 'تمام سوالات داخل فایل تکراری هستند'
        : 'هیچ سوال معتبری برای ایمپورت وجود ندارد';
    }
  }

  function setBulkEditControlsDisabled(disabled) {
    ['#bulkFileInput', '#bulkJsonArea', '#analyzePasteBtn', '#bulkFallbackSubject'].forEach((sel) => {
      const el = $(sel);
      if (el) el.disabled = disabled;
    });
    $$('[data-idx-base]').forEach((b) => { b.disabled = disabled; });
  }

  function loadRawText(rawText, label, isCsv) {
    if (bulkState.isUploading) return;
    bulkState.sourceLabel = label;
    bulkState.parseError = null;
    bulkState.parseNotices = [];
    bulkState.activeFilter = 'all';
    bulkState.visibleLimit = 50;
    bulkState.completed = false;

    if (isCsv) {
      try {
        const items = parseCsvRfc4180(rawText);
        if (!items.length) {
          bulkState.rawItems = null;
          bulkState.parseError = 'هیچ ردیف داده‌ای در فایل CSV یافت نشد.';
        } else {
          bulkState.rawItems = items;
        }
      } catch (err) {
        bulkState.rawItems = null;
        bulkState.parseError = 'خطا در خواندن فایل CSV: ' + err.message;
      }
    } else {
      const parsed = importer.parseJsonQuestionsText(rawText);
      if (!parsed.ok) {
        bulkState.rawItems = null;
        bulkState.parseError = parsed.error;
      } else if (parsed.items.length === 0) {
        bulkState.rawItems = null;
        bulkState.parseError = 'آرایه سوالات در فایل JSON خالی است.';
      } else {
        bulkState.rawItems = parsed.items;
        bulkState.parseNotices = parsed.notices || [];
      }
    }

    runAnalysis();
    if (bulkState.analysis && bulkState.analysis.summary.invalid > 0 && bulkState.analysis.summary.ready === 0) {
      bulkState.activeFilter = 'invalid';
      renderDiagnostics();
    }
  }

  $('#dlSampleCsv').addEventListener('click', () => {
    const csv = `subjectId,subtopic,year,difficulty,reference,stem,opt0,opt1,opt2,opt3,correctIndex,explanation,trapNote,isVip,cycle54Tag,imageUrl\ninternal,قلب و عروق,دوره ۵۴,medium,هریسون ۲۲,"متن نمونه سوال قلب و عروق برای تست ایمپورت...","گزینه الف","گزینه ب","گزینه ج","گزینه د",0,"توضیح تشریحی کامل","تله طراح",false,true,`;
    downloadTextFile('resipro-questions-template.csv', csv, 'text/csv;charset=utf-8', { withBom: true });
  });

  $('#dlSampleJson').addEventListener('click', () => {
    const sample = [
      {
        subjectId: 'internal',
        subtopic: 'قلب و عروق',
        year: 'دوره ۵۴',
        difficulty: 'medium',
        reference: 'هریسون ۲۲',
        stem: 'بیمار ۵۸ ساله با درد فشارنده قفسه سینه و ST-Elevation در لیدهای II، III و aVF مراجعه کرده است. اقدام تشخیصی بعدی کدام است؟',
        options: ['گرفتن لید راست V4R', 'تجویز نیتروگلیسیرین وریدی فوری', 'ترخیص با ارجاع سرپایی', 'تجویز دیورتیک لوپ وریدی'],
        correctIndex: 0,
        explanation: 'در انفارکتوس تحتانی حتماً باید درگیری بطن راست با لید V4R بررسی شود و از نیترات/دیورتیک پرهیز گردد.',
        trapNote: 'نیترات در MI بطن راست کنترااندیکه است.',
        isVip: false,
        cycle54Tag: true,
        imageUrl: ''
      }
    ];
    downloadTextFile('resipro-questions-template.json', JSON.stringify(sample, null, 2), 'application/json;charset=utf-8', { withBom: false });
  });

  $('#toggleSubjectGuide').addEventListener('click', () => {
    $('#bulkSubjectGuide')?.classList.toggle('hidden');
  });

  $$('[data-copy-subj]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const code = btn.dataset.copySubj;
      try {
        await navigator.clipboard.writeText(code);
        showToast(`کد درس «${code}» کپی شد.`, 'success');
      } catch {
        showToast(`کد درس: ${code}`, 'info');
      }
    });
  });

  const MAX_BULK_FILE_BYTES = 10 * 1024 * 1024;
  $('#bulkFileInput').addEventListener('change', async (e) => {
    if (bulkState.isUploading) return;
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_BULK_FILE_BYTES) {
      bulkState.rawItems = null;
      bulkState.parseError = 'حجم فایل انتخابی بیش از سقف مجاز (۱۰ مگابایت) است.';
      renderDiagnostics();
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      loadRawText(text, file.name, file.name.toLowerCase().endsWith('.csv'));
    } catch (err) {
      bulkState.rawItems = null;
      bulkState.parseError = 'خطا در خواندن فایل انتخابی: ' + err.message;
      renderDiagnostics();
    }
  });

  $('#analyzePasteBtn').addEventListener('click', () => {
    if (bulkState.isUploading) return;
    const raw = $('#bulkJsonArea').value;
    if (!raw.trim()) return showToast('ابتدا متن JSON را در کادر وارد کنید.', 'error');
    loadRawText(raw, 'متن جای‌گذاری‌شده', false);
  });

  let pasteTimer = null;
  $('#bulkJsonArea').addEventListener('input', () => {
    if (bulkState.isUploading) return;
    clearTimeout(pasteTimer);
    pasteTimer = setTimeout(() => {
      if (bulkState.isUploading) return;
      const raw = $('#bulkJsonArea')?.value.trim() || '';
      if (raw.length > 10) {
        loadRawText(raw, 'متن جای‌گذاری‌شده', false);
      }
    }, 450);
  });

  $('#startBulkBtn').addEventListener('click', async () => {
    if (bulkState.isUploading || bulkState.completed) return;
    if (!bulkState.analysis || bulkState.analysis.validQuestions.length === 0) {
      return showToast('هیچ سوال معتبری برای ارسال وجود ندارد.', 'error');
    }

    const myGen = ++bulkState.uploadGen;
    const capturedFallbackSubjectId = bulkState.fallbackSubjectId;
    const toUpload = bulkState.analysis.validQuestions.map(v => v.question);
    const chunks = importer.chunkQuestionsForUpload(toUpload, { maxItems: 100, maxBytes: 1500000 });
    const btn = $('#startBulkBtn');
    const progWrap = $('#bulkProgressWrap');
    const errBox = $('#bulkServerErrors');
    const startLabel = $('#startBulkLabel');

    bulkState.isUploading = true;
    state.bulkUploadActive = true;
    if (btn) btn.disabled = true;
    setBulkEditControlsDisabled(true);

    if (progWrap) progWrap.classList.remove('hidden');
    if (errBox) {
      errBox.classList.add('hidden');
      errBox.innerHTML = '';
    }

    let totalAdded = 0;
    let totalDup = bulkState.analysis.summary.duplicatesInFile;
    let totalInvalid = bulkState.analysis.summary.invalid;
    let chunkFailures = 0;
    let abortedByClose = false;
    const serverErrors = [];

    try {
      for (let c = 0; c < chunks.length; c++) {
        if (myGen !== bulkState.uploadGen || (progWrap && !document.contains(progWrap))) {
          abortedByClose = true;
          break;
        }
        const slice = chunks[c];
        const progLbl = $('#bulkProgLabel');
        if (progLbl) progLbl.textContent = `ارسال بسته ${faNum(c + 1)} از ${faNum(chunks.length)} (${faNum(slice.length)} سوال)...`;
        try {
          const res = await api('/api/admin/questions/bulk', {
            method: 'POST',
            body: JSON.stringify({
              questions: slice,
              indexBase: '0',
              fallbackSubjectId: capturedFallbackSubjectId
            })
          });
          totalAdded += res.added || 0;
          totalDup += res.skippedDuplicates || 0;
          totalInvalid += res.invalidCount || 0;
          if (Array.isArray(res.rowErrors) && res.rowErrors.length) {
            res.rowErrors.forEach(re => serverErrors.push(`بسته ${c + 1} · ردیف ${re.rowNumber}: ${re.reason}`));
          } else if (Array.isArray(res.errors) && res.errors.length) {
            res.errors.forEach(eMsg => serverErrors.push(`بسته ${c + 1}: ${eMsg}`));
          }
        } catch (err) {
          chunkFailures++;
          serverErrors.push(`خطای ارسال بسته ${c + 1}: ${err.message}`);
        }
        const pct = Math.round(((c + 1) / chunks.length) * 100);
        const pctEl = $('#bulkProgPct');
        const fillEl = $('#bulkProgFill');
        const repEl = $('#bulkProgReport');
        if (pctEl) pctEl.textContent = `${pct}%`;
        if (fillEl) fillEl.style.width = `${pct}%`;
        if (repEl) {
          repEl.innerHTML = `ثبت‌شده در دیتابیس: <strong>${faNum(totalAdded)}</strong> · تکراری ردشده: <strong>${faNum(totalDup)}</strong> · نامعتبر: <strong>${faNum(totalInvalid)}</strong>`;
        }
      }
    } finally {
      bulkState.isUploading = false;
      state.bulkUploadActive = false;
      if (progWrap && document.contains(progWrap)) {
        setBulkEditControlsDisabled(false);
      }
    }

    if (abortedByClose) {
      if (totalAdded > 0) {
        showToast(`${faNum(totalAdded)} سوال پیش از بستن پنجره ثبت شد.`, 'info');
        bootstrapApp({ silent: true });
      }
      return;
    }

    if (totalAdded > 0 || (chunkFailures === 0 && serverErrors.length === 0)) {
      bulkState.completed = true;
      if (btn && document.contains(btn)) btn.disabled = true;
      if (startLabel && document.contains(startLabel)) {
        startLabel.textContent = 'ایمپورت این بسته انجام شد (فایل یا متن جدید وارد کنید)';
      }
    } else if (btn && document.contains(btn)) {
      btn.disabled = false;
    }

    const finalLbl = $('#bulkProgLabel');
    if (finalLbl) finalLbl.textContent = totalAdded > 0 ? 'ایمپورت با موفقیت تکمیل شد' : 'ایمپورت به پایان رسید';

    if (serverErrors.length > 0 && errBox && document.contains(errBox)) {
      errBox.classList.remove('hidden');
      errBox.innerHTML = serverErrors.slice(0, 12).map(e => `<div>• ${esc(e)}</div>`).join('');
    }

    if (totalAdded > 0) {
      launchConfetti();
      showToast(`${faNum(totalAdded)} سوال جدید با موفقیت وارد دیتابیس شد.`, 'success');
      await bootstrapApp({ silent: true });
      if (state.adminTab === 'questions') loadAdminQuestionsPage();
    } else if (chunkFailures > 0 || serverErrors.length > 0 || totalInvalid > 0) {
      showToast('هیچ سوال جدیدی ثبت نشد؛ جزئیات خطاها را بررسی کنید.', 'error');
    } else if (totalDup > 0) {
      showToast(`تمام ${faNum(totalDup)} سوال قبلاً در بانک سوالات ثبت شده بودند (تکراری).`, 'info');
    }
  });
}

function openLessonFormSheet(existingL) {
  const isEdit = Boolean(existingL);
  const l = existingL || { subjectId: state.subjects[0]?.id || 'internal', title: '', subtopic: '', reference: 'هریسون ۲۲', summary: '', firstStep: '', bestTreatment: '', pearls: [], trap: '', isVip: false, cycle54Update: true };

  openSheet(isEdit ? 'ویرایش درسنامه بالینی' : 'انتشار درسنامه بالینی جدید', `
    <form id="lForm">
      <div class="form-group">
        <label class="form-label">درس</label>
        <select class="form-select" name="subjectId">
          ${state.subjects.map(s => `<option value="${esc(s.id)}" ${s.id === l.subjectId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group"><label class="form-label">عنوان درسنامه</label><input class="form-input" name="title" value="${esc(l.title)}" required /></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="form-group"><label class="form-label">زیرمبحث</label><input class="form-input" name="subtopic" value="${esc(l.subtopic)}" required /></div>
        <div class="form-group"><label class="form-label">رفرنس دوره ۵۴</label><input class="form-input" name="reference" value="${esc(l.reference)}" /></div>
      </div>
      <div class="form-group"><label class="form-label">خلاصه کوتاه</label><input class="form-input" name="summary" value="${esc(l.summary)}" /></div>
      <div class="form-group"><label class="form-label">اولین اقدام تشخیصی</label><textarea class="form-textarea" name="firstStep">${esc(l.firstStep || '')}</textarea></div>
      <div class="form-group"><label class="form-label">بهترین درمان</label><textarea class="form-textarea" name="bestTreatment">${esc(l.bestTreatment || '')}</textarea></div>
      <div class="form-group"><label class="form-label">نکات طلایی (هر خط یک نکته)</label><textarea class="form-textarea" name="pearlsText">${esc((l.pearls || []).join('\n'))}</textarea></div>
      <div class="form-group"><label class="form-label">تله طراح سوال</label><input class="form-input" name="trap" value="${esc(l.trap || '')}" /></div>
      <div style="display:flex;gap:14px;margin-bottom:14px;font-size:0.8rem;">
        <label><input type="checkbox" name="isVip" ${l.isVip ? 'checked' : ''} /> مخصوص VIP</label>
        <label><input type="checkbox" name="cycle54Update" ${l.cycle54Update ? 'checked' : ''} /> آپدیت جدید دوره ۵۴</label>
      </div>
      <button type="submit" class="btn btn-emerald btn-full">${isEdit ? 'ذخیره تغییرات' : 'انتشار درسنامه'}</button>
    </form>
  `);

  $('#lForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn?.disabled) return;
    if (submitBtn) submitBtn.disabled = true;
    const fd = new FormData(e.target);
    const body = {
      subjectId: fd.get('subjectId'), title: fd.get('title'), subtopic: fd.get('subtopic'),
      reference: fd.get('reference'), summary: fd.get('summary'), firstStep: fd.get('firstStep'),
      bestTreatment: fd.get('bestTreatment'),
      pearls: String(fd.get('pearlsText') || '').split('\n').map(x => x.trim()).filter(Boolean),
      trap: fd.get('trap'), isVip: fd.get('isVip') === 'on', cycle54Update: fd.get('cycle54Update') === 'on'
    };
    try {
      const res = isEdit
        ? await api(`/api/admin/lessons/${encodeURIComponent(l.id)}`, { method: 'PUT', body: JSON.stringify(body) })
        : await api('/api/admin/lessons', { method: 'POST', body: JSON.stringify(body) });
      closeSheet();
      showToast(res.message, 'success');
      bootstrapApp({ silent: true });
      renderAdminLessonsTab();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (submitBtn && document.contains(submitBtn)) submitBtn.disabled = false;
    }
  });
}

function openCreateAdminCodeSheet() {
  openSheet('ساخت کد اختصاصی باز کردن پنل ادمین', `
    <form id="newCodeForm">
      <div class="form-group"><label class="form-label">عنوان / نام همکار</label><input class="form-input" name="label" placeholder="مثلاً: کد دکتر محمدی" required /></div>
      <div class="form-group"><label class="form-label">کد دلخواه (خالی = تولید خودکار)</label><input class="form-input" name="code" dir="ltr" placeholder="ADM-..." /></div>
      <div class="form-group"><label class="form-label">سقف تعداد استفاده</label><input class="form-input" name="maxUses" type="number" min="1" value="1" /></div>
      <button type="submit" class="btn btn-emerald btn-full">تولید کد ادمین</button>
    </form>
  `);
  $('#newCodeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn?.disabled) return;
    if (submitBtn) submitBtn.disabled = true;
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/admin/codes', { method: 'POST', body: JSON.stringify({ label: fd.get('label'), code: fd.get('code'), maxUses: Number(fd.get('maxUses')) }) });
      closeSheet();
      showToast(res.message, 'success');
      renderAdmin();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (submitBtn && document.contains(submitBtn)) submitBtn.disabled = false;
    }
  });
}

// ================= رندر و راه‌اندازی =================
function renderCurrentView() {
  switch (state.currentView) {
    case 'home': renderHome(); break;
    case 'lessons': renderLessons(); break;
    case 'lesson-reader': renderLessonReader(); break;
    case 'quiz-hub': renderQuizHub(); break;
    case 'quiz-runner': renderQuizRunner(); break;
    case 'analytics': renderAnalytics(); break;
    case 'profile': renderProfile(); break;
    case 'admin': renderAdmin(); break;
    case 'mindmaps': if (typeof renderMindmapsView === 'function') renderMindmapsView(); break;
    case 'capsules': if (typeof renderCapsulesView === 'function') renderCapsulesView(); break;
    case 'exam-stages': if (typeof renderExamStagesView === 'function') renderExamStagesView(); break;
    case 'smart-review': if (typeof renderSmartReviewView === 'function') renderSmartReviewView(); break;
    case 'bookmarks': if (typeof renderBookmarksView === 'function') renderBookmarksView(); break;
    case 'daily-report': if (typeof renderDailyReportView === 'function') renderDailyReportView(); break;
    case 'study-assistant': if (typeof renderStudyAssistantView === 'function') renderStudyAssistantView(); break;
    case 'ai-generator': if (typeof renderAiGeneratorView === 'function') renderAiGeneratorView(); break;
    case 'syllabus': if (typeof renderSyllabusView === 'function') renderSyllabusView(); break;
  }
}

async function bootstrapApp({ silent = false } = {}) {
  try {
    const data = await api('/api/bootstrap');
    if (data.tokenExpired && state.token) {
      await clearSessionState({ clearOffline: true, navigateHomeIfAdmin: true });
      showToast('نشست کاربری شما منقضی شد؛ در صورت نیاز دوباره وارد شوید.');
    }
    state.meta = data.meta;
    state.bankStats = data.bankStats || { totalQuestions: 0, cycle54Questions: 0, totalLessons: 0 };
    state.paymentMode = data.paymentMode;
    state.demoMode = Boolean(data.demoMode);
    state.user = data.user;
    state.userStats = data.userStats;
    state.subjects = data.subjects || [];
    state.plans = data.plans || [];
    state.lessons = data.lessons || [];
    if (typeof loadFeaturesCatalog === 'function') loadFeaturesCatalog();
    updateHeaderAndNav();
    if (!silent) renderCurrentView();
  } catch (err) {
    if (!silent) showToast('خطا در دریافت اطلاعات: ' + err.message, 'error');
  }
}

let pendingSwReload = false;
let swUpdateShownForWorker = null;

function showSwUpdateToast(worker) {
  if (!worker || swUpdateShownForWorker === worker) return;
  swUpdateShownForWorker = worker;
  const box = $('#toastContainer');
  if (!box) return;
  const existing = $('#swUpdateToast');
  if (existing) existing.remove();

  const el = document.createElement('div');
  el.id = 'swUpdateToast';
  el.className = 'toast info';
  el.style.pointerEvents = 'auto';
  el.style.gap = '10px';
  el.innerHTML = `
    <span class="material-symbols-rounded" style="font-size:20px;color:#38bdf8">refresh</span>
    <span>نسخه جدید آماده است</span>
    <button type="button" class="pill-btn" id="swApplyUpdateBtn" style="background:var(--accent);color:var(--on-accent, #fff);border:none;padding:4px 10px;font-size:0.74rem;cursor:pointer;">به‌روزرسانی</button>
    <button type="button" class="icon-btn small" id="swDismissUpdateBtn" aria-label="بستن" style="width:24px;height:24px;min-width:24px;color:inherit;">
      <span class="material-symbols-rounded" style="font-size:16px;">close</span>
    </button>
  `;
  box.appendChild(el);

  el.querySelector('#swDismissUpdateBtn')?.addEventListener('click', () => el.remove());
  el.querySelector('#swApplyUpdateBtn')?.addEventListener('click', () => {
    if (state.currentView === 'quiz-runner' || state.bulkUploadActive) {
      showToast('ابتدا آزمون یا آپلود فعال را به پایان برسانید، سپس به‌روزرسانی کنید.', 'info');
      return;
    }
    pendingSwReload = true;
    el.remove();
    worker.postMessage({ type: 'SKIP_WAITING' });
  });
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    let swRefreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!pendingSwReload || swRefreshing) return;
      if (state.currentView === 'quiz-runner' || state.bulkUploadActive) return;
      swRefreshing = true;
      window.location.reload();
    });
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          showSwUpdateToast(reg.waiting);
        }
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              showSwUpdateToast(installing);
            }
          });
        });
        reg.update().catch(() => {});
      })
      .catch(() => {});
  });
}

function syncOnlineBanner() {
  const banner = $('#offlineBanner');
  if (!banner) return;
  banner.classList.toggle('hidden', navigator.onLine !== false);
}
window.addEventListener('online', () => {
  syncOnlineBanner();
  showToast('اتصال اینترنت برقرار شد.', 'success');
});
window.addEventListener('offline', syncOnlineBanner);
syncOnlineBanner();

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.deferredPrompt = e;
  $('#installPwaBtn').classList.remove('hidden');
});

$('#installPwaBtn').addEventListener('click', async () => {
  if (!state.deferredPrompt) return;
  state.deferredPrompt.prompt();
  const choice = await state.deferredPrompt.userChoice;
  if (choice.outcome === 'accepted') {
    showToast('رزیدنت‌پرو ۵۴ نصب شد!', 'success');
    $('#installPwaBtn').classList.add('hidden');
  }
  state.deferredPrompt = null;
});

async function init() {
  if (typeof hydrateMedicalIcons === 'function') hydrateMedicalIcons();
  applyTheme(state.theme);
  applyMotionSetting(state.motionEnabled, { silent: true, persist: false });
  await bootstrapApp();

  const params = new URLSearchParams(window.location.search);
  if (params.get('payment') === 'success') {
    if (state.user?.isVip) {
      launchConfetti();
      showToast(`پرداخت موفق بود و اشتراک VIP فعال شد! (رهگیری: ${params.get('ref') || ''})`, 'success');
    } else {
      showToast('در حال بررسی وضعیت پرداخت و فعال‌سازی اشتراک...', 'info');
    }
    history.replaceState({}, '', '/');
  } else if (params.get('payment') === 'failed') {
    showToast('تراکنش پرداخت ناموفق بود یا لغو شد.', 'error');
    history.replaceState({}, '', '/');
  }

  const splash = $('#splashScreen');
  if (splash) {
    if (!state.motionEnabled) {
      splash.remove();
    } else {
      splash.classList.add('fade-out');
      setTimeout(() => splash.remove(), 320);
    }
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
