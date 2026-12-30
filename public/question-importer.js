(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ResiProImporter = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SUBJECT_CATALOG = [
    {
      id: 'internal',
      name: 'داخلی',
      aliases: [
        'internal', 'internal medicine', 'medicine', 'int',
        'cardiology', 'cardio', 'cardiovascular', 'heart',
        'gastroenterology', 'gastro', 'gi', 'hepatology', 'liver',
        'hematology', 'hemato', 'oncology', 'hematology oncology', 'heme', 'heme onc', 'blood',
        'nephrology', 'nephro', 'renal', 'kidney',
        'pulmonology', 'pulm', 'respiratory', 'chest', 'lung',
        'endocrinology', 'endocrine', 'endo', 'metabolism',
        'rheumatology', 'rheum', 'immunology', 'allergy',
        'critical care', 'icu', 'emergency', 'emergency medicine',
        'داخلی', 'بیماریهای داخلی', 'بیماری های داخلی', 'هریسون',
        'قلب', 'قلب و عروق', 'کاردیولوژی',
        'ریه', 'بیماریهای ریه', 'بیماری های ریه', 'تنفس',
        'گوارش', 'گوارش و کبد', 'کبد',
        'غدد', 'غدد و متابولیسم', 'متابولیسم',
        'نفرولوژی', 'کلیه', 'کلیه و الکترولیت', 'کلیه و فشار خون', 'آب و الکترولیت',
        'روماتولوژی', 'ایمونولوژی', 'ایمونولوژی و روماتولوژی', 'آلرژی',
        'هماتولوژی', 'خون', 'خون و انکولوژی', 'انکولوژی',
        'طب اورژانس', 'اورژانس'
      ]
    },
    { id: 'pediatrics', name: 'کودکان', aliases: ['pediatrics', 'pediatric', 'pedia', 'peds', 'children', 'neonatology', 'nicu', 'کودکان', 'اطفال', 'نوزادان', 'طب کودکان', 'بیماریهای کودکان', 'بیماری های کودکان', 'نلسون'] },
    { id: 'surgery', name: 'جراحی عمومی', aliases: ['surgery', 'general surgery', 'surg', 'trauma', 'vascular surgery', 'neurosurgery', 'thoracic surgery', 'جراحی', 'جراحی عمومی', 'تروما', 'جراحی عروق', 'جراحی اعصاب', 'لارنس', 'شوارتز'] },
    { id: 'obgyn', name: 'زنان و زایمان', aliases: ['obgyn', 'ob/gyn', 'ob-gyn', 'ob_gyn', 'obg', 'obs', 'gynecology', 'obstetrics', 'obstetrics and gynecology', 'gyn', 'زنان', 'زنان و زایمان', 'زنان و مامایی', 'مامایی و زنان', 'زایمان', 'مامایی', 'بکمن', 'ویلیامز', 'نواک'] },
    { id: 'infectious', name: 'عفونی', aliases: ['infectious', 'infectious diseases', 'infection', 'inf', 'microbiology', 'عفونی', 'بیماریهای عفونی', 'بیماری های عفونی', 'بیماریهای عفونی و گرمسیری', 'ماندل'] },
    { id: 'pathology', name: 'آسیب‌شناسی', aliases: ['pathology', 'patho', 'path', 'پاتولوژی', 'آسیب شناسی', 'آسیبشناسی', 'رابینز'] },
    { id: 'neurology', name: 'نورولوژی', aliases: ['neurology', 'neuro', 'نورولوژی', 'مغز و اعصاب', 'اعصاب', 'امینوف'] },
    { id: 'orthopedics', name: 'ارتوپدی', aliases: ['orthopedics', 'orthopaedics', 'ortho', 'ارتوپدی', 'ارتوپد', 'استخوان و مفاصل'] },
    { id: 'psychiatry', name: 'روان‌پزشکی', aliases: ['psychiatry', 'psych', 'روانپزشکی', 'روان پزشکی', 'روان', 'اعصاب و روان', 'کاپلان'] },
    { id: 'radiology', name: 'رادیولوژی', aliases: ['radiology', 'radio', 'imaging', 'nuclear medicine', 'رادیولوژی', 'تصویربرداری', 'پزشکی هسته ای', 'پزشکی هسته‌ای'] },
    { id: 'urology', name: 'اورولوژی', aliases: ['urology', 'uro', 'اورولوژی', 'ارولوژی', 'کلیه و مجاری ادراری', 'مجاری ادراری', 'جراحی کلیه و مجاری ادراری', 'اسمیت'] },
    { id: 'ophthalmology', name: 'چشم‌پزشکی', aliases: ['ophthalmology', 'ophtho', 'ophth', 'eye', 'چشم', 'چشم پزشکی', 'چشمپزشکی', 'چشم و بینایی'] },
    { id: 'ent', name: 'گوش و حلق و بینی', aliases: ['ent', 'otolaryngology', 'orl', 'head and neck', 'گوش', 'گوش و حلق و بینی', 'گوش حلق و بینی', 'حلق و بینی', 'گوش حلق بینی'] },
    { id: 'dermatology', name: 'پوست', aliases: ['dermatology', 'derma', 'derm', 'skin', 'پوست', 'درماتولوژی', 'بیماریهای پوست', 'بیماری های پوست'] },
    { id: 'pharmacology', name: 'فارماکولوژی', aliases: ['pharmacology', 'pharma', 'pharm', 'toxicology', 'فارماکولوژی', 'داروشناسی', 'دارو', 'سم شناسی', 'سم‌شناسی', 'مسمومیت', 'کاتزونگ'] },
    { id: 'biostats', name: 'آمار و اپیدمیولوژی', aliases: ['biostats', 'biostatistics', 'biostat', 'epidemiology', 'epi', 'stats', 'statistics', 'community medicine', 'social medicine', 'public health', 'آمار', 'آمار و اپیدمیولوژی', 'اپیدمیولوژی', 'اپیدمیولوژی و آمار', 'آمار حیاتی', 'آمار پزشکی', 'بهداشت', 'پزشکی اجتماعی'] },
    { id: 'ethics', name: 'اخلاق پزشکی', aliases: ['ethics', 'medical ethics', 'med_ethics', 'forensic', 'forensic medicine', 'اخلاق', 'اخلاق پزشکی', 'اخلاق و تاریخ پزشکی', 'پزشکی قانونی'] }
  ];

  const OPTION_LETTERS_FA = ['الف', 'ب', 'ج', 'د'];

  function toAsciiDigits(str) {
    return String(str == null ? '' : str)
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  }

  function normalizeTextKey(str) {
    return toAsciiDigits(str)
      .replace(/\uFEFF/g, '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/[\u200c\u200f\u0640]/g, ' ')
      .replace(/[_/\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function computeNormalizedStemKey(subjectId, stem) {
    const norm = toAsciiDigits(stem || '')
      .replace(/\uFEFF/g, '')
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/إ|أ|آ/g, 'ا')
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[\u200c\u200f\s]+/g, '')
      .replace(/[؟?.,،؛:;()[\]«»"']/g, '')
      .trim()
      .toLowerCase();
    return `${String(subjectId || '').trim().toLowerCase()}::${norm}`;
  }

  // Build alias lookup map once
  const SUBJECT_ALIAS_MAP = new Map();
  const SUBJECT_NAME_BY_ID = new Map();
  SUBJECT_CATALOG.forEach((entry) => {
    SUBJECT_NAME_BY_ID.set(entry.id, entry.name);
    SUBJECT_ALIAS_MAP.set(normalizeTextKey(entry.id), entry.id);
    SUBJECT_ALIAS_MAP.set(normalizeTextKey(entry.name), entry.id);
    entry.aliases.forEach((alias) => {
      SUBJECT_ALIAS_MAP.set(normalizeTextKey(alias), entry.id);
      SUBJECT_ALIAS_MAP.set(normalizeTextKey(alias).replace(/\s+/g, ''), entry.id);
    });
  });

  function resolveSubjectId(rawValue, validSubjectIds) {
    const validSet = validSubjectIds
      ? (validSubjectIds instanceof Set ? validSubjectIds : new Set(validSubjectIds))
      : null;
    if (rawValue === null || rawValue === undefined) return { id: '', matchedVia: null };
    const trimmed = String(rawValue).trim();
    if (!trimmed) return { id: '', matchedVia: null };

    if (validSet && validSet.has(trimmed)) {
      return { id: trimmed, matchedVia: 'exact' };
    }
    const lower = trimmed.toLowerCase();
    if (validSet ? validSet.has(lower) : SUBJECT_NAME_BY_ID.has(lower)) {
      return { id: lower, matchedVia: lower === trimmed ? 'exact' : 'case' };
    }

    const normKey = normalizeTextKey(trimmed);
    const compactKey = normKey.replace(/\s+/g, '');
    const mapped = SUBJECT_ALIAS_MAP.get(normKey) || SUBJECT_ALIAS_MAP.get(compactKey);
    if (mapped && (!validSet || validSet.has(mapped))) {
      return { id: mapped, matchedVia: mapped === trimmed ? 'exact' : 'alias' };
    }

    return { id: '', matchedVia: null };
  }

  function stripTrailingCommas(jsonText) {
    let out = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < jsonText.length; i++) {
      const ch = jsonText[i];
      if (inString) {
        out += ch;
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        out += ch;
        continue;
      }
      if (ch === ',') {
        let j = i + 1;
        while (j < jsonText.length && /\s/.test(jsonText[j])) j++;
        if (jsonText[j] === ']' || jsonText[j] === '}') {
          continue; // skip trailing comma
        }
      }
      out += ch;
    }
    return out;
  }

  function describeJsonSyntaxError(text, err) {
    const msg = String(err?.message || 'فرمت JSON نامعتبر است.');
    const lcMatch = msg.match(/line\s+(\d+)\s+column\s+(\d+)/i);
    if (lcMatch) {
      return `خطای ساختاری JSON در خط ${lcMatch[1]}، ستون ${lcMatch[2]}: ${msg}`;
    }
    const posMatch = msg.match(/position\s+(\d+)/i);
    if (posMatch) {
      const pos = Number(posMatch[1]);
      if (Number.isFinite(pos) && pos >= 0) {
        const before = text.slice(0, pos);
        const lines = before.split('\n');
        const line = lines.length;
        const col = lines[lines.length - 1].length + 1;
        return `خطای ساختاری JSON در خط ${line}، ستون ${col}: ${msg}`;
      }
    }
    return `خطای ساختاری JSON: ${msg}`;
  }

  function unwrapQuestionContainer(parsed, notices) {
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') {
      const candidateKeys = ['questions', 'items', 'data', 'records', 'tests', 'rows', 'bank', 'list', 'سوالات'];
      for (const key of candidateKeys) {
        if (Array.isArray(parsed[key])) {
          notices.push(`آرایه سوالات از زیر کلید «${key}» استخراج شد.`);
          return parsed[key];
        }
      }
      // Single array property containing objects
      const arrayKeys = Object.keys(parsed).filter((k) => Array.isArray(parsed[k]) && parsed[k].length > 0 && typeof parsed[k][0] === 'object');
      if (arrayKeys.length === 1) {
        notices.push(`آرایه سوالات از زیر کلید «${arrayKeys[0]}» استخراج شد.`);
        return parsed[arrayKeys[0]];
      }
      // Single question object
      if (parsed.stem || parsed.question || parsed.text || parsed.options || parsed.choices) {
        notices.push('فایل شامل یک سوال تکی بود و به‌صورت خودکار به آرایه تبدیل شد.');
        return [parsed];
      }
    }
    return null;
  }

  function parseJsonQuestionsText(rawText) {
    const notices = [];
    if (typeof rawText !== 'string' || !rawText.trim()) {
      return { ok: false, items: [], notices, error: 'متن یا فایل JSON خالی است.' };
    }

    let cleaned = rawText;
    if (cleaned.charCodeAt(0) === 0xFEFF) {
      cleaned = cleaned.replace(/^\uFEFF+/, '');
      notices.push('کاراکتر پنهان BOM در ابتدای فایل به‌صورت خودکار پاکسازی شد.');
    }
    cleaned = cleaned.trim();

    // Strip markdown fences if pasted from an LLM or document
    if (/^```(?:json)?\s*/i.test(cleaned) && /```\s*$/.test(cleaned)) {
      cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
      notices.push('علامت‌های بلوک کد (```json) از ابتدا و انتهای متن حذف شد.');
    }

    let parsed = null;
    try {
      parsed = JSON.parse(cleaned);
    } catch (firstErr) {
      // Retry after removing trailing commas
      const noTrailing = stripTrailingCommas(cleaned);
      if (noTrailing !== cleaned) {
        try {
          parsed = JSON.parse(noTrailing);
          notices.push('کاماهای اضافه در پایان آرایه یا آبجکت به‌صورت خودکار اصلاح شد.');
        } catch {
          parsed = null;
        }
      }

      // Retry NDJSON (one JSON object per line)
      if (parsed === null) {
        const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length > 1 && lines.every((l) => l.startsWith('{') && l.endsWith('}'))) {
          try {
            parsed = lines.map((l) => JSON.parse(l));
            notices.push('فرمت چندخطی (NDJSON) تشخیص داده و به آرایه سوالات تبدیل شد.');
          } catch {
            parsed = null;
          }
        }
      }

      if (parsed === null) {
        return { ok: false, items: [], notices, error: describeJsonSyntaxError(cleaned, firstErr) };
      }
    }

    const items = unwrapQuestionContainer(parsed, notices);
    if (!Array.isArray(items)) {
      return {
        ok: false,
        items: [],
        notices,
        error: 'ساختار فایل باید آرایه‌ای از سوالات ([...]) یا آبجکتی شامل کلید questions باشد.'
      };
    }

    return { ok: true, items, notices, error: null };
  }

  function pickField(obj, keys) {
    if (!obj || typeof obj !== 'object') return { value: undefined, key: null };
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined && obj[k] !== null && obj[k] !== '') {
        return { value: obj[k], key: k };
      }
    }
    return { value: undefined, key: null };
  }

  function extractOptionText(item) {
    if (item === null || item === undefined) return '';
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
      return String(item).trim();
    }
    if (typeof item === 'object') {
      const picked = pickField(item, ['text', 'label', 'value', 'content', 'title', 'option', 'متن']);
      return picked.value !== undefined ? String(picked.value).trim() : '';
    }
    return '';
  }

  function extractOptions(raw) {
    if (!raw || typeof raw !== 'object') return { options: [], source: null };

    // 1. Array field
    const arrField = pickField(raw, ['options', 'choices', 'answers', 'گزینه_ها', 'گزینه‌ها', 'گزینهها']);
    if (Array.isArray(arrField.value)) {
      return {
        options: arrField.value.map(extractOptionText),
        source: arrField.key === 'options' ? 'standard' : `alias:${arrField.key}`
      };
    }
    // 2. Object map under options/choices ({a,b,c,d} or {1,2,3,4} or {الف,ب,ج,د})
    if (arrField.value && typeof arrField.value === 'object' && !Array.isArray(arrField.value)) {
      const map = arrField.value;
      const keySets = [
        ['0', '1', '2', '3'],
        ['1', '2', '3', '4'],
        ['a', 'b', 'c', 'd'],
        ['A', 'B', 'C', 'D'],
        ['الف', 'ب', 'ج', 'د']
      ];
      for (const ks of keySets) {
        if (ks.every((k) => Object.prototype.hasOwnProperty.call(map, k))) {
          return { options: ks.map((k) => extractOptionText(map[k])), source: 'object-map' };
        }
      }
      const vals = Object.values(map).map(extractOptionText);
      if (vals.length === 4) return { options: vals, source: 'object-map' };
    }
    // 3. Stringified JSON array in options
    if (typeof arrField.value === 'string') {
      const trimmed = arrField.value.trim();
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            return { options: parsed.map(extractOptionText), source: 'json-string' };
          }
        } catch {}
      }
    }

    // 4. Flat keys: opt0..opt3, opt1..opt4, option1..option4, optionA..optionD, a..d
    const flatSets = [
      ['opt0', 'opt1', 'opt2', 'opt3'],
      ['opt1', 'opt2', 'opt3', 'opt4'],
      ['option0', 'option1', 'option2', 'option3'],
      ['option1', 'option2', 'option3', 'option4'],
      ['option_1', 'option_2', 'option_3', 'option_4'],
      ['optionA', 'optionB', 'optionC', 'optionD'],
      ['option_a', 'option_b', 'option_c', 'option_d'],
      ['choice1', 'choice2', 'choice3', 'choice4'],
      ['a', 'b', 'c', 'd'],
      ['A', 'B', 'C', 'D'],
      ['گزینه۱', 'گزینه۲', 'گزینه۳', 'گزینه۴']
    ];
    for (const set of flatSets) {
      if (set.some((k) => raw[k] !== undefined && raw[k] !== null && String(raw[k]).trim() !== '')) {
        return {
          options: set.map((k) => extractOptionText(raw[k])),
          source: `flat:${set[0]}`
        };
      }
    }

    return { options: [], source: null };
  }

  function extractRawCorrectField(raw) {
    if (!raw || typeof raw !== 'object') return { value: undefined, key: null, oneBasedArray: false };
    const keys = [
      'correctIndex', 'correct_index', 'correctOption', 'correct_option',
      'correctAnswer', 'correct_answer', 'answerIndex', 'answer_index',
      'answer', 'correct', 'key', 'پاسخ', 'پاسخ_صحیح', 'گزینه_صحیح', 'کلید'
    ];
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(raw, k) && raw[k] !== undefined && raw[k] !== null && raw[k] !== '') {
        return { value: raw[k], key: k, oneBasedArray: false };
      }
    }
    const arrayKeys = ['correct_options', 'correctOptions', 'correct_answers', 'correctAnswers'];
    for (const k of arrayKeys) {
      if (Array.isArray(raw[k]) && raw[k].length > 0 && raw[k][0] !== undefined && raw[k][0] !== null && raw[k][0] !== '') {
        return { value: raw[k][0], key: k, oneBasedArray: true };
      }
    }
    return { value: undefined, key: null, oneBasedArray: false };
  }

  function detectNumericIndexBase(rawItems) {
    if (!Array.isArray(rawItems) || rawItems.length === 0) return { base: '0', confidentOneBased: false };
    let hasZero = false;
    let hasFour = false;
    let numericCount = 0;
    let allOneToFour = true;

    for (const raw of rawItems) {
      const picked = extractRawCorrectField(raw);
      if (picked.value === undefined || picked.oneBasedArray) continue;
      const ascii = toAsciiDigits(picked.value).trim();
      if (!/^-?\d+$/.test(ascii)) continue;
      const n = Number(ascii);
      numericCount++;
      if (n === 0) hasZero = true;
      if (n === 4) hasFour = true;
      if (n < 1 || n > 4) allOneToFour = false;
    }

    if (numericCount > 0 && !hasZero && hasFour && allOneToFour) {
      return { base: '1', confidentOneBased: true };
    }
    return { base: '0', confidentOneBased: false };
  }

  function parseCorrectIndex(rawVal, options, indexBase) {
    if (rawVal === undefined || rawVal === null || rawVal === '') {
      return { index: -1, changed: false, note: null, error: 'فیلد کلید پاسخ صحیح (correctIndex) خالی است.' };
    }

    const ascii = toAsciiDigits(rawVal).trim();
    if (/^-?\d+$/.test(ascii)) {
      const num = Number(ascii);
      if (indexBase === '1') {
        if (num >= 1 && num <= 4) {
          return {
            index: num - 1,
            changed: true,
            note: `کلید پاسخ از مبنای ۱-۴ (${num}) به ۰-۳ (${num - 1}) تبدیل شد`,
            error: null
          };
        }
        return { index: -1, changed: false, note: null, error: `کلید پاسخ صحیح در مبنای ۱ تا ۴ نامعتبر است (مقدار فعلی: ${ascii}).` };
      }
      if (num >= 0 && num <= 3) {
        const wasStringOrPersian = typeof rawVal !== 'number';
        return {
          index: num,
          changed: wasStringOrPersian,
          note: wasStringOrPersian ? `کلید پاسخ متنی/فارسی به عدد ${num} تبدیل شد` : null,
          error: null
        };
      }
      if (num === 4) {
        return {
          index: -1,
          changed: false,
          note: null,
          error: 'کلید پاسخ عدد ۴ است (در مبنای ۰ تا ۳ نامعتبر؛ اگر کلیدها ۱ تا ۴ هستند مبنا را به ۱ تا ۴ تغییر دهید).'
        };
      }
      return { index: -1, changed: false, note: null, error: `کلید پاسخ صحیح باید بین ۰ تا ۳ باشد (مقدار فعلی: ${ascii}).` };
    }

    // Letter mapping: A/B/C/D or الف/ب/ج/د
    const normLetter = normalizeTextKey(rawVal).replace(/[.)\-:]/g, '').trim();
    const letterMap = {
      'a': 0, 'b': 1, 'c': 2, 'd': 3,
      'الف': 0, 'ا': 0, 'ب': 1, 'ج': 2, 'د': 3,
      'گزینه 1': 0, 'گزینه 2': 1, 'گزینه 3': 2, 'گزینه 4': 3,
      'گزینه الف': 0, 'گزینه ب': 1, 'گزینه ج': 2, 'گزینه د': 3,
      'option a': 0, 'option b': 1, 'option c': 2, 'option d': 3,
      'opt0': 0, 'opt1': 1, 'opt2': 2, 'opt3': 3
    };
    if (Object.prototype.hasOwnProperty.call(letterMap, normLetter)) {
      const idx = letterMap[normLetter];
      return {
        index: idx,
        changed: true,
        note: `کلید پاسخ «${String(rawVal).trim()}» به گزینه ${OPTION_LETTERS_FA[idx]} (${idx}) تبدیل شد`,
        error: null
      };
    }

    // Exact match with one of the 4 options
    if (Array.isArray(options) && options.length === 4) {
      const targetNorm = normalizeTextKey(rawVal);
      if (targetNorm) {
        const matchedIdx = options.findIndex((o) => normalizeTextKey(o) === targetNorm);
        if (matchedIdx >= 0) {
          return {
            index: matchedIdx,
            changed: true,
            note: `کلید پاسخ از متن گزینه به اندیس ${matchedIdx} نگاشت شد`,
            error: null
          };
        }
      }
    }

    return {
      index: -1,
      changed: false,
      note: null,
      error: `مقدار کلید پاسخ قابل تشخیص نیست («${String(rawVal).trim().slice(0, 28)}»).`
    };
  }

  function parseBooleanFlag(val, fallback = false) {
    if (typeof val === 'boolean') return { value: val, changed: false };
    if (val === undefined || val === null || val === '') return { value: fallback, changed: false };
    if (typeof val === 'number') return { value: val === 1, changed: true };
    const norm = normalizeTextKey(val);
    if (['true', '1', 'yes', 'y', 'بله', 'آری', 'فعال'].includes(norm)) return { value: true, changed: true };
    if (['false', '0', 'no', 'n', 'خیر', 'نه', 'غیرفعال'].includes(norm)) return { value: false, changed: true };
    return { value: fallback, changed: true };
  }

  function parseDifficulty(val) {
    if (val === undefined || val === null || val === '') return { value: 'medium', changed: false };
    const raw = String(val).trim();
    if (['easy', 'medium', 'hard'].includes(raw)) return { value: raw, changed: false };
    const norm = normalizeTextKey(raw);
    if (['easy', 'simple', 'آسان', 'ساده', 'راحت', '1'].includes(norm)) return { value: 'easy', changed: true };
    if (['medium', 'moderate', 'normal', 'متوسط', 'معمولی', '2'].includes(norm)) return { value: 'medium', changed: true };
    if (['hard', 'difficult', 'challenging', 'سخت', 'دشوار', 'چالشی', '3'].includes(norm)) return { value: 'hard', changed: true };
    return { value: 'medium', changed: true };
  }

  function formatDistractorLines(distractors) {
    if (!distractors) return [];
    const lines = [];
    if (Array.isArray(distractors)) {
      distractors.forEach((item, idx) => {
        const txt = typeof item === 'string' ? item.trim() : extractOptionText(item);
        if (txt) {
          const lbl = OPTION_LETTERS_FA[idx] || String(idx + 1);
          lines.push(`• گزینه ${lbl}: ${txt}`);
        }
      });
      return lines;
    }
    if (typeof distractors === 'object') {
      const orderedKeyGroups = [
        ['1', '2', '3', '4'],
        ['0', '1', '2', '3'],
        ['a', 'b', 'c', 'd'],
        ['A', 'B', 'C', 'D'],
        ['الف', 'ب', 'ج', 'د']
      ];
      let keysToUse = null;
      for (const grp of orderedKeyGroups) {
        if (grp.some((k) => Object.prototype.hasOwnProperty.call(distractors, k))) {
          keysToUse = grp;
          break;
        }
      }
      if (keysToUse) {
        keysToUse.forEach((k, idx) => {
          const val = distractors[k];
          const txt = typeof val === 'string' ? val.trim() : extractOptionText(val);
          if (txt) {
            const lbl = OPTION_LETTERS_FA[idx] || k;
            lines.push(`• گزینه ${lbl}: ${txt}`);
          }
        });
      } else {
        Object.entries(distractors).forEach(([k, val]) => {
          const txt = typeof val === 'string' ? val.trim() : extractOptionText(val);
          if (txt) lines.push(`• ${k}: ${txt}`);
        });
      }
    }
    return lines;
  }

  function formatExplanationField(expVal) {
    if (expVal === undefined || expVal === null || expVal === '') {
      return { text: '', reference: '', fromObject: false };
    }
    if (typeof expVal === 'string') {
      return { text: expVal.trim(), reference: '', fromObject: false };
    }
    if (Array.isArray(expVal)) {
      const joined = expVal
        .map((item) => (typeof item === 'string' ? item.trim() : extractOptionText(item)))
        .filter(Boolean)
        .join('\n');
      return { text: joined, reference: '', fromObject: true };
    }
    if (typeof expVal === 'object') {
      const summaryPicked = pickField(expVal, ['summary', 'main', 'text', 'body', 'overview', 'rationale', 'توضیح', 'خلاصه', 'پاسخ_تشریحی']);
      const summary = summaryPicked.value !== undefined && typeof summaryPicked.value !== 'object'
        ? String(summaryPicked.value).trim()
        : '';
      const distractorsRaw = expVal.distractors || expVal.options_analysis || expVal.option_explanations || expVal.choices_explanation;
      const distractorLines = formatDistractorLines(distractorsRaw);
      const refPicked = pickField(expVal, ['reference', 'ref', 'source', 'منبع', 'رفرنس']);
      const reference = refPicked.value !== undefined && typeof refPicked.value !== 'object'
        ? String(refPicked.value).trim()
        : '';
      const parts = [];
      if (summary) parts.push(summary);
      if (distractorLines.length > 0) {
        parts.push(`تحلیل گزینه‌ها:\n${distractorLines.join('\n')}`);
      }
      return {
        text: parts.join('\n\n').trim(),
        reference,
        fromObject: true
      };
    }
    return { text: String(expVal).trim(), reference: '', fromObject: false };
  }

  function formatExamMetaYear(examMeta) {
    if (!examMeta || typeof examMeta !== 'object') return '';
    const examType = examMeta.exam_type || examMeta.examType || examMeta.type || '';
    const yr = examMeta.year || examMeta.exam_year || examMeta.examYear || '';
    const booklet = examMeta.booklet || examMeta.series || '';
    const parts = [];
    if (examType) parts.push(String(examType).trim());
    if (yr) parts.push(String(yr).trim());
    if (!parts.length) return '';
    let label = parts.join(' ');
    if (booklet) label += ` (دفترچه ${String(booklet).trim()})`;
    return label;
  }

  function extractNestedSubtopic(raw, subtopicPicked, resolvedSubjectId) {
    if (subtopicPicked.value !== undefined && typeof subtopicPicked.value !== 'object') {
      return String(subtopicPicked.value).trim();
    }
    const tax = raw && typeof raw.taxonomy === 'object' && raw.taxonomy ? raw.taxonomy : null;
    if (!tax) return '';
    const specialty = tax.specialty ? String(tax.specialty).trim() : '';
    const topic = tax.topic ? String(tax.topic).trim() : '';
    const subtopic = tax.subtopic ? String(tax.subtopic).trim() : '';
    const resolvedName = SUBJECT_NAME_BY_ID.get(resolvedSubjectId) || '';
    const isSubspecialty = specialty && resolvedName && normalizeTextKey(specialty) !== normalizeTextKey(resolvedName);

    if (isSubspecialty && resolvedSubjectId === 'internal') {
      if (subtopic && !normalizeTextKey(subtopic).includes(normalizeTextKey(specialty))) {
        return `${specialty} — ${subtopic}`;
      }
      if (topic && normalizeTextKey(topic) !== normalizeTextKey(specialty)) {
        return `${specialty} — ${topic}`;
      }
      return subtopic || specialty;
    }
    return subtopic || topic || specialty || '';
  }

  function extractNestedTrapNote(raw, trapPicked) {
    if (trapPicked.value !== undefined && typeof trapPicked.value !== 'object') {
      return String(trapPicked.value).trim();
    }
    const cap = raw && typeof raw.capsule === 'object' && raw.capsule ? raw.capsule : null;
    if (!cap) return '';
    const pearlPicked = pickField(cap, ['high_yield_pearl', 'highYieldPearl', 'pearl', 'note', 'summary', 'نکته']);
    const pearl = pearlPicked.value !== undefined && typeof pearlPicked.value !== 'object'
      ? String(pearlPicked.value).trim()
      : '';
    if (!pearl) return '';
    const title = cap.title ? String(cap.title).trim() : '';
    return title && !pearl.startsWith(title) ? `${title}: ${pearl}` : pearl;
  }

  function normalizeQuestionRow(raw, rowNumber, opts) {
    const optionsCfg = opts || {};
    const validSubjectIds = optionsCfg.validSubjectIds || null;
    const fallbackSubjectId = optionsCfg.fallbackSubjectId || '';
    const indexBase = optionsCfg.indexBase === '1' ? '1' : '0';

    const errors = [];
    const fixes = [];

    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {
        rowNumber,
        status: 'invalid',
        normalized: null,
        fixes,
        errors: ['این ردیف یک آبجکت سوال معتبر نیست.'],
        raw
      };
    }

    // 1. Subject (flat keys, then nested taxonomy.specialty / taxonomy.topic, then fallback)
    const subjPicked = pickField(raw, ['subjectId', 'subject_id', 'subject', 'course', 'category', 'lesson', 'specialty', 'درس', 'کد_درس']);
    let subjSourceLabel = subjPicked.value !== undefined ? String(subjPicked.value).trim() : '';
    let resolvedSubj = resolveSubjectId(subjPicked.value, validSubjectIds);
    let resolvedFromTaxonomy = false;

    if (!resolvedSubj.id && raw.taxonomy && typeof raw.taxonomy === 'object') {
      const taxCandidate = raw.taxonomy.specialty || raw.taxonomy.topic;
      const fromTax = resolveSubjectId(taxCandidate, validSubjectIds);
      if (fromTax.id) {
        resolvedSubj = { id: fromTax.id, matchedVia: 'alias' };
        subjSourceLabel = String(taxCandidate).trim();
        resolvedFromTaxonomy = true;
      }
    }

    if (!resolvedSubj.id && fallbackSubjectId) {
      const fb = resolveSubjectId(fallbackSubjectId, validSubjectIds);
      if (fb.id) {
        resolvedSubj = { id: fb.id, matchedVia: 'fallback' };
        fixes.push(`درس پیش‌فرض «${SUBJECT_NAME_BY_ID.get(fb.id) || fb.id}» اعمال شد`);
      }
    }
    if (!resolvedSubj.id) {
      if (subjPicked.value === undefined) {
        errors.push('فیلد کد درس (subjectId) مشخص نشده است.');
      } else {
        errors.push(`کد یا نام درس ناشناخته است («${String(subjPicked.value).trim().slice(0, 30)}»).`);
      }
    } else if (resolvedFromTaxonomy || resolvedSubj.matchedVia === 'alias' || resolvedSubj.matchedVia === 'case' || (subjPicked.key && subjPicked.key !== 'subjectId')) {
      fixes.push(`درس «${subjSourceLabel}» ← ${resolvedSubj.id}`);
    }

    // 2. Stem
    const stemPicked = pickField(raw, ['stem', 'question', 'questionText', 'question_text', 'text', 'body', 'prompt', 'صورت_سوال', 'سوال', 'متن_سوال']);
    const stemIsScalar = typeof stemPicked.value === 'string' || typeof stemPicked.value === 'number';
    const stem = stemIsScalar ? String(stemPicked.value).trim() : '';
    if (stemPicked.value !== undefined && !stemIsScalar) {
      errors.push('مقدار صورت سوال (stem) باید متن باشد و نمی‌تواند آبجکت یا آرایه باشد.');
    } else if (stem.length < 5) {
      errors.push(stem.length === 0 ? 'متن صورت سوال (stem) خالی است.' : 'متن صورت سوال کوتاه‌تر از ۵ کاراکتر است.');
    } else if (stemPicked.key && stemPicked.key !== 'stem') {
      fixes.push(`فیلد «${stemPicked.key}» به stem نگاشت شد`);
    }

    // 3. Options
    const extractedOpts = extractOptions(raw);
    const options = extractedOpts.options;
    if (options.length !== 4) {
      errors.push(`تعداد گزینه‌ها ${options.length} مورد است (باید دقیقاً ۴ گزینه باشد).`);
    } else {
      const emptyIdx = options.map((o, idx) => (!o ? idx + 1 : null)).filter(Boolean);
      if (emptyIdx.length > 0) {
        errors.push(`گزینه شماره ${emptyIdx.join('، ')} خالی است.`);
      }
      if (extractedOpts.source && extractedOpts.source !== 'standard') {
        fixes.push('ساختار گزینه‌ها به آرایه ۴تایی استاندارد تبدیل شد');
      }
    }

    // 4. Correct index
    const corrPicked = extractRawCorrectField(raw);
    const effectiveRowBase = corrPicked.oneBasedArray ? '1' : indexBase;
    const parsedCorr = parseCorrectIndex(corrPicked.value, options, effectiveRowBase);
    if (parsedCorr.error) {
      errors.push(parsedCorr.error);
    } else {
      if (corrPicked.key && corrPicked.key !== 'correctIndex') {
        fixes.push(`فیلد «${corrPicked.key}» به correctIndex نگاشت شد`);
      }
      if (parsedCorr.note) fixes.push(parsedCorr.note);
    }

    // 5. Optional metadata (supports both flat fields and rich nested explanation/taxonomy/exam_meta/capsule)
    const subtopicPicked = pickField(raw, ['subtopic', 'topic', 'chapter', 'مبحث', 'زیرمبحث']);
    const yearPicked = pickField(raw, ['year', 'examYear', 'cycle', 'دوره', 'سال']);
    const refPicked = pickField(raw, ['reference', 'ref', 'source', 'منبع', 'رفرنس']);
    const expPicked = pickField(raw, ['explanation', 'solution', 'rationale', 'پاسخ_تشریحی', 'توضیح', 'تشریح']);
    const trapPicked = pickField(raw, ['trapNote', 'trap_note', 'trap', 'pearl', 'نکته', 'تله', 'تله_طراح']);
    const imgPicked = pickField(raw, ['imageUrl', 'image_url', 'image', 'تصویر']);
    const rawImageUrl = imgPicked.value !== undefined && typeof imgPicked.value !== 'object' ? String(imgPicked.value).trim() : '';
    let safeImageUrl = '';
    if (rawImageUrl) {
      const isRelativeSafe = /^\/(?!\/)/.test(rawImageUrl);
      let isHttpSafe = false;
      if (!isRelativeSafe) {
        try {
          const parsedUrl = new URL(rawImageUrl);
          isHttpSafe = parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:';
        } catch {
          isHttpSafe = false;
        }
      }
      if (isRelativeSafe || isHttpSafe) {
        safeImageUrl = rawImageUrl;
      } else {
        errors.push('آدرس تصویر (imageUrl) باید با https://، http:// یا مسیر نسبی / شروع شود.');
      }
    }
    const rawDifficultyVal = pickField(raw, ['difficulty', 'level', 'سختی']).value
      ?? (raw.taxonomy && typeof raw.taxonomy === 'object' ? raw.taxonomy.difficulty : undefined);
    const diffParsed = parseDifficulty(rawDifficultyVal);
    const vipParsed = parseBooleanFlag(pickField(raw, ['isVip', 'is_vip', 'vip']).value, false);
    const c54Parsed = parseBooleanFlag(pickField(raw, ['cycle54Tag', 'cycle54_tag', 'cycle54']).value, false);

    const formattedExp = formatExplanationField(expPicked.value);
    if (formattedExp.fromObject && formattedExp.text) {
      fixes.push('پاسخ تشریحی ساختاریافته (خلاصه و تحلیل گزینه‌ها) به متن استاندارد تبدیل شد');
    }

    const extractedSubtopic = extractNestedSubtopic(raw, subtopicPicked, resolvedSubj.id);
    const extractedYear = yearPicked.value !== undefined && typeof yearPicked.value !== 'object'
      ? String(yearPicked.value).trim()
      : formatExamMetaYear(raw.exam_meta || raw.examMeta);
    const extractedRef = (refPicked.value !== undefined && typeof refPicked.value !== 'object'
      ? String(refPicked.value).trim()
      : '') || formattedExp.reference || '';
    const extractedTrap = extractNestedTrapNote(raw, trapPicked);

    if (diffParsed.changed) fixes.push(`سطح سختی به «${diffParsed.value}» نرمال‌سازی شد`);

    const rawConceptsVal = pickField(raw, ['concept_ids', 'conceptIds', 'concept_id', 'conceptId', 'مفاهیم', 'کد_مبحث']).value
      ?? (raw.taxonomy && typeof raw.taxonomy === 'object' ? (raw.taxonomy.concept_ids || raw.taxonomy.conceptIds || raw.taxonomy.concept_id) : undefined);
    const extractedConceptIds = Array.isArray(rawConceptsVal)
      ? rawConceptsVal.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean)
      : (typeof rawConceptsVal === 'string' && rawConceptsVal.trim()
        ? rawConceptsVal.split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean)
        : []);

    const normalized = {
      subjectId: resolvedSubj.id,
      subtopic: extractedSubtopic || 'عمومی',
      year: extractedYear || 'تالیفی دوره ۵۴',
      difficulty: diffParsed.value,
      reference: extractedRef || 'رفرنس دوره ۵۴',
      stem,
      options: options.length === 4 ? options : [],
      correctIndex: parsedCorr.index,
      explanation: formattedExp.text,
      trapNote: extractedTrap,
      imageUrl: safeImageUrl,
      isVip: vipParsed.value,
      cycle54Tag: c54Parsed.value,
      conceptIds: extractedConceptIds
    };

    if (errors.length > 0) {
      return { rowNumber, status: 'invalid', normalized, fixes, errors, raw };
    }

    return {
      rowNumber,
      status: fixes.length > 0 ? 'fixed' : 'valid',
      normalized,
      fixes,
      errors: [],
      raw
    };
  }

  function analyzeQuestionsBatch(rawItems, opts) {
    const cfg = opts || {};
    const list = Array.isArray(rawItems) ? rawItems : [];
    const autoDetect = detectNumericIndexBase(list);
    const effectiveIndexBase = cfg.indexBase === '0' || cfg.indexBase === '1'
      ? cfg.indexBase
      : autoDetect.base;

    const seenKeys = new Map();
    const rows = [];
    const validQuestions = [];
    let validCount = 0;
    let fixedCount = 0;
    let duplicateCount = 0;
    let invalidCount = 0;

    for (let i = 0; i < list.length; i++) {
      const res = normalizeQuestionRow(list[i], i + 1, {
        validSubjectIds: cfg.validSubjectIds,
        fallbackSubjectId: cfg.fallbackSubjectId,
        indexBase: effectiveIndexBase
      });

      if (res.status !== 'invalid') {
        const stemKey = computeNormalizedStemKey(res.normalized.subjectId, res.normalized.stem);
        if (seenKeys.has(stemKey)) {
          res.status = 'duplicate';
          res.duplicateOfRow = seenKeys.get(stemKey);
          duplicateCount++;
        } else {
          seenKeys.set(stemKey, res.rowNumber);
          if (res.status === 'fixed') fixedCount++;
          else validCount++;
          validQuestions.push({ rowNumber: res.rowNumber, question: res.normalized });
        }
      } else {
        invalidCount++;
      }
      rows.push(res);
    }

    return {
      rows,
      validQuestions,
      effectiveIndexBase,
      autoDetectedOneBased: autoDetect.confidentOneBased,
      summary: {
        total: list.length,
        ready: validCount + fixedCount,
        cleanValid: validCount,
        autoFixed: fixedCount,
        duplicatesInFile: duplicateCount,
        invalid: invalidCount
      }
    };
  }

  function chunkQuestionsForUpload(questions, opts) {
    const maxItems = (opts && opts.maxItems) || 100;
    const maxBytes = (opts && opts.maxBytes) || 1500000; // ~1.5 MB safe chunk
    const chunks = [];
    let current = [];
    let currentBytes = 64;

    const utf8Encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
    for (const q of questions) {
      const serialized = JSON.stringify(q);
      const size = (utf8Encoder ? utf8Encoder.encode(serialized).length : serialized.length * 3) + 16;
      if (current.length > 0 && (current.length >= maxItems || currentBytes + size > maxBytes)) {
        chunks.push(current);
        current = [];
        currentBytes = 64;
      }
      current.push(q);
      currentBytes += size;
    }
    if (current.length > 0) chunks.push(current);
    return chunks;
  }

  return {
    SUBJECT_CATALOG,
    SUBJECT_NAME_BY_ID,
    OPTION_LETTERS_FA,
    toAsciiDigits,
    resolveSubjectId,
    parseJsonQuestionsText,
    detectNumericIndexBase,
    normalizeQuestionRow,
    analyzeQuestionsBatch,
    chunkQuestionsForUpload
  };
});
