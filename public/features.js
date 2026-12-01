/* =====================================================================
   رزیدنت‌پرو ۵۴ — ماژول امکانات پیشرفته
   ۱) مدومایند (مایندمپ بالینی + کوییز پره‌مایندمپ)
   ۲) کپسول هوشمند میکرومبحثی (خلاصه + جدول + تست منتخب آموزشی)
   ۳) آزمون‌ساز هوشمند ۳موده (درسمحور / مبحث‌محور / مروری)
   ۴) برنامه هوشمند ۲۱ مرحله دستیاری + ۱۶ مرحله پره‌انترنی
   ۵) باکس‌های مرور هوشمند (اشتباه / سفید / دشوار / FSRS)
   ۶) گزارش و آنالیز مو به موی عملکرد روزانه
   ۷) دستیار مطالعه شخصی (تحلیل ۲۷ زمینه + چارت + جدول + نقشه راه ۷روزه)
   ۸) بوکمارک‌ها و یادداشت‌های من با تفکیک مبحثی هوشمند
   ۹) هایلایت دبل‌تپ پاسخنامه تشریحی + یادداشت/رمزگذاری شخصی روی هر تست
   ۱۰) نمونه تصادفی رایگان پاسخنامه تشریحی و درسنامه
   ===================================================================== */

const featureState = {
  catalogLoaded: false,
  mindmaps: [],
  capsules: [],
  examStages: { residency: [], preintern: [] },
  subtopics: [],
  // مدومایند
  mmSubjectFilter: 'all',
  mmSearch: '',
  activeMindmapId: null,
  mmQuizAnswers: {},
  // کپسول میکرومبحثی
  capSubjectFilter: 'all',
  capSearch: '',
  activeCapsuleId: null,
  capEmbeddedQ: null,
  capEmbeddedAnswer: null,
  // ابزار هایلایت چندرنگ پاسخنامه
  activeHighlightColor: 'amber',
  tapHighlightMode: false,
  // برنامه آزمون‌های مرحله‌ای
  stageTrack: 'residency',
  // باکس‌های مرور هوشمند
  reviewBoxes: null,
  activeReviewBox: 'wrong',
  // بوکمارک‌ها و یادداشت‌ها
  bookmarksTab: 'bookmarks',
  bookmarksSearch: '',
  bookmarksItems: [],
  // گزارش روزانه و دستیار مطالعه ۲۷بعدی
  dailyReport: null,
  assistantReport: null,
  assistantTab: 'overview',
  // آزمون‌ساز هوشمند ۳موده
  builder: {
    mode: 'subject', // subject | subtopic | review
    subjectIds: [],
    subtopics: [],
    reviewBuckets: ['wrong', 'blank', 'hard'],
    count: 15,
    difficulty: 'all',
    quizMode: 'study',
    onlyUnsolved: false,
    cycle54Only: false
  }
};

function resetClientFeatureStates() {
  featureState.catalogLoaded = false;
  featureState.activeMindmapId = null;
  featureState.mmQuizAnswers = {};
  featureState.activeCapsuleId = null;
  featureState.capEmbeddedQ = null;
  featureState.capEmbeddedAnswer = null;
  featureState.reviewBoxes = null;
  featureState.bookmarksItems = [];
  featureState.dailyReport = null;
  featureState.assistantReport = null;
  if (typeof aiGenState !== 'undefined') {
    aiGenState.loading = false;
    aiGenState.status = null;
    aiGenState.result = null;
    aiGenState.answers = {};
    aiGenState.selectedToSave = new Set();
    aiGenState.saving = false;
    aiGenState.capsuleLoading = false;
    aiGenState.capsuleSaving = false;
    aiGenState.capsuleResult = null;
    aiGenState.lastSavedCapsuleId = null;
  }
}

// ================= بارگذاری کاتالوگ امکانات =================
async function loadFeaturesCatalog() {
  try {
    const data = await api('/api/features/catalog');
    featureState.mindmaps = data.mindmaps || [];
    featureState.capsules = data.capsules || [];
    featureState.examStages = data.examStages || { residency: [], preintern: [] };
    featureState.subtopics = data.subtopics || [];
    featureState.catalogLoaded = true;
  } catch (err) {
    console.warn('Features catalog load failed:', err.message);
  }
}

function trackStudyTimeSilent(subjectId, seconds = 60) {
  if (!state.user || !subjectId) return;
  api('/api/activity/study-time', {
    method: 'POST',
    body: JSON.stringify({ subjectId, seconds })
  }).catch(() => {});
}

// ================= بخش‌بندی پاسخنامه برای هایلایت دبل‌تپ =================
function splitExplanationForUi(text) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const raw = clean
    .split(/(?<=[.!؟؛])\s+(?=\S)/)
    .map(s => s.trim())
    .filter(Boolean);
  if (raw.length <= 1 && clean.length > 140 && clean.includes('؛')) {
    return clean.split('؛').map((s, i, arr) => (i < arr.length - 1 ? s.trim() + '؛' : s.trim())).filter(Boolean);
  }
  return raw.length ? raw : [clean];
}

const HIGHLIGHT_PALETTE = [
  { id: 'amber', label: 'کهربایی (نکته کلیدی)', hex: '#f59e0b' },
  { id: 'emerald', label: 'زمردی (درمان)', hex: '#10b981' },
  { id: 'sky', label: 'آبی (تشخیص)', hex: '#0ea5e9' },
  { id: 'rose', label: 'مرجانی (تله طراح)', hex: '#f43f5e' }
];
const HIGHLIGHT_COLOR_IDS = HIGHLIGHT_PALETTE.map(c => c.id);

function normalizeClientHighlights(raw) {
  if (!Array.isArray(raw)) return [];
  const byIdx = new Map();
  for (const item of raw) {
    if (typeof item === 'number' && Number.isInteger(item) && item >= 0 && item <= 200) {
      byIdx.set(item, 'amber');
    } else if (item && typeof item === 'object') {
      const idx = Number(item.index);
      if (Number.isInteger(idx) && idx >= 0 && idx <= 200) {
        const col = HIGHLIGHT_COLOR_IDS.includes(item.color) ? item.color : 'amber';
        byIdx.set(idx, col);
      }
    }
  }
  return Array.from(byIdx.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([index, color]) => ({ index, color }));
}

function toggleClientHighlightList(raw, segmentIndex, color = 'amber') {
  const safeColor = HIGHLIGHT_COLOR_IDS.includes(color) ? color : 'amber';
  const list = normalizeClientHighlights(raw);
  const existingIdx = list.findIndex(x => x.index === segmentIndex);
  if (existingIdx >= 0) {
    if (list[existingIdx].color === safeColor) {
      list.splice(existingIdx, 1);
    } else {
      list[existingIdx] = { index: segmentIndex, color: safeColor };
    }
  } else {
    list.push({ index: segmentIndex, color: safeColor });
    list.sort((a, b) => a.index - b.index);
  }
  return list;
}

function getQuestionExpHighlights(qId, serverHighlights) {
  if (state.user) return normalizeClientHighlights(serverHighlights);
  const map = state.guestProgress.expHighlights || {};
  return normalizeClientHighlights(map[qId]);
}

function getQuestionPersonalNote(qId, serverNote) {
  if (state.user) return serverNote || '';
  const map = state.guestProgress.notes || {};
  return map[qId] || '';
}

function renderInteractiveExplanationHtml(qId, explanationText, existingHighlights = []) {
  const segs = splitExplanationForUi(explanationText);
  const hlList = getQuestionExpHighlights(qId, existingHighlights);
  const hlMap = new Map(hlList.map(h => [h.index, h.color]));
  const activeColor = HIGHLIGHT_COLOR_IDS.includes(featureState.activeHighlightColor)
    ? featureState.activeHighlightColor
    : 'amber';
  const tapOn = Boolean(featureState.tapHighlightMode);

  return `
    <div class="hl-toolbar" data-hl-toolbar="${esc(qId)}">
      <button type="button" class="hl-mode-btn ${tapOn ? 'active' : ''}" data-hl-mode-toggle="1" aria-pressed="${tapOn ? 'true' : 'false'}">
        <span class="material-symbols-rounded" style="font-size:17px;">ink_highlighter</span>
        <span>${tapOn ? 'حالت تک‌لمس فعال' : 'هایلایت و راهنما'}</span>
      </button>
      <div class="hl-swatches" role="radiogroup" aria-label="انتخاب رنگ هایلایت">
        ${HIGHLIGHT_PALETTE.map(c => `
          <button
            type="button"
            class="hl-color-btn ${activeColor === c.id ? 'active' : ''}"
            data-hl-color="${c.id}"
            title="${esc(c.label)}"
            aria-label="رنگ هایلایت ${esc(c.label)}"
            aria-checked="${activeColor === c.id ? 'true' : 'false'}"
          ><span style="background:${c.hex};"></span></button>
        `).join('')}
      </div>
      <span class="tabular-nums" data-hl-count="1" style="font-size:0.7rem;color:var(--text-muted);font-weight:700;">
        ${hlList.length ? `${faNum(hlList.length)} هایلایت` : 'دبل‌تپ روی جمله'}
      </span>
    </div>
    <div class="hl-guide-box ${tapOn ? '' : 'hidden'}" data-hl-guide="1">
      <strong>راهنمای هایلایت پاسخنامه:</strong>
      همیشه با <strong>دبل‌تپ (یا دبل‌کلیک)</strong> روی هر جمله می‌توانید آن را هایلایت کنید. الان که حالت <strong>تک‌لمس</strong> فعال است، با <strong>یک لمس ساده</strong> روی هر جمله، هایلایت با رنگ انتخابی اعمال یا حذف می‌شود.
      <div style="margin-top:4px;font-size:0.7rem;color:var(--text-secondary);">
        کهربایی: نکته کلیدی · زمردی: درمان · آبی: تشخیص · مرجانی: تله طراح
      </div>
    </div>
    <div class="exp-highlight-wrap selectable-text ${tapOn ? 'hl-tap-active' : ''}" data-exp-qid="${esc(qId)}">
      ${segs.map((seg, i) => {
        const col = hlMap.get(i);
        return `<span class="exp-seg ${col ? `exp-highlighted exp-hl-${col}` : ''}" data-exp-seg="${i}" data-hl-current="${col || ''}">${esc(seg)}</span> `;
      }).join('')}
    </div>
  `;
}

function applyHighlightsToDom(rootEl, hlList) {
  const norm = normalizeClientHighlights(hlList);
  const hlMap = new Map(norm.map(h => [h.index, h.color]));
  $$('[data-exp-seg]', rootEl).forEach(segEl => {
    const idx = Number(segEl.dataset.expSeg);
    const col = hlMap.get(idx) || '';
    segEl.classList.remove('exp-highlighted', 'exp-hl-amber', 'exp-hl-emerald', 'exp-hl-sky', 'exp-hl-rose');
    if (col) {
      segEl.classList.add('exp-highlighted', `exp-hl-${col}`);
    }
    segEl.dataset.hlCurrent = col;
  });
  const countEl = $('[data-hl-count]', rootEl);
  if (countEl) {
    countEl.textContent = norm.length ? `${faNum(norm.length)} هایلایت` : 'دبل‌تپ روی جمله';
  }
}

function bindInteractiveExplanation(rootEl, qId, onChanged) {
  let lastTapIdx = -1;
  let lastTapTime = 0;
  let lastTouchHandledAt = 0;
  let currentList = [];

  // همگام‌سازی لیست فعلی از DOM رندر شده
  $$('[data-exp-seg]', rootEl).forEach(segEl => {
    const col = segEl.dataset.hlCurrent;
    if (col) currentList.push({ index: Number(segEl.dataset.expSeg), color: col });
  });

  const wrapEl = $('[data-exp-qid]', rootEl);
  const guideEl = $('[data-hl-guide]', rootEl);
  const modeBtn = $('[data-hl-mode-toggle]', rootEl);

  function syncModeUi() {
    const on = Boolean(featureState.tapHighlightMode);
    if (modeBtn) {
      modeBtn.classList.toggle('active', on);
      modeBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      const labelSpan = modeBtn.querySelector('span:last-child');
      if (labelSpan) labelSpan.textContent = on ? 'حالت تک‌لمس فعال' : 'هایلایت و راهنما';
    }
    if (guideEl) guideEl.classList.toggle('hidden', !on);
    if (wrapEl) wrapEl.classList.toggle('hl-tap-active', on);
  }

  modeBtn?.addEventListener('click', () => {
    featureState.tapHighlightMode = !featureState.tapHighlightMode;
    syncModeUi();
    showToast(featureState.tapHighlightMode ? 'حالت هایلایت تک‌لمسی فعال شد' : 'حالت دبل‌تپ فعال است');
  });

  $$('[data-hl-color]', rootEl).forEach(btn => {
    btn.addEventListener('click', () => {
      const nextColor = btn.dataset.hlColor;
      if (!HIGHLIGHT_COLOR_IDS.includes(nextColor)) return;
      featureState.activeHighlightColor = nextColor;
      $$('[data-hl-color]', rootEl).forEach(b => {
        const isAct = b.dataset.hlColor === nextColor;
        b.classList.toggle('active', isAct);
        b.setAttribute('aria-checked', isAct ? 'true' : 'false');
      });
    });
  });

  async function toggleSeg(idx) {
    const pickedColor = HIGHLIGHT_COLOR_IDS.includes(featureState.activeHighlightColor)
      ? featureState.activeHighlightColor
      : 'amber';
    const prevSnapshot = [...currentList];
    const nextList = toggleClientHighlightList(currentList, idx, pickedColor);
    const wasHighlighted = nextList.find(x => x.index === idx);

    currentList = nextList;
    applyHighlightsToDom(rootEl, nextList);

    if (state.user) {
      try {
        const res = await api('/api/progress/explanation-highlight', {
          method: 'POST',
          body: JSON.stringify({ questionId: qId, segmentIndex: idx, color: pickedColor })
        });
        currentList = normalizeClientHighlights(res.highlights);
        applyHighlightsToDom(rootEl, currentList);
        if (onChanged) onChanged(currentList);
      } catch (err) {
        currentList = prevSnapshot;
        applyHighlightsToDom(rootEl, prevSnapshot);
        showToast(err.message, 'error');
        return;
      }
    } else {
      if (!state.guestProgress.expHighlights) state.guestProgress.expHighlights = {};
      state.guestProgress.expHighlights[qId] = nextList;
      saveGuestProgress();
      if (onChanged) onChanged(nextList);
    }

    const colLabel = HIGHLIGHT_PALETTE.find(c => c.id === pickedColor)?.label.split(' ')[0] || '';
    showToast(wasHighlighted ? `هایلایت ${colLabel} ثبت شد` : 'هایلایت برداشته شد', 'success');
  }

  $$('[data-exp-seg]', rootEl).forEach(el => {
    const idx = Number(el.dataset.expSeg);

    // تک‌لمس فقط وقتی حالت هایلایت تک‌لمسی روشن باشد
    el.addEventListener('click', (e) => {
      if (!featureState.tapHighlightMode) return;
      if (Date.now() - lastTouchHandledAt < 400) return;
      e.preventDefault();
      toggleSeg(idx);
    });

    // دبل‌کلیک دسکتاپ (وقتی حالت تک‌لمسی خاموش است)
    el.addEventListener('dblclick', (e) => {
      if (featureState.tapHighlightMode) return;
      e.preventDefault();
      toggleSeg(idx);
    });

    // دبل‌تپ موبایل (تاچ)
    el.addEventListener('touchend', (e) => {
      if (featureState.tapHighlightMode) return;
      const now = Date.now();
      if (lastTapIdx === idx && now - lastTapTime < 340) {
        e.preventDefault();
        lastTapTime = 0;
        lastTapIdx = -1;
        lastTouchHandledAt = now;
        toggleSeg(idx);
      } else {
        lastTapIdx = idx;
        lastTapTime = now;
      }
    });
  });
}

function renderPersonalNoteBoxHtml(qId, serverNote = '') {
  const noteVal = getQuestionPersonalNote(qId, serverNote);
  return `
    <div class="note-box">
      <div class="note-box-head">
        <span style="display:flex;align-items:center;gap:6px;">
          <span class="material-symbols-rounded" style="font-size:18px;color:var(--accent);">edit_note</span>
          یادداشت و رمزگذاری شخصی من روی این تست
        </span>
        <span id="noteSavedBadge-${esc(qId)}" style="font-size:0.68rem;color:var(--emerald-text);">${noteVal ? 'ذخیره‌شده' : ''}</span>
      </div>
      <textarea class="note-textarea" id="noteInput-${esc(qId)}" placeholder="رمزگذاری، نکته طلایی یا کلیدواژه شخصی خودت را اینجا بنویس...">${esc(noteVal)}</textarea>
      <div class="note-actions-row">
        <span style="font-size:0.68rem;color:var(--text-muted);">در بخش «بوکمارک‌ها و یادداشت‌های من» همیشه قابل جستجوست</span>
        <button class="btn btn-primary" type="button" style="padding:7px 13px;font-size:0.74rem;min-height:36px;" id="saveNoteBtn-${esc(qId)}">ذخیره یادداشت</button>
      </div>
    </div>
  `;
}

function bindPersonalNoteBox(rootEl, qId, onSaved) {
  const btn = $(`#saveNoteBtn-${CSS.escape(qId)}`, rootEl);
  const input = $(`#noteInput-${CSS.escape(qId)}`, rootEl);
  const badge = $(`#noteSavedBadge-${CSS.escape(qId)}`, rootEl);
  if (!btn || !input) return;

  btn.addEventListener('click', async () => {
    const val = input.value.trim();
    btn.disabled = true;
    try {
      if (state.user) {
        const res = await api('/api/progress/note', {
          method: 'POST',
          body: JSON.stringify({ questionId: qId, note: val })
        });
        if (onSaved) onSaved(res.note);
        showToast(res.message, 'success');
      } else {
        if (!state.guestProgress.notes) state.guestProgress.notes = {};
        if (val) state.guestProgress.notes[qId] = val;
        else delete state.guestProgress.notes[qId];
        saveGuestProgress();
        if (onSaved) onSaved(val);
        showToast(val ? 'یادداشت شخصی ذخیره شد.' : 'یادداشت پاک شد.', 'success');
      }
      if (badge) badge.textContent = val ? 'ذخیره‌شده ✓' : '';
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

// ================= ۱. نمونه تصادفی رایگان پاسخنامه تشریحی =================
async function openRandomSampleQuestionSheet() {
  try {
    showToast('در حال انتخاب یک نمونه تصادفی رایگان...');
    const res = await api('/api/quiz/random-sample');
    const q = res.question;
    const sub = state.subjects.find(s => s.id === q.subjectId);
    const letters = ['الف', 'ب', 'ج', 'د'];

    openSheet('نمونه رندوم رایگان پاسخنامه تشریحی', `
      <div style="font-size:0.74rem;color:var(--text-secondary);margin-bottom:8px;">
        ${esc(sub?.name || q.subjectId)} · ${esc(q.subtopic)} · ${esc(q.year)}
      </div>
      <div class="question-stem selectable-text" style="margin-bottom:12px;">${esc(q.stem)}</div>
      <div style="display:grid;gap:6px;margin-bottom:12px;">
        ${q.options.map((opt, idx) => `
          <div class="option-btn ${idx === q.correctIndex ? 'correct' : ''}" style="margin:0;cursor:default;">
            <span class="opt-letter">${letters[idx]}</span>
            <span class="opt-text">${esc(opt)}</span>
          </div>
        `).join('')}
      </div>
      <div class="reader-box" style="margin-bottom:10px;">
        <div style="font-weight:800;font-size:0.82rem;color:var(--emerald-text);margin-bottom:6px;">
          پاسخ تشریحی رفرنس‌دار (${esc(q.reference)})
        </div>
        ${renderInteractiveExplanationHtml(q.id, q.explanation, q.explanationHighlights)}
        ${q.trapNote ? `
          <div class="clinical-callout callout-trap" style="margin-top:8px;">
            <div class="callout-title" style="color:var(--rose-text);"><span class="material-symbols-rounded" style="font-size:17px;">warning</span>تله طراح سوال</div>
            <div class="callout-text">${esc(q.trapNote)}</div>
          </div>` : ''}
      </div>
      ${renderPersonalNoteBoxHtml(q.id, q.personalNote)}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
        <button class="btn btn-primary" id="anotherRandomSampleBtn">نمونه رندوم بعدی</button>
        <button class="btn btn-emerald" id="practiceRandomSampleBtn">شروع تست از همین درس</button>
      </div>
    `);

    const contentEl = $('#sheetContent');
    bindInteractiveExplanation(contentEl, q.id);
    bindPersonalNoteBox(contentEl, q.id);
    $('#anotherRandomSampleBtn')?.addEventListener('click', openRandomSampleQuestionSheet);
    $('#practiceRandomSampleBtn')?.addEventListener('click', () => {
      closeSheet();
      launchQuizFromServer({ mode: 'study', source: 'subject', subjectId: q.subjectId, count: 15, title: `تست‌های ${sub?.name || ''}` });
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openRandomFreeLesson() {
  const freeLessons = state.lessons.filter(l => !l.locked);
  if (!freeLessons.length) return showToast('درسنامه رایگانی یافت نشد.');
  const pick = freeLessons[Math.floor(Math.random() * freeLessons.length)];
  openLessonDetail(pick.id);
}

// ================= ۲. مدومایند (مایندمپ‌های بالینی + کوییز پره‌مایندمپ) =================
async function renderMindmapsView() {
  const el = $('#view-mindmaps');
  if (!featureState.catalogLoaded) await loadFeaturesCatalog();
  const list = featureState.mindmaps || [];

  if (featureState.activeMindmapId) {
    const mm = list.find(x => x.id === featureState.activeMindmapId);
    if (!mm) {
      featureState.activeMindmapId = null;
      return renderMindmapsView();
    }
    const sub = state.subjects.find(s => s.id === mm.subjectId);
    const letters = ['الف', 'ب', 'ج', 'د'];

    el.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <button class="btn btn-ghost" style="padding:7px 12px;font-size:0.76rem;" id="mmBackListBtn">
          <span class="material-symbols-rounded" style="font-size:18px;">arrow_forward</span>
          فهرست مایندمپ‌ها
        </button>
        <span style="font-size:0.74rem;color:var(--text-muted);">${esc(sub?.name || mm.subjectId)} · ${esc(mm.subtopic)}</span>
      </div>

      <div class="mm-root-node">${esc(mm.rootLabel)}</div>
      <div style="font-size:0.72rem;color:var(--text-secondary);text-align:center;margin-bottom:12px;">
        ${esc(mm.title)} · ${esc(mm.reference)}
      </div>

      <div class="mm-tree">
        ${mm.branches.map(b => `
          <div class="mm-branch">
            <div class="mm-branch-head">
              <span style="display:flex;align-items:center;gap:8px;">
                <span class="mm-branch-dot" style="background:${esc(b.color)};"></span>
                <span>${esc(b.title)}</span>
              </span>
              <span style="font-size:0.7rem;color:var(--text-muted);">${faNum(b.nodes.length)} گره</span>
            </div>
            <div class="mm-node-list">
              ${b.nodes.map(n => `<div class="mm-node-item">${esc(n)}</div>`).join('')}
            </div>
          </div>
        `).join('')}
      </div>

      <div class="mm-prequiz-box">
        <div style="font-weight:900;font-size:0.9rem;margin-bottom:4px;display:flex;align-items:center;gap:6px;">
          <span class="material-symbols-rounded" style="color:var(--amber-text);">quiz</span>
          کوییز سریع پره‌مایندمپ (تثبیت فوری)
        </div>
        <div style="font-size:0.73rem;color:var(--text-secondary);margin-bottom:10px;">
          با پاسخ به این تست‌های کوتاه، شاخه‌های مایندمپ در حافظه تصویری شما قفل می‌شوند.
        </div>
        ${(mm.preQuizzes || []).map((pq, qIdx) => {
          const picked = featureState.mmQuizAnswers[pq.id];
          const answered = picked !== undefined;
          return `
            <div style="margin-bottom:12px;padding-top:10px;border-top:1px solid var(--border-subtle);">
              <div style="font-size:0.82rem;font-weight:700;line-height:1.65;margin-bottom:8px;">
                ${faNum(qIdx + 1)}. ${esc(pq.q)}
              </div>
              ${pq.options.map((opt, oIdx) => {
                let cls = '';
                if (answered) {
                  if (oIdx === pq.correctIndex) cls = 'correct';
                  else if (oIdx === picked) cls = 'wrong';
                }
                return `<button type="button" class="mm-pq-opt ${cls}" data-pq-id="${esc(pq.id)}" data-pq-opt="${oIdx}">${letters[oIdx]}) ${esc(opt)}</button>`;
              }).join('')}
              ${answered ? `
                <div style="font-size:0.76rem;line-height:1.65;padding:9px 11px;border-radius:11px;background:var(--bg-surface-2);color:${picked === pq.correctIndex ? 'var(--emerald-text)' : 'var(--amber-text)'};">
                  ${picked === pq.correctIndex ? '✓ دقیقاً درست است! ' : 'نکته کلیدی: '}${esc(pq.why)}
                </div>` : ''}
            </div>
          `;
        }).join('')}
      </div>

      <button class="btn btn-primary btn-full" style="margin-top:12px;" id="mmLaunchSubjectQuizBtn">
        <span class="material-symbols-rounded">play_arrow</span>
        شروع تست‌های تکمیلی ${esc(sub?.name || '')}
      </button>
    `;

    $('#mmBackListBtn')?.addEventListener('click', () => {
      featureState.activeMindmapId = null;
      renderMindmapsView();
    });
    $$('[data-pq-id]', el).forEach(btn => btn.addEventListener('click', () => {
      const pqId = btn.dataset.pqId;
      if (featureState.mmQuizAnswers[pqId] !== undefined) return;
      featureState.mmQuizAnswers[pqId] = Number(btn.dataset.pqOpt);
      renderMindmapsView();
    }));
    $('#mmLaunchSubjectQuizBtn')?.addEventListener('click', () => {
      launchQuizFromServer({ mode: 'study', source: 'subject', subjectId: mm.subjectId, count: 15, title: `تمرین ${sub?.name || ''}` });
    });
    return;
  }

  const usedSubIds = new Set(list.map(x => x.subjectId));

  el.innerHTML = `
    <div class="visual-banner">
      <div class="visual-banner-body">
        <div class="hero-kicker">
          ${typeof medIcon === 'function' ? medIcon('mindmaps', { size: 16 }) : ''}
          نقشه‌های ذهنی و الگوریتم‌های بالینی
        </div>
        <h1 class="hero-heading">مدومایند — مایندمپ‌های مطالعه سریع بالین</h1>
        <p class="hero-desc">پوشش ${faNum(usedSubIds.size)} درس از دروس ۱۷گانه رزیدنتی با ${faNum(list.length)} مایندمپ بالینی و کوییزهای پره‌مایندمپ برای تثبیت تصویری.</p>
        <div class="hero-actions-row">
          <button class="btn btn-emerald" id="mmRandomFreeBtn">
            ${typeof medIcon === 'function' ? medIcon('shuffle', { size: 18 }) : ''}
            مشاهده نمونه رندوم رایگان
          </button>
        </div>
      </div>
      <div class="visual-banner-media lineart-art-frame">
        <span class="visual-fallback-icon">${typeof medIcon === 'function' ? medIcon('mindmaps', { size: 42 }) : ''}</span>
        <img src="/assets/visuals/lineart-mindmap.jpg" alt="تصویرسازی خطی مایندمپ بالینی مدومایند" referrerpolicy="no-referrer" onerror="this.style.display='none'" />
      </div>
    </div>

    <div class="search-bar-row">
      <input type="search" id="mmSearchInput" class="form-input" value="${esc(featureState.mmSearch)}" placeholder="جستجوی مایندمپ، درس یا الگوریتم بالینی (مثلاً گلوکوم، سپسیس، سکته)..." />
    </div>

    <div class="chip-scroll">
      <button class="filter-chip ${featureState.mmSubjectFilter === 'all' ? 'active' : ''}" data-mm-sub="all">همه (${faNum(list.length)})</button>
      ${state.subjects.filter(s => usedSubIds.has(s.id)).map(s => `
        <button class="filter-chip ${featureState.mmSubjectFilter === s.id ? 'active' : ''}" data-mm-sub="${s.id}">${esc(s.name)}</button>
      `).join('')}
    </div>

    <div id="mmListArea" class="cards-responsive-grid"></div>
  `;

  function renderMindmapsListOnly() {
    const area = $('#mmListArea', el);
    if (!area) return;
    const q = (featureState.mmSearch || '').trim().toLowerCase();
    const filtered = list.filter(mm => {
      if (featureState.mmSubjectFilter !== 'all' && mm.subjectId !== featureState.mmSubjectFilter) return false;
      if (!q) return true;
      const subName = state.subjects.find(s => s.id === mm.subjectId)?.name || '';
      const hay = `${mm.title} ${mm.subtopic} ${mm.rootLabel} ${mm.reference} ${subName}`.toLowerCase();
      return hay.includes(q);
    });

    if (!filtered.length) {
      area.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">search_off</span><p>مایندمپی با این جستجو یافت نشد.</p></div>`;
      return;
    }

    area.innerHTML = filtered.map(mm => {
      const sub = state.subjects.find(s => s.id === mm.subjectId);
      const tone = window.MedIcons?.subjectTone ? window.MedIcons.subjectTone(mm.subjectId) : 'accent';
      return `
        <div class="capsule-card" data-open-mm="${esc(mm.id)}">
          <div style="display:flex;align-items:center;gap:11px;">
            <div class="capsule-pill-icon tone-${tone}">
              ${typeof subjectIcon === 'function' ? subjectIcon(mm.subjectId, { size: 22 }) : ''}
            </div>
            <div style="flex:1;">
              <div style="font-size:0.72rem;color:var(--text-muted);">${esc(sub?.name || mm.subjectId)} · ${esc(mm.subtopic)} · ${faNum(mm.branches.length)} شاخه</div>
              <div style="font-size:0.88rem;font-weight:800;margin-top:2px;">${esc(mm.title)}</div>
              <div style="font-size:0.73rem;color:var(--text-secondary);margin-top:3px;">${faNum((mm.preQuizzes || []).length)} کوییز پره‌مایندمپ · ${esc(mm.reference)}</div>
            </div>
            <span class="material-symbols-rounded tile-chevron" style="color:var(--text-muted);">chevron_left</span>
          </div>
        </div>
      `;
    }).join('');

    $$('[data-open-mm]', area).forEach(card => card.addEventListener('click', () => {
      const pick = list.find(x => x.id === card.dataset.openMm);
      featureState.activeMindmapId = card.dataset.openMm;
      if (pick) trackStudyTimeSilent(pick.subjectId, 90);
      renderMindmapsView();
    }));
  }

  renderMindmapsListOnly();

  $('#mmSearchInput', el)?.addEventListener('input', (e) => {
    featureState.mmSearch = e.target.value;
    renderMindmapsListOnly();
  });
  $('#mmRandomFreeBtn')?.addEventListener('click', () => {
    if (!list.length) return;
    const pick = list[Math.floor(Math.random() * list.length)];
    featureState.activeMindmapId = pick.id;
    trackStudyTimeSilent(pick.subjectId, 90);
    renderMindmapsView();
  });
  $$('[data-mm-sub]', el).forEach(btn => btn.addEventListener('click', () => {
    featureState.mmSubjectFilter = btn.dataset.mmSub;
    $$('[data-mm-sub]', el).forEach(b => b.classList.toggle('active', b === btn));
    renderMindmapsListOnly();
  }));
}

// ================= ۳. درسنامه هوشمند کپسول میکرومبحثی =================
async function openCapsuleDetail(capId) {
  const cap = (featureState.capsules || []).find(x => x.id === capId);
  if (!cap) return;
  featureState.activeCapsuleId = cap.id;
  featureState.capEmbeddedQ = null;
  featureState.capEmbeddedAnswer = null;
  trackStudyTimeSilent(cap.subjectId, (cap.durationMin || 3) * 45);
  renderCapsulesView();

  if (cap.embeddedQuestionId) {
    try {
      const res = await api('/api/quiz/generate', {
        method: 'POST',
        body: JSON.stringify({ mode: 'study', source: 'single', questionId: cap.embeddedQuestionId })
      });
      featureState.capEmbeddedQ = res.questions?.[0] || null;
      renderCapsulesView();
    } catch {}
  }
}

function renderCapsuleRichBlocksHtml(cap, { showNullBadges = false } = {}) {
  const hasMatrix = cap.initialTest || cap.goldStandard || cap.firstLineTherapy || (cap.contraindications && cap.contraindications.length > 0) || showNullBadges;
  const nullText = '<span style="color:var(--text-muted);font-style:italic;">در متن ورودی ذکر نشده (null)</span>';

  const matrixHtml = hasMatrix ? `
    <div style="margin-bottom:14px;">
      <div style="font-weight:900;font-size:0.86rem;margin-bottom:8px;display:flex;align-items:center;gap:6px;">
        <span class="material-symbols-rounded" style="font-size:19px;color:var(--accent);">clinical_notes</span>
        ماتریس تصمیم‌گیری بالینی (رویکرد حل تست دستیاری)
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:9px;">
        ${(cap.initialTest || showNullBadges) ? `
          <div style="padding:10px 12px;border-radius:12px;background:var(--accent-soft);border:1px solid var(--border-subtle);">
            <div style="font-size:0.72rem;font-weight:800;color:var(--accent);margin-bottom:4px;">بهترین اقدام تشخیصی اولیه (Initial Test)</div>
            <div class="selectable-text" style="font-size:0.81rem;line-height:1.7;">${cap.initialTest ? esc(cap.initialTest) : nullText}</div>
          </div>` : ''}
        ${(cap.goldStandard || showNullBadges) ? `
          <div style="padding:10px 12px;border-radius:12px;background:var(--violet-soft, rgba(124,58,237,0.08));border:1px solid var(--border-subtle);">
            <div style="font-size:0.72rem;font-weight:800;color:var(--violet-text, #6d28d9);margin-bottom:4px;">استاندارد طلایی تشخیص (Gold Standard)</div>
            <div class="selectable-text" style="font-size:0.81rem;line-height:1.7;">${cap.goldStandard ? esc(cap.goldStandard) : nullText}</div>
          </div>` : ''}
        ${(cap.firstLineTherapy || showNullBadges) ? `
          <div style="padding:10px 12px;border-radius:12px;background:var(--emerald-soft, rgba(16,185,129,0.1));border:1px solid var(--border-subtle);">
            <div style="font-size:0.72rem;font-weight:800;color:var(--emerald-text);margin-bottom:4px;">خط اول درمان (First-Line Therapy)</div>
            <div class="selectable-text" style="font-size:0.81rem;line-height:1.7;">${cap.firstLineTherapy ? esc(cap.firstLineTherapy) : nullText}</div>
          </div>` : ''}
        ${((cap.contraindications && cap.contraindications.length) || showNullBadges) ? `
          <div style="padding:10px 12px;border-radius:12px;background:var(--rose-soft, rgba(244,63,94,0.09));border:1px solid var(--border-subtle);">
            <div style="font-size:0.72rem;font-weight:800;color:var(--rose-text);margin-bottom:4px;">مهم‌ترین کنترااندیکاسیون‌ها (Contraindications)</div>
            ${(cap.contraindications && cap.contraindications.length)
              ? `<ul style="margin:0;padding-right:16px;font-size:0.8rem;line-height:1.7;">${cap.contraindications.map(ci => `<li>${esc(ci)}</li>`).join('')}</ul>`
              : `<div style="font-size:0.8rem;color:var(--text-muted);font-style:italic;">ذکر نشده ([])</div>`
            }
          </div>` : ''}
      </div>
    </div>
  ` : '';

  const iranHtml = cap.iranGuidelineNotes ? `
    <div style="padding:11px 13px;border-radius:12px;background:var(--emerald-soft, rgba(16,185,129,0.1));border-right:3px solid var(--emerald-text);margin-bottom:13px;">
      <div style="font-size:0.76rem;font-weight:900;color:var(--emerald-text);margin-bottom:4px;display:flex;align-items:center;gap:5px;">
        <span class="material-symbols-rounded" style="font-size:17px;">verified_user</span>
        پروتکل کشوری وزارت بهداشت ایران (Iran MoH Guideline Notes)
      </div>
      <div class="selectable-text" style="font-size:0.81rem;line-height:1.8;">${esc(cap.iranGuidelineNotes)}</div>
    </div>
  ` : '';

  const tableHtml = cap.keyTable && Array.isArray(cap.keyTable.headers) && cap.keyTable.headers.length ? `
    <div style="font-weight:800;font-size:0.85rem;margin-bottom:7px;">جدول جمع‌بندی و مقایسه بالینی</div>
    <div class="ddx-wrap" style="margin-bottom:13px;">
      <table class="ddx-table">
        <thead><tr>${cap.keyTable.headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
        <tbody>${(cap.keyTable.rows || []).map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>
  ` : '';

  const takeawaysHtml = (cap.takeaways && cap.takeaways.length) ? `
    <div style="font-weight:800;font-size:0.85rem;margin-bottom:7px;">نکات طلایی تست‌محور (High-Yield Pearls)</div>
    <div style="margin-bottom:12px;">
      ${cap.takeaways.map(t => `
        <div class="pearl-item" style="cursor:default;">
          <span class="pearl-bullet">◆</span>
          <span>${esc(t)}</span>
        </div>
      `).join('')}
    </div>
  ` : '';

  const trapsHtml = (cap.clinicalTraps && cap.clinicalTraps.length) ? `
    <div style="padding:10px 12px;border-radius:12px;background:var(--amber-soft, rgba(245,158,11,0.12));border:1px solid var(--border-subtle);margin-bottom:10px;">
      <div style="font-size:0.78rem;font-weight:900;color:var(--amber-text);margin-bottom:5px;display:flex;align-items:center;gap:5px;">
        <span class="material-symbols-rounded" style="font-size:17px;">warning</span>
        تله‌های پرتکرار طراحان آزمون دستیاری
      </div>
      <ul style="margin:0;padding-right:17px;font-size:0.8rem;line-height:1.75;">
        ${cap.clinicalTraps.map(tr => `<li>${esc(tr)}</li>`).join('')}
      </ul>
    </div>
  ` : '';

  return `${matrixHtml}${iranHtml}${tableHtml}${takeawaysHtml}${trapsHtml}`;
}

async function renderCapsulesView() {
  const el = $('#view-capsules');
  if (!featureState.catalogLoaded) await loadFeaturesCatalog();
  const list = featureState.capsules || [];
  const isAdmin = Boolean(state.user?.isAdmin);

  if (featureState.activeCapsuleId) {
    const cap = list.find(x => x.id === featureState.activeCapsuleId);
    if (!cap) {
      featureState.activeCapsuleId = null;
      return renderCapsulesView();
    }
    const sub = state.subjects.find(s => s.id === cap.subjectId);
    const eq = featureState.capEmbeddedQ;
    const eqSol = featureState.capEmbeddedAnswer;
    const letters = ['الف', 'ب', 'ج', 'د'];
    const linkedIds = Array.isArray(cap.linkedQuestionIds) ? cap.linkedQuestionIds : [];

    el.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <button class="btn btn-ghost" style="padding:7px 12px;font-size:0.76rem;" id="capBackListBtn">
          <span class="material-symbols-rounded" style="font-size:18px;">arrow_forward</span>
          فهرست کپسول‌ها
        </button>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-size:0.74rem;color:var(--text-muted);">${esc(sub?.name || '')} · ${faNum(cap.durationMin || 4)} دقیقه</span>
          ${isAdmin && cap.fromDb ? `
            <button type="button" class="pill-btn" style="background:var(--rose-soft);color:var(--rose-text);" id="capDeleteDbBtn">
              حذف کپسول
            </button>
          ` : ''}
        </div>
      </div>

      <div class="reader-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <div style="font-size:0.74rem;color:var(--accent);font-weight:700;">ریزمبحث: ${esc(cap.microTopic)}</div>
          ${cap.conceptId ? `<span class="tag tag-violet" dir="ltr" style="font-family:monospace;font-size:0.71rem;">concept_id: ${esc(cap.conceptId)}</span>` : ''}
        </div>
        <h2 style="font-size:1.02rem;font-weight:900;line-height:1.55;margin-bottom:6px;">${esc(cap.title)}</h2>
        <div style="font-size:0.74rem;color:var(--text-muted);margin-bottom:12px;">${esc(cap.reference)}</div>
        ${cap.summary ? `<p class="selectable-text" style="font-size:0.84rem;line-height:1.85;margin-bottom:14px;">${esc(cap.summary)}</p>` : ''}

        ${renderCapsuleRichBlocksHtml(cap)}

        ${linkedIds.length > 0 ? `
          <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div style="font-size:0.78rem;color:var(--text-secondary);">
              متصل به <strong class="tabular-nums">${faNum(linkedIds.length)} سوال واقعی بانک دستیاری</strong> از طریق <code>${esc(cap.conceptId || cap.id)}</code>
            </div>
            <button type="button" class="btn btn-primary" style="padding:8px 14px;font-size:0.78rem;" id="capPracticeLinkedBtn">
              <span class="material-symbols-rounded" style="font-size:18px;">quiz</span>
              تمرین تست‌های متصل‌شده این کپسول
            </button>
          </div>
        ` : ''}

        ${cap.rawCapsuleJson ? `
          <details style="margin-top:12px;">
            <summary style="cursor:pointer;font-size:0.75rem;color:var(--text-muted);font-weight:700;">مشاهده ساختار JSON خالص کپسول (پایگاه‌داده)</summary>
            <div style="margin-top:8px;position:relative;">
              <button type="button" class="pill-btn" id="capCopyJsonBtn" style="margin-bottom:6px;background:var(--accent-soft);color:var(--accent);">کپی JSON خالص</button>
              <pre dir="ltr" style="margin:0;padding:12px;border-radius:10px;background:var(--bg-surface-2);font-size:0.72rem;overflow:auto;max-height:280px;text-align:left;line-height:1.55;">${esc(JSON.stringify(cap.rawCapsuleJson, null, 2))}</pre>
            </div>
          </details>
        ` : ''}
      </div>

      ${eq ? `
        <div class="mm-prequiz-box">
          <div style="font-weight:900;font-size:0.88rem;margin-bottom:6px;display:flex;align-items:center;gap:6px;">
            <span class="material-symbols-rounded" style="color:var(--emerald-text);">medication</span>
            تست منتخب آموزشی این کپسول
          </div>
          <div class="selectable-text" style="font-size:0.83rem;line-height:1.75;margin-bottom:10px;">${esc(eq.stem)}</div>
          ${eq.options.map((opt, idx) => {
            let cls = '';
            if (eqSol) {
              if (idx === eqSol.correctIndex) cls = 'correct';
              else if (idx === eqSol.selectedIndex) cls = 'wrong';
            }
            return `<button type="button" class="mm-pq-opt ${cls}" data-cap-opt="${idx}">${letters[idx]}) ${esc(opt)}</button>`;
          }).join('')}
          ${eqSol ? `
            <div id="capEmbeddedExpBox" style="margin-top:8px;padding:10px;border-radius:12px;background:var(--bg-surface-2);">
              <div style="font-size:0.78rem;font-weight:800;color:${eqSol.isCorrect ? 'var(--emerald-text)' : 'var(--rose-text)'};margin-bottom:5px;">
                ${eqSol.isCorrect ? '✓ آفرین! تسلط کامل روی این کپسول' : `✕ پاسخ صحیح: گزینه ${letters[eqSol.correctIndex]}`}
              </div>
              ${eqSol.locked ? `
                <div style="padding:12px;border-radius:10px;background:var(--amber-soft);border:1px solid var(--amber-border);text-align:center;">
                  <p style="font-size:0.8rem;line-height:1.7;margin-bottom:8px;color:var(--amber-text);">${esc(eqSol.explanation)}</p>
                  <button type="button" class="btn btn-gold" id="capUnlockVipBtn" style="padding:7px 14px;min-height:38px;font-size:0.76rem;">باز کردن پاسخ تشریحی (VIP)</button>
                </div>
              ` : `
                ${renderInteractiveExplanationHtml(eq.id, eqSol.explanation, eqSol.explanationHighlights)}
                ${eqSol.trapNote ? `
                  <div class="clinical-callout callout-trap" style="margin-top:8px;">
                    <div class="callout-title" style="color:var(--rose-text);"><span class="material-symbols-rounded" style="font-size:17px;">warning</span>تله طراح سوال</div>
                    <div class="callout-text">${esc(eqSol.trapNote)}</div>
                  </div>` : ''}
              `}
            </div>` : ''}
        </div>
      ` : ''}
    `;

    $('#capBackListBtn')?.addEventListener('click', () => {
      featureState.activeCapsuleId = null;
      renderCapsulesView();
    });
    $('#capPracticeLinkedBtn')?.addEventListener('click', () => {
      launchQuizFromServer({
        mode: 'study',
        source: 'batch',
        questionIds: linkedIds,
        title: `تست‌های کپسول: ${cap.title}`
      });
    });
    $('#capCopyJsonBtn')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(cap.rawCapsuleJson, null, 2));
        showToast('JSON خالص کپسول در حافظه کپی شد.', 'success');
      } catch {
        showToast('کپی خودکار پشتیبانی نشد؛ متن را دستی انتخاب کنید.', 'error');
      }
    });
    $('#capDeleteDbBtn')?.addEventListener('click', () => {
      openConfirmSheet({
        title: 'حذف کپسول درسی بالینی',
        message: `آیا از حذف کپسول «${cap.title}» (${cap.conceptId}) از پایگاه‌داده مطمئن هستید؟`,
        confirmText: 'حذف کپسول',
        danger: true,
        onConfirm: async () => {
          const res = await api(`/api/admin/capsules/${encodeURIComponent(cap.id)}`, { method: 'DELETE' });
          showToast(res.message || 'کپسول حذف شد.', 'success');
          featureState.activeCapsuleId = null;
          await loadFeaturesCatalog();
          renderCapsulesView();
        }
      });
    });
    if (eq && eqSol) {
      if (eqSol.locked) {
        $('#capUnlockVipBtn', el)?.addEventListener('click', openVipStoreSheet);
      } else {
        const capExpBox = $('#capEmbeddedExpBox', el);
        if (capExpBox) {
          bindInteractiveExplanation(capExpBox, eq.id, (nextHl) => {
            if (featureState.capEmbeddedAnswer) featureState.capEmbeddedAnswer.explanationHighlights = nextHl;
          });
        }
      }
    }
    $$('[data-cap-opt]', el).forEach(btn => btn.addEventListener('click', async () => {
      if (featureState.capEmbeddedAnswer || !eq) return;
      const idx = Number(btn.dataset.capOpt);
      try {
        const res = await api('/api/quiz/answer', {
          method: 'POST',
          body: JSON.stringify({ questionId: eq.id, selectedIndex: idx, timeSpentSec: 20 })
        });
        featureState.capEmbeddedAnswer = { ...res, selectedIndex: idx };
        if (res.user) state.user = res.user;
        renderCapsulesView();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }));
    return;
  }

  const usedSubIds = new Set(list.map(x => x.subjectId));

  el.innerHTML = `
    <div class="visual-banner">
      <div class="visual-banner-body">
        <div class="hero-kicker">
          ${typeof medIcon === 'function' ? medIcon('capsules', { size: 16 }) : ''}
          مطالعه فشرده ۳ تا ۵ دقیقه‌ای · دوره ۵۴
        </div>
        <h1 class="hero-heading">درسنامه هوشمند کپسول بالینی (Study Capsule)</h1>
        <p class="hero-desc">${faNum(list.length)} کپسول ریزمبحثی در ${faNum(usedSubIds.size)} درس با تفکیک Initial Test / Gold Standard / First-Line، پروتکل وزارت بهداشت ایران و اتصال concept_id به بانک سوالات.</p>
        <div class="hero-actions-row">
          <button class="btn btn-emerald" id="capRandomBtn">
            ${typeof medIcon === 'function' ? medIcon('capsules', { size: 18 }) : ''}
            مشاهده یک کپسول رندوم
          </button>
          <button class="btn btn-primary" id="capOpenAiStudioBtn">
            <span class="material-symbols-rounded" style="font-size:18px;">auto_awesome</span>
            تولید کپسول بالینی با هوش مصنوعی
          </button>
        </div>
      </div>
      <div class="visual-banner-media lineart-art-frame">
        <span class="visual-fallback-icon">${typeof medIcon === 'function' ? medIcon('capsules', { size: 42 }) : ''}</span>
        <img src="/assets/visuals/lineart-capsule.jpg" alt="تصویرسازی خطی کپسول‌های یادگیری میکرومبحثی" referrerpolicy="no-referrer" onerror="this.style.display='none'" />
      </div>
    </div>

    <div class="search-bar-row">
      <input type="search" id="capSearchInput" class="form-input" value="${esc(featureState.capSearch)}" placeholder="جستجوی کپسول، concept_id، ریزمبحث یا درس (مثلاً نفروتیک، لیتیوم، هماتوری)..." />
    </div>

    <div class="chip-scroll">
      <button class="filter-chip ${featureState.capSubjectFilter === 'all' ? 'active' : ''}" data-cap-sub="all">همه کپسول‌ها (${faNum(list.length)})</button>
      ${state.subjects.filter(s => usedSubIds.has(s.id)).map(s => `
        <button class="filter-chip ${featureState.capSubjectFilter === s.id ? 'active' : ''}" data-cap-sub="${s.id}">${esc(s.name)}</button>
      `).join('')}
    </div>

    <div id="capListArea" class="cards-responsive-grid"></div>
  `;

  function renderCapsulesListOnly() {
    const area = $('#capListArea', el);
    if (!area) return;
    const q = (featureState.capSearch || '').trim().toLowerCase();
    const filtered = list.filter(cap => {
      if (featureState.capSubjectFilter !== 'all' && cap.subjectId !== featureState.capSubjectFilter) return false;
      if (!q) return true;
      const subName = state.subjects.find(s => s.id === cap.subjectId)?.name || '';
      const hay = `${cap.title} ${cap.microTopic} ${cap.conceptId || ''} ${cap.summary} ${cap.reference} ${subName}`.toLowerCase();
      return hay.includes(q);
    });

    if (!filtered.length) {
      area.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">search_off</span><p>کپسولی با این جستجو یافت نشد.</p></div>`;
      return;
    }

    area.innerHTML = filtered.map(cap => {
      const sub = state.subjects.find(s => s.id === cap.subjectId);
      const tone = window.MedIcons?.subjectTone ? window.MedIcons.subjectTone(cap.subjectId) : 'emerald';
      const metaBadges = [];
      if (cap.conceptId) metaBadges.push(cap.conceptId);
      if (cap.iranGuidelineNotes) metaBadges.push('پروتکل ایران');
      if (Array.isArray(cap.linkedQuestionIds) && cap.linkedQuestionIds.length) {
        metaBadges.push(`${faNum(cap.linkedQuestionIds.length)} تست متصل`);
      }
      return `
        <div class="capsule-card" data-open-cap="${esc(cap.id)}">
          <div style="display:flex;align-items:center;gap:11px;">
            <div class="capsule-pill-icon tone-${tone}">
              ${typeof subjectIcon === 'function' ? subjectIcon(cap.subjectId, { size: 22 }) : ''}
            </div>
            <div style="flex:1;min-width:0;">
              <div style="font-size:0.72rem;color:var(--text-muted);">${esc(sub?.name || cap.subjectId)} · ${esc(cap.microTopic)} · ${faNum(cap.durationMin || 4)} دقیقه</div>
              <div style="font-size:0.87rem;font-weight:800;margin-top:2px;">${esc(cap.title)}</div>
              <div style="font-size:0.72rem;color:var(--text-secondary);margin-top:3px;">
                ${metaBadges.length ? esc(metaBadges.join(' · ')) : 'شامل جدول جمع‌بندی + تست منتخب آموزشی'}
              </div>
            </div>
            <span class="material-symbols-rounded tile-chevron" style="color:var(--text-muted);">chevron_left</span>
          </div>
        </div>
      `;
    }).join('');

    $$('[data-open-cap]', area).forEach(card => card.addEventListener('click', () => {
      openCapsuleDetail(card.dataset.openCap);
    }));
  }

  renderCapsulesListOnly();

  $('#capSearchInput', el)?.addEventListener('input', (e) => {
    featureState.capSearch = e.target.value;
    renderCapsulesListOnly();
  });
  $('#capRandomBtn')?.addEventListener('click', () => {
    if (!list.length) return;
    const pick = list[Math.floor(Math.random() * list.length)];
    openCapsuleDetail(pick.id);
  });
  $('#capOpenAiStudioBtn')?.addEventListener('click', () => {
    aiGenState.mode = 'capsule';
    navigate('ai-generator');
  });
  $$('[data-cap-sub]', el).forEach(btn => btn.addEventListener('click', () => {
    featureState.capSubjectFilter = btn.dataset.capSub;
    $$('[data-cap-sub]', el).forEach(b => b.classList.toggle('active', b === btn));
    renderCapsulesListOnly();
  }));
}

// ================= ۴. آزمون‌ساز هوشمند ۳موده (درسمحور / مبحث‌محور / مروری) =================
async function openSmartExamBuilderSheet() {
  if (!featureState.catalogLoaded) await loadFeaturesCatalog();
  renderSmartExamBuilderSheetContent();
}

function renderSmartExamBuilderSheetContent() {
  const b = featureState.builder;
  const activeSubjects = state.subjects.filter(s => s.availableQuestions > 0);
  const subtopics = featureState.subtopics || [];

  const reviewBucketDefs = [
    { id: 'wrong', label: 'تست‌های اشتباه' },
    { id: 'blank', label: 'تست‌های سفید (نزده)' },
    { id: 'hard', label: 'تست‌های دشوار' },
    { id: 'doubtful', label: 'شک‌دارها' },
    { id: 'bookmarked', label: 'بوکمارک‌ها' }
  ];

  openSheet('آزمون‌ساز هوشمند (۳ مود)', `
    <div class="seg-tabs" id="builderModeTabs">
      <button type="button" class="seg-tab-btn ${b.mode === 'subject' ? 'active' : ''}" data-bmode="subject">درسمحور</button>
      <button type="button" class="seg-tab-btn ${b.mode === 'subtopic' ? 'active' : ''}" data-bmode="subtopic">مبحث‌محور</button>
      <button type="button" class="seg-tab-btn ${b.mode === 'review' ? 'active' : ''}" data-bmode="review">مروری</button>
    </div>

    ${b.mode === 'subject' ? `
      <div class="form-label" style="margin-bottom:7px;">دروس مورد نظر را انتخاب کنید (خالی = همه دروس):</div>
      <div class="pick-grid">
        ${activeSubjects.map(s => `
          <button type="button" class="pick-chip ${b.subjectIds.includes(s.id) ? 'selected' : ''}" data-bsub="${s.id}">
            ${esc(s.name)} (${faNum(s.availableQuestions)})
          </button>
        `).join('')}
      </div>
    ` : b.mode === 'subtopic' ? `
      <div class="form-label" style="margin-bottom:7px;">مباحث بالینی را انتخاب کنید:</div>
      <div class="pick-grid">
        ${subtopics.map(st => {
          const sName = state.subjects.find(x => x.id === st.subjectId)?.name || st.subjectId;
          return `
            <button type="button" class="pick-chip ${b.subtopics.includes(st.subtopic) ? 'selected' : ''}" data-btopic="${esc(st.subtopic)}">
              ${esc(st.subtopic)} · ${esc(sName)} (${faNum(st.count)})
            </button>
          `;
        }).join('')}
      </div>
    ` : `
      <div class="form-label" style="margin-bottom:7px;">باکس‌های مرور ترکیبی را انتخاب کنید:</div>
      ${!state.user ? `<div style="font-size:0.74rem;color:var(--amber-text);margin-bottom:8px;">برای مرور دقیق باکس‌های ذخیره‌شده، وارد حساب خود شوید (در حالت مهمان تست‌های پیشنهادی انتخاب می‌شوند).</div>` : ''}
      <div class="pick-grid">
        ${reviewBucketDefs.map(rb => `
          <button type="button" class="pick-chip ${b.reviewBuckets.includes(rb.id) ? 'selected' : ''}" data-brb="${rb.id}">
            ${esc(rb.label)}
          </button>
        `).join('')}
      </div>
    `}

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-bottom:10px;">
      <div>
        <label class="form-label">تعداد سوالات</label>
        <select class="form-select" id="bCountSel">
          ${[5, 10, 15, 20, 30, 50].map(n => `<option value="${n}" ${b.count === n ? 'selected' : ''}>${faNum(n)} سوال</option>`).join('')}
        </select>
      </div>
      <div>
        <label class="form-label">سطح دشواری</label>
        <select class="form-select" id="bDiffSel">
          <option value="all" ${b.difficulty === 'all' ? 'selected' : ''}>همه سطوح</option>
          <option value="easy" ${b.difficulty === 'easy' ? 'selected' : ''}>ساده</option>
          <option value="medium" ${b.difficulty === 'medium' ? 'selected' : ''}>متوسط</option>
          <option value="hard" ${b.difficulty === 'hard' ? 'selected' : ''}>دشوار</option>
        </select>
      </div>
    </div>

    <div class="seg-tabs cols-2" style="margin-bottom:10px;">
      <button type="button" class="seg-tab-btn ${b.quizMode === 'study' ? 'active' : ''}" data-bqmode="study">حالت آموزشی (پاسخ آنی)</button>
      <button type="button" class="seg-tab-btn ${b.quizMode === 'exam' ? 'active' : ''}" data-bqmode="exam">حالت آزمونی (تایمر + نمره منفی)</button>
    </div>

    <div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:14px;font-size:0.78rem;">
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer;">
        <input type="checkbox" id="bOnlyUnsolved" ${b.onlyUnsolved ? 'checked' : ''} /> فقط حل‌نشده‌ها
      </label>
      <label style="display:flex;align-items:center;gap:5px;cursor:pointer;">
        <input type="checkbox" id="bCycle54Only" ${b.cycle54Only ? 'checked' : ''} /> فقط تغییرات دوره ۵۴
      </label>
    </div>

    <button type="button" class="btn btn-emerald btn-full" id="bLaunchCustomBtn">
      <span class="material-symbols-rounded">auto_fix_high</span>
      ساخت و شروع آزمون هوشمند
    </button>
  `);

  const root = $('#sheetContent');
  $$('[data-bmode]', root).forEach(btn => btn.addEventListener('click', () => {
    b.mode = btn.dataset.bmode;
    renderSmartExamBuilderSheetContent();
  }));
  $$('[data-bsub]', root).forEach(btn => btn.addEventListener('click', () => {
    const id = btn.dataset.bsub;
    const i = b.subjectIds.indexOf(id);
    if (i >= 0) b.subjectIds.splice(i, 1); else b.subjectIds.push(id);
    renderSmartExamBuilderSheetContent();
  }));
  $$('[data-btopic]', root).forEach(btn => btn.addEventListener('click', () => {
    const t = btn.dataset.btopic;
    const i = b.subtopics.indexOf(t);
    if (i >= 0) b.subtopics.splice(i, 1); else b.subtopics.push(t);
    renderSmartExamBuilderSheetContent();
  }));
  $$('[data-brb]', root).forEach(btn => btn.addEventListener('click', () => {
    const r = btn.dataset.brb;
    const i = b.reviewBuckets.indexOf(r);
    if (i >= 0) b.reviewBuckets.splice(i, 1); else b.reviewBuckets.push(r);
    renderSmartExamBuilderSheetContent();
  }));
  $$('[data-bqmode]', root).forEach(btn => btn.addEventListener('click', () => {
    b.quizMode = btn.dataset.bqmode;
    renderSmartExamBuilderSheetContent();
  }));
  $('#bCountSel', root)?.addEventListener('change', e => { b.count = Number(e.target.value); });
  $('#bDiffSel', root)?.addEventListener('change', e => { b.difficulty = e.target.value; });
  $('#bOnlyUnsolved', root)?.addEventListener('change', e => { b.onlyUnsolved = e.target.checked; });
  $('#bCycle54Only', root)?.addEventListener('change', e => { b.cycle54Only = e.target.checked; });

  $('#bLaunchCustomBtn', root)?.addEventListener('click', () => {
    closeSheet();
    launchQuizFromServer({
      mode: b.quizMode,
      source: 'custom',
      builderMode: b.mode,
      subjectIds: b.subjectIds,
      subtopics: b.subtopics,
      reviewBuckets: b.reviewBuckets,
      difficulty: b.difficulty === 'all' ? null : b.difficulty,
      onlyUnsolved: b.onlyUnsolved,
      cycle54Only: b.cycle54Only,
      count: b.count
    });
  });
}

// ================= ۵. برنامه هوشمند آزمون‌های تالیفی (۲۱ مرحله دستیاری + ۱۶ مرحله پره‌انترنی) =================
async function renderExamStagesView() {
  const el = $('#view-exam-stages');
  await loadFeaturesCatalog();
  const track = featureState.stageTrack;
  const stages = featureState.examStages?.[track] || [];
  const completedCount = stages.filter(s => s.attempts > 0).length;

  el.innerHTML = `
    <div class="visual-banner">
      <div class="visual-banner-body">
        <div class="hero-kicker">
          ${typeof medIcon === 'function' ? medIcon('stages', { size: 16 }) : ''}
          آزمون‌های استاندارد مرحله‌ای
        </div>
        <h1 class="hero-heading">برنامه هوشمند مبحثی آزمون‌های تالیفی</h1>
        <p class="hero-desc">۲۱ مرحله آزمون تالیفی دستیاری + ۱۶ مرحله پره‌انترنی با پاسخنامه تشریحی اختصاصی و کارنامه تخمین تراز.</p>
        <div style="margin-top:8px;font-size:0.8rem;color:var(--emerald-text);font-weight:800;" class="tabular-nums">
          تکمیل‌شده در این مسیر: ${faNum(completedCount)} از ${faNum(stages.length)} مرحله
        </div>
      </div>
      <div class="visual-banner-media lineart-art-frame">
        <span class="visual-fallback-icon">${typeof medIcon === 'function' ? medIcon('stages', { size: 42 }) : ''}</span>
        <img src="/assets/visuals/lineart-stages.jpg" alt="تصویرسازی خطی برنامه آزمون‌های مرحله‌ای" referrerpolicy="no-referrer" onerror="this.style.display='none'" />
      </div>
    </div>

    <div class="seg-tabs cols-2">
      <button type="button" class="seg-tab-btn ${track === 'residency' ? 'active' : ''}" data-st-track="residency">دستیاری (۲۱ مرحله)</button>
      <button type="button" class="seg-tab-btn ${track === 'preintern' ? 'active' : ''}" data-st-track="preintern">پره‌انترنی (۱۶ مرحله)</button>
    </div>

    <div class="cards-responsive-grid">
      ${stages.map(st => `
        <div class="stage-card">
          <div class="stage-top-row">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <div class="stage-num tabular-nums">${faNum(st.stage)}</div>
              <div style="min-width:0;">
                <div style="font-size:0.86rem;font-weight:800;line-height:1.45;">${esc(st.title)}</div>
                <div class="stage-meta-line tabular-nums">
                  <span>${faNum(st.targetQ)} سوال</span>
                  <span>·</span>
                  <span>${faNum(st.durationMin)} دقیقه</span>
                  <span>·</span>
                  <span style="color:${st.free ? 'var(--emerald-text)' : (st.locked ? 'var(--amber-text)' : 'var(--accent)')};">${st.free ? 'رایگان' : (st.locked ? 'ویژه VIP' : 'VIP باز')}</span>
                  ${st.attempts > 0 ? `<span>·</span><span style="color:var(--emerald-text);font-weight:800;">بهترین تراز: ${faNum(st.bestScore600)}/۶۰۰</span>` : ''}
                </div>
              </div>
            </div>
            <button type="button" class="btn ${st.locked ? 'btn-gold' : 'btn-primary'}" style="padding:7px 12px;font-size:0.74rem;min-height:38px;white-space:nowrap;" data-start-stage="${st.stage}" data-stage-locked="${st.locked ? '1' : '0'}">
              ${st.locked ? 'باز کردن VIP' : (st.attempts > 0 ? 'آزمون مجدد' : 'شروع مرحله')}
            </button>
          </div>
          <div style="font-size:0.75rem;color:var(--text-secondary);line-height:1.65;">بودجه‌بندی: ${esc(st.syllabus)}</div>
        </div>
      `).join('')}
    </div>
  `;

  $$('[data-st-track]', el).forEach(btn => btn.addEventListener('click', () => {
    featureState.stageTrack = btn.dataset.stTrack;
    renderExamStagesView();
  }));
  $$('[data-start-stage]', el).forEach(btn => btn.addEventListener('click', () => {
    if (btn.dataset.stageLocked === '1') {
      showToast('این مرحله ویژه اشتراک VIP است.');
      return openVipStoreSheet();
    }
    const stageNum = Number(btn.dataset.startStage);
    const st = stages.find(x => x.stage === stageNum);
    launchQuizFromServer({
      mode: 'exam',
      source: 'stage',
      track,
      stageNumber: stageNum,
      count: st?.targetQ || 20,
      title: st?.title || `مرحله ${stageNum}`
    });
  }));
}

// ================= ۶. باکس‌های مرور هوشمند (اشتباه / سفید / دشوار / FSRS) =================
async function renderSmartReviewView() {
  const el = $('#view-smart-review');
  el.innerHTML = typeof renderSkeletonGrid === 'function'
    ? renderSkeletonGrid(4)
    : `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال آماده‌سازی باکس‌های مرور هوشمند...</p></div>`;

  let boxes = { wrong: [], blank: [], hard: [], fsrs: [] };
  if (state.user) {
    try {
      const res = await api('/api/review/boxes');
      boxes = res.boxes || boxes;
    } catch (err) {
      showToast(err.message, 'error');
    }
  } else {
    // fallback مهمان
    const g = state.guestProgress || {};
    const toGuestItem = (id, label = 'تمرین مهمان') => ({
      id, subjectId: 'internal', subtopic: label, year: 'دوره ۵۴', stemPreview: `سوال ${id}`
    });
    const wrongIds = Object.entries(g.answers || {}).filter(([, v]) => v && !v.isCorrect && !v.isBlank).map(([id]) => id);
    const fsrsEntries = Object.entries(g.fsrs || {});
    const blankIds = fsrsEntries.filter(([, v]) => v && v.isBlank).map(([id]) => id);
    const nowMs = Date.now();
    const dueFsrsIds = fsrsEntries
      .filter(([, v]) => v && (!v.nextReviewAt || new Date(v.nextReviewAt).getTime() <= nowMs || Number(v.box || 1) <= 1))
      .map(([id]) => id);
    const doubtfulIds = Array.isArray(g.doubtful) ? g.doubtful : [];
    const fsrsMergedIds = [...new Set([...dueFsrsIds, ...doubtfulIds, ...wrongIds])];

    boxes.wrong = wrongIds.map(id => toGuestItem(id, 'پاسخ اشتباه مهمان'));
    boxes.blank = blankIds.map(id => toGuestItem(id, 'تست سفید مهمان'));
    boxes.fsrs = fsrsMergedIds.map(id => toGuestItem(
      id,
      doubtfulIds.includes(id) ? 'شک‌دار مهمان' : 'مرور FSRS مهمان'
    ));
  }
  featureState.reviewBoxes = boxes;

  const boxDefs = [
    { key: 'wrong', title: 'باکس تست‌های اشتباه', desc: 'پاسخ‌های نادرست ثبت‌شده', color: 'var(--rose-text)', tone: 'rose', source: 'mistakes', icon: 'review-wrong' },
    { key: 'blank', title: 'باکس تست‌های سفید', desc: 'سوالات نزده در آزمون‌ها', color: 'var(--text-secondary)', tone: 'neutral', source: 'blank', icon: 'review-blank' },
    { key: 'hard', title: 'باکس تست‌های دشوار', desc: 'سوالات سخت پاسخ‌داده‌شده', color: 'var(--violet-text)', tone: 'violet', source: 'hard', icon: 'review-hard' },
    { key: 'fsrs', title: 'مرور فاصله‌دار FSRS', desc: 'موعد مرور + شک‌دارها', color: 'var(--amber-text)', tone: 'amber', source: 'fsrs', icon: 'fsrs' }
  ];

  const activeKey = featureState.activeReviewBox;
  const activeDef = boxDefs.find(b => b.key === activeKey) || boxDefs[0];
  const activeItems = boxes[activeKey] || [];

  el.innerHTML = `
    ${!state.user ? `
      <div class="tile tile-wide" style="margin-bottom:12px;">
        <div class="tile-row-flex">
          <div>
            <div class="tile-title" style="color:var(--amber-text);">ذخیره ابری باکس‌های مرور هوشمند</div>
            <div class="tile-sub">برای تفکیک دقیق تست‌های سفید، دشوار و اشتباه وارد حساب شوید.</div>
          </div>
          <button class="btn btn-primary" style="padding:8px 12px;font-size:0.74rem;" id="revLoginBtn">ورود</button>
        </div>
      </div>` : ''}

    <div class="review-box-grid">
      ${boxDefs.map(b => `
        <div class="review-box-card ${activeKey === b.key ? 'active' : ''}" data-rev-box="${b.key}">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <div class="tile-icon-box tone-${b.tone}" style="width:38px;height:38px;margin:0;">
              ${typeof medIcon === 'function' ? medIcon(b.icon, { size: 21 }) : ''}
            </div>
            <span class="review-box-count tabular-nums" style="color:${b.color};">${faNum((boxes[b.key] || []).length)}</span>
          </div>
          <div style="font-size:0.83rem;font-weight:800;">${b.title}</div>
          <div style="font-size:0.7rem;color:var(--text-muted);">${b.desc}</div>
        </div>
      `).join('')}
    </div>

    <div class="section-head">
      <h2>${typeof medIcon === 'function' ? medIcon('review-boxes', { size: 20 }) : ''}${activeDef.title} (${faNum(activeItems.length)} تست)</h2>
    </div>

    ${activeItems.length ? `
      <button class="btn btn-primary btn-full" style="margin-bottom:12px;" id="launchActiveReviewBoxBtn">
        <span class="material-symbols-rounded">play_circle</span>
        شروع مرور کل ${activeDef.title} (${faNum(activeItems.length)} تست)
      </button>
      ${activeItems.slice(0, 20).map(item => {
        const sub = state.subjects.find(s => s.id === item.subjectId);
        return `
          <div class="lesson-card" data-rev-qid="${esc(item.id)}" style="padding:12px;">
            <div style="font-size:0.72rem;color:var(--text-muted);margin-bottom:4px;">
              ${esc(sub?.name || item.subjectId)} · ${esc(item.subtopic || '')} · ${esc(item.year || '')} ${item.hasNote ? '· 📝 یادداشت‌دار' : ''}
            </div>
            <div style="font-size:0.82rem;line-height:1.65;">${esc(item.stemPreview)}</div>
          </div>
        `;
      }).join('')}
    ` : `
      <div class="empty-state">
        <span class="material-symbols-rounded">check_circle</span>
        <p>فعلاً تستی در «${activeDef.title}» ندارید. با حل تست یا آزمون شبیه‌ساز، این باکس به‌صورت خودکار پر می‌شود.</p>
        <button class="btn btn-primary" style="margin-top:12px;" id="revGoPracticeBtn">شروع آزمون شبیه‌ساز</button>
      </div>
    `}
  `;

  $('#revLoginBtn')?.addEventListener('click', () => openAuthSheet('login'));
  $('#revGoPracticeBtn')?.addEventListener('click', openNationalExamSheet);
  $$('[data-rev-box]', el).forEach(card => card.addEventListener('click', () => {
    featureState.activeReviewBox = card.dataset.revBox;
    renderSmartReviewView();
  }));
  $('#launchActiveReviewBoxBtn')?.addEventListener('click', () => {
    if (state.user) {
      launchQuizFromServer({ mode: 'study', source: activeDef.source, count: 30, title: activeDef.title });
    } else {
      launchQuizFromServer({ mode: 'study', source: 'batch', questionIds: activeItems.map(x => x.id), title: activeDef.title });
    }
  });
  $$('[data-rev-qid]', el).forEach(card => card.addEventListener('click', () => {
    launchQuizFromServer({ mode: 'study', source: 'single', questionId: card.dataset.revQid, title: activeDef.title });
  }));
}

// ================= ۷. صفحه بوکمارک‌ها و یادداشت‌های من (با تفکیک مبحثی هوشمند) =================
async function renderBookmarksView() {
  const el = $('#view-bookmarks');
  el.innerHTML = typeof renderSkeletonGrid === 'function'
    ? renderSkeletonGrid(4)
    : `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال دسته‌بندی مبحثی بوکمارک‌ها...</p></div>`;

  let items = [];
  if (state.user) {
    try {
      const res = await api(`/api/bookmarks?filter=${featureState.bookmarksTab}`);
      items = res.items || [];
    } catch (err) {
      showToast(err.message, 'error');
    }
  } else {
    // حالت مهمان
    const g = state.guestProgress || {};
    if (featureState.bookmarksTab === 'bookmarks') {
      items = (g.bookmarks || []).map(id => ({
        id, subjectId: 'internal', subtopic: 'نشان‌شده در حالت مهمان', year: 'دوره ۵۴',
        stemPreview: `سوال نشان‌شده (${id})`, personalNote: g.notes?.[id] || '', highlightCount: (g.expHighlights?.[id] || []).length
      }));
    } else {
      items = Object.entries(g.notes || {}).map(([id, note]) => ({
        id, subjectId: 'internal', subtopic: 'یادداشت مهمان', year: 'دوره ۵۴',
        stemPreview: `سوال یادداشت‌دار (${id})`, personalNote: note, highlightCount: (g.expHighlights?.[id] || []).length
      }));
    }
  }
  featureState.bookmarksItems = items;

  const qSearch = featureState.bookmarksSearch.trim().toLowerCase();
  const filtered = qSearch
    ? items.filter(it =>
        (it.stemPreview || '').toLowerCase().includes(qSearch) ||
        (it.subtopic || '').toLowerCase().includes(qSearch) ||
        (it.personalNote || '').toLowerCase().includes(qSearch)
      )
    : items;

  // گروه‌بندی هوشمند بر اساس درس -> مبحث
  const groups = new Map();
  for (const item of filtered) {
    const subName = state.subjects.find(s => s.id === item.subjectId)?.name || item.subjectId;
    const gKey = `${item.subjectId}::${item.subtopic}`;
    if (!groups.has(gKey)) {
      groups.set(gKey, { key: gKey, subjectId: item.subjectId, subjectName: subName, subtopic: item.subtopic, items: [] });
    }
    groups.get(gKey).items.push(item);
  }
  const groupList = Array.from(groups.values());

  el.innerHTML = `
    <div class="seg-tabs cols-2">
      <button type="button" class="seg-tab-btn ${featureState.bookmarksTab === 'bookmarks' ? 'active' : ''}" data-bm-tab="bookmarks">بوکمارک‌های من</button>
      <button type="button" class="seg-tab-btn ${featureState.bookmarksTab === 'notes' ? 'active' : ''}" data-bm-tab="notes">یادداشت‌ها و رمزگذاری‌ها</button>
    </div>

    <div class="search-bar-row" style="margin-bottom:12px;">
      <input id="bmSearchInput" class="form-input" placeholder="جستجو در مبحث، متن سوال یا یادداشت شخصی..." value="${esc(featureState.bookmarksSearch)}" />
    </div>

    ${groupList.length ? groupList.map(g => `
      <div class="bm-group">
        <div class="bm-group-head">
          <div>
            <div style="font-size:0.86rem;font-weight:900;">${esc(g.subjectName)} · ${esc(g.subtopic)}</div>
            <div style="font-size:0.7rem;color:var(--text-muted);" class="tabular-nums">${faNum(g.items.length)} تست در این مبحث</div>
          </div>
          <button type="button" class="btn btn-primary" style="padding:6px 11px;font-size:0.72rem;min-height:36px;" data-bm-run-group="${esc(g.key)}">
            مرور این مبحث
          </button>
        </div>
        ${g.items.map(it => `
          <div class="bm-item-row">
            <div style="font-size:0.81rem;line-height:1.65;cursor:pointer;" data-bm-open-q="${esc(it.id)}">${esc(it.stemPreview)}</div>
            ${it.personalNote ? `
              <div style="margin-top:6px;padding:7px 10px;border-radius:10px;background:var(--accent-soft);font-size:0.74rem;color:var(--accent);line-height:1.6;">
                📝 ${esc(it.personalNote)}
              </div>` : ''}
            <div style="display:flex;align-items:center;justify-content:space-between;margin-top:6px;font-size:0.7rem;color:var(--text-muted);">
              <span style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span>${esc(it.year || '')}</span>
                ${it.highlightCount ? `<span>·</span><span>${faNum(it.highlightCount)} هایلایت پاسخنامه</span>` : ''}
              </span>
              <button type="button" class="section-link" style="font-size:0.72rem;" data-bm-open-q="${esc(it.id)}">باز کردن تست</button>
            </div>
          </div>
        `).join('')}
      </div>
    `).join('') : `
      <div class="empty-state">
        <span class="material-symbols-rounded">${featureState.bookmarksTab === 'bookmarks' ? 'bookmark_border' : 'edit_note'}</span>
        <p>${featureState.bookmarksTab === 'bookmarks'
          ? 'هنوز تستی را بوکمارک نکرده‌اید. هنگام حل تست روی آیکون بوکمارک بزنید تا اینجا با تفکیک مبحثی مرتب شود.'
          : 'هنوز یادداشت یا رمزگذاری شخصی روی تست‌ها ثبت نکرده‌اید.'}</p>
      </div>
    `}
  `;

  $$('[data-bm-tab]', el).forEach(btn => btn.addEventListener('click', () => {
    featureState.bookmarksTab = btn.dataset.bmTab;
    renderBookmarksView();
  }));
  $('#bmSearchInput', el)?.addEventListener('input', (e) => {
    featureState.bookmarksSearch = e.target.value;
    renderBookmarksView();
  });
  $$('[data-bm-run-group]', el).forEach(btn => btn.addEventListener('click', () => {
    const grp = groups.get(btn.dataset.bmRunGroup);
    if (!grp) return;
    launchQuizFromServer({
      mode: 'study',
      source: 'batch',
      questionIds: grp.items.map(x => x.id),
      title: `مرور ${grp.subjectName} — ${grp.subtopic}`
    });
  }));
  $$('[data-bm-open-q]', el).forEach(btn => btn.addEventListener('click', () => {
    launchQuizFromServer({ mode: 'study', source: 'single', questionId: btn.dataset.bmOpenQ, title: 'مرور تست نشان‌شده' });
  }));
}

// ================= ۸. گزارش و آنالیز مو به موی عملکرد روزانه =================
async function renderDailyReportView() {
  const el = $('#view-daily-report');
  el.innerHTML = typeof renderSkeletonGrid === 'function'
    ? renderSkeletonGrid(2, { withChart: true })
    : `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال محاسبه گزارش عملکرد روزانه...</p></div>`;

  let data = { authenticated: false, report: { today: { testsCount: 0, studyMinutes: 0, accuracy: 0, subjects: [] }, timeline: [], summary7d: { totalTests: 0, totalMinutes: 0, activeDays: 0, avgTestsPerDay: 0 } } };
  try {
    data = await api('/api/analytics/daily');
  } catch (err) {
    showToast(err.message, 'error');
  }
  const rep = data.report;
  const today = rep.today || {};
  const last7 = (rep.timeline || []).slice(-7);
  const maxTests = Math.max(5, ...last7.map(d => d.testsCount));

  el.innerHTML = `
    ${!data.authenticated ? `
      <div class="tile tile-wide" style="margin-bottom:12px;">
        <div class="tile-row-flex">
          <div>
            <div class="tile-title" style="color:var(--amber-text);">ثبت اتوماتیک گزارش روزانه</div>
            <div class="tile-sub">برای ثبت ساعت مطالعه و تعداد تست روزانه وارد حساب خود شوید.</div>
          </div>
          <button class="btn btn-primary" style="padding:8px 12px;font-size:0.74rem;" id="dailyLoginBtn">ورود</button>
        </div>
      </div>` : ''}

    <div class="kpi-grid tabular-nums">
      <div class="kpi-card">
        <div class="kpi-lbl">تست‌های امروز</div>
        <div class="kpi-val" style="color:var(--accent);">${faNum(today.testsCount || 0)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">زمان مطالعه امروز</div>
        <div class="kpi-val" style="color:var(--emerald-text);">${faNum(today.studyMinutes || 0)} <span style="font-size:0.72rem;">دقیقه</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">دقت امروز</div>
        <div class="kpi-val" style="color:var(--amber-text);">${faNum(today.accuracy || 0)}٪</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-lbl">مجموع ۷ روز اخیر</div>
        <div class="kpi-val">${faNum(rep.summary7d?.totalTests || 0)} <span style="font-size:0.7rem;color:var(--text-muted);">تست</span></div>
      </div>
    </div>

    <div class="chart-card">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
        <strong style="font-size:0.86rem;">نمودار روند تست‌زنی روزانه</strong>
        <span style="font-size:0.7rem;color:var(--text-muted);" class="tabular-nums">${faNum(rep.summary7d?.activeDays || 0)} روز فعال</span>
      </div>
      ${last7.length ? `
        <div class="bar-chart-row tabular-nums">
          ${last7.map(d => {
            const hPct = Math.max(8, Math.round((d.testsCount / maxTests) * 100));
            const shortDate = String(d.date || '').slice(5);
            return `
              <div class="bar-col">
                <span class="bar-val">${faNum(d.testsCount)}</span>
                <div class="bar-fill" style="height:${hPct}%;"></div>
                <span class="bar-lbl">${esc(shortDate)}</span>
              </div>
            `;
          }).join('')}
        </div>
      ` : `<div style="font-size:0.78rem;color:var(--text-muted);padding:16px 0;text-align:center;">هنوز فعالیت ثبت‌شده‌ای وجود ندارد. با حل اولین تست، نمودار روزانه به‌طور خودکار رسم می‌شود.</div>`}
    </div>

    <div class="section-head">
      <h2>${typeof medIcon === 'function' ? medIcon('daily-report', { size: 20 }) : ''}تفکیک درس به درس امروز</h2>
    </div>

    ${(today.subjects || []).length ? `
      <div class="chart-card" style="padding:10px 12px;">
        <table class="analytics-table tabular-nums">
          <thead>
            <tr>
              <th>درس</th>
              <th>تست</th>
              <th>دقت</th>
              <th>مطالعه</th>
            </tr>
          </thead>
          <tbody>
            ${today.subjects.map(s => `
              <tr>
                <td style="font-weight:700;">${esc(s.subjectName)}</td>
                <td>${faNum(s.testsCount)}</td>
                <td style="color:${s.accuracy >= 70 ? 'var(--emerald-text)' : s.accuracy >= 45 ? 'var(--amber-text)' : 'var(--rose-text)'};font-weight:800;">${faNum(s.accuracy)}٪</td>
                <td>${faNum(s.studyMinutes)} دقیقه</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    ` : `
      <div class="empty-state">
        <span class="material-symbols-rounded">bar_chart</span>
        <p>امروز هنوز تستی ثبت نشده است. با شروع یک جلسه تمرین، عملکرد دقیق هر درس اینجا نمایش داده می‌شود.</p>
        <button class="btn btn-primary" style="margin-top:10px;" id="dailyStartQuizBtn">شروع ۱۰ تست امروز</button>
      </div>
    `}
  `;

  $('#dailyLoginBtn')?.addEventListener('click', () => openAuthSheet('login'));
  $('#dailyStartQuizBtn')?.addEventListener('click', () => launchQuizFromServer({ mode: 'study', source: 'smart', count: 10, title: 'تمرین روزانه' }));
}

// ================= ۹. دستیار مطالعه شخصی (تحلیل ۲۷ زمینه + چارت + جدول + نقشه راه شخصی) =================
async function renderStudyAssistantView() {
  const el = $('#view-study-assistant');
  el.innerHTML = typeof renderSkeletonGrid === 'function'
    ? renderSkeletonGrid(2, { withChart: true })
    : `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال تحلیل عملکرد شما در ۲۷ زمینه بالینی...</p></div>`;

  let res = null;
  try {
    res = await api('/api/analytics/assistant');
  } catch (err) {
    showToast(err.message, 'error');
    return;
  }
  const rep = res.report;
  featureState.assistantReport = rep;
  const tab = featureState.assistantTab;

  // رسم نمودار SVG رادار ارتقایافته با محورهای شعاعی و رنگ‌های تطبیقی تم
  const radarShortLabels = {
    dim_accuracy: 'دقت کل',
    dim_score600: 'تراز ۶۰۰',
    dim_top5: '۵ درس پرضریب',
    dim_cycle54: 'منابع ۵۴',
    dim_hard: 'تست دشوار',
    dim_speed: 'سرعت تست'
  };
  const radarDims = (rep.coreDimensions || []).slice(0, 6);
  const cx = 150, cy = 116, maxR = 68;
  const pts = radarDims.map((d, i) => {
    const angle = (-Math.PI / 2) + (i * 2 * Math.PI) / radarDims.length;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const r = Math.max(10, (Math.min(100, d.value || 0) / 100) * maxR);
    const labelDistX = Math.abs(cosA) > 0.3 ? maxR + 14 : 0;
    const labelDistY = Math.abs(sinA) > 0.8 ? maxR + 18 : maxR + 10;
    const anchor = cosA > 0.25 ? 'start' : cosA < -0.25 ? 'end' : 'middle';
    return {
      x: cx + r * cosA,
      y: cy + r * sinA,
      ox: cx + maxR * cosA,
      oy: cy + maxR * sinA,
      lx: cx + labelDistX * (cosA > 0 ? 1 : -1),
      ly: cy + labelDistY * sinA + (Math.abs(sinA) < 0.6 ? 3 : 0),
      anchor,
      val: Math.round(d.value || 0),
      label: radarShortLabels[d.id] || d.label
    };
  });
  const polyPoints = pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  el.innerHTML = `
    <div class="visual-banner">
      <div class="visual-banner-body">
        <div class="hero-kicker">
          ${typeof medIcon === 'function' ? medIcon('assistant', { size: 16 }) : ''}
          موتور تحلیل عملکرد ۲۷ بُعدی
        </div>
        <h1 class="hero-heading">دستیار مطالعه شخصی (تحلیل ${faNum(rep.totalDimensions)} زمینه)</h1>
        <p class="hero-desc">بررسی دقیق عملکرد در ۱۷ درس + ۱۰ شاخص کلیدی آزمون همراه با چارت راداری، جدول جامع و نقشه راه هفتگی.</p>
        <div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:8px;font-size:0.8rem;color:var(--text-secondary);" class="tabular-nums">
          <span>تراز تخمینی: <strong style="color:var(--accent);">${faNum(rep.overview.estimatedScore600)}/۶۰۰</strong></span>
          <span>دقت کل: <strong style="color:var(--emerald-text);">${faNum(rep.overview.overallAccuracy)}٪</strong></span>
          <span>مانده تا آزمون: <strong style="color:var(--text-primary);">${faNum(rep.overview.daysLeft)} روز</strong></span>
        </div>
      </div>
      <div class="visual-banner-media lineart-art-frame">
        <span class="visual-fallback-icon">${typeof medIcon === 'function' ? medIcon('assistant', { size: 42 }) : ''}</span>
        <img src="/assets/visuals/lineart-assistant.jpg" alt="تصویرسازی خطی دستیار هوشمند تحلیل عملکرد پزشکی" referrerpolicy="no-referrer" onerror="this.style.display='none'" />
      </div>
    </div>

    <div class="seg-tabs">
      <button type="button" class="seg-tab-btn ${tab === 'overview' ? 'active' : ''}" data-atab="overview">چارت و ۱۰ شاخص</button>
      <button type="button" class="seg-tab-btn ${tab === 'table27' ? 'active' : ''}" data-atab="table27">جدول ۲۷ زمینه</button>
      <button type="button" class="seg-tab-btn ${tab === 'roadmap' ? 'active' : ''}" data-atab="roadmap">نقشه راه شخصی</button>
    </div>

    ${tab === 'overview' ? `
      <div class="analytics-two-col">
        <div class="chart-card" style="text-align:center;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
            <strong style="font-size:0.88rem;">چارت راداری پروفایل آزمونی</strong>
            <span style="font-size:0.7rem;color:var(--text-muted);">مقیاس ۰ تا ۱۰۰٪</span>
          </div>
          <svg viewBox="0 0 300 232" direction="ltr" style="width:100%;max-width:360px;height:auto;overflow:visible;" role="img" aria-label="نمودار راداری ۶ شاخص اصلی آمادگی آزمون">
            <circle cx="${cx}" cy="${cy}" r="${maxR}" fill="var(--bg-surface-2)" stroke="var(--border-strong)" stroke-width="1" />
            <circle cx="${cx}" cy="${cy}" r="${(maxR * 0.66).toFixed(1)}" fill="none" stroke="var(--border-subtle)" stroke-dasharray="3 3" stroke-width="1" />
            <circle cx="${cx}" cy="${cy}" r="${(maxR * 0.33).toFixed(1)}" fill="none" stroke="var(--border-subtle)" stroke-dasharray="3 3" stroke-width="1" />
            ${pts.map(p => `<line x1="${cx}" y1="${cy}" x2="${p.ox.toFixed(1)}" y2="${p.oy.toFixed(1)}" stroke="var(--border-subtle)" stroke-width="1" />`).join('')}
            <text x="${cx + 4}" y="${(cy - maxR * 0.33 + 3).toFixed(1)}" text-anchor="start" fill="var(--text-muted)" font-size="7" font-family="Vazirmatn">۳۳٪</text>
            <text x="${cx + 4}" y="${(cy - maxR * 0.66 + 3).toFixed(1)}" text-anchor="start" fill="var(--text-muted)" font-size="7" font-family="Vazirmatn">۶۶٪</text>
            <polygon points="${polyPoints}" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round" />
            ${pts.map(p => `
              <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.2" fill="var(--emerald)" stroke="var(--bg-surface)" stroke-width="1.6" />
              <text x="${p.lx.toFixed(1)}" y="${p.ly.toFixed(1)}" text-anchor="${p.anchor}" fill="var(--text-secondary)" font-size="9" font-weight="700" font-family="Vazirmatn">${esc(p.label)}</text>
            `).join('')}
          </svg>
        </div>

        <div class="chart-card">
          <div style="font-weight:800;font-size:0.88rem;margin-bottom:12px;">۱۰ شاخص کلان آمادگی آزمون</div>
          ${(rep.coreDimensions || []).map(d => {
            const textClr = d.value >= 75 ? 'var(--emerald-text)' : d.value >= 45 ? 'var(--amber-text)' : 'var(--rose-text)';
            const fillClr = d.value >= 75 ? 'var(--emerald)' : d.value >= 45 ? 'var(--amber)' : 'var(--rose)';
            const levelTxt = d.value >= 75 ? 'مطلوب' : d.value >= 45 ? 'متوسط' : 'نیاز به تقویت';
            return `
              <div style="margin-bottom:11px;" class="tabular-nums">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:0.78rem;margin-bottom:5px;">
                  <span style="font-weight:700;">${esc(d.label)}</span>
                  <span style="display:flex;align-items:center;gap:6px;">
                    <span style="font-size:0.68rem;color:var(--text-muted);">${levelTxt}</span>
                    <strong style="color:${textClr};">${d.rawValue !== undefined ? `${faNum(d.rawValue)} ${esc(d.unit)}` : `${faNum(d.value)}٪`}</strong>
                  </span>
                </div>
                <div class="dim-progress-track">
                  <div class="dim-progress-fill" style="width:${Math.max(4, d.value)}%;background:${fillClr};"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    ` : tab === 'table27' ? `
      <div class="chart-card" style="padding:10px;margin-bottom:10px;">
        <div style="font-weight:800;font-size:0.84rem;margin-bottom:8px;">۱۷ زمینه درسی (تفکیک ضریب و تسلط)</div>
        <div class="ddx-wrap">
          <table class="analytics-table tabular-nums">
            <thead>
              <tr>
                <th>درس</th>
                <th>ضریب</th>
                <th>تست</th>
                <th>تسلط</th>
                <th>وضعیت</th>
              </tr>
            </thead>
            <tbody>
              ${(rep.subjectDimensions || []).map(s => {
                const clr = s.solved === 0 ? 'var(--text-muted)' : s.value >= 75 ? 'var(--emerald-text)' : s.value >= 50 ? 'var(--amber-text)' : 'var(--rose-text)';
                return `
                  <tr>
                    <td style="font-weight:700;">${esc(s.label)}</td>
                    <td>${faNum(s.weight)}٪</td>
                    <td>${faNum(s.solved)}</td>
                    <td style="color:${clr};font-weight:800;">${s.solved ? `${faNum(s.value)}٪` : '—'}</td>
                    <td style="color:${clr};font-size:0.69rem;">${esc(s.status)}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
      <div class="chart-card" style="padding:10px;">
        <div style="font-weight:800;font-size:0.84rem;margin-bottom:8px;">۱۰ شاخص تحلیلی کلان (مجموع ۲۷ زمینه)</div>
        <div class="ddx-wrap">
          <table class="analytics-table tabular-nums">
            <thead>
              <tr>
                <th>شاخص</th>
                <th>مقدار فعلی</th>
                <th>امتیاز (از ۱۰۰)</th>
              </tr>
            </thead>
            <tbody>
              ${(rep.coreDimensions || []).map(d => {
                const clr = d.value >= 75 ? 'var(--emerald-text)' : d.value >= 45 ? 'var(--amber-text)' : 'var(--rose-text)';
                return `
                  <tr>
                    <td style="font-weight:700;">${esc(d.label)}</td>
                    <td>${d.rawValue !== undefined ? `${faNum(d.rawValue)} ${esc(d.unit)}` : `${faNum(d.value)}٪`}</td>
                    <td style="color:${clr};font-weight:800;">${faNum(d.value)}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    ` : `
      <div style="font-size:0.78rem;color:var(--text-secondary);line-height:1.7;margin-bottom:10px;">
        این نقشه راه ۷ روزه به‌صورت خودکار بر اساس ضریب ۱۷ درس، نقاط ضعف فعلی شما و تغییرات منابع دوره ۵۴ چیده شده است:
      </div>
      ${(rep.roadmap || []).map(item => `
        <div class="roadmap-item">
          <div style="min-width:0;">
            <div style="font-size:0.72rem;color:var(--accent);font-weight:800;">${esc(item.day)} · ${faNum(item.targetTests)} تست · ${faNum(item.targetMinutes)} دقیقه</div>
            <div style="font-size:0.84rem;font-weight:800;margin-top:2px;">${esc(item.focus)}</div>
            <div style="font-size:0.71rem;color:var(--text-muted);margin-top:2px;">${esc(item.reason)}</div>
          </div>
          <button type="button" class="btn btn-primary" style="padding:7px 11px;font-size:0.72rem;min-height:38px;white-space:nowrap;" data-rm-sub="${esc(item.subjectId)}" data-rm-type="${esc(item.actionType)}">
            اجرا
          </button>
        </div>
      `).join('')}
    `}
  `;

  $$('[data-atab]', el).forEach(btn => btn.addEventListener('click', () => {
    featureState.assistantTab = btn.dataset.atab;
    renderStudyAssistantView();
  }));
  $$('[data-rm-sub]', el).forEach(btn => btn.addEventListener('click', () => {
    const subId = btn.dataset.rmSub;
    if (btn.dataset.rmType === 'review') return navigate('smart-review');
    launchQuizFromServer({ mode: 'study', source: 'subject', subjectId: subId, count: 15, title: 'اجرای برنامه امروز دستیار مطالعه' });
  }));
}

// ================= ۱۰. موتور سوال‌ساز هوشمند کنکوری + استودیو کپسول درسی بالینی (دوره ۵۴) =================
const aiGenState = {
  mode: 'questions', // 'questions' | 'capsule'
  subjectId: 'all',
  lessonId: '',
  count: 3,
  difficulty: 'mixed',
  style: 'konkur_mirror',
  loading: false,
  status: null,
  result: null,
  answers: {},
  selectedToSave: new Set(),
  saving: false,
  // Study Capsule AI Studio state
  capsuleForm: {
    subjectId: 'internal',
    conceptId: '',
    topicTitle: '',
    cycle54Chapter: '',
    rawScientificText: '',
    iranGuidelineText: '',
    linkPastQuestions: true
  },
  capsuleLoading: false,
  capsuleSaving: false,
  capsuleResult: null,
  capsulePreviewTab: 'clinical', // 'clinical' | 'json'
  lastSavedCapsuleId: null
};

function openAiGeneratorForLesson(lessonId) {
  aiGenState.mode = 'questions';
  const target = (state.lessons || []).find(l => l.id === lessonId);
  if (target) {
    aiGenState.subjectId = target.subjectId;
    aiGenState.lessonId = target.id;
  }
  navigate('ai-generator');
}

function renderStudyCapsuleStudioContent(el, st, isAdmin) {
  const cf = aiGenState.capsuleForm;
  if (!state.subjects.some(s => s.id === cf.subjectId)) {
    cf.subjectId = state.subjects[0]?.id || 'internal';
  }
  const activeSub = state.subjects.find(s => s.id === cf.subjectId);
  const res = aiGenState.capsuleResult;
  const rawJsonText = res?.rawJson ? JSON.stringify(res.rawJson, null, 2) : '';

  el.innerHTML = `
    <div class="seg-tabs cols-2" style="margin-bottom:12px;">
      <button type="button" class="seg-tab-btn" data-ai-studio-mode="questions">موتور سوال‌ساز کنکوری</button>
      <button type="button" class="seg-tab-btn active" data-ai-studio-mode="capsule">تولید کپسول درسی بالینی (Study Capsule)</button>
    </div>

    <div class="reader-box" style="margin-bottom:12px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div>
          <h2 style="font-size:1.02rem;font-weight:900;margin:0 0 4px;">موتور تولید کپسول درسی بالینی (دوره ۵۴ — سال ۱۴۰۶)</h2>
          <p style="font-size:0.78rem;color:var(--text-secondary);margin:0;line-height:1.75;">
            متن خام علمی انگلیسی (StatPearls / MSD Manual) و پروتکل وزارت بهداشت ایران را وارد کنید تا کپسول JSON ساختارمند با <strong>اصطلاحات دوزبانه</strong>، <strong>اولویت پروتکل ایران</strong>، <strong>عدم توهم‌زایی (Zero Hallucination)</strong> و اتصال <code>concept_id</code> به بانک سوالات ۱۳۹۱–۱۴۰۵ تولید شود.
          </p>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${isAdmin
            ? `<button type="button" class="pill-btn" style="background:var(--accent-soft);color:var(--accent);" id="aiGenGoAdminApiBtn">تنظیمات API ادمین</button>`
            : `<span class="tag tag-accent tabular-nums">سهمیه امروز: ${faNum(st.remainingToday)} از ${faNum(st.dailyQuota)}</span>`
          }
          <span class="tag tag-free tabular-nums">${faNum(st.totalBenchmarks || state.bankStats.totalQuestions)} سوال بانک دستیاری</span>
        </div>
      </div>

      ${!st.accessAllowed ? `
        <div style="padding:12px;border-radius:12px;background:var(--amber-soft);color:var(--amber-text);font-size:0.8rem;line-height:1.7;margin-bottom:10px;">
          ${st.userAccess === 'vip'
            ? 'استفاده از موتور تولید کپسول هوشمند ویژه مشترکین VIP فعال شده است.'
            : 'موتور تولید کپسول هوشمند در حال حاضر فقط برای مدیران سیستم فعال است.'}
          ${st.userAccess === 'vip' ? `<button type="button" class="btn btn-gold" style="margin-top:8px;padding:7px 14px;font-size:0.76rem;" id="aiGenUpgradeVipBtn">مشاهده پلن‌های VIP</button>` : ''}
        </div>
      ` : ''}

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:9px;margin-bottom:10px;">
        <div class="form-group" style="margin:0;">
          <label class="form-label">۱. درس (۱۷ درس دوره ۵۴)</label>
          <select class="form-select" id="capGenSubSel">
            ${state.subjects.map(s => `<option value="${esc(s.id)}" ${cf.subjectId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group" style="margin:0;">
          <label class="form-label">۲. شناسه یکتای مفهوم (concept_id)</label>
          <input type="text" dir="ltr" class="form-input" id="capGenConceptInput" value="${esc(cf.conceptId)}" placeholder="مثلاً nephro-nephrotic-syndrome" />
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:9px;margin-bottom:10px;">
        <div class="form-group" style="margin:0;">
          <label class="form-label">۳. عنوان مبحث (اختیاری)</label>
          <input type="text" class="form-input" id="capGenTitleInput" value="${esc(cf.topicTitle)}" placeholder="مثلاً سندرم نفروتیک (Nephrotic Syndrome)" />
        </div>
        <div class="form-group" style="margin:0;">
          <label class="form-label">۴. فصل و منبع رسمی دوره ۵۴ (اصلاحیه مهر ۱۴۰۵)</label>
          <input type="text" class="form-input" id="capGenChapterInput" value="${esc(cf.cycle54Chapter)}" placeholder="${esc(activeSub?.ref || 'مثلاً هریسون ۲۲ — فصل ۳۰۸')}" />
        </div>
      </div>

      <div class="form-group" style="margin-bottom:10px;">
        <label class="form-label">۵. متن خام علمی انگلیسی (NCBI StatPearls / MSD Manual / Exa.ai) — الزامی</label>
        <textarea class="form-textarea" id="capGenRawSciInput" rows="6" dir="auto" placeholder="متن علمی انگلیسی استخراج‌شده از StatPearls یا MSD Manual را اینجا وارد کنید... (حداقل ۳۰ کاراکتر)">${esc(cf.rawScientificText)}</textarea>
        <div style="font-size:0.71rem;color:var(--text-muted);margin-top:3px;" class="tabular-nums">
          طول متن: <span id="capGenRawLen">${faNum(cf.rawScientificText.length)}</span> از ۳۰٬۰۰۰ کاراکتر · قانون عدم توهم‌زایی: هر مورد غایب در متن با <code>null</code> یا <code>[]</code> ثبت می‌شود.
        </div>
      </div>

      <div class="form-group" style="margin-bottom:10px;">
        <label class="form-label">۶. متن پروتکل کشوری وزارت بهداشت ایران (اختیاری — اولویت بالاتر از منبع بین‌المللی)</label>
        <textarea class="form-textarea" id="capGenIranInput" rows="3" placeholder="در صورت وجود تفاوت در دستورالعمل وزارت بهداشت (واکسیناسیون، غربالگری، سل، مالاریا، هپاتیت، بروسلوز، مادر و کودک)، متن پروتکل بومی را اینجا قرار دهید...">${esc(cf.iranGuidelineText)}</textarea>
      </div>

      <label style="display:flex;align-items:center;gap:7px;font-size:0.78rem;cursor:pointer;margin-bottom:12px;">
        <input type="checkbox" id="capGenLinkPastChk" ${cf.linkPastQuestions ? 'checked' : ''} />
        اتصال و تطبیق خودکار با سوالات واقعی سنوات گذشته (۱۳۹۱ تا ۱۴۰۵) موجود در بانک تست همین درس
      </label>

      <button type="button" class="btn btn-primary btn-full" id="capGenRunBtn" ${aiGenState.capsuleLoading || !st.accessAllowed ? 'disabled' : ''}>
        <span class="material-symbols-rounded">${aiGenState.capsuleLoading ? 'sync' : 'auto_awesome'}</span>
        ${aiGenState.capsuleLoading ? 'در حال تولید کپسول درسی بالینی (JSON ساختارمند)...' : 'تولید کپسول درسی بالینی دوره ۵۴'}
      </button>
    </div>

    ${aiGenState.capsuleLoading ? `
      <div class="reader-box" style="text-align:center;padding:24px 16px;">
        <div style="font-weight:800;font-size:0.9rem;margin-bottom:6px;color:var(--accent);">در حال ساختاردهی علمی و تطبیق با پروتکل ایران و بانک سوالات...</div>
        <div style="font-size:0.76rem;color:var(--text-secondary);margin-bottom:14px;">خروجی بدون توهم‌زایی و با تفکیک Initial Test / Gold Standard / First-Line / Contraindications آماده می‌شود.</div>
        ${typeof renderSkeletonGrid === 'function' ? renderSkeletonGrid(2) : ''}
      </div>
    ` : ''}

    ${!aiGenState.capsuleLoading && res ? `
      <div class="reader-box" style="margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <span class="tag tag-violet" dir="ltr" style="font-family:monospace;">concept_id: ${esc(res.capsule.conceptId)}</span>
            <span class="tag tag-free">${faNum((res.matchedQuestions || []).length)} سوال متصل</span>
            ${res.capsule.iranGuidelineNotes ? '<span class="tag tag-accent">شامل پروتکل ایران</span>' : ''}
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="pill-btn" id="capResCopyJsonBtn" style="background:var(--bg-surface-2);color:var(--text-primary);">کپی JSON خالص</button>
            <button type="button" class="pill-btn" id="capResDownloadJsonBtn" style="background:var(--bg-surface-2);color:var(--text-primary);">دانلود JSON</button>
          </div>
        </div>

        <div class="seg-tabs cols-2" style="margin-bottom:12px;">
          <button type="button" class="seg-tab-btn ${aiGenState.capsulePreviewTab === 'clinical' ? 'active' : ''}" data-cap-prev-tab="clinical">پیش‌نمایش بالینی کپسول</button>
          <button type="button" class="seg-tab-btn ${aiGenState.capsulePreviewTab === 'json' ? 'active' : ''}" data-cap-prev-tab="json">خروجی JSON خالص (پایگاه‌داده)</button>
        </div>

        ${aiGenState.capsulePreviewTab === 'clinical' ? `
          <div style="font-size:0.74rem;color:var(--accent);font-weight:700;margin-bottom:4px;">ریزمبحث: ${esc(res.capsule.microTopic)}</div>
          <h3 style="font-size:1rem;font-weight:900;line-height:1.55;margin:0 0 6px;">${esc(res.capsule.title)}</h3>
          <div style="font-size:0.74rem;color:var(--text-muted);margin-bottom:11px;">${esc(res.capsule.reference)} · ${faNum(res.capsule.durationMin)} دقیقه</div>
          <p class="selectable-text" style="font-size:0.84rem;line-height:1.85;margin-bottom:14px;">${esc(res.capsule.summary)}</p>
          ${renderCapsuleRichBlocksHtml(res.capsule, { showNullBadges: true })}

          ${(res.matchedQuestions || []).length > 0 ? `
            <div style="margin-top:12px;padding:10px 12px;border-radius:12px;background:var(--bg-surface-2);border:1px solid var(--border-subtle);">
              <div style="font-size:0.8rem;font-weight:900;margin-bottom:7px;">سوالات سنوات گذشته متصل‌شده به <code>${esc(res.capsule.conceptId)}</code></div>
              <div style="display:grid;gap:6px;">
                ${res.matchedQuestions.map(mq => `
                  <div style="font-size:0.75rem;line-height:1.65;padding:6px 8px;border-radius:8px;background:var(--bg-surface);">
                    <span class="tag tag-free" style="margin-left:5px;">${esc(mq.year || 'دستیاری')}</span>
                    <span style="color:var(--text-secondary);">${esc(mq.stemPreview)}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        ` : `
          <pre dir="ltr" style="margin:0;padding:12px;border-radius:12px;background:var(--bg-surface-2);border:1px solid var(--border-subtle);font-size:0.75rem;overflow:auto;max-height:420px;text-align:left;line-height:1.55;">${esc(rawJsonText)}</pre>
        `}

        ${isAdmin ? `
          <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-subtle);display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <div style="font-size:0.78rem;color:var(--text-secondary);">
              با ذخیره، این کپسول در جدول <code>study_capsules</code> با شناسه یکتای <code>${esc(res.capsule.conceptId)}</code> منتشر می‌شود.
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              ${aiGenState.lastSavedCapsuleId ? `
                <button type="button" class="btn btn-ghost" id="capResOpenSavedBtn">مشاهده در بخش کپسول‌ها</button>
              ` : ''}
              <button type="button" class="btn btn-emerald" id="capResSaveDbBtn" ${aiGenState.capsuleSaving ? 'disabled' : ''}>
                <span class="material-symbols-rounded">save</span>
                ${aiGenState.capsuleSaving ? 'در حال ذخیره...' : 'ذخیره مستقیم در پایگاه‌داده رزیدنت‌پرو ۵۴'}
              </button>
            </div>
          </div>
        ` : ''}
      </div>
    ` : ''}
  `;

  $$('[data-ai-studio-mode]', el).forEach(btn => btn.addEventListener('click', () => {
    aiGenState.mode = btn.dataset.aiStudioMode;
    renderAiGeneratorView();
  }));
  $('#aiGenUpgradeVipBtn')?.addEventListener('click', openVipStoreSheet);
  $('#aiGenGoAdminApiBtn')?.addEventListener('click', () => {
    state.adminTab = 'settings';
    navigate('admin');
  });

  $('#capGenSubSel')?.addEventListener('change', (e) => {
    cf.subjectId = e.target.value;
    renderAiGeneratorView();
  });
  $('#capGenConceptInput')?.addEventListener('input', (e) => { cf.conceptId = e.target.value; });
  $('#capGenTitleInput')?.addEventListener('input', (e) => { cf.topicTitle = e.target.value; });
  $('#capGenChapterInput')?.addEventListener('input', (e) => { cf.cycle54Chapter = e.target.value; });
  $('#capGenRawSciInput')?.addEventListener('input', (e) => {
    cf.rawScientificText = e.target.value;
    const lenEl = $('#capGenRawLen', el);
    if (lenEl) lenEl.textContent = faNum(cf.rawScientificText.length);
  });
  $('#capGenIranInput')?.addEventListener('input', (e) => { cf.iranGuidelineText = e.target.value; });
  $('#capGenLinkPastChk')?.addEventListener('change', (e) => { cf.linkPastQuestions = e.target.checked; });

  $('#capGenRunBtn')?.addEventListener('click', async () => {
    if (aiGenState.capsuleLoading) return;
    if (cf.rawScientificText.trim().length < 30) {
      return showToast('لطفاً متن خام علمی انگلیسی (حداقل ۳۰ کاراکتر) را وارد کنید.', 'error');
    }
    aiGenState.capsuleLoading = true;
    aiGenState.capsuleResult = null;
    aiGenState.lastSavedCapsuleId = null;
    renderAiGeneratorView();
    try {
      const data = await api('/api/ai/generate-capsule', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: cf.subjectId,
          conceptId: cf.conceptId.trim(),
          topicTitle: cf.topicTitle.trim(),
          cycle54Chapter: cf.cycle54Chapter.trim() || (activeSub?.ref || ''),
          rawScientificText: cf.rawScientificText.trim(),
          iranGuidelineText: cf.iranGuidelineText.trim(),
          linkPastQuestions: cf.linkPastQuestions
        })
      });
      aiGenState.capsuleResult = data;
      aiGenState.status = null;
      showToast(`کپسول بالینی «${data.capsule.conceptId}» با موفقیت تولید شد.`, 'success');
    } catch (err) {
      showToast(err.message || 'خطا در تولید کپسول درسی بالینی.', 'error');
      if (err.data?.vipRequired) openVipStoreSheet();
    } finally {
      aiGenState.capsuleLoading = false;
      renderAiGeneratorView();
    }
  });

  $$('[data-cap-prev-tab]', el).forEach(btn => btn.addEventListener('click', () => {
    aiGenState.capsulePreviewTab = btn.dataset.capPrevTab;
    renderAiGeneratorView();
  }));

  $('#capResCopyJsonBtn')?.addEventListener('click', async () => {
    if (!rawJsonText) return;
    try {
      await navigator.clipboard.writeText(rawJsonText);
      showToast('خروجی JSON خالص کپی شد.', 'success');
    } catch {
      showToast('کپی خودکار انجام نشد؛ تب JSON را باز و متن را کپی کنید.', 'error');
    }
  });

  $('#capResDownloadJsonBtn')?.addEventListener('click', () => {
    if (!rawJsonText || !res?.capsule) return;
    const blob = new Blob([rawJsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${res.capsule.conceptId || 'study-capsule'}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  $('#capResSaveDbBtn')?.addEventListener('click', async () => {
    if (!res || aiGenState.capsuleSaving) return;
    aiGenState.capsuleSaving = true;
    renderAiGeneratorView();
    try {
      const saved = await api('/api/admin/capsules', {
        method: 'POST',
        body: JSON.stringify({
          subjectId: res.capsule.subjectId,
          capsule: res.capsule,
          rawJson: res.rawJson
        })
      });
      aiGenState.lastSavedCapsuleId = saved.capsule?.id || null;
      await loadFeaturesCatalog();
      showToast(saved.message || 'کپسول در پایگاه‌داده ذخیره شد.', 'success');
    } catch (err) {
      showToast(err.message || 'خطا در ذخیره کپسول.', 'error');
    } finally {
      aiGenState.capsuleSaving = false;
      renderAiGeneratorView();
    }
  });

  $('#capResOpenSavedBtn')?.addEventListener('click', () => {
    if (!aiGenState.lastSavedCapsuleId) return;
    featureState.activeCapsuleId = aiGenState.lastSavedCapsuleId;
    navigate('capsules');
  });
}

async function renderAiGeneratorView() {
  const el = $('#view-ai-generator');
  if (!el) return;

  if (!state.user) {
    el.innerHTML = `
      <div class="reader-box" style="text-align:center;padding:28px 18px;">
        <div class="tile-icon-box tone-emerald" style="margin:0 auto 12px;width:52px;height:52px;">
          ${typeof medIcon === 'function' ? medIcon('assistant', { size: 28 }) : '<span class="material-symbols-rounded">psychology</span>'}
        </div>
        <h2 style="font-size:1.05rem;font-weight:900;margin-bottom:8px;">موتور هوشمند سوال‌ساز و تولید کپسول درسی</h2>
        <p style="font-size:0.82rem;color:var(--text-secondary);line-height:1.75;max-width:440px;margin:0 auto 16px;">
          برای ساخت سوالات استاندارد آزمون دستیاری از دل درسنامه‌ها و تولید کپسول درسی بالینی دوره ۵۴، ابتدا وارد حساب کاربری خود شوید.
        </p>
        <button class="btn btn-primary" id="aiGenLoginBtn">ورود یا ثبت‌نام</button>
      </div>
    `;
    $('#aiGenLoginBtn')?.addEventListener('click', () => openAuthSheet('login'));
    return;
  }

  // Fetch non-sensitive AI availability status once per visit
  if (!aiGenState.status) {
    try {
      aiGenState.status = await api('/api/ai/status');
    } catch {
      aiGenState.status = { enabled: true, accessAllowed: true, remainingToday: 10, dailyQuota: 10, totalBenchmarks: state.bankStats.totalQuestions };
    }
  }

  const st = aiGenState.status;
  const isAdmin = Boolean(state.user?.isAdmin);

  if (aiGenState.mode === 'capsule') {
    return renderStudyCapsuleStudioContent(el, st, isAdmin);
  }

  const allLessons = state.lessons || [];
  const filteredLessons = aiGenState.subjectId === 'all'
    ? allLessons
    : allLessons.filter(l => l.subjectId === aiGenState.subjectId);

  if (!filteredLessons.some(l => l.id === aiGenState.lessonId)) {
    aiGenState.lessonId = filteredLessons[0]?.id || '';
  }
  const activeLesson = allLessons.find(l => l.id === aiGenState.lessonId) || null;
  const activeSub = activeLesson ? state.subjects.find(s => s.id === activeLesson.subjectId) : null;

  const optLetters = ['الف', 'ب', 'ج', 'د'];
  const maxCount = isAdmin ? 10 : 5;

  el.innerHTML = `
    <div class="seg-tabs cols-2" style="margin-bottom:12px;">
      <button type="button" class="seg-tab-btn active" data-ai-studio-mode="questions">موتور سوال‌ساز کنکوری</button>
      <button type="button" class="seg-tab-btn" data-ai-studio-mode="capsule">تولید کپسول درسی بالینی (Study Capsule)</button>
    </div>

    <div class="reader-box" style="margin-bottom:12px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div>
          <h2 style="font-size:1.02rem;font-weight:900;margin:0 0 4px;">موتور سوال‌ساز هوشمند منطبق بر کنکور</h2>
          <p style="font-size:0.78rem;color:var(--text-secondary);margin:0;line-height:1.7;">
            درسنامه را انتخاب کنید تا موتور هوشمند، مفاهیم تست‌خیز آن را همزمان با <strong>سوالات واقعی کشوری بانک تست</strong> تطبیق داده و سوالات جدید تراز کنکور طراحی کند.
          </p>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${isAdmin
            ? `<button type="button" class="pill-btn" style="background:var(--accent-soft);color:var(--accent);" id="aiGenGoAdminApiBtn">تنظیمات API ادمین</button>`
            : `<span class="tag tag-accent tabular-nums">سهمیه امروز: ${faNum(st.remainingToday)} از ${faNum(st.dailyQuota)}</span>`
          }
          <span class="tag tag-free tabular-nums">${faNum(st.totalBenchmarks || state.bankStats.totalQuestions)} سوال مرجع در بانک</span>
        </div>
      </div>

      ${!st.accessAllowed ? `
        <div style="padding:12px;border-radius:12px;background:var(--amber-soft);color:var(--amber-text);font-size:0.8rem;line-height:1.7;margin-bottom:10px;">
          ${st.userAccess === 'vip'
            ? 'استفاده از موتور سوال‌ساز هوشمند ویژه مشترکین VIP فعال شده است.'
            : 'موتور سوال‌ساز هوشمند در حال حاضر فقط برای مدیران سیستم فعال است.'}
          ${st.userAccess === 'vip' ? `<button type="button" class="btn btn-gold" style="margin-top:8px;padding:7px 14px;font-size:0.76rem;" id="aiGenUpgradeVipBtn">مشاهده پلن‌های VIP</button>` : ''}
        </div>
      ` : ''}

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:9px;margin-bottom:10px;">
        <div class="form-group" style="margin:0;">
          <label class="form-label">۱. فیلتر درس</label>
          <select class="form-select" id="aiGenSubSelect">
            <option value="all" ${aiGenState.subjectId === 'all' ? 'selected' : ''}>همه دروس (${faNum(allLessons.length)} درسنامه)</option>
            ${state.subjects.map(s => {
              const cnt = allLessons.filter(l => l.subjectId === s.id).length;
              return cnt > 0 ? `<option value="${esc(s.id)}" ${aiGenState.subjectId === s.id ? 'selected' : ''}>${esc(s.name)} (${faNum(cnt)})</option>` : '';
            }).join('')}
          </select>
        </div>

        <div class="form-group" style="margin:0;">
          <label class="form-label">۲. درسنامه منبع سوال‌سازی</label>
          <select class="form-select" id="aiGenLessonSelect">
            ${filteredLessons.map(l => `<option value="${esc(l.id)}" ${l.id === aiGenState.lessonId ? 'selected' : ''}>${esc(l.title)}${l.isVip ? ' (VIP)' : ''}</option>`).join('') || '<option value="">درسنامه‌ای یافت نشد</option>'}
          </select>
        </div>
      </div>

      ${activeLesson ? `
        <div style="padding:10px 12px;border-radius:12px;background:var(--bg-surface-2);border:1px solid var(--border-subtle);margin-bottom:10px;font-size:0.76rem;line-height:1.7;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
            <span class="tag tag-accent">${esc(activeSub?.name || activeLesson.subjectId)}</span>
            <span class="tag tag-violet">${esc(activeLesson.subtopic)}</span>
            <span class="tag tag-free">${esc(activeLesson.reference)}</span>
          </div>
          <div style="color:var(--text-secondary);">${esc((activeLesson.summary || '').slice(0, 175))}${(activeLesson.summary || '').length > 175 ? '...' : ''}</div>
        </div>
      ` : ''}

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:9px;margin-bottom:12px;">
        <div class="form-group" style="margin:0;">
          <label class="form-label">تعداد سوال (۱ تا ${faNum(maxCount)})</label>
          <select class="form-select" id="aiGenCountSelect">
            ${Array.from({ length: maxCount }, (_, i) => i + 1).map(n => `<option value="${n}" ${aiGenState.count === n ? 'selected' : ''}>${faNum(n)} سوال</option>`).join('')}
          </select>
        </div>
        <div class="form-group" style="margin:0;">
          <label class="form-label">سطح سختی</label>
          <select class="form-select" id="aiGenDiffSelect">
            <option value="mixed" ${aiGenState.difficulty === 'mixed' ? 'selected' : ''}>ترکیبی (تراز کنکور)</option>
            <option value="medium" ${aiGenState.difficulty === 'medium' ? 'selected' : ''}>متوسط استاندارد</option>
            <option value="hard" ${aiGenState.difficulty === 'hard' ? 'selected' : ''}>دشوار و چالشی</option>
            <option value="easy" ${aiGenState.difficulty === 'easy' ? 'selected' : ''}>پایه‌ای و مروری</option>
          </select>
        </div>
        <div class="form-group" style="margin:0;">
          <label class="form-label">سبک سوال‌سازی</label>
          <select class="form-select" id="aiGenStyleSelect">
            <option value="konkur_mirror" ${aiGenState.style === 'konkur_mirror' ? 'selected' : ''}>تطبیق مستقیم با کنکور کشوری</option>
            <option value="clinical_vignette" ${aiGenState.style === 'clinical_vignette' ? 'selected' : ''}>شرح‌حال بالینی کامل</option>
            <option value="first_step" ${aiGenState.style === 'first_step' ? 'selected' : ''}>اولین اقدام تشخیصی (Next Step)</option>
            <option value="treatment" ${aiGenState.style === 'treatment' ? 'selected' : ''}>درمان انتخابی و منع مصرف</option>
          </select>
        </div>
      </div>

      <button type="button" class="btn btn-primary btn-full" id="aiGenRunBtn" ${aiGenState.loading || !activeLesson || !st.accessAllowed ? 'disabled' : ''}>
        <span class="material-symbols-rounded">${aiGenState.loading ? 'sync' : 'auto_awesome'}</span>
        ${aiGenState.loading ? 'در حال تحلیل درسنامه و تطبیق با سوالات کشوری...' : 'ساخت سوالات هوشمند منطبق بر کنکور کشوری'}
      </button>
    </div>

    ${aiGenState.loading ? `
      <div class="reader-box" style="text-align:center;padding:24px 16px;">
        <div style="font-weight:800;font-size:0.9rem;margin-bottom:6px;color:var(--accent);">در حال استخراج نکات تست‌خیز و تطبیق با سوالات کشوری...</div>
        <div style="font-size:0.76rem;color:var(--text-secondary);margin-bottom:14px;">موتور سوال‌ساز در حال تحلیل درسنامه و بررسی شباهت ساختاری با سوالات واقعی بانک تست است.</div>
        ${typeof renderSkeletonGrid === 'function' ? renderSkeletonGrid(2) : ''}
      </div>
    ` : ''}

    ${!aiGenState.loading && aiGenState.result ? `
      ${(aiGenState.result.benchmarksUsed || []).length ? `
        <div class="reader-box" style="margin-bottom:12px;">
          <div style="font-size:0.84rem;font-weight:900;margin-bottom:8px;display:flex;align-items:center;gap:6px;">
            <span class="material-symbols-rounded" style="color:var(--emerald-text);font-size:19px;">fact_check</span>
            سوالات واقعی کشوری تطبیق‌داده‌شده در این تولید (${faNum(aiGenState.result.benchmarksUsed.length)} مرجع)
          </div>
          <div style="display:grid;gap:7px;">
            ${aiGenState.result.benchmarksUsed.slice(0, 4).map(b => `
              <div style="padding:8px 10px;border-radius:10px;background:var(--bg-surface-2);font-size:0.75rem;line-height:1.65;">
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:3px;">
                  <span class="tag ${b.isNationalExam ? 'tag-free' : 'tag-accent'}">${esc(b.year || 'بانک دستیاری')}</span>
                  <span class="tag tag-violet">${esc(b.subtopic)}</span>
                  ${b.isLinked ? '<span class="tag tag-amber">متصل به درسنامه</span>' : ''}
                </div>
                <div style="color:var(--text-secondary);">${esc(b.stemPreview)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      ${isAdmin ? `
        <div class="reader-box" style="margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div style="font-size:0.8rem;">
            <strong>انتشار در بانک تست عمومی:</strong>
            <span style="color:var(--text-secondary);">${faNum(aiGenState.selectedToSave.size)} از ${faNum(aiGenState.result.questions.length)} سوال انتخاب شده</span>
          </div>
          <button type="button" class="btn btn-emerald" id="aiGenSaveBankBtn" ${aiGenState.saving || aiGenState.selectedToSave.size === 0 ? 'disabled' : ''}>
            <span class="material-symbols-rounded">publish</span>
            ${aiGenState.saving ? 'در حال ذخیره...' : 'ذخیره در بانک سوالات و اتصال به درسنامه'}
          </button>
        </div>
      ` : ''}

      <div style="display:grid;gap:12px;">
        ${aiGenState.result.questions.map((q, qIdx) => {
          const picked = aiGenState.answers[qIdx];
          const answered = picked !== undefined;
          const isChecked = aiGenState.selectedToSave.has(qIdx);
          return `
            <div class="reader-box">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
                <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                  ${isAdmin ? `
                    <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-size:0.75rem;font-weight:700;">
                      <input type="checkbox" data-ai-select="${qIdx}" ${isChecked ? 'checked' : ''} />
                      انتخاب برای بانک
                    </label>
                  ` : ''}
                  <span class="tag tag-accent">سوال ${faNum(qIdx + 1)}</span>
                  <span class="tag tag-violet">${esc(q.subtopic)}</span>
                  <span class="tag ${q.difficulty === 'hard' ? 'tag-rose' : q.difficulty === 'easy' ? 'tag-free' : 'tag-amber'}">
                    ${q.difficulty === 'hard' ? 'دشوار' : q.difficulty === 'easy' ? 'آسان' : 'متوسط'}
                  </span>
                </div>
                <span style="font-size:0.72rem;color:var(--text-muted);">${esc(q.reference)}</span>
              </div>

              <div style="font-size:0.9rem;font-weight:700;line-height:1.85;margin-bottom:12px;">${esc(q.stem)}</div>

              <div style="display:grid;gap:8px;margin-bottom:10px;">
                ${(q.options || []).map((opt, oi) => {
                  let cls = 'option-btn';
                  if (answered) {
                    if (oi === q.correctIndex) cls += ' correct';
                    else if (oi === picked && picked !== q.correctIndex) cls += ' wrong';
                  }
                  return `
                    <button type="button" class="${cls}" data-ai-opt="${qIdx}:${oi}" ${answered ? 'disabled' : ''}>
                      <span class="opt-letter">${optLetters[oi] || (oi + 1)}</span>
                      <span class="opt-text">${esc(opt)}</span>
                    </button>
                  `;
                }).join('')}
              </div>

              ${answered ? `
                <div style="padding:12px;border-radius:12px;background:var(--bg-surface-2);border:1px solid var(--border-subtle);display:grid;gap:8px;font-size:0.8rem;line-height:1.8;">
                  <div style="font-weight:900;color:${picked === q.correctIndex ? 'var(--emerald-text)' : 'var(--rose-text)'};">
                    ${picked === q.correctIndex ? 'پاسخ صحیح!' : `پاسخ صحیح گزینه ${optLetters[q.correctIndex]} است.`}
                  </div>
                  <div style="white-space:pre-line;">${esc(q.explanation)}</div>
                  ${q.trapNote ? `<div style="padding:8px 10px;border-radius:10px;background:var(--rose-soft);color:var(--rose-text);"><strong>تله طراح:</strong> ${esc(q.trapNote)}</div>` : ''}
                  <div style="padding:8px 10px;border-radius:10px;background:var(--accent-soft);color:var(--accent);">
                    <strong>تطبیق با کنکور کشوری:</strong> ${esc(q.konkurAlignment)}
                    ${q.sourceLessonSection ? `<div style="margin-top:4px;font-size:0.74rem;opacity:0.9;">بخش مرتبط درسنامه: ${esc(q.sourceLessonSection)}</div>` : ''}
                  </div>
                </div>
              ` : `
                <div style="font-size:0.74rem;color:var(--text-muted);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span>برای مشاهده پاسخنامه تشریحی و تحلیل تطبیق کنکوری، یک گزینه را انتخاب کنید.</span>
                  <button type="button" class="pill-btn" data-ai-reveal="${qIdx}" style="background:var(--bg-surface-2);color:var(--text-secondary);">نمایش پاسخنامه</button>
                </div>
              `}
            </div>
          `;
        }).join('')}
      </div>
    ` : ''}
  `;

  $$('[data-ai-studio-mode]', el).forEach(btn => btn.addEventListener('click', () => {
    aiGenState.mode = btn.dataset.aiStudioMode;
    renderAiGeneratorView();
  }));
  $('#aiGenUpgradeVipBtn')?.addEventListener('click', openVipStoreSheet);
  $('#aiGenGoAdminApiBtn')?.addEventListener('click', () => {
    state.adminTab = 'settings';
    navigate('admin');
  });

  $('#aiGenSubSelect')?.addEventListener('change', (e) => {
    aiGenState.subjectId = e.target.value;
    aiGenState.lessonId = '';
    renderAiGeneratorView();
  });
  $('#aiGenLessonSelect')?.addEventListener('change', (e) => {
    aiGenState.lessonId = e.target.value;
    renderAiGeneratorView();
  });
  $('#aiGenCountSelect')?.addEventListener('change', (e) => {
    aiGenState.count = Number(e.target.value) || 3;
  });
  $('#aiGenDiffSelect')?.addEventListener('change', (e) => {
    aiGenState.difficulty = e.target.value;
  });
  $('#aiGenStyleSelect')?.addEventListener('change', (e) => {
    aiGenState.style = e.target.value;
  });

  $('#aiGenRunBtn')?.addEventListener('click', async () => {
    if (!aiGenState.lessonId || aiGenState.loading) return;
    aiGenState.loading = true;
    aiGenState.result = null;
    aiGenState.answers = {};
    aiGenState.selectedToSave = new Set();
    renderAiGeneratorView();

    try {
      const res = await api('/api/ai/generate-questions', {
        method: 'POST',
        body: JSON.stringify({
          lessonId: aiGenState.lessonId,
          count: aiGenState.count,
          difficulty: aiGenState.difficulty,
          style: aiGenState.style
        })
      });
      aiGenState.result = res;
      aiGenState.selectedToSave = new Set((res.questions || []).map((_, idx) => idx));
      aiGenState.status = null; // refresh remaining quota on next check
      showToast(`${faNum((res.questions || []).length)} سوال منطبق با کنکور ساخته شد.`, 'success');
    } catch (err) {
      showToast(err.message || 'خطا در تولید سوال هوشمند.', 'error');
      if (err.data?.vipRequired) openVipStoreSheet();
    } finally {
      aiGenState.loading = false;
      renderAiGeneratorView();
    }
  });

  $$('[data-ai-opt]', el).forEach(btn => btn.addEventListener('click', () => {
    const [qIdxStr, optIdxStr] = btn.dataset.aiOpt.split(':');
    aiGenState.answers[Number(qIdxStr)] = Number(optIdxStr);
    renderAiGeneratorView();
  }));

  $$('[data-ai-reveal]', el).forEach(btn => btn.addEventListener('click', () => {
    const qIdx = Number(btn.dataset.aiReveal);
    const q = aiGenState.result?.questions?.[qIdx];
    if (q) {
      aiGenState.answers[qIdx] = q.correctIndex;
      renderAiGeneratorView();
    }
  }));

  $$('[data-ai-select]', el).forEach(chk => chk.addEventListener('change', () => {
    const qIdx = Number(chk.dataset.aiSelect);
    if (chk.checked) aiGenState.selectedToSave.add(qIdx);
    else aiGenState.selectedToSave.delete(qIdx);
    renderAiGeneratorView();
  }));

  $('#aiGenSaveBankBtn')?.addEventListener('click', async () => {
    if (!aiGenState.result || aiGenState.saving || aiGenState.selectedToSave.size === 0) return;
    const toSave = aiGenState.result.questions.filter((_, idx) => aiGenState.selectedToSave.has(idx));
    aiGenState.saving = true;
    renderAiGeneratorView();
    try {
      const res = await api('/api/admin/ai/save-generated', {
        method: 'POST',
        body: JSON.stringify({
          lessonId: aiGenState.result.lesson?.id || aiGenState.lessonId,
          questions: toSave
        })
      });
      showToast(res.message || 'سوالات در بانک ذخیره شدند.', 'success');
      await bootstrapApp({ silent: true });
    } catch (err) {
      showToast(err.message || 'خطا در ذخیره سوالات.', 'error');
    } finally {
      aiGenState.saving = false;
      renderAiGeneratorView();
    }
  });
}

