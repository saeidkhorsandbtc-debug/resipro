const { GoogleGenAI, Type } = require('@google/genai');
const net = require('net');
const { analyzeQuestionsBatch } = require('../public/question-importer');

const ALLOWED_AUTO_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
const ENV_GEMINI_MODEL = String(process.env.GEMINI_MODEL || '').trim();
const DEFAULT_AUTO_MODEL = ALLOWED_AUTO_MODELS.includes(ENV_GEMINI_MODEL)
  ? ENV_GEMINI_MODEL
  : 'gemini-4-hydrogen';

const DEFAULT_AI_CONFIG = {
  mode: 'auto', // 'auto' (built-in Gemini) | 'manual' (admin server-configured custom API)
  autoModel: DEFAULT_AUTO_MODEL,
  customBaseUrl: '',
  customModel: '',
  userAccess: 'all', // 'all' | 'vip' | 'admin_only'
  dailyUserQuota: 10
};

function isPrivateOrBlockedHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  } else if (ipVersion === 6) {
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80') || host.startsWith('::ffff:')) {
      return true;
    }
  }
  return false;
}

function validateSafeHttpsUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { ok: true, url: '' };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'آدرس سرور API دستی نامعتبر است.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'آدرس سرور API دستی باید با https:// شروع شود.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'آدرس سرور API نباید شامل نام کاربری یا رمز عبور باشد.' };
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return { ok: false, error: 'آدرس‌های داخلی، محلی یا خصوصی برای سرور API مجاز نیستند.' };
  }
  return { ok: true, url: parsed.toString().replace(/\/+$/, '') };
}

function sanitizeAiConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = src.mode === 'manual' ? 'manual' : 'auto';
  const autoModel = ALLOWED_AUTO_MODELS.includes(src.autoModel)
    ? src.autoModel
    : DEFAULT_AI_CONFIG.autoModel;

  const urlCheck = validateSafeHttpsUrl(src.customBaseUrl || '');
  const customBaseUrl = urlCheck.ok ? urlCheck.url : '';
  const customModel = String(src.customModel || '').trim().slice(0, 120);
  const userAccess = ['all', 'vip', 'admin_only'].includes(src.userAccess)
    ? src.userAccess
    : DEFAULT_AI_CONFIG.userAccess;
  const dailyUserQuota = Math.max(1, Math.min(50, Number(src.dailyUserQuota) || DEFAULT_AI_CONFIG.dailyUserQuota));

  return {
    mode,
    autoModel,
    customBaseUrl,
    customModel,
    userAccess,
    dailyUserQuota
  };
}

function getAiRuntimeStatus(config) {
  const cfg = sanitizeAiConfig(config);
  const autoKeyConfigured = Boolean(String(process.env.GEMINI_API_KEY || '').trim());
  const manualKeyConfigured = Boolean(String(process.env.CUSTOM_AI_API_KEY || '').trim());
  const envCustomUrl = validateSafeHttpsUrl(process.env.CUSTOM_AI_BASE_URL || '');
  const effectiveCustomBaseUrl = cfg.customBaseUrl || (envCustomUrl.ok ? envCustomUrl.url : '');
  const effectiveCustomModel = cfg.customModel || String(process.env.CUSTOM_AI_MODEL || '').trim();

  const isManualReady = manualKeyConfigured && Boolean(effectiveCustomBaseUrl) && Boolean(effectiveCustomModel);
  const activeReady = cfg.mode === 'manual' ? isManualReady : autoKeyConfigured;

  return {
    mode: cfg.mode,
    autoModel: cfg.autoModel,
    customBaseUrl: cfg.customBaseUrl,
    customModel: cfg.customModel,
    effectiveCustomBaseUrl,
    effectiveCustomModel,
    userAccess: cfg.userAccess,
    dailyUserQuota: cfg.dailyUserQuota,
    autoKeyConfigured,
    manualKeyConfigured,
    activeReady,
    activeModel: cfg.mode === 'manual' ? (effectiveCustomModel || 'تنظیم‌نشده') : cfg.autoModel
  };
}

function tokenizePersianMedical(text) {
  return new Set(
    String(text || '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/[^\u0600-\u06FFa-zA-Z0-9\s]/g, ' ')
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  );
}

function isAuthenticNationalExamYear(yearStr) {
  const s = String(yearStr || '');
  return /(دستیاری|کنکور|کشوری|140[0-9]|۱۴۰[۰-۹]|139[0-9]|۱۳۹[۰-۹]|دفترچه)/i.test(s);
}

function selectKonkurBenchmarks(lesson, candidateQuestions, limit = 6) {
  const list = Array.isArray(candidateQuestions) ? candidateQuestions : [];
  if (!list.length) return [];

  const linkedSet = new Set(Array.isArray(lesson?.linked_question_ids) ? lesson.linked_question_ids : (lesson?.linkedQuestionIds || []));
  const lessonSubtopic = String(lesson?.subtopic || '').trim().toLowerCase();
  const lessonText = [
    lesson?.title || '',
    lesson?.subtopic || '',
    lesson?.summary || '',
    lesson?.first_step || lesson?.firstStep || '',
    lesson?.best_treatment || lesson?.bestTreatment || '',
    lesson?.trap || '',
    ...(Array.isArray(lesson?.pearls) ? lesson.pearls : [])
  ].join(' ');
  const lessonTokens = tokenizePersianMedical(lessonText);

  const scored = list.map((q) => {
    let score = 0;
    const isLinked = linkedSet.has(q.id);
    const isNationalExam = isAuthenticNationalExamYear(q.year);
    if (isLinked) score += 45;
    if (isNationalExam) score += 32;

    const qSub = String(q.subtopic || '').trim().toLowerCase();
    if (lessonSubtopic && qSub) {
      if (qSub === lessonSubtopic) score += 28;
      else if (qSub.includes(lessonSubtopic) || lessonSubtopic.includes(qSub)) score += 16;
    }

    const qTokens = tokenizePersianMedical(`${q.stem || ''} ${q.subtopic || ''}`);
    let overlap = 0;
    for (const tok of qTokens) {
      if (lessonTokens.has(tok)) overlap++;
    }
    score += Math.min(24, overlap * 3);

    return {
      id: q.id,
      subjectId: q.subject_id || q.subjectId,
      subtopic: q.subtopic || 'عمومی',
      year: q.year || '',
      difficulty: q.difficulty || 'medium',
      reference: q.reference || '',
      stem: q.stem || '',
      options: Array.isArray(q.options) ? q.options : [],
      correctIndex: typeof q.correct_index === 'number' ? q.correct_index : Number(q.correctIndex || 0),
      isLinked,
      isNationalExam,
      matchScore: score
    };
  });

  scored.sort((a, b) => b.matchScore - a.matchScore);
  return scored.slice(0, Math.max(1, Math.min(10, limit)));
}

const STYLE_LABELS_FA = {
  konkur_mirror: 'هم‌سبک و هم‌تراز سوالات کشوری دستیاری (ترکیب سناریوی بالینی و تله‌های واقعی کنکور)',
  clinical_vignette: 'شرح‌حال بالینی کامل با علائم حیاتی، آزمایش‌ها و تشخیص افتراقی',
  first_step: 'تمرکز بر اولین اقدام تشخیصی یا اورژانسی (Next Best Step)',
  treatment: 'تمرکز بر درمان انتخابی (Gold Standard) و موارد منع مصرف دارویی'
};

function buildQuestionGenerationPrompt({ lesson, subjectName, benchmarks, existingStems, count, difficulty, style }) {
  const styleDesc = STYLE_LABELS_FA[style] || STYLE_LABELS_FA.konkur_mirror;
  const diffDesc = difficulty === 'easy'
    ? 'آسان (پایه‌ای و مستقیم)'
    : difficulty === 'hard'
      ? 'دشوار (چندمرحله‌ای با تله‌های ظریف)'
      : difficulty === 'medium'
        ? 'متوسط (استاندارد کنکور دستیاری)'
        : 'ترکیبی (متنوع از متوسط تا دشوار منطبق با کنکور)';

  const ddxText = lesson.ddx_table && Array.isArray(lesson.ddx_table.rows)
    ? `\nجدول تشخیص افتراقی:\n${(lesson.ddx_table.headers || []).join(' | ')}\n${lesson.ddx_table.rows.map((r) => r.join(' | ')).join('\n')}`
    : '';

  const pearlsList = Array.isArray(lesson.pearls) ? lesson.pearls.map((p, i) => `${i + 1}. ${p}`).join('\n') : '';

  const benchmarksBlock = benchmarks.length > 0
    ? benchmarks.map((b, idx) => (
        `[مرجع کشوری #${idx + 1} | ID: ${b.id} | سال/منبع: ${b.year || 'بانک دستیاری'} | مبحث: ${b.subtopic}]\n` +
        `صورت سوال: ${b.stem}\n` +
        `گزینه‌ها: ${b.options.map((o, oi) => `${oi + 1}) ${o}`).join(' | ')}\n` +
        `گزینه صحیح: ${b.correctIndex + 1}`
      )).join('\n\n')
    : 'سوال کشوری مستقیمی در این مبحث در دیتابیس ثبت نشده است؛ استاندارد رسمی سوالات آزمون دستیاری وزارت بهداشت ایران (دوره ۵۴) را مبنا قرار بده.';

  const avoidStemsBlock = (existingStems || []).slice(0, 18).map((s, i) => `${i + 1}. ${String(s).slice(0, 120)}`).join('\n');

  const systemInstruction = [
    'تو عضو هیئت علمی و طراح ارشد سوالات آزمون دستیاری پزشکی ایران (وزارت بهداشت - دوره ۵۴) هستی.',
    'ماموریت تو استخراج مفاهیم تست‌خیز از درسنامه بالینی کاربر و طراحی سوالات کاملاً جدید، علمی، بدون ابهام و هم‌تراز با سوالات واقعی کنکور کشوری است.',
    'قوانین حیاتی:',
    '1. هر سوال باید دقیقاً ۴ گزینه فارسی/پزشکی استاندارد، کاملاً متمایز و با تنها یک پاسخ قطعی داشته باشد (correctIndex بین 0 تا 3).',
    '2. هر سوال باید همزمان ریشه در مفاهیم همین درسنامه داشته باشد و از نظر سبک نگارش، طول شرح‌حال، تله گزینه‌های انحرافی و زاویه دید طراح با «سوالات مرجع کنکور کشوری» ارائه‌شده تطبیق داده شود.',
    '3. به هیچ وجه متن سوالات مرجع یا سوالات موجود را کپی نکن؛ سوالات باید ۱۰۰٪ تالیفی و جدید باشند.',
    '4. در فیلد explanation ابتدا دلیل علمی گزینه صحیح و سپس علت رد تک‌تک ۳ گزینه غلط را به‌صورت دقیق و رفرنس‌دار (هریسون ۲۲، شوارتز، لارنس، نلسون، ویلیامز، بکمن، امینوف، کاپلان) بنویس.',
    '5. در فیلد konkurAlignment به فارسی شفاف توضیح بده که این سوال چگونه با الگو و سبک سوالات کشوری واقعی تطبیق داده شده است، و در matchedBenchmarkIds فقط شناسه‌های (ID) دقیق مراجع کشوری واقعاً مرتبط از لیست داده‌شده را بگذار.',
    '6. خروجی باید دقیقاً JSON معتبر مطابق اسکیما و به زبان فارسی روان پزشکی باشد.'
  ].join('\n');

  const prompt = [
    `دقیقاً ${count} سوال چهارگزینه‌ای استاندارد آزمون دستیاری طراحی کن.`,
    `درس: ${subjectName}`,
    `سطح سختی درخواستی: ${diffDesc}`,
    `سبک طراحی: ${styleDesc}`,
    '',
    '=== درسنامه بالینی منبع ===',
    `عنوان: ${lesson.title}`,
    `مبحث: ${lesson.subtopic || 'عمومی'}`,
    `منبع رفرنس: ${lesson.reference || 'رفرنس دوره ۵۴'}`,
    lesson.summary ? `خلاصه: ${lesson.summary}` : '',
    lesson.first_step ? `اولین اقدام تشخیصی/اورژانسی: ${lesson.first_step}` : '',
    lesson.best_treatment ? `بهترین درمان: ${lesson.best_treatment}` : '',
    lesson.trap ? `تله طراح: ${lesson.trap}` : '',
    pearlsList ? `نکات طلایی (High-Yield Pearls):\n${pearlsList}` : '',
    ddxText,
    '',
    '=== سوالات واقعی کنکور کشوری برای تطبیق سبک و زاویه طرح سوال ===',
    benchmarksBlock,
    avoidStemsBlock ? `\n=== سوالات موجود در بانک (از تکرار این سناریوها پرهیز کن) ===\n${avoidStemsBlock}` : ''
  ].filter(Boolean).join('\n');

  return { systemInstruction, prompt };
}

const QUESTION_GENERATION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          stem: { type: Type.STRING, description: 'صورت سوال بالینی کامل به فارسی' },
          options: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'دقیقاً ۴ گزینه متمایز'
          },
          correctIndex: { type: Type.INTEGER, description: 'اندیس گزینه صحیح از 0 تا 3' },
          difficulty: { type: Type.STRING, description: 'easy یا medium یا hard' },
          subtopic: { type: Type.STRING, description: 'زیرمبحث دقیق سوال' },
          reference: { type: Type.STRING, description: 'رفرنس معتبر پزشکی' },
          explanation: { type: Type.STRING, description: 'پاسخ تشریحی کامل شامل دلیل گزینه صحیح و رد سایر گزینه‌ها' },
          trapNote: { type: Type.STRING, description: 'تله طراح و نکته طلایی کنکوری' },
          konkurAlignment: { type: Type.STRING, description: 'توضیح تطبیق این سوال با الگوی سوالات کشوری واقعی' },
          matchedBenchmarkIds: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'شناسه‌های دقیق سوالات کشوری مرجع که مبنای تطبیق بوده‌اند'
          },
          sourceLessonSection: { type: Type.STRING, description: 'کدام بخش یا نکته درسنامه مبنای طرح سوال بوده است' }
        },
        required: [
          'stem',
          'options',
          'correctIndex',
          'difficulty',
          'subtopic',
          'reference',
          'explanation',
          'trapNote',
          'konkurAlignment',
          'sourceLessonSection'
        ]
      }
    }
  },
  required: ['questions']
};

function createGeminiClient() {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('کلید خودکار GEMINI_API_KEY در تنظیمات سرور (Settings > Secrets) تنظیم نشده است.');
    err.status = 503;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

function mapAiProviderError(err, mode) {
  const rawMsg = String(err?.message || '');
  const status = Number(err?.status || err?.statusCode || 0);

  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED|Unauthorized|invalid api key/i.test(rawMsg)) {
    const e = new Error(
      mode === 'manual'
        ? 'کلید API دستی (CUSTOM_AI_API_KEY) نامعتبر است یا دسترسی ندارد. آن را در بخش Settings > Secrets بررسی کنید.'
        : 'کلید API خودکار (GEMINI_API_KEY) نامعتبر است یا مجوز دسترسی ندارد. آن را در بخش Settings > Secrets بررسی کنید.'
    );
    e.status = 403;
    return e;
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(rawMsg)) {
    const e = new Error('سهمیه درخواست‌های API هوش مصنوعی موقتاً تکمیل شده است. لطفاً چند لحظه بعد دوباره تلاش کنید.');
    e.status = 429;
    return e;
  }
  if (status === 404 || /NOT_FOUND|model.*not found/i.test(rawMsg)) {
    const e = new Error('مدل انتخاب‌شده در سرویس AI یافت نشد. از پنل ادمین مدل معتبر را انتخاب کنید.');
    e.status = 400;
    return e;
  }
  const e = new Error(rawMsg ? `خطای ارتباط با سرویس هوش مصنوعی: ${rawMsg.slice(0, 220)}` : 'خطا در ارتباط با سرویس هوش مصنوعی.');
  e.status = status >= 400 && status < 600 ? status : 502;
  return e;
}

async function callManualCustomApi({ baseUrl, model, systemInstruction, prompt, expectJson }) {
  const apiKey = String(process.env.CUSTOM_AI_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('کلید API دستی (CUSTOM_AI_API_KEY) در تنظیمات سرور (Settings > Secrets) تعریف نشده است.');
    err.status = 503;
    throw err;
  }
  const checked = validateSafeHttpsUrl(baseUrl);
  if (!checked.ok || !checked.url) {
    const err = new Error(checked.error || 'آدرس سرور API دستی تنظیم نشده است.');
    err.status = 400;
    throw err;
  }
  if (!model) {
    const err = new Error('نام مدل برای API دستی تنظیم نشده است.');
    err.status = 400;
    throw err;
  }

  const endpoint = checked.url.endsWith('/chat/completions')
    ? checked.url
    : `${checked.url}/chat/completions`;

  const body = {
    model,
    messages: [
      ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
      { role: 'user', content: prompt }
    ]
  };
  if (expectJson) {
    body.response_format = { type: 'json_object' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'User-Agent': 'aistudio-build'
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const err = new Error(data?.error?.message || data?.message || `HTTP ${resp.status}`);
      err.status = resp.status;
      throw err;
    }
    const text = data?.choices?.[0]?.message?.content;
    if (!text || typeof text !== 'string') {
      throw new Error('پاسخ متنی معتبری از API دستی دریافت نشد.');
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function generateTextWithAi({ config, systemInstruction, prompt, responseSchema, expectJson = false }) {
  const status = getAiRuntimeStatus(config);
  const maxAttempts = 2;
  let lastErr = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (status.mode === 'manual') {
        const text = await callManualCustomApi({
          baseUrl: status.effectiveCustomBaseUrl,
          model: status.effectiveCustomModel,
          systemInstruction,
          prompt,
          expectJson
        });
        return {
          text,
          engineInfo: { mode: 'manual', model: status.effectiveCustomModel }
        };
      }

      const ai = createGeminiClient();
      const reqConfig = {};
      if (systemInstruction) reqConfig.systemInstruction = systemInstruction;
      if (expectJson) {
        reqConfig.responseMimeType = 'application/json';
        if (responseSchema) reqConfig.responseSchema = responseSchema;
      }

      const response = await ai.models.generateContent({
        model: status.autoModel,
        contents: prompt,
        config: reqConfig
      });
      const text = (response.text || '').trim();
      if (!text) throw new Error('پاسخ خالی از مدل هوش مصنوعی دریافت شد.');
      return {
        text,
        engineInfo: { mode: 'auto', model: status.autoModel }
      };
    } catch (err) {
      lastErr = err;
      const code = Number(err?.status || err?.statusCode || 0);
      const isRetryable = code === 500 || code === 502 || code === 503 || code === 504 || /timeout|aborted|fetch failed/i.test(String(err?.message || ''));
      if (!isRetryable || attempt >= maxAttempts) {
        throw mapAiProviderError(err, status.mode);
      }
      await new Promise((r) => setTimeout(r, 700 * attempt));
    }
  }
  throw mapAiProviderError(lastErr, status.mode);
}

function parseGeneratedQuestionsPayload(rawText) {
  let cleaned = String(rawText || '').trim();
  if (/^```(?:json)?\s*/i.test(cleaned) && /```\s*$/.test(cleaned)) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  }
  const parsed = JSON.parse(cleaned);
  if (Array.isArray(parsed)) return parsed;
  if (parsed && Array.isArray(parsed.questions)) return parsed.questions;
  return [];
}

async function generateAlignedQuestions({ config, lesson, subjectName, candidateQuestions, validSubjectIds, count = 3, difficulty = 'mixed', style = 'konkur_mirror' }) {
  const safeCount = Math.max(1, Math.min(10, Number(count) || 3));
  const benchmarks = selectKonkurBenchmarks(lesson, candidateQuestions, 6);
  const existingStems = (candidateQuestions || []).map((q) => q.stem);
  const existingStemNormSet = new Set(
    existingStems.map((s) => String(s || '').replace(/[\u200c\u200f\s]+/g, ' ').trim().toLowerCase())
  );

  const { systemInstruction, prompt } = buildQuestionGenerationPrompt({
    lesson,
    subjectName,
    benchmarks,
    existingStems,
    count: safeCount,
    difficulty,
    style
  });

  const { text, engineInfo } = await generateTextWithAi({
    config,
    systemInstruction,
    prompt,
    responseSchema: QUESTION_GENERATION_SCHEMA,
    expectJson: true
  });

  let rawGenerated = [];
  try {
    rawGenerated = parseGeneratedQuestionsPayload(text);
  } catch {
    const err = new Error('خروجی هوش مصنوعی در قالب JSON استاندارد نبود؛ لطفاً دوباره تلاش کنید.');
    err.status = 502;
    throw err;
  }

  const benchmarkMap = new Map(benchmarks.map((b) => [b.id, b]));

  // Prepare for shared ResiProImporter validation & normalization
  const enrichedInputs = rawGenerated.map((item) => ({
    ...item,
    subjectId: lesson.subject_id || lesson.subjectId,
    year: `تالیفی هوشمند منطبق با کنکور (دوره ۵۴)`,
    reference: item?.reference || lesson.reference || 'رفرنس دوره ۵۴',
    subtopic: item?.subtopic || lesson.subtopic || 'عمومی',
    cycle54Tag: Boolean(lesson.cycle54_update || lesson.cycle54Update)
  }));

  const analyzed = analyzeQuestionsBatch(enrichedInputs, {
    validSubjectIds,
    fallbackSubjectId: lesson.subject_id || lesson.subjectId
  });

  const questions = [];
  for (const entry of analyzed.validQuestions) {
    const rawItem = rawGenerated[entry.rowNumber - 1] || {};
    const q = entry.question;
    const stemNorm = q.stem.replace(/[\u200c\u200f\s]+/g, ' ').trim().toLowerCase();
    if (existingStemNormSet.has(stemNorm)) continue;

    const rawIds = Array.isArray(rawItem.matchedBenchmarkIds) ? rawItem.matchedBenchmarkIds : [];
    const matchedBenchmarks = rawIds
      .map((id) => benchmarkMap.get(String(id)))
      .filter(Boolean)
      .map((b) => ({
        id: b.id,
        year: b.year,
        subtopic: b.subtopic,
        stemPreview: b.stem.slice(0, 115) + (b.stem.length > 115 ? '...' : '')
      }));

    // If model matched conceptually without repeating exact IDs, surface top benchmark used
    if (matchedBenchmarks.length === 0 && benchmarks.length > 0) {
      const topB = benchmarks[0];
      matchedBenchmarks.push({
        id: topB.id,
        year: topB.year,
        subtopic: topB.subtopic,
        stemPreview: topB.stem.slice(0, 115) + (topB.stem.length > 115 ? '...' : '')
      });
    }

    questions.push({
      ...q,
      konkurAlignment: String(rawItem.konkurAlignment || 'تطبیق داده‌شده با ساختار سوالات آزمون دستیاری کشوری').trim(),
      sourceLessonSection: String(rawItem.sourceLessonSection || lesson.title || '').trim(),
      matchedBenchmarks
    });
  }

  if (questions.length === 0) {
    const err = new Error('سوال معتبری از پاسخ هوش مصنوعی استخراج نشد. لطفاً دوباره امتحان کنید.');
    err.status = 502;
    throw err;
  }

  return {
    questions,
    benchmarksUsed: benchmarks.map((b) => ({
      id: b.id,
      year: b.year,
      subtopic: b.subtopic,
      isNationalExam: b.isNationalExam,
      isLinked: b.isLinked,
      stemPreview: b.stem.slice(0, 130) + (b.stem.length > 130 ? '...' : '')
    })),
    engineInfo
  };
}

async function testAiConnection(config) {
  const started = Date.now();
  const { text, engineInfo } = await generateTextWithAi({
    config,
    systemInstruction: 'فقط یک کلمه فارسی «متصل» برگردان.',
    prompt: 'تست اتصال سرویس هوش مصنوعی.',
    expectJson: false
  });
  return {
    ok: true,
    mode: engineInfo.mode,
    model: engineInfo.model,
    latencyMs: Date.now() - started,
    sampleReply: text.slice(0, 40)
  };
}

// ================= Clinical Study Capsule Generator (Cycle 54 — 1406) =================

const STUDY_CAPSULE_SYSTEM_INSTRUCTION = [
  '# Role',
  'تو یک متخصص آموزش پزشکی، عضو هیئت علمی بالینی و طراح ارشد محتوای آموزشی برای «آزمون پذیرش دستیار تخصصی پزشکی ایران (دوره ۵۴ - سال ۱۴۰۶)» هستی.',
  '',
  '# Context',
  'خروجی تو مستقیماً وارد پایگاه‌داده اپلیکیشن «رزیدنت پرو ۵۴» می‌شود و از طریق شناسه یکتای concept_id به بانک سوالات آزمون دستیاری (۱۳۹۱ تا ۱۴۰۵) متصل می‌گردد. ورودی تو شامل متن خام علمی انگلیسی (استخراج‌شده از پایگاه‌هایی مانند NCBI StatPearls یا MSD Manual via Exa.ai)، متن پروتکل‌های کشوری وزارت بهداشت ایران (در صورت وجود) و نمونه سوالات سنوات گذشته همان مبحث است.',
  '',
  '# Task',
  'بر اساس داده‌های ورودی، یک «کپسول درسی بالینی» (Study Capsule) جامع، دقیق، تست‌محور و ساختارمند به زبان فارسی تولید کن که داوطلب آزمون دستیاری را از مطالعه متن‌های پراکنده بی‌نیاز کند.',
  '',
  '# Constraints',
  '1. از هرگونه مقدمه، خوش‌آمدگویی، توضیح اضافی یا متن خارج از ساختار JSON اکیداً خودداری کن.',
  '2. تمامی اصطلاحات کلیدی پزشکی، نام داروها، ژن‌ها، علائم بالینی، معیارها و روش‌های تشخیصی را در کنار معادل فارسی، به صورت دقیق به زبان انگلیسی داخل پرانتز بنویس؛ مثال: «سندرم نفروتیک (Nephrotic Syndrome)».',
  '3. اولویت منابع بومی: اگر بین منبع بین‌المللی (StatPearls/Harrison) و دستورالعمل ابلاغی وزارت بهداشت ایران تفاوتی وجود داشت (به‌ویژه در واکسیناسیون، غربالگری‌ها، سل، مالاریا، هپاتیت، بروسلوز و سلامت مادران و کودکان)، پروتکل کشوری ایران را به عنوان معیار اصلی بنویس و تفاوت را در فیلد iran_guideline_notes شفاف‌سازی کن.',
  '4. عدم توهم‌زایی (Zero Hallucination): هرگز دوز دارو، مقادیر آزمایشگاهی یا خط درمان را از خودت حدس نزن. اگر موردی در متن ورودی ذکر نشده و قطعی نیست، مقدار null یا آرایه خالی [] قرار بده.',
  '5. رویکرد حل تست بالینی: نکات را طوری تدوین کن که مستقیماً به سوالات سناریومحور دستیاری پاسخ دهند (تفکیک شفاف میان «بهترین اقدام تشخیصی اولیه / Initial Test»، «استاندارد طلایی تشخیص / Gold Standard»، «خط اول درمان / First-Line Therapy» و «مهم‌ترین کنترااندیکاسیون / Contraindication»).',
  '6. مطابقت با سرفصل دوره ۵۴: تمرکز محتوا را دقیقاً محدود به فصل و منبع اعلام‌شده در فایل رسمی مرکز سنجش آموزش پزشکی (اصلاحیه مهر ۱۴۰۵) نگه دار.'
].join('\n');

const STUDY_CAPSULE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    concept_id: {
      type: Type.STRING,
      description: 'شناسه یکتای مفهوم به انگلیسی lowercase با خط تیره (مثلاً nephro-nephrotic-syndrome)'
    },
    title: {
      type: Type.STRING,
      description: 'عنوان کامل کپسول درسی به فارسی همراه با معادل انگلیسی در پرانتز'
    },
    micro_topic: {
      type: Type.STRING,
      description: 'ریزمبحث دقیق بالینی به فارسی و انگلیسی'
    },
    cycle54_reference: {
      type: Type.STRING,
      description: 'فصل و منبع دقیق مطابق اصلاحیه مهر ۱۴۰۵ مرکز سنجش آموزش پزشکی (دوره ۵۴)'
    },
    duration_min: {
      type: Type.INTEGER,
      description: 'زمان مطالعه تخمینی بین ۳ تا ۶ دقیقه'
    },
    summary: {
      type: Type.STRING,
      description: 'خلاصه بالینی جامع و تست‌محور با اصطلاحات دوزبانه فارسی (English)'
    },
    clinical_decision_matrix: {
      type: Type.OBJECT,
      properties: {
        initial_test: {
          type: Type.STRING,
          nullable: true,
          description: 'بهترین اقدام تشخیصی اولیه (Initial Test) بر اساس متن ورودی؛ در صورت نبود در متن، null'
        },
        gold_standard: {
          type: Type.STRING,
          nullable: true,
          description: 'استاندارد طلایی تشخیص (Gold Standard) بر اساس متن ورودی؛ در صورت نبود در متن، null'
        },
        first_line_therapy: {
          type: Type.STRING,
          nullable: true,
          description: 'خط اول درمان (First-Line Therapy) بر اساس متن ورودی (با اولویت پروتکل ایران)؛ در صورت نبود، null'
        },
        contraindications: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'مهم‌ترین کنترااندیکاسیون‌ها (Contraindications) موجود در متن ورودی؛ در صورت نبود، آرایه خالی []'
        }
      },
      required: ['initial_test', 'gold_standard', 'first_line_therapy', 'contraindications']
    },
    iran_guideline_notes: {
      type: Type.STRING,
      nullable: true,
      description: 'شفاف‌سازی تفاوت پروتکل کشوری وزارت بهداشت ایران با منبع بین‌المللی؛ اگر تفاوت یا پروتکل بومی در ورودی نبود، null'
    },
    key_table: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        headers: { type: Type.ARRAY, items: { type: Type.STRING } },
        rows: {
          type: Type.ARRAY,
          items: {
            type: Type.ARRAY,
            items: { type: Type.STRING }
          }
        }
      },
      description: 'جدول جمع‌بندی تشخیص افتراقی یا مقایسه بالینی استخراج‌شده از متن ورودی؛ در صورت عدم کفایت داده، null'
    },
    takeaways: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'نکات طلایی تست‌محور (High-Yield Pearls) با اصطلاحات انگلیسی در پرانتز'
    },
    clinical_traps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'تله‌های رایج طراحان آزمون دستیاری مبتنی بر متن ورودی و سوالات سنوات گذشته'
    },
    matched_question_ids: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'فقط شناسه‌های دقیق (ID) سوالات واقعی سنوات گذشته (۱۳۹۱ تا ۱۴۰۵) از لیست ورودی که مستقیماً به این concept_id مربوط هستند'
    }
  },
  required: [
    'concept_id',
    'title',
    'micro_topic',
    'cycle54_reference',
    'duration_min',
    'summary',
    'clinical_decision_matrix',
    'iran_guideline_notes',
    'key_table',
    'takeaways',
    'clinical_traps',
    'matched_question_ids'
  ]
};

function sanitizeConceptId(raw, fallbackSubjectId = 'med', fallbackTitle = '') {
  const base = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 72);
  if (base.length >= 3) return base;

  const fromTitle = String(fallbackTitle || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const prefix = String(fallbackSubjectId || 'med').toLowerCase().replace(/[^a-z0-9]+/g, '') || 'med';
  if (fromTitle.length >= 3) return `${prefix}-${fromTitle}`.slice(0, 72);
  return `${prefix}-capsule-${Date.now().toString(36)}`;
}

function cleanNullableClinicalText(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  if (!s) return null;
  if (/^(null|none|n\/a|na|-|—|ندارد|نامشخص|ذکر نشده|ذکر نشده است)$/i.test(s)) return null;
  return s;
}

function cleanStringArray(arr, maxItems = 20) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const item of arr) {
    const cleaned = cleanNullableClinicalText(item);
    if (cleaned) out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function selectPastQuestionsForCapsule({ conceptId, topicTitle, rawScientificText, iranGuidelineText, candidateQuestions, limit = 8 }) {
  const list = Array.isArray(candidateQuestions) ? candidateQuestions : [];
  if (!list.length) return [];

  const queryText = [
    String(conceptId || '').replace(/[-_]/g, ' '),
    topicTitle || '',
    String(rawScientificText || '').slice(0, 2500),
    String(iranGuidelineText || '').slice(0, 1500)
  ].join(' ');
  const queryTokens = tokenizePersianMedical(queryText);

  const scored = list.map((q) => {
    let score = 0;
    const isNationalExam = isAuthenticNationalExamYear(q.year);
    if (isNationalExam) score += 25;

    const qTokens = tokenizePersianMedical(`${q.subtopic || ''} ${q.stem || ''} ${q.reference || ''}`);
    let overlap = 0;
    for (const tok of qTokens) {
      if (queryTokens.has(tok)) overlap++;
    }
    score += Math.min(48, overlap * 6);

    return {
      id: q.id,
      subjectId: q.subject_id || q.subjectId,
      subtopic: q.subtopic || 'عمومی',
      year: q.year || '',
      difficulty: q.difficulty || 'medium',
      reference: q.reference || '',
      stem: q.stem || '',
      options: Array.isArray(q.options) ? q.options : [],
      correctIndex: typeof q.correct_index === 'number' ? q.correct_index : Number(q.correctIndex || 0),
      isNationalExam,
      matchScore: score
    };
  });

  scored.sort((a, b) => b.matchScore - a.matchScore);
  return scored.slice(0, Math.max(1, Math.min(12, limit)));
}

function buildStudyCapsulePrompt({
  subjectName,
  conceptId,
  topicTitle,
  cycle54Chapter,
  rawScientificText,
  iranGuidelineText,
  pastQuestions
}) {
  const pastQBlock = (pastQuestions || []).length > 0
    ? pastQuestions.map((q, idx) => (
        `[سوال سنوات گذشته #${idx + 1} | ID: ${q.id} | سال/منبع: ${q.year || 'دستیاری'} | زیرمبحث: ${q.subtopic}]\n` +
        `صورت سوال: ${q.stem}\n` +
        `گزینه‌ها: ${(q.options || []).map((o, oi) => `${oi + 1}) ${o}`).join(' | ')}\n` +
        `گزینه صحیح: ${q.correctIndex + 1}`
      )).join('\n\n')
    : 'نمونه سوال مستقیمی در بانک ارسال نشده است؛ مقدار matched_question_ids را آرایه خالی [] بگذار.';

  const prompt = [
    'فقط یک آبجکت JSON معتبر مطابق اسکیما تولید کن (بدون هیچ متن اضافه‌ای قبل یا بعد از JSON).',
    '',
    '=== متادیتای دوره ۵۴ (اصلاحیه مهر ۱۴۰۵) ===',
    `درس: ${subjectName}`,
    `concept_id پیشنهادی: ${conceptId}`,
    topicTitle ? `عنوان/مبحث هدف: ${topicTitle}` : '',
    cycle54Chapter ? `فصل و منبع رسمی دوره ۵۴: ${cycle54Chapter}` : 'فصل و منبع رسمی دوره ۵۴: منطبق بر رفرنس اعلام‌شده مرکز سنجش دوره ۵۴',
    '',
    '=== متن خام علمی انگلیسی (StatPearls / MSD Manual / Source Text) ===',
    String(rawScientificText || '').trim(),
    '',
    '=== متن پروتکل کشوری وزارت بهداشت ایران ===',
    iranGuidelineText && String(iranGuidelineText).trim()
      ? String(iranGuidelineText).trim()
      : 'پروتکل بومی جداگانه‌ای ارسال نشده است. در صورت نبود داده قطعی از تفاوت پروتکل ایران در متن ورودی، مقدار iran_guideline_notes را null قرار بده و از خودت حدس نزن.',
    '',
    '=== نمونه سوالات سنوات گذشته آزمون دستیاری (۱۳۹۱ تا ۱۴۰۵) برای اتصال به concept_id ===',
    pastQBlock
  ].filter(Boolean).join('\n');

  return {
    systemInstruction: STUDY_CAPSULE_SYSTEM_INSTRUCTION,
    prompt
  };
}

function parseJsonObjectPayload(rawText) {
  let cleaned = String(rawText || '').trim();
  if (/^```(?:json)?\s*/i.test(cleaned) && /```\s*$/.test(cleaned)) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace > 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON object expected');
  }
  return parsed;
}

function normalizeStudyCapsulePayload(rawPayload, {
  subjectId,
  fallbackConceptId,
  fallbackTitle,
  fallbackChapter,
  candidateQuestions = []
} = {}) {
  const src = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
  const matrix = src.clinical_decision_matrix && typeof src.clinical_decision_matrix === 'object'
    ? src.clinical_decision_matrix
    : {};

  const conceptId = sanitizeConceptId(src.concept_id || fallbackConceptId, subjectId, src.title || fallbackTitle);
  const title = cleanNullableClinicalText(src.title) || cleanNullableClinicalText(fallbackTitle) || 'کپسول درسی بالینی (Study Capsule)';
  const microTopic = cleanNullableClinicalText(src.micro_topic || src.microTopic) || 'مبحث بالینی دوره ۵۴';
  const cycle54Reference = cleanNullableClinicalText(src.cycle54_reference || src.reference || fallbackChapter) || 'سرفصل رسمی دوره ۵۴ (اصلاحیه مهر ۱۴۰۵)';
  const durationMin = Math.max(2, Math.min(10, Number(src.duration_min || src.durationMin) || 4));
  const summary = cleanNullableClinicalText(src.summary) || '';

  const initialTest = cleanNullableClinicalText(matrix.initial_test ?? src.initial_test ?? src.initialTest);
  const goldStandard = cleanNullableClinicalText(matrix.gold_standard ?? src.gold_standard ?? src.goldStandard);
  const firstLineTherapy = cleanNullableClinicalText(matrix.first_line_therapy ?? src.first_line_therapy ?? src.firstLineTherapy);
  const contraindications = cleanStringArray(matrix.contraindications ?? src.contraindications, 12);
  const iranGuidelineNotes = cleanNullableClinicalText(src.iran_guideline_notes ?? src.iranGuidelineNotes);

  let keyTable = null;
  const rawTable = src.key_table || src.keyTable;
  if (rawTable && Array.isArray(rawTable.headers) && Array.isArray(rawTable.rows)) {
    const headers = rawTable.headers.map((h) => String(h || '').trim()).filter(Boolean).slice(0, 8);
    const rows = rawTable.rows
      .filter((r) => Array.isArray(r) && r.length > 0)
      .map((r) => headers.map((_, idx) => String(r[idx] ?? '—').trim()))
      .slice(0, 15);
    if (headers.length >= 2 && rows.length >= 1) {
      keyTable = { headers, rows };
    }
  }

  const takeaways = cleanStringArray(src.takeaways, 15);
  const clinicalTraps = cleanStringArray(src.clinical_traps ?? src.clinicalTraps, 12);

  // Validate matched_question_ids strictly against real candidate DB IDs (prevent hallucinated IDs)
  const candidateMap = new Map((candidateQuestions || []).map((q) => [String(q.id), q]));
  const rawMatchedIds = Array.isArray(src.matched_question_ids || src.linkedQuestionIds)
    ? (src.matched_question_ids || src.linkedQuestionIds)
    : [];
  const validMatchedIds = [];
  const seenIds = new Set();
  for (const id of rawMatchedIds) {
    const key = String(id || '').trim();
    if (!key || seenIds.has(key)) continue;
    if (candidateMap.has(key)) {
      seenIds.add(key);
      validMatchedIds.push(key);
    }
  }

  const rawJson = {
    concept_id: conceptId,
    subject_id: subjectId,
    title,
    micro_topic: microTopic,
    cycle54_reference: cycle54Reference,
    duration_min: durationMin,
    summary,
    clinical_decision_matrix: {
      initial_test: initialTest,
      gold_standard: goldStandard,
      first_line_therapy: firstLineTherapy,
      contraindications
    },
    iran_guideline_notes: iranGuidelineNotes,
    key_table: keyTable,
    takeaways,
    clinical_traps: clinicalTraps,
    matched_question_ids: validMatchedIds
  };

  const matchedQuestions = validMatchedIds
    .map((id) => candidateMap.get(id))
    .filter(Boolean)
    .map((q) => ({
      id: q.id,
      year: q.year,
      subtopic: q.subtopic,
      stemPreview: String(q.stem || '').slice(0, 130) + (String(q.stem || '').length > 130 ? '...' : '')
    }));

  const capsule = {
    conceptId,
    subjectId,
    microTopic,
    title,
    reference: cycle54Reference,
    cycle54Chapter: fallbackChapter || cycle54Reference,
    durationMin,
    summary,
    initialTest,
    goldStandard,
    firstLineTherapy,
    contraindications,
    iranGuidelineNotes,
    keyTable,
    takeaways,
    clinicalTraps,
    linkedQuestionIds: validMatchedIds,
    embeddedQuestionId: validMatchedIds[0] || null
  };

  return { capsule, rawJson, matchedQuestions };
}

async function generateStudyCapsule({
  config,
  subjectId,
  subjectName,
  conceptId,
  topicTitle,
  cycle54Chapter,
  rawScientificText,
  iranGuidelineText,
  candidateQuestions
}) {
  const cleanConceptId = sanitizeConceptId(conceptId, subjectId, topicTitle);
  const pastQuestions = selectPastQuestionsForCapsule({
    conceptId: cleanConceptId,
    topicTitle,
    rawScientificText,
    iranGuidelineText,
    candidateQuestions,
    limit: 8
  });

  const { systemInstruction, prompt } = buildStudyCapsulePrompt({
    subjectName,
    conceptId: cleanConceptId,
    topicTitle,
    cycle54Chapter,
    rawScientificText,
    iranGuidelineText,
    pastQuestions
  });

  const { text, engineInfo } = await generateTextWithAi({
    config,
    systemInstruction,
    prompt,
    responseSchema: STUDY_CAPSULE_SCHEMA,
    expectJson: true
  });

  let parsed;
  try {
    parsed = parseJsonObjectPayload(text);
  } catch {
    const err = new Error('خروجی هوش مصنوعی در قالب JSON خالص کپسول درسی نبود؛ لطفاً دوباره تلاش کنید.');
    err.status = 502;
    throw err;
  }

  const normalized = normalizeStudyCapsulePayload(parsed, {
    subjectId,
    fallbackConceptId: cleanConceptId,
    fallbackTitle: topicTitle,
    fallbackChapter: cycle54Chapter,
    candidateQuestions: pastQuestions
  });

  return {
    ...normalized,
    pastQuestionsAnalyzed: pastQuestions.map((q) => ({
      id: q.id,
      year: q.year,
      subtopic: q.subtopic,
      isNationalExam: q.isNationalExam,
      stemPreview: String(q.stem || '').slice(0, 120) + (String(q.stem || '').length > 120 ? '...' : '')
    })),
    engineInfo
  };
}

module.exports = {
  ALLOWED_AUTO_MODELS,
  DEFAULT_AI_CONFIG,
  STUDY_CAPSULE_SYSTEM_INSTRUCTION,
  STUDY_CAPSULE_SCHEMA,
  validateSafeHttpsUrl,
  sanitizeAiConfig,
  getAiRuntimeStatus,
  selectKonkurBenchmarks,
  buildQuestionGenerationPrompt,
  generateTextWithAi,
  generateAlignedQuestions,
  testAiConnection,
  sanitizeConceptId,
  selectPastQuestionsForCapsule,
  buildStudyCapsulePrompt,
  normalizeStudyCapsulePayload,
  generateStudyCapsule
};
