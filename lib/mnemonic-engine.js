const { Type } = require('@google/genai');
const {
  generateTextWithAi,
  getAiRuntimeStatus,
  createGeminiClient,
  mapAiProviderError
} = require('./ai-question-engine');

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

// Lightweight in-memory LRU cache for instant repeat / sample mnemonic requests
const MNEMONIC_CACHE = new Map();
const MNEMONIC_CACHE_MAX = 120;
const MNEMONIC_CACHE_TTL_MS = 15 * 60 * 1000;

function toPersianDigits(num) {
  return String(num).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] || d);
}

function normalizeCodeKey(code) {
  return String(code || '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200f\s\-_.,:;!?،؛«»"'()[\]{}]+/g, '')
    .trim()
    .toLowerCase();
}

function parseStepsFromInput(rawInput) {
  if (Array.isArray(rawInput)) {
    return rawInput
      .map((item) => cleanStepLine(item))
      .filter(Boolean)
      .slice(0, 20);
  }
  return String(rawInput || '')
    .split(/\r?\n/)
    .map((line) => cleanStepLine(line))
    .filter(Boolean)
    .slice(0, 20);
}

function cleanStepLine(line) {
  return String(line || '')
    .replace(/^\s*(?:[\d۰-۹٠-٩]+[.)\-–—:]\s+|[•●▪▫◆◇■□\-–—*+]+\s*)/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractLeadingToken(step, language = 'fa') {
  const text = String(step || '').trim();
  if (!text) return '•';
  if (language === 'en') {
    const enMatch = text.match(/\(([A-Za-z][^)]+)\)/) || text.match(/[A-Za-z][A-Za-z0-9]*/);
    if (enMatch) {
      const candidate = (enMatch[1] || enMatch[0]).trim();
      return candidate.charAt(0).toUpperCase();
    }
  }
  const faMatch = text.match(/[\u0621-\u064A\u067E\u0686\u0698\u06AF\u06A9\u06CC\u0622A-Za-z]/);
  return faMatch ? faMatch[0].toUpperCase() : text.charAt(0);
}

// Compact schema: outputs tokens[] in exact step order instead of repeating every step string 3x,
// cutting output tokens by ~55% and boosting response speed substantially while server reconstructs mapping[].
const MNEMONIC_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    suggestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          code: {
            type: Type.STRING,
            description: 'The memorable acronym, rhyming phrase, or vivid mnemonic sentence'
          },
          style: {
            type: Type.STRING,
            description: 'One of: acronym | phrase | sentence'
          },
          meaning: {
            type: Type.STRING,
            description: 'Crisp 1-sentence mental image or recall cue explaining why this mnemonic sticks instantly'
          },
          tokens: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Exact letter, syllable, or word corresponding to each input step in exact 1-to-1 order'
          }
        },
        required: ['code', 'style', 'meaning', 'tokens']
      }
    }
  },
  required: ['suggestions']
};

const SPEECH_PARSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    steps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Clean ordered steps extracted from raw speech, with standard English equivalents in parentheses when clinically relevant'
    },
    detectedTopic: {
      type: Type.STRING,
      description: 'Short label for the clinical or study topic detected from the speech'
    }
  },
  required: ['steps', 'detectedTopic']
};

function getToneCreativeGuidance(tone, language) {
  const t = String(tone || '').trim();
  if (language === 'en') {
    if (/شعر|قافیه|ریتم/i.test(t)) return 'Use catchy rhythm, alliteration, or a snappy rhyming hook.';
    if (/داستان|تصویر/i.test(t)) return 'Build an exaggerated, unforgettable mental movie scene (method of loci).';
    if (/طنز|شوخ/i.test(t)) return 'Use witty, hospital-rounds humor that residents instantly grin at and never forget.';
    if (/فوق‌کوتاه|شب امتحان|کوتاه/i.test(t)) return 'Ultra-terse board-exam shorthand: minimum syllables, maximum instant recall.';
    return 'Crisp clinical emergency recall style like classic board mnemonics (MONA, ABCDE, MUDPILES).';
  }
  if (/شعر|قافیه|ریتم/i.test(t)) {
    return 'لحن شعرک و قافیه‌دار: از وزن آهنگین، هم‌آوایی یا مصراع کوتاه ریتمیک استفاده کن که مثل ضرب‌المثل در ذهن بماند.';
  }
  if (/داستان|تصویر/i.test(t)) {
    return 'لحن تصویرسازی ذهنی (کاخ حافظه): یک صحنه تصویری زنده، عجیب یا ملموس بساز که ترتیب مراحل مثل فیلم از جلو چشم رد شود.';
  }
  if (/طنز|شوخ/i.test(t)) {
    return 'لحن طنز بخش بیمارستانی: شوخ، صمیمی، کشیک‌پسند و به زبان روزمره اینترن‌ها و رزیدنت‌ها تا با یک لبخند برای همیشه حفظ شود.';
  }
  if (/فوق‌کوتاه|شب امتحان|کوتاه/i.test(t)) {
    return 'لحن فوق‌کوتاه شب امتحان: حداقل تعداد کلمه و هجا، کاملاً کوبنده و مناسب مرور ۳ ثانیه‌ای سر جلسه آزمون دستیاری.';
  }
  return 'لحن بالینی و فوریت‌ها: روان، حرفه‌ای، خوش‌تلفظ و هم‌تراز با کدهای ماندگار پزشکی (مثل MONA یا ABCDE ولی به فارسی کاملاً طبیعی).';
}

function getAttemptStrategyDescriptor(attemptIndex, requestedStyle, language) {
  const attempt = Math.max(1, Number(attemptIndex) || 1);
  if (attempt === 1) {
    if (requestedStyle === 'sentence') {
      return {
        key: 'natural_sentence',
        labelFa: 'جمله یادآور تصویری و روان',
        temperature: 0.78,
        directive: language === 'en'
          ? 'Attempt 1 (Natural Mnemonic Sentence): Create vivid, punchy English mnemonic sentences where each word starts with the exact initial letter of each step in strict order.'
          : 'تلاش ۱ (جمله یادآور تصویری): جمله‌های کوتاه، خوش‌آهنگ و تصویری فارسی بساز که حرف اول هر کلمه دقیقاً مطابق ترتیب مراحل باشد و در ذهن پزشک حک شود.'
      };
    }
    return {
      key: 'natural_acronym',
      labelFa: 'سرواژه معنادار و خوش‌آهنگ',
      temperature: 0.76,
      directive: language === 'en'
        ? 'Attempt 1 (Natural Acronym): Prioritize real, catchy English words, smooth medical acronyms, or vivid 2-word hooks strictly preserving item order.'
        : 'تلاش ۱ (سرواژه معنادار و خوش‌آهنگ): اولویت مطلق با ساخت کلمه واقعی فارسی، ترکیب آشنای خوش‌تلفظ، یا عبارت ۲-۳ کلمه‌ای فوق‌العاده به‌یادماندنی است که دقیقاً ترتیب مراحل را حفظ کند. از سرهم‌بندی حروف خشک و بی‌معنی اکیداً پرهیز کن.'
    };
  }

  if (attempt === 2) {
    return {
      key: 'vivid_sentence',
      labelFa: 'داستانک تصویری و ریتمیک',
      temperature: 0.88,
      directive: language === 'en'
        ? 'Attempt 2 (Vivid Mnemonic Story): Craft memorable, visual short sentences or rhythmic clinical micro-stories where each word locks onto a step in exact order.'
        : 'تلاش ۲ (داستانک تصویری و ریتمیک): از سرواژه‌های معمولی فاصله بگیر و یک جمله تصویری، شوخ یا ریتمیک بسیار ملموس بساز که هر کلمه دقیقاً کلید یک مرحله به ترتیب باشد.'
    };
  }

  return {
    key: 'phonetic_creative',
    labelFa: 'خلاقیت آوایی، قافیه و کد کشیک',
    temperature: 0.95,
    directive: language === 'en'
      ? 'Attempt 3+ (Phonetic / Creative Blending): Use poetic rhythm, rhyming hooks, colloquial hospital shorthand, or clever phonetic wordplay that sticks instantly—strictly preserving step order.'
      : 'تلاش ۳ به بعد (خلاقیت آوایی و قافیه): از قافیه، وزن آهنگین، اصطلاحات محاوره‌ای بخش بیمارستانی و بازی آوایی هوشمندانه استفاده کن تا ایده‌ای کاملاً تازه، خلاقانه و فراموش‌نشدنی تولید شود—با حفظ دقیق ترتیب مراحل.'
  };
}

function buildMnemonicPrompt({
  items,
  language = 'fa',
  style = 'hybrid',
  tone = 'بالینی و فوریت‌ها',
  customHook = '',
  attemptIndex = 1,
  generatedHistory = [],
  count = 3
}) {
  const safeLang = language === 'en' ? 'en' : 'fa';
  const safeStyle = ['hybrid', 'acronym', 'sentence'].includes(style) ? style : 'hybrid';
  const safeTone = String(tone || 'بالینی و فوریت‌ها').trim().slice(0, 80);
  const safeHook = String(customHook || '').trim().slice(0, 60);
  const safeCount = Math.max(1, Math.min(4, Number(count) || 3));
  const cleanHistory = (Array.isArray(generatedHistory) ? generatedHistory : [])
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .slice(-40);

  const strategy = getAttemptStrategyDescriptor(attemptIndex, safeStyle, safeLang);
  const toneGuide = getToneCreativeGuidance(safeTone, safeLang);

  const styleInstruction = safeStyle === 'acronym'
    ? (safeLang === 'en'
        ? 'Style: acronym (short pronounceable code/word; style="acronym").'
        : 'سبک: سرواژه کوتاه و خوش‌تلفظ (style="acronym").')
    : safeStyle === 'sentence'
      ? (safeLang === 'en'
          ? 'Style: mnemonic sentence (vivid short sentence; style="sentence").'
          : 'سبک: جمله یادآور کوتاه و تصویری (style="sentence").')
      : (safeLang === 'en'
          ? 'Style: hybrid smart mix (1 sharp acronym, 1 catchy phrase/rhyme, 1 vivid sentence).'
          : 'سبک ترکیبی هوشمند: در هر بار تولید، تنوع واقعی بده (مثلاً یکی سرواژه خوش‌تلفظ، یکی عبارت ریتمیک/قافیه‌دار و یکی جمله تصویری کوتاه).');

  const systemInstruction = [
    safeLang === 'en'
      ? 'You are an elite medical memory coach crafting unforgettable, ultra-catchy clinical mnemonics.'
      : 'تو برترین استاد حافظه‌یار (Mnemonic) پزشکی ایران هستی. هدف تو خلق رمزهای واقعی، بامزه، تصویری و فراموش‌نشدنی است که با یک بار خواندن در ذهن حک شوند.',
    'قوانین قطعی و غیرقابل تخطی:',
    `1. EXACT ORDER: "tokens" array MUST have length EXACTLY ${items.length} matching input steps 1..${items.length} in strict order.`,
    safeLang === 'en'
      ? '2. ZERO GIBBERISH: Never concatenate random letters into non-words. Every acronym must be a real English word/pronounceable hook, or use a vivid memorable phrase/sentence.'
      : '2. ممنوعیت مطلق واژه بی‌معنی (خط قرمز): به هیچ وجه حروف اول را به هم نچسبان تا کلمه من‌درآوردی بسازی (مثال ممنوع و غلط: «شپگمعد» یا «کگمشد»!). قبل از انتخاب هر «code»، چک کن آیا واقعاً در زبان فارسی وجود دارد و خوش‌آهنگ است؟ اگر با حروف اول یک کلمه واقعی لغت‌نامه ساخته نشد، هرگز کلمه جعلی نساز؛ به جایش از کلیدواژه‌های جایگزین مرحله (مثلاً به جای «محافظ صورت یا عینک» حرف «ع» عینک یا «ش» شیلد را بردار) یا یک عبارت/جمله کوتاه کاملاً معنادار و تصویری بساز.',
    '3. CONCISE MEANING: Keep "meaning" to ONE punchy sentence explaining the vivid mental picture or wordplay.',
    '4. STYLE ENUM: "style" must be "acronym", "phrase", or "sentence".',
    safeLang === 'en'
      ? '5. LANGUAGE: Write "code", "meaning", and "tokens" in crisp English.'
      : '5. خلاقیت و فارسی شیرین: "code"، "meaning" و "tokens" را به فارسی روان، طبیعی و به‌یادماندنی بنویس. جمله یا عبارت یادآور باید تصویر ذهنی واضح، ریتم یا طنز دلنشین داشته باشد (نه کنار هم چیدن کلمات بی‌ربط!).',
    '6. Output valid JSON only matching the schema.'
  ].join('\n');

  const numberedItems = items
    .map((item, idx) => `${idx + 1}. ${item}`)
    .join('\n');

  const blacklistSection = cleanHistory.length > 0
    ? `CRITICAL: Strictly DO NOT repeat, reuse, or closely imitate any of these previously generated results: ${JSON.stringify(cleanHistory)}`
    : '';

  const customHookSection = safeHook
    ? (safeLang === 'en'
        ? `User Creative Hint (incorporate naturally if possible): "${safeHook}"`
        : `کلمه یا زاویه دلخواه کاربر (در صورت امکان طبیعی در ایده بگنجان): «${safeHook}»`)
    : '';

  const diversityDirective = (safeStyle === 'hybrid' && safeCount >= 3)
    ? (safeLang === 'en'
        ? 'Ensure the 3 suggestions span 3 distinct angles: (1) a real word/tight phrase, (2) a vivid visual story/sentence, and (3) a rhythmic rhyme or hospital-rounds hook.'
        : 'تنوع واقعی در ۳ پیشنهاد: (۱) یک کلمه واقعی یا ترکیب کوتاهِ کاملاً معنادار (نه سرهم‌بندی حروف!)، (۲) یک جمله تصویری و داستانک زنده یا طنز بالینی، (۳) یک عبارت ریتمیک/قافیه‌دار که از نظر ترتیب کاملاً دقیق باشد.')
    : '';

  const prompt = [
    `Generate ${safeCount} distinct, creative, high-retention mnemonic suggestion(s) for these ${items.length} ordered steps.`,
    `Language: ${safeLang === 'en' ? 'English' : 'Persian (فارسی)'}`,
    styleInstruction,
    diversityDirective,
    toneGuide,
    `Strategy (Attempt #${Math.max(1, Number(attemptIndex) || 1)}): ${strategy.directive}`,
    customHookSection,
    blacklistSection,
    '=== ORDERED STEPS ===',
    numberedItems
  ].filter(Boolean).join('\n');

  return { systemInstruction, prompt, strategy };
}

function parseJsonStrict(rawText) {
  let cleaned = String(rawText || '').trim();
  if (/^```(?:json)?\s*/i.test(cleaned) && /```\s*$/.test(cleaned)) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace > 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(cleaned);
}

function normalizeSuggestions(rawPayload, items, { language = 'fa', generatedHistory = [] } = {}) {
  const list = Array.isArray(rawPayload?.suggestions) ? rawPayload.suggestions : [];
  const blacklist = new Set((generatedHistory || []).map(normalizeCodeKey).filter(Boolean));
  const seen = new Set();
  const normalized = [];

  for (const s of list) {
    const code = String(s?.code || '').trim();
    if (!code) continue;
    const key = normalizeCodeKey(code);
    if (!key || blacklist.has(key) || seen.has(key)) continue;
    seen.add(key);

    const rawStyle = String(s?.style || '').trim().toLowerCase();
    const style = ['acronym', 'phrase', 'sentence'].includes(rawStyle)
      ? rawStyle
      : (code.split(/\s+/).length >= 4 ? 'sentence' : (code.split(/\s+/).length >= 2 ? 'phrase' : 'acronym'));

    const meaning = String(s?.meaning || '').trim() ||
      (language === 'en'
        ? 'Ordered memory hook matching each step sequentially.'
        : 'رمزگذاری منظم مطابق با ترتیب دقیق مراحل.');

    const rawTokens = Array.isArray(s?.tokens) ? s.tokens : null;
    const rawMapping = Array.isArray(s?.mapping) ? s.mapping : [];
    const mapping = items.map((origItem, idx) => {
      const fromTokens = rawTokens ? String(rawTokens[idx] || '').trim() : '';
      const fromMapping = String(rawMapping[idx]?.token || '').trim();
      const token = fromTokens || fromMapping || extractLeadingToken(origItem, language);
      return {
        token,
        item: origItem
      };
    });

    normalized.push({ code, style, meaning, mapping });
  }

  return normalized;
}

function makeCacheKey({ items, language, style, tone, customHook, count }) {
  return JSON.stringify([
    language,
    style,
    tone,
    String(customHook || '').trim().toLowerCase(),
    count,
    items.map((x) => x.toLowerCase())
  ]);
}

function readMnemonicCache(key) {
  const hit = MNEMONIC_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > MNEMONIC_CACHE_TTL_MS) {
    MNEMONIC_CACHE.delete(key);
    return null;
  }
  return hit.value;
}

function writeMnemonicCache(key, value) {
  if (MNEMONIC_CACHE.size >= MNEMONIC_CACHE_MAX) {
    const oldestKey = MNEMONIC_CACHE.keys().next().value;
    if (oldestKey !== undefined) MNEMONIC_CACHE.delete(oldestKey);
  }
  MNEMONIC_CACHE.set(key, { ts: Date.now(), value });
}

async function generateMnemonics({
  config,
  items,
  language = 'fa',
  style = 'hybrid',
  tone = 'بالینی و فوریت‌ها',
  customHook = '',
  attemptIndex = 1,
  generatedHistory = [],
  count = 3
}) {
  const cleanItems = parseStepsFromInput(items);
  if (cleanItems.length < 2) {
    const err = new Error('لطفاً حداقل ۲ مورد یا مرحله برای ساخت سرواژه وارد کنید.');
    err.status = 400;
    throw err;
  }

  const safeAttempt = Math.max(1, Number(attemptIndex) || 1);
  const safeCount = Math.max(1, Math.min(4, Number(count) || 3));
  const cleanHistory = Array.isArray(generatedHistory) ? generatedHistory.filter(Boolean) : [];

  // Instant cache hit for clean first-attempt requests
  const canUseCache = safeAttempt === 1 && cleanHistory.length === 0;
  const cacheKey = canUseCache
    ? makeCacheKey({ items: cleanItems, language, style, tone, customHook, count: safeCount })
    : '';

  if (canUseCache) {
    const cached = readMnemonicCache(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const { systemInstruction, prompt, strategy } = buildMnemonicPrompt({
    items: cleanItems,
    language,
    style,
    tone,
    customHook,
    attemptIndex: safeAttempt,
    generatedHistory: cleanHistory,
    count: safeCount
  });

  // Dynamic integer seed guarantees genuine variation across retries even on models without temperature
  const seed = Math.floor((Date.now() % 1000000) + safeAttempt * 7919 + Math.random() * 10000);

  const { text, engineInfo } = await generateTextWithAi({
    config,
    systemInstruction,
    prompt,
    responseSchema: MNEMONIC_RESPONSE_SCHEMA,
    expectJson: true,
    temperature: strategy.temperature,
    seed,
    thinkingLevel: 'MEDIUM'
  });

  let parsed;
  try {
    parsed = parseJsonStrict(text);
  } catch {
    const err = new Error('پاسخ هوش مصنوعی در قالب JSON استاندارد نبود؛ لطفاً دوباره تلاش کنید.');
    err.status = 502;
    throw err;
  }

  let suggestions = normalizeSuggestions(parsed, cleanItems, { language, generatedHistory: cleanHistory });

  // If strict blacklist filtered everything out (rare), relax only the blacklist while still keeping uniqueness
  if (suggestions.length === 0) {
    suggestions = normalizeSuggestions(parsed, cleanItems, { language, generatedHistory: [] });
  }

  if (suggestions.length === 0) {
    const err = new Error('پیشنهاد معتبری از هوش مصنوعی دریافت نشد؛ لطفاً دوباره تلاش کنید.');
    err.status = 502;
    throw err;
  }

  const result = {
    suggestions,
    attemptIndex: safeAttempt,
    strategy: {
      key: strategy.key,
      labelFa: strategy.labelFa
    },
    engineInfo
  };

  if (canUseCache && cacheKey) {
    writeMnemonicCache(cacheKey, result);
  }

  return result;
}

async function parseSpeechTranscriptToSteps({ config, transcript, language = 'fa' }) {
  const raw = String(transcript || '').trim();
  if (raw.length < 3) {
    const err = new Error('متن صوتی برای پردازش خیلی کوتاه است.');
    err.status = 400;
    throw err;
  }

  const safeLang = language === 'en' ? 'en' : 'fa';

  const systemInstruction = safeLang === 'en'
    ? [
        'Clinical transcription editor. Convert casual spoken dictation into a clean ordered list of steps.',
        'Strip filler words, preserve exact order, normalize clinical terms. Return JSON only.'
      ].join('\n')
    : [
        'ویراستار سریع گفتار بالینی فارسی. متن محاوره‌ای کاربر را به فهرست تمیز و مرتب مراحل تبدیل کن.',
        'کلمات اضافه (اول، بعدش، هم بذار، دیگه، آخر سر) را حذف کن، ترتیب دقیق را حفظ کن، و در موارد پزشکی معادل انگلیسی کوتاه را در پرانتز کنار فارسی بنویس (مثل: شستن دست (Hand Hygiene)). فقط JSON برگردان.'
      ].join('\n');

  const prompt = `Transcript (${safeLang}):\n${raw}`;

  const { text, engineInfo } = await generateTextWithAi({
    config,
    systemInstruction,
    prompt,
    responseSchema: SPEECH_PARSE_SCHEMA,
    expectJson: true,
    temperature: 0.2,
    thinkingLevel: 'LOW'
  });

  let parsed;
  try {
    parsed = parseJsonStrict(text);
  } catch {
    const err = new Error('پردازش ساختاریافته گفتار ناموفق بود؛ لطفاً دوباره تلاش کنید.');
    err.status = 502;
    throw err;
  }

  const steps = parseStepsFromInput(parsed?.steps || []);
  if (steps.length === 0) {
    const err = new Error('مرحله مشخصی از گفتار استخراج نشد؛ لطفاً واضح‌تر صحبت کنید.');
    err.status = 422;
    throw err;
  }

  const numberedText = steps
    .map((step, idx) => (safeLang === 'en' ? `${idx + 1}. ${step}` : `${toPersianDigits(idx + 1)}. ${step}`))
    .join('\n');

  return {
    steps,
    numberedText,
    detectedTopic: String(parsed?.detectedTopic || '').trim(),
    engineInfo
  };
}

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/flac'
]);

function sanitizeAudioMimeType(rawMime) {
  const base = String(rawMime || 'audio/webm').split(';')[0].trim().toLowerCase();
  if (ALLOWED_AUDIO_MIMES.has(base)) return base;
  return 'audio/webm';
}

function stripAudioDataUrlPrefix(audioBase64) {
  return String(audioBase64 || '')
    .replace(/^data:[^,]*;base64,/i, '')
    .replace(/\s+/g, '')
    .trim();
}

async function withTimeout(promise, timeoutMs, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(message || 'timeout');
          err.status = 504;
          reject(err);
        }, timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function transcribeAudioToSteps({ config, audioBase64, mimeType = 'audio/webm', language = 'fa' }) {
  const runtimeStatus = getAiRuntimeStatus(config);
  if (runtimeStatus.mode === 'manual') {
    const err = new Error('تبدیل صدا به متن فقط در حالت خودکار (Gemini Auto) پشتیبانی می‌شود؛ در حالت API دستی فعال نیست.');
    err.status = 501;
    throw err;
  }

  const cleanedB64 = stripAudioDataUrlPrefix(audioBase64);

  if (cleanedB64.length < 100) {
    const err = new Error('صدایی ضبط نشد؛ لطفاً میکروفون را چک کنید و کمی واضح‌تر صحبت کنید.');
    err.status = 400;
    throw err;
  }
  // ~7.5 MB binary limit
  if (cleanedB64.length > 10 * 1024 * 1024) {
    const err = new Error('حجم فایل صوتی ضبط‌شده بیش از حد مجاز است (حداکثر حدود ۱ دقیقه).');
    err.status = 413;
    throw err;
  }

  const safeMime = sanitizeAudioMimeType(mimeType);
  const safeLang = language === 'en' ? 'en' : 'fa';

  let rawTranscript = '';
  const maxAttempts = 2;
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const ai = createGeminiClient();
      const audioPart = {
        inlineData: {
          mimeType: safeMime,
          data: cleanedB64
        }
      };
      const promptText = safeLang === 'en'
        ? 'Transcribe this spoken English audio verbatim. Output text only.'
        : 'این فایل صوتی فارسی را دقیق به متن فارسی پیاده‌سازی کن. فقط متن گفتار را بنویس.';

      const response = await withTimeout(
        ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: { parts: [audioPart, { text: promptText }] }
        }),
        45000,
        'Audio transcription timeout'
      );
      rawTranscript = String(response.text || '').trim();
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      const code = Number(err?.status || err?.statusCode || 0);
      const msg = String(err?.message || '');
      const isMissingKey = code === 503 && /GEMINI_API_KEY/.test(msg);
      const isRetryable = !isMissingKey && (
        code === 500 || code === 502 || code === 503 || code === 504 ||
        /timeout|aborted|fetch failed/i.test(msg)
      );
      if (!isRetryable || attempt >= maxAttempts) {
        throw mapAiProviderError(err, 'auto');
      }
      await new Promise((r) => setTimeout(r, 700 * attempt));
    }
  }
  if (lastErr) {
    throw mapAiProviderError(lastErr, 'auto');
  }

  if (rawTranscript.length < 2) {
    const err = new Error('گفتار واضحی در صدای ضبط‌شده تشخیص داده نشد. لطفاً نزدیک‌تر به میکروفون صحبت کنید.');
    err.status = 422;
    throw err;
  }

  const parsed = await parseSpeechTranscriptToSteps({
    config,
    transcript: rawTranscript,
    language: safeLang
  });

  return {
    transcript: rawTranscript,
    ...parsed
  };
}

module.exports = {
  MNEMONIC_RESPONSE_SCHEMA,
  SPEECH_PARSE_SCHEMA,
  parseStepsFromInput,
  cleanStepLine,
  normalizeCodeKey,
  extractLeadingToken,
  getAttemptStrategyDescriptor,
  buildMnemonicPrompt,
  normalizeSuggestions,
  generateMnemonics,
  parseSpeechTranscriptToSteps,
  sanitizeAudioMimeType,
  stripAudioDataUrlPrefix,
  transcribeAudioToSteps
};
