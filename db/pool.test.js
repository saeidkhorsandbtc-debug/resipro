const test = require('node:test');
const assert = require('node:assert/strict');
const { query, withTransaction, getDbMode, pool, readDbEnvConfig, isMultiStatement } = require('./pool');
const { initDatabase } = require('./schema');

test('readDbEnvConfig enforces strict TLS verification by default and honors overrides', () => {
  const plain = readDbEnvConfig({ DATABASE_URL: 'postgresql://u:p@localhost:5432/db' });
  assert.equal(plain.ssl, false);
  assert.equal(plain.maxPool, 10);

  const hosted = readDbEnvConfig({ DATABASE_URL: 'postgresql://u:p@ep-abc.neon.tech/neondb' });
  assert.deepEqual(hosted.ssl, { rejectUnauthorized: true });

  const sslFalse = readDbEnvConfig({ DATABASE_URL: 'postgresql://u:p@ep-abc.neon.tech/neondb', PG_SSL: 'false' });
  assert.equal(sslFalse.ssl, false);

  const verifyFull = readDbEnvConfig({ DATABASE_URL: 'postgresql://u:p@db.example.com/app?sslmode=verify-full' });
  assert.deepEqual(verifyFull.ssl, { rejectUnauthorized: true });

  const optOut = readDbEnvConfig({
    DATABASE_URL: 'postgresql://u:p@db.example.com/app?sslmode=require',
    PG_SSL_REJECT_UNAUTHORIZED: 'false'
  });
  assert.deepEqual(optOut.ssl, { rejectUnauthorized: false });

  const badPoolMax = readDbEnvConfig({ PG_POOL_MAX: 'Infinity' });
  assert.equal(badPoolMax.maxPool, 10);
});

test('isMultiStatement ignores semicolons inside string literals and comments', () => {
  assert.equal(isMultiStatement("SELECT 'a;b' AS txt;", []), false);
  assert.equal(isMultiStatement('SELECT 1 -- a;b\n', []), false);
  assert.equal(isMultiStatement('SELECT /* a;b */ 1;', []), false);
  assert.equal(isMultiStatement('SELECT 1; SELECT 2;', []), true);
  assert.equal(isMultiStatement('SELECT 1; SELECT 2;', ['x']), false);
});

test('ensureBackend fails fast in production when DATABASE_URL is missing', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevUrl = process.env.DATABASE_URL;
  process.env.NODE_ENV = 'production';
  delete process.env.DATABASE_URL;
  try {
    await assert.rejects(() => query('SELECT 1'), /DATABASE_URL must be configured/);
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
    if (prevUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevUrl;
  }
});

test('embedded PGlite initializes schema, seeds data, and supports Postgres queries', async () => {
  await initDatabase();
  assert.equal(getDbMode(), 'pglite');

  const subjRes = await query('SELECT COUNT(*)::int AS cnt FROM subjects');
  assert.ok(subjRes.rows[0].cnt > 0, 'subjects should be seeded');

  const qRes = await query(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE cycle54_tag = TRUE)::int AS cycle54_count
    FROM questions WHERE status = 'published'
  `);
  assert.ok(qRes.rows[0].total > 0, 'questions should be seeded');

  const sampleQ = await query('SELECT id, options FROM questions LIMIT 2');
  assert.ok(Array.isArray(sampleQ.rows[0].options), 'jsonb options should deserialize to array');

  const ids = sampleQ.rows.map((r) => r.id);
  const anyRes = await query('SELECT id FROM questions WHERE id = ANY($1::text[])', [ids]);
  assert.equal(anyRes.rows.length, ids.length, 'ANY($1::text[]) should match seeded IDs');

  // Re-running initDatabase must remain idempotent with constraints/indexes in place
  await initDatabase();

  await withTransaction(async (client) => {
    const res = await client.query('SELECT 1 AS ok');
    assert.equal(res.rows[0].ok, 1);
  });

  await pool.end();
});
