const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { query, withTransaction } = require('./pool');
const {
  computeStemHash,
  DEFAULT_META,
  SUBJECTS,
  PLANS,
  LESSONS,
  QUESTIONS,
  DEFAULT_COUPONS
} = require('../data/seed');
const {
  createSyllabusIndex,
  autoTagRecordClosedSet
} = require('../public/syllabus-engine');

const SYLLABUS_FILE_PATH = path.resolve(__dirname, '..', 'public', 'assets', 'syllabus', 'syllabus_cycle54.json');
let _cachedSyllabusIndex = null;

function getServerSyllabusIndex() {
  if (!_cachedSyllabusIndex) {
    const raw = JSON.parse(fs.readFileSync(SYLLABUS_FILE_PATH, 'utf8'));
    _cachedSyllabusIndex = createSyllabusIndex(raw);
  }
  return _cachedSyllabusIndex;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subjects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  en TEXT,
  exam_count INT NOT NULL DEFAULT 6,
  weight REAL NOT NULL DEFAULT 3.0,
  ref TEXT,
  cycle54_new BOOLEAN NOT NULL DEFAULT FALSE,
  color TEXT,
  gradient TEXT,
  icon TEXT,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT,
  days INT NOT NULL,
  price INT NOT NULL,
  old_price INT,
  badge TEXT,
  popular BOOLEAN NOT NULL DEFAULT FALSE,
  features JSONB NOT NULL DEFAULT '[]'::jsonb,
  sort_order INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  vip_until TIMESTAMPTZ,
  streak INT NOT NULL DEFAULT 1,
  last_active_date TEXT,
  xp INT NOT NULL DEFAULT 0,
  token_version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS lessons (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  subtopic TEXT NOT NULL DEFAULT 'عمومی',
  title TEXT NOT NULL,
  read_minutes INT NOT NULL DEFAULT 5,
  cycle54_update BOOLEAN NOT NULL DEFAULT FALSE,
  is_vip BOOLEAN NOT NULL DEFAULT FALSE,
  reference TEXT DEFAULT '',
  summary TEXT DEFAULT '',
  first_step TEXT DEFAULT '',
  best_treatment TEXT DEFAULT '',
  pearls JSONB NOT NULL DEFAULT '[]'::jsonb,
  trap TEXT DEFAULT '',
  ddx_table JSONB,
  linked_question_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lessons_subject ON lessons(subject_id);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  subtopic TEXT NOT NULL DEFAULT 'عمومی',
  year TEXT NOT NULL DEFAULT 'تالیفی دوره ۵۴',
  difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  is_vip BOOLEAN NOT NULL DEFAULT FALSE,
  cycle54_tag BOOLEAN NOT NULL DEFAULT FALSE,
  reference TEXT DEFAULT '',
  stem TEXT NOT NULL,
  stem_hash TEXT UNIQUE NOT NULL,
  options JSONB NOT NULL,
  correct_index SMALLINT NOT NULL CHECK (correct_index BETWEEN 0 AND 3),
  explanation TEXT DEFAULT '',
  trap_note TEXT DEFAULT '',
  image_url TEXT,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'draft')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_questions_subject_status ON questions(subject_id, status);
CREATE INDEX IF NOT EXISTS idx_questions_cycle54 ON questions(cycle54_tag, status);
CREATE INDEX IF NOT EXISTS idx_questions_subtopic ON questions(subject_id, subtopic);
CREATE INDEX IF NOT EXISTS idx_questions_created ON questions(created_at DESC);

CREATE TABLE IF NOT EXISTS user_question_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  selected_index SMALLINT,
  is_correct BOOLEAN,
  is_blank BOOLEAN NOT NULL DEFAULT FALSE,
  time_spent_sec INT NOT NULL DEFAULT 0,
  answered_at TIMESTAMPTZ,
  is_bookmarked BOOLEAN NOT NULL DEFAULT FALSE,
  is_doubtful BOOLEAN NOT NULL DEFAULT FALSE,
  personal_note TEXT NOT NULL DEFAULT '',
  explanation_highlights JSONB NOT NULL DEFAULT '[]'::jsonb,
  fsrs_box SMALLINT NOT NULL DEFAULT 0,
  fsrs_reps INT NOT NULL DEFAULT 0,
  fsrs_lapses INT NOT NULL DEFAULT 0,
  next_review_at TIMESTAMPTZ,
  last_reviewed_at TIMESTAMPTZ,
  xp_awarded BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (user_id, question_id)
);
ALTER TABLE user_question_progress ADD COLUMN IF NOT EXISTS is_blank BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE user_question_progress ADD COLUMN IF NOT EXISTS personal_note TEXT NOT NULL DEFAULT '';
ALTER TABLE user_question_progress ADD COLUMN IF NOT EXISTS explanation_highlights JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS idx_uqp_user_review ON user_question_progress(user_id, next_review_at);
CREATE INDEX IF NOT EXISTS idx_uqp_user_flags ON user_question_progress(user_id, is_correct, is_doubtful, is_bookmarked);

CREATE TABLE IF NOT EXISTS user_daily_activity (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity_date TEXT NOT NULL,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  tests_count INT NOT NULL DEFAULT 0,
  correct_count INT NOT NULL DEFAULT 0,
  wrong_count INT NOT NULL DEFAULT 0,
  blank_count INT NOT NULL DEFAULT 0,
  study_seconds INT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, activity_date, subject_id)
);
CREATE INDEX IF NOT EXISTS idx_uda_user_date ON user_daily_activity(user_id, activity_date DESC);

CREATE TABLE IF NOT EXISTS user_stage_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track TEXT NOT NULL CHECK (track IN ('residency', 'preintern')),
  stage_number INT NOT NULL,
  score600 INT NOT NULL DEFAULT 0,
  pct INT NOT NULL DEFAULT 0,
  correct_count INT NOT NULL DEFAULT 0,
  wrong_count INT NOT NULL DEFAULT 0,
  blank_count INT NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_usa_user_track ON user_stage_attempts(user_id, track, stage_number);

CREATE TABLE IF NOT EXISTS user_lesson_highlights (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  highlights JSONB NOT NULL DEFAULT '[]'::jsonb,
  PRIMARY KEY (user_id, lesson_id)
);

CREATE TABLE IF NOT EXISTS admin_codes (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  max_uses INT NOT NULL DEFAULT 1,
  used_count INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Note: updated_at columns across tables are explicitly set by application SQL writes.
CREATE TABLE IF NOT EXISTS coupons (
  code TEXT PRIMARY KEY,
  percent INT NOT NULL CHECK (percent BETWEEN 1 AND 100),
  label TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  max_uses INT,
  used_count INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ,
  per_user_limit INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS max_uses INT;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS used_count INT NOT NULL DEFAULT 0;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS per_user_limit INT;

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name TEXT,
  user_phone TEXT,
  plan_id TEXT,
  plan_title TEXT,
  days INT NOT NULL,
  original_price INT NOT NULL,
  discount_percent INT NOT NULL DEFAULT 0,
  coupon_code TEXT,
  amount_toman INT NOT NULL,
  gateway TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  track_id TEXT,
  authority TEXT,
  ref_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_payments_created ON payments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);

CREATE TABLE IF NOT EXISTS user_ai_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_date TEXT NOT NULL,
  generations_count INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, usage_date)
);

CREATE TABLE IF NOT EXISTS study_capsules (
  id TEXT PRIMARY KEY,
  concept_id TEXT UNIQUE NOT NULL,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  micro_topic TEXT NOT NULL DEFAULT 'عمومی',
  title TEXT NOT NULL,
  reference TEXT DEFAULT '',
  cycle54_chapter TEXT DEFAULT '',
  duration_min INT NOT NULL DEFAULT 4,
  summary TEXT DEFAULT '',
  initial_test TEXT,
  gold_standard TEXT,
  first_line_therapy TEXT,
  contraindications JSONB NOT NULL DEFAULT '[]'::jsonb,
  iran_guideline_notes TEXT,
  key_table JSONB,
  takeaways JSONB NOT NULL DEFAULT '[]'::jsonb,
  clinical_traps JSONB NOT NULL DEFAULT '[]'::jsonb,
  linked_question_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_capsule_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_study_capsules_subject ON study_capsules(subject_id);
CREATE INDEX IF NOT EXISTS idx_study_capsules_concept ON study_capsules(concept_id);

-- ================= Cycle 54 Taxonomy Schema Extensions (Non-Destructive) =================
ALTER TABLE questions ADD COLUMN IF NOT EXISTS concept_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS mapping_confidence REAL NOT NULL DEFAULT 0;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'unmapped';
CREATE INDEX IF NOT EXISTS idx_questions_review_status ON questions(review_status);
CREATE INDEX IF NOT EXISTS idx_questions_concept_ids_gin ON questions USING GIN (concept_ids);

ALTER TABLE lessons ADD COLUMN IF NOT EXISTS concept_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE lessons ADD COLUMN IF NOT EXISTS mapping_confidence REAL NOT NULL DEFAULT 0;
ALTER TABLE lessons ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'unmapped';
CREATE INDEX IF NOT EXISTS idx_lessons_concept_ids_gin ON lessons USING GIN (concept_ids);

ALTER TABLE study_capsules ADD COLUMN IF NOT EXISTS concept_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE study_capsules ADD COLUMN IF NOT EXISTS mapping_confidence REAL NOT NULL DEFAULT 0;
ALTER TABLE study_capsules ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'unmapped';
CREATE INDEX IF NOT EXISTS idx_capsules_concept_ids_gin ON study_capsules USING GIN (concept_ids);

CREATE TABLE IF NOT EXISTS user_concept_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  correct_count INT NOT NULL DEFAULT 0,
  mastery_pct SMALLINT NOT NULL DEFAULT 0,
  last_practiced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, concept_id)
);
CREATE INDEX IF NOT EXISTS idx_ucp_user ON user_concept_progress(user_id);
CREATE INDEX IF NOT EXISTS idx_ucp_concept ON user_concept_progress(concept_id);

-- ================= Hardening Indexes & CHECK Constraints (Idempotent) =================
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_track_id_unique ON payments(track_id) WHERE track_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_authority_unique ON payments(authority) WHERE authority IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_plans_positive_days') THEN
    ALTER TABLE plans ADD CONSTRAINT chk_plans_positive_days CHECK (days > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_plans_nonneg_price') THEN
    ALTER TABLE plans ADD CONSTRAINT chk_plans_nonneg_price CHECK (price >= 0 AND (old_price IS NULL OR old_price >= 0)) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_questions_options_len4') THEN
    ALTER TABLE questions ADD CONSTRAINT chk_questions_options_len4 CHECK (jsonb_typeof(options) = 'array' AND jsonb_array_length(options) = 4) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_questions_mapping_conf') THEN
    ALTER TABLE questions ADD CONSTRAINT chk_questions_mapping_conf CHECK (mapping_confidence BETWEEN 0 AND 1) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_questions_review_status') THEN
    ALTER TABLE questions ADD CONSTRAINT chk_questions_review_status CHECK (review_status IN ('unmapped', 'pending_review', 'verified')) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_lessons_mapping_conf') THEN
    ALTER TABLE lessons ADD CONSTRAINT chk_lessons_mapping_conf CHECK (mapping_confidence BETWEEN 0 AND 1) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_lessons_review_status') THEN
    ALTER TABLE lessons ADD CONSTRAINT chk_lessons_review_status CHECK (review_status IN ('unmapped', 'pending_review', 'verified')) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_capsules_mapping_conf') THEN
    ALTER TABLE study_capsules ADD CONSTRAINT chk_capsules_mapping_conf CHECK (mapping_confidence BETWEEN 0 AND 1) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_capsules_review_status') THEN
    ALTER TABLE study_capsules ADD CONSTRAINT chk_capsules_review_status CHECK (review_status IN ('unmapped', 'pending_review', 'verified')) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_uqp_selected_index') THEN
    ALTER TABLE user_question_progress ADD CONSTRAINT chk_uqp_selected_index CHECK (selected_index IS NULL OR selected_index BETWEEN 0 AND 3) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_uqp_nonneg_counters') THEN
    ALTER TABLE user_question_progress ADD CONSTRAINT chk_uqp_nonneg_counters CHECK (time_spent_sec >= 0 AND fsrs_box >= 0 AND fsrs_reps >= 0 AND fsrs_lapses >= 0) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_usa_ranges') THEN
    ALTER TABLE user_stage_attempts ADD CONSTRAINT chk_usa_ranges CHECK (stage_number >= 1 AND pct BETWEEN 0 AND 100 AND score600 >= 0 AND correct_count >= 0 AND wrong_count >= 0 AND blank_count >= 0) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_ucp_ranges') THEN
    ALTER TABLE user_concept_progress ADD CONSTRAINT chk_ucp_ranges CHECK (attempts >= 0 AND correct_count >= 0 AND mastery_pct BETWEEN 0 AND 100) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_admin_codes_uses') THEN
    ALTER TABLE admin_codes ADD CONSTRAINT chk_admin_codes_uses CHECK (max_uses >= 0 AND used_count >= 0) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_coupons_uses') THEN
    ALTER TABLE coupons ADD CONSTRAINT chk_coupons_uses CHECK (used_count >= 0 AND (max_uses IS NULL OR max_uses >= 0) AND (per_user_limit IS NULL OR per_user_limit >= 1)) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payments_amounts') THEN
    ALTER TABLE payments ADD CONSTRAINT chk_payments_amounts CHECK (days > 0 AND original_price >= 0 AND amount_toman >= 0 AND discount_percent BETWEEN 0 AND 100) NOT VALID;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_admin_codes_code_upper_unique') THEN
    BEGIN
      CREATE UNIQUE INDEX idx_admin_codes_code_upper_unique ON admin_codes (UPPER(code));
    EXCEPTION WHEN unique_violation THEN
      RAISE NOTICE 'Skipped idx_admin_codes_code_upper_unique due to existing mixed-case duplicate codes';
    END;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_coupons_code_upper_unique') THEN
    BEGIN
      CREATE UNIQUE INDEX idx_coupons_code_upper_unique ON coupons (UPPER(code));
    EXCEPTION WHEN unique_violation THEN
      RAISE NOTICE 'Skipped idx_coupons_code_upper_unique due to existing mixed-case duplicate codes';
    END;
  END IF;
END $$;
`;

function getTehranDateString() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date());
}

async function initDatabase() {
  // Precompute optional password hashes asynchronously outside the DB transaction
  const adminPhone = String(process.env.ADMIN_PHONES || '').split(',')[0].trim();
  const adminPass = String(process.env.ADMIN_DEFAULT_PASSWORD || '').trim();
  const adminHashPromise = adminPhone && adminPass ? bcrypt.hash(adminPass, 10) : null;

  const enableDemo = String(process.env.ENABLE_DEMO_ACCOUNTS || '').trim().toLowerCase() === 'true';
  const demoPass = String(process.env.DEMO_USER_PASSWORD || '').trim();
  const demoHashPromise = enableDemo && demoPass ? bcrypt.hash(demoPass, 10) : null;

  const [adminHash, demoHash] = await Promise.all([
    adminHashPromise || Promise.resolve(null),
    demoHashPromise || Promise.resolve(null)
  ]);

  await withTransaction(async (client) => {
    await client.query(SCHEMA_SQL);

    // 1. Meta (idempotent)
    await client.query(
      `INSERT INTO app_meta (key, value) VALUES ('main', $1::jsonb) ON CONFLICT (key) DO NOTHING`,
      [JSON.stringify(DEFAULT_META)]
    );

    // 2. Subjects
    for (let i = 0; i < SUBJECTS.length; i++) {
      const s = SUBJECTS[i];
      await client.query(
        `INSERT INTO subjects (id, name, en, exam_count, weight, ref, cycle54_new, color, gradient, icon, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           name=EXCLUDED.name, en=EXCLUDED.en, exam_count=EXCLUDED.exam_count, weight=EXCLUDED.weight,
           ref=EXCLUDED.ref, cycle54_new=EXCLUDED.cycle54_new, color=EXCLUDED.color,
           gradient=EXCLUDED.gradient, icon=EXCLUDED.icon, sort_order=EXCLUDED.sort_order`,
        [s.id, s.name, s.en, s.count, s.weight, s.ref, s.cycle54New, s.color, s.gradient, s.icon, i]
      );
    }

    // 3. Plans
    for (let i = 0; i < PLANS.length; i++) {
      const p = PLANS[i];
      await client.query(
        `INSERT INTO plans (id, title, subtitle, days, price, old_price, badge, popular, features, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)
         ON CONFLICT (id) DO NOTHING`,
        [p.id, p.title, p.subtitle, p.days, p.price, p.oldPrice, p.badge, p.popular, JSON.stringify(p.features), i]
      );
    }

    // 4. Initial Lessons (only on first bootstrap; never re-seed after admin intentionally empties table)
    const { rows: lessonSeedFlagRows } = await client.query(`SELECT value FROM app_meta WHERE key = 'lessons_seeded'`);
    const { rows: lessonCountRows } = await client.query('SELECT COUNT(*)::int AS cnt FROM lessons');
    if (lessonSeedFlagRows.length === 0 && lessonCountRows[0].cnt === 0) {
      for (const l of LESSONS) {
        await client.query(
          `INSERT INTO lessons (id, subject_id, subtopic, title, read_minutes, cycle54_update, is_vip, reference, summary, first_step, best_treatment, pearls, trap, ddx_table, linked_question_ids)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14::jsonb,$15::jsonb)
           ON CONFLICT (id) DO NOTHING`,
          [
            l.id, l.subjectId, l.subtopic, l.title, l.readMinutes || 5, Boolean(l.cycle54Update),
            Boolean(l.isVip), l.reference || '', l.summary || '', l.firstStep || '', l.bestTreatment || '',
            JSON.stringify(l.pearls || []), l.trap || '', l.ddxTable ? JSON.stringify(l.ddxTable) : null,
            JSON.stringify(l.linkedQuestionIds || [])
          ]
        );
      }
      await client.query(
        `INSERT INTO app_meta (key, value) VALUES ('lessons_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
      );
    } else if (lessonSeedFlagRows.length === 0 && lessonCountRows[0].cnt > 0) {
      await client.query(
        `INSERT INTO app_meta (key, value) VALUES ('lessons_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
      );
    }

    // 5. Initial Questions (only on first bootstrap; never re-seed after admin intentionally empties bank)
    const { rows: seedFlagRows } = await client.query(`SELECT value FROM app_meta WHERE key = 'questions_seeded'`);
    const { rows: qCountRows } = await client.query('SELECT COUNT(*)::int AS cnt FROM questions');
    if (seedFlagRows.length === 0 && qCountRows[0].cnt === 0) {
      for (const q of QUESTIONS) {
        const stemHash = computeStemHash(q.subjectId, q.stem);
        await client.query(
          `INSERT INTO questions (id, subject_id, subtopic, year, difficulty, is_vip, cycle54_tag, reference, stem, stem_hash, options, correct_index, explanation, trap_note, image_url, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,'published')
           ON CONFLICT DO NOTHING`,
          [
            q.id, q.subjectId, q.subtopic, q.year, q.difficulty, Boolean(q.isVip), Boolean(q.cycle54Tag),
            q.reference || '', q.stem, stemHash, JSON.stringify(q.options), q.correctIndex,
            q.explanation || '', q.trapNote || '', q.imageUrl || null
          ]
        );
      }
      await client.query(
        `INSERT INTO app_meta (key, value) VALUES ('questions_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
      );
    } else if (seedFlagRows.length === 0 && qCountRows[0].cnt > 0) {
      await client.query(
        `INSERT INTO app_meta (key, value) VALUES ('questions_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
      );
    }

    // 6. Seed Default Admin (only when both ADMIN_PHONES and ADMIN_DEFAULT_PASSWORD are explicitly configured via env)
    const { rows: adminCountRows } = await client.query(`SELECT COUNT(*)::int AS cnt FROM users WHERE role = 'admin'`);
    const today = getTehranDateString();
    if (adminCountRows[0].cnt === 0) {
      if (adminPhone && adminHash) {
        const insertRes = await client.query(
          `INSERT INTO users (id, name, phone, password_hash, role, vip_until, streak, last_active_date, xp)
           VALUES ('u-admin-1', 'مدیر سیستم', $1, $2, 'admin', NOW() + INTERVAL '365 days', 1, $3, 0)
           ON CONFLICT (phone) DO NOTHING`,
          [adminPhone, adminHash, today]
        );
        if (insertRes.rowCount === 0) {
          console.warn(`⚠️ Initial admin seed skipped: phone ${adminPhone} already exists in users table (not automatically promoted).`);
        }
      } else {
        console.warn('ℹ️ No initial admin account seeded. Set ADMIN_PHONES + ADMIN_DEFAULT_PASSWORD or ADMIN_MASTER_CODE in environment variables.');
      }
    }

    // 7. Optional Demo User (strictly opt-in via ENABLE_DEMO_ACCOUNTS=true and DEMO_USER_PASSWORD)
    if (demoHash) {
      await client.query(
        `INSERT INTO users (id, name, phone, password_hash, role, vip_until, streak, last_active_date, xp)
         VALUES ('u-demo-1', 'دکتر سارا احمدی (تست)', '09121111111', $1, 'user', NULL, 3, $2, 120)
         ON CONFLICT (phone) DO NOTHING`,
        [demoHash, today]
      );
    }

    // 8. Master Admin Code (strictly from ADMIN_MASTER_CODE env var; never hardcoded)
    const masterCode = String(process.env.ADMIN_MASTER_CODE || '').trim();
    if (masterCode) {
      await client.query(
        `INSERT INTO admin_codes (code, label, max_uses, used_count, active)
         VALUES ($1, 'کد مستر فعال‌سازی مدیریت', 50, 0, TRUE)
         ON CONFLICT (code) DO NOTHING`,
        [masterCode]
      );
    }

    // 9. Default Coupons (only on first bootstrap; never re-seed after admin intentionally empties table)
    const { rows: couponSeedFlagRows } = await client.query(`SELECT value FROM app_meta WHERE key = 'coupons_seeded'`);
    const { rows: couponCnt } = await client.query('SELECT COUNT(*)::int AS cnt FROM coupons');
    if (couponSeedFlagRows.length === 0 && couponCnt[0].cnt === 0) {
      for (const c of DEFAULT_COUPONS) {
        await client.query(
          `INSERT INTO coupons (code, percent, label, active) VALUES ($1,$2,$3,TRUE) ON CONFLICT (code) DO NOTHING`,
          [c.code, c.percent, c.label]
        );
      }
      await client.query(
        `INSERT INTO app_meta (key, value) VALUES ('coupons_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
      );
    } else if (couponSeedFlagRows.length === 0 && couponCnt[0].cnt > 0) {
      await client.query(
        `INSERT INTO app_meta (key, value) VALUES ('coupons_seeded', 'true'::jsonb) ON CONFLICT (key) DO NOTHING`
      );
    }
  });

  // 10. Non-Destructive Cycle 54 Taxonomy Migration (outside DDL tx to avoid holding locks on cold start)
  await migrateTaxonomyData();
  console.log('✅ PostgreSQL schema initialized and verified.');
}

async function applyUpdatesInChunks(updates, executor, chunkSize = 100) {
  if (updates.length === 0) return;
  if (executor) {
    for (const u of updates) {
      await executor.query(u.sql, u.params);
    }
    return;
  }
  for (let i = 0; i < updates.length; i += chunkSize) {
    const chunk = updates.slice(i, i + chunkSize);
    await withTransaction(async (tx) => {
      for (const u of chunk) {
        await tx.query(u.sql, u.params);
      }
    });
  }
}

async function migrateTaxonomyData(client = null) {
  const exec = client ? (text, params) => client.query(text, params) : query;
  const { rows: migFlag } = await exec(`SELECT value FROM app_meta WHERE key = 'taxonomy_cycle54_migrated_v1'`);
  if (migFlag.length > 0) return { skipped: true };

  const syllabusIndex = getServerSyllabusIndex();
  const updates = [];
  let migratedQuestions = 0;
  let migratedLessons = 0;
  let migratedCapsules = 0;

  // 1) سوالات قدیمی با concept_ids خالی
  const qRes = await exec(`
    SELECT id, subject_id, subtopic, stem, options, explanation, reference, concept_ids, review_status
    FROM questions
    WHERE jsonb_array_length(concept_ids) = 0
  `);
  for (const q of qRes.rows) {
    const tagged = autoTagRecordClosedSet(syllabusIndex, {
      subjectId: q.subject_id,
      subtopic: q.subtopic,
      stem: q.stem,
      options: Array.isArray(q.options) ? q.options : [],
      explanation: q.explanation,
      reference: q.reference
    });
    updates.push({
      sql: `UPDATE questions
            SET concept_ids = $1::jsonb, mapping_confidence = $2, review_status = $3
            WHERE id = $4`,
      params: [JSON.stringify(tagged.concept_ids), tagged.mapping_confidence, tagged.review_status, q.id]
    });
    migratedQuestions += 1;
  }

  // 2) درسنامه‌های قدیمی با concept_ids خالی
  const lRes = await exec(`
    SELECT id, subject_id, subtopic, title, summary, first_step, best_treatment, reference, concept_ids
    FROM lessons
    WHERE jsonb_array_length(concept_ids) = 0
  `);
  for (const l of lRes.rows) {
    const tagged = autoTagRecordClosedSet(syllabusIndex, {
      subjectId: l.subject_id,
      subtopic: l.subtopic,
      title: l.title,
      summary: `${l.summary || ''} ${l.first_step || ''} ${l.best_treatment || ''}`,
      reference: l.reference
    });
    updates.push({
      sql: `UPDATE lessons
            SET concept_ids = $1::jsonb, mapping_confidence = $2, review_status = $3
            WHERE id = $4`,
      params: [JSON.stringify(tagged.concept_ids), tagged.mapping_confidence, tagged.review_status, l.id]
    });
    migratedLessons += 1;
  }

  // 3) کپسول‌های مطالعاتی قدیمی با concept_ids خالی
  const cRes = await exec(`
    SELECT id, concept_id, subject_id, micro_topic, title, summary, reference, concept_ids
    FROM study_capsules
    WHERE jsonb_array_length(concept_ids) = 0
  `);
  for (const c of cRes.rows) {
    const tagged = autoTagRecordClosedSet(syllabusIndex, {
      subjectId: c.subject_id,
      subtopic: c.micro_topic,
      title: c.title,
      summary: c.summary,
      reference: c.reference,
      explicitConceptIds: syllabusIndex.conceptMap.has(String(c.concept_id || '').toUpperCase())
        ? [String(c.concept_id).toUpperCase()]
        : []
    });
    updates.push({
      sql: `UPDATE study_capsules
            SET concept_ids = $1::jsonb, mapping_confidence = $2, review_status = $3
            WHERE id = $4`,
      params: [JSON.stringify(tagged.concept_ids), tagged.mapping_confidence, tagged.review_status, c.id]
    });
    migratedCapsules += 1;
  }

  await applyUpdatesInChunks(updates, client);

  // 4) همگام‌سازی غیرمخرب پیشرفت کاربر از user_question_progress به user_concept_progress
  const progRes = await exec(`
    SELECT p.user_id, p.is_correct, p.answered_at, q.concept_ids
    FROM user_question_progress p
    JOIN questions q ON q.id = p.question_id
    WHERE p.answered_at IS NOT NULL AND jsonb_array_length(q.concept_ids) > 0
  `);
  const agg = new Map();
  for (const row of progRes.rows) {
    const ids = Array.isArray(row.concept_ids) ? row.concept_ids : [];
    for (const cid of ids) {
      if (!syllabusIndex.conceptMap.has(cid)) continue;
      const key = `${row.user_id}::${cid}`;
      const cur = agg.get(key) || { userId: row.user_id, conceptId: cid, attempts: 0, correct: 0 };
      cur.attempts += 1;
      if (row.is_correct) cur.correct += 1;
      agg.set(key, cur);
    }
  }
  const progUpdates = [];
  for (const entry of agg.values()) {
    const masteryPct = entry.attempts > 0 ? Math.round((entry.correct / entry.attempts) * 100) : 0;
    progUpdates.push({
      sql: `INSERT INTO user_concept_progress (user_id, concept_id, attempts, correct_count, mastery_pct, last_practiced_at)
            VALUES ($1, $2, $3, $4, $5, NOW())
            ON CONFLICT (user_id, concept_id) DO UPDATE SET
              attempts = GREATEST(user_concept_progress.attempts, EXCLUDED.attempts),
              correct_count = GREATEST(user_concept_progress.correct_count, EXCLUDED.correct_count),
              mastery_pct = CASE
                WHEN GREATEST(user_concept_progress.attempts, EXCLUDED.attempts) > 0
                  THEN LEAST(100, ROUND((GREATEST(user_concept_progress.correct_count, EXCLUDED.correct_count)::numeric / GREATEST(user_concept_progress.attempts, EXCLUDED.attempts)) * 100)::smallint)
                ELSE 0
              END`,
      params: [entry.userId, entry.conceptId, entry.attempts, entry.correct, masteryPct]
    });
  }
  await applyUpdatesInChunks(progUpdates, client);

  await exec(
    `INSERT INTO app_meta (key, value) VALUES ('taxonomy_cycle54_migrated_v1', $1::jsonb) ON CONFLICT (key) DO NOTHING`,
    [JSON.stringify({
      migratedAt: new Date().toISOString(),
      migratedQuestions,
      migratedLessons,
      migratedCapsules
    })]
  );

  return { skipped: false, migratedQuestions, migratedLessons, migratedCapsules };
}

module.exports = { initDatabase, getTehranDateString, getServerSyllabusIndex, migrateTaxonomyData };
