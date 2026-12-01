const bcrypt = require('bcryptjs');
const { withTransaction, getDbMode } = require('./pool');
const {
  computeStemHash,
  DEFAULT_META,
  SUBJECTS,
  PLANS,
  LESSONS,
  QUESTIONS,
  DEFAULT_COUPONS
} = require('../data/seed');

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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

CREATE TABLE IF NOT EXISTS coupons (
  code TEXT PRIMARY KEY,
  percent INT NOT NULL CHECK (percent BETWEEN 1 AND 100),
  label TEXT NOT NULL,
  max_uses INT DEFAULT NULL,
  used_count INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS max_uses INT DEFAULT NULL;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS used_count INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  coupon_code TEXT NOT NULL REFERENCES coupons(code) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id TEXT,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (coupon_code, user_id)
);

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
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_track_id_unique ON payments(track_id) WHERE track_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_authority_unique ON payments(authority) WHERE authority IS NOT NULL;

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
`;

function getTehranDateString() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date());
}

async function initDatabase() {
  await withTransaction(async (client) => {
    await client.query(SCHEMA_SQL);

    // Optional pg_trgm GIN indexes for fast ILIKE search on real PostgreSQL
    if (getDbMode() === 'postgres') {
      try {
        await client.query('SAVEPOINT sp_pg_trgm');
        await client.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
        await client.query('CREATE INDEX IF NOT EXISTS idx_questions_stem_trgm ON questions USING gin (stem gin_trgm_ops)');
        await client.query('CREATE INDEX IF NOT EXISTS idx_questions_subtopic_trgm ON questions USING gin (subtopic gin_trgm_ops)');
        await client.query('CREATE INDEX IF NOT EXISTS idx_users_name_trgm ON users USING gin (name gin_trgm_ops)');
        await client.query('CREATE INDEX IF NOT EXISTS idx_users_phone_trgm ON users USING gin (phone gin_trgm_ops)');
        await client.query('RELEASE SAVEPOINT sp_pg_trgm');
      } catch {
        await client.query('ROLLBACK TO SAVEPOINT sp_pg_trgm').catch(() => {});
      }
    }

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

    // 4. Initial Lessons (only if table is empty)
    const { rows: lessonCountRows } = await client.query('SELECT COUNT(*)::int AS cnt FROM lessons');
    if (lessonCountRows[0].cnt === 0) {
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

    // 6. Seed Default Admin (if no admin exists yet)
    const { rows: adminCountRows } = await client.query(`SELECT COUNT(*)::int AS cnt FROM users WHERE role = 'admin'`);
    const today = getTehranDateString();
    const isProd = process.env.NODE_ENV === 'production';
    if (adminCountRows[0].cnt === 0) {
      const configuredAdminPhone = (process.env.ADMIN_PHONES || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)[0] || '';
      const adminPhone = configuredAdminPhone || (isProd ? '' : '09120000000');
      const adminPass = process.env.ADMIN_DEFAULT_PASSWORD || (isProd ? null : 'admin1234');
      if (adminPhone && adminPass) {
        const hash = bcrypt.hashSync(adminPass, 10);
        await client.query(
          `INSERT INTO users (id, name, phone, password_hash, role, vip_until, streak, last_active_date, xp)
           VALUES ('u-admin-1', 'مدیر سیستم', $1, $2, 'admin', NOW() + INTERVAL '365 days', 1, $3, 0)
           ON CONFLICT (phone) DO NOTHING`,
          [adminPhone, hash, today]
        );
      } else {
        console.warn('⚠️ ادمین اولیه در محیط production ایجاد نشد؛ ADMIN_PHONES و ADMIN_DEFAULT_PASSWORD را تنظیم کنید یا از طریق کد موجود در admin_codes (ADMIN_MASTER_CODE) پنل مدیریت را فعال کنید.');
      }
    }

    // 7. Optional Demo User (only when ENABLE_DEMO_ACCOUNTS=true or non-production)
    const enableDemo = process.env.ENABLE_DEMO_ACCOUNTS === 'true' || process.env.NODE_ENV !== 'production';
    if (enableDemo) {
      const demoHash = bcrypt.hashSync('123456', 10);
      await client.query(
        `INSERT INTO users (id, name, phone, password_hash, role, vip_until, streak, last_active_date, xp)
         VALUES ('u-demo-1', 'دکتر سارا احمدی (تست)', '09121111111', $1, 'user', NULL, 3, $2, 120)
         ON CONFLICT (phone) DO NOTHING`,
        [demoHash, today]
      );
    }

    // 8. Master Admin Code (only if ADMIN_MASTER_CODE is explicitly set or dev mode)
    const masterCode = process.env.ADMIN_MASTER_CODE || (process.env.NODE_ENV !== 'production' ? 'RESIPRO-ADMIN-54' : '');
    if (masterCode) {
      await client.query(
        `INSERT INTO admin_codes (code, label, max_uses, used_count, active)
         VALUES ($1, 'کد مستر فعال‌سازی مدیریت', 50, 0, TRUE)
         ON CONFLICT (code) DO NOTHING`,
        [masterCode]
      );
    }

    // 9. Default Coupons (if table is empty)
    const { rows: couponCnt } = await client.query('SELECT COUNT(*)::int AS cnt FROM coupons');
    if (couponCnt[0].cnt === 0) {
      for (const c of DEFAULT_COUPONS) {
        await client.query(
          `INSERT INTO coupons (code, percent, label, active) VALUES ($1,$2,$3,TRUE) ON CONFLICT (code) DO NOTHING`,
          [c.code, c.percent, c.label]
        );
      }
    }
  });
  console.log('✅ PostgreSQL schema initialized and verified.');
}

module.exports = { initDatabase, getTehranDateString };
