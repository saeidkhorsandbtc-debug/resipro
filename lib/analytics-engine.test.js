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

test('summarizeDailyReport filters summary7d and timeline to real calendar windows', () => {
  const daily = summarizeDailyReport([
    { activity_date: '2026-01-10', subject_id: 'internal', tests_count: 10, correct_count: 8, wrong_count: 2, blank_count: 0, study_seconds: 600 },
    { activity_date: '2026-12-20', subject_id: 'internal', tests_count: 5, correct_count: 4, wrong_count: 1, blank_count: 0, study_seconds: 300 },
    { activity_date: '2026-12-25', subject_id: 'surgery', tests_count: 3, correct_count: 3, wrong_count: 0, blank_count: 0, study_seconds: 180 },
    { activity_date: new Date('2026-12-29T00:00:00Z'), subject_id: 'internal', tests_count: 2, correct_count: 1, wrong_count: 1, blank_count: 0, study_seconds: 120 }
  ], SUBJECTS, '2026-12-29');

  assert.equal(daily.today.date, '2026-12-29');
  assert.equal(daily.today.testsCount, 2);
  assert.equal(daily.summary7d.activeDays, 2); // 2026-12-25 and 2026-12-29 only
  assert.equal(daily.summary7d.totalTests, 5);
  assert.equal(daily.timeline.length, 3); // 2026-01-10 excluded from 14d window
});

test('buildStudyAssistantReport excludes blanks from answered, enforces 7d consistency, and keeps speedScore continuous', () => {
  const makeReport = (timeSec) => buildStudyAssistantReport({
    subjects: SUBJECTS,
    progressRows: [
      // Previously answered, now marked blank -> must count ONLY as blank, not answered
      { subject_id: 'internal', answered_at: '2026-12-28T10:00:00Z', is_correct: true, is_blank: true, is_doubtful: false, is_bookmarked: false, difficulty: 'medium', cycle54_tag: false, time_spent_sec: timeSec, fsrs_box: 1 },
      { subject_id: 'surgery', answered_at: '2026-12-28T10:05:00Z', is_correct: false, is_blank: false, is_doubtful: false, is_bookmarked: false, difficulty: 'medium', cycle54_tag: false, time_spent_sec: timeSec, fsrs_box: 1 }
    ],
    dailyRows: [
      { activity_date: '2026-10-01', subject_id: 'internal', tests_count: 5, study_seconds: 300 },
      { activity_date: '2026-10-02', subject_id: 'internal', tests_count: 5, study_seconds: 300 },
      { activity_date: '2026-12-28', subject_id: 'surgery', tests_count: 1, study_seconds: 60 }
    ],
    todayStr: '2026-12-29',
    totalBank: 10
  });

  const at60 = makeReport(60);
  const at61 = makeReport(61);
  const atBad = makeReport('abc');

  assert.equal(at60.overview.totalAnswered, 1);
  assert.equal(at60.overview.blankCount, 1);
  assert.equal(at60.overview.correctCount, 0);
  assert.equal(at60.overview.wrongCount, 1);
  assert.equal(at60.coreDimensions.find(d => d.id === 'dim_blank').value, 50);
  assert.equal(at60.coreDimensions.find(d => d.id === 'dim_consistency').rawValue, 1);

  const speed60 = at60.coreDimensions.find(d => d.id === 'dim_speed').value;
  const speed61 = at61.coreDimensions.find(d => d.id === 'dim_speed').value;
  assert.ok(speed60 >= speed61);
  assert.equal(speed60, 100);
  assert.equal(speed61, 99);
  assert.equal(Number.isNaN(atBad.overview.avgTimeSec), false);
});

test('splitExplanationSegments preserves medical abbreviations and numbered lists', () => {
  const txt = 'Dr. Smith recommends e.g. aspirin vs. placebo in Ch. 274. Next step is PCI.';
  const segs = splitExplanationSegments(txt);
  assert.equal(segs.length, 2);
  assert.ok(segs[0].includes('Dr. Smith'));
  assert.ok(segs[0].includes('e.g. aspirin'));
  assert.equal(segs[1], 'Next step is PCI.');
});

test('toggleExplanationHighlight rejects invalid indices and normalizeExplanationHighlights preserves colored objects', () => {
  const base = normalizeExplanationHighlights([{ index: 1, color: 'rose' }, 1]);
  assert.deepEqual(base, [{ index: 1, color: 'rose' }]);
  assert.deepEqual(toggleExplanationHighlight(base, -1, 'sky'), base);
  assert.deepEqual(toggleExplanationHighlight(base, 1.5, 'sky'), base);
  assert.deepEqual(toggleExplanationHighlight(base, NaN, 'sky'), base);
  assert.deepEqual(toggleExplanationHighlight(base, 250, 'sky'), base);
});

test('summarizeDailyReport merges duplicate subject rows, sanitizes bad counts, and avoids over-rounding totalMinutes7d', () => {
  const daily = summarizeDailyReport([
    { activity_date: '2026-12-29', subject_id: 'internal', tests_count: 2, correct_count: 2, wrong_count: 0, blank_count: 0, study_seconds: 10 },
    { activity_date: '2026-12-29', subject_id: 'internal', tests_count: 3, correct_count: 1, wrong_count: 2, blank_count: 0, study_seconds: 15 },
    { activity_date: '2026-12-28', subject_id: 'surgery', tests_count: -5, correct_count: 'bad', wrong_count: 0, blank_count: 0, study_seconds: 10 }
  ], SUBJECTS, '2026-12-29');

  assert.equal(daily.today.subjects.length, 1);
  assert.equal(daily.today.subjects[0].testsCount, 5);
  assert.equal(daily.today.subjects[0].correctCount, 3);
  assert.equal(daily.today.subjects[0].accuracy, 60);
  // 10 + 15 + 10 = 35s -> 1 minute total (not 2)
  assert.equal(daily.summary7d.totalMinutes, 1);
});

test('buildStudyAssistantReport uses blank denominator in score600, answered doubtful count, snake_case cycle54_new, and empty subjects safely', () => {
  const report = buildStudyAssistantReport({
    subjects: [
      { id: 's1', name: 'درس یک', weight: 10, cycle54_new: true, availableQuestions: 5 },
      { id: 's2', name: 'درس دو', weight: 10, cycle54_new: false, availableQuestions: 5 }
    ],
    progressRows: [
      { subject_id: 's1', answered_at: '2026-12-29T10:00:00Z', is_correct: true, is_blank: false, is_doubtful: false, time_spent_sec: 40 },
      { subject_id: 's1', answered_at: null, is_correct: null, is_blank: true, is_doubtful: true, time_spent_sec: 0 },
      { subject_id: 's2', answered_at: '2026-12-29T10:01:00Z', is_correct: null, is_blank: false, is_doubtful: true, time_spent_sec: 30 }
    ],
    todayStr: '2026-12-29'
  });

  // Only 1 valid boolean answered row (s1 correct) + 1 blank -> rawPct = 3/6 = 0.5 -> 300/600
  assert.equal(report.overview.totalAnswered, 1);
  assert.equal(report.overview.estimatedScore600, 300);
  // Unanswered/null-correct doubtful rows must NOT lower confidenceScore
  assert.equal(report.coreDimensions.find(d => d.id === 'dim_confidence').value, 100);
  const sub1 = report.subjectDimensions.find(d => d.subjectId === 's1');
  const sub2 = report.subjectDimensions.find(d => d.subjectId === 's2');
  // s1 has 100% mastery + cycle54_new (+40) = 40; s2 has 0% mastery = 1000
  assert.equal(sub1.priorityScore, 40);
  assert.equal(sub2.priorityScore, 1000);

  const equalMastery = buildStudyAssistantReport({
    subjects: [
      { id: 'a', name: 'الف', weight: 10, cycle54_new: true },
      { id: 'b', name: 'ب', weight: 10, cycle54_new: false }
    ],
    progressRows: [],
    todayStr: '2026-12-29'
  });
  assert.equal(equalMastery.subjectDimensions[0].priorityScore - equalMastery.subjectDimensions[1].priorityScore, 40);

  const empty = buildStudyAssistantReport({ subjects: [], progressRows: [], dailyRows: [], todayStr: '2026-12-29' });
  assert.equal(empty.roadmap.every(day => day.subjectId === 'all'), true);
});
