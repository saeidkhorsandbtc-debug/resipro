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
