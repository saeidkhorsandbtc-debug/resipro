const test = require('node:test');
const assert = require('node:assert/strict');
const {
  splitExplanationSegments,
  normalizeExplanationHighlights,
  toggleExplanationHighlight,
  summarizeDailyReport,
  buildStudyAssistantReport
} = require('./analytics-engine');
const { SUBJECTS } = require('../data/seed');

test('splitExplanationSegments preserves clinical decimals while splitting sentences', () => {
  const txt = 'وقتی پتاسیم سرم کمتر از ۳.۳ mEq/L باشد انسولین ممنوع است. همچنین بیکربنات فقط در pH < 6.9 مطرح است.';
  const segs = splitExplanationSegments(txt);
  assert.equal(segs.length, 2);
  assert.ok(segs[0].includes('۳.۳'));
  assert.ok(segs[1].includes('6.9'));
});

test('multi-color explanation highlights stay backward-compatible and support recoloring/removal', () => {
  const migrated = normalizeExplanationHighlights([2, 0, { index: 1, color: 'emerald' }, { index: 3, color: 'invalid' }]);
  assert.deepEqual(migrated, [
    { index: 0, color: 'amber' },
    { index: 1, color: 'emerald' },
    { index: 2, color: 'amber' },
    { index: 3, color: 'amber' }
  ]);

  // Recolor segment 0 from amber -> rose
  const recolored = toggleExplanationHighlight(migrated, 0, 'rose');
  assert.equal(recolored.find(h => h.index === 0).color, 'rose');

  // Toggle same color again -> remove segment 0
  const removed = toggleExplanationHighlight(recolored, 0, 'rose');
  assert.equal(removed.find(h => h.index === 0), undefined);
  assert.equal(removed.length, 3);
});

test('buildStudyAssistantReport returns exactly 27 dimensions and a 7-day roadmap', () => {
  const report = buildStudyAssistantReport({
    subjects: SUBJECTS.map(s => ({ ...s, availableQuestions: 5 })),
    progressRows: [
      { subject_id: 'internal', answered_at: '2026-11-28T10:00:00Z', is_correct: true, is_blank: false, is_doubtful: false, is_bookmarked: true, difficulty: 'hard', cycle54_tag: true, time_spent_sec: 42, fsrs_box: 3 },
      { subject_id: 'surgery', answered_at: '2026-11-28T10:05:00Z', is_correct: false, is_blank: false, is_doubtful: true, is_bookmarked: false, difficulty: 'medium', cycle54_tag: true, time_spent_sec: 70, fsrs_box: 1 },
      { subject_id: 'pediatrics', answered_at: null, is_correct: null, is_blank: true, is_doubtful: false, is_bookmarked: false, difficulty: 'easy', cycle54_tag: false, time_spent_sec: 0, fsrs_box: 0 }
    ],
    dailyRows: [
      { activity_date: '2026-11-28', subject_id: 'internal', tests_count: 1, correct_count: 1, wrong_count: 0, blank_count: 0, study_seconds: 120 },
      { activity_date: '2026-11-28', subject_id: 'surgery', tests_count: 1, correct_count: 0, wrong_count: 1, blank_count: 0, study_seconds: 180 }
    ],
    daysLeft: 120,
    totalBank: 15
  });

  assert.equal(report.totalDimensions, 27);
  assert.equal(report.coreDimensions.length, 10);
  assert.equal(report.subjectDimensions.length, 17);
  assert.equal(report.roadmap.length, 7);
  assert.equal(report.overview.blankCount, 1);
  assert.equal(report.overview.overallAccuracy, 50);
  assert.equal(report.coreDimensions.find(d => d.id === 'dim_hard').value, 100);
});

test('summarizeDailyReport aggregates study minutes and subject breakdown cleanly', () => {
  const daily = summarizeDailyReport([
    { activity_date: '2026-11-29', subject_id: 'internal', tests_count: 4, correct_count: 3, wrong_count: 1, blank_count: 0, study_seconds: 300 },
    { activity_date: '2026-11-29', subject_id: 'surgery', tests_count: 2, correct_count: 2, wrong_count: 0, blank_count: 0, study_seconds: 180 }
  ], SUBJECTS, '2026-11-29');

  assert.equal(daily.today.testsCount, 6);
  assert.equal(daily.today.studyMinutes, 8);
  assert.equal(daily.today.subjects.length, 2);
  assert.equal(daily.summary7d.activeDays, 1);
});

test('summarizeDailyReport excludes activity older than 7 days from summary7d', () => {
  const daily = summarizeDailyReport([
    { activity_date: '2026-11-22', subject_id: 'internal', tests_count: 10, correct_count: 9, wrong_count: 1, blank_count: 0, study_seconds: 1200 },
    { activity_date: '2026-11-23', subject_id: 'internal', tests_count: 3, correct_count: 2, wrong_count: 1, blank_count: 0, study_seconds: 300 },
    { activity_date: '2026-11-29', subject_id: 'surgery', tests_count: 5, correct_count: 4, wrong_count: 1, blank_count: 0, study_seconds: 420 }
  ], SUBJECTS, '2026-11-29');

  assert.equal(daily.today.testsCount, 5);
  assert.equal(daily.summary7d.activeDays, 2);
  assert.equal(daily.summary7d.totalTests, 8);
  assert.equal(daily.summary7d.totalMinutes, 12);
  assert.equal(daily.summary7d.avgTestsPerDay, 4);
});

test('buildStudyAssistantReport computes consistencyScore only across the 7-day calendar window', () => {
  const report = buildStudyAssistantReport({
    subjects: SUBJECTS.map(s => ({ ...s, availableQuestions: 5 })),
    progressRows: [],
    dailyRows: [
      { activity_date: '2026-11-15', subject_id: 'internal', tests_count: 5, correct_count: 4, wrong_count: 1, blank_count: 0, study_seconds: 300 },
      { activity_date: '2026-11-22', subject_id: 'internal', tests_count: 4, correct_count: 3, wrong_count: 1, blank_count: 0, study_seconds: 240 },
      { activity_date: '2026-11-23', subject_id: 'internal', tests_count: 2, correct_count: 2, wrong_count: 0, blank_count: 0, study_seconds: 120 },
      { activity_date: '2026-11-27', subject_id: 'surgery', tests_count: 1, correct_count: 1, wrong_count: 0, blank_count: 0, study_seconds: 60 },
      { activity_date: '2026-11-29', subject_id: 'pediatrics', tests_count: 3, correct_count: 2, wrong_count: 1, blank_count: 0, study_seconds: 180 }
    ],
    daysLeft: 100,
    totalBank: 20,
    todayStr: '2026-11-29'
  });

  const consistencyDim = report.coreDimensions.find(d => d.id === 'dim_consistency');
  assert.equal(consistencyDim.rawValue, 3);
  assert.equal(consistencyDim.value, Math.round((3 / 7) * 100));
});
