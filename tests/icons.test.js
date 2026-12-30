const test = require('node:test');
const assert = require('node:assert/strict');
const MedIcons = require('../public/icons.js');

const REQUIRED_UI_ICONS = [
  'brand-ecg', 'home', 'lessons', 'quiz', 'analytics', 'profile',
  'capsules', 'mindmaps', 'builder', 'stages', 'review-boxes',
  'assistant', 'daily-report', 'bookmarks', 'exam-sim', 'cycle54',
  'ddx', 'fsrs', 'bolt', 'shuffle', 'streak', 'admin', 'search',
  'play', 'crown', 'theme-light', 'theme-paper', 'theme-dark',
  'focus', 'focus-exit', 'download', 'review-wrong', 'review-blank',
  'review-hard', 'specialties', 'mnemonic'
];

const EXPECTED_17_SUBJECTS = [
  'internal', 'pediatrics', 'surgery', 'obgyn', 'infectious',
  'pathology', 'neurology', 'orthopedics', 'psychiatry', 'radiology',
  'urology', 'ophthalmology', 'ent', 'dermatology', 'pharmacology',
  'biostats', 'ethics'
];

test('All sidebar, dashboard, and utility medical line-art icons exist and render accessible SVGs', () => {
  for (const key of REQUIRED_UI_ICONS) {
    assert.ok(MedIcons.ICON_PATHS[key], `Missing UI icon path for "${key}"`);
    const svg = MedIcons.medIcon(key, { size: 22 });
    assert.match(svg, /^<svg\s[^>]*viewBox="0 0 24 24"[^>]*aria-hidden="true"/, `Invalid SVG wrapper for "${key}"`);
    assert.match(svg, /<\/svg>$/, `Unclosed SVG for "${key}"`);
  }
});

test('All 17 residency exam specialties have dedicated medical line-art SVGs and valid clinical tones', () => {
  const validTones = new Set(['accent', 'emerald', 'amber', 'rose', 'violet']);
  assert.equal(MedIcons.SUBJECT_IDS.length, 17);
  for (const subId of EXPECTED_17_SUBJECTS) {
    assert.ok(MedIcons.ICON_PATHS[`sub-${subId}`], `Missing specialty icon for "${subId}"`);
    const svg = MedIcons.subjectIcon(subId, { size: 21 });
    assert.match(svg, /class="med-ico ico-anim-subject"/, `Missing animation class for specialty "${subId}"`);
    assert.ok(validTones.has(MedIcons.subjectTone(subId)), `Unexpected clinical tone for "${subId}"`);
  }
});

test('medIcon gracefully falls back for unknown keys without throwing', () => {
  const svg = MedIcons.medIcon('nonexistent_icon_xyz');
  assert.match(svg, /^<svg\s[^>]*viewBox="0 0 24 24"/);
  assert.ok(svg.includes('ico-stroke'));
});
