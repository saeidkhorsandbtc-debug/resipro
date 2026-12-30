const test = require('node:test');
const assert = require('node:assert/strict');
const importer = require('../public/question-importer');

const VALID_SUBJECTS = new Set(importer.SUBJECT_CATALOG.map((s) => s.id));

test('parseJsonQuestionsText strips UTF-8 BOM, markdown fences, trailing commas, and unwraps objects', () => {
  const bomTemplate = '\uFEFF[{"subjectId":"internal","stem":"سوال نمونه قلب و عروق؟","options":["الف","ب","ج","د"],"correctIndex":0,}]';
  const parsed = importer.parseJsonQuestionsText(bomTemplate);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.items.length, 1);
  assert.ok(parsed.notices.length >= 2);

  const wrapped = '```json\n{"questions":[{"subjectId":"surgery","stem":"سوال جراحی نمونه؟","options":["1","2","3","4"],"correctIndex":1}]}\n```';
  const parsedWrapped = importer.parseJsonQuestionsText(wrapped);
  assert.equal(parsedWrapped.ok, true);
  assert.equal(parsedWrapped.items.length, 1);
});

test('analyzeQuestionsBatch normalizes Persian subject names, Persian digits, letters, flat options, and string booleans', () => {
  const batch = importer.analyzeQuestionsBatch([
    {
      subject: 'داخلی',
      question: 'بیمار با درد قفسه سینه و ST elevation مراجعه کرده است. اقدام اول؟',
      opt0: 'آسپرین + ECG',
      opt1: 'ترخیص بیمار',
      opt2: 'تجویز دیورتیک',
      opt3: 'آنتی‌بیوتیک',
      answer: 'الف',
      difficulty: 'سخت',
      isVip: 'false',
      cycle54Tag: 'true'
    },
    {
      subjectId: 'OB/GYN',
      stem: 'شایع‌ترین علت خونریزی پس از زایمان در ۲۴ ساعت اول کدام است؟',
      options: ['آتونی رحم', 'پارگی سرویکس', 'باقی‌ماندن جفت', 'اختلال انعقادی'],
      correctIndex: '۰',
      isVip: '0'
    }
  ], { validSubjectIds: VALID_SUBJECTS });

  assert.equal(batch.summary.ready, 2);
  assert.equal(batch.summary.invalid, 0);
  assert.equal(batch.validQuestions[0].question.subjectId, 'internal');
  assert.equal(batch.validQuestions[0].question.correctIndex, 0);
  assert.equal(batch.validQuestions[0].question.difficulty, 'hard');
  assert.equal(batch.validQuestions[0].question.isVip, false);
  assert.equal(batch.validQuestions[0].question.cycle54Tag, true);
  assert.equal(batch.validQuestions[1].question.subjectId, 'obgyn');
  assert.equal(batch.validQuestions[1].question.correctIndex, 0);
  assert.equal(batch.validQuestions[1].question.isVip, false);
});

test('analyzeQuestionsBatch auto-detects 1-based answer keys (1..4) and flags in-file duplicates and exact errors', () => {
  const batch = importer.analyzeQuestionsBatch([
    {
      subjectId: 'pediatrics',
      stem: 'درمان انتخابی استرپتوکوک گروه A فارنژیت در کودک سالم چیست؟',
      options: ['آموکسی‌سیلین', 'ونکومایسین', 'داکسی‌سایکلین', 'سیپروفلوکساسین'],
      correctIndex: 1
    },
    {
      subjectId: 'pediatrics',
      stem: 'کدام واکسن در بدو تولد تزریق می‌شود و جزو برنامه کشوری است؟',
      options: ['MMR', 'DTaP', 'پنوموکوک', 'BCG و هپاتیت B'],
      correctIndex: 4
    },
    {
      subjectId: 'pediatrics',
      stem: 'درمان انتخابی استرپتوکوک گروه A فارنژیت در کودک سالم چیست؟',
      options: ['آموکسی‌سیلین', 'ونکومایسین', 'داکسی‌سایکلین', 'سیپروفلوکساسین'],
      correctIndex: 1
    },
    {
      subjectId: 'unknown_course',
      stem: 'سوال دارای خطا در کد درس و کلید خالی',
      options: ['الف', 'ب', '', 'د'],
      correctIndex: null
    }
  ], { validSubjectIds: VALID_SUBJECTS });

  assert.equal(batch.autoDetectedOneBased, true);
  assert.equal(batch.effectiveIndexBase, '1');
  assert.equal(batch.summary.ready, 2);
  assert.equal(batch.summary.duplicatesInFile, 1);
  assert.equal(batch.summary.invalid, 1);
  assert.equal(batch.validQuestions[0].question.correctIndex, 0);
  assert.equal(batch.validQuestions[1].question.correctIndex, 3);
  assert.ok(batch.rows[3].errors.some((e) => e.includes('unknown_course')));
  assert.ok(batch.rows[3].errors.some((e) => e.includes('گزینه شماره 3')));
  assert.ok(batch.rows[3].errors.some((e) => e.includes('correctIndex')));
});

test('analyzeQuestionsBatch maps internal subspecialties and extracts structured explanation, taxonomy, exam_meta, and capsule pearl', () => {
  const batch = importer.analyzeQuestionsBatch([
    {
      subjectId: 'cardiology',
      exam_meta: { exam_type: 'دستیاری', year: 1404, booklet: 'A' },
      taxonomy: { specialty: 'قلب و عروق', topic: 'قلب و عروق', subtopic: 'تصویربرداری قلبی', difficulty: 'easy' },
      question_text: 'انجام MRI قلب با داشتن تمام موارد زیر مجاز است، بجز:',
      options: [
        { key: 1, text: 'دریچه فلزی قلبی' },
        { key: 2, text: 'سیم‌های استرنوتومی' },
        { key: 3, text: 'سیم‌های پیس‌میکر' },
        { key: 4, text: 'استنت‌های کرونر' }
      ],
      correct_options: [1],
      explanation: {
        summary: 'دریچه‌های فلزی قدیمی منع انجام MRI دارند.',
        distractors: {
          '1': 'صحیح است.',
          '2': 'ایمن است.',
          '3': 'پیس‌میکرهای جدید سازگار هستند.',
          '4': 'استنت‌های مدرن ایمن هستند.'
        },
        reference: "Braunwald's Heart Disease, 12th Ed"
      },
      capsule: {
        title: 'موارد منع MRI قلبی',
        high_yield_pearl: 'دریچه‌های فلزی قلبی قدیمی مهم‌ترین منع MRI هستند.'
      },
      correctIndex: 0
    },
    {
      subjectId: 'gastroenterology',
      question_text: 'شایع‌ترین علت خونریزی گوارشی فوقانی در بزرگسالان کدام است؟',
      options: ['زخم پپتیک', 'واریس مری', 'مالوری ویس', 'گاستریت'],
      correct_options: [1]
    },
    {
      subjectId: 'hematology',
      question_text: 'کدام یافته در کم‌خونی فقر آهن دیده می‌شود؟',
      options: ['کاهش فریتین', 'افزایش فریتین', 'کاهش TIBC', 'افزایش MCV'],
      correctIndex: 0
    },
    {
      subjectId: 'nephrology',
      question_text: 'شایع‌ترین علت سندرم نفروتیک در کودکان کدام است؟',
      options: ['Minimal Change Disease', 'FSGS', 'Membranous', 'IgA Nephropathy'],
      correctIndex: 0
    }
  ], { validSubjectIds: VALID_SUBJECTS });

  assert.equal(batch.summary.invalid, 0);
  assert.equal(batch.summary.ready, 4);
  batch.validQuestions.forEach(({ question }) => {
    assert.equal(question.subjectId, 'internal');
    assert.ok(!question.explanation.includes('[object Object]'));
  });

  const q1 = batch.validQuestions[0].question;
  assert.equal(q1.subtopic, 'قلب و عروق — تصویربرداری قلبی');
  assert.equal(q1.year, 'دستیاری 1404 (دفترچه A)');
  assert.equal(q1.difficulty, 'easy');
  assert.equal(q1.reference, "Braunwald's Heart Disease, 12th Ed");
  assert.ok(q1.explanation.includes('دریچه‌های فلزی قدیمی منع انجام MRI دارند.'));
  assert.ok(q1.explanation.includes('• گزینه الف: صحیح است.'));
  assert.equal(q1.trapNote, 'موارد منع MRI قلبی: دریچه‌های فلزی قلبی قدیمی مهم‌ترین منع MRI هستند.');

  // correct_options 1-based fallback without correctIndex
  assert.equal(batch.validQuestions[1].question.correctIndex, 0);
});

test('mixed correct_options (1-based) and correctIndex (0-based) batch keeps 0-based index detection', () => {
  const batch = importer.analyzeQuestionsBatch([
    {
      subjectId: 'internal',
      stem: 'سوال اول با آرایه یک‌مبنایی؟',
      options: ['الف', 'ب', 'ج', 'د'],
      correct_options: [4]
    },
    {
      subjectId: 'internal',
      stem: 'سوال دوم با ایندکس صفرمبنایی؟',
      options: ['الف', 'ب', 'ج', 'د'],
      correctIndex: 2
    }
  ], { validSubjectIds: VALID_SUBJECTS });
  assert.equal(batch.effectiveIndexBase, '0');
  assert.equal(batch.validQuestions[0].question.correctIndex, 3);
  assert.equal(batch.validQuestions[1].question.correctIndex, 2);
});

test('rejects unsafe imageUrl schemes, object/array stems, and catches Persian/Arabic duplicate stems', () => {
  const batch = importer.analyzeQuestionsBatch([
    {
      subjectId: 'internal',
      stem: 'بیمار با آسم و ویزینگ مراجعه کرده است. اقدام اول؟',
      options: ['الف', 'ب', 'ج', 'د'],
      correctIndex: 0,
      imageUrl: 'javascript:alert(1)'
    },
    {
      subjectId: 'internal',
      stem: 'بیمار با درد شکم حاد مراجعه کرده است. اقدام اول؟',
      options: ['الف', 'ب', 'ج', 'د'],
      correctIndex: 0,
      imageUrl: 'data:text/html,<script>alert(1)</script>'
    },
    {
      subjectId: 'internal',
      stem: { bad: 'object' },
      options: ['الف', 'ب', 'ج', 'د'],
      correctIndex: 0
    },
    {
      subjectId: 'internal',
      stem: 'آیا دوز ۲۵۰ میلی‌گرم مؤثر است؟',
      options: ['الف', 'ب', 'ج', 'د'],
      correctIndex: 1,
      imageUrl: '/assets/visuals/lineart-hero.jpg'
    },
    {
      subjectId: 'internal',
      stem: 'ايا دوز 250 ميليگرم مؤثر است؟',
      options: ['الف', 'ب', 'ج', 'د'],
      correctIndex: 1,
      imageUrl: 'https://example.com/xray.png'
    }
  ], { validSubjectIds: VALID_SUBJECTS });

  assert.equal(batch.rows[0].status, 'invalid');
  assert.ok(batch.rows[0].errors.some((e) => e.includes('imageUrl')));
  assert.equal(batch.rows[1].status, 'invalid');
  assert.ok(batch.rows[1].errors.some((e) => e.includes('imageUrl')));
  assert.equal(batch.rows[2].status, 'invalid');
  assert.ok(batch.rows[2].errors.some((e) => e.includes('stem')));
  assert.equal(batch.rows[3].status, 'valid');
  assert.equal(batch.rows[4].status, 'duplicate');
});

test('parseJsonQuestionsText reports line/column for invalid JSON and chunkQuestionsForUpload uses UTF-8 byte sizes', () => {
  const bad = importer.parseJsonQuestionsText('[\n  {"a": 1}\n  {"b": 2}\n]');
  assert.equal(bad.ok, false);
  assert.match(bad.error, /خط\s+3،\s*ستون\s+3/);

  const chunks = importer.chunkQuestionsForUpload([
    { text: 'ا'.repeat(100) },
    { text: '‌'.repeat(100) }
  ], { maxBytes: 250 });
  assert.equal(chunks.length, 2);
});


