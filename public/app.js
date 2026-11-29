/* =====================================================================
   رزیدنت‌پرو ۵۴ — نسخه ۲.۰ (PostgreSQL + آماده ۵۰۰۰+ سوال + موتور آزمون امن)
   ===================================================================== */

const state = {
  token: localStorage.getItem('resipro_token') || null,
  theme: localStorage.getItem('resipro_theme') || 'amoled',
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
  readerFontSize: 15,
  // آزمون فعال
  quiz: null,
  quizTimerInterval: null,
  // پنل ادمین
  adminTab: 'overview',
  adminOverview: null,
  adminQ: { page: 1, limit: 20, subjectId: 'all', search: '', items: [], pagination: { page: 1, total: 0, totalPages: 1 } },
  adminU: { page: 1, limit: 20, search: '', items: [], pagination: { page: 1, total: 0, totalPages: 1 } },
  adminLessons: [],
  // پیشرفت محلی مهمان
  guestProgress: JSON.parse(localStorage.getItem('resipro_guest_progress') || '{"answers":{},"bookmarks":[],"doubtful":[],"highlights":{},"fsrs":{}}')
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function faNum(n) {
  return Number(n || 0).toLocaleString('fa-IR');
}

function saveGuestProgress() {
  localStorage.setItem('resipro_guest_progress', JSON.stringify(state.guestProgress));
}

function clearGuestProgress() {
  state.guestProgress = { answers: {}, bookmarks: [], doubtful: [], highlights: {}, fsrs: {} };
  localStorage.removeItem('resipro_guest_progress');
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

// ================= ارتباط با سرور =================
async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.tokenExpired) {
    state.token = null;
    state.user = null;
    localStorage.removeItem('resipro_token');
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
  }, 3200);
}

// ================= انیمیشن کنفتی =================
function launchConfetti() {
  const canvas = $('#confettiCanvas');
  const ctx = canvas.getContext('2d');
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
    if (alive && frame < 140) requestAnimationFrame(step);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  requestAnimationFrame(step);
}

// ================= افکت موج متریال =================
document.addEventListener('pointerdown', (e) => {
  const host = e.target.closest('.ripple-host, .tile, .subject-tile, .lesson-card, .btn, .option-btn');
  if (!host) return;
  const rect = host.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 0.85;
  const wave = document.createElement('span');
  wave.className = 'ripple-wave';
  wave.style.width = wave.style.height = `${size}px`;
  wave.style.left = `${e.clientX - rect.left - size / 2}px`;
  wave.style.top = `${e.clientY - rect.top - size / 2}px`;
  if (!host.style.position) host.style.position = 'relative';
  host.style.overflow = 'hidden';
  host.appendChild(wave);
  setTimeout(() => wave.remove(), 580);
});

// ================= Bottom Sheet =================
function openSheet(title, htmlContent) {
  $('#sheetTitle').textContent = title;
  $('#sheetContent').innerHTML = htmlContent;
  $('#sheetContent').scrollTop = 0;
  const overlay = $('#sheetOverlay');
  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => overlay.classList.add('open'));
}

function closeSheet() {
  const overlay = $('#sheetOverlay');
  overlay.classList.remove('open');
  overlay.setAttribute('aria-hidden', 'true');
  setTimeout(() => overlay.classList.add('hidden'), 280);
}

$('#sheetCloseBtn').addEventListener('click', closeSheet);
$('#sheetOverlay').addEventListener('click', (e) => {
  if (e.target === $('#sheetOverlay')) closeSheet();
});

// ================= مدیریت تم =================
function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('resipro_theme', theme);
  $('#themeIcon').textContent = theme === 'amoled' ? 'light_mode' : 'dark_mode';
  $('#metaThemeColor').setAttribute('content', theme === 'amoled' ? '#05070b' : '#f3f6fb');
}
$('#themeToggleBtn').addEventListener('click', () => {
  applyTheme(state.theme === 'amoled' ? 'light' : 'amoled');
  showToast(state.theme === 'amoled' ? 'حالت شب AMOLED فعال شد' : 'حالت روشن کلینیکال فعال شد');
});

// ================= ناوبری =================
function updateHeaderAndNav() {
  const isRootTab = ['home', 'lessons', 'quiz-hub', 'analytics', 'profile'].includes(state.currentView);
  const isFocus = ['quiz-runner', 'lesson-reader'].includes(state.currentView);

  $('#topBackBtn').classList.toggle('hidden', isRootTab);
  $('#bottomNav').classList.toggle('nav-hidden', isFocus);
  $('#appBody').classList.toggle('focus-mode', isFocus);

  const u = state.user;
  $('#headerVipChip').classList.toggle('hidden', !(u && u.isVip));
  $('#headerAdminChip').classList.toggle('hidden', !(u && u.isAdmin));
  $('#quickAdminBtn').classList.toggle('hidden', !(u && u.isAdmin));

  const appName = state.meta?.appName || 'رزیدنت‌پرو ۵۴';
  const titles = {
    home: [appName, u ? `سلام ${u.name}` : `بانک ${faNum(state.bankStats.totalQuestions)} تست دوره ۵۴`],
    lessons: ['درسنامه‌های بالینی', 'خلاصه‌های High-Yield + جداول DDx'],
    'lesson-reader': ['مطالعه درسنامه', 'حالت تمرکز با هایلایتر هوشمند'],
    'quiz-hub': ['مرکز تست و آزمون', `بانک ${faNum(state.bankStats.totalQuestions)} سوال با جستجو و فیلتر`],
    'quiz-runner': ['آزمون فعال', state.quiz?.mode === 'exam' ? 'شبیه‌ساز کشوری (+۳ / -۱)' : 'حالت آموزشی و FSRS'],
    analytics: ['مرور هوشمند و آمار', 'الگوریتم FSRS + نقشه حرارتی'],
    profile: ['حساب کاربری و اشتراک', u ? u.phone : 'ورود / فعال‌سازی VIP'],
    admin: ['پنل فرماندهی ادمین', 'مدیریت بانک ۵۰۰۰+ تست، درسنامه و کاربران']
  };
  const [t, s] = titles[state.currentView] || titles.home;
  $('#headerTitle').textContent = t;
  $('#headerSubtitle').textContent = s;

  $$('.nav-item').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === state.currentTab));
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

// ================= ویو ۱: داشبورد کاشی‌وار (خانه) =================
function renderHome() {
  const m = getMetrics();
  const u = state.user;
  const ringCircumference = 2 * Math.PI * 34;
  const dashOffset = ringCircumference * (1 - Math.min(1, m.estimatedScore600 / 600));

  const filteredSubjects = state.subjects.filter(s => {
    if (state.subjectFilterMode === 'top5') return ['internal', 'pediatrics', 'surgery', 'obgyn', 'infectious'].includes(s.id);
    if (state.subjectFilterMode === 'c54') return s.cycle54New;
    return true;
  });

  $('#view-home').innerHTML = `
    <div class="bento-grid">
      <div class="tile tile-wide hero-tile">
        <div class="hero-top">
          <div>
            <div class="hero-badges">
              <span class="hero-pill streak"><span class="material-symbols-rounded">local_fire_department</span>${faNum(u?.streak || 1)} روز استریک</span>
              <span class="hero-pill"><span class="material-symbols-rounded">event</span>${faNum(m.daysLeft)} روز تا دوره ۵۴</span>
            </div>
            <div class="hero-heading">${u ? `دکتر ${esc(u.name)}، وقت درخشش است!` : 'دستیار هوشمند آزمون دستیاری ۵۴'}</div>
            <div class="hero-desc">${m.totalAnswered ? `دقت شما: ${faNum(m.accuracy)}٪ از ${faNum(m.totalAnswered)} تست • بانک: ${faNum(state.bankStats.totalQuestions)} سوال` : `بانک فعال: ${faNum(state.bankStats.totalQuestions)} تست از منابع دوره ۵۴`}</div>
          </div>
          <div class="score-ring-wrap">
            <svg class="score-ring-svg" viewBox="0 0 80 80">
              <defs>
                <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stop-color="#38bdf8"/>
                  <stop offset="100%" stop-color="#34d399"/>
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
        <div class="hero-actions">
          <button class="btn btn-emerald" id="heroStartSmartBtn">
            <span class="material-symbols-rounded">bolt</span>
            شروع ۲۰ تست هوشمند
          </button>
          <button class="btn btn-ghost" style="background:rgba(255,255,255,0.12);color:#fff;border-color:rgba(255,255,255,0.18)" id="heroVipOrProfileBtn">
            <span class="material-symbols-rounded">${u?.isVip ? 'verified' : 'workspace_premium'}</span>
            ${u?.isVip ? 'VIP فعال' : 'خرید VIP'}
          </button>
        </div>
      </div>

      ${u?.isAdmin ? `
      <div class="tile tile-wide tile-holo" id="homeAdminTile">
        <div class="tile-row-flex">
          <div style="display:flex;align-items:center;gap:12px;">
            <div class="tile-icon-box" style="margin:0;background:linear-gradient(135deg,#059669,#0ea5e9);">
              <span class="material-symbols-rounded">admin_panel_settings</span>
            </div>
            <div>
              <div class="tile-title" style="color:var(--emerald-text);">پنل فرماندهی مدیریت (ادمین)</div>
              <div class="tile-sub">ایمپورت ۵۰۰۰+ تست (CSV/JSON)، ویرایش، درسنامه و کاربران</div>
            </div>
          </div>
          <span class="material-symbols-rounded" style="color:var(--emerald-text);">chevron_left</span>
        </div>
      </div>` : ''}

      <div class="tile" id="tileFsrs">
        <span class="tile-badge-corner live">${faNum(m.dueReviewCount)} کارت</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#0284c7,#38bdf8);">
          <span class="material-symbols-rounded">psychology_alt</span>
        </div>
        <div class="tile-title">مرور هوشمند FSRS</div>
        <div class="tile-sub">تثبیت تست‌های غلط و شک‌دار با الگوریتم فاصله‌دار</div>
      </div>

      <div class="tile" id="tileExamSim">
        <span class="tile-badge-corner emerald">+۳ / -۱</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#7c3aed,#a855f7);">
          <span class="material-symbols-rounded">timer</span>
        </div>
        <div class="tile-title">شبیه‌ساز کشوری</div>
        <div class="tile-sub">آزمون وزنی ۲۰ تا ۲۰۰ سوالی با تایمر و کارنامه</div>
      </div>

      <div class="tile" id="tileCycle54">
        <span class="tile-badge-corner new">${faNum(state.bankStats.cycle54Questions)} تست</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#d97706,#f59e0b);">
          <span class="material-symbols-rounded">auto_awesome</span>
        </div>
        <div class="tile-title">تغییرات دوره ۵۴</div>
        <div class="tile-sub">هریسون ۲۲، لارنس ۷، امینوف ۱۱ و سیم‌فروش ۴</div>
      </div>

      <div class="tile" id="tileLessons">
        <span class="tile-badge-corner emerald">${faNum(state.lessons.length)} مبحث</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#059669,#10b981);">
          <span class="material-symbols-rounded">clinical_notes</span>
        </div>
        <div class="tile-title">درسنامه + DDx</div>
        <div class="tile-sub">جداول تشخیص افتراقی، تله طراح و هایلایتر آفلاین</div>
      </div>

      <div class="tile" id="tileMistakes">
        <span class="tile-badge-corner live">${faNum(m.wrongCount + m.doubtfulCount)} تست</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#e11d48,#f43f5e);">
          <span class="material-symbols-rounded">bookmark_flag</span>
        </div>
        <div class="tile-title">غلط‌ها و شک‌دارها</div>
        <div class="tile-sub">لکه‌گیری سریع نقاط ضعف ثبت‌شده در حساب شما</div>
      </div>

      <div class="tile" id="tileHeatmap">
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#0891b2,#06b6d4);">
          <span class="material-symbols-rounded">grid_view</span>
        </div>
        <div class="tile-title">نقشه حرارتی</div>
        <div class="tile-sub">تحلیل دقیق درصد تسلط به تفکیک ۱۷ درس</div>
      </div>
    </div>

    ${!u?.isVip ? `
    <div class="tile tile-holo" style="margin-top:12px;" id="homeVipBanner">
      <div class="tile-row-flex">
        <div>
          <div class="tile-title" style="color:var(--amber-text);">پکیج جامع VIP دوره ۵۴ را باز کن</div>
          <div class="tile-sub">پاسخ‌های تشریحی رفرنس‌دار، درسنامه‌های ویژه و استاد هوشمند AI</div>
        </div>
        <button class="btn btn-gold" style="padding:8px 13px;font-size:0.75rem;">مشاهده پلن‌ها</button>
      </div>
    </div>` : ''}

    <div class="section-head">
      <h2><span class="material-symbols-rounded">apps</span>۱۷ درس آزمون دستیاری (دوره ۵۴)</h2>
      <span style="font-size:0.72rem;color:var(--text-muted);">${faNum(state.bankStats.totalQuestions)} تست فعال</span>
    </div>

    <div class="chip-scroll">
      <button class="filter-chip ${state.subjectFilterMode === 'all' ? 'active' : ''}" data-sfilter="all">همه ۱۷ درس</button>
      <button class="filter-chip ${state.subjectFilterMode === 'top5' ? 'active' : ''}" data-sfilter="top5">۵ درس پرضریب (۶۱.۵٪)</button>
      <button class="filter-chip ${state.subjectFilterMode === 'c54' ? 'active' : ''}" data-sfilter="c54">تغییرات جدید ۵۴</button>
    </div>

    <div class="subject-grid">
      ${filteredSubjects.map(s => {
        const pct = s.availableQuestions ? Math.round((s.solvedQuestions / s.availableQuestions) * 100) : 0;
        return `
          <div class="subject-tile" data-subject-open="${s.id}">
            ${s.cycle54New ? '<span class="c54-dot" title="تغییر منبع در دوره ۵۴"></span>' : ''}
            <div class="subject-tile-top">
              <div class="subject-icon" style="background:${s.gradient};">
                <span class="material-symbols-rounded">${s.icon}</span>
              </div>
              <span class="subject-weight">${faNum(s.availableQuestions)} تست</span>
            </div>
            <div class="subject-name">${esc(s.name)}</div>
            <div class="subject-ref">${esc(s.ref)}</div>
            <div class="subject-prog-bar">
              <span style="width:${Math.max(pct, s.availableQuestions ? 5 : 0)}%;background:${s.gradient};"></span>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  $('#heroStartSmartBtn')?.addEventListener('click', () => launchQuizFromServer({ mode: 'study', source: 'smart', count: 20, title: 'تمرین هوشمند امروز' }));
  $('#heroVipOrProfileBtn')?.addEventListener('click', () => u?.isVip ? navigate('profile') : openVipStoreSheet());
  $('#homeVipBanner')?.addEventListener('click', openVipStoreSheet);
  $('#homeAdminTile')?.addEventListener('click', () => navigate('admin'));
  $('#tileFsrs')?.addEventListener('click', () => {
    if (!state.user) return showToast('برای مرور هوشمند FSRS با حساب خود وارد شوید یا از تمرین هوشمند شروع کنید.');
    launchQuizFromServer({ mode: 'study', source: 'fsrs', count: 25, title: 'مرور هوشمند FSRS' });
  });
  $('#tileExamSim')?.addEventListener('click', openNationalExamSheet);
  $('#tileCycle54')?.addEventListener('click', () => launchQuizFromServer({ mode: 'study', source: 'cycle54', count: 25, title: 'تست‌های تغییرات جدید دوره ۵۴' }));
  $('#tileLessons')?.addEventListener('click', () => navigate('lessons'));
  $('#tileMistakes')?.addEventListener('click', () => {
    if (!state.user) return showToast('برای دسترسی به صندوق غلط‌ها وارد حساب کاربری شوید.');
    launchQuizFromServer({ mode: 'study', source: 'mistakes', count: 25, title: 'مرور غلط‌ها و شک‌دارها' });
  });
  $('#tileHeatmap')?.addEventListener('click', () => navigate('analytics'));
  $$('[data-sfilter]').forEach(btn => btn.addEventListener('click', () => {
    state.subjectFilterMode = btn.dataset.sfilter;
    renderHome();
  }));
  $$('[data-subject-open]').forEach(el => el.addEventListener('click', () => openSubjectActionSheet(el.dataset.subjectOpen)));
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

  openSheet(s.name, `
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px;">
      <div class="tile-icon-box" style="margin:0;background:${s.gradient};">
        <span class="material-symbols-rounded">${s.icon}</span>
      </div>
      <div>
        <div style="font-weight:800;font-size:0.95rem;">${esc(s.name)} (سهم آزمون: ${faNum(s.count)} سوال)</div>
        <div style="font-size:0.74rem;color:var(--text-secondary);margin-top:2px;">منبع ۵۴: ${esc(s.ref)}</div>
      </div>
    </div>
    <div style="display:grid;gap:9px;">
      <button class="btn btn-primary btn-full" id="sheetGoQuiz">
        <span class="material-symbols-rounded">quiz</span>
        شروع ۲۰ تست آموزشی ${esc(s.name)} (${faNum(s.availableQuestions)} موجود)
      </button>
      <button class="btn btn-emerald btn-full" id="sheetGoLessons">
        <span class="material-symbols-rounded">menu_book</span>
        مطالعه درسنامه‌های ${esc(s.name)} (${faNum(s.availableLessons)} مبحث)
      </button>
      <button class="btn btn-ghost btn-full" id="sheetGoExam">
        <span class="material-symbols-rounded">timer</span>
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
    <div class="chip-scroll">
      <button class="filter-chip ${state.lessonSubjectFilter === 'all' ? 'active' : ''}" data-lfilter="all">همه درسنامه‌ها (${faNum(state.lessons.length)})</button>
      ${state.subjects.filter(s => usedSubjectIds.has(s.id)).map(s => `
        <button class="filter-chip ${state.lessonSubjectFilter === s.id ? 'active' : ''}" data-lfilter="${s.id}">${esc(s.name)}</button>
      `).join('')}
    </div>

    ${filtered.length ? filtered.map(l => {
      const sub = state.subjects.find(s => s.id === l.subjectId);
      return `
        <div class="lesson-card" data-open-lesson="${l.id}">
          <div class="lesson-meta-row">
            <span class="tag tag-accent">${esc(sub?.name || l.subjectId)}</span>
            <span class="tag tag-violet">${esc(l.subtopic)}</span>
            ${l.cycle54Update ? '<span class="tag tag-amber">آپدیت دوره ۵۴</span>' : ''}
            ${l.isVip ? `<span class="tag tag-vip">${l.locked ? '🔒 ویژه VIP' : '★ VIP باز شده'}</span>` : '<span class="tag tag-free">رایگان</span>'}
          </div>
          <div class="lesson-title">${esc(l.title)}</div>
          <div class="lesson-summary">${esc(l.summary)}</div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-top:10px;font-size:0.72rem;color:var(--text-muted);">
            <span>📚 ${esc(l.reference)}</span>
            <span>⏱ ${faNum(l.readMinutes || 5)} دقیقه</span>
          </div>
        </div>
      `;
    }).join('') : `<div class="empty-state"><span class="material-symbols-rounded">menu_book</span><p>درسنامه‌ای یافت نشد.</p></div>`}
  `;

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
    container.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال بارگذاری درسنامه...</p></div>`;
    return;
  }
  const sub = state.subjects.find(s => s.id === l.subjectId);
  const highlights = state.activeLessonHighlights || [];

  container.innerHTML = `
    <div class="reader-box">
      <div class="lesson-meta-row">
        <span class="tag tag-accent">${esc(sub?.name || l.subjectId)}</span>
        <span class="tag tag-violet">${esc(l.subtopic)}</span>
        ${l.cycle54Update ? '<span class="tag tag-amber">تغییر جدید دوره ۵۴</span>' : ''}
      </div>
      <h2 style="font-size:1.05rem;font-weight:900;line-height:1.5;margin-bottom:6px;">${esc(l.title)}</h2>
      <div style="font-size:0.74rem;color:var(--text-secondary);margin-bottom:12px;">منبع: ${esc(l.reference)}</div>

      <div style="display:flex;align-items:center;justify-content:space-between;background:var(--bg-surface-2);padding:8px 12px;border-radius:12px;margin-bottom:12px;">
        <span style="font-size:0.72rem;color:var(--text-secondary);">اندازه فونت (روی هر نکته بزن تا هایلایت شود)</span>
        <div style="display:flex;gap:6px;">
          <button class="icon-btn small" id="fontMinusBtn">A-</button>
          <button class="icon-btn small" id="fontPlusBtn">A+</button>
        </div>
      </div>

      ${l.firstStep ? `
      <div class="clinical-callout callout-first">
        <div class="callout-title" style="color:var(--accent);"><span class="material-symbols-rounded" style="font-size:18px;">bolt</span>اولین اقدام تشخیصی / اورژانسی</div>
        <div class="callout-text selectable-text" style="font-size:${state.readerFontSize}px;">${esc(l.firstStep)}</div>
      </div>` : ''}

      ${l.bestTreatment ? `
      <div class="clinical-callout callout-treat">
        <div class="callout-title" style="color:var(--emerald-text);"><span class="material-symbols-rounded" style="font-size:18px;">healing</span>بهترین درمان (Gold Standard)</div>
        <div class="callout-text selectable-text" style="font-size:${state.readerFontSize}px;">${esc(l.bestTreatment)}</div>
      </div>` : ''}

      ${l.trap ? `
      <div class="clinical-callout callout-trap">
        <div class="callout-title" style="color:var(--rose-text);"><span class="material-symbols-rounded" style="font-size:18px;">warning</span>تله طراح سوال دستیاری</div>
        <div class="callout-text selectable-text" style="font-size:${state.readerFontSize}px;">${esc(l.trap)}</div>
      </div>` : ''}
    </div>

    <div class="reader-box">
      <div style="font-weight:800;font-size:0.9rem;margin-bottom:10px;display:flex;align-items:center;gap:6px;">
        <span class="material-symbols-rounded" style="color:var(--amber-text);font-size:20px;">star</span>
        نکات طلایی (High-Yield Pearls)
      </div>
      ${(l.pearls || []).map((p, idx) => `
        <div class="pearl-item ${highlights.includes(idx) ? 'highlighted' : ''}" data-pearl-idx="${idx}" style="font-size:${state.readerFontSize}px;">
          <span class="pearl-bullet">◆</span>
          <span class="selectable-text">${esc(p)}</span>
        </div>
      `).join('')}
    </div>

    ${l.ddxTable ? `
    <div class="reader-box">
      <div style="font-weight:800;font-size:0.9rem;margin-bottom:10px;display:flex;align-items:center;gap:6px;">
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

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:12px;">
      <button class="btn btn-primary" id="readerPracticeBtn">
        <span class="material-symbols-rounded">quiz</span>
        تست‌های این مبحث
      </button>
      <button class="btn btn-ghost" id="readerAiBtn">
        <span class="material-symbols-rounded" style="color:var(--violet-text);">auto_awesome</span>
        سوال از استاد AI
      </button>
    </div>
  `;

  $('#fontMinusBtn')?.addEventListener('click', () => { state.readerFontSize = Math.max(12, state.readerFontSize - 1); renderLessonReader(); });
  $('#fontPlusBtn')?.addEventListener('click', () => { state.readerFontSize = Math.min(20, state.readerFontSize + 1); renderLessonReader(); });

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
}

// ================= ویو ۴: مرکز تست با صفحه‌بندی و جستجو (مناسب ۵۰۰۰+ سوال) =================
let quizSearchTimer = null;

async function fetchQuizHubPage() {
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
    qh.items = res.items || [];
    qh.pagination = res.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 };
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    qh.loading = false;
    renderQuizHubListOnly();
  }
}

function renderQuizHub() {
  const m = getMetrics();
  const qh = state.quizHub;

  $('#view-quiz-hub').innerHTML = `
    <div class="bento-grid" style="margin-bottom:14px;">
      <div class="tile tile-wide" style="background:linear-gradient(135deg,#1e1b4b,#312e81);color:#fff;border-color:rgba(129,140,248,0.35);" id="hubStartExam">
        <div class="tile-row-flex">
          <div>
            <span class="tag tag-amber" style="margin-bottom:6px;background:rgba(245,158,11,0.22);color:#fcd34d;">تایمر + نمره منفی + تخمین رتبه</span>
            <div class="tile-title" style="font-size:1rem;">شبیه‌ساز آزمون کشوری دوره ۵۴</div>
            <div class="tile-sub" style="color:rgba(226,232,240,0.82);">انتخاب وزنی ۲۰ تا ۲۰۰ سوال از بانک ${faNum(state.bankStats.totalQuestions)} تستی</div>
          </div>
          <div class="tile-icon-box" style="margin:0;background:rgba(255,255,255,0.16);">
            <span class="material-symbols-rounded">play_arrow</span>
          </div>
        </div>
      </div>

      <div class="tile" id="hubStartStudy">
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#0284c7,#38bdf8);">
          <span class="material-symbols-rounded">school</span>
        </div>
        <div class="tile-title">تمرین هوشمند (۲۰ تست)</div>
        <div class="tile-sub">اولویت با تست‌های حل‌نشده + امتیاز FSRS</div>
      </div>

      <div class="tile" id="hubStartMistakes">
        <span class="tile-badge-corner live">${faNum(m.wrongCount + m.doubtfulCount)} تست</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#e11d48,#f43f5e);">
          <span class="material-symbols-rounded">replay</span>
        </div>
        <div class="tile-title">لکه‌گیری غلط‌ها</div>
        <div class="tile-sub">مرور اختصاصی تست‌های اشتباه و شک‌دار</div>
      </div>
    </div>

    <div class="section-head">
      <h2><span class="material-symbols-rounded">search</span>کاوشگر بانک سوالات</h2>
    </div>

    <div class="search-bar-row">
      <input id="hubSearchInput" class="form-input" placeholder="جستجو در متن سوال، مبحث، رفرنس یا سال..." value="${esc(qh.search)}" />
    </div>

    <div class="chip-scroll">
      <button class="filter-chip ${qh.subjectId === 'all' ? 'active' : ''}" data-qsub="all">همه دروس (${faNum(state.bankStats.totalQuestions)})</button>
      ${state.subjects.filter(s => s.availableQuestions > 0).map(s => `
        <button class="filter-chip ${qh.subjectId === s.id ? 'active' : ''}" data-qsub="${s.id}">${esc(s.name)} (${faNum(s.availableQuestions)})</button>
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
  $('#hubStartStudy')?.addEventListener('click', () => launchQuizFromServer({ mode: 'study', source: 'smart', count: 20, onlyUnsolved: true, title: 'تمرین هوشمند (حل‌نشده‌ها)' }));
  $('#hubStartMistakes')?.addEventListener('click', () => {
    if (!state.user) return showToast('برای مرور غلط‌ها ابتدا وارد حساب کاربری شوید.');
    launchQuizFromServer({ mode: 'study', source: 'mistakes', count: 25, title: 'لکه‌گیری تست‌های غلط و شک‌دار' });
  });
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
    area.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال جستجو در بانک سوالات...</p></div>`;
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
        <div class="lesson-card" data-jump-q="${q.id}" style="padding:13px;">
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

  const q = qz.questions[qz.index];
  const sub = state.subjects.find(s => s.id === q.subjectId);
  const selected = qz.answers[q.id];
  const sol = qz.solutions[q.id];
  const hasAnswered = selected !== undefined;
  const struckSet = qz.struck[q.id] || new Set();
  const letters = ['الف', 'ب', 'ج', 'د'];
  const pct = Math.round(((qz.index + 1) / qz.questions.length) * 100);
  const shouldAnim = qz.animateNext;
  qz.animateNext = false;

  const secDisplay = qz.mode === 'exam'
    ? Math.max(0, qz.totalDurationSec - qz.elapsedSec)
    : qz.elapsedSec;
  const mm = String(Math.floor(secDisplay / 60)).padStart(2, '0');
  const ss = String(secDisplay % 60).padStart(2, '0');

  $('#view-quiz-runner').innerHTML = `
    <div class="quiz-topbar">
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="tag tag-accent">${faNum(qz.index + 1)} از ${faNum(qz.questions.length)}</span>
        <span style="font-size:0.78rem;font-weight:800;display:flex;align-items:center;gap:4px;">
          <span class="material-symbols-rounded" style="font-size:17px;color:${qz.mode === 'exam' ? '#f59e0b' : '#38bdf8'};">timer</span>
          <span id="quizTimerText">${mm}:${ss}</span>
        </span>
      </div>
      <div style="display:flex;gap:6px;">
        <button class="icon-btn small ${q.isDoubtful ? 'admin-glow' : ''}" id="toggleDoubtBtn" title="تگ شک‌دار (ارسال به مرور هوشمند)">
          <span class="material-symbols-rounded" style="font-size:18px;color:${q.isDoubtful ? '#f59e0b' : ''};">help</span>
        </button>
        <button class="icon-btn small" id="toggleBookBtn" title="نشان‌کردن تست">
          <span class="material-symbols-rounded" style="font-size:18px;color:${q.isBookmarked ? '#38bdf8' : ''};">${q.isBookmarked ? 'bookmark' : 'bookmark_border'}</span>
        </button>
        ${qz.mode === 'exam' ? `<button class="pill-btn" style="background:var(--rose-soft);color:var(--rose-text);" id="finishExamEarlyBtn">ثبت و پایان</button>` : ''}
      </div>
    </div>

    <div class="quiz-progress-track">
      <div class="quiz-progress-fill" style="width:${pct}%;"></div>
    </div>

    <div class="question-card ${shouldAnim ? 'anim-enter' : ''}" id="swipeQuestionCard">
      <div class="lesson-meta-row">
        <span class="tag tag-accent">${esc(sub?.name || q.subjectId)}</span>
        <span class="tag tag-violet">${esc(q.subtopic)}</span>
        <span class="tag" style="background:var(--bg-surface-2);color:var(--text-secondary);">${esc(q.year)}</span>
        ${q.cycle54Tag ? '<span class="tag tag-amber">منبع ۵۴</span>' : ''}
      </div>
      <div class="question-stem selectable-text">${esc(q.stem)}</div>
      ${q.imageUrl ? `<img src="${esc(q.imageUrl)}" alt="تصویر بالینی سوال" class="question-clinical-img" />` : ''}
      <div style="font-size:0.68rem;color:var(--text-muted);margin-top:8px;">
        ${qz.mode === 'exam' ? '💡 زدن مجدد روی گزینه انتخابی، آن را «نزده» می‌کند (مثل آزمون کشوری)' : '💡 برای خط‌زدن گزینه‌های غلط روی آیکون چشم کنار هر گزینه بزنید'}
      </div>
    </div>

    <div id="optionsList">
      ${q.options.map((opt, idx) => {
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
            <span class="opt-letter">${letters[idx]}</span>
            <span class="opt-text">${esc(opt)}</span>
            <button class="opt-strike-btn" data-strike-idx="${idx}" title="خط زدن گزینه غلط">
              <span class="material-symbols-rounded" style="font-size:18px;">visibility_off</span>
            </button>
          </div>
        `;
      }).join('')}
    </div>

    ${qz.mode === 'study' && sol ? `
      <div class="reader-box" style="margin-top:12px;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
          <span class="tag ${selected === sol.correctIndex ? 'tag-free' : 'tag-rose'}">
            ${selected === undefined ? `پاسخ صحیح: گزینه ${letters[sol.correctIndex]}` : selected === sol.correctIndex ? '✓ آفرین! پاسخ کاملاً صحیح بود' : `✕ پاسخ صحیح: گزینه ${letters[sol.correctIndex]}`}
          </span>
          <span style="font-size:0.71rem;color:var(--text-muted);">📖 ${esc(sol.reference || q.reference)}</span>
        </div>

        ${sol.locked ? `
          <div style="padding:12px;border-radius:14px;background:var(--amber-soft);margin-bottom:10px;text-align:center;">
            <p style="font-size:0.8rem;line-height:1.6;margin-bottom:8px;color:var(--amber-text);">🔒 ${esc(sol.explanation)}</p>
            <button class="btn btn-gold" id="unlockFromQuizBtn" style="padding:8px 14px;font-size:0.76rem;">باز کردن پاسخ تشریحی (VIP)</button>
          </div>
        ` : `
          <p class="selectable-text" style="font-size:0.84rem;line-height:1.8;margin-bottom:10px;">${esc(sol.explanation)}</p>
          ${sol.trapNote ? `
            <div class="clinical-callout callout-trap" style="margin-bottom:10px;">
              <div class="callout-title" style="color:var(--rose-text);"><span class="material-symbols-rounded" style="font-size:17px;">warning</span>تله طراح سوال</div>
              <div class="callout-text">${esc(sol.trapNote)}</div>
            </div>` : ''}
        `}

        ${state.user ? `
          <div style="font-size:0.72rem;color:var(--text-secondary);margin-bottom:4px;">میزان تسلط شما (تنظیم مرور هوشمند FSRS):</div>
          <div class="fsrs-bar">
            <button class="fsrs-btn again ${sol.rated === 'again' ? 'picked' : ''}" data-fsrs-rate="again">دوباره (۱۲ ساعت)</button>
            <button class="fsrs-btn hard ${sol.rated === 'hard' ? 'picked' : ''}" data-fsrs-rate="hard">سخت (۱ روز)</button>
            <button class="fsrs-btn good ${sol.rated === 'good' ? 'picked' : ''}" data-fsrs-rate="good">مسلط (فاصله بیشتر)</button>
          </div>
        ` : ''}

        <button class="btn btn-ghost btn-full" id="quizAiTutorBtn" style="border-color:rgba(168,85,247,0.35);">
          <span class="material-symbols-rounded" style="color:var(--violet-text);">auto_awesome</span>
          پرسش از استاد هوشمند بالینی درباره این تست
        </button>
      </div>
    ` : ''}

    <div class="quiz-actions-bar">
      <button class="btn btn-ghost" style="flex:1;" id="prevQBtn" ${qz.index === 0 ? 'disabled' : ''}>
        <span class="material-symbols-rounded">arrow_forward</span>
        قبلی
      </button>
      <button class="btn btn-primary" style="flex:2;" id="nextQBtn" ${qz.submitting ? 'disabled' : ''}>
        ${qz.index === qz.questions.length - 1 ? (qz.mode === 'exam' ? 'تصحیح و کارنامه نهایی' : 'پایان و مشاهده کارنامه') : 'سوال بعدی'}
        <span class="material-symbols-rounded">arrow_back</span>
      </button>
    </div>
  `;

  $$('[data-strike-idx]').forEach(btn => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const idx = Number(btn.dataset.strikeIdx);
    if (!qz.struck[q.id]) qz.struck[q.id] = new Set();
    if (qz.struck[q.id].has(idx)) qz.struck[q.id].delete(idx);
    else qz.struck[q.id].add(idx);
    renderQuizRunner();
  }));

  $$('[data-opt-idx]').forEach(btn => btn.addEventListener('click', async () => {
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
        qz.solutions[q.id] = res;
        if (res.user) state.user = res.user;
        else {
          state.guestProgress.answers[q.id] = { selectedIndex: idx, isCorrect: res.isCorrect, answeredAt: new Date().toISOString() };
          state.guestProgress.fsrs[q.id] = { box: res.isCorrect ? 2 : 1, nextReviewAt: new Date(Date.now() + (res.isCorrect ? 3 : 0.5) * 86400000).toISOString() };
          saveGuestProgress();
        }
      } catch (err) {
        delete qz.answers[q.id];
        showToast(err.message, 'error');
      } finally {
        qz.submitting = false;
        renderQuizRunner();
      }
      return;
    }

    // حالت آزمون شبیه‌ساز: ذخیره محلی تا پایان آزمون (بدون ثبت زودهنگام در سرور)
    if (qz.answers[q.id] === idx) delete qz.answers[q.id];
    else qz.answers[q.id] = idx;
    renderQuizRunner();
  }));

  $$('[data-fsrs-rate]').forEach(btn => btn.addEventListener('click', async () => {
    const rating = btn.dataset.fsrsRate;
    try {
      await api('/api/quiz/rate', { method: 'POST', body: JSON.stringify({ questionId: q.id, rating }) });
      if (qz.solutions[q.id]) qz.solutions[q.id].rated = rating;
      showToast('زمان مرور بعدی FSRS تنظیم شد.', 'success');
      renderQuizRunner();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }));

  $('#toggleBookBtn')?.addEventListener('click', () => toggleFlag('bookmarks', q));
  $('#toggleDoubtBtn')?.addEventListener('click', () => toggleFlag('doubtful', q));
  $('#finishExamEarlyBtn')?.addEventListener('click', finishQuizSession);
  $('#unlockFromQuizBtn')?.addEventListener('click', openVipStoreSheet);
  $('#quizAiTutorBtn')?.addEventListener('click', () => openAiTutorSheet({ questionId: q.id, contextTitle: `سوال ${sub?.name || ''}` }));

  $('#prevQBtn')?.addEventListener('click', () => {
    if (qz.index > 0) { qz.index--; qz.qStartedAt = Date.now(); qz.animateNext = true; renderQuizRunner(); }
  });
  $('#nextQBtn')?.addEventListener('click', () => {
    if (qz.index < qz.questions.length - 1) { qz.index++; qz.qStartedAt = Date.now(); qz.animateNext = true; renderQuizRunner(); }
    else finishQuizSession();
  });

  // سوایپ هوشمند (نادیده گرفتن هنگام انتخاب متن)
  const card = $('#swipeQuestionCard');
  let touchStartX = 0;
  card?.addEventListener('touchstart', (e) => { touchStartX = e.changedTouches[0].clientX; }, { passive: true });
  card?.addEventListener('touchend', (e) => {
    if (window.getSelection && window.getSelection().toString().trim().length > 0) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    if (Math.abs(dx) > 75) {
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
    renderQuizRunner();
    try {
      const res = await api('/api/quiz/submit-exam', {
        method: 'POST',
        body: JSON.stringify({
          questionIds: qz.questions.map(q => q.id),
          answers: qz.answers,
          elapsedSec: qz.elapsedSec
        })
      });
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
      if (res.summary.pct >= 60) launchConfetti();
      bootstrapApp({ silent: true });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      qz.submitting = false;
      renderQuizRunner();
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
  const pct = total ? Math.max(0, Math.round(((correct * 3 - wrong) / (total * 3)) * 100)) : 0;
  qz.examSummary = { total, correct, wrong, blank, pct, score600: Math.round((pct / 100) * 600) };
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
      <span class="tag tag-amber" style="margin-bottom:8px;background:rgba(245,158,11,0.22);color:#fcd34d;">کارنامه هوشمند ${esc(qz.title)}</span>
      <div style="font-size:2.4rem;font-weight:900;line-height:1.1;margin:6px 0;">${faNum(s.score600)} <span style="font-size:1rem;opacity:0.75;">/ ۶۰۰</span></div>
      <div style="font-size:0.85rem;color:#34d399;font-weight:800;margin-bottom:4px;">درصد با نمره منفی: ${faNum(s.pct)}٪</div>
      <div style="font-size:0.78rem;color:rgba(226,232,240,0.82);">تخمین جایگاه: ${estRank}</div>
      ${s.xpGained ? `<div style="margin-top:6px;font-size:0.74rem;color:#fcd34d;">+${faNum(s.xpGained)} امتیاز XP ثبت شد</div>` : ''}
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

    <div class="tile tile-wide" style="margin-bottom:14px;" id="startDueFsrsCard">
      <div class="tile-row-flex">
        <div>
          <div class="tile-title">الگوریتم مرور فاصله‌دار FSRS فعال است</div>
          <div class="tile-sub">${m.dueReviewCount ? `${faNum(m.dueReviewCount)} سوال آماده تثبیت در حافظه بلندمدت دارید` : 'همه مرورهای امروز انجام شده؛ تست جدید بزنید!'}</div>
        </div>
        <button class="btn btn-primary" style="padding:8px 13px;font-size:0.76rem;">شروع مرور</button>
      </div>
    </div>

    <div class="section-head">
      <h2><span class="material-symbols-rounded">local_fire_department</span>نقشه حرارتی تسلط بر دروس</h2>
    </div>

    <div class="heatmap-grid">
      ${activeSubjects.map(s => {
        const pct = s.solvedQuestions ? Math.round((s.correctQuestions / s.solvedQuestions) * 100) : null;
        const color = pct === null ? '#64748b' : pct >= 75 ? '#10b981' : pct >= 45 ? '#f59e0b' : '#f43f5e';
        const status = pct === null ? 'شروع نشده' : pct >= 75 ? 'تسلط بالا' : pct >= 45 ? 'نیاز به تمرین' : 'نقطه ضعف بحرانی';
        return `
          <div class="heat-cell">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="font-size:0.84rem;">${esc(s.name)}</strong>
              <span style="font-size:0.75rem;font-weight:800;color:${color};">${pct === null ? '—' : faNum(pct) + '٪'}</span>
            </div>
            <div style="font-size:0.68rem;color:var(--text-muted);margin-top:3px;">${status} (${faNum(s.solvedQuestions)} از ${faNum(s.availableQuestions)})</div>
            <div class="heat-bar"><span style="width:${pct ?? 6}%;background:${color};"></span></div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  $('#startDueFsrsCard')?.addEventListener('click', () => {
    launchQuizFromServer({ mode: 'study', source: state.user && m.dueReviewCount ? 'fsrs' : 'smart', count: 20, title: 'مرور هوشمند FSRS' });
  });
}

// ================= ویو ۷: پروفایل =================
function renderProfile() {
  const u = state.user;
  if (!u) {
    $('#view-profile').innerHTML = `
      <div class="tile tile-wide hero-tile" style="text-align:center;padding:24px 18px;margin-bottom:14px;">
        <div class="brand-avatar" style="margin:0 auto 12px;width:58px;height:58px;border-radius:20px;">
          <span class="material-symbols-rounded" style="font-size:30px;">person</span>
        </div>
        <div style="font-size:1.1rem;font-weight:900;margin-bottom:6px;">ورود به حساب رزیدنت‌پرو ۵۴</div>
        <div style="font-size:0.78rem;color:rgba(226,232,240,0.8);margin-bottom:16px;">برای ذخیره ابری پیشرفت FSRS، خرید اشتراک VIP یا باز کردن پنل مدیریت وارد شوید.</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;">
          <button class="btn btn-primary" id="profOpenLoginBtn">ورود به حساب</button>
          <button class="btn btn-emerald" id="profOpenRegBtn">ثبت‌نام سریع</button>
        </div>
      </div>
      <div class="tile tile-wide" id="profVipPreview">
        <div class="tile-row-flex">
          <div>
            <div class="tile-title" style="color:var(--amber-text);">تعرفه اشتراک‌های VIP دوره ۵۴</div>
            <div class="tile-sub">مشاهده پلن‌ها و پرداخت آنلاین</div>
          </div>
          <span class="material-symbols-rounded" style="color:var(--amber-text);">workspace_premium</span>
        </div>
      </div>
    `;
    $('#profOpenLoginBtn').addEventListener('click', () => openAuthSheet('login'));
    $('#profOpenRegBtn').addEventListener('click', () => openAuthSheet('register'));
    $('#profVipPreview').addEventListener('click', openVipStoreSheet);
    return;
  }

  $('#view-profile').innerHTML = `
    <div class="tile tile-wide hero-tile" style="margin-bottom:12px;">
      <div class="tile-row-flex">
        <div style="display:flex;align-items:center;gap:12px;">
          <div class="brand-avatar" style="width:52px;height:52px;border-radius:18px;font-size:1.2rem;font-weight:900;">${esc(u.name.slice(0, 1))}</div>
          <div>
            <div style="font-size:1rem;font-weight:900;">${esc(u.name)}</div>
            <div style="font-size:0.78rem;color:rgba(226,232,240,0.8);">${esc(u.phone)}</div>
            <div style="display:flex;gap:6px;margin-top:6px;">
              ${u.isVip ? `<span class="mini-chip vip">VIP فعال (${faNum(u.vipDaysLeft)} روز)</span>` : '<span class="mini-chip" style="background:rgba(255,255,255,0.16);color:#fff;">کاربر عادی</span>'}
              ${u.isAdmin ? '<span class="mini-chip admin">ADMIN</span>' : ''}
            </div>
          </div>
        </div>
        <div style="text-align:center;">
          <div style="font-size:1.15rem;font-weight:900;color:#fcd34d;">${faNum(u.xp)}</div>
          <div style="font-size:0.65rem;opacity:0.75;">امتیاز XP</div>
        </div>
      </div>
    </div>

    <div style="display:grid;gap:10px;">
      ${u.isAdmin ? `
        <div class="tile tile-holo" id="profOpenAdminHub">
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
        <div class="tile" id="profUnlockAdminCodeBtn">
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

      <div class="tile" id="profVipStoreBtn">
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

      <button class="btn btn-danger btn-full" id="profLogoutBtn">
        <span class="material-symbols-rounded">logout</span>
        خروج از حساب کاربری
      </button>
    </div>
  `;

  $('#profOpenAdminHub')?.addEventListener('click', () => navigate('admin'));
  $('#profUnlockAdminCodeBtn')?.addEventListener('click', openAdminUnlockSheet);
  $('#profVipStoreBtn')?.addEventListener('click', openVipStoreSheet);
  $('#profLogoutBtn')?.addEventListener('click', async () => {
    state.token = null;
    state.user = null;
    state.userStats = null;
    localStorage.removeItem('resipro_token');
    await idbHelper.clearAll();
    showToast('از حساب کاربری خارج شدید.');
    bootstrapApp();
  });
}

// ================= احراز هویت (بدون افشای رمز ادمین + ادغام پیشرفت مهمان) =================
async function syncGuestProgressIfAny() {
  const g = state.guestProgress;
  const hasAny = Object.keys(g.answers || {}).length > 0 || (g.bookmarks || []).length > 0 || (g.doubtful || []).length > 0 || Object.keys(g.highlights || {}).length > 0;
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
        • شماره: <code dir="ltr">09121111111</code> / رمز: <code dir="ltr">123456</code>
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
      localStorage.setItem('resipro_token', res.token);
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
      <button type="submit" class="btn btn-emerald btn-full"><span class="material-symbols-rounded">lock_open</span>تایید و باز کردن پنل</button>
    </form>
  `);
  $('#adminCodeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = new FormData(e.target).get('code');
    try {
      const res = await api('/api/auth/unlock-admin', { method: 'POST', body: JSON.stringify({ code }) });
      state.token = res.token;
      localStorage.setItem('resipro_token', res.token);
      closeSheet();
      launchConfetti();
      showToast(res.message, 'success');
      await bootstrapApp();
      navigate('admin');
    } catch (err) {
      showToast(err.message, 'error');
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

    host.innerHTML = `
      <div style="margin-bottom:12px;">
        ${state.plans.map(p => `
          <div class="plan-tile ${p.id === selectedPlanId ? 'selected' : ''}" data-pick-plan="${p.id}">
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

      <div style="display:flex;gap:7px;margin-bottom:12px;">
        <input id="couponInput" class="form-input" dir="ltr" placeholder="کد تخفیف (مثلاً RESI54)" value="${esc(appliedCoupon?.code || '')}" />
        <button class="btn btn-ghost" id="applyCouponBtn" style="flex-shrink:0;">اعمال</button>
      </div>

      <button class="btn ${finalPrice === 0 ? 'btn-emerald' : 'btn-gold'} btn-full" id="payNowBtn">
        <span class="material-symbols-rounded">${finalPrice === 0 ? 'verified' : 'credit_card'}</span>
        ${finalPrice === 0 ? 'فعال‌سازی رایگان اشتراک (تخفیف ۱۰۰٪)' : `پرداخت آنلاین ${faNum(finalPrice)} تومان${discountPct ? ` (${faNum(discountPct)}٪ تخفیف)` : ''}`}
      </button>
      <div style="text-align:center;font-size:0.69rem;color:var(--text-muted);margin-top:8px;">
        حالت درگاه فعلی: ${state.paymentMode === 'sandbox' ? 'آزمایشی (Sandbox)' : state.paymentMode.toUpperCase()} • فعال‌سازی آنی
      </div>
    `;

    $$('[data-pick-plan]', host).forEach(el => el.addEventListener('click', () => {
      selectedPlanId = el.dataset.pickPlan;
      renderStoreBody();
    }));

    $('#applyCouponBtn', host).addEventListener('click', async () => {
      const code = $('#couponInput', host).value.trim();
      if (!code) return;
      try {
        const res = await api('/api/payment/coupon', { method: 'POST', body: JSON.stringify({ code }) });
        appliedCoupon = res.coupon;
        showToast(`کد تخفیف ${res.coupon.percent}٪ اعمال شد!`, 'success');
        renderStoreBody();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('#payNowBtn', host).addEventListener('click', async () => {
      if (!state.user) {
        showToast('برای خرید اشتراک ابتدا وارد حساب خود شوید.', 'info');
        return openAuthSheet('login');
      }
      const btn = $('#payNowBtn', host);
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
      <button class="btn btn-emerald btn-full" id="sbxSuccessBtn"><span class="material-symbols-rounded">verified</span>تکمیل پرداخت موفق و فعال‌سازی VIP</button>
      <button class="btn btn-danger btn-full" id="sbxCancelBtn">انصراف از پرداخت</button>
    </div>
  `);

  $('#sbxSuccessBtn').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      const res = await api('/api/payment/sandbox-complete', { method: 'POST', body: JSON.stringify({ orderId: order.orderId, success: true }) });
      closeSheet();
      launchConfetti();
      showToast(`${res.message} (رهگیری: ${res.refId})`, 'success');
      await bootstrapApp();
    } catch (err) {
      showToast(err.message, 'error');
      e.currentTarget.disabled = false;
    }
  });
  $('#sbxCancelBtn').addEventListener('click', async () => {
    await api('/api/payment/sandbox-complete', { method: 'POST', body: JSON.stringify({ orderId: order.orderId, success: false }) }).catch(() => {});
    closeSheet();
    showToast('پرداخت لغو شد.', 'error');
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
  container.innerHTML = `
    <div class="admin-tabs">
      <button class="admin-tab-btn ${state.adminTab === 'overview' ? 'active' : ''}" data-atab="overview">داشبورد</button>
      <button class="admin-tab-btn ${state.adminTab === 'questions' ? 'active' : ''}" data-atab="questions">سوالات (${faNum(d.stats.totalQuestions)})</button>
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
    ${d.recentPayments.length ? d.recentPayments.map(p => `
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

async function renderAdminQuestionsTab() {
  const body = $('#adminTabBody');
  const aq = state.adminQ;
  body.innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
      <button class="btn btn-primary" id="admAddQBtn"><span class="material-symbols-rounded">add</span>تست جدید</button>
      <button class="btn btn-emerald" id="admBulkQBtn"><span class="material-symbols-rounded">upload_file</span>ایمپورت CSV / JSON</button>
    </div>
    <div class="search-bar-row">
      <input id="admQSearch" class="form-input" placeholder="جستجو در متن، مبحث یا شناسه سوال..." value="${esc(aq.search)}" />
      <select id="admQSub" class="form-select" style="width:130px;flex-shrink:0;">
        <option value="all">همه دروس</option>
        ${state.subjects.map(s => `<option value="${s.id}" ${aq.subjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
      </select>
    </div>
    <div id="admQListArea"><div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال بارگذاری...</p></div></div>
  `;

  $('#admAddQBtn').addEventListener('click', () => openQuestionFormSheet(null));
  $('#admBulkQBtn').addEventListener('click', openBulkImportSheet);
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

async function loadAdminQuestionsPage() {
  const area = $('#admQListArea');
  if (!area) return;
  const aq = state.adminQ;
  try {
    const params = new URLSearchParams({ page: String(aq.page), limit: String(aq.limit), subjectId: aq.subjectId });
    if (aq.search.trim()) params.set('search', aq.search.trim());
    const res = await api(`/api/admin/questions?${params.toString()}`);
    aq.items = res.items || [];
    aq.pagination = res.pagination || { page: 1, total: 0, totalPages: 1 };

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
                <button class="icon-btn small" style="color:var(--accent);" data-edit-q="${q.id}" title="ویرایش سوال"><span class="material-symbols-rounded" style="font-size:17px;">edit</span></button>
                <button class="icon-btn small" style="color:var(--rose-text);" data-del-q="${q.id}" title="حذف سوال"><span class="material-symbols-rounded" style="font-size:17px;">delete</span></button>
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
        const detail = await api(`/api/admin/questions/${btn.dataset.editQ}`);
        openQuestionFormSheet(detail.question);
      } catch (err) { showToast(err.message, 'error'); }
    }));

    $$('[data-del-q]', area).forEach(btn => btn.addEventListener('click', async () => {
      if (!confirm('آیا از حذف دائمی این سوال مطمئن هستید؟')) return;
      try {
        await api(`/api/admin/questions/${btn.dataset.delQ}`, { method: 'DELETE' });
        showToast('سوال حذف شد.');
        bootstrapApp({ silent: true });
        loadAdminQuestionsPage();
      } catch (err) { showToast(err.message, 'error'); }
    }));

    $('#admQPrev', area)?.addEventListener('click', () => { aq.page--; loadAdminQuestionsPage(); });
    $('#admQNext', area)?.addEventListener('click', () => { aq.page++; loadAdminQuestionsPage(); });
  } catch (err) {
    area.innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`;
  }
}

async function renderAdminLessonsTab() {
  const body = $('#adminTabBody');
  body.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال بارگذاری درسنامه‌ها...</p></div>`;
  try {
    const res = await api('/api/admin/lessons');
    state.adminLessons = res.items || [];
    body.innerHTML = `
      <button class="btn btn-emerald btn-full" style="margin-bottom:12px;" id="admAddLBtn"><span class="material-symbols-rounded">post_add</span>انتشار درسنامه بالینی جدید</button>
      ${state.adminLessons.map(l => {
        const sub = state.subjects.find(s => s.id === l.subjectId);
        return `
          <div class="admin-list-item">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
              <div style="display:flex;gap:5px;">
                <span class="tag tag-accent">${esc(sub?.name || l.subjectId)}</span>
                ${l.isVip ? '<span class="tag tag-vip">VIP</span>' : '<span class="tag tag-free">رایگان</span>'}
              </div>
              <div style="display:flex;gap:5px;">
                <button class="icon-btn small" style="color:var(--accent);" data-edit-l="${l.id}"><span class="material-symbols-rounded" style="font-size:17px;">edit</span></button>
                <button class="icon-btn small" style="color:var(--rose-text);" data-del-l="${l.id}"><span class="material-symbols-rounded" style="font-size:17px;">delete</span></button>
              </div>
            </div>
            <strong style="font-size:0.84rem;">${esc(l.title)}</strong>
          </div>
        `;
      }).join('')}
    `;
    $('#admAddLBtn').addEventListener('click', () => openLessonFormSheet(null));
    $$('[data-edit-l]').forEach(btn => btn.addEventListener('click', () => {
      const target = state.adminLessons.find(x => x.id === btn.dataset.editL);
      if (target) openLessonFormSheet(target);
    }));
    $$('[data-del-l]').forEach(btn => btn.addEventListener('click', async () => {
      if (!confirm('این درسنامه حذف شود؟')) return;
      await api(`/api/admin/lessons/${btn.dataset.delL}`, { method: 'DELETE' });
      showToast('درسنامه حذف شد.');
      bootstrapApp({ silent: true });
      renderAdminLessonsTab();
    }));
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function renderAdminUsersTab(d) {
  const body = $('#adminTabBody');
  const au = state.adminU;
  body.innerHTML = `
    <div class="reader-box" style="margin-bottom:12px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong style="font-size:0.86rem;">🔑 کدهای بازکردن پنل ادمین</strong>
        <button class="pill-btn install-btn" id="admNewCodeBtn">+ ساخت کد</button>
      </div>
      ${d.adminCodes.map(c => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:12px;background:var(--bg-surface-2);margin-bottom:6px;">
          <div>
            <code dir="ltr" style="font-weight:900;color:var(--emerald-text);">${esc(c.code)}</code>
            <div style="font-size:0.69rem;color:var(--text-muted);">${esc(c.label)} • مصرف: ${faNum(c.usedCount)} از ${faNum(c.maxUses)}</div>
          </div>
          <button class="icon-btn small" style="color:var(--rose-text);" data-del-code="${esc(c.code)}"><span class="material-symbols-rounded" style="font-size:16px;">delete</span></button>
        </div>
      `).join('')}
    </div>

    <div class="search-bar-row">
      <input id="admUSearch" class="form-input" placeholder="جستجوی کاربر با نام یا شماره موبایل..." value="${esc(au.search)}" />
    </div>
    <div id="admUListArea"><div class="empty-state"><span class="material-symbols-rounded">sync</span></div></div>
  `;

  $('#admNewCodeBtn').addEventListener('click', openCreateAdminCodeSheet);
  $$('[data-del-code]').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('این کد ادمین حذف شود؟')) return;
    await api(`/api/admin/codes/${encodeURIComponent(btn.dataset.delCode)}`, { method: 'DELETE' });
    showToast('کد ادمین حذف شد.');
    renderAdmin();
  }));
  $('#admUSearch').addEventListener('input', (e) => {
    au.search = e.target.value;
    au.page = 1;
    clearTimeout(admSearchTimer);
    admSearchTimer = setTimeout(loadAdminUsersPage, 350);
  });

  loadAdminUsersPage();
}

async function loadAdminUsersPage() {
  const area = $('#admUListArea');
  if (!area) return;
  const au = state.adminU;
  try {
    const params = new URLSearchParams({ page: String(au.page), limit: String(au.limit) });
    if (au.search.trim()) params.set('search', au.search.trim());
    const res = await api(`/api/admin/users?${params.toString()}`);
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
            <button class="pill-btn" style="background:var(--amber-soft);color:var(--amber-text);" data-grant-vip="${u.id}" data-days="30">+۳۰ روز VIP</button>
            ${u.isVip && !u.isAdmin ? `<button class="pill-btn" style="background:var(--rose-soft);color:var(--rose-text);" data-grant-vip="${u.id}" data-days="0">لغو VIP</button>` : ''}
            <button class="pill-btn" style="background:var(--emerald-soft);color:var(--emerald-text);" data-toggle-role="${u.id}" data-next-role="${u.isAdmin ? 'user' : 'admin'}">${u.isAdmin ? 'لغو ادمین' : 'ارتقا به ادمین'}</button>
          </div>
        </div>
      `).join('')}
      <div class="pagination-bar">
        <button class="btn btn-ghost" style="padding:7px 12px;font-size:0.75rem;" id="admUPrev" ${au.pagination.page <= 1 ? 'disabled' : ''}>قبلی</button>
        <span>صفحه ${faNum(au.pagination.page)} از ${faNum(au.pagination.totalPages)} (${faNum(au.pagination.total)} کاربر)</span>
        <button class="btn btn-ghost" style="padding:7px 12px;font-size:0.75rem;" id="admUNext" ${au.pagination.page >= au.pagination.totalPages ? 'disabled' : ''}>بعدی</button>
      </div>
    `;

    $$('[data-grant-vip]', area).forEach(btn => btn.addEventListener('click', async () => {
      const days = Number(btn.dataset.days);
      await api(`/api/admin/users/${btn.dataset.grantVip}`, { method: 'PATCH', body: JSON.stringify({ grantVipDays: days }) });
      showToast(days > 0 ? `${faNum(days)} روز VIP شارژ شد.` : 'اشتراک VIP لغو شد.', 'success');
      loadAdminUsersPage();
    }));
    $$('[data-toggle-role]', area).forEach(btn => btn.addEventListener('click', async () => {
      try {
        await api(`/api/admin/users/${btn.dataset.toggleRole}`, { method: 'PATCH', body: JSON.stringify({ role: btn.dataset.nextRole }) });
        showToast('نقش کاربری تغییر یافت.', 'success');
        loadAdminUsersPage();
      } catch (err) { showToast(err.message, 'error'); }
    }));
    $('#admUPrev', area)?.addEventListener('click', () => { au.page--; loadAdminUsersPage(); });
    $('#admUNext', area)?.addEventListener('click', () => { au.page++; loadAdminUsersPage(); });
  } catch (err) {
    area.innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`;
  }
}

function renderAdminSettingsTab(d) {
  const body = $('#adminTabBody');
  const meta = d.meta || state.meta || {};
  body.innerHTML = `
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
      const fd = new FormData(e.target);
      try {
        const res = await api('/api/admin/coupons', { method: 'POST', body: JSON.stringify({ code: fd.get('code'), percent: Number(fd.get('percent')), label: fd.get('label') }) });
        closeSheet();
        showToast(res.message, 'success');
        renderAdmin();
      } catch (err) { showToast(err.message, 'error'); }
    });
  });

  $$('[data-del-coupon]').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('این کد تخفیف حذف شود؟')) return;
    await api(`/api/admin/coupons/${encodeURIComponent(btn.dataset.delCoupon)}`, { method: 'DELETE' });
    showToast('کد تخفیف حذف شد.');
    renderAdmin();
  }));

  $('#admMetaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/admin/meta', { method: 'PATCH', body: JSON.stringify({ appName: fd.get('appName'), examCycle: Number(fd.get('examCycle')), examDate: fd.get('examDate') }) });
      state.meta = res.meta;
      showToast(res.message, 'success');
      updateHeaderAndNav();
    } catch (err) { showToast(err.message, 'error'); }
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
            ${state.subjects.map(s => `<option value="${s.id}" ${s.id === q.subjectId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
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
        ? await api(`/api/admin/questions/${q.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : await api('/api/admin/questions', { method: 'POST', body: JSON.stringify(body) });
      closeSheet();
      showToast(res.message, 'success');
      bootstrapApp({ silent: true });
      if (state.adminTab === 'questions') loadAdminQuestionsPage();
      else renderAdmin();
    } catch (err) { showToast(err.message, 'error'); }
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
  if (cur.length > 0 || row.length > 0) { row.push(cur); rows.push(row); }
  if (rows.length < 2) return [];

  const headers = rows[0].map(h => h.trim());
  const out = [];
  for (let r = 1; r < rows.length; r++) {
    if (rows[r].every(c => !String(c || '').trim())) continue;
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = (rows[r][idx] || '').trim(); });
    const opts = obj.options
      ? (() => { try { return JSON.parse(obj.options); } catch { return []; } })()
      : [obj.opt0 || '', obj.opt1 || '', obj.opt2 || '', obj.opt3 || ''];
    out.push({
      subjectId: obj.subjectId || 'internal',
      subtopic: obj.subtopic || 'عمومی',
      year: obj.year || 'دوره ۵۴',
      difficulty: obj.difficulty || 'medium',
      reference: obj.reference || '',
      stem: obj.stem || '',
      options: opts,
      correctIndex: Number(obj.correctIndex || 0),
      explanation: obj.explanation || '',
      trapNote: obj.trapNote || '',
      imageUrl: obj.imageUrl || null,
      isVip: String(obj.isVip).toLowerCase() === 'true' || obj.isVip === '1',
      cycle54Tag: String(obj.cycle54Tag).toLowerCase() === 'true' || obj.cycle54Tag === '1'
    });
  }
  return out;
}

function downloadTextFile(filename, text, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob(['\uFEFF' + text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openBulkImportSheet() {
  let loadedQuestions = null;

  openSheet('ایمپورت هوشمند تا ۵,۰۰۰+ سوال (JSON / CSV)', `
    <p style="font-size:0.76rem;color:var(--text-secondary);line-height:1.65;margin-bottom:10px;">
      فایل <strong>JSON</strong> یا <strong>CSV (اکسل UTF-8)</strong> خود را انتخاب کنید. سیستم به‌صورت خودکار سوالات را در بسته‌های <strong>۲۵۰تایی</strong> به PostgreSQL ارسال کرده و سوالات تکراری را رد می‌کند.
    </p>

    <div style="display:flex;gap:7px;margin-bottom:10px;">
      <button class="btn btn-ghost" style="flex:1;padding:8px;font-size:0.74rem;" id="dlSampleCsv">دانلود قالب CSV</button>
      <button class="btn btn-ghost" style="flex:1;padding:8px;font-size:0.74rem;" id="dlSampleJson">دانلود قالب JSON</button>
    </div>

    <div class="form-group">
      <label class="form-label">انتخاب فایل (.json یا .csv)</label>
      <input type="file" id="bulkFileInput" accept=".json,.csv,text/csv,application/json" class="form-input" />
    </div>

    <div class="form-group">
      <label class="form-label">یا جای‌گذاری مستقیم JSON (برای بسته‌های کوچک)</label>
      <textarea id="bulkJsonArea" class="form-textarea" dir="ltr" style="min-height:110px;font-family:monospace;font-size:0.74rem;" placeholder='[{"subjectId":"internal","stem":"...","options":["الف","ب","ج","د"],"correctIndex":0,"explanation":"..."}]'></textarea>
    </div>

    <div id="bulkFileStatus" style="font-size:0.75rem;color:var(--accent);margin-bottom:10px;"></div>

    <button class="btn btn-emerald btn-full" id="startBulkBtn">
      <span class="material-symbols-rounded">cloud_upload</span>
      شروع ایمپورت تکه‌بندی‌شده به PostgreSQL
    </button>

    <div id="bulkProgressWrap" class="progress-box hidden">
      <div style="display:flex;justify-content:space-between;font-size:0.75rem;font-weight:800;">
        <span id="bulkProgLabel">در حال ارسال...</span>
        <span id="bulkProgPct">0%</span>
      </div>
      <div class="progress-track"><div id="bulkProgFill" class="progress-fill" style="width:0%;"></div></div>
      <div id="bulkProgReport" style="font-size:0.73rem;color:var(--text-secondary);line-height:1.7;"></div>
    </div>
  `);

  $('#dlSampleCsv').addEventListener('click', () => {
    const csv = `subjectId,subtopic,year,difficulty,reference,stem,opt0,opt1,opt2,opt3,correctIndex,explanation,trapNote,isVip,cycle54Tag,imageUrl\ninternal,قلب و عروق,دوره ۵۴,medium,هریسون ۲۲,"متن نمونه سوال قلب...","گزینه الف","گزینه ب","گزینه ج","گزینه د",2,"توضیح تشریحی کامل","تله طراح",false,true,`;
    downloadTextFile('resipro-questions-template.csv', csv, 'text/csv;charset=utf-8');
  });

  $('#dlSampleJson').addEventListener('click', () => {
    const sample = [{
      subjectId: 'internal', subtopic: 'قلب و عروق', year: 'دوره ۵۴', difficulty: 'medium',
      reference: 'هریسون ۲۲', stem: 'متن نمونه سوال قلب...',
      options: ['گزینه الف', 'گزینه ب', 'گزینه ج', 'گزینه د'], correctIndex: 0,
      explanation: 'توضیح تشریحی کامل', trapNote: 'نکته تله طراح', isVip: false, cycle54Tag: true, imageUrl: ''
    }];
    downloadTextFile('resipro-questions-template.json', JSON.stringify(sample, null, 2), 'application/json;charset=utf-8');
  });

  $('#bulkFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      loadedQuestions = file.name.toLowerCase().endsWith('.csv') ? parseCsvRfc4180(text) : JSON.parse(text);
      if (!Array.isArray(loadedQuestions)) throw new Error('ساختار فایل باید آرایه‌ای از سوالات باشد.');
      $('#bulkFileStatus').textContent = `✓ فایل «${file.name}» خوانده شد: ${faNum(loadedQuestions.length)} سوال آماده ایمپورت است.`;
    } catch (err) {
      loadedQuestions = null;
      $('#bulkFileStatus').textContent = '';
      showToast('خطا در خواندن فایل: ' + err.message, 'error');
    }
  });

  $('#startBulkBtn').addEventListener('click', async () => {
    let items = loadedQuestions;
    if (!items) {
      const raw = $('#bulkJsonArea').value.trim();
      if (!raw) return showToast('ابتدا یک فایل انتخاب کنید یا JSON وارد کنید.', 'error');
      try { items = JSON.parse(raw); } catch (err) { return showToast('فرمت JSON نامعتبر است: ' + err.message, 'error'); }
    }
    if (!Array.isArray(items) || items.length === 0) return showToast('سوالی در فایل یافت نشد.', 'error');

    const btn = $('#startBulkBtn');
    btn.disabled = true;
    $('#bulkProgressWrap').classList.remove('hidden');

    const CHUNK = 250;
    const totalChunks = Math.ceil(items.length / CHUNK);
    let totalAdded = 0, totalDup = 0, totalInvalid = 0;
    const allErrors = [];

    for (let c = 0; c < totalChunks; c++) {
      const slice = items.slice(c * CHUNK, (c + 1) * CHUNK);
      $('#bulkProgLabel').textContent = `بسته ${faNum(c + 1)} از ${faNum(totalChunks)}...`;
      try {
        const res = await api('/api/admin/questions/bulk', { method: 'POST', body: JSON.stringify({ questions: slice }) });
        totalAdded += res.added || 0;
        totalDup += res.skippedDuplicates || 0;
        totalInvalid += res.invalidCount || 0;
        if (Array.isArray(res.errors)) allErrors.push(...res.errors.slice(0, 3));
      } catch (err) {
        allErrors.push(`خطای بسته ${c + 1}: ${err.message}`);
      }
      const pct = Math.round(((c + 1) / totalChunks) * 100);
      $('#bulkProgPct').textContent = `${pct}%`;
      $('#bulkProgFill').style.width = `${pct}%`;
      $('#bulkProgReport').innerHTML = `اضافه‌شده: <strong>${faNum(totalAdded)}</strong> • تکراری ردشده: <strong>${faNum(totalDup)}</strong> • نامعتبر: <strong>${faNum(totalInvalid)}</strong>`;
    }

    $('#bulkProgLabel').textContent = 'ایمپورت تکمیل شد!';
    if (allErrors.length) {
      $('#bulkProgReport').innerHTML += `<br/><span style="color:var(--rose-text);">${esc(allErrors.slice(0, 5).join(' | '))}</span>`;
    }
    btn.disabled = false;
    if (totalAdded > 0) launchConfetti();
    showToast(`${faNum(totalAdded)} سوال جدید وارد دیتابیس شد.`, 'success');
    await bootstrapApp({ silent: true });
    if (state.adminTab === 'questions') loadAdminQuestionsPage();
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
          ${state.subjects.map(s => `<option value="${s.id}" ${s.id === l.subjectId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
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
        ? await api(`/api/admin/lessons/${l.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : await api('/api/admin/lessons', { method: 'POST', body: JSON.stringify(body) });
      closeSheet();
      showToast(res.message, 'success');
      bootstrapApp({ silent: true });
      renderAdminLessonsTab();
    } catch (err) { showToast(err.message, 'error'); }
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
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/admin/codes', { method: 'POST', body: JSON.stringify({ label: fd.get('label'), code: fd.get('code'), maxUses: Number(fd.get('maxUses')) }) });
      closeSheet();
      showToast(res.message, 'success');
      renderAdmin();
    } catch (err) { showToast(err.message, 'error'); }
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
  }
}

async function bootstrapApp({ silent = false } = {}) {
  try {
    const data = await api('/api/bootstrap');
    if (data.tokenExpired && state.token) {
      state.token = null;
      localStorage.removeItem('resipro_token');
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
    updateHeaderAndNav();
    if (!silent) renderCurrentView();
  } catch (err) {
    if (!silent) showToast('خطا در دریافت اطلاعات: ' + err.message, 'error');
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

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

(async function init() {
  applyTheme(state.theme);
  await bootstrapApp();

  const params = new URLSearchParams(window.location.search);
  if (params.get('payment') === 'success') {
    launchConfetti();
    showToast(`پرداخت موفق بود و اشتراک VIP فعال شد! (رهگیری: ${params.get('ref') || ''})`, 'success');
    history.replaceState({}, '', '/');
  } else if (params.get('payment') === 'failed') {
    showToast('تراکنش پرداخت ناموفق بود یا لغو شد.', 'error');
    history.replaceState({}, '', '/');
  }

  setTimeout(() => {
    $('#splashScreen')?.classList.add('fade-out');
    setTimeout(() => $('#splashScreen')?.remove(), 550);
  }, 750);
})();
