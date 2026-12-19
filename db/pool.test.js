const test = require('node:test');
const assert = require('node:assert/strict');
const { query, withTransaction, getDbMode, pool } = require('./pool');
const { initDatabase } = require('./schema');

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

  await withTransaction(async (client) => {
    const res = await client.query('SELECT 1 AS ok');
    assert.equal(res.rows[0].ok, 1);
  });

  await pool.end();
});

test('production refuses silent PGlite fallback when DATABASE_URL is configured but unreachable', async () => {
  const { execFile } = require('node:child_process');
  const script = `
    const { query } = require(${JSON.stringify(require('node:path').join(__dirname, 'pool.js'))});
    query('SELECT 1')
      .then(() => { console.log('QUERY_OK'); process.exit(0); })
      .catch((e) => { console.log('QUERY_ERR: ' + e.message); process.exit(2); });
  `;
  const run = (extraEnv) => new Promise((resolve) => {
    execFile(process.execPath, ['-e', script], {
      timeout: 30000,
      env: {
        ...process.env,
        DATABASE_URL: 'postgresql://user:pass@127.0.0.1:59999/unreachable',
        PG_SSL: 'false',
        ...extraEnv
      }
    }, (err, stdout, stderr) => {
      resolve({ code: err ? err.code : 0, out: `${stdout}\n${stderr}` });
    });
  });

  // Production without explicit opt-in: must fail loudly, never serve PGlite.
  const prod = await run({ NODE_ENV: 'production', ALLOW_PGLITE_FALLBACK: 'false' });
  assert.equal(prod.code, 2, `expected query failure in production, got: ${prod.out}`);
  assert.match(prod.out, /configured but unreachable/);

  // Explicit opt-in restores the dev fallback.
  const opted = await run({ NODE_ENV: 'production', ALLOW_PGLITE_FALLBACK: 'true' });
  assert.equal(opted.code, 0, `expected fallback opt-in to succeed, got: ${opted.out}`);
  assert.match(opted.out, /QUERY_OK/);
});
