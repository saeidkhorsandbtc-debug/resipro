'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createSyllabusIndex, buildLockedPromptCatalog } = require('../public/syllabus-engine');
const {
  isPrivateOrBlockedHost,
  validateSafeHttpsUrl,
  assertSafeExternalUrl,
  formatSchemaForPrompt,
  parseCorrectIndexSafe,
  normalizeStemForDedup,
  tokenizePersianMedical,
  isAuthenticNationalExamYear,
  parseGeneratedQuestionsPayload,
  parseJsonObjectPayload,
  sanitizeAiConfig,
  getAiRuntimeStatus,
  sanitizeConceptId,
  normalizeStudyCapsulePayload,
  selectKonkurBenchmarks,
  QUESTION_GENERATION_SCHEMA,
  reconcileMultiPassTagging,
  normalizeGeneratedLessonPayload
} = require('./ai-question-engine');

const syllabusRaw = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'syllabus', 'syllabus_cycle54.json'), 'utf8')
);
const syllabusIndex = createSyllabusIndex(syllabusRaw);

test('reconcileMultiPassTagging: 2-pass consensus boosts confidence to verified (>= 0.85)', () => {
  const catalog = buildLockedPromptCatalog(syllabusIndex, 'internal');
  const allowedSet = new Set(catalog.items.map((x) => x.concept_id));
  const targetId = catalog.items[0].concept_id;

  const res = reconcileMultiPassTagging({
    pass1: { concept_ids: [targetId], confidence: 0.84, reason: 'تشخیص اولیه' },
    pass2: { agreed: true, concept_ids: [targetId], confidence: 0.88, audit_note: 'تایید مستقل' },
    pass3: null,
    deterministic: { concept_ids: [targetId], mapping_confidence: 0.72 },
    allowedConceptSet: allowedSet,
    syllabusIndex
  });

  assert.deepEqual(res.concept_ids, [targetId]);
  assert.equal(res.consensus, true);
  assert.equal(res.changedInAudit, false);
  assert.equal(res.passesRun, 2);
  assert.equal(res.review_status, 'verified');
  assert.ok(res.mapping_confidence >= 0.91);
});

test('reconcileMultiPassTagging: Pass 2 correction + Pass 3 arbitration locks accurate tag and rejects fabricated IDs', () => {
  const catalog = buildLockedPromptCatalog(syllabusIndex, 'internal');
  const allowedSet = new Set(catalog.items.map((x) => x.concept_id));
  const wrongId = catalog.items[0].concept_id;
  const rightId = catalog.items[1].concept_id;

  const res = reconcileMultiPassTagging({
    pass1: { concept_ids: [wrongId, 'FAKE-999-001'], confidence: 0.8, reason: 'تله گزینه' },
    pass2: { agreed: false, concept_ids: [rightId], confidence: 0.89, audit_note: 'اصلاح به مبحث اصلی' },
    pass3: { agreed: true, concept_ids: [rightId], confidence: 0.92, audit_note: 'داوری نهایی تایید دور دوم' },
    deterministic: { concept_ids: [rightId], mapping_confidence: 0.78 },
    allowedConceptSet: allowedSet,
    syllabusIndex
  });

  assert.deepEqual(res.concept_ids, [rightId]);
  assert.equal(res.passesRun, 3);
  assert.equal(res.consensus, true);
  assert.equal(res.changedInAudit, true);
  assert.equal(res.review_status, 'verified');
  assert.ok(res.rejectedIds.includes('FAKE-999-001'));
});

test('reconcileMultiPassTagging: Pass 3 allows valid cross-subject arbitration when routed subject had no match', () => {
  const internalCatalog = buildLockedPromptCatalog(syllabusIndex, 'internal');
  const allowedSet = new Set(internalCatalog.items.map((x) => x.concept_id));
  const pedConcept = syllabusIndex.concepts.find((c) => c.subject_code === 'PED');
  assert.ok(pedConcept);

  const res = reconcileMultiPassTagging({
    pass1: { concept_ids: [], confidence: 0, reason: 'نامرتبط با داخلی' },
    pass2: { agreed: true, concept_ids: [], confidence: 0, audit_note: 'در کاتالوگ داخلی نبود' },
    pass3: { agreed: false, concept_ids: [pedConcept.concept_id], confidence: 0.91, audit_note: 'تطبیق بین‌رشته‌ای اطفال' },
    deterministic: { concept_ids: [], mapping_confidence: 0 },
    allowedConceptSet: allowedSet,
    syllabusIndex
  });

  assert.deepEqual(res.concept_ids, [pedConcept.concept_id]);
  assert.equal(res.review_status, 'verified');
  assert.equal(res.passesRun, 3);
});

test('reconcileMultiPassTagging: falls back to deterministic rescue when AI returns empty but alias score is strong', () => {
  const catalog = buildLockedPromptCatalog(syllabusIndex, 'internal');
  const allowedSet = new Set(catalog.items.map((x) => x.concept_id));
  const cid = catalog.items[2].concept_id;

  const res = reconcileMultiPassTagging({
    pass1: { concept_ids: ['INVALID-ID'], confidence: 0.5, reason: '' },
    pass2: { agreed: false, concept_ids: [], confidence: 0, audit_note: '' },
    pass3: null,
    deterministic: { concept_ids: [cid], mapping_confidence: 0.76 },
    allowedConceptSet: allowedSet,
    syllabusIndex
  });

  assert.deepEqual(res.concept_ids, [cid]);
  assert.equal(res.source, 'deterministic_rescue');
  assert.equal(res.review_status, 'pending_review');
  assert.ok(res.rejectedIds.includes('INVALID-ID'));
});

test('normalizeGeneratedLessonPayload: outputs exact ResiPro lessons schema with locked concept_ids, aligned DDx table, and real linked questions', () => {
  const cardConcept = syllabusIndex.concepts.find((c) => c.subject_code === 'CARD');
  assert.ok(cardConcept);

  const rawAi = {
    title: 'سندرم کرونری حاد (Acute Coronary Syndrome)',
    subtopic: 'قلب و عروق',
    read_minutes: 7,
    reference: 'Harrison 22nd Ed - Ch. 274',
    summary: 'خلاصه بالینی کامل برای حل تست‌های STEMI و NSTEMI.',
    first_step: 'انجام ECG دوازده لیده در کمتر از ۱۰ دقیقه و آسپرین جویدنی.',
    best_treatment: 'Primary PCI در کمتر از ۹۰ دقیقه.',
    pearls: ['نکته ۱: در MI تحتانی V4R بگیرید.', 'نکته ۲: نیترات در RV MI ممنوع است.'],
    trap: 'تله نیتروگلیسیرین در افت فشار همراه ریه پاک.',
    ddx_table: {
      headers: ['وضعیت', 'یافته ECG', 'اقدام'],
      rows: [
        ['STEMI', 'ST Elevation', 'PCI فوری'],
        ['پریکاردیت', 'PR Depression'] // shorter row must be padded safely
      ]
    },
    matched_question_ids: ['q-real-1', 'q-fake-999']
  };

  const normalized = normalizeGeneratedLessonPayload(rawAi, {
    selectedConcepts: [cardConcept],
    subjectId: 'internal',
    candidateQuestions: [
      { id: 'q-real-1', concept_ids: [] },
      { id: 'q-tagged-2', concept_ids: [cardConcept.concept_id] }
    ],
    includeDdxTable: true,
    cycle54Update: true,
    isVip: false
  });

  assert.equal(normalized.subjectId, 'internal');
  assert.equal(normalized.readMinutes, 7);
  assert.equal(normalized.cycle54Update, true);
  assert.equal(normalized.isVip, false);
  assert.deepEqual(normalized.conceptIds, [cardConcept.concept_id]);
  assert.equal(normalized.mappingConfidence, 1.0);
  assert.equal(normalized.reviewStatus, 'verified');
  assert.equal(normalized.ddxTable.headers.length, 3);
  assert.equal(normalized.ddxTable.rows[1].length, 3);
  assert.equal(normalized.ddxTable.rows[1][2], '—');
  assert.deepEqual(normalized.linkedQuestionIds, ['q-tagged-2', 'q-real-1']);
  assert.ok(!normalized.linkedQuestionIds.includes('q-fake-999'));
});

test('SSRF guards block trailing-dot hosts, expanded IPv6, link-local, multicast, and reserved IPv4/IPv6 ranges', async () => {
  assert.equal(isPrivateOrBlockedHost('localhost.'), true);
  assert.equal(isPrivateOrBlockedHost('service.local.'), true);
  assert.equal(isPrivateOrBlockedHost('db.internal.'), true);
  assert.equal(isPrivateOrBlockedHost('0:0:0:0:0:0:0:1'), true);
  assert.equal(isPrivateOrBlockedHost('0000:0000:0000:0000:0000:0000:0000:0000'), true);
  assert.equal(isPrivateOrBlockedHost('fe90::1'), true);
  assert.equal(isPrivateOrBlockedHost('fec0::1'), true);
  assert.equal(isPrivateOrBlockedHost('ff02::1'), true);
  assert.equal(isPrivateOrBlockedHost('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrBlockedHost('198.18.0.1'), true);
  assert.equal(isPrivateOrBlockedHost('192.0.2.10'), true);
  assert.equal(isPrivateOrBlockedHost('169.254.169.254'), true);
  assert.equal(isPrivateOrBlockedHost('8.8.8.8'), false);

  assert.equal(validateSafeHttpsUrl('https://localhost./v1').ok, false);
  assert.equal(validateSafeHttpsUrl('https://[fe90::1]/v1').ok, false);
  await assert.rejects(() => assertSafeExternalUrl('https://169.254.169.254/latest/meta-data/'));
});

test('formatSchemaForPrompt serializes required keys for manual API mode', () => {
  const txt = formatSchemaForPrompt(QUESTION_GENERATION_SCHEMA);
  const parsed = JSON.parse(txt);
  assert.equal(parsed.type, 'object');
  assert.deepEqual(parsed.required, ['questions']);
  assert.ok(parsed.properties.questions.items.required.includes('konkurAlignment'));
  assert.ok(parsed.properties.questions.items.properties.matchedBenchmarkIds);
});

test('parseCorrectIndexSafe and selectKonkurBenchmarks handle numeric string correct_index values', () => {
  assert.equal(parseCorrectIndexSafe({ correct_index: '2' }), 2);
  assert.equal(parseCorrectIndexSafe({ correct_index: 3 }), 3);
  assert.equal(parseCorrectIndexSafe({ correctIndex: '1' }), 1);
  assert.equal(parseCorrectIndexSafe({ correct_index: '9' }), 0);

  const [b] = selectKonkurBenchmarks(
    { title: 'ACS', subtopic: 'قلب' },
    [{ id: 'q1', subtopic: 'قلب', year: '1403', stem: 'سوال قلب', options: ['a', 'b', 'c', 'd'], correct_index: '2' }],
    1
  );
  assert.equal(b.correctIndex, 2);
});

test('reconcileMultiPassTagging respects Pass 2 disagreement and does not inflate low-confidence consensus', () => {
  const catalog = buildLockedPromptCatalog(syllabusIndex, 'internal');
  const allowedSet = new Set(catalog.items.map((x) => x.concept_id));
  const idA = catalog.items[0].concept_id;
  const idB = catalog.items[1].concept_id;

  // Disagreement with shared secondary tag must honor Pass 2 override
  const overridden = reconcileMultiPassTagging({
    pass1: { concept_ids: [idA, idB], confidence: 0.85, reason: 'p1' },
    pass2: { agreed: false, concept_ids: [idB], confidence: 0.8, audit_note: 'override' },
    pass3: null,
    deterministic: { concept_ids: [], mapping_confidence: 0 },
    allowedConceptSet: allowedSet,
    syllabusIndex
  });
  assert.deepEqual(overridden.concept_ids, [idB]);
  assert.equal(overridden.changedInAudit, true);
  assert.equal(overridden.consensus, false);

  // Disjoint IDs despite agreed=true must not falsely claim consensus
  const disjoint = reconcileMultiPassTagging({
    pass1: { concept_ids: [idA], confidence: 0.9, reason: 'p1' },
    pass2: { agreed: true, concept_ids: [idB], confidence: 0.85, audit_note: 'mismatch' },
    pass3: null,
    deterministic: { concept_ids: [], mapping_confidence: 0 },
    allowedConceptSet: allowedSet,
    syllabusIndex
  });
  assert.equal(disjoint.consensus, false);
  assert.equal(disjoint.changedInAudit, true);

  // Low-confidence passes agreeing must NOT be inflated to verified
  const lowConf = reconcileMultiPassTagging({
    pass1: { concept_ids: [idA], confidence: 0.25, reason: 'unsure' },
    pass2: { agreed: true, concept_ids: [idA], confidence: 0.3, audit_note: 'still unsure' },
    pass3: null,
    deterministic: { concept_ids: [], mapping_confidence: 0 },
    allowedConceptSet: allowedSet,
    syllabusIndex
  });
  assert.equal(lowConf.review_status, 'pending_review');
  assert.ok(lowConf.mapping_confidence < 0.85);
});

test('getAiRuntimeStatus honors GEMINI_PROXY_URL and sanitizeAiConfig honors valid GEMINI_MODEL and clamps quota', () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevProxy = process.env.GEMINI_PROXY_URL;
  const prevModel = process.env.GEMINI_MODEL;
  try {
    delete process.env.GEMINI_API_KEY;
    process.env.GEMINI_PROXY_URL = 'https://proxy.example.com';
    process.env.GEMINI_MODEL = 'gemini-3.1-flash-lite';

    const status = getAiRuntimeStatus({ mode: 'auto', dailyUserQuota: 0 });
    assert.equal(status.proxyConfigured, true);
    assert.equal(status.activeReady, true);
    assert.equal(status.autoModel, 'gemini-3.1-flash-lite');
    assert.equal(status.dailyUserQuota, 1);

    process.env.GEMINI_MODEL = 'invalid-model-xyz';
    const fallbackCfg = sanitizeAiConfig({ dailyUserQuota: 3.7 });
    assert.equal(fallbackCfg.autoModel, 'gemini-4-hydrogen');
    assert.equal(fallbackCfg.dailyUserQuota, 4);
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevKey;
    if (prevProxy === undefined) delete process.env.GEMINI_PROXY_URL; else process.env.GEMINI_PROXY_URL = prevProxy;
    if (prevModel === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = prevModel;
  }
});

test('isAuthenticNationalExamYear, normalizeStemForDedup, and tokenizePersianMedical handle Persian/Arabic normalization accurately', () => {
  assert.equal(isAuthenticNationalExamYear('تالیفی هوشمند منطبق با کنکور (دوره ۵۴)'), false);
  assert.equal(isAuthenticNationalExamYear('1400 mg dose'), false);
  assert.equal(isAuthenticNationalExamYear('دستیاری ۱۴۰۳'), true);
  assert.equal(isAuthenticNationalExamYear('١٤٠٤'), true);

  assert.equal(normalizeStemForDedup('كدام بيماري، در ۱۴۰۳؟'), normalizeStemForDedup('کدام بیماری در 1403'));
  const toks = tokenizePersianMedical('بیمار است کدام نارسایی‌قلبی هارت');
  assert.ok(!toks.has('است'));
  assert.ok(!toks.has('کدام'));
  assert.ok(toks.has('نارسایی'));
});

test('JSON parsers handle trailing prose when JSON starts at index 0', () => {
  const obj = parseJsonObjectPayload('{"a": 1}\nNote: done');
  assert.deepEqual(obj, { a: 1 });
  const arr = parseGeneratedQuestionsPayload('[{"stem":"ok"}]\nEnd note');
  assert.equal(arr.length, 1);
  assert.equal(arr[0].stem, 'ok');
});

test('normalizeStudyCapsulePayload blocks hallucinated IDs when empty, aligns table columns, and sanitizeConceptId is deterministic', () => {
  const cid1 = sanitizeConceptId('', 'internal', 'سندرم نفروتیک');
  const cid2 = sanitizeConceptId('', 'internal', 'سندرم نفروتیک');
  assert.equal(cid1, cid2);

  const res = normalizeStudyCapsulePayload({
    title: 'تست کپسول',
    summary: 'خلاصه بالینی',
    duration_min: 4.6,
    matched_question_ids: ['hallucinated-1'],
    key_table: {
      headers: ['ستون اول', '', 'ستون سوم'],
      rows: [
        ['A', 'IGNORED', 'C'],
        ['', '', '']
      ]
    }
  }, { subjectId: 'internal', candidateQuestions: [] });

  assert.equal(res.capsule.durationMin, 5);
  assert.deepEqual(res.capsule.linkedQuestionIds, []);
  assert.deepEqual(res.capsule.keyTable, {
    headers: ['ستون اول', 'ستون سوم'],
    rows: [['A', 'C']]
  });
});

test('normalizeGeneratedLessonPayload handles empty selectedConcepts safely and aligns DDx table', () => {
  const lesson = normalizeGeneratedLessonPayload({
    summary: 'خلاصه',
    ddx_table: {
      headers: ['بیماری', '', 'درمان'],
      rows: [['MI', 'skip', 'PCI']]
    }
  }, { selectedConcepts: [], subjectId: 'internal' });

  assert.equal(lesson.reviewStatus, 'unmapped');
  assert.equal(lesson.mappingConfidence, 0);
  assert.deepEqual(lesson.ddxTable, {
    headers: ['بیماری', 'درمان'],
    rows: [['MI', 'PCI']]
  });
});
