const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseStepsFromInput,
  cleanStepLine,
  normalizeCodeKey,
  extractLeadingToken,
  getAttemptStrategyDescriptor,
  buildMnemonicPrompt,
  normalizeSuggestions,
  sanitizeAudioMimeType,
  stripAudioDataUrlPrefix,
  transcribeAudioToSteps
} = require('./mnemonic-engine');

test('parseStepsFromInput strips Persian/English numbering and bullets while preserving order', () => {
  const raw = [
    '۱. شستن دست',
    '۲) پوشیدن گان',
    '3- گذاشتن کلاه',
    '• پوشیدن ماسک',
    '  ',
    '- محافظ صورت یا عینک',
    '6. پوشیدن دستکش'
  ].join('\n');

  const steps = parseStepsFromInput(raw);
  assert.deepEqual(steps, [
    'شستن دست',
    'پوشیدن گان',
    'گذاشتن کلاه',
    'پوشیدن ماسک',
    'محافظ صورت یا عینک',
    'پوشیدن دستکش'
  ]);
});

test('getAttemptStrategyDescriptor shifts strategy and raises temperature across retries', () => {
  const a1 = getAttemptStrategyDescriptor(1, 'hybrid', 'fa');
  const a2 = getAttemptStrategyDescriptor(2, 'hybrid', 'fa');
  const a3 = getAttemptStrategyDescriptor(3, 'hybrid', 'fa');

  assert.equal(a1.key, 'natural_acronym');
  assert.equal(a2.key, 'vivid_sentence');
  assert.equal(a3.key, 'phonetic_creative');
  assert.ok(a2.temperature >= 0.85 && a2.temperature <= 0.95);
  assert.ok(a3.temperature >= 0.9 && a3.temperature <= 0.95);
});

test('buildMnemonicPrompt injects strict blacklist history directive', () => {
  const history = ['شپگمپد', 'شاپرک'];
  const { prompt } = buildMnemonicPrompt({
    items: ['شستن دست', 'پوشیدن گان', 'گذاشتن کلاه'],
    language: 'fa',
    style: 'hybrid',
    tone: 'بالینی و فوریت‌ها',
    attemptIndex: 2,
    generatedHistory: history,
    count: 3
  });

  assert.ok(prompt.includes('CRITICAL: Strictly DO NOT repeat, reuse, or closely imitate any of these previously generated results:'));
  assert.ok(prompt.includes(JSON.stringify(history)));
});

test('normalizeSuggestions filters blacklisted codes and preserves exact step mapping order', () => {
  const items = ['شستن دست', 'پوشیدن گان', 'گذاشتن کلاه'];
  const rawPayload = {
    suggestions: [
      {
        code: 'شپگ',
        style: 'acronym',
        meaning: 'کد تکراری',
        mapping: [
          { token: 'ش', item: 'شستن دست' },
          { token: 'پ', item: 'پوشیدن گان' },
          { token: 'گ', item: 'گذاشتن کلاه' }
        ]
      },
      {
        code: 'شیر پاک گوارا',
        style: 'sentence',
        meaning: 'جمله یادآور روان',
        mapping: [
          { token: 'شیر', item: 'wrong text' },
          { token: 'پاک', item: 'پوشیدن گان' },
          { token: 'گوارا', item: 'گذاشتن کلاه' }
        ]
      }
    ]
  };

  const out = normalizeSuggestions(rawPayload, items, {
    language: 'fa',
    generatedHistory: ['شپگ']
  });

  assert.equal(out.length, 1);
  assert.equal(out[0].code, 'شیر پاک گوارا');
  assert.equal(out[0].style, 'sentence');
  assert.equal(out[0].mapping.length, 3);
  assert.deepEqual(
    out[0].mapping.map((m) => m.item),
    items
  );
  assert.equal(normalizeCodeKey('شـپـگ'), 'شپگ');
  assert.equal(normalizeCodeKey('شَپِگْ۱۲'), 'شپگ12');
});

test('normalizeSuggestions reconstructs full mapping from compact tokens[] array and buildMnemonicPrompt includes customHook', () => {
  const items = ['شستن دست', 'پوشیدن گان', 'گذاشتن کلاه'];
  const rawCompact = {
    suggestions: [
      {
        code: 'شیر گان کلاه',
        style: 'phrase',
        meaning: 'تصویر شیر با گان و کلاه جراحی',
        tokens: ['شیر', 'گان', 'کلاه']
      }
    ]
  };
  const out = normalizeSuggestions(rawCompact, items, { language: 'fa' });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].mapping, [
    { token: 'شیر', item: 'شستن دست' },
    { token: 'گان', item: 'پوشیدن گان' },
    { token: 'کلاه', item: 'گذاشتن کلاه' }
  ]);

  const { prompt } = buildMnemonicPrompt({
    items,
    language: 'fa',
    tone: 'طنز بخش بیمارستانی',
    customHook: 'کشیک شب'
  });
  assert.ok(prompt.includes('کشیک شب'));
  assert.ok(prompt.includes('طنز بخش بیمارستانی'));
});

test('cleanStepLine preserves clinical dosages and quantities while stripping numbered prefixes', () => {
  assert.equal(cleanStepLine('2.5 mg epinephrine'), '2.5 mg epinephrine');
  assert.equal(cleanStepLine('30 compressions'), '30 compressions');
  assert.equal(cleanStepLine('100 mg aspirin'), '100 mg aspirin');
  assert.equal(cleanStepLine('1. First step'), 'First step');
  assert.equal(cleanStepLine('2) 2.5 mg epinephrine'), '2.5 mg epinephrine');
  assert.equal(cleanStepLine('- 30 compressions'), '30 compressions');
});

test('stripAudioDataUrlPrefix strips codecs parameter and transcribeAudioToSteps rejects manual mode', async () => {
  const payload = 'AAAA'.repeat(40);
  assert.equal(stripAudioDataUrlPrefix(`data:audio/webm;codecs=opus;base64,${payload}`), payload);
  assert.equal(stripAudioDataUrlPrefix(`data:audio/mp4;base64,${payload}`), payload);

  await assert.rejects(
    () => transcribeAudioToSteps({
      config: { mode: 'manual', customBaseUrl: 'https://api.openai.com/v1', customModel: 'gpt-4o-mini' },
      audioBase64: payload,
      mimeType: 'audio/webm'
    }),
    (err) => err && err.status === 501
  );
});

test('sanitizeAudioMimeType and transcribeAudioToSteps reject disallowed MIME types and invalid base64', async () => {
  assert.equal(sanitizeAudioMimeType('text/html'), null);
  assert.equal(sanitizeAudioMimeType('application/octet-stream'), null);
  assert.equal(sanitizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');

  const validLen = 'AAAA'.repeat(40);
  await assert.rejects(
    () => transcribeAudioToSteps({ config: { mode: 'auto' }, audioBase64: validLen, mimeType: 'text/html' }),
    (err) => err && err.status === 400
  );
  await assert.rejects(
    () => transcribeAudioToSteps({ config: { mode: 'auto' }, audioBase64: 'not*valid*base64!'.repeat(10), mimeType: 'audio/webm' }),
    (err) => err && err.status === 400
  );
});

test('acronym retry prompt stays consistent, English mode uses English rules, object tokens are ignored, and surrogate pairs stay intact', () => {
  const enRetry = buildMnemonicPrompt({ items: ['Alpha', 'Beta'], language: 'en', style: 'acronym', attemptIndex: 2 });
  assert.ok(enRetry.strategy.directive.includes('style="acronym"'));
  assert.ok(!/قوانین قطعی/.test(enRetry.systemInstruction));

  const out = normalizeSuggestions({
    suggestions: [{ code: 'AB', style: 'acronym', meaning: 'ok', tokens: [{ bad: true }, 'B'] }]
  }, ['Alpha', 'Beta'], { language: 'en' });
  assert.equal(out[0].mapping[0].token, 'A');
  assert.equal(out[0].mapping[1].token, 'B');
  assert.equal(extractLeadingToken('🔥 123', 'fa'), '🔥');
});

