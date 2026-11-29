const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('❌ FATAL: متغیر محیطی DATABASE_URL تنظیم نشده است. لطفاً رشته اتصال PostgreSQL (مثلاً Neon یا Supabase) را در .env یا Render وارد کنید.');
}

const useSsl =
  process.env.PG_SSL === 'true' ||
  (connectionString && /sslmode=require|neon\.tech|supabase\.co|render\.com/i.test(connectionString));

const pool = new Pool({
  connectionString,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
  max: Number(process.env.PG_POOL_MAX) || 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000
});

pool.on('error', (err) => {
  console.error('PostgreSQL unexpected idle client error:', err.message);
});

async function query(text, params) {
  return pool.query(text, params);
}

async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, query, withTransaction };
