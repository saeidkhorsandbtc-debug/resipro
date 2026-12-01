const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('./ai-question-engine');

test('validateSafeHttpsUrl accepts public HTTPS API endpoints and blocks private/loopback/non-HTTPS URLs', () => {
  assert.equal(engine.validateSafeHttpsUrl('https://api.openai.com/v1/').ok, true);
  assert.equal(engine.validateSafeHttpsUrl('https://openrouter.ai/api/v1').url, 'https://openrouter.ai/api/v1');
  assert.equal(engine.validateSafeHttpsUrl('http://api.openai.com/v1').ok, false);
  assert.equal(engine.validateSafeHttpsUrl('https://localhost:8080/v1').ok, false);
  assert.equal(engine.validateSafeHttpsUrl('https://127.0.0.1/v1').ok, false);
  assert.equal(engine.validateSafeHttpsUrl('https://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(engine.validateSafeHttpsUrl('https://10.0.0.5/v1').ok, false);
  assert.equal(engine.validateSafeHttpsUrl('https://192.168.1.1/v1').ok, false);
  assert.equal(engine.validateSafeHttpsUrl('https://user:pass@api.openai.com/v1').ok, false);
});

test('selectKonkurBenchmarks prioritizes linked national residency exam questions matching lesson subtopic', () => {
  const lesson = {
    id: 'l-acs',
    title: 'سندرم کرونری حاد (STEMI و NSTEMI)',
    subtopic: 'قلب و عروق',
    first_step: 'نوار قلب ۱۲ لید در ۱۰ دقیقه اول و آسپرین ۳۲۵ میلی‌گرم',
    pearls: ['ترومبولیتیک در صورت عدم دسترسی به PCI زیر ۱۲۰ دقیقه'],
    linked_question_ids: ['q-linked']
  };
  const candidates = [
    { id: 'q-generic', subject_id: 'internal', subtopic: 'گوارش', year: 'تالیفی', stem: 'سوال گوارش درباره زخم پپتیک', options: ['1', '2', '3', '4'], correct_index: 0 },
    { id: 'q-konkur', subject_id: 'internal', subtopic: 'قلب و عروق', year: 'دستیاری 1404 (دفترچه A)', stem: 'بیمار با درد قفسه سینه و ST elevation در لیدهای قدامی، اولین اقدام چیست؟', options: ['1', '2', '3', '4'], correct_index: 0 },
    { id: 'q-linked', subject_id: 'internal', subtopic: 'قلب و عروق', year: 'دستیاری ۱۴۰۳', stem: 'زمان طلایی PCI در STEMI چقدر است؟', options: ['1', '2', '3', '4'], correct_index: 1 }
  ];

  const top = engine.selectKonkurBenchmarks(lesson, candidates, 2);
  assert.equal(top.length, 2);
  assert.equal(top[0].id, 'q-linked');
  assert.equal(top[1].id, 'q-konkur');
  assert.equal(top[0].isLinked, true);
  assert.equal(top[1].isNationalExam, true);
});

test('sanitizeAiConfig enforces allowed auto models, valid modes, and safe quotas', () => {
  const clean = engine.sanitizeAiConfig({
    mode: 'manual',
    autoModel: 'gemini-1.5-flash',
    customBaseUrl: 'https://openrouter.ai/api/v1/',
    customModel: 'openai/gpt-4o-mini',
    userAccess: 'vip',
    dailyUserQuota: 999
  });
  assert.equal(clean.mode, 'manual');
  assert.equal(clean.autoModel, 'gemini-4-hydrogen');
  assert.equal(clean.customBaseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(clean.userAccess, 'vip');
  assert.equal(clean.dailyUserQuota, 50);
});

test('STUDY_CAPSULE_SYSTEM_INSTRUCTION and buildStudyCapsulePrompt enforce all 6 Cycle 54 constraints', () => {
  const built = engine.buildStudyCapsulePrompt({
    subjectName: 'داخلی',
    conceptId: 'nephro-nephrotic-syndrome',
    topicTitle: 'سندرم نفروتیک (Nephrotic Syndrome)',
    cycle54Chapter: 'هریسون ۲۲ — فصل ۳۰۸',
    rawScientificText: 'Nephrotic syndrome is characterized by heavy proteinuria (>3.5 g/day), hypoalbuminemia, edema, and hyperlipidemia.',
    iranGuidelineText: '',
    pastQuestions: [
      { id: 'q-1404-neph', year: 'دستیاری ۱۴۰۴', subtopic: 'نفرولوژی', stem: 'بیمار با ادم و پروتئینوری ۴ گرم در ۲۴ ساعت...', options: ['الف', 'ب', 'ج', 'د'], correctIndex: 0 }
    ]
  });

  assert.match(built.systemInstruction, /دوره ۵۴ - سال ۱۴۰۶/);
  assert.match(built.systemInstruction, /iran_guideline_notes/);
  assert.match(built.systemInstruction, /Zero Hallucination/);
  assert.match(built.systemInstruction, /Initial Test/);
  assert.match(built.systemInstruction, /Gold Standard/);
  assert.match(built.systemInstruction, /First-Line Therapy/);
  assert.match(built.systemInstruction, /Contraindication/);
  assert.match(built.systemInstruction, /اصلاحیه مهر ۱۴۰۵/);
  assert.match(built.prompt, /nephro-nephrotic-syndrome/);
  assert.match(built.prompt, /q-1404-neph/);
});

test('normalizeStudyCapsulePayload enforces zero-hallucination nulls, concept_id slug, and real candidate question ID filtering', () => {
  const candidates = [
    { id: 'q-real-1', year: 'دستیاری ۱۴۰۴', subtopic: 'نفرولوژی', stem: 'تست واقعی سندرم نفروتیک' }
  ];

  const { capsule, rawJson, matchedQuestions } = engine.normalizeStudyCapsulePayload({
    concept_id: '  Nephro / Nephrotic Syndrome!  ',
    title: 'سندرم نفروتیک (Nephrotic Syndrome)',
    micro_topic: 'بیماری‌های گلومرولی (Glomerular Diseases)',
    cycle54_reference: 'هریسون ۲۲ — فصل ۳۰۸',
    duration_min: 4,
    summary: 'سندرم نفروتیک (Nephrotic Syndrome) با پروتئینوری بیش از ۳.۵ گرم در روز مشخص می‌شود.',
    clinical_decision_matrix: {
      initial_test: 'نسبت پروتئین به کراتینین ادرار تصادفی (Spot Urine Protein-to-Creatinine Ratio)',
      gold_standard: 'بیوپسی کلیه (Renal Biopsy)',
      first_line_therapy: 'نامشخص',
      contraindications: ['ندارد', 'مصرف داروهای نفروتوکسیک (Nephrotoxic Drugs) مانند NSAIDs']
    },
    iran_guideline_notes: 'null',
    key_table: {
      headers: ['شاخص', 'یافته بالینی'],
      rows: [['پروتئینوری (Proteinuria)', 'بیش از ۳.۵ گرم در ۲۴ ساعت']]
    },
    takeaways: ['هیپوآلبومینمی (Hypoalbuminemia) منجر به کاهش فشار انکوتیک می‌شود.'],
    clinical_traps: ['اشتباه گرفتن سندرم نفروتیک با سندرم نفریتیک (Nephritic Syndrome)'],
    matched_question_ids: ['q-real-1', 'q-hallucinated-999']
  }, {
    subjectId: 'internal',
    candidateQuestions: candidates
  });

  assert.equal(capsule.conceptId, 'nephro-nephrotic-syndrome');
  assert.equal(capsule.firstLineTherapy, null);
  assert.equal(capsule.iranGuidelineNotes, null);
  assert.deepEqual(capsule.contraindications, ['مصرف داروهای نفروتوکسیک (Nephrotoxic Drugs) مانند NSAIDs']);
  assert.deepEqual(capsule.linkedQuestionIds, ['q-real-1']);
  assert.deepEqual(rawJson.matched_question_ids, ['q-real-1']);
  assert.equal(rawJson.clinical_decision_matrix.first_line_therapy, null);
  assert.equal(rawJson.iran_guideline_notes, null);
  assert.equal(matchedQuestions.length, 1);
  assert.equal(matchedQuestions[0].id, 'q-real-1');
});

test('normalizeStudyCapsulePayload rejects all fabricated question IDs when candidateQuestions is empty', () => {
  const { capsule, rawJson, matchedQuestions } = engine.normalizeStudyCapsulePayload({
    concept_id: 'cardio-acs-stemi',
    title: 'انفارکتوس میوکارد حاد (STEMI)',
    micro_topic: 'قلب و عروق',
    summary: 'تشخیص سریع با نوار قلب ۱۲ لید و رپرفیوژن فوری.',
    matched_question_ids: ['q-fabricated-1', 'q-fabricated-2']
  }, {
    subjectId: 'internal',
    candidateQuestions: []
  });

  assert.deepEqual(capsule.linkedQuestionIds, []);
  assert.deepEqual(rawJson.matched_question_ids, []);
  assert.deepEqual(matchedQuestions, []);
});
