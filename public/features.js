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

let capDetailReqId = 0;
let bmReqId = 0;
let syllabusConceptReqId = 0;

function bindHideOnImageError(root) {
  if (!root) return;
  root.querySelectorAll('img[data-hide-on-error]').forEach((img) => {
    if (img.complete && img.naturalWidth === 0) {
      img.style.display = 'none';
      return;
    }
    img.addEventListener('error', () => { img.style.display = 'none'; }, { once: true });
  });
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
let _sentenceSplitRegex = null;
try {
  _sentenceSplitRegex = new RegExp('(?<=[.!؟؛])\\s+(?=\\S)');
} catch {
  _sentenceSplitRegex = null;
}

function splitExplanationForUi(text) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const raw = (_sentenceSplitRegex
    ? clean.split(_sentenceSplitRegex)
    : (clean.match(/[^.!؟؛]+[.!؟؛]*/g) || [clean])
  )
    .map(s => s.trim())
    .filter(Boolean);
  if (raw.length <= 1 && clean.length > 140 && clean.includes('؛')) {
    return clean.split('؛').map((s, i, arr) => (i < arr.length - 1 ? s.trim() + '؛' : s.trim())).filter(Boolean);
  }
  return raw.length ? raw : [clean];
}

function safeCssColor(color, fallback = 'var(--accent)') {
  const val = String(color || '').trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(val)) return val;
  if (/^var\(--[a-zA-Z0-9_-]+\)$/.test(val)) return val;
  if (/^(?:rgb|hsl)a?\(\s*[\d.\s,%]+\)$/.test(val)) return val;
  return fallback;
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
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-ghost" type="button" style="padding:6px 11px;font-size:0.72rem;min-height:36px;" id="openMnemonicNoteBtn-${esc(qId)}">
            <span class="material-symbols-rounded" style="font-size:16px;color:var(--emerald-text);">auto_awesome</span>
            سرواژه‌ساز
          </button>
          <button class="btn btn-primary" type="button" style="padding:7px 13px;font-size:0.74rem;min-height:36px;" id="saveNoteBtn-${esc(qId)}">ذخیره یادداشت</button>
        </div>
      </div>
    </div>
  `;
}

function bindPersonalNoteBox(rootEl, qId, onSaved) {
  const btn = $(`#saveNoteBtn-${CSS.escape(qId)}`, rootEl);
  const input = $(`#noteInput-${CSS.escape(qId)}`, rootEl);
  const badge = $(`#noteSavedBadge-${CSS.escape(qId)}`, rootEl);
  const mnBtn = $(`#openMnemonicNoteBtn-${CSS.escape(qId)}`, rootEl);
  if (!btn || !input) return;

  mnBtn?.addEventListener('click', () => {
    if (typeof openMnemonicModal === 'function') {
      openMnemonicModal({
        questionId: qId,
        contextTitle: 'یادداشت سوال فعال'
      });
    }
  });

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
                <span class="mm-branch-dot" style="background:${safeCssColor(b.color)};"></span>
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
        <img src="/assets/visuals/lineart-mindmap.jpg" alt="تصویرسازی خطی مایندمپ بالینی مدومایند" referrerpolicy="no-referrer" data-hide-on-error="1" />
      </div>
    </div>

    <div class="search-bar-row">
      <input type="search" id="mmSearchInput" class="form-input" value="${esc(featureState.mmSearch)}" placeholder="جستجوی مایندمپ، درس یا الگوریتم بالینی (مثلاً گلوکوم، سپسیس، سکته)..." />
    </div>

    <div class="chip-scroll">
      <button class="filter-chip ${featureState.mmSubjectFilter === 'all' ? 'active' : ''}" data-mm-sub="all">همه (${faNum(list.length)})</button>
      ${state.subjects.filter(s => usedSubIds.has(s.id)).map(s => `
        <button class="filter-chip ${featureState.mmSubjectFilter === s.id ? 'active' : ''}" data-mm-sub="${esc(s.id)}">${esc(s.name)}</button>
      `).join('')}
    </div>

    <div id="mmListArea" class="cards-responsive-grid"></div>
  `;
  bindHideOnImageError(el);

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
  const reqId = ++capDetailReqId;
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
      if (reqId !== capDetailReqId || featureState.activeCapsuleId !== cap.id) return;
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
              ${renderInteractiveExplanationHtml(eq.id, eqSol.explanation, eqSol.explanationHighlights)}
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
        confirmLabel: 'حذف کپسول',
        danger: true,
        onConfirm: async () => {
          try {
            const res = await api(`/api/admin/capsules/${encodeURIComponent(cap.id)}`, { method: 'DELETE' });
            showToast(res.message || 'کپسول حذف شد.', 'success');
            featureState.activeCapsuleId = null;
            await loadFeaturesCatalog();
            renderCapsulesView();
          } catch (err) {
            showToast(err.message || 'خطا در حذف کپسول.', 'error');
          }
        }
      });
    });
    if (eq && eqSol) {
      const capExpBox = $('#capEmbeddedExpBox', el);
      if (capExpBox) {
        bindInteractiveExplanation(capExpBox, eq.id, (nextHl) => {
          if (featureState.capEmbeddedAnswer) featureState.capEmbeddedAnswer.explanationHighlights = nextHl;
        });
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
        <img src="/assets/visuals/lineart-capsule.jpg" alt="تصویرسازی خطی کپسول‌های یادگیری میکرومبحثی" referrerpolicy="no-referrer" data-hide-on-error="1" />
      </div>
    </div>

    <div class="search-bar-row">
      <input type="search" id="capSearchInput" class="form-input" value="${esc(featureState.capSearch)}" placeholder="جستجوی کپسول، concept_id، ریزمبحث یا درس (مثلاً نفروتیک، لیتیوم، هماتوری)..." />
    </div>

    <div class="chip-scroll">
      <button class="filter-chip ${featureState.capSubjectFilter === 'all' ? 'active' : ''}" data-cap-sub="all">همه کپسول‌ها (${faNum(list.length)})</button>
      ${state.subjects.filter(s => usedSubIds.has(s.id)).map(s => `
        <button class="filter-chip ${featureState.capSubjectFilter === s.id ? 'active' : ''}" data-cap-sub="${esc(s.id)}">${esc(s.name)}</button>
      `).join('')}
    </div>

    <div id="capListArea" class="cards-responsive-grid"></div>
  `;
  bindHideOnImageError(el);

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
          <button type="button" class="pick-chip ${b.subjectIds.includes(s.id) ? 'selected' : ''}" data-bsub="${esc(s.id)}">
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
  if (!el) return;
  if (!featureState.catalogLoaded) {
    el.innerHTML = typeof renderSkeletonGrid === 'function'
      ? renderSkeletonGrid(4)
      : `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال بارگذاری آزمون‌های مرحله‌ای...</p></div>`;
  }
  await loadFeaturesCatalog();
  const track = featureState.stageTrack;
  const stages = featureState.examStages?.[track] || [];
  if (!featureState.catalogLoaded && stages.length === 0) {
    el.innerHTML = `
      <div class="empty-state">
        <span class="material-symbols-rounded">error_outline</span>
        <p>خطا در دریافت برنامه آزمون‌های مرحله‌ای. اتصال اینترنت را بررسی کرده و دوباره تلاش کنید.</p>
        <button type="button" class="btn btn-primary" style="margin-top:12px;" id="stRetryBtn">تلاش مجدد</button>
      </div>
    `;
    $('#stRetryBtn', el)?.addEventListener('click', renderExamStagesView);
    return;
  }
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
        <img src="/assets/visuals/lineart-stages.jpg" alt="تصویرسازی خطی برنامه آزمون‌های مرحله‌ای" referrerpolicy="no-referrer" data-hide-on-error="1" />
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
  bindHideOnImageError(el);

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
    const wrongIds = Object.entries(g.answers || {}).filter(([, v]) => !v.isCorrect).map(([id]) => id);
    boxes.wrong = wrongIds.map(id => ({ id, subjectId: 'general', subtopic: 'تمرین مهمان', year: 'دوره ۵۴', stemPreview: `سوال ${id}` }));
    boxes.fsrs = [...boxes.wrong];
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
              ${esc(sub?.name || (item.subjectId === 'general' ? 'سایر دروس' : item.subjectId))} · ${esc(item.subtopic || '')} · ${esc(item.year || '')} ${item.hasNote ? '· 📝 یادداشت‌دار' : ''}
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
  const reqId = ++bmReqId;
  el.innerHTML = typeof renderSkeletonGrid === 'function'
    ? renderSkeletonGrid(4)
    : `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال دسته‌بندی مبحثی بوکمارک‌ها...</p></div>`;

  const savedMnemonics = window.ResiProMnemonic?.getSaved ? window.ResiProMnemonic.getSaved() : [];
  const isMnemonicsTab = featureState.bookmarksTab === 'mnemonics';

  let items = [];
  if (!isMnemonicsTab) {
    if (state.user) {
      try {
        const res = await api(`/api/bookmarks?filter=${featureState.bookmarksTab}`);
        if (reqId !== bmReqId) return;
        items = res.items || [];
      } catch (err) {
        if (reqId !== bmReqId) return;
        showToast(err.message, 'error');
      }
    } else {
      // حالت مهمان
      const g = state.guestProgress || {};
      if (featureState.bookmarksTab === 'bookmarks') {
        items = (g.bookmarks || []).map(id => ({
          id, subjectId: 'general', subtopic: 'نشان‌شده در حالت مهمان', year: 'دوره ۵۴',
          stemPreview: `سوال نشان‌شده (${id})`, personalNote: g.notes?.[id] || '', highlightCount: (g.expHighlights?.[id] || []).length
        }));
      } else {
        items = Object.entries(g.notes || {}).map(([id, note]) => ({
          id, subjectId: 'general', subtopic: 'یادداشت مهمان', year: 'دوره ۵۴',
          stemPreview: `سوال یادداشت‌دار (${id})`, personalNote: note, highlightCount: (g.expHighlights?.[id] || []).length
        }));
      }
    }
  }
  if (reqId !== bmReqId) return;
  featureState.bookmarksItems = items;

  el.innerHTML = `
    <div class="seg-tabs">
      <button type="button" class="seg-tab-btn ${featureState.bookmarksTab === 'bookmarks' ? 'active' : ''}" data-bm-tab="bookmarks">بوکمارک‌های من</button>
      <button type="button" class="seg-tab-btn ${featureState.bookmarksTab === 'notes' ? 'active' : ''}" data-bm-tab="notes">یادداشت‌ها و رمزگذاری‌ها</button>
      <button type="button" class="seg-tab-btn ${isMnemonicsTab ? 'active' : ''}" data-bm-tab="mnemonics">سرواژه‌های من (${faNum(savedMnemonics.length)})</button>
    </div>

    <div class="search-bar-row" style="margin-bottom:12px;">
      <input id="bmSearchInput" class="form-input" placeholder="${isMnemonicsTab ? 'جستجو در سرواژه، توضیح یا مراحل بالینی...' : 'جستجو در مبحث، متن سوال یا یادداشت شخصی...'}" value="${esc(featureState.bookmarksSearch)}" />
    </div>

    <div id="bmListArea"></div>
  `;

  function renderBookmarksListOnly() {
    const area = $('#bmListArea', el);
    if (!area) return;
    const currentMnemonics = window.ResiProMnemonic?.getSaved ? window.ResiProMnemonic.getSaved() : savedMnemonics;
    const qSearch = (featureState.bookmarksSearch || '').trim().toLowerCase();
    const filtered = qSearch
      ? items.filter(it =>
          (it.stemPreview || '').toLowerCase().includes(qSearch) ||
          (it.subtopic || '').toLowerCase().includes(qSearch) ||
          (it.personalNote || '').toLowerCase().includes(qSearch)
        )
      : items;

    const filteredMnemonics = qSearch
      ? currentMnemonics.filter(m =>
          (m.code || '').toLowerCase().includes(qSearch) ||
          (m.meaning || '').toLowerCase().includes(qSearch) ||
          (m.contextLabel || '').toLowerCase().includes(qSearch) ||
          (m.mapping || []).some(x => (x.item || '').toLowerCase().includes(qSearch))
        )
      : currentMnemonics;

    // گروه‌بندی هوشمند بر اساس درس -> مبحث
    const groups = new Map();
    for (const item of filtered) {
      const subName = state.subjects.find(s => s.id === item.subjectId)?.name || (item.subjectId === 'general' ? 'سایر دروس' : item.subjectId);
      const gKey = `${item.subjectId}::${item.subtopic}`;
      if (!groups.has(gKey)) {
        groups.set(gKey, { key: gKey, subjectId: item.subjectId, subjectName: subName, subtopic: item.subtopic, items: [] });
      }
      groups.get(gKey).items.push(item);
    }
    const groupList = Array.from(groups.values());

    area.innerHTML = isMnemonicsTab ? `
      <div style="display:flex;justify-content:flex-end;margin-bottom:12px;">
        <button type="button" class="btn btn-emerald" id="bmOpenMnemonicBtn" style="min-height:38px;padding:7px 14px;font-size:0.78rem;">
          <span class="material-symbols-rounded" style="font-size:18px;">auto_awesome</span>
          ساخت سرواژه جدید
        </button>
      </div>
      ${filteredMnemonics.length ? `
        <div class="mn-saved-list">
          ${filteredMnemonics.map(m => `
            <div class="mn-result-card">
              <div class="mn-card-top">
                <div class="mn-card-meta">
                  <span class="mn-style-label">${m.style === 'sentence' ? 'جمله یادآور' : m.style === 'phrase' ? 'عبارت ترکیبی' : 'سرواژه'}</span>
                  ${m.contextLabel ? `<span>·</span><span>${esc(m.contextLabel)}</span>` : ''}
                </div>
                <button type="button" class="mn-delete-btn" data-bm-del-mn="${esc(m.id)}" aria-label="حذف">
                  <span class="material-symbols-rounded" style="font-size:17px;">delete_outline</span>
                </button>
              </div>
              <div class="mn-code-showcase selectable-text">${esc(m.code)}</div>
              <p class="mn-meaning selectable-text">${esc(m.meaning || '')}</p>
              <div class="mn-mapping-strip">
                ${(m.mapping || []).map((mp, idx) => `
                  <div class="mn-map-item">
                    <span class="mn-map-idx tabular-nums">${faNum(idx + 1)}</span>
                    <span class="mn-map-token">${esc(mp.token)}</span>
                    <span class="mn-map-arrow" aria-hidden="true">←</span>
                    <span class="mn-map-step">${esc(mp.item)}</span>
                  </div>
                `).join('')}
              </div>
              <div class="mn-card-actions">
                <button type="button" class="mn-act-btn" data-bm-copy-mn="${esc(m.id)}">
                  <span class="material-symbols-rounded" style="font-size:16px;">content_copy</span>
                  <span>کپی متن</span>
                </button>
              </div>
            </div>
          `).join('')}
        </div>
      ` : `
        <div class="empty-state">
          <span class="material-symbols-rounded">auto_awesome</span>
          <p>هنوز سرواژه یا جمله یادآوری ذخیره نکرده‌اید. روی «ساخت سرواژه جدید» بزنید تا مراحل بالینی را با هوش مصنوعی رمزگذاری کنید.</p>
        </div>
      `}
    ` : groupList.length ? groupList.map(g => `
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
              <div style="margin-top:6px;padding:7px 10px;border-radius:10px;background:var(--accent-soft);font-size:0.74rem;color:var(--accent);line-height:1.6;white-space:pre-line;">
                ${esc(it.personalNote)}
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
    `;

    $('#bmOpenMnemonicBtn', area)?.addEventListener('click', () => {
      if (typeof openMnemonicModal === 'function') openMnemonicModal();
    });
    $$('[data-bm-del-mn]', area).forEach(btn => btn.addEventListener('click', () => {
      window.ResiProMnemonic?.removeSaved(btn.dataset.bmDelMn);
    }));
    $$('[data-bm-copy-mn]', area).forEach(btn => btn.addEventListener('click', async () => {
      const found = currentMnemonics.find(x => x.id === btn.dataset.bmCopyMn);
      if (!found || !window.ResiProMnemonic?.formatText) return;
      try {
        await navigator.clipboard.writeText(window.ResiProMnemonic.formatText(found));
        showToast('متن سرواژه کپی شد.', 'success');
      } catch {
        showToast('کپی خودکار انجام نشد.', 'error');
      }
    }));
    $$('[data-bm-run-group]', area).forEach(btn => btn.addEventListener('click', () => {
      const grp = groups.get(btn.dataset.bmRunGroup);
      if (!grp) return;
      launchQuizFromServer({
        mode: 'study',
        source: 'batch',
        questionIds: grp.items.map(x => x.id),
        title: `مرور ${grp.subjectName} — ${grp.subtopic}`
      });
    }));
    $$('[data-bm-open-q]', area).forEach(btn => btn.addEventListener('click', () => {
      launchQuizFromServer({ mode: 'study', source: 'single', questionId: btn.dataset.bmOpenQ, title: 'مرور تست نشان‌شده' });
    }));
  }

  renderBookmarksListOnly();

  $$('[data-bm-tab]', el).forEach(btn => btn.addEventListener('click', () => {
    featureState.bookmarksTab = btn.dataset.bmTab;
    renderBookmarksView();
  }));
  $('#bmSearchInput', el)?.addEventListener('input', (e) => {
    featureState.bookmarksSearch = e.target.value;
    renderBookmarksListOnly();
  });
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
            const tests = Number(d.testsCount || 0);
            const hStyle = tests > 0
              ? `height:${Math.max(4, Math.round((tests / maxTests) * 100))}%;`
              : 'height:2px;min-height:2px;opacity:0.35;';
            const shortDate = String(d.date || '').slice(5);
            return `
              <div class="bar-col">
                <span class="bar-val">${faNum(tests)}</span>
                <div class="bar-fill" style="${hStyle}"></div>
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
    el.innerHTML = `
      <div class="empty-state">
        <span class="material-symbols-rounded">error_outline</span>
        <p>${esc(err.message || 'خطا در دریافت گزارش دستیار مطالعه هوشمند.')}</p>
        <button type="button" class="btn btn-primary" style="margin-top:12px;" id="astRetryBtn">تلاش مجدد</button>
      </div>
    `;
    $('#astRetryBtn', el)?.addEventListener('click', renderStudyAssistantView);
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
  const cx = 190, cy = 122, maxR = 68;
  const pts = radarDims.map((d, i) => {
    const angle = (-Math.PI / 2) + (i * 2 * Math.PI) / radarDims.length;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const r = Math.max(10, (Math.min(100, d.value || 0) / 100) * maxR);
    const labelDistX = Math.abs(cosA) > 0.3 ? maxR + 18 : 0;
    const labelDistY = Math.abs(sinA) > 0.8 ? maxR + 20 : maxR + 10;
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
        <img src="/assets/visuals/lineart-assistant.jpg" alt="تصویرسازی خطی دستیار هوشمند تحلیل عملکرد پزشکی" referrerpolicy="no-referrer" data-hide-on-error="1" />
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
          <svg viewBox="0 0 380 248" direction="ltr" style="width:100%;max-width:400px;height:auto;" role="img" aria-label="نمودار راداری ۶ شاخص اصلی آمادگی آزمون">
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

  bindHideOnImageError(el);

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
  revealed: {},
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
          <input type="text" dir="ltr" class="form-input" id="capGenConceptInput" value="${esc(cf.conceptId)}" placeholder="مثلاً INT-NEPH-001" />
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
    } catch (err) {
      el.innerHTML = `
        <div class="empty-state">
          <span class="material-symbols-rounded">error_outline</span>
          <p>${esc(err.message || 'خطا در بررسی وضعیت سرویس هوش مصنوعی. اتصال اینترنت را بررسی کنید.')}</p>
          <button type="button" class="btn btn-primary" style="margin-top:12px;" id="aiStatusRetryBtn">تلاش مجدد</button>
        </div>
      `;
      $('#aiStatusRetryBtn', el)?.addEventListener('click', () => {
        aiGenState.status = null;
        renderAiGeneratorView();
      });
      return;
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
  aiGenState.count = Math.max(1, Math.min(maxCount, Number(aiGenState.count) || 1));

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
          const wasRevealed = Boolean(aiGenState.revealed?.[qIdx]);
          const answered = picked !== undefined;
          const showExplanation = answered || wasRevealed;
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

              <div class="selectable-text" style="font-size:0.9rem;font-weight:700;line-height:1.85;margin-bottom:12px;">${esc(q.stem)}</div>

              <div style="display:grid;gap:8px;margin-bottom:10px;">
                ${(q.options || []).map((opt, oi) => {
                  let cls = 'option-btn';
                  if (showExplanation) {
                    if (oi === q.correctIndex) cls += ' correct';
                    else if (answered && oi === picked && picked !== q.correctIndex) cls += ' wrong';
                  }
                  return `
                    <button type="button" class="${cls}" data-ai-opt="${qIdx}:${oi}" ${showExplanation ? 'disabled' : ''}>
                      <span class="opt-letter">${optLetters[oi] || (oi + 1)}</span>
                      <span class="opt-text">${esc(opt)}</span>
                    </button>
                  `;
                }).join('')}
              </div>

              ${showExplanation ? `
                <div class="selectable-text" style="padding:12px;border-radius:12px;background:var(--bg-surface-2);border:1px solid var(--border-subtle);display:grid;gap:8px;font-size:0.8rem;line-height:1.8;">
                  <div style="font-weight:900;color:${wasRevealed && !answered ? 'var(--accent)' : (picked === q.correctIndex ? 'var(--emerald-text)' : 'var(--rose-text)')};">
                    ${wasRevealed && !answered
                      ? `پاسخ صحیح گزینه ${optLetters[q.correctIndex]} است (مشاهده پاسخنامه).`
                      : (picked === q.correctIndex ? 'پاسخ صحیح!' : `پاسخ صحیح گزینه ${optLetters[q.correctIndex]} است.`)}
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
    aiGenState.count = Math.max(1, Math.min(maxCount, Number(e.target.value) || 3));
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
    aiGenState.revealed = {};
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
      if (!aiGenState.revealed) aiGenState.revealed = {};
      aiGenState.revealed[qIdx] = true;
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

// ================= درختواره سرفصل دوره ۵۴ (Taxonomy Tree + High-Yield + Cross-Links) =================
const SYLLABUS_CACHE_KEY = 'resipro_syllabus_cycle54_v1';
const SYLLABUS_STATS_CACHE_KEY = 'resipro_syllabus_stats_v1';

const syllabusState = {
  index: null,
  loading: false,
  error: null,
  stats: null,
  mode: 'tree', // 'tree' | 'high-yield'
  selectedSubjectCode: 'INT',
  expandedChapters: new Set(['INT::PULM']),
  searchQuery: '',
  weightFilter: 'all', // 'all' | 'high' | 'medium' | 'low'
  highlightedConceptId: null
};

let _syllabusLoadPromise = null;

async function ensureSyllabusLoaded({ refreshStats = false } = {}) {
  if (_syllabusLoadPromise && !refreshStats) return _syllabusLoadPromise;
  const run = async () => {
    const engine = window.ResiProSyllabus;
    if (!engine) throw new Error('ماژول درختواره سرفصل بارگذاری نشده است.');

    if (!syllabusState.index) {
      let raw = null;
      try {
        const res = await fetch(engine.SYLLABUS_ASSET_URL, { cache: 'default' });
        if (res.ok) {
          raw = await res.json();
          try { localStorage.setItem(SYLLABUS_CACHE_KEY, JSON.stringify(raw)); } catch {}
        }
      } catch {}

      if (!raw) {
        try {
          const cached = localStorage.getItem(SYLLABUS_CACHE_KEY);
          if (cached) raw = JSON.parse(cached);
        } catch {}
      }

      if (!raw) throw new Error('فایل سرفصل دوره ۵۴ در دسترس نیست (آفلاین).');
      syllabusState.index = engine.createSyllabusIndex(raw);
      const firstSubj = syllabusState.index.subjects[0];
      if (firstSubj) {
        syllabusState.selectedSubjectCode = firstSubj.subject_code;
        if (firstSubj.chapters[0]) {
          syllabusState.expandedChapters.add(`${firstSubj.subject_code}::${firstSubj.chapters[0].chapter_code}`);
        }
      }
    }

    if (!syllabusState.stats || refreshStats) {
      try {
        const statsData = await api('/api/syllabus/stats');
        syllabusState.stats = statsData;
        try { localStorage.setItem(SYLLABUS_STATS_CACHE_KEY, JSON.stringify(statsData)); } catch {}
      } catch {
        if (!syllabusState.stats) {
          try {
            const cachedStats = localStorage.getItem(SYLLABUS_STATS_CACHE_KEY);
            if (cachedStats) syllabusState.stats = JSON.parse(cachedStats);
          } catch {}
        }
      }
    }

    return syllabusState.index;
  };
  const promise = run().finally(() => {
    if (_syllabusLoadPromise === promise) _syllabusLoadPromise = null;
  });
  _syllabusLoadPromise = promise;
  return promise;
}

function getConceptLiveMetrics(concept) {
  const st = syllabusState.stats?.byConcept?.[concept.concept_id];
  if (st) return st;
  const fallback = window.ResiProSyllabus.computeConceptPriority(concept, []);
  return {
    questionCount: 0,
    lessonCount: 0,
    capsuleCount: 0,
    priorityScore: fallback.score,
    rawFormulaScore: 0,
    usedFallback: true,
    priorityTier: fallback.priorityTier,
    yearCounts: fallback.counts,
    masteryPct: 0,
    attempts: 0,
    correctCount: 0
  };
}

function formatWeightBadgeFa(hint) {
  if (hint === 'high') return { label: 'پرتکرار', cls: 'tone-rose' };
  if (hint === 'medium') return { label: 'متوسط', cls: 'tone-amber' };
  return { label: 'پایه', cls: 'tone-slate' };
}

function formatDecimalFa(num) {
  const rounded = Math.round(Number(num || 0) * 10) / 10;
  return faNum(rounded.toFixed(rounded % 1 === 0 ? 0 : 1));
}

function renderConceptCardHtml(concept, { showBreadcrumb = false, matchedAlias = null } = {}) {
  const idx = syllabusState.index;
  const m = getConceptLiveMetrics(concept);
  const wMeta = formatWeightBadgeFa(concept.exam_weight_hint);
  const isHighlighted = syllabusState.highlightedConceptId === concept.concept_id;
  const crossHtml = (concept.cross_links || []).map((targetId) => {
    const target = idx.conceptMap.get(targetId);
    if (!target) return '';
    return `
      <button type="button" class="syl-cross-chip" data-jump-concept="${esc(targetId)}" title="${esc(target.subject_fa)} — ${esc(target.title_fa)}">
        <span class="syl-cross-code">${esc(targetId)}</span>
        <span class="syl-cross-name">${esc(target.title_fa)}</span>
      </button>
    `;
  }).join('');

  return `
    <article id="concept-card-${esc(concept.concept_id)}" class="syl-concept-card ${isHighlighted ? 'is-highlighted' : ''}" data-concept-card="${esc(concept.concept_id)}">
      <div class="syl-concept-head">
        <div class="syl-concept-id-row">
          <code class="syl-concept-code">${esc(concept.concept_id)}</code>
          <span class="syl-weight-tag ${wMeta.cls}">${wMeta.label}</span>
          <span class="syl-priority-tag ${m.priorityTier === 'high' ? 'is-hot' : ''}" title="${m.usedFallback ? 'تخمین اولیه از وزن سرفصل دوره ۵۴' : 'امتیاز وزنی سنوات ۱۳۹۱ تا ۱۴۰۵'}">
            اولویت ${formatDecimalFa(m.priorityScore)}${m.usedFallback ? ' (تخمین)' : ''}
          </span>
        </div>
        <div class="syl-concept-actions">
          <button type="button" class="syl-action-btn" data-open-concept="${esc(concept.concept_id)}">جزئیات</button>
          <button type="button" class="syl-action-btn primary" data-quiz-concept="${esc(concept.concept_id)}" ${m.questionCount === 0 ? 'disabled title="هنوز سوال تاییدشده‌ای به این کد متصل نشده است"' : ''}>
            تست (${faNum(m.questionCount)})
          </button>
        </div>
      </div>

      ${showBreadcrumb ? `
        <div class="syl-breadcrumb">
          <span>${esc(concept.subject_fa)}</span>
          <span aria-hidden="true">←</span>
          <span>${esc(concept.chapter_fa)}</span>
        </div>
      ` : ''}

      <h4 class="syl-concept-title">${esc(concept.title_fa)}</h4>
      ${concept.title_en ? `<div class="syl-concept-en" dir="ltr">${esc(concept.title_en)}</div>` : ''}

      ${matchedAlias ? `
        <div class="syl-alias-hit">تطابق کلیدواژه: <strong>${esc(matchedAlias)}</strong></div>
      ` : ''}

      <div class="syl-metrics-strip tabular-nums">
        <span>${faNum(m.questionCount)} تست</span>
        <span class="syl-dot" aria-hidden="true">·</span>
        <span>${faNum(m.lessonCount + m.capsuleCount)} درسنامه/کپسول</span>
        <span class="syl-dot" aria-hidden="true">·</span>
        <span class="${m.attempts > 0 && m.masteryPct >= 75 ? 'syl-mastery-good' : ''}">
          تسلط: ${m.attempts > 0 ? `${faNum(m.masteryPct)}٪ (${faNum(m.correctCount)}/${faNum(m.attempts)})` : 'شروع‌نشده'}
        </span>
      </div>

      ${m.attempts > 0 ? `
        <div class="syl-mastery-bar" aria-label="درصد تسلط">
          <span style="width:${Math.min(100, Math.max(4, m.masteryPct))}%"></span>
        </div>
      ` : ''}

      ${crossHtml ? `
        <div class="syl-cross-row">
          <span class="syl-cross-lbl">پیوندهای افتراقی:</span>
          <div class="syl-cross-list">${crossHtml}</div>
        </div>
      ` : ''}
    </article>
  `;
}

function renderSyllabusResultsOnly() {
  const host = $('#syllabusResultsHost');
  const idx = syllabusState.index;
  if (!host || !idx) return;

  const q = syllabusState.searchQuery.trim();
  const weightFilter = syllabusState.weightFilter;

  if (q.length > 0) {
    const matches = window.ResiProSyllabus.searchSyllabus(idx, q, {
      weightHint: weightFilter === 'all' ? '' : weightFilter,
      limit: 80
    });
    if (matches.length === 0) {
      host.innerHTML = `
        <div class="empty-state">
          <span class="material-symbols-rounded">search_off</span>
          <p>میکرومبحثی با کلیدواژه «${esc(q)}» یافت نشد. می‌توانید کد مبحث (مثلاً INT-PULM-001) یا نام انگلیسی/فارسی را جستجو کنید.</p>
        </div>
      `;
    } else {
      host.innerHTML = `
        <div class="syl-results-meta tabular-nums">
          نمایش <strong>${faNum(matches.length)}</strong> میکرومبحث منطبق با «${esc(q)}» در کل ۱۹ درس دوره ۵۴
        </div>
        <div class="syl-concept-stack">
          ${matches.map((m) => renderConceptCardHtml(m.concept, { showBreadcrumb: true, matchedAlias: m.matchedAlias })).join('')}
        </div>
      `;
    }
    bindSyllabusResultEvents(host);
    return;
  }

  if (syllabusState.mode === 'high-yield') {
    let list = idx.concepts.slice();
    if (weightFilter !== 'all') {
      list = list.filter((c) => c.exam_weight_hint === weightFilter);
    }
    list.sort((a, b) => {
      const ma = getConceptLiveMetrics(a);
      const mb = getConceptLiveMetrics(b);
      if (mb.priorityScore !== ma.priorityScore) return mb.priorityScore - ma.priorityScore;
      if (mb.questionCount !== ma.questionCount) return mb.questionCount - ma.questionCount;
      const wMap = { high: 3, medium: 2, low: 1 };
      return (wMap[mb.weightHint] || 0) - (wMap[ma.weightHint] || 0);
    });
    const topList = list.slice(0, 80);
    host.innerHTML = `
      <div class="syl-formula-banner">
        <strong>موتور اولویت‌بندی High-Yield دوره ۵۴:</strong>
        <span>امتیاز هر مبحث بر اساس فراوانی سنوات ۱۴۰۱–۱۴۰۵ (ضریب ۳)، ۱۳۹۶–۱۴۰۰ (ضریب ۱.۵) و ۱۳۹۱–۱۳۹۵ (ضریب ۰.۵) محاسبه شده و در نبود سابقه تست از وزن رسمی سرفصل (<code>exam_weight_hint</code>) استفاده می‌شود.</span>
      </div>
      <div class="syl-concept-stack">
        ${topList.map((c) => renderConceptCardHtml(c, { showBreadcrumb: true })).join('')}
      </div>
    `;
    bindSyllabusResultEvents(host);
    return;
  }

  // حالت درختواره ۳ سطحی: ۱۹ درس ← ۱۱۰ فصل ← ۴۶۷ میکرومبحث
  const activeSubj = idx.subjectMap.get(syllabusState.selectedSubjectCode) || idx.subjects[0];
  const subjButtonsHtml = idx.subjects.map((s) => {
    const qTotal = s.chapters.reduce((sum, ch) => sum + ch.concepts.reduce((cSum, c) => cSum + getConceptLiveMetrics(c).questionCount, 0), 0);
    const isAct = s.subject_code === activeSubj.subject_code;
    return `
      <button type="button" class="syl-subj-tab ${isAct ? 'active' : ''}" data-syl-subj="${esc(s.subject_code)}">
        <span class="syl-subj-code">${esc(s.subject_code)}</span>
        <span class="syl-subj-name">${esc(s.subject_fa)}</span>
        <span class="syl-subj-count tabular-nums">${faNum(s.conceptCount)} مبحث${qTotal > 0 ? ` · ${faNum(qTotal)} تست` : ''}</span>
      </button>
    `;
  }).join('');

  const chaptersHtml = activeSubj.chapters.map((ch) => {
    const filteredConcepts = weightFilter === 'all'
      ? ch.concepts
      : ch.concepts.filter((c) => c.exam_weight_hint === weightFilter);
    if (filteredConcepts.length === 0) return '';
    const chKey = `${activeSubj.subject_code}::${ch.chapter_code}`;
    const isOpen = syllabusState.expandedChapters.has(chKey);
    const chQuestions = filteredConcepts.reduce((acc, c) => acc + getConceptLiveMetrics(c).questionCount, 0);

    return `
      <div class="syl-chapter-box ${isOpen ? 'open' : ''}">
        <button type="button" class="syl-chapter-head" data-syl-chapter="${esc(chKey)}" aria-expanded="${isOpen ? 'true' : 'false'}">
          <div class="syl-chapter-titles">
            <div class="syl-chapter-code-row">
              <code class="syl-chapter-code">${esc(activeSubj.subject_code)}-${esc(ch.chapter_code)}</code>
              <span class="syl-chapter-meta tabular-nums">${faNum(filteredConcepts.length)} میکرومبحث · ${faNum(chQuestions)} تست</span>
            </div>
            <h3 class="syl-chapter-fa">${esc(ch.title_fa)}</h3>
            ${ch.title_en ? `<div class="syl-chapter-en" dir="ltr">${esc(ch.title_en)}</div>` : ''}
          </div>
          <span class="material-symbols-rounded syl-chapter-chev">${isOpen ? 'expand_less' : 'expand_more'}</span>
        </button>
        ${isOpen ? `
          <div class="syl-chapter-body">
            ${filteredConcepts.map((c) => renderConceptCardHtml(c)).join('')}
          </div>
        ` : ''}
      </div>
    `;
  }).filter(Boolean).join('');

  host.innerHTML = `
    <div class="syl-subjects-strip" role="tablist" aria-label="۱۹ درس قفل‌شده دوره ۵۴">
      ${subjButtonsHtml}
    </div>

    <div class="syl-subject-banner">
      <div>
        <div class="syl-subject-banner-top">
          <code class="syl-concept-code">${esc(activeSubj.subject_code)}</code>
          <h3>${esc(activeSubj.subject_fa)}</h3>
          <span class="syl-chapter-meta tabular-nums">${faNum(activeSubj.chapterCount)} فصل · ${faNum(activeSubj.conceptCount)} میکرومبحث</span>
        </div>
        ${activeSubj.official_source ? `<p class="syl-official-src"><strong>منبع رسمی دوره ۵۴:</strong> ${esc(activeSubj.official_source)}</p>` : ''}
      </div>
      <div class="syl-expand-controls">
        <button type="button" class="syl-action-btn" id="sylExpandAllCh">باز کردن همه فصول</button>
        <button type="button" class="syl-action-btn" id="sylCollapseAllCh">بستن همه</button>
      </div>
    </div>

    <div class="syl-chapters-list">
      ${chaptersHtml || `<div class="empty-state"><p>در این فیلتر اهمیتی میکرومبحثی برای درس ${esc(activeSubj.subject_fa)} وجود ندارد.</p></div>`}
    </div>
  `;

  $$('[data-syl-subj]', host).forEach((btn) => btn.addEventListener('click', () => {
    syllabusState.selectedSubjectCode = btn.dataset.sylSubj;
    const subj = idx.subjectMap.get(syllabusState.selectedSubjectCode);
    if (subj && subj.chapters[0]) {
      const firstKey = `${subj.subject_code}::${subj.chapters[0].chapter_code}`;
      if (!Array.from(syllabusState.expandedChapters).some((k) => k.startsWith(`${subj.subject_code}::`))) {
        syllabusState.expandedChapters.add(firstKey);
      }
    }
    renderSyllabusResultsOnly();
  }));

  $$('[data-syl-chapter]', host).forEach((btn) => btn.addEventListener('click', () => {
    const key = btn.dataset.sylChapter;
    if (syllabusState.expandedChapters.has(key)) syllabusState.expandedChapters.delete(key);
    else syllabusState.expandedChapters.add(key);
    renderSyllabusResultsOnly();
  }));

  $('#sylExpandAllCh')?.addEventListener('click', () => {
    activeSubj.chapters.forEach((ch) => syllabusState.expandedChapters.add(`${activeSubj.subject_code}::${ch.chapter_code}`));
    renderSyllabusResultsOnly();
  });
  $('#sylCollapseAllCh')?.addEventListener('click', () => {
    activeSubj.chapters.forEach((ch) => syllabusState.expandedChapters.delete(`${activeSubj.subject_code}::${ch.chapter_code}`));
    renderSyllabusResultsOnly();
  });

  bindSyllabusResultEvents(host);
}

function bindSyllabusResultEvents(root) {
  $$('[data-open-concept]', root).forEach((btn) => {
    btn.addEventListener('click', () => openSyllabusConceptSheet(btn.dataset.openConcept));
  });
  $$('[data-quiz-concept]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.dataset.quizConcept;
      const concept = syllabusState.index?.conceptMap.get(cid);
      launchQuizFromServer({
        mode: 'study',
        source: 'concept',
        conceptId: cid,
        count: 20,
        title: concept ? `تست‌های ${concept.title_fa} (${cid})` : `تست‌های ${cid}`
      });
    });
  });
  $$('[data-jump-concept]', root).forEach((btn) => {
    btn.addEventListener('click', () => jumpToSyllabusConcept(btn.dataset.jumpConcept, { openSheet: false }));
  });
}

function jumpToSyllabusConcept(targetConceptId, { openSheet = false } = {}) {
  const idx = syllabusState.index;
  if (!idx) return;
  const cid = String(targetConceptId || '').trim().toUpperCase();
  const target = idx.conceptMap.get(cid);
  if (!target) {
    showToast('شناسه مقصد در سرفصل دوره ۵۴ یافت نشد.', 'error');
    return;
  }

  syllabusState.mode = 'tree';
  syllabusState.searchQuery = '';
  syllabusState.weightFilter = 'all';
  syllabusState.selectedSubjectCode = target.subject_code;
  syllabusState.expandedChapters.add(`${target.subject_code}::${target.chapter_code}`);
  syllabusState.highlightedConceptId = cid;

  if (state.currentView !== 'syllabus') {
    navigate('syllabus');
  } else {
    const searchEl = $('#syllabusSearchInput');
    if (searchEl) searchEl.value = '';
    $$('[data-syl-mode]').forEach((b) => b.classList.toggle('active', b.dataset.sylMode === 'tree'));
    $$('[data-syl-weight]').forEach((b) => b.classList.toggle('active', b.dataset.sylWeight === 'all'));
    renderSyllabusResultsOnly();
  }

  requestAnimationFrame(() => {
    const card = document.getElementById(`concept-card-${cid}`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  showToast(`انتقال به ${target.subject_fa}: ${target.title_fa} (${cid})`, 'success');
  if (openSheet) {
    openSyllabusConceptSheet(cid);
  }
}

async function openSyllabusConceptSheet(conceptId) {
  const reqId = ++syllabusConceptReqId;
  await ensureSyllabusLoaded();
  if (reqId !== syllabusConceptReqId) return;
  const cid = String(conceptId || '').trim().toUpperCase();
  const localConcept = syllabusState.index?.conceptMap.get(cid);
  if (!localConcept) return;

  openSheet(`${localConcept.title_fa} (${cid})`, `
    <div class="empty-state" style="padding:28px 12px;">
      <span class="material-symbols-rounded">sync</span>
      <p>در حال بارگذاری منابع و سوالات متصل به ${esc(cid)}...</p>
    </div>
  `);

  let detail = null;
  try {
    detail = await api(`/api/syllabus/concept/${encodeURIComponent(cid)}`);
  } catch {
    const fallbackPrio = window.ResiProSyllabus.computeConceptPriority(localConcept, []);
    detail = {
      concept: localConcept,
      priority: fallbackPrio,
      crossLinks: (localConcept.cross_links || []).map((t) => syllabusState.index.conceptMap.get(t)).filter(Boolean),
      userProgress: { attempts: 0, correctCount: 0, masteryPct: 0 },
      questions: [],
      lessons: [],
      capsules: []
    };
  }
  const sheetOverlay = $('#sheetOverlay');
  if (reqId !== syllabusConceptReqId || !sheetOverlay || sheetOverlay.classList.contains('hidden')) return;

  const c = detail.concept;
  const pr = detail.priority;
  const up = detail.userProgress;
  const wMeta = formatWeightBadgeFa(c.exam_weight_hint);

  openSheet(`${c.title_fa}`, `
    <div class="syl-sheet-body">
      <div class="syl-sheet-meta">
        <code class="syl-concept-code">${esc(c.concept_id)}</code>
        <span class="syl-weight-tag ${wMeta.cls}">${wMeta.label}</span>
        <span class="syl-priority-tag ${pr.priorityTier === 'high' ? 'is-hot' : ''}">
          امتیاز High-Yield: ${formatDecimalFa(pr.score)}
        </span>
      </div>

      <div class="syl-breadcrumb" style="margin-bottom:6px;">
        <span>${esc(c.subject_fa)}</span>
        <span aria-hidden="true">←</span>
        <span>${esc(c.chapter_fa)}</span>
      </div>
      ${c.title_en ? `<div class="syl-concept-en" dir="ltr" style="margin-bottom:10px;">${esc(c.title_en)}</div>` : ''}
      ${c.official_source ? `<p class="syl-official-src" style="margin-bottom:12px;"><strong>منبع رسمی:</strong> ${esc(c.official_source)}</p>` : ''}

      <div class="syl-sheet-kpi-grid tabular-nums">
        <div class="syl-sheet-kpi">
          <span>تست‌های متصل</span>
          <strong>${faNum(detail.questions.length)}</strong>
        </div>
        <div class="syl-sheet-kpi">
          <span>درسنامه / کپسول</span>
          <strong>${faNum(detail.lessons.length + detail.capsules.length)}</strong>
        </div>
        <div class="syl-sheet-kpi">
          <span>درصد تسلط شما</span>
          <strong>${up.attempts > 0 ? `${faNum(up.masteryPct)}٪` : '—'}</strong>
        </div>
      </div>

      <div class="syl-formula-mini tabular-nums">
        ${pr.usedFallback
          ? `برآورد اولویت بر پایه وزن رسمی سرفصل دوره ۵۴ (${wMeta.label} = ${formatDecimalFa(pr.score)})`
          : `فراوانی سنوات: ۱۴۰۱-۱۴۰۵ (${faNum(pr.counts.recent1401_1405)}×۳) + ۱۳۹۶-۱۴۰۰ (${faNum(pr.counts.mid1396_1400)}×۱.۵) + ۱۳۹۱-۱۳۹۵ (${faNum(pr.counts.old1391_1395)}×۰.۵)`}
      </div>

      ${c.aliases?.length ? `
        <div class="syl-sheet-section">
          <div class="syl-sheet-sec-title">کلیدواژه‌های بالینی (Aliases)</div>
          <div class="syl-aliases-wrap">
            ${c.aliases.map((al) => `<span class="syl-alias-tag">${esc(al)}</span>`).join('')}
          </div>
        </div>
      ` : ''}

      ${detail.crossLinks?.length ? `
        <div class="syl-sheet-section">
          <div class="syl-sheet-sec-title">پیوندهای افتراقی در سایر دروس (Cross-Links)</div>
          <div class="syl-cross-list">
            ${detail.crossLinks.map((cl) => `
              <button type="button" class="syl-cross-chip" data-sheet-jump="${esc(cl.concept_id)}">
                <span class="syl-cross-code">${esc(cl.concept_id)}</span>
                <span class="syl-cross-name">${esc(cl.subject_fa)}: ${esc(cl.title_fa)}</span>
              </button>
            `).join('')}
          </div>
        </div>
      ` : ''}

      ${detail.lessons?.length ? `
        <div class="syl-sheet-section">
          <div class="syl-sheet-sec-title">درسنامه‌های متصل (${faNum(detail.lessons.length)})</div>
          <div class="syl-linked-list">
            ${detail.lessons.map((l) => `
              <button type="button" class="syl-linked-row" data-sheet-open-lesson="${esc(l.id)}">
                <span>${esc(l.title)}</span>
                <span class="syl-linked-sub">${faNum(l.readMinutes)} دقیقه</span>
              </button>
            `).join('')}
          </div>
        </div>
      ` : ''}

      ${detail.questions?.length ? `
        <div class="syl-sheet-section">
          <div class="syl-sheet-sec-title">نمونه سوالات متصل (${faNum(detail.questions.length)})</div>
          <div class="syl-linked-list">
            ${detail.questions.slice(0, 6).map((q) => `
              <div class="syl-linked-q">
                <div class="syl-linked-q-head">
                  <span>${esc(q.year)}</span>
                  <span>اطمینان تگ: ${faNum(Math.round((q.mappingConfidence || 0) * 100))}٪</span>
                </div>
                <p>${esc(q.stemPreview)}</p>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;">
        <button type="button" class="btn btn-primary" style="flex:1;min-width:190px;" id="sylSheetStartQuiz" ${detail.questions.length === 0 ? 'disabled' : ''}>
          شروع تست‌های این میکرومبحث (${faNum(detail.questions.length)})
        </button>
        ${state.user?.isAdmin ? `
          <button type="button" class="btn btn-emerald" style="flex:1;min-width:190px;" id="sylSheetGenLesson">
            <span class="material-symbols-rounded" style="font-size:17px;">auto_awesome</span>
            تولید درسنامه با AI برای این مبحث
          </button>
        ` : ''}
      </div>
    </div>
  `);

  $$('[data-sheet-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      jumpToSyllabusConcept(btn.dataset.sheetJump, { openSheet: true });
    });
  });

  $$('[data-sheet-open-lesson]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lessonId = btn.dataset.sheetOpenLesson;
      closeSheet();
      if (typeof openLessonDetail === 'function') {
        openLessonDetail(lessonId);
      } else {
        state.selectedLessonId = lessonId;
        navigate('lesson-reader');
      }
    });
  });

  $('#sylSheetStartQuiz')?.addEventListener('click', () => {
    closeSheet();
    launchQuizFromServer({
      mode: 'study',
      source: 'concept',
      conceptId: c.concept_id,
      count: Math.min(25, Math.max(5, detail.questions.length)),
      title: `تست‌های ${c.title_fa} (${c.concept_id})`
    });
  });

  $('#sylSheetGenLesson')?.addEventListener('click', () => {
    closeSheet();
    openAdminAiLessonStudioForConcept(c.concept_id);
  });
}

async function renderSyllabusView() {
  const container = $('#view-syllabus');
  if (!container) return;

  if (!syllabusState.index) {
    container.innerHTML = `
      <div class="empty-state">
        <span class="material-symbols-rounded">sync</span>
        <p>در حال بارگذاری درختواره سرفصل دوره ۵۴ (۱۹ درس · ۱۱۰ فصل · ۴۶۷ میکرومبحث)...</p>
      </div>
    `;
  }

  try {
    await ensureSyllabusLoaded({ refreshStats: !syllabusState.stats });
  } catch (err) {
    container.innerHTML = `
      <div class="empty-state">
        <span class="material-symbols-rounded">error_outline</span>
        <p>${esc(err.message || 'خطا در بارگذاری درختواره سرفصل.')}</p>
      </div>
    `;
    return;
  }

  const idx = syllabusState.index;
  const totals = syllabusState.stats?.totals || {
    ...idx.totals,
    conceptsWithQuestions: 0,
    masteredConcepts: 0,
    totalPublishedQuestions: state.bankStats?.totalQuestions || 0
  };

  container.innerHTML = `
    <div class="syl-hero-panel">
      <div class="syl-hero-top">
        <div>
          <h2 class="syl-hero-title">درختواره استاندارد سرفصل دوره ۵۴</h2>
          <p class="syl-hero-sub">منبع حقیقت واحد (نسخه ${esc(idx.schema_version)}) با جستجوی آنی کلیدواژه‌های فارسی/انگلیسی، پیوندهای افتراقی و اولویت‌بندی High-Yield</p>
        </div>
        <button type="button" class="syl-action-btn" id="sylRefreshStatsBtn">بروزرسانی آمار</button>
      </div>

      <div class="syl-kpi-bar tabular-nums">
        <div class="syl-kpi-cell"><span>دروس قفل‌شده</span><strong>${faNum(idx.totals.subjects)}</strong></div>
        <div class="syl-kpi-cell"><span>فصول استاندارد</span><strong>${faNum(idx.totals.chapters)}</strong></div>
        <div class="syl-kpi-cell"><span>میکرومباحث (concept_id)</span><strong>${faNum(idx.totals.concepts)}</strong></div>
        <div class="syl-kpi-cell"><span>مباحث دارای تست</span><strong>${faNum(totals.conceptsWithQuestions || 0)}</strong></div>
      </div>

      <div class="syl-search-wrap">
        <span class="material-symbols-rounded syl-search-ico">search</span>
        <input type="search" id="syllabusSearchInput" class="syl-search-input" value="${esc(syllabusState.searchQuery)}" placeholder="جستجوی آنی در ۴۶۷ مبحث و کلیدواژه‌ها (مثلاً: اسپیرومتری، V/Q mismatch، پوداگرا، INT-PULM-004)..." autocomplete="off" />
        <button type="button" id="sylClearSearchBtn" class="syl-search-clear ${syllabusState.searchQuery ? '' : 'hidden'}" aria-label="پاک کردن جستجو">
          <span class="material-symbols-rounded">close</span>
        </button>
      </div>

      <div class="syl-toolbar">
        <div class="syl-seg-group" role="tablist">
          <button type="button" class="syl-seg-btn ${syllabusState.mode === 'tree' ? 'active' : ''}" data-syl-mode="tree">درختواره (درس ← فصل ← مبحث)</button>
          <button type="button" class="syl-seg-btn ${syllabusState.mode === 'high-yield' ? 'active' : ''}" data-syl-mode="high-yield">پرتکرارترین مباحث (High-Yield)</button>
        </div>

        <div class="syl-filter-group">
          <button type="button" class="syl-filter-btn ${syllabusState.weightFilter === 'all' ? 'active' : ''}" data-syl-weight="all">همه</button>
          <button type="button" class="syl-filter-btn ${syllabusState.weightFilter === 'high' ? 'active' : ''}" data-syl-weight="high">پرتکرار</button>
          <button type="button" class="syl-filter-btn ${syllabusState.weightFilter === 'medium' ? 'active' : ''}" data-syl-weight="medium">متوسط</button>
          <button type="button" class="syl-filter-btn ${syllabusState.weightFilter === 'low' ? 'active' : ''}" data-syl-weight="low">پایه</button>
        </div>
      </div>
    </div>

    <div id="syllabusResultsHost"></div>
  `;

  const searchInput = $('#syllabusSearchInput');
  const clearBtn = $('#sylClearSearchBtn');

  searchInput?.addEventListener('input', (e) => {
    syllabusState.searchQuery = e.target.value;
    clearBtn?.classList.toggle('hidden', !syllabusState.searchQuery);
    renderSyllabusResultsOnly();
  });

  clearBtn?.addEventListener('click', () => {
    syllabusState.searchQuery = '';
    if (searchInput) searchInput.value = '';
    clearBtn.classList.add('hidden');
    renderSyllabusResultsOnly();
    searchInput?.focus();
  });

  $$('[data-syl-mode]', container).forEach((btn) => {
    btn.addEventListener('click', () => {
      syllabusState.mode = btn.dataset.sylMode;
      $$('[data-syl-mode]', container).forEach((b) => b.classList.toggle('active', b === btn));
      renderSyllabusResultsOnly();
    });
  });

  $$('[data-syl-weight]', container).forEach((btn) => {
    btn.addEventListener('click', () => {
      syllabusState.weightFilter = btn.dataset.sylWeight;
      $$('[data-syl-weight]', container).forEach((b) => b.classList.toggle('active', b === btn));
      renderSyllabusResultsOnly();
    });
  });

  $('#sylRefreshStatsBtn')?.addEventListener('click', async () => {
    await ensureSyllabusLoaded({ refreshStats: true });
    showToast('آمار درختواره و امتیاز High-Yield بروزرسانی شد.', 'success');
    renderSyllabusView();
  });

  renderSyllabusResultsOnly();
}

// ================= صف بازبینی تگ‌های ادمین (Closed-Set Multi-Pass Engine + Review Queue) =================
const adminTaxonomyState = {
  status: 'needs_review',
  subjectId: 'all',
  search: '',
  page: 1,
  loading: false,
  autoTagging: false,
  cancelRequested: false,
  searchTimer: null,
  batchScope: 'needs_review',
  batchPasses: 2,
  progress: null, // { running, mode, passes, total, done, failedCount, chunkIndex, totalChunks, currentSubject, verified, pending, unmapped, consensus, corrected, fallbackCount, lastError, finished, cancelled }
  data: null,
  draftSelections: {} // { [questionId]: string[] }
};

function renderTaxProgressPanelHtml() {
  const p = adminTaxonomyState.progress;
  if (!p) return '';
  const pct = p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
  const modeTitle = p.mode === 'ai'
    ? `موتور چنددوره هوش مصنوعی (${faNum(p.passes)} دور بررسی + داوری خودکار اختلاف‌ها)`
    : 'تطبیق سریع بسته‌مجموعه آفلاین';
  const statusBadge = p.running
    ? `<span class="tax-run-badge is-running">در حال اجرا · دسته ${faNum(p.chunkIndex)} از ${faNum(p.totalChunks)}</span>`
    : (p.cancelled
      ? `<span class="tax-run-badge is-warn">متوقف‌شده توسط ادمین (ذخیره تا سوال ${faNum(p.done)})</span>`
      : `<span class="tax-run-badge is-done">پایان بررسی کامل (${faNum(p.done)} سوال)</span>`);

  return `
    <div class="tax-progress-panel ${p.running ? 'is-active' : 'is-finished'}">
      <div class="tax-progress-head">
        <div>
          <strong>${modeTitle}</strong>
          <div class="tax-progress-sub">
            ${p.running
              ? `در حال تحلیل درس: <strong>${esc(p.currentSubject || 'در حال آماده‌سازی...')}</strong>`
              : `نتیجه نهایی عملیات روی ${faNum(p.done)} سوال از ${faNum(p.total)} سوال هدف`}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          ${statusBadge}
          ${p.running ? `<button type="button" class="btn btn-ghost small" id="taxCancelBatchBtn">توقف امن</button>` : `<button type="button" class="icon-btn small" id="taxCloseProgressBtn" aria-label="بستن گزارش"><span class="material-symbols-rounded" style="font-size:17px;">close</span></button>`}
        </div>
      </div>

      <div class="tax-progress-bar-wrap tabular-nums">
        <div class="tax-progress-track">
          <div class="tax-progress-fill" style="width:${pct}%;"></div>
        </div>
        <span class="tax-progress-pct">${faNum(p.done)} / ${faNum(p.total)} (${faNum(pct)}٪)</span>
      </div>

      <div class="tax-live-stats tabular-nums">
        <div class="tax-live-stat is-ok"><span>تایید قطعی (Verified)</span><strong>${faNum(p.verified)}</strong></div>
        <div class="tax-live-stat is-accent"><span>توافق چنددوره</span><strong>${faNum(p.consensus)}</strong></div>
        <div class="tax-live-stat is-info"><span>اصلاح در بازبینی</span><strong>${faNum(p.corrected)}</strong></div>
        <div class="tax-live-stat is-warn"><span>نیازمند بررسی</span><strong>${faNum(p.pending)}</strong></div>
        <div class="tax-live-stat is-bad"><span>بدون تطابق</span><strong>${faNum(p.unmapped)}</strong></div>
      </div>

      ${p.failedCount > 0 ? `
        <div class="tax-progress-warn">
          <span class="material-symbols-rounded" style="font-size:16px;">error_outline</span>
          <span>پردازش ${faNum(p.failedCount)} سوال با خطا مواجه شد و ثبت نشد${p.lastError ? ` (${esc(p.lastError)})` : ''}.</span>
        </div>
      ` : ''}

      ${p.fallbackCount > 0 ? `
        <div class="tax-progress-warn">
          <span class="material-symbols-rounded" style="font-size:16px;">warning</span>
          <span>${faNum(p.fallbackCount)} سوال به دلیل محدودیت/خطای پاسخ سرویس AI با موتور آفلاین بسته‌مجموعه تطبیق داده شد${p.lastError ? ` (${esc(p.lastError)})` : ''}.</span>
        </div>
      ` : ''}
    </div>
  `;
}

function updateTaxProgressPanelDOM() {
  const host = $('#taxLiveProgressHost');
  if (!host) return;
  host.innerHTML = renderTaxProgressPanelHtml();
  $('#taxCancelBatchBtn', host)?.addEventListener('click', () => {
    adminTaxonomyState.cancelRequested = true;
    showToast('درخواست توقف ثبت شد؛ پس از اتمام دسته فعلی متوقف می‌شود.', 'info');
  });
  $('#taxCloseProgressBtn', host)?.addEventListener('click', () => {
    adminTaxonomyState.progress = null;
    host.innerHTML = '';
  });
}

async function renderAdminTaxonomyQueueTab() {
  const body = $('#adminTabBody');
  if (!body) return;

  body.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded">sync</span><p>در حال بارگذاری صف بازبینی تگ‌های سرفصل دوره ۵۴...</p></div>`;

  try {
    await ensureSyllabusLoaded();
    const params = new URLSearchParams({
      status: adminTaxonomyState.status,
      subjectId: adminTaxonomyState.subjectId,
      search: adminTaxonomyState.search,
      page: String(adminTaxonomyState.page),
      limit: '15'
    });
    adminTaxonomyState.data = await api(`/api/admin/taxonomy/review-queue?${params.toString()}`);
  } catch (err) {
    body.innerHTML = `<div class="empty-state"><p>${esc(err.message || 'خطا در دریافت صف بازبینی.')}</p></div>`;
    return;
  }

  const d = adminTaxonomyState.data;
  const s = d.summary || { total: 0, verified: 0, pending_review: 0, unmapped: 0 };
  const idx = syllabusState.index;
  const needsReviewCount = (s.pending_review || 0) + (s.unmapped || 0);

  body.innerHTML = `
    <div class="kpi-grid" style="margin-bottom:12px;">
      <div class="kpi-card"><div class="kpi-lbl">تایید نهایی (≥۸۵٪)</div><div class="kpi-val" style="color:var(--emerald-text);">${faNum(s.verified)}</div></div>
      <div class="kpi-card"><div class="kpi-lbl">نیازمند بازبینی (&lt;۸۵٪)</div><div class="kpi-val" style="color:var(--amber-text);">${faNum(s.pending_review)}</div></div>
      <div class="kpi-card"><div class="kpi-lbl">بدون تگ (Unmapped)</div><div class="kpi-val" style="color:var(--rose-text);">${faNum(s.unmapped)}</div></div>
      <div class="kpi-card"><div class="kpi-lbl">کل سوالات بانک</div><div class="kpi-val">${faNum(s.total)}</div></div>
    </div>

    <div class="tax-engine-card">
      <div class="tax-engine-head">
        <div>
          <strong class="tax-engine-title">
            <span class="material-symbols-rounded" style="font-size:19px;color:var(--emerald-text);">verified_user</span>
            برچسب‌گذاری کامل و چنددوره همه سوالات با هوش مصنوعی
          </strong>
          <p class="tax-engine-desc">
            به جای پردازش چند سوال محدود، تمام سوالات انتخابی به صورت دسته‌ای (بر اساس درس قفل‌شده) در <strong>۲ یا ۳ دور مستقل</strong> (تشخیص اولیه ← بازبینی مستقل ← داوری نهایی) بررسی و دقیقاً در دسته صحیح سرفصل دوره ۵۴ قرار می‌گیرند.
          </p>
        </div>
      </div>

      <div class="tax-engine-controls">
        <label class="tax-engine-field">
          <span>دامنه سوالات هدف</span>
          <select id="taxBatchScopeSelect" class="form-input" ${adminTaxonomyState.autoTagging ? 'disabled' : ''}>
            <option value="needs_review" ${adminTaxonomyState.batchScope === 'needs_review' ? 'selected' : ''}>همه سوالات بدون تگ و نیازمند بازبینی (${faNum(needsReviewCount)} سوال)</option>
            <option value="unmapped" ${adminTaxonomyState.batchScope === 'unmapped' ? 'selected' : ''}>فقط سوالات بدون تگ / Unmapped (${faNum(s.unmapped)} سوال)</option>
            <option value="all" ${adminTaxonomyState.batchScope === 'all' ? 'selected' : ''}>بازبینی و کنترل مجدد کل بانک سوالات (${faNum(s.total)} سوال)</option>
          </select>
        </label>

        <label class="tax-engine-field">
          <span>تعداد دورهای بررسی و کنترل خطا (AI)</span>
          <select id="taxBatchPassesSelect" class="form-input" ${adminTaxonomyState.autoTagging ? 'disabled' : ''}>
            <option value="2" ${adminTaxonomyState.batchPasses === 2 ? 'selected' : ''}>۲ دور بررسی + داوری خودکار اختلاف‌ها (سریع و بسیار دقیق)</option>
            <option value="3" ${adminTaxonomyState.batchPasses === 3 ? 'selected' : ''}>۳ دور کامل روی همه سوالات (حداکثر دقت و اطمینان)</option>
          </select>
        </label>
      </div>

      <div class="tax-toolbar-actions">
        <button type="button" class="btn btn-emerald" id="taxAutoTagAiBtn" ${adminTaxonomyState.autoTagging ? 'disabled' : ''}>
          <span class="material-symbols-rounded" style="font-size:18px;">auto_awesome</span>
          شروع برچسب‌گذاری کامل همه سوالات با AI
        </button>
        <button type="button" class="btn btn-primary" id="taxAutoTagDetBtn" ${adminTaxonomyState.autoTagging ? 'disabled' : ''}>
          <span class="material-symbols-rounded" style="font-size:18px;">bolt</span>
          تطبیق سریع آفلاین همه سوالات
        </button>
      </div>

      <div id="taxLiveProgressHost">${renderTaxProgressPanelHtml()}</div>
    </div>

    <div class="tax-toolbar">
      <div class="tax-toolbar-filters">
        <select id="taxStatusFilter" class="form-input">
          <option value="needs_review" ${adminTaxonomyState.status === 'needs_review' ? 'selected' : ''}>صف بازبینی (نیازمند بررسی &lt;۸۵٪ و بدون تگ)</option>
          <option value="pending_review" ${adminTaxonomyState.status === 'pending_review' ? 'selected' : ''}>فقط در انتظار بازبینی (Pending)</option>
          <option value="unmapped" ${adminTaxonomyState.status === 'unmapped' ? 'selected' : ''}>فقط بدون تگ (Unmapped)</option>
          <option value="verified" ${adminTaxonomyState.status === 'verified' ? 'selected' : ''}>تاییدشده‌ها (Verified)</option>
          <option value="all" ${adminTaxonomyState.status === 'all' ? 'selected' : ''}>همه سوالات</option>
        </select>

        <select id="taxSubjectFilter" class="form-input">
          <option value="all">همه ۱۷ درس</option>
          ${(state.subjects || []).map((subj) => `<option value="${esc(subj.id)}" ${adminTaxonomyState.subjectId === subj.id ? 'selected' : ''}>${esc(subj.name)}</option>`).join('')}
        </select>

        <input type="search" id="taxSearchInput" class="form-input" value="${esc(adminTaxonomyState.search)}" placeholder="جستجو در متن سوال یا مبحث..." />
      </div>
    </div>

    <div id="taxQueueList" class="tax-queue-list">
      ${d.items.length === 0 ? `
        <div class="empty-state">
          <span class="material-symbols-rounded">verified</span>
          <p>در این فیلتر هیچ سوالی در صف بازبینی باقی نمانده است.</p>
        </div>
      ` : d.items.map((item) => {
        const currentSelected = adminTaxonomyState.draftSelections[item.id] || item.conceptIds || [];
        adminTaxonomyState.draftSelections[item.id] = [...currentSelected];
        const confPct = Math.round((item.mappingConfidence || 0) * 100);
        const statusLabel = item.reviewStatus === 'verified'
          ? 'تاییدشده (Verified)'
          : (item.reviewStatus === 'pending_review' ? 'نیازمند بازبینی (<۸۵٪)' : 'بدون تگ (Unmapped)');
        const statusCls = item.reviewStatus === 'verified' ? 'is-ok' : (item.reviewStatus === 'pending_review' ? 'is-warn' : 'is-bad');

        return `
          <div class="tax-q-card" data-tax-card="${esc(item.id)}">
            <div class="tax-q-head">
              <div class="tax-q-meta">
                <span class="tax-status-tag ${statusCls}">${statusLabel}</span>
                <span class="tax-conf-pill tabular-nums">اطمینان: ${faNum(confPct)}٪</span>
                <span class="tax-route-tag">مسیریابی قفل‌شده: ${esc((item.routedSubjectCodes || []).join(' / '))}</span>
                <span class="tax-year-tag">${esc(item.year)}</span>
              </div>
              <code class="tax-qid">${esc(item.id)}</code>
            </div>

            <div class="tax-q-subtopic">مبحث فعلی: <strong>${esc(item.subtopic)}</strong></div>
            <p class="tax-q-stem">${esc(item.stem)}</p>

            <div class="tax-selected-row" data-tax-selected="${esc(item.id)}">
              ${renderTaxSelectedChipsHtml(item.id, currentSelected, idx)}
            </div>

            ${item.suggestedCandidates?.length ? `
              <div class="tax-suggestions">
                <span class="tax-sug-lbl">پیشنهاد موتور بسته‌مجموعه:</span>
                ${item.suggestedCandidates.map((cand) => `
                  <button type="button" class="tax-sug-btn" data-tax-add="${esc(item.id)}" data-cid="${esc(cand.concept_id)}" title="${esc((cand.matchedSignals || []).join(' · '))}">
                    <code>${esc(cand.concept_id)}</code>
                    <span>${esc(cand.title_fa)}</span>
                    <em class="tabular-nums">${faNum(Math.round(cand.confidence * 100))}٪</em>
                  </button>
                `).join('')}
              </div>
            ` : ''}

            <div class="tax-picker-row">
              <div class="tax-picker-box">
                <input type="text" class="form-input tax-picker-input" data-tax-search="${esc(item.id)}" data-subject-id="${esc(item.subjectId)}" placeholder="جستجو و افزودن concept_id قفل‌شده (فارسی/انگلیسی/کد)..." autocomplete="off" />
                <div class="tax-picker-results hidden" data-tax-results="${esc(item.id)}"></div>
              </div>
              <button type="button" class="btn btn-primary tax-verify-btn" data-tax-save="${esc(item.id)}">
                تایید نهایی (Verified)
              </button>
            </div>
          </div>
        `;
      }).join('')}
    </div>

    ${d.pagination && d.pagination.totalPages > 1 ? `
      <div class="tax-pagination">
        <button type="button" class="btn btn-ghost" id="taxPrevPage" ${d.pagination.page <= 1 ? 'disabled' : ''}>صفحه قبل</button>
        <span class="tabular-nums">صفحه ${faNum(d.pagination.page)} از ${faNum(d.pagination.totalPages)} (${faNum(d.pagination.total)} سوال)</span>
        <button type="button" class="btn btn-ghost" id="taxNextPage" ${d.pagination.page >= d.pagination.totalPages ? 'disabled' : ''}>صفحه بعد</button>
      </div>
    ` : ''}
  `;

  updateTaxProgressPanelDOM();

  $('#taxBatchScopeSelect')?.addEventListener('change', (e) => {
    adminTaxonomyState.batchScope = e.target.value;
  });
  $('#taxBatchPassesSelect')?.addEventListener('change', (e) => {
    adminTaxonomyState.batchPasses = parseInt(e.target.value, 10) || 2;
  });

  clearTimeout(adminTaxonomyState.searchTimer);
  adminTaxonomyState.searchTimer = null;

  $('#taxStatusFilter')?.addEventListener('change', (e) => {
    clearTimeout(adminTaxonomyState.searchTimer);
    adminTaxonomyState.searchTimer = null;
    adminTaxonomyState.status = e.target.value;
    adminTaxonomyState.page = 1;
    renderAdminTaxonomyQueueTab();
  });
  $('#taxSubjectFilter')?.addEventListener('change', (e) => {
    clearTimeout(adminTaxonomyState.searchTimer);
    adminTaxonomyState.searchTimer = null;
    adminTaxonomyState.subjectId = e.target.value;
    adminTaxonomyState.page = 1;
    renderAdminTaxonomyQueueTab();
  });
  $('#taxSearchInput')?.addEventListener('input', (e) => {
    const val = e.target.value.trim();
    clearTimeout(adminTaxonomyState.searchTimer);
    adminTaxonomyState.searchTimer = setTimeout(() => {
      adminTaxonomyState.searchTimer = null;
      if (state.currentView !== 'admin' || state.adminTab !== 'taxonomy' || !$('#taxSearchInput')) return;
      adminTaxonomyState.search = val;
      adminTaxonomyState.page = 1;
      renderAdminTaxonomyQueueTab();
    }, 280);
  });

  async function runFullBankAutoTag(mode) {
    if (adminTaxonomyState.autoTagging) return;
    adminTaxonomyState.autoTagging = true;
    adminTaxonomyState.cancelRequested = false;

    const scope = adminTaxonomyState.batchScope || 'needs_review';
    const passes = adminTaxonomyState.batchPasses || 2;
    const subjectId = adminTaxonomyState.subjectId || 'all';

    // غیرفعال کردن دکمه‌های شروع حین اجرا
    const aiBtn = $('#taxAutoTagAiBtn');
    const detBtn = $('#taxAutoTagDetBtn');
    const scopeSel = $('#taxBatchScopeSelect');
    const passSel = $('#taxBatchPassesSelect');
    if (aiBtn) aiBtn.disabled = true;
    if (detBtn) detBtn.disabled = true;
    if (scopeSel) scopeSel.disabled = true;
    if (passSel) passSel.disabled = true;

    try {
      const qParams = new URLSearchParams({ scope, subjectId });
      const queueRes = await api(`/api/admin/taxonomy/auto-tag-queue?${qParams.toString()}`);
      const allIds = Array.isArray(queueRes.questionIds) ? queueRes.questionIds : [];

      if (allIds.length === 0) {
        showToast('در این دامنه هیچ سوالی برای برچسب‌گذاری وجود ندارد.', 'info');
        adminTaxonomyState.autoTagging = false;
        if (state.currentView === 'admin' && state.adminTab === 'taxonomy') {
          renderAdminTaxonomyQueueTab();
        }
        return;
      }

      const chunkSize = mode === 'ai' ? 6 : 100;
      const chunks = [];
      for (let i = 0; i < allIds.length; i += chunkSize) {
        chunks.push(allIds.slice(i, i + chunkSize));
      }

      adminTaxonomyState.progress = {
        running: true,
        mode,
        passes: mode === 'ai' ? passes : 1,
        total: allIds.length,
        done: 0,
        failedCount: 0,
        chunkIndex: 0,
        totalChunks: chunks.length,
        currentSubject: 'در حال شروع بررسی...',
        verified: 0,
        pending: 0,
        unmapped: 0,
        consensus: 0,
        corrected: 0,
        fallbackCount: 0,
        lastError: null,
        finished: false,
        cancelled: false
      };
      updateTaxProgressPanelDOM();

      for (let ci = 0; ci < chunks.length; ci += 1) {
        if (adminTaxonomyState.cancelRequested) {
          adminTaxonomyState.progress.cancelled = true;
          break;
        }
        adminTaxonomyState.progress.chunkIndex = ci + 1;
        updateTaxProgressPanelDOM();

        const chunkIds = chunks[ci];
        try {
          const res = await api('/api/admin/taxonomy/auto-tag', {
            method: 'POST',
            body: JSON.stringify({
              mode,
              passes,
              scope,
              subjectId,
              questionIds: chunkIds
            })
          });

          const p = adminTaxonomyState.progress;
          p.done += Number(res.processedCount || chunkIds.length);
          p.verified += Number(res.verifiedCount || 0);
          p.pending += Number(res.pendingCount || 0);
          p.unmapped += Number(res.unmappedCount || 0);
          p.consensus += Number(res.consensusCount || 0);
          p.corrected += Number(res.correctedInAuditCount || 0);
          p.fallbackCount += Number(res.usedFallbackCount || 0);
          if (res.fallbackError) p.lastError = res.fallbackError;

          const firstItem = Array.isArray(res.items) && res.items[0];
          if (firstItem?.subjectId) {
            const subjObj = (state.subjects || []).find((x) => x.id === firstItem.subjectId);
            p.currentSubject = subjObj ? subjObj.name : firstItem.subjectId;
          }
          updateTaxProgressPanelDOM();
        } catch (chunkErr) {
          adminTaxonomyState.progress.lastError = chunkErr.message || 'خطای موقت در پردازش دسته';
          adminTaxonomyState.progress.failedCount += chunkIds.length;
          updateTaxProgressPanelDOM();
        }
      }

      adminTaxonomyState.progress.running = false;
      adminTaxonomyState.progress.finished = true;

      if (state.adminOverview) {
        state.adminOverview = await api('/api/admin/overview').catch(() => state.adminOverview);
      }
      syllabusState.stats = null;
      adminTaxonomyState.draftSelections = {};

      const p = adminTaxonomyState.progress;
      showToast(
        p.cancelled
          ? `عملیات متوقف شد (${faNum(p.done)} از ${faNum(p.total)} سوال ذخیره شد${p.failedCount > 0 ? `، ${faNum(p.failedCount)} ناموفق` : ''}).`
          : `بررسی کامل ${faNum(p.done)} سوال به پایان رسید: ${faNum(p.verified)} تایید قطعی و ${faNum(p.corrected)} اصلاح در دور بازبینی${p.failedCount > 0 ? ` (${faNum(p.failedCount)} ناموفق)` : ''}.`,
        p.cancelled || p.failedCount > 0 ? 'info' : 'success'
      );
    } catch (err) {
      showToast(err.message || 'خطا در اجرای موتور برچسب‌گذاری کامل.', 'error');
    } finally {
      adminTaxonomyState.autoTagging = false;
      adminTaxonomyState.cancelRequested = false;
      if (state.currentView === 'admin' && state.adminTab === 'taxonomy') {
        renderAdminTaxonomyQueueTab();
      }
    }
  }

  $('#taxAutoTagDetBtn')?.addEventListener('click', () => runFullBankAutoTag('deterministic'));
  $('#taxAutoTagAiBtn')?.addEventListener('click', () => runFullBankAutoTag('ai'));

  $('#taxPrevPage')?.addEventListener('click', () => {
    if (adminTaxonomyState.page > 1) {
      adminTaxonomyState.page -= 1;
      renderAdminTaxonomyQueueTab();
    }
  });
  $('#taxNextPage')?.addEventListener('click', () => {
    if (d.pagination && adminTaxonomyState.page < d.pagination.totalPages) {
      adminTaxonomyState.page += 1;
      renderAdminTaxonomyQueueTab();
    }
  });

  bindAdminTaxonomyCardEvents(body, idx);
}

function renderTaxSelectedChipsHtml(questionId, conceptIds, idx) {
  if (!conceptIds || conceptIds.length === 0) {
    return `<span class="tax-empty-tag">هیچ concept_id انتخاب نشده است — از پیشنهادها یا کادر جستجو انتخاب کنید.</span>`;
  }
  return conceptIds.map((cid) => {
    const c = idx?.conceptMap?.get(cid);
    return `
      <span class="tax-sel-chip">
        <code>${esc(cid)}</code>
        <span>${esc(c ? c.title_fa : cid)}</span>
        <button type="button" class="tax-sel-remove" data-tax-remove="${esc(questionId)}" data-cid="${esc(cid)}" aria-label="حذف ${esc(cid)}">×</button>
      </span>
    `;
  }).join('');
}

function bindAdminTaxonomyCardEvents(root, idx) {
  function refreshSelectedRow(qId) {
    const holder = root.querySelector(`[data-tax-selected="${CSS.escape(qId)}"]`);
    if (!holder) return;
    holder.innerHTML = renderTaxSelectedChipsHtml(qId, adminTaxonomyState.draftSelections[qId] || [], idx);
    holder.querySelectorAll('[data-tax-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.cid;
        adminTaxonomyState.draftSelections[qId] = (adminTaxonomyState.draftSelections[qId] || []).filter((x) => x !== cid);
        refreshSelectedRow(qId);
      });
    });
  }

  function addConceptToDraft(qId, cid) {
    if (!idx.conceptMap.has(cid)) return;
    const cur = adminTaxonomyState.draftSelections[qId] || [];
    if (!cur.includes(cid)) {
      adminTaxonomyState.draftSelections[qId] = [...cur, cid].slice(0, 5);
      refreshSelectedRow(qId);
    }
  }

  $$('[data-tax-remove]', root).forEach((btn) => {
    btn.addEventListener('click', () => {
      const qId = btn.dataset.taxRemove;
      const cid = btn.dataset.cid;
      adminTaxonomyState.draftSelections[qId] = (adminTaxonomyState.draftSelections[qId] || []).filter((x) => x !== cid);
      refreshSelectedRow(qId);
    });
  });

  $$('[data-tax-add]', root).forEach((btn) => {
    btn.addEventListener('click', () => addConceptToDraft(btn.dataset.taxAdd, btn.dataset.cid));
  });

  $$('[data-tax-search]', root).forEach((input) => {
    const qId = input.dataset.taxSearch;
    const subjId = input.dataset.subjectId;
    const resultsBox = root.querySelector(`[data-tax-results="${CSS.escape(qId)}"]`);

    input.addEventListener('input', () => {
      const q = input.value.trim();
      if (!q) {
        resultsBox.innerHTML = '';
        resultsBox.classList.add('hidden');
        return;
      }
      // اولویت با سرفصل‌های همان درس، سپس کل ۴۶۷ مبحث
      let hits = window.ResiProSyllabus.searchSyllabus(idx, q, { dbSubjectId: subjId, limit: 6 });
      if (hits.length < 4) {
        const globalHits = window.ResiProSyllabus.searchSyllabus(idx, q, { limit: 8 });
        const seen = new Set(hits.map((h) => h.concept.concept_id));
        for (const gh of globalHits) {
          if (!seen.has(gh.concept.concept_id)) {
            hits.push(gh);
            seen.add(gh.concept.concept_id);
          }
        }
      }
      hits = hits.slice(0, 8);
      if (hits.length === 0) {
        resultsBox.innerHTML = `<div class="tax-picker-empty">شناسه معتبری با این کلیدواژه یافت نشد.</div>`;
      } else {
        resultsBox.innerHTML = hits.map((h) => `
          <button type="button" class="tax-picker-opt" data-pick-cid="${esc(h.concept.concept_id)}">
            <code>${esc(h.concept.concept_id)}</code>
            <span>${esc(h.concept.title_fa)}</span>
            <small>${esc(h.concept.subject_fa)}</small>
          </button>
        `).join('');
        resultsBox.querySelectorAll('[data-pick-cid]').forEach((opt) => {
          opt.addEventListener('click', () => {
            addConceptToDraft(qId, opt.dataset.pickCid);
            input.value = '';
            resultsBox.innerHTML = '';
            resultsBox.classList.add('hidden');
          });
        });
      }
      resultsBox.classList.remove('hidden');
    });
  });

  $$('[data-tax-save]', root).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const qId = btn.dataset.taxSave;
      const selectedIds = adminTaxonomyState.draftSelections[qId] || [];
      btn.disabled = true;
      try {
        const res = await api(`/api/admin/taxonomy/questions/${encodeURIComponent(qId)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            conceptIds: selectedIds,
            reviewStatus: selectedIds.length > 0 ? 'verified' : 'unmapped'
          })
        });
        showToast(res.message || 'تگ سوال تایید شد.', 'success');
        syllabusState.stats = null;
        delete adminTaxonomyState.draftSelections[qId];
        renderAdminTaxonomyQueueTab();
      } catch (err) {
        showToast(err.message || 'خطا در ذخیره تگ.', 'error');
        btn.disabled = false;
      }
    });
  });
}

// ================= استودیو تولید هوشمند درسنامه از درختواره سرفصل دوره ۵۴ (concept_id) =================
const adminAiLessonState = {
  open: false,
  subjectCode: '',
  chapterCode: '',
  selectedConceptIds: [],
  customNotes: '',
  iranGuidelineText: '',
  includeDdxTable: true,
  cycle54Update: false,
  isVip: false,
  generating: false,
  publishing: false,
  generated: null, // { lesson, selectedConcepts, linkedQuestionsPreview, engineInfo }
  lastPublishedLesson: null
};

function openAdminAiLessonStudioForConcept(conceptId) {
  adminAiLessonState.open = true;
  if (conceptId && syllabusState.index?.conceptMap?.has(conceptId)) {
    const c = syllabusState.index.conceptMap.get(conceptId);
    adminAiLessonState.subjectCode = c.subject_code;
    adminAiLessonState.chapterCode = c.chapter_code;
    adminAiLessonState.selectedConceptIds = [c.concept_id];
  } else if (conceptId) {
    adminAiLessonState.selectedConceptIds = [conceptId];
  }
  state.adminTab = 'lessons';
  if (typeof navigate === 'function') {
    navigate('admin');
  }
}

async function renderAdminAiLessonStudio(hostEl) {
  if (!hostEl) return;
  if (!adminAiLessonState.open) {
    hostEl.innerHTML = '';
    return;
  }

  hostEl.innerHTML = `<div class="ai-lesson-studio"><div class="empty-state" style="padding:18px;"><span class="material-symbols-rounded">sync</span><p>در حال بارگذاری درختواره ۱۹ درس و ۴۶۷ concept_id دوره ۵۴...</p></div></div>`;

  try {
    await ensureSyllabusLoaded();
  } catch (err) {
    hostEl.innerHTML = `<div class="ai-lesson-studio"><p style="color:var(--rose-text);">${esc(err.message || 'خطا در بارگذاری درختواره.')}</p></div>`;
    return;
  }

  const idx = syllabusState.index;
  const subjects = idx.subjects || [];
  // همگام‌سازی موضوع و فصل در صورت preselect قبل از مقداردهی پیش‌فرض
  if (adminAiLessonState.selectedConceptIds.length > 0 && !adminAiLessonState.subjectCode) {
    const firstNode = idx.conceptMap.get(adminAiLessonState.selectedConceptIds[0]);
    if (firstNode) {
      adminAiLessonState.subjectCode = firstNode.subject_code;
      adminAiLessonState.chapterCode = firstNode.chapter_code;
    }
  }
  if (!adminAiLessonState.subjectCode && subjects.length > 0) {
    adminAiLessonState.subjectCode = subjects[0].subject_code;
  }

  const activeSubject = subjects.find((s) => s.subject_code === adminAiLessonState.subjectCode) || subjects[0];
  const chapters = activeSubject?.chapters || [];
  if (!chapters.some((ch) => ch.chapter_code === adminAiLessonState.chapterCode)) {
    adminAiLessonState.chapterCode = chapters[0]?.chapter_code || '';
  }
  const activeChapter = chapters.find((ch) => ch.chapter_code === adminAiLessonState.chapterCode) || chapters[0];
  const chapterConcepts = activeChapter?.concepts || [];
  const statsMap = syllabusState.stats?.byConcept || {};

  const selectedNodes = adminAiLessonState.selectedConceptIds
    .map((cid) => idx.conceptMap.get(cid))
    .filter(Boolean);

  const gen = adminAiLessonState.generated;
  const lessonDraft = gen?.lesson || null;

  hostEl.innerHTML = `
    <div class="ai-lesson-studio">
      <div class="als-head">
        <div>
          <strong class="als-title">
            <span class="material-symbols-rounded" style="font-size:20px;color:var(--accent);">auto_stories</span>
            استودیو تولید هوشمند درسنامه از درختواره سرفصل دوره ۵۴
          </strong>
          <p class="als-sub">
            موضوع (درس)، زیرموضوع (فصل) و یک یا چند <code>concept_id</code> قفل‌شده را انتخاب کنید تا هوش مصنوعی درسنامه کامل در فرمت استاندارد اپلیکیشن (خلاصه، اقدام اول، درمان، نکات طلایی، تله طراح و جدول DDx) تولید کند.
          </p>
        </div>
        <button type="button" class="icon-btn small" id="alsCloseStudioBtn" aria-label="بستن استودیو">
          <span class="material-symbols-rounded">close</span>
        </button>
      </div>

      ${adminAiLessonState.lastPublishedLesson ? `
        <div class="als-published-banner">
          <div>
            <strong>درسنامه «${esc(adminAiLessonState.lastPublishedLesson.title)}» با موفقیت منتشر شد!</strong>
            <span>شناسه: <code>${esc(adminAiLessonState.lastPublishedLesson.id)}</code></span>
          </div>
          <button type="button" class="btn btn-primary small" id="alsOpenPublishedLessonBtn">مشاهده در بخش درسنامه‌ها</button>
        </div>
      ` : ''}

      <div class="als-search-wrap">
        <span class="material-symbols-rounded als-search-ico">search</span>
        <input type="search" id="alsGlobalSearch" class="form-input als-search-input" placeholder="جستجوی سریع در کل ۴۶۷ مبحث و کلیدواژه (مثلاً: STEMI، سندرم نفروتیک، PED-NEO-001)..." autocomplete="off" />
        <div id="alsGlobalSearchResults" class="als-search-results hidden"></div>
      </div>

      <div class="als-cascade-grid">
        <label class="als-field">
          <span>۱. انتخاب موضوع (درس رسمی دوره ۵۴ — ${faNum(subjects.length)} درس)</span>
          <select id="alsSubjectSelect" class="form-input">
            ${subjects.map((s) => `
              <option value="${esc(s.subject_code)}" ${s.subject_code === activeSubject?.subject_code ? 'selected' : ''}>
                [${esc(s.subject_code)}] ${esc(s.subject_fa)} (${faNum(s.chapters.length)} فصل)
              </option>
            `).join('')}
          </select>
        </label>

        <label class="als-field">
          <span>۲. انتخاب زیرموضوع (فصل — ${faNum(chapters.length)} فصل)</span>
          <select id="alsChapterSelect" class="form-input">
            ${chapters.map((ch) => `
              <option value="${esc(ch.chapter_code)}" ${ch.chapter_code === activeChapter?.chapter_code ? 'selected' : ''}>
                ${esc(ch.title_fa || ch.chapter_fa || ch.chapter_code)} (${faNum(ch.concepts.length)} میکرومبحث)
              </option>
            `).join('')}
          </select>
        </label>
      </div>

      <div class="als-concepts-section">
        <div class="als-sec-label">
          <span>۳. انتخاب میکرومبحث (<code>concept_id</code>) — قابل انتخاب تا ۵ مبحث هم‌زمان:</span>
          <span class="als-chapter-src">${esc(activeChapter?.official_source || activeSubject?.official_source || '')}</span>
        </div>
        <div class="als-concept-grid" id="alsConceptsGrid">
          ${chapterConcepts.map((c) => {
            const isSel = adminAiLessonState.selectedConceptIds.includes(c.concept_id);
            const st = statsMap[c.concept_id] || { questionCount: 0, lessonCount: 0 };
            const wCls = c.exam_weight_hint === 'high' ? 'is-high' : (c.exam_weight_hint === 'medium' ? 'is-med' : 'is-low');
            const wLbl = c.exam_weight_hint === 'high' ? 'پرتکرار' : (c.exam_weight_hint === 'medium' ? 'متوسط' : 'پایه');
            return `
              <button type="button" class="als-concept-card ${isSel ? 'is-selected' : ''}" data-als-toggle-cid="${esc(c.concept_id)}">
                <div class="als-concept-top">
                  <code>${esc(c.concept_id)}</code>
                  <span class="als-weight-badge ${wCls}">${wLbl}</span>
                </div>
                <div class="als-concept-fa">${esc(c.title_fa)}</div>
                <div class="als-concept-en">${esc(c.title_en)}</div>
                <div class="als-concept-meta tabular-nums">
                  <span>${faNum(st.questionCount || 0)} تست</span>
                  <span>·</span>
                  <span>${faNum(st.lessonCount || 0)} درسنامه</span>
                </div>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div class="als-selected-tray">
        <div class="als-sec-label">
          <span>مباحث انتخاب‌شده برای تولید درسنامه (${faNum(selectedNodes.length)} از ۵):</span>
          ${selectedNodes.length ? `<button type="button" class="als-clear-link" id="alsClearSelectedBtn">پاک‌کردن انتخاب‌ها</button>` : ''}
        </div>
        <div class="als-selected-chips">
          ${selectedNodes.length === 0 ? `
            <span class="tax-empty-tag">روی یکی از کارت‌های میکرومبحث بالا کلیک کنید یا از کادر جستجو یک concept_id انتخاب کنید.</span>
          ` : selectedNodes.map((c) => `
            <span class="tax-sel-chip">
              <code>${esc(c.concept_id)}</code>
              <span>${esc(c.title_fa)}</span>
              <button type="button" class="tax-sel-remove" data-als-remove-cid="${esc(c.concept_id)}" aria-label="حذف ${esc(c.concept_id)}">×</button>
            </span>
          `).join('')}
        </div>
      </div>

      <div class="als-options-row">
        <label class="als-check"><input type="checkbox" id="alsOptDdx" ${adminAiLessonState.includeDdxTable ? 'checked' : ''} /><span>تولید جدول تشخیص افتراقی (DDx Table)</span></label>
        <label class="als-check"><input type="checkbox" id="alsOptC54" ${adminAiLessonState.cycle54Update ? 'checked' : ''} /><span>نشان تغییرات دوره ۵۴</span></label>
        <label class="als-check"><input type="checkbox" id="alsOptVip" ${adminAiLessonState.isVip ? 'checked' : ''} /><span>درسنامه ویژه VIP</span></label>
      </div>

      <div class="als-notes-grid">
        <label class="als-field">
          <span>متن منبع یا نکات دلخواه ادمین برای تمرکز بیشتر (اختیاری)</span>
          <textarea id="alsCustomNotes" class="form-input" rows="2" placeholder="مثلاً: روی الگوریتم درمان در بارداری یا تغییرات هریسون ۲۲ تمرکز شود...">${esc(adminAiLessonState.customNotes)}</textarea>
        </label>
        <label class="als-field">
          <span>پروتکل بومی وزارت بهداشت ایران (اختیاری — اولویت اول)</span>
          <textarea id="alsIranNotes" class="form-input" rows="2" placeholder="در صورت وجود تفاوت در دستورالعمل کشوری ایران اینجا وارد کنید...">${esc(adminAiLessonState.iranGuidelineText)}</textarea>
        </label>
      </div>

      <div class="als-gen-actions">
        <button type="button" class="btn btn-primary btn-full" id="alsGenerateBtn" ${adminAiLessonState.generating || selectedNodes.length === 0 ? 'disabled' : ''}>
          <span class="material-symbols-rounded" style="font-size:19px;">auto_awesome</span>
          ${adminAiLessonState.generating ? 'در حال تولید درسنامه استاندارد با هوش مصنوعی...' : 'تولید درسنامه با هوش مصنوعی (فرمت استاندارد نرم‌افزار)'}
        </button>
      </div>

      ${lessonDraft ? `
        <div class="als-preview-box" id="alsPreviewBox">
          <div class="als-preview-head">
            <div>
              <strong>پیش‌نمایش کامل و قابل ویرایش درسنامه تولیدشده</strong>
              <div class="als-preview-sub">
                موتور: ${esc(gen.engineInfo?.model || 'AI')} · قفل‌شده روی: ${lessonDraft.conceptIds.map((cid) => `<code>${esc(cid)}</code>`).join(' ')}
              </div>
            </div>
            <button type="button" class="btn btn-ghost small" id="alsClearDraftBtn">پاک‌کردن پیش‌نمایش</button>
          </div>

          <div class="als-preview-form">
            <div class="als-cascade-grid">
              <label class="als-field">
                <span>عنوان درسنامه</span>
                <input type="text" id="alsEditTitle" class="form-input" value="${esc(lessonDraft.title)}" />
              </label>
              <label class="als-field">
                <span>زیرمبحث</span>
                <input type="text" id="alsEditSubtopic" class="form-input" value="${esc(lessonDraft.subtopic)}" />
              </label>
            </div>

            <div class="als-cascade-grid">
              <label class="als-field">
                <span>رفرنس علمی دوره ۵۴</span>
                <input type="text" id="alsEditRef" class="form-input" value="${esc(lessonDraft.reference)}" />
              </label>
              <label class="als-field">
                <span>زمان مطالعه (دقیقه)</span>
                <input type="number" id="alsEditMinutes" class="form-input" min="2" max="30" value="${esc(String(lessonDraft.readMinutes || 6))}" />
              </label>
            </div>

            <label class="als-field">
              <span>خلاصه بالینی (Summary)</span>
              <textarea id="alsEditSummary" class="form-input" rows="3">${esc(lessonDraft.summary)}</textarea>
            </label>

            <div class="als-cascade-grid">
              <label class="als-field">
                <span>بهترین اقدام اول (First Step)</span>
                <textarea id="alsEditFirstStep" class="form-input" rows="2">${esc(lessonDraft.firstStep)}</textarea>
              </label>
              <label class="als-field">
                <span>خط اول درمان قطعی (Best Treatment)</span>
                <textarea id="alsEditBestTx" class="form-input" rows="2">${esc(lessonDraft.bestTreatment)}</textarea>
              </label>
            </div>

            <label class="als-field">
              <span>نکات طلایی کنکور دستیاری (هر خط یک نکته)</span>
              <textarea id="alsEditPearls" class="form-input" rows="5">${esc((lessonDraft.pearls || []).join('\n'))}</textarea>
            </label>

            <label class="als-field">
              <span>تله طراح سوال (Exam Trap)</span>
              <textarea id="alsEditTrap" class="form-input" rows="2">${esc(lessonDraft.trap)}</textarea>
            </label>

            ${lessonDraft.ddxTable && lessonDraft.ddxTable.headers?.length ? `
              <div class="als-ddx-preview">
                <div class="als-sec-label">
                  <span>جدول تشخیص افتراقی / مقایسه‌ای (DDx Table — آماده نمایش در بخش درسنامه‌ها)</span>
                  <label class="als-check"><input type="checkbox" id="alsKeepDdx" checked /><span>ذخیره جدول همراه درسنامه</span></label>
                </div>
                <div class="ddx-wrap">
                  <table class="analytics-table">
                    <thead>
                      <tr>${lessonDraft.ddxTable.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>
                    </thead>
                    <tbody>
                      ${(lessonDraft.ddxTable.rows || []).map((row) => `
                        <tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            ` : ''}

            ${gen.linkedQuestionsPreview?.length ? `
              <div class="als-linked-qs">
                <div class="als-sec-label"><span>سوالات متصل‌شده خودکار از بانک نرم‌افزار (${faNum(gen.linkedQuestionsPreview.length)} سوال):</span></div>
                <div class="als-linked-qs-list">
                  ${gen.linkedQuestionsPreview.map((q) => `
                    <div class="als-linked-q-item">
                      <code>${esc(q.id)}</code>
                      <span>(${esc(q.year)}) ${esc(q.stemPreview)}</span>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}

            <div class="als-publish-bar">
              <button type="button" class="btn btn-emerald" style="flex:1;" id="alsPublishBtn" ${adminAiLessonState.publishing ? 'disabled' : ''}>
                <span class="material-symbols-rounded" style="font-size:19px;">publish</span>
                ${adminAiLessonState.publishing ? 'در حال انتشار در پایگاه‌داده...' : 'انتشار نهایی در بخش درسنامه‌ها'}
              </button>
              <button type="button" class="btn btn-ghost" id="alsRegenerateBtn" ${adminAiLessonState.generating ? 'disabled' : ''}>تولید مجدد</button>
            </div>
          </div>
        </div>
      ` : ''}
    </div>
  `;

  // رویدادهای استودیو
  $('#alsCloseStudioBtn', hostEl)?.addEventListener('click', () => {
    adminAiLessonState.open = false;
    hostEl.innerHTML = '';
  });

  $('#alsOpenPublishedLessonBtn', hostEl)?.addEventListener('click', () => {
    const lid = adminAiLessonState.lastPublishedLesson?.id;
    if (!lid) return;
    if (typeof openLessonDetail === 'function') {
      openLessonDetail(lid);
    } else {
      state.selectedLessonId = lid;
      navigate('lesson-reader');
    }
  });

  $('#alsSubjectSelect', hostEl)?.addEventListener('change', (e) => {
    adminAiLessonState.subjectCode = e.target.value;
    adminAiLessonState.chapterCode = '';
    renderAdminAiLessonStudio(hostEl);
  });

  $('#alsChapterSelect', hostEl)?.addEventListener('change', (e) => {
    adminAiLessonState.chapterCode = e.target.value;
    renderAdminAiLessonStudio(hostEl);
  });

  $$('[data-als-toggle-cid]', hostEl).forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.dataset.alsToggleCid;
      const cur = adminAiLessonState.selectedConceptIds;
      if (cur.includes(cid)) {
        adminAiLessonState.selectedConceptIds = cur.filter((x) => x !== cid);
      } else if (cur.length >= 5) {
        showToast('حداکثر ۵ میکرومبحث (concept_id) را می‌توانید در یک درسنامه ترکیب کنید.', 'info');
        return;
      } else {
        adminAiLessonState.selectedConceptIds = [...cur, cid];
      }
      renderAdminAiLessonStudio(hostEl);
    });
  });

  $$('[data-als-remove-cid]', hostEl).forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.dataset.alsRemoveCid;
      adminAiLessonState.selectedConceptIds = adminAiLessonState.selectedConceptIds.filter((x) => x !== cid);
      renderAdminAiLessonStudio(hostEl);
    });
  });

  $('#alsClearSelectedBtn', hostEl)?.addEventListener('click', () => {
    adminAiLessonState.selectedConceptIds = [];
    renderAdminAiLessonStudio(hostEl);
  });

  // جستجوی زنده روی کل ۴۶۷ مبحث
  const searchInput = $('#alsGlobalSearch', hostEl);
  const searchResults = $('#alsGlobalSearchResults', hostEl);
  searchInput?.addEventListener('input', () => {
    const q = searchInput.value.trim();
    if (!q) {
      searchResults.innerHTML = '';
      searchResults.classList.add('hidden');
      return;
    }
    const hits = window.ResiProSyllabus.searchSyllabus(idx, q, { limit: 8 });
    if (!hits.length) {
      searchResults.innerHTML = `<div class="tax-picker-empty">مبحثی با این کلیدواژه در سرفصل دوره ۵۴ یافت نشد.</div>`;
    } else {
      searchResults.innerHTML = hits.map((h) => `
        <button type="button" class="tax-picker-opt" data-als-pick-hit="${esc(h.concept.concept_id)}">
          <code>${esc(h.concept.concept_id)}</code>
          <span>${esc(h.concept.title_fa)}</span>
          <small>${esc(h.concept.subject_fa)} · ${esc(h.concept.chapter_fa)}</small>
        </button>
      `).join('');
      searchResults.querySelectorAll('[data-als-pick-hit]').forEach((opt) => {
        opt.addEventListener('click', () => {
          const cid = opt.dataset.alsPickHit;
          const node = idx.conceptMap.get(cid);
          if (node) {
            adminAiLessonState.subjectCode = node.subject_code;
            adminAiLessonState.chapterCode = node.chapter_code;
            if (!adminAiLessonState.selectedConceptIds.includes(cid)) {
              adminAiLessonState.selectedConceptIds = [...adminAiLessonState.selectedConceptIds, cid].slice(0, 5);
            }
          }
          renderAdminAiLessonStudio(hostEl);
        });
      });
    }
    searchResults.classList.remove('hidden');
  });

  $('#alsOptDdx', hostEl)?.addEventListener('change', (e) => { adminAiLessonState.includeDdxTable = e.target.checked; });
  $('#alsOptC54', hostEl)?.addEventListener('change', (e) => { adminAiLessonState.cycle54Update = e.target.checked; });
  $('#alsOptVip', hostEl)?.addEventListener('change', (e) => { adminAiLessonState.isVip = e.target.checked; });
  $('#alsCustomNotes', hostEl)?.addEventListener('input', (e) => { adminAiLessonState.customNotes = e.target.value; });
  $('#alsIranNotes', hostEl)?.addEventListener('input', (e) => { adminAiLessonState.iranGuidelineText = e.target.value; });

  async function triggerGenerateLesson() {
    if (adminAiLessonState.generating || adminAiLessonState.selectedConceptIds.length === 0) return;
    adminAiLessonState.generating = true;
    adminAiLessonState.lastPublishedLesson = null;
    renderAdminAiLessonStudio(hostEl);
    try {
      const res = await api('/api/admin/ai/generate-lesson', {
        method: 'POST',
        body: JSON.stringify({
          conceptIds: adminAiLessonState.selectedConceptIds,
          customNotes: adminAiLessonState.customNotes,
          iranGuidelineText: adminAiLessonState.iranGuidelineText,
          includeDdxTable: adminAiLessonState.includeDdxTable,
          cycle54Update: adminAiLessonState.cycle54Update,
          isVip: adminAiLessonState.isVip
        })
      });
      adminAiLessonState.generated = res;
      showToast(res.message || 'درسنامه استاندارد با موفقیت تولید شد.', 'success');
    } catch (err) {
      showToast(err.message || 'خطا در تولید درسنامه با هوش مصنوعی.', 'error');
    } finally {
      adminAiLessonState.generating = false;
      renderAdminAiLessonStudio(hostEl);
      $('#alsPreviewBox', hostEl)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  $('#alsGenerateBtn', hostEl)?.addEventListener('click', triggerGenerateLesson);
  $('#alsRegenerateBtn', hostEl)?.addEventListener('click', triggerGenerateLesson);

  $('#alsClearDraftBtn', hostEl)?.addEventListener('click', () => {
    adminAiLessonState.generated = null;
    renderAdminAiLessonStudio(hostEl);
  });

  $('#alsPublishBtn', hostEl)?.addEventListener('click', async () => {
    if (!adminAiLessonState.generated?.lesson || adminAiLessonState.publishing) return;
    const base = adminAiLessonState.generated.lesson;
    const title = ($('#alsEditTitle', hostEl)?.value || '').trim();
    const subtopic = ($('#alsEditSubtopic', hostEl)?.value || '').trim();
    const reference = ($('#alsEditRef', hostEl)?.value || '').trim();
    const readMinutes = parseInt($('#alsEditMinutes', hostEl)?.value, 10) || base.readMinutes || 6;
    const summary = ($('#alsEditSummary', hostEl)?.value || '').trim();
    const firstStep = ($('#alsEditFirstStep', hostEl)?.value || '').trim();
    const bestTreatment = ($('#alsEditBestTx', hostEl)?.value || '').trim();
    const pearls = ($('#alsEditPearls', hostEl)?.value || '').split('\n').map((x) => x.trim()).filter(Boolean);
    const trap = ($('#alsEditTrap', hostEl)?.value || '').trim();
    const keepDdx = $('#alsKeepDdx', hostEl) ? $('#alsKeepDdx', hostEl).checked : Boolean(base.ddxTable);

    if (!title || !summary) {
      showToast('عنوان و خلاصه بالینی درسنامه نمی‌تواند خالی باشد.', 'error');
      return;
    }

    // Persist admin edits onto the draft so a failed publish re-render never wipes them
    base.title = title;
    base.subtopic = subtopic || base.subtopic;
    base.reference = reference || base.reference;
    base.readMinutes = readMinutes;
    base.summary = summary;
    base.firstStep = firstStep;
    base.bestTreatment = bestTreatment;
    base.pearls = pearls;
    base.trap = trap;

    adminAiLessonState.publishing = true;
    renderAdminAiLessonStudio(hostEl);
    try {
      const payload = {
        subjectId: base.subjectId,
        subtopic: base.subtopic,
        title: base.title,
        readMinutes: base.readMinutes,
        cycle54Update: adminAiLessonState.cycle54Update,
        isVip: adminAiLessonState.isVip,
        reference: base.reference,
        summary: base.summary,
        firstStep: base.firstStep,
        bestTreatment: base.bestTreatment,
        pearls: base.pearls,
        trap: base.trap,
        ddxTable: keepDdx ? base.ddxTable : null,
        linkedQuestionIds: base.linkedQuestionIds || [],
        conceptIds: base.conceptIds
      };
      const res = await api('/api/admin/lessons', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      adminAiLessonState.lastPublishedLesson = res.lesson || { id: '', title };
      adminAiLessonState.generated = null;
      syllabusState.stats = null;
      showToast('درسنامه با موفقیت در اپلیکیشن منتشر و به درختواره متصل شد.', 'success');
      if (typeof bootstrapApp === 'function') bootstrapApp({ silent: true });
      if (typeof renderAdminLessonsTab === 'function') renderAdminLessonsTab();
    } catch (err) {
      showToast(err.message || 'خطا در انتشار درسنامه.', 'error');
      adminAiLessonState.publishing = false;
      renderAdminAiLessonStudio(hostEl);
    } finally {
      adminAiLessonState.publishing = false;
    }
  });
}



