/* =====================================================================
   رزیدنت‌پرو ۵۴ — ماژول سرواژه‌ساز هوشمند (Smart Acronym & Mnemonic Generator)
   پشتیبانی از: تایپ صوتی زنده فارسی/انگلیسی + پالایش هوشمند گفتار با Gemini،
   موتور جلوگیری از تکرار با استراتژی چندمرحله‌ای، خروجی JSON ساختاریافته،
   ذخیره‌سازی در نرم‌افزار/یادداشت فعال و فال‌بک محلی آفلاین.
   ===================================================================== */
(function () {
  const STORAGE_KEY = 'resipro_saved_mnemonics_v1';

  const PPE_SAMPLE_FA = [
    '۱. شستن دست',
    '۲. پوشیدن گان',
    '۳. گذاشتن کلاه',
    '۴. پوشیدن ماسک',
    '۵. محافظ صورت یا عینک',
    '۶. پوشیدن دستکش'
  ].join('\n');

  const PPE_SAMPLE_EN = [
    '1. Hand Hygiene',
    '2. Gown',
    '3. Cap',
    '4. Mask',
    '5. Face Shield or Goggles',
    '6. Gloves'
  ].join('\n');

  const TONE_OPTIONS = [
    { value: 'بالینی و فوریت‌ها', label: 'بالینی و فوریت‌ها (کدهای استاندارد)' },
    { value: 'شعرک و قافیه‌دار', label: 'شعرک و قافیه‌دار (ریتمیک و ماندگار)' },
    { value: 'تصویرسازی و داستانک', label: 'تصویرسازی ذهنی و داستانک (کاخ حافظه)' },
    { value: 'طنز بخش بیمارستانی', label: 'طنز بخش بیمارستانی (شوخ و کشیک‌پسند)' },
    { value: 'فوق‌کوتاه شب امتحان', label: 'فوق‌کوتاه شب امتحان (مرور ۳ ثانیه‌ای)' },
    { value: 'آزمون دستیاری و کنکوری', label: 'آزمون دستیاری و کنکوری (تست‌محور)' }
  ];

  const STYLE_LABELS = {
    acronym: 'سرواژه',
    phrase: 'عبارت ترکیبی',
    sentence: 'جمله یادآور'
  };

  // Client-side instant cache for repeated first-attempt queries (0ms response)
  const CLIENT_CACHE = new Map();
  let activeFetchController = null;
  let activeSpeechController = null;
  const activeRejectControllers = new Map();

  function abortAllMnemonicRequests() {
    if (activeFetchController) {
      try { activeFetchController.abort(); } catch {}
      activeFetchController = null;
    }
    if (activeSpeechController) {
      try { activeSpeechController.abort(); } catch {}
      activeSpeechController = null;
    }
    for (const ctrl of activeRejectControllers.values()) {
      try { ctrl.abort(); } catch {}
    }
    activeRejectControllers.clear();
  }

  const mnState = {
    isOpen: false,
    activeTab: 'generator', // 'generator' | 'saved'
    rawText: '',
    language: 'fa', // 'fa' | 'en'
    style: 'hybrid', // 'hybrid' | 'acronym' | 'sentence'
    tone: 'بالینی و فوریت‌ها',
    customHook: '',
    attemptIndex: 1,
    inputSignature: '',
    generatedHistory: [],
    suggestions: [], // [{ uid, code, style, meaning, mapping, attemptTag, isLocalFallback, loading }]
    lastStrategyLabel: '',
    loading: false,
    parsingSpeech: false,
    errorMsg: '',
    offlineFallbackOffered: false,
    // Voice state
    isListening: false,
    speechSupported: Boolean(window.SpeechRecognition || window.webkitSpeechRecognition),
    recognition: null,
    mediaStream: null,
    mediaRecorder: null,
    audioChunks: [],
    audioMimeType: 'audio/webm',
    recordingSec: 0,
    recordingTimer: null,
    skipNextAudioProcess: false,
    speechFinalTranscript: '',
    speechInterimTranscript: '',
    // Active host app context when opened from quiz/lesson/notes
    context: null, // { type: 'question' | 'lesson' | 'general', questionId?, lessonId?, title? }
    // Self-Quiz state (strictly inside mnemonic modal)
    quiz: {
      active: false,
      returnTab: 'generator',
      mode: 'order', // 'order' | 'flashcard'
      queue: [],
      queueIndex: 0,
      item: null,
      // Order mode
      stepIdx: 0,
      options: [], // [{ origIdx, text, done }]
      wrongOptIdx: -1,
      mistakes: 0,
      missedStepIndices: [],
      showHint: false,
      // Flashcard mode
      fcQueue: [], // indices into mapping
      fcRevealed: false,
      fcKnownCount: 0,
      fcTotalInitial: 0,
      // Timing & completion
      startedAt: 0,
      finished: false,
      elapsedSec: 0
    }
  };

  function toFa(n) {
    return typeof faNum === 'function' ? faNum(n) : String(n);
  }

  function safeEsc(str) {
    if (typeof esc === 'function') return esc(str);
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function cleanStepLine(line) {
    return String(line || '')
      .replace(/^\s*(?:[\d۰-۹٠-٩]+[\s.)\-–—:]+|[•●▪▫◆◇■□\-–—*+]+\s*)/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseSteps(text) {
    return String(text || '')
      .split(/\r?\n/)
      .map(cleanStepLine)
      .filter(Boolean)
      .slice(0, 20);
  }

  function normalizeCodeKey(code) {
    return String(code || '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/[\u200c\u200f\s\-_.,:;!?،؛«»"'()[\]{}]+/g, '')
      .trim()
      .toLowerCase();
  }

  function computeInputSignature(items, lang) {
    return `${lang}::${items.map((x) => x.toLowerCase()).join('|')}`;
  }

  let mnUidSeq = 0;
  function nextMnUid(prefix) {
    mnUidSeq += 1;
    return `${prefix}-${Date.now().toString(36)}-${mnUidSeq.toString(36)}`;
  }

  function loadSavedMnemonics() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((x) => x && typeof x === 'object' && typeof x.code === 'string')
        .map((x) => ({
          ...x,
          mapping: Array.isArray(x.mapping) ? x.mapping : [],
          steps: Array.isArray(x.steps) ? x.steps : []
        }));
    } catch {
      return [];
    }
  }

  function persistSavedMnemonics(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 120)));
    } catch {}
    // Notify host views (e.g., Bookmarks/Notes view) if open
    try {
      if (typeof state !== 'undefined' && state.currentView === 'bookmarks' && typeof renderBookmarksView === 'function') {
        renderBookmarksView();
      }
    } catch {}
  }

  function isSavedCode(code) {
    const key = normalizeCodeKey(code);
    return loadSavedMnemonics().some((item) => normalizeCodeKey(item.code) === key);
  }

  function formatMnemonicPlainText(item) {
    const styleName = STYLE_LABELS[item.style] || 'سرواژه';
    const mappingLines = (item.mapping || [])
      .map((m, idx) => `${toFa(idx + 1)}. [${m.token}] ← ${m.item}`)
      .join('\n');
    return [
      `رمز یادآور (${styleName}): ${item.code}`,
      item.meaning ? `توضیح: ${item.meaning}` : '',
      mappingLines
    ].filter(Boolean).join('\n');
  }

  function extractInitialLetter(step, language) {
    const text = String(step || '').trim();
    if (!text) return '•';
    if (language === 'en') {
      const enMatch = text.match(/\(([A-Za-z][^)]+)\)/) || text.match(/[A-Za-z][A-Za-z0-9]*/);
      if (enMatch) return (enMatch[1] || enMatch[0]).trim().charAt(0).toUpperCase();
    }
    const faMatch = text.match(/[\u0621-\u064A\u067E\u0686\u0698\u06AF\u06A9\u06CC\u0622A-Za-z]/);
    return faMatch ? faMatch[0].toUpperCase() : text.charAt(0);
  }

  function buildLocalInitialLettersFallback(items, language) {
    const letters = items.map((step) => extractInitialLetter(step, language));
    const code = language === 'en' ? letters.join('') : letters.join('‌');
    const spaced = letters.join(' - ');
    return {
      uid: nextMnUid('mn-local'),
      code: language === 'en' ? code : `${code} (${spaced})`,
      style: 'acronym',
      meaning: language === 'en'
        ? 'Offline local fallback extracted strictly from the initial letters in order.'
        : 'استخراج محلی و بدون نیاز به اینترنت از حروف اول مراحل دقیقاً به ترتیب ورودی (برای استفاده فوری در حالت آفلاین).',
      mapping: items.map((step, i) => ({
        token: letters[i],
        item: step
      })),
      attemptTag: 1,
      isLocalFallback: true,
      loading: false
    };
  }

  function splitSpeechLocally(transcript, language) {
    const cleaned = String(transcript || '')
      .replace(/(?:^|\s)(?:اول|ابتدا|بعدش|بعد از اون|بعد|سپس|هم بذار|هم بپوش|بذار|بپوش|آخر سر|در آخر|و آخر|آخرش)(?=\s|$|[،,;])/g, '\n')
      .replace(/[،,;]+/g, '\n')
      .replace(/\s+و\s+/g, '\n');
    const parts = cleaned
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
      .slice(0, 20);
    if (parts.length < 2) return String(transcript || '').trim();
    return parts.map((step, idx) => (language === 'en' ? `${idx + 1}. ${step}` : `${toFa(idx + 1)}. ${step}`)).join('\n');
  }

  function detectActiveHostContext(explicitCtx) {
    if (explicitCtx && typeof explicitCtx === 'object') return explicitCtx;
    try {
      if (typeof state !== 'undefined') {
        if (state.currentView === 'quiz-runner' && state.quiz && Array.isArray(state.quiz.questions)) {
          const q = state.quiz.questions[state.quiz.index];
          if (q && q.id) {
            return {
              type: 'question',
              questionId: q.id,
              title: q.subtopic ? `یادداشت سوال: ${q.subtopic}` : 'یادداشت سوال فعال'
            };
          }
        }
        if (state.currentView === 'lesson-reader' && state.activeLesson) {
          return {
            type: 'lesson',
            lessonId: state.activeLesson.id,
            title: `خلاصه درسنامه: ${state.activeLesson.title}`
          };
        }
      }
    } catch {}
    return { type: 'general', title: 'دفترچه خلاصه و رمزگذاری‌ها' };
  }

  // ================= Modal DOM Shell =================
  function ensureModalMounted() {
    if (document.getElementById('mnemonicOverlay')) return;
    const overlay = document.createElement('div');
    overlay.id = 'mnemonicOverlay';
    overlay.className = 'mn-overlay hidden';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML = `
      <div id="mnemonicModal" class="mn-modal" role="dialog" aria-modal="true" aria-labelledby="mnModalTitle">
        <div class="mn-handle-bar" aria-hidden="true"><span></span></div>
        <header class="mn-header">
          <div class="mn-header-right">
            <div class="mn-brand-icon" aria-hidden="true">
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none">
                <path d="M4.5 16.5L8.2 7.5L11.9 16.5M5.8 13.5H10.6" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M14.5 8.5H19.5M17 6V11" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
                <path d="M14 16.5C15.2 14.8 18.8 14.8 20 16.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
              </svg>
            </div>
            <div class="mn-title-group">
              <h2 id="mnModalTitle" class="mn-title">سرواژه‌ساز هوشمند</h2>
              <p id="mnContextSub" class="mn-subtitle">تبدیل مراحل بالینی به سرواژه و جمله یادآور ماندگار</p>
            </div>
          </div>
          <div class="mn-header-left">
            <div class="mn-tab-switch" role="tablist" aria-label="بخش‌های سرواژه‌ساز">
              <button type="button" class="mn-tab-btn active" role="tab" data-mn-tab="generator">ساخت رمز</button>
              <button type="button" class="mn-tab-btn" role="tab" data-mn-tab="saved">
                ذخیره‌شده‌ها <span id="mnSavedCount" class="tabular-nums">۰</span>
              </button>
            </div>
            <button type="button" id="mnCloseBtn" class="icon-btn small" aria-label="بستن سرواژه‌ساز">
              <span class="material-symbols-rounded">close</span>
            </button>
          </div>
        </header>
        <div id="mnBody" class="mn-body"></div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeMnemonicModal();
    });
    document.getElementById('mnCloseBtn')?.addEventListener('click', closeMnemonicModal);
    overlay.querySelectorAll('[data-mn-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mnState.quiz.active = false;
        mnState.activeTab = btn.dataset.mnTab;
        renderMnemonicBody();
      });
    });
    document.addEventListener('keydown', (e) => {
      if (!mnState.isOpen) return;
      if (e.key === 'Escape') {
        if (mnState.quiz.active) {
          exitSelfQuiz();
          return;
        }
        closeMnemonicModal();
        return;
      }
      if (mnState.quiz.active && !mnState.quiz.finished) {
        const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        handleSelfQuizKeydown(e);
      }
    });
  }

  function openMnemonicModal(opts = {}) {
    ensureModalMounted();
    mnState.context = detectActiveHostContext(opts.context || (opts.questionId ? {
      type: 'question',
      questionId: opts.questionId,
      title: opts.contextTitle || 'یادداشت سوال فعال'
    } : opts.lessonId ? {
      type: 'lesson',
      lessonId: opts.lessonId,
      title: opts.contextTitle || 'خلاصه درسنامه فعال'
    } : null));

    if (typeof opts.prefillText === 'string' && opts.prefillText.trim()) {
      mnState.rawText = opts.prefillText.trim();
      syncInputSignature();
    }
    if (opts.tab === 'saved') {
      mnState.activeTab = 'saved';
    } else if (!mnState.activeTab) {
      mnState.activeTab = 'generator';
    }

    mnState.errorMsg = '';
    mnState.offlineFallbackOffered = false;
    mnState.isOpen = true;
    const overlay = document.getElementById('mnemonicOverlay');
    if (overlay) {
      overlay.classList.remove('hidden');
      overlay.setAttribute('aria-hidden', 'false');
      requestAnimationFrame(() => overlay.classList.add('open'));
    }
    renderMnemonicBody();
  }

  function closeMnemonicModal() {
    stopVoiceRecognition({ skipParse: true });
    abortAllMnemonicRequests();
    mnState.loading = false;
    mnState.parsingSpeech = false;
    mnState.quiz.active = false;
    mnState.isOpen = false;
    const overlay = document.getElementById('mnemonicOverlay');
    if (!overlay) return;
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    setTimeout(() => {
      if (!mnState.isOpen) overlay.classList.add('hidden');
    }, 240);
  }

  function syncInputSignature() {
    const items = parseSteps(mnState.rawText);
    const nextSig = computeInputSignature(items, mnState.language);
    if (nextSig !== mnState.inputSignature) {
      mnState.inputSignature = nextSig;
      mnState.generatedHistory = [];
      mnState.attemptIndex = 1;
      mnState.lastStrategyLabel = '';
    }
    return items;
  }

  function updateHeaderState() {
    const savedCount = loadSavedMnemonics().length;
    const countEl = document.getElementById('mnSavedCount');
    if (countEl) countEl.textContent = toFa(savedCount);

    const subEl = document.getElementById('mnContextSub');
    if (subEl) {
      if (mnState.context?.type === 'question') {
        subEl.textContent = `متصل به ${mnState.context.title} · درج مستقیم در یادداشت`;
      } else if (mnState.context?.type === 'lesson') {
        subEl.textContent = `متصل به ${mnState.context.title} · درج مستقیم در خلاصه`;
      } else {
        subEl.textContent = 'تبدیل مراحل بالینی به سرواژه و جمله یادآور ماندگار با هوش مصنوعی';
      }
    }

    document.querySelectorAll('[data-mn-tab]').forEach((btn) => {
      const active = btn.dataset.mnTab === mnState.activeTab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  // ================= Live Voice Typing & Dual-Engine Audio/Speech Parsing =================
  function formatRecTimer(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${toFa(String(m).padStart(2, '0'))}:${toFa(String(s).padStart(2, '0'))}`;
  }

  function pickSupportedAudioMime() {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
      return '';
    }
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
      'audio/ogg'
    ];
    for (const mime of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(mime)) return mime;
      } catch {}
    }
    return '';
  }

  function releaseMediaStream() {
    if (mnState.recordingTimer) {
      clearInterval(mnState.recordingTimer);
      mnState.recordingTimer = null;
    }
    if (mnState.mediaStream) {
      try {
        mnState.mediaStream.getTracks().forEach((t) => t.stop());
      } catch {}
      mnState.mediaStream = null;
    }
  }

  function startOptionalLivePreviewRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return;
    try {
      const rec = new SpeechRec();
      rec.lang = mnState.language === 'en' ? 'en-US' : 'fa-IR';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            finalChunk += transcript + ' ';
          } else {
            interimChunk += transcript;
          }
        }
        if (finalChunk) {
          mnState.speechFinalTranscript = (mnState.speechFinalTranscript + ' ' + finalChunk).trim();
        }
        mnState.speechInterimTranscript = interimChunk.trim();
        updateLiveVoiceDom();
      };

      // In iframes or browsers without Google Web Speech access, SpeechRecognition may emit
      // not-allowed / service-not-allowed / network. Silently detach it — MediaRecorder is active!
      rec.onerror = () => {
        if (mnState.recognition === rec) {
          mnState.recognition = null;
        }
      };

      rec.onend = () => {
        if (mnState.recognition === rec) {
          mnState.recognition = null;
        }
      };

      mnState.recognition = rec;
      rec.start();
    } catch {
      mnState.recognition = null;
    }
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = String(reader.result || '');
        const idx = result.indexOf(',');
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(new Error('خطا در خواندن فایل صوتی ضبط‌شده.'));
      reader.readAsDataURL(blob);
    });
  }

  async function startVoiceRecognition() {
    if (mnState.isListening) {
      stopVoiceRecognition({ skipParse: false });
      return;
    }

    mnState.errorMsg = '';
    mnState.speechFinalTranscript = '';
    mnState.speechInterimTranscript = '';
    mnState.audioChunks = [];
    mnState.recordingSec = 0;
    mnState.skipNextAudioProcess = false;

    const canRecordMedia = Boolean(
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function' &&
      typeof MediaRecorder !== 'undefined'
    );

    if (canRecordMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!mnState.isOpen) {
          try { stream.getTracks().forEach((t) => t.stop()); } catch {}
          return;
        }
        mnState.mediaStream = stream;

        const mime = pickSupportedAudioMime();
        const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        mnState.mediaRecorder = recorder;
        mnState.audioMimeType = (recorder.mimeType || mime || 'audio/webm').split(';')[0];

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            mnState.audioChunks.push(ev.data);
          }
        };

        recorder.onstop = () => {
          const shouldSkip = mnState.skipNextAudioProcess;
          const chunks = mnState.audioChunks.slice();
          const mimeType = mnState.audioMimeType || 'audio/webm';
          const liveTranscript = `${mnState.speechFinalTranscript} ${mnState.speechInterimTranscript}`.trim();

          mnState.audioChunks = [];
          mnState.mediaRecorder = null;
          mnState.isListening = false;
          releaseMediaStream();

          if (shouldSkip) {
            renderMnemonicBody();
            return;
          }

          if (liveTranscript.length >= 4) {
            processSpokenTranscript(liveTranscript);
            return;
          }

          const audioBlob = new Blob(chunks, { type: mimeType });
          if (audioBlob.size > 400) {
            processRecordedAudioBlob(audioBlob, mimeType);
          } else {
            mnState.errorMsg = 'صدایی ضبط نشد. لطفاً پس از زدن «تایپ صوتی» حداقل ۲ ثانیه صحبت کنید و سپس توقف بزنید.';
            renderMnemonicBody();
          }
        };

        recorder.start(250);
        mnState.isListening = true;
        mnState.recordingTimer = setInterval(() => {
          mnState.recordingSec += 1;
          const timerEl = document.getElementById('mnRecTimer');
          if (timerEl) timerEl.textContent = formatRecTimer(mnState.recordingSec);
          if (mnState.recordingSec >= 60) {
            stopVoiceRecognition({ skipParse: false });
          }
        }, 1000);

        // Optionally start Web Speech API strictly for live interim preview (never blocks recording)
        startOptionalLivePreviewRecognition();
        renderMnemonicBody();
        return;
      } catch (err) {
        releaseMediaStream();
        const name = err?.name || '';
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          mnState.errorMsg = 'هیچ میکروفونی روی دستگاه شما شناسایی نشد. اتصال میکروفون را بررسی کنید.';
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          mnState.errorMsg = 'میکروفون توسط برنامه دیگری در حال استفاده است. آن را ببندید و دوباره تلاش کنید.';
        } else if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
          mnState.errorMsg = 'دسترسی میکروفون توسط مرورگر یا فریم پیش‌نمایش مسدود شده است. اگر به تازگی مجوز داده‌اید، یک بار صفحه را رفرش کنید یا مجوز میکروفون مرورگر را در نوار آدرس روی Allow بگذارید.';
        } else {
          mnState.errorMsg = 'امکان شروع ضبط از میکروفون وجود نداشت. لطفاً دسترسی میکروفون را بررسی کنید.';
        }
        renderMnemonicBody();
        return;
      }
    }

    // Legacy fallback if MediaRecorder is unavailable
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      mnState.errorMsg = 'مرورگر شما از ضبط صدا و تایپ صوتی پشتیبانی نمی‌کند.';
      renderMnemonicBody();
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = mnState.language === 'en' ? 'en-US' : 'fa-IR';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      mnState.recognition = rec;
      mnState.isListening = true;

      rec.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) finalChunk += transcript + ' ';
          else interimChunk += transcript;
        }
        if (finalChunk) mnState.speechFinalTranscript = (mnState.speechFinalTranscript + ' ' + finalChunk).trim();
        mnState.speechInterimTranscript = interimChunk.trim();
        updateLiveVoiceDom();
      };
      rec.onerror = () => {
        mnState.isListening = false;
        mnState.recognition = null;
        mnState.errorMsg = 'دسترسی میکروفون در مرورگر تایید نشد. لطفاً مجوز میکروفون را بررسی و صفحه را رفرش کنید.';
        renderMnemonicBody();
      };
      rec.onend = () => {
        const wasListening = mnState.isListening;
        const captured = `${mnState.speechFinalTranscript} ${mnState.speechInterimTranscript}`.trim();
        mnState.isListening = false;
        mnState.recognition = null;
        if (wasListening && captured.length >= 3) processSpokenTranscript(captured);
        else renderMnemonicBody();
      };
      rec.start();
      renderMnemonicBody();
    } catch {
      mnState.isListening = false;
      mnState.recognition = null;
      mnState.errorMsg = 'امکان فعال‌سازی میکروفون وجود نداشت.';
      renderMnemonicBody();
    }
  }

  function stopVoiceRecognition({ skipParse = false } = {}) {
    mnState.skipNextAudioProcess = Boolean(skipParse);

    if (mnState.recognition) {
      const rec = mnState.recognition;
      mnState.recognition = null;
      try {
        rec.stop();
      } catch {}
    }

    if (mnState.mediaRecorder) {
      const recorder = mnState.mediaRecorder;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
          return; // recorder.onstop handles cleanup & processing
        } catch {}
      }
      mnState.mediaRecorder = null;
    }

    releaseMediaStream();

    const captured = `${mnState.speechFinalTranscript} ${mnState.speechInterimTranscript}`.trim();
    const wasListening = mnState.isListening;
    mnState.isListening = false;

    if (skipParse) {
      mnState.speechFinalTranscript = '';
      mnState.speechInterimTranscript = '';
      return;
    }

    if (wasListening && captured.length >= 3) {
      processSpokenTranscript(captured);
    } else {
      renderMnemonicBody();
    }
  }

  function updateLiveVoiceDom() {
    const liveEl = document.getElementById('mnVoiceLiveTranscript');
    if (!liveEl) return;
    const combined = `${mnState.speechFinalTranscript} ${mnState.speechInterimTranscript}`.trim();
    liveEl.textContent = combined || 'در حال ضبط صدا... مراحل را به ترتیب بگویید و در پایان «توقف و مرتب‌سازی» را بزنید';
  }

  async function processRecordedAudioBlob(blob, mimeType) {
    if (activeSpeechController) {
      try { activeSpeechController.abort(); } catch {}
    }
    const controller = new AbortController();
    activeSpeechController = controller;

    mnState.parsingSpeech = true;
    mnState.errorMsg = '';
    renderMnemonicBody();

    try {
      if (!navigator.onLine) {
        throw new Error('برای تبدیل صدای ضبط‌شده به فهرست مراحل، اتصال اینترنت لازم است.');
      }

      const audioBase64 = await blobToBase64(blob);
      if (controller.signal.aborted || !mnState.isOpen) return;

      const res = await fetch('/api/mnemonic/transcribe-audio', {
        method: 'POST',
        headers: buildRequestHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          audioBase64,
          mimeType,
          language: mnState.language
        })
      });
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted || !mnState.isOpen) return;
      if (!res.ok) {
        throw new Error(data.error || 'خطا در تبدیل صدا به متن مراحل.');
      }

      mnState.rawText = data.numberedText || (Array.isArray(data.steps) ? data.steps.join('\n') : (data.transcript || ''));
      mnState.parsingSpeech = false;
      const detected = syncInputSignature();
      if (typeof showToast === 'function') {
        showToast(
          data.detectedTopic
            ? `گفتار شما به ${toFa(detected.length)} مرحله (${data.detectedTopic}) تبدیل شد.`
            : `${toFa(detected.length)} مرحله از صدای شما استخراج و مرتب شد.`,
          'success'
        );
      }
      renderMnemonicBody();

      if (detected.length >= 2 && mnState.isOpen && !controller.signal.aborted) {
        await generateSuggestions({ isRegenerate: false });
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!mnState.isOpen) return;
      mnState.parsingSpeech = false;
      mnState.errorMsg = err.message || 'خطا در پردازش صدای ضبط‌شده.';
      renderMnemonicBody();
    } finally {
      if (activeSpeechController === controller) {
        activeSpeechController = null;
        if (mnState.parsingSpeech) {
          mnState.parsingSpeech = false;
          if (mnState.isOpen) renderMnemonicBody();
        }
      }
    }
  }

  async function processSpokenTranscript(rawTranscript) {
    if (activeSpeechController) {
      try { activeSpeechController.abort(); } catch {}
    }
    const controller = new AbortController();
    activeSpeechController = controller;

    mnState.parsingSpeech = true;
    mnState.errorMsg = '';
    renderMnemonicBody();

    try {
      if (!navigator.onLine) {
        throw new Error('اتصال اینترنت برقرار نیست.');
      }
      const res = await fetch('/api/mnemonic/parse-speech', {
        method: 'POST',
        headers: buildRequestHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          transcript: rawTranscript,
          language: mnState.language
        })
      });
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted || !mnState.isOpen) return;
      if (!res.ok) {
        throw new Error(data.error || 'خطا در مرتب‌سازی هوشمند گفتار.');
      }

      mnState.rawText = data.numberedText || (Array.isArray(data.steps) ? data.steps.join('\n') : rawTranscript);
      mnState.parsingSpeech = false;
      const detected = syncInputSignature();
      if (typeof showToast === 'function') {
        showToast(
          data.detectedTopic
            ? `گفتار به ${toFa(detected.length)} مرحله تمیز (${data.detectedTopic}) تبدیل شد.`
            : `${toFa(detected.length)} مرحله از گفتار استخراج و مرتب شد.`,
          'success'
        );
      }
      renderMnemonicBody();

      // Automatically trigger acronym generation right after AI speech parsing
      if (detected.length >= 2 && mnState.isOpen && !controller.signal.aborted) {
        await generateSuggestions({ isRegenerate: false });
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!mnState.isOpen) return;
      // Transparent local fallback so spoken text is never lost
      const fallbackText = splitSpeechLocally(rawTranscript, mnState.language);
      mnState.rawText = typeof fallbackText === 'string' ? fallbackText : rawTranscript;
      mnState.parsingSpeech = false;
      mnState.errorMsg = `${err.message || 'خطا در پردازش هوشمند گفتار'} — متن گفتاری به‌صورت محلی تفکیک شد و می‌توانید ویرایش کنید.`;
      syncInputSignature();
      renderMnemonicBody();
    } finally {
      if (activeSpeechController === controller) {
        activeSpeechController = null;
        if (mnState.parsingSpeech) {
          mnState.parsingSpeech = false;
          if (mnState.isOpen) renderMnemonicBody();
        }
      }
    }
  }

  function buildRequestHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    try {
      if (typeof state !== 'undefined' && state.token) {
        headers.Authorization = `Bearer ${state.token}`;
      }
    } catch {}
    return headers;
  }

  // ================= Gemini Generation & Anti-Repetition Engine =================
  function buildClientCacheKey(items) {
    return JSON.stringify([
      mnState.language,
      mnState.style,
      mnState.tone,
      String(mnState.customHook || '').trim().toLowerCase(),
      items.map((x) => x.toLowerCase())
    ]);
  }

  async function generateSuggestions({ isRegenerate = false } = {}) {
    const items = syncInputSignature();
    if (items.length < 2) {
      mnState.errorMsg = 'لطفاً حداقل ۲ مرحله یا مورد (هر مورد در یک خط) وارد کنید.';
      renderMnemonicBody();
      return;
    }

    if (isRegenerate) {
      mnState.attemptIndex = (mnState.attemptIndex || 1) + 1;
    } else if (mnState.suggestions.length === 0) {
      mnState.attemptIndex = 1;
    }

    // Instant client-side cache hit for first-attempt repeat clicks
    const canUseClientCache = !isRegenerate && mnState.attemptIndex === 1 && mnState.generatedHistory.length === 0;
    const clientKey = canUseClientCache ? buildClientCacheKey(items) : '';
    if (canUseClientCache && CLIENT_CACHE.has(clientKey)) {
      const cached = CLIENT_CACHE.get(clientKey);
      mnState.errorMsg = '';
      mnState.offlineFallbackOffered = false;
      mnState.lastStrategyLabel = cached.strategyLabel || '';
      mnState.suggestions = cached.suggestions.map((s, idx) => ({
        ...s,
        uid: `mn-${Date.now().toString(36)}-${idx}`,
        loading: false
      }));
      mnState.suggestions.forEach((s) => {
        if (s.code && !mnState.generatedHistory.includes(s.code)) {
          mnState.generatedHistory.push(s.code);
        }
      });
      renderMnemonicBody();
      return;
    }

    if (activeFetchController) {
      try { activeFetchController.abort(); } catch {}
    }
    for (const ctrl of activeRejectControllers.values()) {
      try { ctrl.abort(); } catch {}
    }
    activeRejectControllers.clear();
    const controller = new AbortController();
    activeFetchController = controller;
    const requestSig = mnState.inputSignature;

    mnState.loading = true;
    mnState.errorMsg = '';
    mnState.offlineFallbackOffered = false;
    renderMnemonicBody();

    try {
      if (!navigator.onLine) {
        throw new Error('دستگاه شما در حالت آفلاین است و امکان ارتباط با هوش مصنوعی وجود ندارد.');
      }

      const res = await fetch('/api/mnemonic', {
        method: 'POST',
        headers: buildRequestHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          items,
          language: mnState.language,
          style: mnState.style,
          tone: mnState.tone,
          customHook: mnState.customHook.trim(),
          attemptIndex: mnState.attemptIndex,
          generatedHistory: mnState.generatedHistory,
          count: 3
        })
      });
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted || !mnState.isOpen || mnState.inputSignature !== requestSig) return;
      if (!res.ok) {
        throw new Error(data.error || 'خطا در دریافت پیشنهاد از سرور هوش مصنوعی.');
      }

      const list = Array.isArray(data.suggestions) ? data.suggestions : [];
      if (!list.length) {
        throw new Error('پیشنهاد جدیدی از هوش مصنوعی دریافت نشد. دوباره تلاش کنید.');
      }

      const attemptTag = mnState.attemptIndex;
      mnState.lastStrategyLabel = data.strategy?.labelFa || '';

      list.forEach((s) => {
        if (s.code && !mnState.generatedHistory.includes(s.code)) {
          mnState.generatedHistory.push(s.code);
        }
      });

      const mapped = list.map((s, idx) => ({
        uid: `mn-${Date.now().toString(36)}-${idx}`,
        code: s.code,
        style: s.style || 'acronym',
        meaning: s.meaning || '',
        mapping: Array.isArray(s.mapping) ? s.mapping : [],
        attemptTag,
        isLocalFallback: false,
        loading: false
      }));
      mnState.suggestions = mapped;

      if (canUseClientCache && clientKey) {
        if (CLIENT_CACHE.size > 40) {
          const oldest = CLIENT_CACHE.keys().next().value;
          if (oldest !== undefined) CLIENT_CACHE.delete(oldest);
        }
        CLIENT_CACHE.set(clientKey, {
          strategyLabel: mnState.lastStrategyLabel,
          suggestions: mapped
        });
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!mnState.isOpen || mnState.inputSignature !== requestSig) return;
      mnState.errorMsg = err.message || 'خطا در ارتباط با هوش مصنوعی.';
      mnState.offlineFallbackOffered = true;
      // Provide immediate local initial-letter fallback alongside clear error banner so user is never blocked
      const fallbackCard = buildLocalInitialLettersFallback(items, mnState.language);
      mnState.suggestions = [fallbackCard];
    } finally {
      if (activeFetchController === controller) {
        activeFetchController = null;
        mnState.loading = false;
        if (mnState.isOpen) renderMnemonicBody();
      }
    }
  }

  async function rejectSingleSuggestion(uid) {
    const idx = mnState.suggestions.findIndex((s) => s.uid === uid);
    if (idx < 0) return;

    const target = mnState.suggestions[idx];
    if (target.loading) return;

    const items = syncInputSignature();
    if (items.length < 2) return;
    const requestSig = mnState.inputSignature;

    const prevCtrl = activeRejectControllers.get(uid);
    if (prevCtrl) {
      try { prevCtrl.abort(); } catch {}
    }
    const controller = new AbortController();
    activeRejectControllers.set(uid, controller);

    // Immediately add rejected code to blacklist history
    if (target.code && !mnState.generatedHistory.includes(target.code)) {
      mnState.generatedHistory.push(target.code);
    }
    // Also ensure all currently displayed codes are in blacklist so replacement is genuinely distinct
    mnState.suggestions.forEach((s) => {
      if (s.code && !mnState.generatedHistory.includes(s.code)) {
        mnState.generatedHistory.push(s.code);
      }
    });

    mnState.attemptIndex = (mnState.attemptIndex || 1) + 1;
    const nextAttempt = mnState.attemptIndex;

    mnState.suggestions[idx] = { ...target, loading: true };
    mnState.errorMsg = '';
    renderMnemonicBody();

    try {
      if (!navigator.onLine) {
        throw new Error('برای دریافت ایده متفاوت، اتصال اینترنت لازم است.');
      }

      const res = await fetch('/api/mnemonic', {
        method: 'POST',
        headers: buildRequestHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          items,
          language: mnState.language,
          style: mnState.style,
          tone: mnState.tone,
          customHook: mnState.customHook.trim(),
          attemptIndex: nextAttempt,
          generatedHistory: mnState.generatedHistory,
          count: 1
        })
      });
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted || !mnState.isOpen || mnState.inputSignature !== requestSig) return;
      if (!res.ok) {
        throw new Error(data.error || 'خطا در تولید ایده جایگزین.');
      }

      const fresh = Array.isArray(data.suggestions) ? data.suggestions[0] : null;
      if (!fresh) {
        throw new Error('ایده جدیدی دریافت نشد؛ دوباره امتحان کنید.');
      }

      if (fresh.code && !mnState.generatedHistory.includes(fresh.code)) {
        mnState.generatedHistory.push(fresh.code);
      }
      mnState.lastStrategyLabel = data.strategy?.labelFa || mnState.lastStrategyLabel;

      const currentIdx = mnState.suggestions.findIndex((s) => s.uid === uid);
      if (currentIdx >= 0) {
        mnState.suggestions[currentIdx] = {
          uid: `mn-${Date.now().toString(36)}-alt`,
          code: fresh.code,
          style: fresh.style || 'sentence',
          meaning: fresh.meaning || '',
          mapping: Array.isArray(fresh.mapping) ? fresh.mapping : [],
          attemptTag: nextAttempt,
          isLocalFallback: false,
          loading: false
        };
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!mnState.isOpen || mnState.inputSignature !== requestSig) return;
      const currentIdx = mnState.suggestions.findIndex((s) => s.uid === uid);
      if (currentIdx >= 0) {
        mnState.suggestions[currentIdx] = { ...mnState.suggestions[currentIdx], loading: false };
      }
      mnState.errorMsg = err.message || 'خطا در دریافت ایده جدید.';
    } finally {
      if (activeRejectControllers.get(uid) === controller) {
        activeRejectControllers.delete(uid);
        if (mnState.isOpen) renderMnemonicBody();
      }
    }
  }

  // ================= Card Actions: Copy, Insert to App/Summary, Save =================
  async function copySuggestionText(item, btnEl) {
    const formatted = formatMnemonicPlainText(item);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(formatted);
      } else {
        const ta = document.createElement('textarea');
        ta.value = formatted;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      if (btnEl) {
        if (!btnEl.dataset.origHtml) btnEl.dataset.origHtml = btnEl.innerHTML;
        if (btnEl._copyTimer) clearTimeout(btnEl._copyTimer);
        btnEl.classList.add('mn-copied');
        btnEl.innerHTML = `<span class="material-symbols-rounded" style="font-size:16px;">check</span><span>کپی شد</span>`;
        btnEl._copyTimer = setTimeout(() => {
          btnEl._copyTimer = null;
          btnEl.classList.remove('mn-copied');
          btnEl.innerHTML = btnEl.dataset.origHtml;
        }, 1800);
      }
      if (typeof showToast === 'function') showToast('متن سرواژه در حافظه کپی شد.', 'success');
    } catch {
      if (typeof showToast === 'function') showToast('کپی خودکار توسط مرورگر مسدود شد.', 'error');
    }
  }

  function toggleSaveSuggestion(item, { markSummary = false } = {}) {
    const list = loadSavedMnemonics();
    const key = normalizeCodeKey(item.code);
    const existingIdx = list.findIndex((x) => normalizeCodeKey(x.code) === key);

    if (existingIdx >= 0 && !markSummary) {
      list.splice(existingIdx, 1);
      persistSavedMnemonics(list);
      if (typeof showToast === 'function') showToast('از فهرست ذخیره‌شده‌ها حذف شد.');
      renderMnemonicBody();
      return false;
    }

    const entry = {
      id: existingIdx >= 0 ? list[existingIdx].id : nextMnUid('mn-save'),
      code: item.code,
      style: item.style || 'acronym',
      meaning: item.meaning || '',
      mapping: Array.isArray(item.mapping) ? item.mapping : [],
      language: mnState.language,
      tone: mnState.tone,
      steps: parseSteps(mnState.rawText),
      inSummary: markSummary || Boolean(list[existingIdx]?.inSummary),
      contextLabel: mnState.context?.title || 'خلاصه بالینی',
      createdAt: existingIdx >= 0 ? list[existingIdx].createdAt : new Date().toISOString()
    };

    if (existingIdx >= 0) {
      list[existingIdx] = entry;
    } else {
      list.unshift(entry);
    }
    persistSavedMnemonics(list);
    if (!markSummary && typeof showToast === 'function') {
      showToast('در آرشیو سرواژه‌های ذخیره‌شده ثبت شد.', 'success');
    }
    renderMnemonicBody();
    return true;
  }

  async function insertSuggestionIntoApp(item) {
    const formatted = formatMnemonicPlainText(item);
    const ctx = mnState.context || detectActiveHostContext();

    // 1) If active question note exists (Quiz Runner), inject directly into its note textarea + persist
    if (ctx?.type === 'question' && ctx.questionId) {
      const qId = ctx.questionId;
      const noteEl = document.getElementById(`noteInput-${qId}`);
      const prevVal = noteEl
        ? noteEl.value.trim()
        : (typeof getQuestionPersonalNote === 'function' ? getQuestionPersonalNote(qId, '') : '');
      const nextVal = prevVal ? `${prevVal}\n\n${formatted}` : formatted;

      if (noteEl) {
        noteEl.value = nextVal;
      }

      try {
        if (typeof state !== 'undefined' && state.user && typeof api === 'function') {
          await api('/api/progress/note', {
            method: 'POST',
            body: JSON.stringify({ questionId: qId, note: nextVal })
          });
        } else if (typeof state !== 'undefined' && state.guestProgress) {
          if (!state.guestProgress.notes) state.guestProgress.notes = {};
          state.guestProgress.notes[qId] = nextVal;
          if (typeof saveGuestProgress === 'function') saveGuestProgress();
        }
        const badge = document.getElementById(`noteSavedBadge-${qId}`);
        if (badge) badge.textContent = 'ذخیره‌شده ✓';
        toggleSaveSuggestion(item, { markSummary: true });
        if (typeof showToast === 'function') {
          showToast('سرواژه مستقیماً به یادداشت شخصی همین تست اضافه و ذخیره شد.', 'success');
        }
        return;
      } catch (err) {
        const badge = document.getElementById(`noteSavedBadge-${qId}`);
        if (badge) badge.textContent = 'ذخیره‌نشده (خطا)';
        if (typeof showToast === 'function') {
          showToast(`${err.message || 'خطا در ذخیره یادداشت تست.'} — متن در کادر یادداشت قرار گرفت اما هنوز ذخیره نشده است.`, 'error');
        }
        return;
      }
    }

    // 2) If active lesson reader is open, attach to summary list & notify lesson view
    if (ctx?.type === 'lesson' && ctx.lessonId) {
      toggleSaveSuggestion(item, { markSummary: true });
      window.dispatchEvent(new CustomEvent('resipro:mnemonic-added', {
        detail: { lessonId: ctx.lessonId, item }
      }));
      if (typeof showToast === 'function') {
        showToast('سرواژه به خلاصه همین درسنامه و بخش بوکمارک و یادداشت اضافه شد.', 'success');
      }
      return;
    }

    // 3) General app-wide insertion: save directly into the app's Summary / Bookmarks & Notes archive
    toggleSaveSuggestion(item, { markSummary: true });
    if (typeof showToast === 'function') {
      showToast('به خلاصه‌های بالینی نرم‌افزار (بخش بوکمارک و یادداشت) اضافه شد.', 'success');
    }
  }

  function removeSavedMnemonic(id) {
    const next = loadSavedMnemonics().filter((x) => x.id !== id);
    persistSavedMnemonics(next);
    if (typeof showToast === 'function') showToast('سرواژه از فهرست حذف شد.');
    renderMnemonicBody();
  }

  // ================= Fast & Simple Self-Quiz Engine (داخل تب سرواژه‌ساز) =================
  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function prepareQuizRound(item, mode) {
    const mapping = Array.isArray(item?.mapping) ? item.mapping : [];
    const options = shuffleArray(
      mapping.map((m, origIdx) => ({
        origIdx,
        text: m.item,
        done: false
      }))
    );
    const q = mnState.quiz;
    q.item = item;
    q.mode = mode || q.mode || 'order';
    q.stepIdx = 0;
    q.options = options;
    q.wrongOptIdx = -1;
    q.mistakes = 0;
    q.missedStepIndices = [];
    q.showHint = false;
    q.fcQueue = mapping.map((_, i) => i);
    q.fcRevealed = false;
    q.fcKnownCount = 0;
    q.fcTotalInitial = mapping.length;
    q.startedAt = Date.now();
    q.finished = false;
    q.elapsedSec = 0;
  }

  function startSelfQuiz(itemOrQueue, { startIndex = 0, targetId = null, mode = null } = {}) {
    const rawList = Array.isArray(itemOrQueue) ? itemOrQueue : [itemOrQueue];
    const validQueue = rawList.filter((it) => it && Array.isArray(it.mapping) && it.mapping.length >= 2);
    if (!validQueue.length) {
      if (typeof showToast === 'function') showToast('برای خودآزمون حداقل ۲ مرحله در سرواژه لازم است.');
      return;
    }
    stopVoiceRecognition({ skipParse: true });
    const q = mnState.quiz;
    q.active = true;
    q.returnTab = mnState.activeTab;
    q.queue = validQueue;
    const resolvedIdx = targetId ? validQueue.findIndex((it) => it.id === targetId || it.uid === targetId) : -1;
    const finalIdx = resolvedIdx >= 0 ? resolvedIdx : startIndex;
    q.queueIndex = Math.max(0, Math.min(validQueue.length - 1, finalIdx));
    prepareQuizRound(validQueue[q.queueIndex], mode || q.mode || 'order');
    renderMnemonicBody();
  }

  function exitSelfQuiz() {
    mnState.quiz.active = false;
    mnState.activeTab = mnState.quiz.returnTab || 'generator';
    renderMnemonicBody();
  }

  function switchSelfQuizMode(nextMode) {
    if (!mnState.quiz.active || !mnState.quiz.item) return;
    if (mnState.quiz.mode === nextMode && !mnState.quiz.finished) return;
    prepareQuizRound(mnState.quiz.item, nextMode);
    renderMnemonicBody();
  }

  function pickOrderOption(optPos) {
    const q = mnState.quiz;
    if (!q.active || q.finished || q.mode !== 'order') return;
    const opt = q.options[optPos];
    if (!opt || opt.done) return;

    if (opt.origIdx === q.stepIdx) {
      opt.done = true;
      q.wrongOptIdx = -1;
      q.stepIdx += 1;
      const total = (q.item.mapping || []).length;
      if (q.stepIdx >= total) {
        q.finished = true;
        q.elapsedSec = Math.max(1, Math.round((Date.now() - q.startedAt) / 1000));
      }
      renderMnemonicBody();
      return;
    }

    // Wrong tap: instant non-blocking feedback + record missed step
    q.mistakes += 1;
    if (!q.missedStepIndices.includes(q.stepIdx)) {
      q.missedStepIndices.push(q.stepIdx);
    }
    q.wrongOptIdx = optPos;
    renderMnemonicBody();
    setTimeout(() => {
      if (mnState.quiz.wrongOptIdx === optPos) {
        mnState.quiz.wrongOptIdx = -1;
        const btn = document.querySelector(`[data-mn-qopt="${optPos}"]`);
        if (btn) btn.classList.remove('is-wrong');
      }
    }, 360);
  }

  function revealFlashcardStep() {
    const q = mnState.quiz;
    if (!q.active || q.finished || q.mode !== 'flashcard' || q.fcRevealed) return;
    q.fcRevealed = true;
    renderMnemonicBody();
  }

  function gradeFlashcardStep(knewIt) {
    const q = mnState.quiz;
    if (!q.active || q.finished || q.mode !== 'flashcard' || !q.fcRevealed) return;
    const currentStepIdx = q.fcQueue.shift();
    if (knewIt) {
      q.fcKnownCount += 1;
    } else {
      q.mistakes += 1;
      if (!q.missedStepIndices.includes(currentStepIdx)) {
        q.missedStepIndices.push(currentStepIdx);
      }
      q.fcQueue.push(currentStepIdx);
    }
    q.fcRevealed = false;
    if (q.fcQueue.length === 0) {
      q.finished = true;
      q.elapsedSec = Math.max(1, Math.round((Date.now() - q.startedAt) / 1000));
    }
    renderMnemonicBody();
  }

  function handleSelfQuizKeydown(e) {
    const q = mnState.quiz;
    if (q.mode === 'flashcard') {
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        if (!q.fcRevealed) revealFlashcardStep();
        else gradeFlashcardStep(true);
      } else if (q.fcRevealed && (e.key === '1' || e.key === 'Enter')) {
        e.preventDefault();
        gradeFlashcardStep(true);
      } else if (q.fcRevealed && e.key === '2') {
        e.preventDefault();
        gradeFlashcardStep(false);
      }
      return;
    }
    if (q.mode === 'order' && /^[1-9]$/.test(e.key)) {
      const targetNum = Number(e.key) - 1;
      const remaining = q.options
        .map((opt, idx) => ({ opt, idx }))
        .filter((x) => !x.opt.done);
      if (remaining[targetNum]) {
        e.preventDefault();
        pickOrderOption(remaining[targetNum].idx);
      }
    }
  }

  function renderSelfQuizHtml() {
    const q = mnState.quiz;
    const item = q.item;
    if (!item) return '';
    const mapping = item.mapping || [];
    const total = mapping.length;
    const isLtrCode = !/[\u0600-\u06FF]/.test(item.code || '');
    const hasNextInQueue = q.queue.length > 1 && q.queueIndex < q.queue.length - 1;

    const progressPct = q.finished
      ? 100
      : q.mode === 'order'
        ? Math.round((q.stepIdx / Math.max(1, total)) * 100)
        : Math.round((q.fcKnownCount / Math.max(1, q.fcTotalInitial)) * 100);

    const progressText = q.finished
      ? 'تکمیل شد'
      : q.mode === 'order'
        ? `مرحله ${toFa(q.stepIdx + 1)} از ${toFa(total)}`
        : `${toFa(q.fcKnownCount)} از ${toFa(q.fcTotalInitial)} تسلط`;

    if (q.finished) {
      const accuracy = Math.max(0, Math.round((total / Math.max(1, total + q.mistakes)) * 100));
      const missedList = q.missedStepIndices.map((idx) => ({
        idx,
        token: mapping[idx]?.token || '',
        step: mapping[idx]?.item || ''
      }));

      return `
        <div class="mn-quiz-shell">
          <div class="mn-quiz-top">
            <button type="button" class="mn-quiz-back" id="mnQuizExitBtn">
              <span class="material-symbols-rounded" style="font-size:17px;">arrow_forward</span>
              <span>بازگشت</span>
            </button>
            <span class="mn-quiz-progress-label tabular-nums">${q.queue.length > 1 ? `کارت ${toFa(q.queueIndex + 1)} از ${toFa(q.queue.length)}` : 'نتیجه خودآزمون'}</span>
          </div>

          <div class="mn-quiz-finish-card">
            <div class="mn-quiz-finish-badge">${accuracy >= 85 ? 'عالی! مسلط شدی' : 'تمرین خوب بود'}</div>
            <div class="mn-code-showcase" dir="${isLtrCode ? 'ltr' : 'rtl'}">${safeEsc(item.code)}</div>

            <div class="mn-quiz-stats-row">
              <div class="mn-quiz-stat">
                <strong class="tabular-nums">${toFa(accuracy)}٪</strong>
                <span>دقت یادآوری</span>
              </div>
              <div class="mn-quiz-stat">
                <strong class="tabular-nums">${toFa(q.elapsedSec)} ثانیه</strong>
                <span>سرعت پاسخ</span>
              </div>
              <div class="mn-quiz-stat">
                <strong class="tabular-nums">${toFa(q.mistakes)}</strong>
                <span>خطا</span>
              </div>
            </div>

            ${missedList.length > 0 ? `
              <div class="mn-quiz-review-box">
                <div class="mn-quiz-review-title">مراحلی که نیاز به مرور مجدد داشتند:</div>
                <div class="mn-mapping-strip">
                  ${missedList.map((m) => `
                    <div class="mn-map-item is-missed">
                      <span class="mn-map-idx tabular-nums">${toFa(m.idx + 1)}</span>
                      <span class="mn-map-token">${safeEsc(m.token)}</span>
                      <span class="mn-map-arrow" aria-hidden="true">←</span>
                      <span class="mn-map-step">${safeEsc(m.step)}</span>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : `
              <p class="mn-quiz-perfect-note">بدون حتی یک خطا همه ${toFa(total)} مرحله را دقیق به ترتیب یادآوری کردی!</p>
            `}

            <div class="mn-quiz-finish-actions">
              <button type="button" class="btn btn-emerald" id="mnQuizRetryBtn">
                <span class="material-symbols-rounded" style="font-size:18px;">replay</span>
                <span>تکرار سریع</span>
              </button>
              ${hasNextInQueue ? `
                <button type="button" class="btn btn-primary" id="mnQuizNextBtn">
                  <span>سرواژه بعدی (${toFa(q.queueIndex + 2)}/${toFa(q.queue.length)})</span>
                  <span class="material-symbols-rounded" style="font-size:18px;">arrow_back</span>
                </button>
              ` : ''}
              <button type="button" class="btn btn-ghost" id="mnQuizDoneBtn">بازگشت به سرواژه‌ساز</button>
            </div>
          </div>
        </div>
      `;
    }

    const activeFcIndex = q.mode === 'flashcard' ? q.fcQueue[0] : 0;
    const activeFcEntry = mapping[activeFcIndex] || { token: '', item: '' };
    const remainingOptions = q.options
      .map((opt, idx) => ({ opt, idx }))
      .filter((x) => !x.opt.done);

    return `
      <div class="mn-quiz-shell">
        <div class="mn-quiz-top">
          <button type="button" class="mn-quiz-back" id="mnQuizExitBtn">
            <span class="material-symbols-rounded" style="font-size:17px;">arrow_forward</span>
            <span>بازگشت</span>
          </button>

          <div class="mn-seg-row cols-2 mn-quiz-mode-switch" role="tablist" aria-label="حالت خودآزمون">
            <button type="button" class="mn-seg-btn ${q.mode === 'order' ? 'active' : ''}" data-mn-qmode="order">چیدن ترتیبی</button>
            <button type="button" class="mn-seg-btn ${q.mode === 'flashcard' ? 'active' : ''}" data-mn-qmode="flashcard">فلش‌کارت سریع</button>
          </div>

          <span class="mn-quiz-progress-label tabular-nums">${progressText}</span>
        </div>

        <div class="mn-quiz-bar" aria-hidden="true">
          <div class="mn-quiz-bar-fill" style="width:${progressPct}%;"></div>
        </div>

        <div class="mn-quiz-cue-card">
          <div class="mn-quiz-cue-head">
            <span class="mn-style-label">رمز یادآور</span>
            ${item.meaning ? `
              <button type="button" class="mn-quiz-hint-btn" id="mnQuizHintBtn">
                <span class="material-symbols-rounded" style="font-size:15px;">lightbulb</span>
                <span>${q.showHint ? 'مخفی کردن راهنما' : 'نمایش راهنما'}</span>
              </button>
            ` : ''}
          </div>
          <div class="mn-code-showcase" dir="${isLtrCode ? 'ltr' : 'rtl'}">${safeEsc(item.code)}</div>
          ${q.showHint && item.meaning ? `<p class="mn-meaning">${safeEsc(item.meaning)}</p>` : ''}
        </div>

        ${q.mode === 'order' ? `
          <div class="mn-quiz-slots" aria-label="جایگاه مراحل به ترتیب">
            ${mapping.map((m, idx) => {
              const solved = idx < q.stepIdx;
              const current = idx === q.stepIdx;
              return `
                <div class="mn-quiz-slot ${solved ? 'is-solved' : current ? 'is-current' : 'is-locked'}">
                  <span class="mn-map-idx tabular-nums">${toFa(idx + 1)}</span>
                  <span class="mn-map-token">${safeEsc(m.token)}</span>
                  <span class="mn-map-arrow" aria-hidden="true">←</span>
                  <span class="mn-quiz-slot-val">${solved ? safeEsc(m.item) : (current ? 'مرحله بعدی را بزن...' : '؟')}</span>
                </div>
              `;
            }).join('')}
          </div>

          <div class="mn-quiz-prompt-line">
            مرحله <strong>${toFa(q.stepIdx + 1)}</strong> (کلید «<strong>${safeEsc(mapping[q.stepIdx]?.token || '')}</strong>») کدام است؟
          </div>

          <div class="mn-quiz-options-grid">
            ${remainingOptions.map(({ opt, idx }, visualPos) => `
              <button
                type="button"
                class="mn-quiz-opt-btn ${q.wrongOptIdx === idx ? 'is-wrong' : ''}"
                data-mn-qopt="${idx}"
              >
                <span class="mn-quiz-opt-key tabular-nums">${toFa(visualPos + 1)}</span>
                <span class="mn-quiz-opt-text">${safeEsc(opt.text)}</span>
              </button>
            `).join('')}
          </div>
        ` : `
          <div class="mn-fc-card ${q.fcRevealed ? 'is-revealed' : ''}" id="mnFcCard">
            <div class="mn-fc-step-meta">مرحله ${toFa(activeFcIndex + 1)} از ${toFa(total)}</div>
            <div class="mn-fc-token">${safeEsc(activeFcEntry.token)}</div>
            ${q.fcRevealed ? `
              <div class="mn-fc-answer">${safeEsc(activeFcEntry.item)}</div>
            ` : `
              <div class="mn-fc-hidden-hint">در ذهن خود مرحله را بگو، سپس لمس کن یا Space بزن</div>
            `}
          </div>

          ${q.fcRevealed ? `
            <div class="mn-fc-grade-row">
              <button type="button" class="mn-fc-grade-btn is-again" id="mnFcAgainBtn">
                <span class="material-symbols-rounded" style="font-size:18px;">refresh</span>
                <span>مرور دوباره (۲)</span>
              </button>
              <button type="button" class="mn-fc-grade-btn is-good" id="mnFcGoodBtn">
                <span class="material-symbols-rounded" style="font-size:18px;">check_circle</span>
                <span>بلد بودم (۱)</span>
              </button>
            </div>
          ` : `
            <button type="button" class="btn btn-emerald mn-fc-reveal-btn" id="mnFcRevealBtn">
              نمایش پاسخ
            </button>
          `}
        `}
      </div>
    `;
  }

  // ================= Render UI =================
  function renderResultCardHtml(card) {
    if (card.loading) {
      return `
        <article class="mn-result-card mn-card-loading" aria-busy="true">
          <div class="mn-skel-line short"></div>
          <div class="mn-skel-line big"></div>
          <div class="mn-skel-line med"></div>
          <div class="mn-skel-chips">
            <span></span><span></span><span></span><span></span>
          </div>
          <div class="mn-loading-note">در حال خلق ایده کاملاً جدید با هوش مصنوعی...</div>
        </article>
      `;
    }

    const saved = isSavedCode(card.code);
    const styleLabel = STYLE_LABELS[card.style] || 'سرواژه';
    const isLtrCode = mnState.language === 'en' && !/[\u0600-\u06FF]/.test(card.code || '');

    return `
      <article class="mn-result-card ${card.isLocalFallback ? 'is-fallback' : ''}" data-mn-uid="${safeEsc(card.uid)}">
        <div class="mn-card-top">
          <div class="mn-card-meta">
            <span class="mn-style-label">${safeEsc(styleLabel)}</span>
            ${card.attemptTag > 1 ? `
              <span class="mn-meta-sep" aria-hidden="true">·</span>
              <span class="mn-retry-tag">💡 ایده جدید #${toFa(card.attemptTag)}</span>
            ` : ''}
            ${card.isLocalFallback ? `
              <span class="mn-meta-sep" aria-hidden="true">·</span>
              <span class="mn-fallback-tag">حالت محلی (آفلاین)</span>
            ` : ''}
          </div>
          ${!card.isLocalFallback ? `
            <button type="button" class="mn-reject-btn" data-mn-reject="${safeEsc(card.uid)}" title="رد این ایده و تولید جایگزین متفاوت">
              <span class="material-symbols-rounded" style="font-size:15px;">thumb_down</span>
              <span>بی‌معنی بود؟ ایده متفاوت بده</span>
            </button>
          ` : ''}
        </div>

        <div class="mn-code-showcase selectable-text" dir="${isLtrCode ? 'ltr' : 'rtl'}">${safeEsc(card.code)}</div>
        <p class="mn-meaning selectable-text">${safeEsc(card.meaning)}</p>

        <div class="mn-mapping-strip" aria-label="تطبیق ترتیب مراحل">
          ${(card.mapping || []).map((m, idx) => `
            <div class="mn-map-item">
              <span class="mn-map-idx tabular-nums">${toFa(idx + 1)}</span>
              <span class="mn-map-token">${safeEsc(m.token)}</span>
              <span class="mn-map-arrow" aria-hidden="true">←</span>
              <span class="mn-map-step">${safeEsc(m.item)}</span>
            </div>
          `).join('')}
        </div>

        <div class="mn-card-actions">
          <button type="button" class="mn-act-btn quiz-cta" data-mn-quiz="${safeEsc(card.uid)}">
            <span class="material-symbols-rounded" style="font-size:16px;">quiz</span>
            <span>خودآزمون</span>
          </button>
          <button type="button" class="mn-act-btn" data-mn-copy="${safeEsc(card.uid)}">
            <span class="material-symbols-rounded" style="font-size:16px;">content_copy</span>
            <span>کپی متن</span>
          </button>
          <button type="button" class="mn-act-btn primary" data-mn-insert="${safeEsc(card.uid)}">
            <span class="material-symbols-rounded" style="font-size:16px;">playlist_add</span>
            <span>افزودن به خلاصه / نرم‌افزار</span>
          </button>
          <button type="button" class="mn-act-btn ${saved ? 'saved' : ''}" data-mn-save="${safeEsc(card.uid)}">
            <span class="material-symbols-rounded" style="font-size:16px;">${saved ? 'bookmark_added' : 'bookmark_add'}</span>
            <span>${saved ? 'ذخیره شد' : 'ذخیره'}</span>
          </button>
        </div>
      </article>
    `;
  }

  function renderGeneratorTabHtml() {
    const items = parseSteps(mnState.rawText);
    const validCount = items.length >= 2;

    return `
      <div class="mn-workspace">
        <section class="mn-input-panel">
          <div class="mn-panel-head">
            <label for="mnStepsInput" class="mn-field-label">مراحل، پروتکل بالینی یا فهرست مطالعه (هر خط = ۱ مورد)</label>
            <div class="mn-quick-tools">
              <button type="button" class="mn-sample-btn" id="mnLoadPpeBtn">
                <span class="material-symbols-rounded" style="font-size:15px;">medical_services</span>
                <span>بارگذاری نمونه PPE</span>
              </button>
              ${mnState.rawText.trim() ? `
                <button type="button" class="mn-clear-btn" id="mnClearInputBtn">پاک کردن</button>
              ` : ''}
            </div>
          </div>

          <div class="mn-textarea-wrap ${mnState.isListening ? 'is-listening' : ''}">
            <textarea
              id="mnStepsInput"
              class="mn-textarea"
              rows="6"
              dir="${mnState.language === 'en' ? 'ltr' : 'rtl'}"
              placeholder="${mnState.language === 'en'
                ? '1. Hand Hygiene\n2. Gown\n3. Cap\n4. Mask\n5. Face Shield\n6. Gloves'
                : 'هر مرحله را در یک خط بنویسید یا دکمه تایپ صوتی را بزنید...\nمثال:\n۱. شستن دست\n۲. پوشیدن گان\n۳. گذاشتن کلاه...'}"
            >${safeEsc(mnState.rawText)}</textarea>

            <div class="mn-input-footer">
              <div class="mn-live-counter ${validCount ? 'is-valid' : ''}" id="mnItemCounter">
                <span class="tabular-nums">${toFa(items.length)} مورد شناسایی شد</span>
                ${!validCount ? `<span class="mn-counter-hint">· حداقل ۲ مورد وارد کنید</span>` : ''}
              </div>

              <button
                type="button"
                id="mnVoiceBtn"
                class="mn-voice-btn ${mnState.isListening ? 'recording' : ''}"
                ${mnState.parsingSpeech ? 'disabled' : ''}
                title="تایپ صوتی هوشمند با مرتب‌سازی خودکار مراحل"
              >
                <span class="mn-mic-icon" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <rect x="9" y="3" width="6" height="11" rx="3" stroke="currentColor" stroke-width="2"/>
                    <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                  </svg>
                </span>
                <span>${mnState.isListening ? 'توقف و مرتب‌سازی' : 'تایپ صوتی'}</span>
              </button>
            </div>
          </div>

          ${mnState.isListening ? `
            <div class="mn-voice-status-bar" role="status" aria-live="polite">
              <div class="mn-wave-bars" aria-hidden="true">
                <span></span><span></span><span></span><span></span><span></span>
              </div>
              <div class="mn-voice-status-text">
                <strong>در حال شنیدن... صحبت کنید <span id="mnRecTimer" class="tabular-nums" style="margin-inline-start:6px;opacity:0.85;">${formatRecTimer(mnState.recordingSec)}</span></strong>
                <span id="mnVoiceLiveTranscript">${safeEsc(`${mnState.speechFinalTranscript} ${mnState.speechInterimTranscript}`.trim() || 'مراحل را روان و پشت سر هم بگویید و در پایان «توقف و مرتب‌سازی» را بزنید')}</span>
              </div>
            </div>
          ` : ''}

          ${mnState.parsingSpeech ? `
            <div class="mn-voice-status-bar is-parsing" role="status" aria-live="polite">
              <span class="material-symbols-rounded mn-spin" style="font-size:18px;">progress_activity</span>
              <div class="mn-voice-status-text">
                <strong>در حال پالایش و شماره‌گذاری هوشمند گفتار با Gemini...</strong>
                <span>حذف کلمات اضافه، مرتب‌سازی مراحل و افزودن معادل انگلیسی بالینی</span>
              </div>
            </div>
          ` : ''}
        </section>

        <section class="mn-controls-grid">
          <div class="mn-control-group">
            <span class="mn-control-label">زبان خروجی</span>
            <div class="mn-seg-row cols-2" role="radiogroup" aria-label="زبان">
              <button type="button" class="mn-seg-btn ${mnState.language === 'fa' ? 'active' : ''}" data-mn-lang="fa">فارسی</button>
              <button type="button" class="mn-seg-btn ${mnState.language === 'en' ? 'active' : ''}" data-mn-lang="en">انگلیسی (English)</button>
            </div>
          </div>

          <div class="mn-control-group">
            <span class="mn-control-label">سبک رمزگذاری</span>
            <div class="mn-seg-row cols-3" role="radiogroup" aria-label="سبک">
              <button type="button" class="mn-seg-btn ${mnState.style === 'hybrid' ? 'active' : ''}" data-mn-style="hybrid">ترکیبی هوشمند</button>
              <button type="button" class="mn-seg-btn ${mnState.style === 'acronym' ? 'active' : ''}" data-mn-style="acronym">سرواژه</button>
              <button type="button" class="mn-seg-btn ${mnState.style === 'sentence' ? 'active' : ''}" data-mn-style="sentence">جمله یادآور</button>
            </div>
          </div>

          <div class="mn-control-group mn-control-tone">
            <label for="mnToneSelect" class="mn-control-label">لحن و سبک خلاقیت</label>
            <select id="mnToneSelect" class="form-select mn-select">
              ${TONE_OPTIONS.map((t) => `<option value="${safeEsc(t.value)}" ${mnState.tone === t.value ? 'selected' : ''}>${safeEsc(t.label)}</option>`).join('')}
            </select>
          </div>

          <div class="mn-control-group mn-control-hook">
            <label for="mnHookInput" class="mn-control-label">کلمه یا زاویه دلخواه (اختیاری)</label>
            <input
              type="text"
              id="mnHookInput"
              class="form-input mn-hook-input"
              maxlength="60"
              value="${safeEsc(mnState.customHook)}"
              placeholder="مثلاً: با کلمه قلب، کشیک شب، یا قافیه طنز..."
            />
          </div>
        </section>

        <div class="mn-submit-row">
          <button
            type="button"
            id="mnGenerateBtn"
            class="btn btn-emerald mn-primary-cta"
            ${(!validCount || mnState.loading || mnState.parsingSpeech) ? 'disabled' : ''}
          >
            <span class="material-symbols-rounded ${mnState.loading ? 'mn-spin' : ''}" style="font-size:19px;">${mnState.loading ? 'progress_activity' : 'auto_awesome'}</span>
            <span>${mnState.loading ? 'در حال طراحی سرواژه‌های هوشمند...' : 'تولید سرواژه هوشمند'}</span>
          </button>

          ${mnState.suggestions.length > 0 && !mnState.loading ? `
            <button type="button" id="mnRegenerateAllBtn" class="btn btn-ghost mn-regen-cta">
              <span class="material-symbols-rounded" style="font-size:18px;">autorenew</span>
              <span>تولید مجدد با ایده جدید</span>
            </button>
          ` : ''}
        </div>

        ${mnState.errorMsg ? `
          <div class="mn-error-banner" role="alert">
            <span class="material-symbols-rounded" style="font-size:19px;flex-shrink:0;">wifi_off</span>
            <div class="mn-error-body">
              <strong>${safeEsc(mnState.errorMsg)}</strong>
              ${mnState.offlineFallbackOffered ? `
                <span>برای اینکه کارتان متوقف نشود، نسخه سبک محلی (استخراج حروف اول به ترتیب) در پایین آماده شده است.</span>
              ` : ''}
            </div>
            <button type="button" class="mn-retry-inline-btn" id="mnRetryAiBtn">تلاش مجدد AI</button>
          </div>
        ` : ''}

        <section class="mn-results-section" id="mnResultsArea">
          ${mnState.loading ? `
            <div class="mn-results-grid">
              ${[1, 2, 3].map(() => `
                <article class="mn-result-card mn-card-loading">
                  <div class="mn-skel-line short"></div>
                  <div class="mn-skel-line big"></div>
                  <div class="mn-skel-line med"></div>
                  <div class="mn-skel-chips"><span></span><span></span><span></span><span></span></div>
                </article>
              `).join('')}
            </div>
          ` : mnState.suggestions.length > 0 ? `
            <div class="mn-results-head">
              <div class="mn-results-meta">
                <span>${toFa(mnState.suggestions.length)} پیشنهاد آماده</span>
                ${mnState.lastStrategyLabel ? `
                  <span aria-hidden="true">·</span>
                  <span>استراتژی: ${safeEsc(mnState.lastStrategyLabel)}</span>
                ` : ''}
                ${mnState.generatedHistory.length > 0 ? `
                  <span aria-hidden="true">·</span>
                  <span class="tabular-nums">${toFa(mnState.generatedHistory.length)} ایده در حافظه ضدتکرار</span>
                ` : ''}
              </div>
            </div>
            <div class="mn-results-grid">
              ${mnState.suggestions.map(renderResultCardHtml).join('')}
            </div>
          ` : `
            <div class="mn-empty-guide">
              <div class="mn-empty-title">فهرست مراحل را وارد کنید یا با صدا دیکته کنید</div>
              <p class="mn-empty-desc">
                روی «بارگذاری نمونه PPE» بزنید تا ۶ مرحله پوشیدن تجهیزات حفاظت فردی بارگذاری شود، یا دکمه «تایپ صوتی» را بزنید و مراحل را به زبان محاوره‌ای بیان کنید تا هوشمندانه شماره‌گذاری و رمزگذاری شوند.
              </p>
            </div>
          `}
        </section>
      </div>
    `;
  }

  function renderSavedTabHtml() {
    const savedList = loadSavedMnemonics();
    if (!savedList.length) {
      return `
        <div class="mn-empty-guide">
          <div class="mn-empty-title">هنوز سرواژه‌ای ذخیره نکرده‌اید</div>
          <p class="mn-empty-desc">
            پس از تولید سرواژه یا جمله یادآور، دکمه «ذخیره» یا «افزودن به خلاصه / نرم‌افزار» را بزنید تا همیشه در این آرشیو و در بخش بوکمارک و یادداشت در دسترس باشد.
          </p>
          <button type="button" class="btn btn-primary" id="mnGoGeneratorBtn" style="margin-top:10px;">
            ساخت اولین سرواژه هوشمند
          </button>
        </div>
      `;
    }

    return `
      <div class="mn-saved-toolbar">
        <span class="mn-results-meta">${toFa(savedList.length)} سرواژه آماده مرور</span>
        <button type="button" class="btn btn-emerald mn-saved-quiz-all-btn" id="mnSavedQuizAllBtn">
          <span class="material-symbols-rounded" style="font-size:17px;">quiz</span>
          <span>خودآزمون سریع همه (${toFa(savedList.length)})</span>
        </button>
      </div>
      <div class="mn-saved-list">
        ${savedList.map((item) => {
          const styleLabel = STYLE_LABELS[item.style] || 'سرواژه';
          const isLtrCode = item.language === 'en' && !/[\u0600-\u06FF]/.test(item.code || '');
          return `
            <article class="mn-result-card">
              <div class="mn-card-top">
                <div class="mn-card-meta">
                  <span class="mn-style-label">${safeEsc(styleLabel)}</span>
                  ${item.inSummary ? `<span aria-hidden="true">·</span><span class="mn-retry-tag">ثبت‌شده در خلاصه</span>` : ''}
                  ${item.contextLabel ? `<span aria-hidden="true">·</span><span>${safeEsc(item.contextLabel)}</span>` : ''}
                </div>
                <button type="button" class="mn-delete-btn" data-mn-del-saved="${safeEsc(item.id)}" aria-label="حذف سرواژه">
                  <span class="material-symbols-rounded" style="font-size:17px;">delete_outline</span>
                </button>
              </div>

              <div class="mn-code-showcase selectable-text" dir="${isLtrCode ? 'ltr' : 'rtl'}">${safeEsc(item.code)}</div>
              <p class="mn-meaning selectable-text">${safeEsc(item.meaning)}</p>

              <div class="mn-mapping-strip">
                ${(item.mapping || []).map((m, idx) => `
                  <div class="mn-map-item">
                    <span class="mn-map-idx tabular-nums">${toFa(idx + 1)}</span>
                    <span class="mn-map-token">${safeEsc(m.token)}</span>
                    <span class="mn-map-arrow" aria-hidden="true">←</span>
                    <span class="mn-map-step">${safeEsc(m.item)}</span>
                  </div>
                `).join('')}
              </div>

              <div class="mn-card-actions">
                <button type="button" class="mn-act-btn quiz-cta" data-mn-quiz-saved="${safeEsc(item.id)}">
                  <span class="material-symbols-rounded" style="font-size:16px;">quiz</span>
                  <span>خودآزمون</span>
                </button>
                <button type="button" class="mn-act-btn" data-mn-copy-saved="${safeEsc(item.id)}">
                  <span class="material-symbols-rounded" style="font-size:16px;">content_copy</span>
                  <span>کپی متن</span>
                </button>
                <button type="button" class="mn-act-btn" data-mn-reuse-saved="${safeEsc(item.id)}">
                  <span class="material-symbols-rounded" style="font-size:16px;">edit</span>
                  <span>بارگذاری مراحل برای ایده جدید</span>
                </button>
              </div>
            </article>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderMnemonicBody() {
    updateHeaderState();
    const body = document.getElementById('mnBody');
    if (!body) return;

    if (mnState.quiz.active) {
      body.innerHTML = renderSelfQuizHtml();
      bindBodyEvents(body);
      return;
    }

    body.innerHTML = mnState.activeTab === 'saved'
      ? renderSavedTabHtml()
      : renderGeneratorTabHtml();

    bindBodyEvents(body);
  }

  function bindBodyEvents(body) {
    if (mnState.quiz.active) {
      body.querySelector('#mnQuizExitBtn')?.addEventListener('click', exitSelfQuiz);
      body.querySelector('#mnQuizDoneBtn')?.addEventListener('click', exitSelfQuiz);
      body.querySelectorAll('[data-mn-qmode]').forEach((btn) => {
        btn.addEventListener('click', () => switchSelfQuizMode(btn.dataset.mnQmode));
      });
      body.querySelector('#mnQuizHintBtn')?.addEventListener('click', () => {
        mnState.quiz.showHint = !mnState.quiz.showHint;
        renderMnemonicBody();
      });
      body.querySelectorAll('[data-mn-qopt]').forEach((btn) => {
        btn.addEventListener('click', () => pickOrderOption(Number(btn.dataset.mnQopt)));
      });
      body.querySelector('#mnFcCard')?.addEventListener('click', () => {
        if (!mnState.quiz.fcRevealed) revealFlashcardStep();
      });
      body.querySelector('#mnFcRevealBtn')?.addEventListener('click', revealFlashcardStep);
      body.querySelector('#mnFcGoodBtn')?.addEventListener('click', () => gradeFlashcardStep(true));
      body.querySelector('#mnFcAgainBtn')?.addEventListener('click', () => gradeFlashcardStep(false));
      body.querySelector('#mnQuizRetryBtn')?.addEventListener('click', () => {
        prepareQuizRound(mnState.quiz.item, mnState.quiz.mode);
        renderMnemonicBody();
      });
      body.querySelector('#mnQuizNextBtn')?.addEventListener('click', () => {
        const q = mnState.quiz;
        if (q.queueIndex < q.queue.length - 1) {
          q.queueIndex += 1;
          prepareQuizRound(q.queue[q.queueIndex], q.mode);
          renderMnemonicBody();
        }
      });
      return;
    }

    if (mnState.activeTab === 'saved') {
      body.querySelector('#mnGoGeneratorBtn')?.addEventListener('click', () => {
        mnState.activeTab = 'generator';
        renderMnemonicBody();
      });
      body.querySelector('#mnSavedQuizAllBtn')?.addEventListener('click', () => {
        startSelfQuiz(loadSavedMnemonics(), { startIndex: 0 });
      });
      body.querySelectorAll('[data-mn-quiz-saved]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const all = loadSavedMnemonics();
          const targetId = btn.dataset.mnQuizSaved;
          if (all.some((x) => x.id === targetId)) startSelfQuiz(all, { targetId });
        });
      });
      body.querySelectorAll('[data-mn-del-saved]').forEach((btn) => {
        btn.addEventListener('click', () => removeSavedMnemonic(btn.dataset.mnDelSaved));
      });
      body.querySelectorAll('[data-mn-copy-saved]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const found = loadSavedMnemonics().find((x) => x.id === btn.dataset.mnCopySaved);
          if (found) copySuggestionText(found, btn);
        });
      });
      body.querySelectorAll('[data-mn-reuse-saved]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const found = loadSavedMnemonics().find((x) => x.id === btn.dataset.mnReuseSaved);
          if (!found) return;
          const steps = Array.isArray(found.steps) && found.steps.length
            ? found.steps
            : (found.mapping || []).map((m) => m.item);
          mnState.language = found.language === 'en' ? 'en' : 'fa';
          mnState.rawText = steps
            .map((s, i) => (mnState.language === 'en' ? `${i + 1}. ${s}` : `${toFa(i + 1)}. ${s}`))
            .join('\n');
          mnState.activeTab = 'generator';
          syncInputSignature();
          if (found.code && !mnState.generatedHistory.includes(found.code)) {
            mnState.generatedHistory.push(found.code);
          }
          renderMnemonicBody();
        });
      });
      return;
    }

    // Generator Tab Events
    const textarea = body.querySelector('#mnStepsInput');
    const counterEl = body.querySelector('#mnItemCounter');
    const genBtn = body.querySelector('#mnGenerateBtn');

    textarea?.addEventListener('input', (e) => {
      mnState.rawText = e.target.value;
      const items = syncInputSignature();
      const valid = items.length >= 2;
      if (counterEl) {
        counterEl.classList.toggle('is-valid', valid);
        counterEl.innerHTML = `<span class="tabular-nums">${toFa(items.length)} مورد شناسایی شد</span>${!valid ? '<span class="mn-counter-hint">· حداقل ۲ مورد وارد کنید</span>' : ''}`;
      }
      if (genBtn) {
        genBtn.disabled = !valid || mnState.loading || mnState.parsingSpeech;
      }
    });

    body.querySelector('#mnLoadPpeBtn')?.addEventListener('click', () => {
      mnState.rawText = mnState.language === 'en' ? PPE_SAMPLE_EN : PPE_SAMPLE_FA;
      mnState.errorMsg = '';
      syncInputSignature();
      renderMnemonicBody();
      if (typeof showToast === 'function') showToast('۶ مرحله پوشیدن تجهیزات حفاظت فردی (PPE) بارگذاری شد.');
    });

    body.querySelector('#mnClearInputBtn')?.addEventListener('click', () => {
      mnState.rawText = '';
      mnState.customHook = '';
      mnState.suggestions = [];
      mnState.generatedHistory = [];
      mnState.attemptIndex = 1;
      mnState.errorMsg = '';
      mnState.lastStrategyLabel = '';
      syncInputSignature();
      renderMnemonicBody();
    });

    body.querySelector('#mnVoiceBtn')?.addEventListener('click', () => {
      if (mnState.isListening) stopVoiceRecognition({ skipParse: false });
      else startVoiceRecognition();
    });

    body.querySelectorAll('[data-mn-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.dataset.mnLang === 'en' ? 'en' : 'fa';
        if (mnState.language === nextLang) return;
        if (mnState.isListening) stopVoiceRecognition({ skipParse: true });
        abortAllMnemonicRequests();
        mnState.loading = false;
        mnState.language = nextLang;
        mnState.suggestions = [];
        mnState.lastStrategyLabel = '';
        mnState.errorMsg = '';
        mnState.offlineFallbackOffered = false;
        syncInputSignature();
        renderMnemonicBody();
      });
    });

    body.querySelectorAll('[data-mn-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mnState.style = btn.dataset.mnStyle;
        renderMnemonicBody();
      });
    });

    body.querySelector('#mnToneSelect')?.addEventListener('change', (e) => {
      mnState.tone = e.target.value;
    });

    body.querySelector('#mnHookInput')?.addEventListener('input', (e) => {
      mnState.customHook = e.target.value;
    });

    body.querySelector('#mnGenerateBtn')?.addEventListener('click', () => {
      generateSuggestions({ isRegenerate: false });
    });

    body.querySelector('#mnRegenerateAllBtn')?.addEventListener('click', () => {
      generateSuggestions({ isRegenerate: true });
    });

    body.querySelector('#mnRetryAiBtn')?.addEventListener('click', () => {
      generateSuggestions({ isRegenerate: false });
    });

    body.querySelectorAll('[data-mn-quiz]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = mnState.suggestions.findIndex((s) => s.uid === btn.dataset.mnQuiz);
        if (idx >= 0) startSelfQuiz(mnState.suggestions, { startIndex: idx });
      });
    });

    body.querySelectorAll('[data-mn-reject]').forEach((btn) => {
      btn.addEventListener('click', () => rejectSingleSuggestion(btn.dataset.mnReject));
    });

    body.querySelectorAll('[data-mn-copy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = mnState.suggestions.find((s) => s.uid === btn.dataset.mnCopy);
        if (card) copySuggestionText(card, btn);
      });
    });

    body.querySelectorAll('[data-mn-save]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = mnState.suggestions.find((s) => s.uid === btn.dataset.mnSave);
        if (card) toggleSaveSuggestion(card, { markSummary: false });
      });
    });

    body.querySelectorAll('[data-mn-insert]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = mnState.suggestions.find((s) => s.uid === btn.dataset.mnInsert);
        if (card) insertSuggestionIntoApp(card);
      });
    });
  }

  // Expose public API for seamless integration across app.js & features.js
  window.ResiProMnemonic = {
    open: openMnemonicModal,
    close: closeMnemonicModal,
    getSaved: loadSavedMnemonics,
    removeSaved: removeSavedMnemonic,
    formatText: formatMnemonicPlainText,
    parseSteps
  };
  window.openMnemonicModal = openMnemonicModal;
})();
