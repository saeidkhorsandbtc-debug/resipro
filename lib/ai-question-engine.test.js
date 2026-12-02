'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createSyllabusIndex, buildLockedPromptCatalog } = require('../public/syllabus-engine');
const {
  reconcileMultiPassTagging,
  normalizeGeneratedLessonPayload
} = require('./ai-question-engine');

const syllabusRaw = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'aistudio', 'syllabus_cycle54_58ed0ca4.json'), 'utf8')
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
