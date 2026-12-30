const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  CONCEPT_ID_REGEX,
  REVIEW_CONFIDENCE_THRESHOLD,
  createSyllabusIndex,
  validateConceptIds,
  searchSyllabus,
  determineReviewStatus,
  autoTagRecordClosedSet,
  extractPersianExamYear,
  computeConceptPriority,
  getRoutedSubjectCodes
} = require('../public/syllabus-engine');

const rawSyllabus = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'syllabus', 'syllabus_cycle54.json'), 'utf8')
);
const index = createSyllabusIndex(rawSyllabus);

test('loads syllabus_cycle54.json completely with 19 subjects, 110 chapters, and 467 valid concept_ids', () => {
  assert.equal(index.schema_version, '1.0.0');
  assert.equal(index.exam_cycle, 54);
  assert.equal(index.totals.subjects, 19);
  assert.equal(index.totals.chapters, 110);
  assert.equal(index.totals.concepts, 467);
  assert.equal(index.conceptMap.size, 467);

  for (const [id, c] of index.conceptMap.entries()) {
    assert.match(id, CONCEPT_ID_REGEX);
    assert.ok(c.title_fa.length > 0);
    assert.ok(c.dbSubjectId.length > 0);
    for (const target of c.cross_links) {
      assert.ok(index.conceptMap.has(target), `cross_link ${target} must exist in conceptMap`);
    }
  }
});

test('validateConceptIds strictly rejects fabricated or malformed IDs', () => {
  const { validIds, rejectedIds } = validateConceptIds(
    ['INT-PULM-001', 'INT-FAKE-999', 'invalid-slug', 'card-vasc-004', 'INT-PULM-001'],
    index
  );
  assert.deepEqual(validIds, ['INT-PULM-001', 'CARD-VASC-004']);
  assert.deepEqual(rejectedIds, ['INT-FAKE-999', 'INVALID-SLUG']);
});

test('searchSyllabus matches Persian aliases, Arabic Yeh/Kaf, English abbreviations, and concept_id', () => {
  const vqResults = searchSyllabus(index, 'V/Q mismatch');
  assert.ok(vqResults.length > 0);
  assert.equal(vqResults[0].concept.concept_id, 'INT-PULM-001');

  const pftResults = searchSyllabus(index, 'اسپيرومتري'); // Arabic Yeh
  assert.ok(pftResults.length > 0);
  assert.equal(pftResults[0].concept.concept_id, 'INT-PULM-003');

  const idResults = searchSyllabus(index, 'INT-PULM-004');
  assert.equal(idResults[0].concept.concept_id, 'INT-PULM-004');
  assert.ok(idResults[0].concept.cross_links.includes('RAD-CHST-002'));
});

test('closed-set routing maps internal -> INT+CARD and biostats -> EPID+STAT', () => {
  assert.deepEqual(getRoutedSubjectCodes('internal'), ['INT', 'CARD']);
  assert.deepEqual(getRoutedSubjectCodes('biostats'), ['EPID', 'STAT']);
  assert.deepEqual(getRoutedSubjectCodes('pediatrics'), ['PED']);
  assert.equal(getRoutedSubjectCodes('toString').length, 19);
  assert.equal(getRoutedSubjectCodes('constructor', 'constructor').length, 19);
  assert.equal(getRoutedSubjectCodes('__proto__').length, 19);
});

test('autoTagRecordClosedSet enforces locked concept_id set and 0.85 confidence threshold', () => {
  const highConfidence = autoTagRecordClosedSet(index, {
    subjectId: 'internal',
    subtopic: 'بیماری‌های بینابینی ریه (ILD)',
    stem: 'مرد ۶۴ ساله با تنگی نفس پیشرونده، کلابینگ و الگوی Honeycombing در HRCT و فیبروز ریوی ایدیوپاتیک (IPF) مراجعه کرده است.',
    explanation: 'در بیماری بینابینی ریه مانند IPF و سارکوئیدوز، HRCT تشخیصی است.'
  });
  assert.ok(highConfidence.concept_ids.includes('INT-PULM-004'));
  assert.ok(highConfidence.mapping_confidence >= REVIEW_CONFIDENCE_THRESHOLD);
  assert.equal(highConfidence.review_status, 'verified');

  const lowConfidence = autoTagRecordClosedSet(index, {
    subjectId: 'internal',
    subtopic: 'مبحث عمومی',
    stem: 'بیمار با کلابینگ خفیف مراجعه کرده است.',
    explanation: ''
  });
  assert.ok(lowConfidence.concept_ids.length > 0);
  assert.ok(lowConfidence.mapping_confidence < REVIEW_CONFIDENCE_THRESHOLD);
  assert.equal(lowConfidence.review_status, 'pending_review');

  const unmapped = autoTagRecordClosedSet(index, {
    subjectId: 'ethics',
    subtopic: 'متفرقه',
    stem: 'متن کاملاً نامرتبط بدون هیچ کلیدواژه پزشکی شناخته شده.',
    explanation: ''
  });
  assert.deepEqual(unmapped.concept_ids, []);
  assert.equal(unmapped.mapping_confidence, 0);
  assert.equal(unmapped.review_status, 'unmapped');

  assert.equal(determineReviewStatus(['INT-PULM-001'], 0.85), 'verified');
  assert.equal(determineReviewStatus(['INT-PULM-001'], 0.849), 'pending_review');
  assert.equal(determineReviewStatus([], 0.99), 'unmapped');
});

test('computeConceptPriority implements exact weighted formula and exam_weight_hint fallback', () => {
  assert.equal(extractPersianExamYear('دستیاری ۱۴۰۳'), 1403);
  assert.equal(extractPersianExamYear('آزمون 1398'), 1398);
  assert.equal(extractPersianExamYear('تالیفی دوره ۵۴'), null);

  const cHigh = index.conceptMap.get('INT-PULM-004'); // exam_weight_hint: high
  const cLow = index.conceptMap.get('INT-PULM-001'); // exam_weight_hint: low

  // N_1401_1405 = 2 (*3 = 6), N_1396_1400 = 1 (*1.5 = 1.5), N_1391_1395 = 3 (*0.5 = 1.5) => total = 9.0
  const scored = computeConceptPriority(cHigh, [
    { year: 'دستیاری ۱۴۰۴' },
    { year: 'دستیاری ۱۴۰۱' },
    { year: 'دستیاری ۱۳۹۹' },
    { year: 'دستیاری ۱۳۹۵' },
    { year: 'دستیاری ۱۳۹۲' },
    { year: '1391' },
    { year: 'تالیفی دوره ۵۴' }
  ]);
  assert.equal(scored.score, 9.0);
  assert.equal(scored.usedFallback, false);
  assert.equal(scored.counts.recent1401_1405, 2);
  assert.equal(scored.counts.mid1396_1400, 1);
  assert.equal(scored.counts.old1391_1395, 3);
  assert.equal(scored.counts.otherOrAuthored, 1);

  // Fallback when 0 past questions
  const fbHigh = computeConceptPriority(cHigh, []);
  assert.equal(fbHigh.usedFallback, true);
  assert.equal(fbHigh.score, 3.0);

  const fbLow = computeConceptPriority(cLow, [{ year: 'تالیفی دوره ۵۴' }]);
  assert.equal(fbLow.usedFallback, true);
  assert.equal(fbLow.score, 0.5);
});
