// موتور تحلیلی خالص برای دستیار مطالعه ۲۷بعدی، گزارش روزانه و بخش‌بندی هایلایت پاسخنامه

const CORE_TOP5_IDS = new Set(['internal', 'pediatrics', 'surgery', 'obgyn', 'infectious']);

const HIGHLIGHT_COLORS = ['amber', 'emerald', 'sky', 'rose'];

function sanitizeHighlightColor(color) {
  return HIGHLIGHT_COLORS.includes(color) ? color : 'amber';
}

function toNonNegativeInt(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

function clampPercent(val) {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, Math.round(val)));
}

function parseFiniteNonNegative(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

/**
 * Normalizes legacy numeric highlight arrays ([0, 2]) and multi-color objects
 * ([{ index: 0, color: 'emerald' }]) into a clean sorted array of { index, color }.
 */
function normalizeExplanationHighlights(raw) {
  if (!Array.isArray(raw)) return [];
  const map = new Map();
  for (const item of raw) {
    if (Number.isInteger(item) && item >= 0 && item <= 200) {
      if (!map.has(item)) map.set(item, 'amber');
    } else if (item && typeof item === 'object' && Number.isInteger(item.index) && item.index >= 0 && item.index <= 200) {
      map.set(item.index, sanitizeHighlightColor(item.color));
    }
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([index, color]) => ({ index, color }));
}

/**
 * Toggles or recolors a sentence highlight:
 * - If segment has same color -> remove highlight
 * - If segment has different color or isn't highlighted -> set to target color
 */
function toggleExplanationHighlight(raw, segmentIndex, color = 'amber') {
  const normalized = normalizeExplanationHighlights(raw);
  if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex > 200) {
    return normalized;
  }
  const safeColor = sanitizeHighlightColor(color);
  const existing = normalized.find(h => h.index === segmentIndex);
  if (existing && existing.color === safeColor) {
    return normalized.filter(h => h.index !== segmentIndex);
  }
  const filtered = normalized.filter(h => h.index !== segmentIndex);
  filtered.push({ index: segmentIndex, color: safeColor });
  return filtered.sort((a, b) => a.index - b.index);
}

const ABBREVIATION_PLACEHOLDER = '\uE000';
const CLINICAL_ABBR_REGEX = /\b(Dr|Mr|Mrs|Ms|Prof|vs|Ch|Fig|No|approx|etc|St|e\.g|i\.e|p|pp|ed|vol)\./gi;

/**
 * Splits a clinical explanation into clean sentence segments for double-tap highlighting
 * without breaking decimal numbers (e.g. 3.3, 4.5), numbered list markers, or common abbreviations.
 */
function splitExplanationSegments(text) {
  const clean = String(text || '').trim();
  if (!clean) return [];

  // Protect common abbreviations and leading numbered-list prefixes ("1. ") from splitting
  const protectedText = clean
    .replace(CLINICAL_ABBR_REGEX, (m) => m.slice(0, -1) + ABBREVIATION_PLACEHOLDER)
    .replace(/(^|\s)(\d{1,2})\.(?=\s+\S)/g, `$1$2${ABBREVIATION_PLACEHOLDER}`);

  const restore = (s) => s.replaceAll(ABBREVIATION_PLACEHOLDER, '.').trim();

  const raw = protectedText
    .split(/(?<=[.!؟؛])\s+(?=\S)/)
    .map(restore)
    .filter(Boolean);

  if (raw.length <= 1) {
    // اگر توضیح یک جمله طولانی باشد، بر اساس ویرگول/سمی‌کالن بشکنیم
    if (clean.length > 140) {
      if (clean.includes('؛')) {
        return clean.split('؛').map((s, i, arr) => (i < arr.length - 1 ? s.trim() + '؛' : s.trim())).filter(Boolean);
      }
      if (clean.includes('،')) {
        return clean.split('،').map((s, i, arr) => (i < arr.length - 1 ? s.trim() + '،' : s.trim())).filter(Boolean);
      }
    }
    return [clean];
  }
  return raw;
}

function normalizeDateKey(raw) {
  if (!raw) return '';
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? '' : raw.toISOString().slice(0, 10);
  }
  const s = String(raw).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

function shiftDateKey(dateKey, deltaDays) {
  const m = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Summarizes daily study activity rows into a 7-day calendar window summary,
 * 14-day timeline & merged subject breakdown.
 */
function summarizeDailyReport(dailyRows = [], subjects = [], todayStr = '') {
  const effectiveToday = normalizeDateKey(todayStr) || new Date().toISOString().slice(0, 10);
  const cutoff7d = shiftDateKey(effectiveToday, -6);
  const cutoff14d = shiftDateKey(effectiveToday, -13);
  const subjectMap = new Map(subjects.map(s => [s.id, s]));
  const byDate = new Map();

  for (const row of dailyRows) {
    if (!row || typeof row !== 'object') continue;
    const dateKey = normalizeDateKey(row.activity_date);
    if (!dateKey) continue;
    if (!byDate.has(dateKey)) {
      byDate.set(dateKey, {
        date: dateKey,
        testsCount: 0,
        correctCount: 0,
        wrongCount: 0,
        blankCount: 0,
        studySeconds: 0,
        subjectBuckets: new Map()
      });
    }
    const bucket = byDate.get(dateKey);
    const tests = toNonNegativeInt(row.tests_count);
    const corr = toNonNegativeInt(row.correct_count);
    const wrong = toNonNegativeInt(row.wrong_count);
    const blank = toNonNegativeInt(row.blank_count);
    const sec = toNonNegativeInt(row.study_seconds);

    bucket.testsCount += tests;
    bucket.correctCount += corr;
    bucket.wrongCount += wrong;
    bucket.blankCount += blank;
    bucket.studySeconds += sec;

    const subId = String(row.subject_id || 'unknown');
    if (!bucket.subjectBuckets.has(subId)) {
      const sub = subjectMap.get(subId);
      bucket.subjectBuckets.set(subId, {
        subjectId: subId,
        subjectName: sub?.name || subId,
        color: sub?.color || '#38bdf8',
        testsCount: 0,
        correctCount: 0,
        wrongCount: 0,
        blankCount: 0,
        studySeconds: 0
      });
    }
    const sb = bucket.subjectBuckets.get(subId);
    sb.testsCount += tests;
    sb.correctCount += corr;
    sb.wrongCount += wrong;
    sb.blankCount += blank;
    sb.studySeconds += sec;
  }

  const timeline = Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(d => {
      const mergedSubjects = Array.from(d.subjectBuckets.values()).map(sb => ({
        subjectId: sb.subjectId,
        subjectName: sb.subjectName,
        color: sb.color,
        testsCount: sb.testsCount,
        correctCount: sb.correctCount,
        wrongCount: sb.wrongCount,
        blankCount: sb.blankCount,
        studyMinutes: Math.max(sb.studySeconds > 0 ? 1 : 0, Math.round(sb.studySeconds / 60)),
        accuracy: sb.testsCount > 0 ? clampPercent((sb.correctCount / sb.testsCount) * 100) : 0
      }));
      return {
        date: d.date,
        testsCount: d.testsCount,
        correctCount: d.correctCount,
        wrongCount: d.wrongCount,
        blankCount: d.blankCount,
        studySeconds: d.studySeconds,
        studyMinutes: Math.max(d.studySeconds > 0 ? 1 : 0, Math.round(d.studySeconds / 60)),
        accuracy: d.testsCount > 0 ? clampPercent((d.correctCount / d.testsCount) * 100) : 0,
        subjects: mergedSubjects
      };
    });

  const today = timeline.find(d => d.date === effectiveToday) || {
    date: effectiveToday,
    testsCount: 0,
    correctCount: 0,
    wrongCount: 0,
    blankCount: 0,
    studySeconds: 0,
    studyMinutes: 0,
    accuracy: 0,
    subjects: []
  };

  const timeline7d = timeline.filter(d => d.date >= cutoff7d && d.date <= effectiveToday);
  const timeline14d = timeline.filter(d => d.date >= cutoff14d && d.date <= effectiveToday);
  const totalTests7d = timeline7d.reduce((s, d) => s + d.testsCount, 0);
  const totalSeconds7d = timeline7d.reduce((s, d) => s + d.studySeconds, 0);
  const totalMinutes7d = Math.max(totalSeconds7d > 0 ? 1 : 0, Math.round(totalSeconds7d / 60));
  const activeDays7d = timeline7d.filter(d => d.testsCount > 0 || d.studySeconds > 0).length;

  return {
    today,
    timeline: timeline14d,
    summary7d: {
      totalTests: totalTests7d,
      totalMinutes: totalMinutes7d,
      activeDays: activeDays7d,
      avgTestsPerDay: activeDays7d ? Math.round(totalTests7d / activeDays7d) : 0
    }
  };
}

/**
 * Builds the 27-dimension Personal Study Assistant report:
 * - 17 subject mastery dimensions
 * - 10 cross-cutting clinical exam dimensions (accuracy, speed, blank rate, hard mastery,
 *   cycle54 readiness, top-5 high-yield weight mastery, FSRS retention, doubt ratio,
 *   daily consistency, estimated score/600)
 * Plus a prioritized personalized 7-day study roadmap.
 */
function buildStudyAssistantReport({
  subjects = [],
  progressRows = [],
  dailyRows = [],
  daysLeft = 150,
  totalBank = 0,
  todayStr = ''
} = {}) {
  const answered = progressRows.filter(
    r => r && r.answered_at !== null && r.answered_at !== undefined && r.is_blank !== true && typeof r.is_correct === 'boolean'
  );
  const totalAnswered = answered.length;
  const correctCount = answered.filter(r => r.is_correct === true).length;
  const wrongCount = answered.filter(r => r.is_correct === false).length;
  const blankCount = progressRows.filter(r => r && r.is_blank === true).length;
  const doubtfulCount = progressRows.filter(r => r && r.is_doubtful === true).length;
  const answeredDoubtfulCount = answered.filter(r => r.is_doubtful === true).length;
  const bookmarkedCount = progressRows.filter(r => r && r.is_bookmarked === true).length;

  const overallAccuracy = totalAnswered ? clampPercent((correctCount / totalAnswered) * 100) : 0;
  // National residency exam penalty formula includes blanks in denominator: (3C - W) / (3 * (C + W + B))
  const totalAttemptsWithBlank = totalAnswered + blankCount;
  const rawPct = totalAttemptsWithBlank
    ? Math.max(0, (correctCount * 3 - wrongCount) / (totalAttemptsWithBlank * 3))
    : 0;
  const estimatedScore600 = Math.round(rawPct * 600);

  const avgTimeSec = totalAnswered
    ? Math.round(answered.reduce((s, r) => {
        const rawSec = r.time_spent_sec;
        const numSec = rawSec === null || rawSec === undefined || rawSec === '' ? NaN : Number(rawSec);
        const safeSec = Number.isFinite(numSec) && numSec > 0 ? numSec : 25;
        return s + Math.max(1, safeSec);
      }, 0) / totalAnswered)
    : 0;
  // سرعت ایده‌آل آزمون دستیاری: ۶۰ ثانیه برای هر سوال (پیوسته و نزولی بالای ۶۰ ثانیه)
  const speedScore = totalAnswered
    ? Math.max(20, Math.min(100, avgTimeSec <= 60 ? 100 : Math.round(100 - (avgTimeSec - 60) * 0.9)))
    : 0;

  const blankDisciplineScore = totalAttemptsWithBlank
    ? clampPercent(100 - (blankCount / totalAttemptsWithBlank) * 100)
    : 0;

  const hardRows = answered.filter(r => r.difficulty === 'hard');
  const hardMastery = hardRows.length
    ? clampPercent((hardRows.filter(r => r.is_correct === true).length / hardRows.length) * 100)
    : 0;

  const c54Rows = answered.filter(r => r.cycle54_tag === true);
  const cycle54Readiness = c54Rows.length
    ? clampPercent((c54Rows.filter(r => r.is_correct === true).length / c54Rows.length) * 100)
    : 0;

  const top5Rows = answered.filter(r => CORE_TOP5_IDS.has(r.subject_id));
  const top5Mastery = top5Rows.length
    ? clampPercent((top5Rows.filter(r => r.is_correct === true).length / top5Rows.length) * 100)
    : 0;

  const masteredFsrs = answered.filter(r => Number(r.fsrs_box || 0) >= 3).length;
  const fsrsRetention = totalAnswered ? clampPercent((masteredFsrs / totalAnswered) * 100) : 0;

  const confidenceScore = totalAnswered
    ? clampPercent(100 - (answeredDoubtfulCount / totalAnswered) * 100)
    : 0;

  const effectiveToday = normalizeDateKey(todayStr) || new Date().toISOString().slice(0, 10);
  const cutoff7d = shiftDateKey(effectiveToday, -6);
  const uniqueStudyDays = new Set(
    dailyRows
      .filter(d => d && (toNonNegativeInt(d.tests_count) > 0 || toNonNegativeInt(d.study_seconds) > 0))
      .map(d => normalizeDateKey(d.activity_date))
      .filter(dateKey => dateKey && dateKey >= cutoff7d && dateKey <= effectiveToday)
  ).size;
  const consistencyScore = Math.min(100, Math.round((uniqueStudyDays / 7) * 100));

  const scoreIndex = clampPercent((estimatedScore600 / 600) * 100);

  // ۱۰ محور تحلیلی کلان
  const coreDimensions = [
    { id: 'dim_accuracy', label: 'دقت پاسخگویی کل', value: overallAccuracy, unit: '٪', category: 'عملکرد' },
    { id: 'dim_score600', label: 'تراز تخمینی از ۶۰۰', value: scoreIndex, rawValue: estimatedScore600, unit: 'از ۶۰۰', category: 'تراز' },
    { id: 'dim_top5', label: 'تسلط ۵ درس پرضریب (۶۱.۵٪)', value: top5Mastery, unit: '٪', category: 'استراتژی' },
    { id: 'dim_cycle54', label: 'آمادگی تغییرات دوره ۵۴', value: cycle54Readiness, unit: '٪', category: 'منابع ۵۴' },
    { id: 'dim_hard', label: 'تسلط بر تست‌های دشوار', value: hardMastery, unit: '٪', category: 'چالش' },
    { id: 'dim_speed', label: 'مدیریت زمان (سرعت تست)', value: speedScore, rawValue: avgTimeSec, unit: 'ثانیه', category: 'زمان' },
    { id: 'dim_fsrs', label: 'تثبیت حافظه بلندمدت FSRS', value: fsrsRetention, unit: '٪', category: 'مرور' },
    { id: 'dim_confidence', label: 'اطمینان بالینی (کم‌شک بودن)', value: confidenceScore, unit: '٪', category: 'روان‌سنجی' },
    { id: 'dim_blank', label: 'کنترل سوالات سفید و نزده', value: blankDisciplineScore, unit: '٪', category: 'ریسک' },
    { id: 'dim_consistency', label: 'پیوستگی مطالعه هفتگی', value: consistencyScore, rawValue: uniqueStudyDays, unit: 'روز', category: 'نظم' }
  ];

  // ۱۷ محور تحلیلی دروس (مجموع = ۲۷ زمینه تحلیلی!)
  const subjectDimensions = subjects.map(s => {
    const sRows = answered.filter(r => r.subject_id === s.id);
    const sCorr = sRows.filter(r => r.is_correct === true).length;
    const sWrong = sRows.filter(r => r.is_correct === false).length;
    const sBlank = progressRows.filter(r => r && r.subject_id === s.id && r.is_blank === true).length;
    const mastery = sRows.length ? clampPercent((sCorr / sRows.length) * 100) : 0;
    const weight = parseFiniteNonNegative(s.weight, 3);
    const examCount = Math.round(parseFiniteNonNegative(s.count ?? s.exam_count, 6));
    const isCycle54New = Boolean(s.cycle54New || s.cycle54_new);
    const priorityScore = weight * (100 - mastery) + (isCycle54New ? 40 : 0);
    const status = sRows.length === 0 ? 'شروع‌نشده' : mastery >= 75 ? 'نقطه قوت' : mastery >= 50 ? 'متوسط' : 'اولویت بحرانی';
    return {
      id: `sub_${s.id}`,
      subjectId: s.id,
      label: s.name,
      weight,
      examCount,
      solved: sRows.length,
      correct: sCorr,
      wrong: sWrong,
      blank: sBlank,
      available: toNonNegativeInt(s.availableQuestions),
      value: mastery,
      cycle54New: isCycle54New,
      color: s.color || '#38bdf8',
      status,
      priorityScore: Math.round(priorityScore)
    };
  });

  // ساخت نقشه راه و برنامه مطالعه شخصی‌سازی‌شده ۷ روزه
  const rankedForPlan = [...subjectDimensions]
    .sort((a, b) => b.priorityScore - a.priorityScore);

  const dayNames = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنج‌شنبه', 'جمعه'];
  const roadmap = dayNames.map((dayName, idx) => {
    if (idx === 6 || rankedForPlan.length === 0) {
      return {
        day: dayName,
        focus: idx === 6
          ? 'آزمون شبیه‌ساز + مرور باکس اشتباه‌ها و سفیدها'
          : 'مرور عمومی و تثبیت نکات کلیدی',
        subjectId: 'all',
        targetTests: idx === 6 ? 30 : 15,
        targetMinutes: idx === 6 ? 60 : 40,
        actionType: 'review',
        reason: idx === 6
          ? 'جمع‌بندی هفتگی و تثبیت خطاها در حافظه بلندمدت'
          : 'هنوز درسی برای اولویت‌بندی ثبت نشده است'
      };
    }
    const targetSub = rankedForPlan[idx % rankedForPlan.length];
    const focusLabel = targetSub.solved === 0
      ? `شروع مطالعه و کپسول ${targetSub.label}`
      : targetSub.value < 60
        ? `لکه‌گیری ضعف ${targetSub.label} + مایندمپ`
        : `تثبیت و تست زمان‌دار ${targetSub.label}`;
    return {
      day: dayName,
      focus: focusLabel,
      subjectId: targetSub.subjectId,
      subjectName: targetSub.label,
      targetTests: targetSub.weight >= 9 ? 25 : 15,
      targetMinutes: targetSub.weight >= 9 ? 65 : 40,
      actionType: 'subject',
      reason: `ضریب ${targetSub.weight}٪ • تسلط فعلی ${targetSub.value}٪${targetSub.cycle54New ? ' • منبع جدید ۵۴' : ''}`
    };
  });

  const safeTotalBank = toNonNegativeInt(totalBank);
  const coveragePct = safeTotalBank > 0 ? clampPercent((totalAnswered / safeTotalBank) * 100) : 0;

  return {
    totalDimensions: coreDimensions.length + subjectDimensions.length, // 27 زمینه دقیق
    overview: {
      estimatedScore600,
      overallAccuracy,
      totalAnswered,
      correctCount,
      wrongCount,
      blankCount,
      doubtfulCount,
      bookmarkedCount,
      avgTimeSec,
      coveragePct,
      daysLeft
    },
    coreDimensions,
    subjectDimensions,
    topWeaknesses: rankedForPlan.slice(0, 4),
    roadmap
  };
}

module.exports = {
  HIGHLIGHT_COLORS,
  normalizeExplanationHighlights,
  toggleExplanationHighlight,
  splitExplanationSegments,
  summarizeDailyReport,
  buildStudyAssistantReport
};
