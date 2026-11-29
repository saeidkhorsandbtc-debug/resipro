/* =====================================================================
   رزیدنت‌پرو ۵۴ — هسته نرم‌افزار PWA بومی اندرویدی
   ===================================================================== */

const state = {
  token: localStorage.getItem('resipro_token') || null,
  theme: localStorage.getItem('resipro_theme') || 'amoled',
  deferredPrompt: null,
  currentTab: 'home',
  currentView: 'home',
  viewHistory: [],
  meta: null,
  paymentMode: 'sandbox',
  user: null,
  subjects: [],
  plans: [],
  lessons: [],
  questions: [],
  // فیلترها
  subjectFilterMode: 'all', // all | top5 | c54
  lessonSubjectFilter: 'all',
  quizSubjectFilter: 'all',
  // درسنامه فعال
  activeLessonId: null,
  readerFontSize: 15,
  // آزمون فعال
  quiz: null,
  quizTimerInterval: null,
  // پنل ادمین
  adminTab: 'overview', // overview | questions | lessons | users
  adminData: null,
  // پیشرفت محلی مهمان (در صورت عدم ورود)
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

function getProgress() {
  return state.user?.progress || state.guestProgress;
}

function saveGuestProgress() {
  localStorage.setItem('resipro_guest_progress', JSON.stringify(state.guestProgress));
}

// ================= ارتباط با سرور =================
async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ارتباط با سرور');
  }
  return data;
}

// ================= سیستم Toast / Snackbar =================
function showToast(message, type = 'info') {
  const box = $('#toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const icon = type === 'success' ? 'check_circle' : type === 'error' ? 'error' : 'info';
  el.innerHTML = `<span class="material-symbols-rounded" style="font-size:20px;color:${type === 'success' ? '#34d399' : type === 'error' ? '#fb7185' : '#38bdf8'}">${icon}</span><span>${esc(message)}</span>`;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(12px)';
    el.style.transition = 'all 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3200);
}

// ================= انیمیشن کنفتی (Confetti Engine) =================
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

// ================= افکت موج متریال (Ripple) =================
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
  host.style.position = host.style.position || 'relative';
  host.style.overflow = 'hidden';
  host.appendChild(wave);
  setTimeout(() => wave.remove(), 600);
});

// ================= سیستم شیت کشویی اندرویدی (Bottom Sheet) =================
function openSheet(title, htmlContent) {
  $('#sheetTitle').textContent = title;
  $('#sheetContent').innerHTML = htmlContent;
  const overlay = $('#sheetOverlay');
  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => overlay.classList.add('open'));
}

function closeSheet() {
  const overlay = $('#sheetOverlay');
  overlay.classList.remove('open');
  overlay.setAttribute('aria-hidden', 'true');
  setTimeout(() => overlay.classList.add('hidden'), 300);
}

$('#sheetCloseBtn').addEventListener('click', closeSheet);
$('#sheetOverlay').addEventListener('click', (e) => {
  if (e.target === $('#sheetOverlay')) closeSheet();
});

// ================= مدیریت تم AMOLED / روشن =================
function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('resipro_theme', theme);
  $('#themeIcon').textContent = theme === 'amoled' ? 'light_mode' : 'dark_mode';
  $('#metaThemeColor').setAttribute('content', theme === 'amoled' ? '#05070b' : '#f3f6fb');
}
$('#themeToggleBtn').addEventListener('click', () => {
  applyTheme(state.theme === 'amoled' ? 'light' : 'amoled');
  showToast(state.theme === 'amoled' ? 'حالت شب AMOLED (مناسب کشیک) فعال شد' : 'حالت روشن کلینیکال فعال شد');
});

// ================= ناوبری و مدیریت صفحات =================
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

  const titles = {
    home: ['رزیدنت‌پرو ۵۴', u ? `سلام ${u.name}` : 'آمادگی آزمون دوره ۵۴ (۱۴۰۶)'],
    lessons: ['درسنامه‌های بالینی', 'خلاصه‌های High-Yield + جداول DDx'],
    'lesson-reader': ['مطالعه درسنامه', 'حالت تمرکز با هایلایتر هوشمند'],
    'quiz-hub': ['مرکز تست و آزمون', 'بانک سوالات و شبیه‌ساز کشوری'],
    'quiz-runner': ['آزمون فعال', state.quiz?.mode === 'exam' ? 'شبیه‌ساز کشوری (+۳ / -۱)' : 'حالت آموزشی و تحلیل'],
    analytics: ['مرور هوشمند و آمار', 'الگوریتم FSRS + نقشه حرارتی'],
    profile: ['حساب کاربری و اشتراک', u ? u.phone : 'ورود / فعال‌سازی VIP'],
    admin: ['پنل فرماندهی ادمین', 'مدیریت سوالات، درسنامه‌ها و دسترسی‌ها']
  };
  const [t, s] = titles[state.currentView] || titles.home;
  $('#headerTitle').textContent = t;
  $('#headerSubtitle').textContent = s;

  $$('.nav-item').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === state.currentTab);
  });
}

function navigate(viewName, { pushHistory = true } = {}) {
  if (viewName === 'admin' && !(state.user && state.user.isAdmin)) {
    showToast('این بخش فقط پس از ورود با حساب ادمین یا وارد کردن کد مدیریت باز می‌شود.', 'error');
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
  const target = $(`#view-${viewName}`);
  if (target) target.classList.add('active');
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

// ================= محاسبه آمار و مرور هوشمند =================
function computeMetrics() {
  const prog = getProgress();
  const answers = prog.answers || {};
  const entries = Object.values(answers);
  const totalAnswered = entries.length;
  const correctCount = entries.filter(a => a.isCorrect).length;
  const wrongCount = totalAnswered - correctCount;
  const accuracy = totalAnswered ? Math.round((correctCount / totalAnswered) * 100) : 0;

  // تخمین نمره از ۶۰۰ بر اساس فرمول +۳ و -۱ کشوری
  const rawPct = totalAnswered ? ((correctCount * 3 - wrongCount) / (totalAnswered * 3)) : 0;
  const estimatedScore600 = Math.max(0, Math.round(rawPct * 600));

  // سوالات آماده مرور هوشمند FSRS
  const now = Date.now();
  const fsrs = prog.fsrs || {};
  const dueReviewIds = Object.entries(fsrs)
    .filter(([, v]) => new Date(v.nextReviewAt).getTime() <= now || v.box <= 1)
    .map(([id]) => id)
    .filter(id => state.questions.some(q => q.id === id));

  const mistakeIds = Object.entries(answers)
    .filter(([, a]) => !a.isCorrect)
    .map(([id]) => id);

  const doubtfulIds = prog.doubtful || [];

  // روزهای مانده تا دوره ۵۴
  const examTs = state.meta?.examDate ? new Date(state.meta.examDate).getTime() : Date.now() + 150 * 86400000;
  const daysLeft = Math.max(1, Math.ceil((examTs - Date.now()) / 86400000));

  return {
    totalAnswered, correctCount, wrongCount, accuracy,
    estimatedScore600, dueReviewIds, mistakeIds, doubtfulIds, daysLeft
  };
}

// ================= رندر ویو ۱: خانه کاشی‌وار (Bento Dashboard) =================
function renderHome() {
  const m = computeMetrics();
  const u = state.user;
  const ringCircumference = 2 * Math.PI * 34;
  const dashOffset = ringCircumference * (1 - Math.min(1, m.estimatedScore600 / 600));

  const filteredSubjects = state.subjects.filter(s => {
    if (state.subjectFilterMode === 'top5') return ['internal', 'pediatrics', 'surgery', 'obgyn', 'infectious'].includes(s.id);
    if (state.subjectFilterMode === 'c54') return s.cycle54New;
    return true;
  });

  const prog = getProgress();

  $('#view-home').innerHTML = `
    <div class="bento-grid">
      <!-- کاشی هیرو آمادگی آزمون -->
      <div class="tile tile-wide hero-tile">
        <div class="hero-top">
          <div>
            <div class="hero-badges">
              <span class="hero-pill streak"><span class="material-symbols-rounded">local_fire_department</span>${faNum(u?.streak || 1)} روز استریک</span>
              <span class="hero-pill"><span class="material-symbols-rounded">event</span>${faNum(m.daysLeft)} روز تا دوره ۵۴</span>
            </div>
            <div class="hero-heading">${u ? `دکتر ${esc(u.name)}، وقت درخشش است!` : 'دستیار هوشمند آزمون دستیاری ۵۴'}</div>
            <div class="hero-desc">${m.totalAnswered ? `دقت پاسخگویی شما: ${faNum(m.accuracy)}٪ از ${faNum(m.totalAnswered)} تست` : 'منابع جدید هریسون ۲۲، لارنس ۷ و امینوف ۱۱ آماده‌اند'}</div>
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
            شروع تست هوشمند امروز
          </button>
          <button class="btn btn-ghost" style="background:rgba(255,255,255,0.12);color:#fff;border-color:rgba(255,255,255,0.18)" id="heroVipOrProfileBtn">
            <span class="material-symbols-rounded">${u?.isVip ? 'verified' : 'workspace_premium'}</span>
            ${u?.isVip ? 'VIP فعال' : 'خرید VIP'}
          </button>
        </div>
      </div>

      ${u?.isAdmin ? `
      <!-- کاشی اختصاصی پنل فرماندهی ادمین (فقط برای مدیران قابل مشاهده است) -->
      <div class="tile tile-wide tile-holo" id="homeAdminTile">
        <div class="tile-row-flex">
          <div style="display:flex;align-items:center;gap:12px;">
            <div class="tile-icon-box" style="margin:0;background:linear-gradient(135deg,#059669,#0ea5e9);">
              <span class="material-symbols-rounded">admin_panel_settings</span>
            </div>
            <div>
              <div class="tile-title" style="color:#34d399;">پنل فرماندهی مدیریت (ادمین)</div>
              <div class="tile-sub">افزودن تست و درسنامه، مدیریت کاربران و ساخت کد ادمین</div>
            </div>
          </div>
          <span class="material-symbols-rounded" style="color:#34d399;">chevron_left</span>
        </div>
      </div>
      ` : ''}

      <!-- کاشی ۱: مرور هوشمند FSRS -->
      <div class="tile" id="tileFsrs">
        <span class="tile-badge-corner live">${faNum(m.dueReviewIds.length || m.mistakeIds.length)} کارت</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#0284c7,#38bdf8);">
          <span class="material-symbols-rounded">psychology_alt</span>
        </div>
        <div class="tile-title">مرور هوشمند FSRS</div>
        <div class="tile-sub">تکرار هوشمند تست‌های غلط و شک‌دار با منحنی فراموشی</div>
      </div>

      <!-- کاشی ۲: شبیه‌ساز آزمون کشوری -->
      <div class="tile" id="tileExamSim">
        <span class="tile-badge-corner emerald">+۳ / -۱</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#7c3aed,#a855f7);">
          <span class="material-symbols-rounded">timer</span>
        </div>
        <div class="tile-title">شبیه‌ساز کشوری</div>
        <div class="tile-sub">آزمون زمان‌دار با نمره منفی و تخمین تراز و رتبه</div>
      </div>

      <!-- کاشی ۳: تغییرات طلایی دوره ۵۴ -->
      <div class="tile" id="tileCycle54">
        <span class="tile-badge-corner new">جدید ۱۴۰۶</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#d97706,#f59e0b);">
          <span class="material-symbols-rounded">auto_awesome</span>
        </div>
        <div class="tile-title">تغییرات دوره ۵۴</div>
        <div class="tile-sub">هریسون ۲۲، لارنس ۷، امینوف ۱۱ و سیم‌فروش ۴</div>
      </div>

      <!-- کاشی ۴: درسنامه‌های بالینی -->
      <div class="tile" id="tileLessons">
        <span class="tile-badge-corner emerald">${faNum(state.lessons.length)} مبحث</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#059669,#10b981);">
          <span class="material-symbols-rounded">clinical_notes</span>
        </div>
        <div class="tile-title">درسنامه + DDx</div>
        <div class="tile-sub">جداول تشخیص افتراقی، تله طراح و هایلایتر</div>
      </div>

      <!-- کاشی ۵: صندوق غلط‌ها و شک‌دارها -->
      <div class="tile" id="tileMistakes">
        <span class="tile-badge-corner live">${faNum(new Set([...m.mistakeIds, ...m.doubtfulIds]).size)} تست</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#e11d48,#f43f5e);">
          <span class="material-symbols-rounded">bookmark_flag</span>
        </div>
        <div class="tile-title">غلط‌ها و شک‌دارها</div>
        <div class="tile-sub">جمع‌بندی فوری نقاط ضعف و تست‌های نشان‌شده</div>
      </div>

      <!-- کاشی ۶: نقشه حرارتی عملکرد -->
      <div class="tile" id="tileHeatmap">
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#0891b2,#06b6d4);">
          <span class="material-symbols-rounded">grid_view</span>
        </div>
        <div class="tile-title">نقشه حرارتی</div>
        <div class="tile-sub">تشخیص دقیق زیرمبحث‌های ضعیف در هر درس</div>
      </div>
    </div>

    ${!u?.isVip ? `
    <div class="tile tile-holo" style="margin-top:12px;" id="homeVipBanner">
      <div class="tile-row-flex">
        <div>
          <div class="tile-title" style="color:#fbbf24;">پکیج جامع VIP دوره ۵۴ را باز کن</div>
          <div class="tile-sub">پاسخ‌های تشریحی رفرنس‌دار، درسنامه‌های ویژه و استاد هوشمند AI</div>
        </div>
        <button class="btn btn-gold" style="padding:8px 13px;font-size:0.75rem;">مشاهده پلن‌ها</button>
      </div>
    </div>
    ` : ''}

    <div class="section-head">
      <h2><span class="material-symbols-rounded">apps</span>۱۷ درس آزمون دستیاری (دوره ۵۴)</h2>
      <span style="font-size:0.72rem;color:var(--text-muted);">۲۰۰ سوال کل</span>
    </div>

    <div class="chip-scroll">
      <button class="filter-chip ${state.subjectFilterMode === 'all' ? 'active' : ''}" data-sfilter="all">همه ۱۷ درس</button>
      <button class="filter-chip ${state.subjectFilterMode === 'top5' ? 'active' : ''}" data-sfilter="top5">۵ درس پرضریب (۶۱.۵٪)</button>
      <button class="filter-chip ${state.subjectFilterMode === 'c54' ? 'active' : ''}" data-sfilter="c54">تغییرات جدید ۵۴</button>
    </div>

    <div class="subject-grid">
      ${filteredSubjects.map(s => {
        const subQs = state.questions.filter(q => q.subjectId === s.id);
        const solved = subQs.filter(q => prog.answers?.[q.id]).length;
        const pct = subQs.length ? Math.round((solved / subQs.length) * 100) : 0;
        return `
          <div class="subject-tile" data-subject-open="${s.id}">
            ${s.cycle54New ? '<span class="c54-dot" title="تغییر منبع در دوره ۵۴"></span>' : ''}
            <div class="subject-tile-top">
              <div class="subject-icon" style="background:${s.gradient};">
                <span class="material-symbols-rounded">${s.icon}</span>
              </div>
              <span class="subject-weight">${faNum(s.count)} سوال</span>
            </div>
            <div class="subject-name">${esc(s.name)}</div>
            <div class="subject-ref">${esc(s.ref)}</div>
            <div class="subject-prog-bar">
              <span style="width:${Math.max(pct, subQs.length ? 8 : 0)}%;background:${s.gradient};"></span>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  // رویدادهای داشبورد کاشی‌وار
  $('#heroStartSmartBtn')?.addEventListener('click', () => startQuizSession({ mode: 'study', title: 'تمرین هوشمند امروز', questions: state.questions }));
  $('#heroVipOrProfileBtn')?.addEventListener('click', () => u?.isVip ? navigate('profile') : openVipStoreSheet());
  $('#homeVipBanner')?.addEventListener('click', openVipStoreSheet);
  $('#homeAdminTile')?.addEventListener('click', () => navigate('admin'));
  $('#tileFsrs')?.addEventListener('click', () => {
    const ids = m.dueReviewIds.length ? m.dueReviewIds : m.mistakeIds;
    const qs = ids.length ? state.questions.filter(q => ids.includes(q.id)) : state.questions.slice(0, 6);
    startQuizSession({ mode: 'study', title: 'مرور هوشمند FSRS', questions: qs });
  });
  $('#tileExamSim')?.addEventListener('click', () => startQuizSession({ mode: 'exam', title: 'شبیه‌ساز آزمون کشوری ۵۴', questions: state.questions }));
  $('#tileCycle54')?.addEventListener('click', () => {
    const c54Qs = state.questions.filter(q => q.cycle54Tag);
    startQuizSession({ mode: 'study', title: 'تست‌های تغییرات جدید دوره ۵۴', questions: c54Qs.length ? c54Qs : state.questions });
  });
  $('#tileLessons')?.addEventListener('click', () => navigate('lessons'));
  $('#tileMistakes')?.addEventListener('click', () => {
    const set = new Set([...m.mistakeIds, ...m.doubtfulIds]);
    const qs = state.questions.filter(q => set.has(q.id));
    if (!qs.length) return showToast('هنوز تست غلط یا شک‌داری ندارید! چند تست بزنید تا اینجا ذخیره شوند.');
    startQuizSession({ mode: 'study', title: 'مرور غلط‌ها و شک‌دارها', questions: qs });
  });
  $('#tileHeatmap')?.addEventListener('click', () => navigate('analytics'));

  $$('[data-sfilter]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.subjectFilterMode = btn.dataset.sfilter;
      renderHome();
    });
  });

  $$('[data-subject-open]').forEach(el => {
    el.addEventListener('click', () => openSubjectActionSheet(el.dataset.subjectOpen));
  });
}

function openSubjectActionSheet(subjectId) {
  const s = state.subjects.find(x => x.id === subjectId);
  if (!s) return;
  const subLessons = state.lessons.filter(l => l.subjectId === subjectId);
  const subQs = state.questions.filter(q => q.subjectId === subjectId);

  openSheet(s.name, `
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px;">
      <div class="tile-icon-box" style="margin:0;background:${s.gradient};">
        <span class="material-symbols-rounded">${s.icon}</span>
      </div>
      <div>
        <div style="font-weight:800;font-size:0.95rem;">${esc(s.name)} (${faNum(s.count)} سوال در آزمون)</div>
        <div style="font-size:0.75rem;color:var(--text-secondary);margin-top:2px;">منبع ۵۴: ${esc(s.ref)}</div>
      </div>
    </div>
    <div style="display:grid;gap:9px;">
      <button class="btn btn-primary btn-full" id="sheetGoQuiz">
        <span class="material-symbols-rounded">quiz</span>
        شروع تست‌های ${esc(s.name)} (${faNum(subQs.length)} تست)
      </button>
      <button class="btn btn-emerald btn-full" id="sheetGoLessons">
        <span class="material-symbols-rounded">menu_book</span>
        مطالعه درسنامه‌های ${esc(s.name)} (${faNum(subLessons.length)} مبحث)
      </button>
      <button class="btn btn-ghost btn-full" id="sheetGoExam">
        <span class="material-symbols-rounded">timer</span>
        آزمون زمان‌دار ${esc(s.name)} (+۳ / -۱)
      </button>
    </div>
  `);

  $('#sheetGoQuiz').addEventListener('click', () => {
    closeSheet();
    if (!subQs.length) return showToast('هنوز تستی برای این درس اضافه نشده است (از پنل ادمین اضافه کنید).');
    startQuizSession({ mode: 'study', title: `بانک تست ${s.name}`, questions: subQs });
  });
  $('#sheetGoLessons').addEventListener('click', () => {
    closeSheet();
    state.lessonSubjectFilter = subjectId;
    navigate('lessons');
  });
  $('#sheetGoExam').addEventListener('click', () => {
    closeSheet();
    if (!subQs.length) return showToast('هنوز تستی برای این درس اضافه نشده است.');
    startQuizSession({ mode: 'exam', title: `آزمون مبحثی ${s.name}`, questions: subQs });
  });
}

// ================= رندر ویو ۲: لیست درسنامه‌ها =================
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
    }).join('') : `
      <div class="empty-state">
        <span class="material-symbols-rounded">menu_book</span>
        <p>درسنامه‌ای برای این فیلتر ثبت نشده است.</p>
      </div>
    `}
  `;

  $$('[data-lfilter]').forEach(btn => btn.addEventListener('click', () => {
    state.lessonSubjectFilter = btn.dataset.lfilter;
    renderLessons();
  }));

  $$('[data-open-lesson]').forEach(card => card.addEventListener('click', () => {
    const lesson = state.lessons.find(x => x.id === card.dataset.openLesson);
    if (!lesson) return;
    if (lesson.locked) {
      showToast('این درسنامه ویژه کاربران اشتراک VIP است.', 'info');
      return openVipStoreSheet();
    }
    state.activeLessonId = lesson.id;
    navigate('lesson-reader');
  }));
}

// ================= رندر ویو ۳: خواننده درسنامه بالینی =================
function renderLessonReader() {
  const l = state.lessons.find(x => x.id === state.activeLessonId);
  if (!l) return navigate('lessons', { pushHistory: false });
  const sub = state.subjects.find(s => s.id === l.subjectId);
  const prog = getProgress();
  const highlights = prog.highlights?.[l.id] || [];
  const linkedQs = state.questions.filter(q => (l.linkedQuestionIds || []).includes(q.id) || q.subjectId === l.subjectId);

  $('#view-lesson-reader').innerHTML = `
    <div class="reader-box">
      <div class="lesson-meta-row">
        <span class="tag tag-accent">${esc(sub?.name || l.subjectId)}</span>
        <span class="tag tag-violet">${esc(l.subtopic)}</span>
        ${l.cycle54Update ? '<span class="tag tag-amber">تغییر جدید دوره ۵۴</span>' : ''}
      </div>
      <h2 style="font-size:1.05rem;font-weight:900;line-height:1.5;margin-bottom:6px;">${esc(l.title)}</h2>
      <div style="font-size:0.74rem;color:var(--text-secondary);margin-bottom:12px;">منبع: ${esc(l.reference)}</div>

      <div style="display:flex;align-items:center;justify-content:space-between;background:var(--bg-surface-2);padding:8px 12px;border-radius:12px;margin-bottom:12px;">
        <span style="font-size:0.73rem;color:var(--text-secondary);">اندازه فونت مطالعه (روی هر نکته بزن تا هایلایت شود)</span>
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
        <div class="callout-title" style="color:var(--emerald);"><span class="material-symbols-rounded" style="font-size:18px;">healing</span>بهترین درمان (Gold Standard)</div>
        <div class="callout-text selectable-text" style="font-size:${state.readerFontSize}px;">${esc(l.bestTreatment)}</div>
      </div>` : ''}

      ${l.trap ? `
      <div class="clinical-callout callout-trap">
        <div class="callout-title" style="color:var(--rose);"><span class="material-symbols-rounded" style="font-size:18px;">warning</span>تله طراح سوال دستیاری</div>
        <div class="callout-text selectable-text" style="font-size:${state.readerFontSize}px;">${esc(l.trap)}</div>
      </div>` : ''}
    </div>

    <div class="reader-box">
      <div style="font-weight:800;font-size:0.9rem;margin-bottom:10px;display:flex;align-items:center;gap:6px;">
        <span class="material-symbols-rounded" style="color:#fbbf24;font-size:20px;">star</span>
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
          <thead>
            <tr>${l.ddxTable.headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr>
          </thead>
          <tbody>
            ${l.ddxTable.rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>` : ''}

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:12px;">
      <button class="btn btn-primary" id="readerPracticeBtn">
        <span class="material-symbols-rounded">quiz</span>
        تست‌های این مبحث
      </button>
      <button class="btn btn-ghost" id="readerAiBtn">
        <span class="material-symbols-rounded" style="color:#a855f7;">auto_awesome</span>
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
          state.user.progress.highlights[l.id] = res.highlights;
        } catch {}
      } else {
        const arr = state.guestProgress.highlights[l.id] || [];
        const i = arr.indexOf(idx);
        if (i >= 0) arr.splice(i, 1); else arr.push(idx);
        state.guestProgress.highlights[l.id] = arr;
        saveGuestProgress();
      }
    });
  });

  $('#readerPracticeBtn')?.addEventListener('click', () => {
    if (!linkedQs.length) return showToast('تستی برای این درسنامه ثبت نشده است.');
    startQuizSession({ mode: 'study', title: `تست‌های ${l.subtopic}`, questions: linkedQs });
  });

  $('#readerAiBtn')?.addEventListener('click', () => openAiTutorSheet({ lessonId: l.id, contextTitle: l.title }));
}

// ================= رندر ویو ۴: مرکز تست و آزمون =================
function renderQuizHub() {
  const m = computeMetrics();
  const filteredQs = state.quizSubjectFilter === 'all'
    ? state.questions
    : state.questions.filter(q => q.subjectId === state.quizSubjectFilter);

  const usedSubs = new Set(state.questions.map(q => q.subjectId));

  $('#view-quiz-hub').innerHTML = `
    <div class="bento-grid" style="margin-bottom:14px;">
      <div class="tile tile-wide" style="background:linear-gradient(135deg,#1e1b4b,#312e81);color:#fff;border-color:rgba(129,140,248,0.35);" id="hubStartExam">
        <div class="tile-row-flex">
          <div>
            <span class="tag tag-amber" style="margin-bottom:6px;">تایمر + نمره منفی + تخمین رتبه</span>
            <div class="tile-title" style="font-size:1rem;">آزمون شبیه‌ساز جامع دوره ۵۴</div>
            <div class="tile-sub" style="color:rgba(226,232,240,0.82);">${faNum(state.questions.length)} سوال گلچین از منابع جدید ۱۴۰۶</div>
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
        <div class="tile-title">تست‌زنی آموزشی</div>
        <div class="tile-sub">نمایش فوری پاسخ تشریحی، تله طراح و استاد AI</div>
      </div>

      <div class="tile" id="hubStartMistakes">
        <span class="tile-badge-corner live">${faNum(m.mistakeIds.length)} غلط</span>
        <div class="tile-icon-box" style="background:linear-gradient(135deg,#e11d48,#f43f5e);">
          <span class="material-symbols-rounded">replay</span>
        </div>
        <div class="tile-title">لکه‌گیری غلط‌ها</div>
        <div class="tile-sub">آزمون اختصاصی فقط از تست‌هایی که اشتباه زدید</div>
      </div>
    </div>

    <div class="section-head">
      <h2><span class="material-symbols-rounded">filter_list</span>تست موضوعی به تفکیک درس</h2>
    </div>

    <div class="chip-scroll">
      <button class="filter-chip ${state.quizSubjectFilter === 'all' ? 'active' : ''}" data-qfilter="all">همه (${faNum(state.questions.length)})</button>
      ${state.subjects.filter(s => usedSubs.has(s.id)).map(s => `
        <button class="filter-chip ${state.quizSubjectFilter === s.id ? 'active' : ''}" data-qfilter="${s.id}">${esc(s.name)}</button>
      `).join('')}
    </div>

    <button class="btn btn-primary btn-full" style="margin-bottom:14px;" id="hubRunFilteredBtn">
      <span class="material-symbols-rounded">play_circle</span>
      شروع ${faNum(filteredQs.length)} تست انتخاب‌شده (حالت آموزشی)
    </button>

    ${filteredQs.map((q, i) => {
      const sub = state.subjects.find(s => s.id === q.subjectId);
      const ans = getProgress().answers?.[q.id];
      return `
        <div class="lesson-card" data-jump-q="${q.id}" style="padding:13px;">
          <div class="lesson-meta-row">
            <span class="tag tag-accent">${esc(sub?.name || q.subjectId)}</span>
            <span class="tag tag-violet">${esc(q.year)}</span>
            ${q.cycle54Tag ? '<span class="tag tag-amber">دوره ۵۴</span>' : ''}
            ${q.isVip ? `<span class="tag tag-vip">${q.locked ? '🔒 VIP' : '★ VIP'}</span>` : ''}
            ${ans ? `<span class="tag ${ans.isCorrect ? 'tag-free' : 'tag-rose'}">${ans.isCorrect ? '✓ صحیح' : '✕ غلط'}</span>` : ''}
          </div>
          <div style="font-size:0.83rem;line-height:1.65;color:var(--text-primary);">${faNum(i + 1)}. ${esc(q.stem.slice(0, 125))}${q.stem.length > 125 ? '...' : ''}</div>
        </div>
      `;
    }).join('')}
  `;

  $('#hubStartExam')?.addEventListener('click', () => startQuizSession({ mode: 'exam', title: 'شبیه‌ساز جامع ۵۴', questions: state.questions }));
  $('#hubStartStudy')?.addEventListener('click', () => startQuizSession({ mode: 'study', title: 'تمرین آموزشی جامع', questions: state.questions }));
  $('#hubStartMistakes')?.addEventListener('click', () => {
    const qs = state.questions.filter(q => m.mistakeIds.includes(q.id));
    if (!qs.length) return showToast('هنوز تست غلطی ثبت نکرده‌اید!');
    startQuizSession({ mode: 'study', title: 'لکه‌گیری تست‌های غلط', questions: qs });
  });
  $('#hubRunFilteredBtn')?.addEventListener('click', () => {
    if (!filteredQs.length) return showToast('تستی یافت نشد.');
    startQuizSession({ mode: 'study', title: 'تست موضوعی', questions: filteredQs });
  });
  $$('[data-qfilter]').forEach(btn => btn.addEventListener('click', () => {
    state.quizSubjectFilter = btn.dataset.qfilter;
    renderQuizHub();
  }));
  $$('[data-jump-q]').forEach(el => el.addEventListener('click', () => {
    const idx = filteredQs.findIndex(x => x.id === el.dataset.jumpQ);
    startQuizSession({ mode: 'study', title: 'تمرین موضوعی', questions: filteredQs, startIndex: Math.max(0, idx) });
  }));
}

// ================= موتور اجرای آزمون و تست (ویو ۵) =================
function startQuizSession({ mode = 'study', title = 'آزمون', questions = [], startIndex = 0 }) {
  if (!questions.length) return showToast('سوالی برای نمایش وجود ندارد.', 'error');
  clearInterval(state.quizTimerInterval);

  state.quiz = {
    mode,
    title,
    questions: [...questions],
    index: startIndex,
    answers: {}, // questionId -> selectedIndex
    struck: {},  // questionId -> Set of struck indices
    startedAt: Date.now(),
    qStartedAt: Date.now(),
    elapsedSec: 0,
    totalDurationSec: questions.length * 60, // ۱ دقیقه به ازای هر سوال کشوری
    finished: false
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
      const mm = String(Math.floor(sec / 60)).padStart(2, '0');
      const ss = String(sec % 60).padStart(2, '0');
      timerEl.textContent = `${mm}:${ss}`;
      if (state.quiz.mode === 'exam' && sec <= 0) {
        finishQuizSession();
      }
    }
  }, 1000);
}

function renderQuizRunner() {
  const qz = state.quiz;
  if (!qz) return navigate('quiz-hub', { pushHistory: false });

  if (qz.finished) return renderQuizSummary();

  const q = qz.questions[qz.index];
  const sub = state.subjects.find(s => s.id === q.subjectId);
  const selected = qz.answers[q.id];
  const hasAnswered = selected !== undefined;
  const struckSet = qz.struck[q.id] || new Set();
  const prog = getProgress();
  const isBookmarked = (prog.bookmarks || []).includes(q.id);
  const isDoubtful = (prog.doubtful || []).includes(q.id);
  const letters = ['الف', 'ب', 'ج', 'د'];
  const pct = Math.round(((qz.index + 1) / qz.questions.length) * 100);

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
        <button class="icon-btn small ${isDoubtful ? 'admin-glow' : ''}" id="toggleDoubtBtn" title="تگ شک‌دار (ارسال به مرور هوشمند)">
          <span class="material-symbols-rounded" style="font-size:18px;color:${isDoubtful ? '#f59e0b' : ''};">help</span>
        </button>
        <button class="icon-btn small" id="toggleBookBtn" title="نشان‌کردن تست">
          <span class="material-symbols-rounded" style="font-size:18px;color:${isBookmarked ? '#38bdf8' : ''};">${isBookmarked ? 'bookmark' : 'bookmark_border'}</span>
        </button>
        ${qz.mode === 'exam' ? `<button class="pill-btn" style="background:var(--rose-soft);color:#fb7185;" id="finishExamEarlyBtn">پایان آزمون</button>` : ''}
      </div>
    </div>

    <div class="quiz-progress-track">
      <div class="quiz-progress-fill" style="width:${pct}%;"></div>
    </div>

    <div class="question-card" id="swipeQuestionCard">
      <div class="lesson-meta-row">
        <span class="tag tag-accent">${esc(sub?.name || q.subjectId)}</span>
        <span class="tag tag-violet">${esc(q.subtopic)}</span>
        <span class="tag" style="background:var(--bg-surface-2);color:var(--text-secondary);">${esc(q.year)}</span>
        ${q.cycle54Tag ? '<span class="tag tag-amber">منبع ۵۴</span>' : ''}
      </div>
      <div class="question-stem selectable-text">${esc(q.stem)}</div>
      <div style="font-size:0.68rem;color:var(--text-muted);margin-top:8px;">💡 برای خط‌زدن گزینه‌های غلط روی آیکون چشم کنار هر گزینه بزنید</div>
    </div>

    <div id="optionsList">
      ${q.options.map((opt, idx) => {
        let cls = '';
        if (struckSet.has(idx) && !hasAnswered) cls += ' struck';
        if (qz.mode === 'exam' && selected === idx) {
          cls += ' selected';
        } else if (qz.mode === 'study' && hasAnswered) {
          if (idx === q.correctIndex) cls += ' correct';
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

    ${qz.mode === 'study' && hasAnswered ? `
      <div class="reader-box" style="margin-top:12px;animation:viewEnter 0.3s var(--spring);">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
          <span class="tag ${selected === q.correctIndex ? 'tag-free' : 'tag-rose'}">
            ${selected === q.correctIndex ? '✓ آفرین! پاسخ کاملاً صحیح بود' : `✕ پاسخ صحیح: گزینه ${letters[q.correctIndex]}`}
          </span>
          <span style="font-size:0.71rem;color:var(--text-muted);">📖 ${esc(q.reference)}</span>
        </div>

        ${q.locked ? `
          <div style="padding:12px;border-radius:14px;background:var(--amber-soft);margin-bottom:10px;text-align:center;">
            <p style="font-size:0.8rem;line-height:1.6;margin-bottom:8px;">🔒 ${esc(q.explanation)}</p>
            <button class="btn btn-gold" id="unlockFromQuizBtn" style="padding:8px 14px;font-size:0.76rem;">باز کردن پاسخ تشریحی (VIP)</button>
          </div>
        ` : `
          <p class="selectable-text" style="font-size:0.84rem;line-height:1.8;margin-bottom:10px;">${esc(q.explanation)}</p>
          ${q.trapNote ? `
            <div class="clinical-callout callout-trap" style="margin-bottom:10px;">
              <div class="callout-title" style="color:var(--rose);"><span class="material-symbols-rounded" style="font-size:17px;">warning</span>تله طراح سوال</div>
              <div class="callout-text">${esc(q.trapNote)}</div>
            </div>
          ` : ''}
        `}

        <button class="btn btn-ghost btn-full" id="quizAiTutorBtn" style="border-color:rgba(168,85,247,0.35);">
          <span class="material-symbols-rounded" style="color:#c084fc;">auto_awesome</span>
          پرسش از استاد هوشمند بالینی درباره این تست
        </button>
      </div>
    ` : ''}

    <div class="quiz-actions-bar">
      <button class="btn btn-ghost" style="flex:1;" id="prevQBtn" ${qz.index === 0 ? 'disabled style="opacity:0.45;"' : ''}>
        <span class="material-symbols-rounded">arrow_forward</span>
        قبلی
      </button>
      <button class="btn btn-primary" style="flex:2;" id="nextQBtn">
        ${qz.index === qz.questions.length - 1 ? 'مشاهده کارنامه نهایی' : 'سوال بعدی'}
        <span class="material-symbols-rounded">arrow_back</span>
      </button>
    </div>
  `;

  // خط زدن گزینه
  $$('[data-strike-idx]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(btn.dataset.strikeIdx);
      if (!qz.struck[q.id]) qz.struck[q.id] = new Set();
      if (qz.struck[q.id].has(idx)) qz.struck[q.id].delete(idx);
      else qz.struck[q.id].add(idx);
      renderQuizRunner();
    });
  });

  // انتخاب گزینه
  $$('[data-opt-idx]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.optIdx);
      if (qz.mode === 'study' && qz.answers[q.id] !== undefined) return;

      // در حالت آزمون، زدن مجدد روی همان گزینه آن را نزده می‌کند (مثل آزمون کشوری!)
      if (qz.mode === 'exam' && qz.answers[q.id] === idx) {
        delete qz.answers[q.id];
        return renderQuizRunner();
      }

      qz.answers[q.id] = idx;
      const spent = Math.max(2, Math.round((Date.now() - qz.qStartedAt) / 1000));
      await recordAnswer(q.id, idx, spent);
      renderQuizRunner();
    });
  });

  // تگ بوکمارک و شک‌دار
  $('#toggleBookBtn')?.addEventListener('click', () => toggleFlag('bookmarks', q.id));
  $('#toggleDoubtBtn')?.addEventListener('click', () => toggleFlag('doubtful', q.id));
  $('#finishExamEarlyBtn')?.addEventListener('click', finishQuizSession);
  $('#unlockFromQuizBtn')?.addEventListener('click', openVipStoreSheet);
  $('#quizAiTutorBtn')?.addEventListener('click', () => openAiTutorSheet({ questionId: q.id, contextTitle: `سوال ${sub?.name || ''}` }));

  $('#prevQBtn')?.addEventListener('click', () => {
    if (qz.index > 0) { qz.index--; qz.qStartedAt = Date.now(); renderQuizRunner(); }
  });
  $('#nextQBtn')?.addEventListener('click', () => {
    if (qz.index < qz.questions.length - 1) { qz.index++; qz.qStartedAt = Date.now(); renderQuizRunner(); }
    else finishQuizSession();
  });

  // سوایپ لمسی چپ و راست روی کارت سوال
  const card = $('#swipeQuestionCard');
  let touchStartX = 0;
  card?.addEventListener('touchstart', e => { touchStartX = e.changedTouches[0].clientX; }, { passive: true });
  card?.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - touchStartX;
    if (Math.abs(dx) > 65) {
      if (dx > 0 && qz.index < qz.questions.length - 1) { qz.index++; qz.qStartedAt = Date.now(); renderQuizRunner(); }
      else if (dx < 0 && qz.index > 0) { qz.index--; qz.qStartedAt = Date.now(); renderQuizRunner(); }
    }
  }, { passive: true });
}

async function recordAnswer(questionId, selectedIndex, timeSpentSec) {
  const q = state.questions.find(x => x.id === questionId);
  const isCorrect = q && Number(selectedIndex) === Number(q.correctIndex);

  if (state.user) {
    try {
      const res = await api('/api/progress/answer', {
        method: 'POST',
        body: JSON.stringify({ questionId, selectedIndex, timeSpentSec })
      });
      state.user = res.user;
    } catch {}
  } else {
    state.guestProgress.answers[questionId] = { selectedIndex, isCorrect, timeSpentSec, answeredAt: new Date().toISOString() };
    state.guestProgress.fsrs[questionId] = {
      box: isCorrect ? 2 : 1,
      nextReviewAt: new Date(Date.now() + (isCorrect ? 3 : 0.5) * 86400000).toISOString()
    };
    saveGuestProgress();
  }
}

async function toggleFlag(type, questionId) {
  if (state.user) {
    try {
      const res = await api('/api/progress/toggle', { method: 'POST', body: JSON.stringify({ type, questionId }) });
      state.user.progress[type] = res.list;
      showToast(type === 'doubtful'
        ? (res.active ? 'به صف مرور هوشمند فردا اضافه شد' : 'از شک‌دارها حذف شد')
        : (res.active ? 'تست نشان شد' : 'نشان برداشته شد'));
    } catch {}
  } else {
    const arr = state.guestProgress[type] || [];
    const i = arr.indexOf(questionId);
    if (i >= 0) arr.splice(i, 1); else arr.push(questionId);
    state.guestProgress[type] = arr;
    saveGuestProgress();
  }
  renderQuizRunner();
}

function finishQuizSession() {
  clearInterval(state.quizTimerInterval);
  if (!state.quiz) return;
  state.quiz.finished = true;

  let correct = 0, wrong = 0, blank = 0;
  for (const q of state.quiz.questions) {
    const sel = state.quiz.answers[q.id];
    if (sel === undefined) blank++;
    else if (sel === q.correctIndex) correct++;
    else wrong++;
  }
  const pct = state.quiz.questions.length ? ((correct * 3 - wrong) / (state.quiz.questions.length * 3)) * 100 : 0;
  if (pct >= 60) launchConfetti();
  renderQuizRunner();
}

function renderQuizSummary() {
  const qz = state.quiz;
  let correct = 0, wrong = 0, blank = 0;
  for (const q of qz.questions) {
    const sel = qz.answers[q.id];
    if (sel === undefined) blank++;
    else if (sel === q.correctIndex) correct++;
    else wrong++;
  }
  const total = qz.questions.length;
  const pct = Math.max(0, Math.round(((correct * 3 - wrong) / (total * 3)) * 100));
  const score600 = Math.round((pct / 100) * 600);
  const estRank = score600 >= 480 ? 'زیر ۱۵۰ کشوری (بورد برتر)' : score600 >= 380 ? '۱۵۰ تا ۹۰۰ کشوری (قبولی عالی)' : score600 >= 280 ? '۹۰۰ تا ۳۵۰۰ کشوری' : 'نیاز به مرور هدفمند FSRS';

  $('#view-quiz-runner').innerHTML = `
    <div class="tile tile-wide hero-tile" style="text-align:center;padding:24px 18px;margin-bottom:14px;">
      <span class="tag tag-amber" style="margin-bottom:8px;">کارنامه هوشمند ${esc(qz.title)}</span>
      <div style="font-size:2.4rem;font-weight:900;line-height:1.1;margin:6px 0;">${faNum(score600)} <span style="font-size:1rem;opacity:0.75;">/ ۶۰۰</span></div>
      <div style="font-size:0.85rem;color:#34d399;font-weight:800;margin-bottom:4px;">درصد با نمره منفی: ${faNum(pct)}٪</div>
      <div style="font-size:0.78rem;color:rgba(226,232,240,0.82);">تخمین جایگاه: ${estRank}</div>
    </div>

    <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr);">
      <div class="kpi-card" style="text-align:center;">
        <div class="kpi-lbl">صحیح (+۳)</div>
        <div class="kpi-val" style="color:#34d399;">${faNum(correct)}</div>
      </div>
      <div class="kpi-card" style="text-align:center;">
        <div class="kpi-lbl">غلط (-۱)</div>
        <div class="kpi-val" style="color:#fb7185;">${faNum(wrong)}</div>
      </div>
      <div class="kpi-card" style="text-align:center;">
        <div class="kpi-lbl">نزده (۰)</div>
        <div class="kpi-val" style="color:#94a3b8;">${faNum(blank)}</div>
      </div>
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
    renderQuizRunner();
  });
  $('#backHomeFromSummary').addEventListener('click', () => navigate('home', { pushHistory: false }));
}

// ================= رندر ویو ۶: آمار، مرور FSRS و نقشه حرارتی =================
function renderAnalytics() {
  const m = computeMetrics();
  const prog = getProgress();

  // محاسبه دقت به تفکیک درس برای نقشه حرارتی
  const subjectStats = state.subjects
    .filter(s => state.questions.some(q => q.subjectId === s.id))
    .map(s => {
      const qs = state.questions.filter(q => q.subjectId === s.id);
      const ans = qs.map(q => prog.answers?.[q.id]).filter(Boolean);
      const corr = ans.filter(a => a.isCorrect).length;
      const pct = ans.length ? Math.round((corr / ans.length) * 100) : null;
      return { ...s, total: qs.length, answered: ans.length, pct };
    });

  $('#view-analytics').innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-lbl">نمره تخمینی فعلی</div>
        <div class="kpi-val" style="color:var(--accent);">${faNum(m.estimatedScore600)} <span style="font-size:0.75rem;color:var(--text-muted);">/ ۶۰۰</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">درصد دقت کل</div>
        <div class="kpi-val" style="color:#34d399;">${faNum(m.accuracy)}٪</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">تست‌های پاسخ‌داده</div>
        <div class="kpi-val">${faNum(m.totalAnswered)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">صف مرور هوشمند FSRS</div>
        <div class="kpi-val" style="color:#fbbf24;">${faNum(m.dueReviewIds.length)}</div>
      </div>
    </div>

    <div class="tile tile-wide" style="margin-bottom:14px;" id="startDueFsrsCard">
      <div class="tile-row-flex">
        <div>
          <div class="tile-title">الگوریتم مرور فاصله‌دار FSRS فعال است</div>
          <div class="tile-sub">${m.dueReviewIds.length ? `${faNum(m.dueReviewIds.length)} سوال آماده تثبیت در حافظه بلندمدت دارید` : 'همه مرورهای امروز انجام شده؛ تست جدید بزنید!'}</div>
        </div>
        <button class="btn btn-primary" style="padding:8px 13px;font-size:0.76rem;">شروع مرور</button>
      </div>
    </div>

    <div class="section-head">
      <h2><span class="material-symbols-rounded">local_fire_department</span>نقشه حرارتی تسلط بر دروس</h2>
    </div>

    <div class="heatmap-grid">
      ${subjectStats.map(s => {
        const color = s.pct === null ? '#64748b' : s.pct >= 75 ? '#10b981' : s.pct >= 45 ? '#f59e0b' : '#f43f5e';
        const status = s.pct === null ? 'شروع نشده' : s.pct >= 75 ? 'تسلط بالا' : s.pct >= 45 ? 'نیاز به تمرین' : 'نقطه ضعف بحرانی';
        return `
          <div class="heat-cell">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="font-size:0.84rem;">${esc(s.name)}</strong>
              <span style="font-size:0.75rem;font-weight:800;color:${color};">${s.pct === null ? '—' : faNum(s.pct) + '٪'}</span>
            </div>
            <div style="font-size:0.68rem;color:var(--text-muted);margin-top:3px;">${status} (${faNum(s.answered)} از ${faNum(s.total)})</div>
            <div class="heat-bar"><span style="width:${s.pct ?? 6}%;background:${color};"></span></div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  $('#startDueFsrsCard')?.addEventListener('click', () => {
    const qs = m.dueReviewIds.length ? state.questions.filter(q => m.dueReviewIds.includes(q.id)) : state.questions.slice(0, 5);
    startQuizSession({ mode: 'study', title: 'مرور هوشمند FSRS', questions: qs });
  });
}

// ================= رندر ویو ۷: پروفایل، اشتراک VIP و کد فعال‌سازی ادمین =================
function renderProfile() {
  const u = state.user;

  if (!u) {
    $('#view-profile').innerHTML = `
      <div class="tile tile-wide hero-tile" style="text-align:center;padding:24px 18px;margin-bottom:14px;">
        <div class="brand-avatar" style="margin:0 auto 12px;width:58px;height:58px;border-radius:20px;">
          <span class="material-symbols-rounded" style="font-size:30px;">person</span>
        </div>
        <div style="font-size:1.1rem;font-weight:900;margin-bottom:6px;">ورود به حساب رزیدنت‌پرو ۵۴</div>
        <div style="font-size:0.78rem;color:rgba(226,232,240,0.8);margin-bottom:16px;">برای همگام‌سازی پیشرفت، خرید اشتراک VIP یا باز کردن قابلیت‌های مدیریت (ادمین) وارد شوید.</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;">
          <button class="btn btn-primary" id="profOpenLoginBtn">ورود به حساب</button>
          <button class="btn btn-emerald" id="profOpenRegBtn">ثبت‌نام سریع</button>
        </div>
      </div>

      <div class="tile tile-wide" id="profVipPreview">
        <div class="tile-row-flex">
          <div>
            <div class="tile-title" style="color:#fbbf24;">تعرفه اشتراک‌های VIP دوره ۵۴</div>
            <div class="tile-sub">مشاهده پلن‌ها و پرداخت درون‌برنامه‌ای</div>
          </div>
          <span class="material-symbols-rounded" style="color:#fbbf24;">workspace_premium</span>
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
          <div class="brand-avatar" style="width:52px;height:52px;border-radius:18px;font-size:1.2rem;font-weight:900;">
            ${esc(u.name.slice(0, 1))}
          </div>
          <div>
            <div style="font-size:1rem;font-weight:900;">${esc(u.name)}</div>
            <div style="font-size:0.78rem;color:rgba(226,232,240,0.8);">${esc(u.phone)}</div>
            <div style="display:flex;gap:6px;margin-top:6px;">
              ${u.isVip ? `<span class="mini-chip vip">VIP فعال (${faNum(u.vipDaysLeft)} روز)</span>` : '<span class="mini-chip" style="background:rgba(255,255,255,0.16);color:#fff;">کاربر عادی</span>'}
              ${u.isAdmin ? '<span class="mini-chip admin">مدیر سیستم (ADMIN)</span>' : ''}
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
              <span class="material-symbols-rounded" style="font-size:26px;color:#34d399;">admin_panel_settings</span>
              <div>
                <div class="tile-title" style="color:#34d399;">ورود به پنل فرماندهی مدیریت</div>
                <div class="tile-sub">افزودن تست/درسنامه، مدیریت کاربران و کدهای ادمین</div>
              </div>
            </div>
            <span class="material-symbols-rounded" style="color:#34d399;">chevron_left</span>
          </div>
        </div>
      ` : `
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
        </div>
      `}

      <div class="tile" id="profVipStoreBtn">
        <div class="tile-row-flex">
          <div style="display:flex;align-items:center;gap:11px;">
            <span class="material-symbols-rounded" style="font-size:24px;color:#fbbf24;">workspace_premium</span>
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
  $('#profLogoutBtn')?.addEventListener('click', () => {
    state.token = null;
    state.user = null;
    localStorage.removeItem('resipro_token');
    showToast('از حساب کاربری خارج شدید.');
    bootstrapApp();
  });
}

// ================= شیت احراز هویت (ورود / ثبت‌نام با فیلد اختیاری کد ادمین) =================
function openAuthSheet(mode = 'login') {
  const isReg = mode === 'register';
  openSheet(isReg ? 'ثبت‌نام در رزیدنت‌پرو ۵۴' : 'ورود به حساب کاربری', `
    <form id="authForm">
      ${isReg ? `
        <div class="form-group">
          <label class="form-label">نام و نام خانوادگی</label>
          <input class="form-input" name="name" placeholder="مثلاً: دکتر علی رضایی" required />
        </div>
      ` : ''}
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
          <label class="form-label">کد اختصاصی ادمین (اختیاری - فقط برای مدیران)</label>
          <input class="form-input" name="adminCode" dir="ltr" placeholder="در صورت داشتن کد مدیریت وارد کنید" />
        </div>
      ` : ''}
      <button type="submit" class="btn btn-primary btn-full">${isReg ? 'ساخت حساب کاربری' : 'ورود امن'}</button>
    </form>

    <div style="margin-top:12px;text-align:center;">
      <button class="section-link" id="switchAuthModeBtn">
        ${isReg ? 'قبلاً ثبت‌نام کرده‌اید؟ وارد شوید' : 'حساب کاربری ندارید؟ ثبت‌نام سریع'}
      </button>
    </div>

    ${!isReg ? `
      <div style="margin-top:14px;padding:11px;border-radius:14px;background:var(--bg-surface-2);font-size:0.73rem;color:var(--text-secondary);line-height:1.7;">
        <strong>حساب تستی سریع:</strong><br/>
        • کاربر عادی: <code dir="ltr">09121111111</code> / رمز: <code dir="ltr">123456</code><br/>
        • حساب ادمین پیش‌فرض: <code dir="ltr">09120000000</code> / رمز: <code dir="ltr">admin1234</code>
      </div>
    ` : ''}
  `);

  $('#switchAuthModeBtn').addEventListener('click', () => openAuthSheet(isReg ? 'login' : 'register'));

  $('#authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());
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
      await bootstrapApp();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

// ================= شیت وارد کردن کد فعال‌سازی ادمین =================
function openAdminUnlockSheet() {
  openSheet('فعال‌سازی دسترسی مدیریت (Admin)', `
    <p style="font-size:0.8rem;color:var(--text-secondary);line-height:1.7;margin-bottom:14px;">
      اگر کد اختصاصی مدیریت را دریافت کرده‌اید، آن را در کادر زیر وارد کنید تا بلافاصله پس از تایید، <strong>پنل فرماندهی ادمین</strong> (مدیریت سوالات، درسنامه‌ها، کاربران و پرداخت‌ها) روی حساب شما باز شود.
    </p>
    <form id="adminCodeForm">
      <div class="form-group">
        <label class="form-label">کد فعال‌سازی ادمین</label>
        <input class="form-input" name="code" dir="ltr" placeholder="مثلاً: RESIPRO-ADMIN-54" required style="text-align:center;font-weight:800;letter-spacing:1px;" />
      </div>
      <button type="submit" class="btn btn-emerald btn-full">
        <span class="material-symbols-rounded">lock_open</span>
        تایید کد و باز کردن پنل مدیریت
      </button>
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

// ================= فروشگاه اشتراک VIP و پرداخت درون‌برنامه‌ای =================
function openVipStoreSheet() {
  let selectedPlanId = state.plans.find(p => p.popular)?.id || state.plans[0]?.id;
  let appliedCoupon = null;

  function renderStore() {
    const plan = state.plans.find(p => p.id === selectedPlanId) || state.plans[0];
    const discountPct = appliedCoupon?.percent || 0;
    const finalPrice = Math.round(plan.price * (100 - discountPct) / 100);

    openSheet('خرید اشتراک ویژه VIP دوره ۵۴', `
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
              <span style="font-size:1.1rem;font-weight:900;color:#fbbf24;">${faNum(p.price)} تومان</span>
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

      <button class="btn btn-gold btn-full" id="payNowBtn">
        <span class="material-symbols-rounded">credit_card</span>
        پرداخت آنلاین ${faNum(finalPrice)} تومان
        ${discountPct ? `(${faNum(discountPct)}٪ تخفیف)` : ''}
      </button>
      <div style="text-align:center;font-size:0.69rem;color:var(--text-muted);margin-top:8px;">
        حالت درگاه فعلی: ${state.paymentMode === 'sandbox' ? 'آزمایشی (تست فوری VIP)' : state.paymentMode.toUpperCase()} • فعال‌سازی آنی
      </div>
    `);

    $$('[data-pick-plan]').forEach(el => el.addEventListener('click', () => {
      selectedPlanId = el.dataset.pickPlan;
      renderStore();
    }));

    $('#applyCouponBtn').addEventListener('click', async () => {
      const code = $('#couponInput').value.trim();
      if (!code) return;
      try {
        const res = await api('/api/payment/coupon', { method: 'POST', body: JSON.stringify({ code }) });
        appliedCoupon = res.coupon;
        showToast(`کد تخفیف ${res.coupon.percent}٪ اعمال شد!`, 'success');
        renderStore();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('#payNowBtn').addEventListener('click', async () => {
      if (!state.user) {
        showToast('برای خرید اشتراک ابتدا وارد حساب خود شوید.', 'info');
        return openAuthSheet('login');
      }
      try {
        const res = await api('/api/payment/initiate', {
          method: 'POST',
          body: JSON.stringify({ planId: selectedPlanId, couponCode: appliedCoupon?.code || null })
        });
        if (res.mode === 'redirect' && res.paymentUrl) {
          window.location.href = res.paymentUrl;
          return;
        }
        // صفحه شبیه‌ساز درگاه بانکی شاپرک (Sandbox)
        openSandboxGatewaySheet(res);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  renderStore();
}

function openSandboxGatewaySheet(order) {
  openSheet('درگاه پرداخت شاپرک (حالت تستی Sandbox)', `
    <div style="background:var(--bg-surface-2);border-radius:18px;padding:15px;margin-bottom:14px;text-align:center;">
      <span class="tag tag-accent" style="margin-bottom:8px;">شماره سفارش: ${esc(order.orderId)}</span>
      <div style="font-size:0.9rem;font-weight:800;margin-bottom:4px;">${esc(order.planTitle)}</div>
      <div style="font-size:1.35rem;font-weight:900;color:#34d399;">${faNum(order.amountToman)} تومان</div>
      <div style="font-size:0.72rem;color:var(--text-secondary);margin-top:6px;">
        این درگاه برای تست فوری جریان پرداخت و باز شدن خودکار اشتراک VIP روی Render است. برای فروش واقعی، PAYMENT_MODE را روی zibal یا zarinpal بگذارید.
      </div>
    </div>
    <div style="display:grid;gap:9px;">
      <button class="btn btn-emerald btn-full" id="sbxSuccessBtn">
        <span class="material-symbols-rounded">verified</span>
        تکمیل پرداخت موفق و فعال‌سازی VIP
      </button>
      <button class="btn btn-danger btn-full" id="sbxCancelBtn">انصراف از پرداخت</button>
    </div>
  `);

  $('#sbxSuccessBtn').addEventListener('click', async () => {
    try {
      const res = await api('/api/payment/sandbox-complete', {
        method: 'POST',
        body: JSON.stringify({ orderId: order.orderId, success: true })
      });
      closeSheet();
      launchConfetti();
      showToast(`${res.message} (کد رهگیری: ${res.refId})`, 'success');
      await bootstrapApp();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('#sbxCancelBtn').addEventListener('click', async () => {
    await api('/api/payment/sandbox-complete', { method: 'POST', body: JSON.stringify({ orderId: order.orderId, success: false }) }).catch(() => {});
    closeSheet();
    showToast('پرداخت لغو شد.', 'error');
  });
}

// ================= شیت استاد هوشمند بالینی (AI Clinical Tutor) =================
function openAiTutorSheet({ questionId = null, lessonId = null, contextTitle = '' }) {
  openSheet('استاد هوشمند بالینی (دوره ۵۴)', `
    <div class="tag tag-violet" style="margin-bottom:10px;">موضوع: ${esc(contextTitle)}</div>
    <div id="aiReplyBox" style="background:var(--bg-surface-2);border-radius:16px;padding:13px;min-height:90px;font-size:0.83rem;line-height:1.8;margin-bottom:12px;white-space:pre-line;">
      سوال بالینی خود را بپرسید؛ مثلاً «چرا بقیه گزینه‌ها غلط هستند؟» یا «این بیماری را با تشخیص افتراقی اصلی مقایسه کن».
    </div>
    <div class="chip-scroll" style="margin-bottom:10px;">
      <button class="filter-chip ai-quick" data-prompt="چرا گزینه‌های دیگر غلط هستند؟ خلاصه بگو">چرا بقیه گزینه‌ها غلطند؟</button>
      <button class="filter-chip ai-quick" data-prompt="یک رمز یا نکته حفظی سریع برای این مبحث بگو">نکته حفظی سریع</button>
      <button class="filter-chip ai-quick" data-prompt="تله طراح سوال در این مبحث چیست؟">تله طراح چیست؟</button>
    </div>
    <form id="aiForm" style="display:flex;gap:7px;">
      <input id="aiPromptInput" class="form-input" placeholder="سوال بالینی خود را بنویسید..." required />
      <button type="submit" class="btn btn-primary" style="flex-shrink:0;">ارسال</button>
    </form>
  `);

  async function askAi(prompt) {
    $('#aiReplyBox').textContent = 'در حال تحلیل بالینی بر اساس رفرنس‌های دوره ۵۴...';
    try {
      const res = await api('/api/ai/tutor', {
        method: 'POST',
        body: JSON.stringify({ questionId, lessonId, prompt })
      });
      $('#aiReplyBox').textContent = res.reply;
    } catch (err) {
      $('#aiReplyBox').textContent = 'خطا: ' + err.message;
    }
  }

  $$('.ai-quick').forEach(btn => btn.addEventListener('click', () => askAi(btn.dataset.prompt)));
  $('#aiForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = $('#aiPromptInput').value.trim();
    if (val) askAi(val);
  });
}

// ================= ویو ۸: پنل فرماندهی ادمین (Role-Based Admin Hub) =================
async function renderAdmin() {
  if (!(state.user && state.user.isAdmin)) return navigate('home', { pushHistory: false });

  const container = $('#view-admin');
  container.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال بارگذاری پنل مدیریت...</p></div>`;

  try {
    state.adminData = await api('/api/admin/overview');
  } catch (err) {
    showToast(err.message, 'error');
    return navigate('home', { pushHistory: false });
  }

  const d = state.adminData;

  container.innerHTML = `
    <div class="admin-tabs">
      <button class="admin-tab-btn ${state.adminTab === 'overview' ? 'active' : ''}" data-atab="overview">داشبورد</button>
      <button class="admin-tab-btn ${state.adminTab === 'questions' ? 'active' : ''}" data-atab="questions">سوالات (${faNum(d.questions.length)})</button>
      <button class="admin-tab-btn ${state.adminTab === 'lessons' ? 'active' : ''}" data-atab="lessons">درسنامه (${faNum(d.lessons.length)})</button>
      <button class="admin-tab-btn ${state.adminTab === 'users' ? 'active' : ''}" data-atab="users">کاربران و کد</button>
    </div>
    <div id="adminTabBody"></div>
  `;

  $$('[data-atab]').forEach(btn => btn.addEventListener('click', () => {
    state.adminTab = btn.dataset.atab;
    renderAdmin();
  }));

  const body = $('#adminTabBody');

  if (state.adminTab === 'overview') {
    body.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-lbl">کل کاربران</div>
          <div class="kpi-val">${faNum(d.stats.totalUsers)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-lbl">مشترکین فعال VIP</div>
          <div class="kpi-val" style="color:#fbbf24;">${faNum(d.stats.activeVips)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-lbl">درآمد کل (تومان)</div>
          <div class="kpi-val" style="color:#34d399;">${faNum(d.stats.totalRevenue)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-lbl">بانک محتوا (تست / درس)</div>
          <div class="kpi-val" style="color:var(--accent);">${faNum(d.stats.totalQuestions)} / ${faNum(d.stats.totalLessons)}</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-bottom:14px;">
        <button class="btn btn-primary" id="admQuickAddQ"><span class="material-symbols-rounded">add_circle</span>افزودن تست جدید</button>
        <button class="btn btn-emerald" id="admQuickAddL"><span class="material-symbols-rounded">post_add</span>افزودن درسنامه</button>
      </div>

      <div class="section-head"><h2>آخرین تراکنش‌ها</h2></div>
      ${d.recentPayments.length ? d.recentPayments.map(p => `
        <div class="admin-list-item">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="font-size:0.83rem;">${esc(p.userName)} (${esc(p.userPhone)})</strong>
            <span class="tag ${p.status === 'paid' ? 'tag-free' : 'tag-rose'}">${p.status === 'paid' ? 'موفق' : 'ناموفق/معلق'}</span>
          </div>
          <div style="font-size:0.74rem;color:var(--text-secondary);margin-top:4px;">${esc(p.planTitle)} — ${faNum(p.amountToman)} تومان</div>
        </div>
      `).join('') : '<div class="admin-list-item" style="text-align:center;color:var(--text-muted);font-size:0.78rem;">هنوز تراکنشی ثبت نشده است.</div>'}
    `;
    $('#admQuickAddQ').addEventListener('click', openAddQuestionSheet);
    $('#admQuickAddL').addEventListener('click', openAddLessonSheet);
  }

  else if (state.adminTab === 'questions') {
    body.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;">
        <button class="btn btn-primary" id="admAddQBtn"><span class="material-symbols-rounded">add</span>تست جدید</button>
        <button class="btn btn-ghost" id="admBulkQBtn"><span class="material-symbols-rounded">upload_file</span>ورود گروهی JSON</button>
      </div>
      ${d.questions.map(q => {
        const sub = state.subjects.find(s => s.id === q.subjectId);
        return `
          <div class="admin-list-item">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
              <div style="display:flex;gap:5px;flex-wrap:wrap;">
                <span class="tag tag-accent">${esc(sub?.name || q.subjectId)}</span>
                ${q.isVip ? '<span class="tag tag-vip">VIP</span>' : '<span class="tag tag-free">رایگان</span>'}
              </div>
              <button class="icon-btn small" style="color:#fb7185;" data-del-q="${q.id}" title="حذف سوال">
                <span class="material-symbols-rounded" style="font-size:17px;">delete</span>
              </button>
            </div>
            <div style="font-size:0.8rem;line-height:1.6;">${esc(q.stem.slice(0, 115))}...</div>
          </div>
        `;
      }).join('')}
    `;
    $('#admAddQBtn').addEventListener('click', openAddQuestionSheet);
    $('#admBulkQBtn').addEventListener('click', openBulkImportSheet);
    $$('[data-del-q]').forEach(btn => btn.addEventListener('click', async () => {
      await api(`/api/admin/questions/${btn.dataset.delQ}`, { method: 'DELETE' });
      showToast('سوال حذف شد.');
      await bootstrapApp();
      renderAdmin();
    }));
  }

  else if (state.adminTab === 'lessons') {
    body.innerHTML = `
      <button class="btn btn-emerald btn-full" style="margin-bottom:12px;" id="admAddLBtn">
        <span class="material-symbols-rounded">post_add</span>انتشار درسنامه بالینی جدید
      </button>
      ${d.lessons.map(l => {
        const sub = state.subjects.find(s => s.id === l.subjectId);
        return `
          <div class="admin-list-item">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
              <div style="display:flex;gap:5px;">
                <span class="tag tag-accent">${esc(sub?.name || l.subjectId)}</span>
                ${l.isVip ? '<span class="tag tag-vip">VIP</span>' : '<span class="tag tag-free">رایگان</span>'}
              </div>
              <button class="icon-btn small" style="color:#fb7185;" data-del-l="${l.id}">
                <span class="material-symbols-rounded" style="font-size:17px;">delete</span>
              </button>
            </div>
            <strong style="font-size:0.84rem;">${esc(l.title)}</strong>
          </div>
        `;
      }).join('')}
    `;
    $('#admAddLBtn').addEventListener('click', openAddLessonSheet);
    $$('[data-del-l]').forEach(btn => btn.addEventListener('click', async () => {
      await api(`/api/admin/lessons/${btn.dataset.delL}`, { method: 'DELETE' });
      showToast('درسنامه حذف شد.');
      await bootstrapApp();
      renderAdmin();
    }));
  }

  else if (state.adminTab === 'users') {
    body.innerHTML = `
      <div class="reader-box" style="margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <strong style="font-size:0.86rem;">🔑 کدهای بازکردن پنل ادمین</strong>
          <button class="pill-btn install-btn" id="admNewCodeBtn">+ ساخت کد جدید</button>
        </div>
        ${d.adminCodes.map(c => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:12px;background:var(--bg-surface-2);margin-bottom:6px;">
            <div>
              <code dir="ltr" style="font-weight:900;color:#34d399;">${esc(c.code)}</code>
              <div style="font-size:0.69rem;color:var(--text-muted);">${esc(c.label)} • مصرف: ${faNum(c.usedCount)} از ${faNum(c.maxUses)}</div>
            </div>
            <button class="icon-btn small" style="color:#fb7185;" data-del-code="${esc(c.code)}"><span class="material-symbols-rounded" style="font-size:16px;">delete</span></button>
          </div>
        `).join('')}
      </div>

      <div class="section-head"><h2>مدیریت کاربران (${faNum(d.users.length)})</h2></div>
      ${d.users.map(u => `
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
            <button class="pill-btn" style="background:var(--amber-soft);color:#fbbf24;" data-grant-vip="${u.id}">+۳۰ روز VIP</button>
            <button class="pill-btn" style="background:var(--emerald-soft);color:#34d399;" data-toggle-role="${u.id}" data-next-role="${u.isAdmin ? 'user' : 'admin'}">
              ${u.isAdmin ? 'لغو ادمین' : 'ارتقا به ادمین'}
            </button>
          </div>
        </div>
      `).join('')}
    `;

    $('#admNewCodeBtn').addEventListener('click', openCreateAdminCodeSheet);
    $$('[data-del-code]').forEach(btn => btn.addEventListener('click', async () => {
      await api(`/api/admin/codes/${encodeURIComponent(btn.dataset.delCode)}`, { method: 'DELETE' });
      showToast('کد ادمین حذف شد.');
      renderAdmin();
    }));
    $$('[data-grant-vip]').forEach(btn => btn.addEventListener('click', async () => {
      await api(`/api/admin/users/${btn.dataset.grantVip}`, { method: 'PATCH', body: JSON.stringify({ grantVipDays: 30 }) });
      showToast('۳۰ روز اشتراک VIP برای کاربر شارژ شد.', 'success');
      renderAdmin();
    }));
    $$('[data-toggle-role]').forEach(btn => btn.addEventListener('click', async () => {
      try {
        await api(`/api/admin/users/${btn.dataset.toggleRole}`, { method: 'PATCH', body: JSON.stringify({ role: btn.dataset.nextRole }) });
        showToast('نقش کاربری به‌روزرسانی شد.', 'success');
        renderAdmin();
      } catch (err) { showToast(err.message, 'error'); }
    }));
  }
}

function openAddQuestionSheet() {
  openSheet('افزودن تست جدید به بانک آزمون', `
    <form id="addQForm">
      <div class="form-group">
        <label class="form-label">درس مربوطه</label>
        <select class="form-select" name="subjectId">
          ${state.subjects.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
        </select>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="form-group"><label class="form-label">زیرمبحث</label><input class="form-input" name="subtopic" placeholder="مثلاً: قلب و عروق" required /></div>
        <div class="form-group"><label class="form-label">سال / منبع</label><input class="form-input" name="year" value="تالیفی دوره ۵۴" /></div>
      </div>
      <div class="form-group"><label class="form-label">رفرنس دقیق (کتاب و فصل)</label><input class="form-input" name="reference" placeholder="مثلاً: هریسون ۲۲ - فصل ۲۷۵" /></div>
      <div class="form-group"><label class="form-label">متن کامل سوال</label><textarea class="form-textarea" name="stem" required></textarea></div>
      <div class="form-group"><label class="form-label">گزینه الف (0)</label><input class="form-input" name="opt0" required /></div>
      <div class="form-group"><label class="form-label">گزینه ب (1)</label><input class="form-input" name="opt1" required /></div>
      <div class="form-group"><label class="form-label">گزینه ج (2)</label><input class="form-input" name="opt2" required /></div>
      <div class="form-group"><label class="form-label">گزینه د (3)</label><input class="form-input" name="opt3" required /></div>
      <div class="form-group">
        <label class="form-label">گزینه صحیح</label>
        <select class="form-select" name="correctIndex">
          <option value="0">گزینه الف</option><option value="1">گزینه ب</option><option value="2">گزینه ج</option><option value="3">گزینه د</option>
        </select>
      </div>
      <div class="form-group"><label class="form-label">پاسخ تشریحی کامل</label><textarea class="form-textarea" name="explanation" required></textarea></div>
      <div class="form-group"><label class="form-label">نکته تله طراح سوال (اختیاری)</label><input class="form-input" name="trapNote" /></div>
      <div style="display:flex;gap:14px;margin-bottom:14px;font-size:0.8rem;">
        <label><input type="checkbox" name="isVip" /> مخصوص VIP</label>
        <label><input type="checkbox" name="cycle54Tag" checked /> تگ تغییرات دوره ۵۴</label>
      </div>
      <button type="submit" class="btn btn-primary btn-full">ذخیره و انتشار آنی تست</button>
    </form>
  `);

  $('#addQForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {
      subjectId: fd.get('subjectId'),
      subtopic: fd.get('subtopic'),
      year: fd.get('year'),
      reference: fd.get('reference'),
      stem: fd.get('stem'),
      options: [fd.get('opt0'), fd.get('opt1'), fd.get('opt2'), fd.get('opt3')],
      correctIndex: Number(fd.get('correctIndex')),
      explanation: fd.get('explanation'),
      trapNote: fd.get('trapNote'),
      isVip: fd.get('isVip') === 'on',
      cycle54Tag: fd.get('cycle54Tag') === 'on'
    };
    try {
      const res = await api('/api/admin/questions', { method: 'POST', body: JSON.stringify(body) });
      closeSheet();
      showToast(res.message, 'success');
      await bootstrapApp();
      renderAdmin();
    } catch (err) { showToast(err.message, 'error'); }
  });
}

function openBulkImportSheet() {
  openSheet('ورود گروهی سوالات (JSON)', `
    <p style="font-size:0.76rem;color:var(--text-secondary);line-height:1.6;margin-bottom:10px;">
      آرایه‌ای از سوالات را با فرمت JSON وارد کنید تا همگی یکجا منتشر شوند:
    </p>
    <textarea id="bulkJsonArea" class="form-textarea" dir="ltr" style="min-height:160px;font-family:monospace;font-size:0.75rem;">[
  {
    "subjectId": "internal",
    "subtopic": "قلب",
    "year": "دوره ۵۴",
    "reference": "هریسون ۲۲",
    "stem": "متن سوال نمونه...",
    "options": ["گزینه ۱", "گزینه ۲", "گزینه ۳", "گزینه ۴"],
    "correctIndex": 0,
    "explanation": "توضیح تشریحی...",
    "isVip": false,
    "cycle54Tag": true
  }
]</textarea>
    <button class="btn btn-emerald btn-full" style="margin-top:10px;" id="submitBulkBtn">ایمپورت همه سوالات</button>
  `);

  $('#submitBulkBtn').addEventListener('click', async () => {
    try {
      const parsed = JSON.parse($('#bulkJsonArea').value);
      const res = await api('/api/admin/questions/bulk', { method: 'POST', body: JSON.stringify({ questions: parsed }) });
      closeSheet();
      showToast(res.message, 'success');
      await bootstrapApp();
      renderAdmin();
    } catch (err) { showToast('خطا در فرمت JSON: ' + err.message, 'error'); }
  });
}

function openAddLessonSheet() {
  openSheet('انتشار درسنامه بالینی جدید', `
    <form id="addLForm">
      <div class="form-group">
        <label class="form-label">درس</label>
        <select class="form-select" name="subjectId">
          ${state.subjects.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group"><label class="form-label">عنوان درسنامه</label><input class="form-input" name="title" required /></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div class="form-group"><label class="form-label">زیرمبحث</label><input class="form-input" name="subtopic" required /></div>
        <div class="form-group"><label class="form-label">رفرنس دوره ۵۴</label><input class="form-input" name="reference" value="هریسون ۲۲" /></div>
      </div>
      <div class="form-group"><label class="form-label">خلاصه کوتاه</label><input class="form-input" name="summary" /></div>
      <div class="form-group"><label class="form-label">اولین اقدام تشخیصی</label><textarea class="form-textarea" name="firstStep"></textarea></div>
      <div class="form-group"><label class="form-label">بهترین درمان (Gold Standard)</label><textarea class="form-textarea" name="bestTreatment"></textarea></div>
      <div class="form-group"><label class="form-label">نکات طلایی (هر خط یک نکته)</label><textarea class="form-textarea" name="pearlsText"></textarea></div>
      <div class="form-group"><label class="form-label">تله طراح سوال</label><input class="form-input" name="trap" /></div>
      <div style="display:flex;gap:14px;margin-bottom:14px;font-size:0.8rem;">
        <label><input type="checkbox" name="isVip" /> مخصوص VIP</label>
        <label><input type="checkbox" name="cycle54Update" checked /> آپدیت جدید دوره ۵۴</label>
      </div>
      <button type="submit" class="btn btn-emerald btn-full">انتشار درسنامه</button>
    </form>
  `);

  $('#addLForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {
      subjectId: fd.get('subjectId'),
      title: fd.get('title'),
      subtopic: fd.get('subtopic'),
      reference: fd.get('reference'),
      summary: fd.get('summary'),
      firstStep: fd.get('firstStep'),
      bestTreatment: fd.get('bestTreatment'),
      pearls: String(fd.get('pearlsText') || '').split('\n').map(x => x.trim()).filter(Boolean),
      trap: fd.get('trap'),
      isVip: fd.get('isVip') === 'on',
      cycle54Update: fd.get('cycle54Update') === 'on'
    };
    try {
      const res = await api('/api/admin/lessons', { method: 'POST', body: JSON.stringify(body) });
      closeSheet();
      showToast(res.message, 'success');
      await bootstrapApp();
      renderAdmin();
    } catch (err) { showToast(err.message, 'error'); }
  });
}

function openCreateAdminCodeSheet() {
  openSheet('ساخت کد اختصاصی باز کردن پنل ادمین', `
    <form id="newCodeForm">
      <div class="form-group"><label class="form-label">عنوان / نام همکار</label><input class="form-input" name="label" placeholder="مثلاً: کد دکتر محمدی (طراح داخلی)" required /></div>
      <div class="form-group"><label class="form-label">کد دلخواه (خالی = تولید خودکار)</label><input class="form-input" name="code" dir="ltr" placeholder="ADM-..." /></div>
      <div class="form-group"><label class="form-label">سقف تعداد استفاده</label><input class="form-input" name="maxUses" type="number" min="1" value="1" /></div>
      <button type="submit" class="btn btn-emerald btn-full">تولید کد ادمین</button>
    </form>
  `);
  $('#newCodeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await api('/api/admin/codes', {
        method: 'POST',
        body: JSON.stringify({ label: fd.get('label'), code: fd.get('code'), maxUses: Number(fd.get('maxUses')) })
      });
      closeSheet();
      showToast(res.message, 'success');
      renderAdmin();
    } catch (err) { showToast(err.message, 'error'); }
  });
}

// ================= رندر ویوی فعلی و راه‌اندازی اولیه =================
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

async function bootstrapApp() {
  try {
    const data = await api('/api/bootstrap');
    state.meta = data.meta;
    state.paymentMode = data.paymentMode;
    state.user = data.user;
    state.subjects = data.subjects;
    state.plans = data.plans;
    state.lessons = data.lessons;
    state.questions = data.questions;
    updateHeaderAndNav();
    renderCurrentView();
  } catch (err) {
    showToast('خطا در دریافت اطلاعات: ' + err.message, 'error');
  }
}

// ثبت Service Worker و دکمه نصب PWA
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
    showToast('رزیدنت‌پرو روی گوشی شما نصب شد!', 'success');
    $('#installPwaBtn').classList.add('hidden');
  }
  state.deferredPrompt = null;
});

// شروع اپلیکیشن + چک بازگشت از درگاه پرداخت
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
    $('#splashScreen').classList.add('fade-out');
    setTimeout(() => $('#splashScreen').remove(), 600);
  }, 850);
})();
