const { Pool } = require('pg');

let pgPool = null;
let pgliteInstance = null;
let initPromise = null;
let mode = (process.env.DATABASE_URL || '').trim() ? 'postgres' : 'pglite';

function readDbEnvConfig() {
  const connectionString = String(process.env.DATABASE_URL || '').trim();
  const useSsl =
    String(process.env.PG_SSL || '').trim().toLowerCase() === 'true' ||
    Boolean(connectionString && /sslmode=require|neon\.tech|supabase\.co|render\.com/i.test(connectionString));
  const maxPool = Math.max(1, Number(process.env.PG_POOL_MAX) || 10);
  return { connectionString, useSsl, maxPool };
}

function isMultiStatement(sql, params) {
  if (params && params.length > 0) return false;
  const trimmed = String(sql || '').trim().replace(/;+\s*$/, '');
  return trimmed.includes(';');
}

function normalizeResult(res) {
  if (Array.isArray(res)) {
    const last = res[res.length - 1];
    return last
      ? { rows: last.rows || [], rowCount: last.affectedRows ?? (last.rows ? last.rows.length : 0) }
      : { rows: [], rowCount: 0 };
  }
  return {
    rows: res?.rows || [],
    rowCount: res?.affectedRows ?? (res?.rows ? res.rows.length : 0)
  };
}

function wrapPgliteExecutor(execTarget) {
  return {
    async query(text, params) {
      if (isMultiStatement(text, params)) {
        const res = await execTarget.exec(text);
        return normalizeResult(res);
      }
      const res = await execTarget.query(text, params);
      return normalizeResult(res);
    },
    release() {}
  };
}

async function createPglite() {
  if (!pgliteInstance) {
    const { PGlite } = await import('@electric-sql/pglite');
    pgliteInstance = new PGlite();
    await pgliteInstance.waitReady;
    console.log('ℹ️ Embedded PostgreSQL (PGlite, in-memory) initialized. Set DATABASE_URL for external PostgreSQL.');
  }
  return pgliteInstance;
}

async function ensureBackend() {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const { connectionString, useSsl, maxPool } = readDbEnvConfig();
    if (connectionString) {
      const candidate = new Pool({
        connectionString,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
        max: maxPool,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 8000
      });
      candidate.on('error', (err) => {
        console.error('PostgreSQL unexpected idle client error:', err.message);
      });
      try {
        await candidate.query('SELECT 1');
        pgPool = candidate;
        mode = 'postgres';
        return;
      } catch (err) {
        await candidate.end().catch(() => {});
        // A configured-but-unreachable production database must fail loudly.
        // Silently falling back to in-memory PGlite makes /api/health report
        // "connected" while every registration/payment vanishes on restart.
        const isProduction = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
        const allowFallback = String(process.env.ALLOW_PGLITE_FALLBACK || '').trim().toLowerCase() === 'true';
        if (isProduction && !allowFallback) {
          throw new Error(
            `External PostgreSQL (DATABASE_URL) is configured but unreachable: ${err.message}. ` +
            'Refusing to fall back to ephemeral in-memory PGlite in production ' +
            '(set ALLOW_PGLITE_FALLBACK=true to override).'
          );
        }
        console.warn(`⚠️ External PostgreSQL unavailable (${err.message}). Falling back to embedded PGlite.`);
      }
    }

    mode = 'pglite';
    await createPglite();
  })();

  return initPromise;
}

async function query(text, params) {
  await ensureBackend();
  if (mode === 'postgres') {
    return pgPool.query(text, params);
  }
  const db = await createPglite();
  return wrapPgliteExecutor(db).query(text, params);
}

async function withTransaction(fn) {
  await ensureBackend();
  if (mode === 'postgres') {
    const client = await pgPool.connect();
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

  const db = await createPglite();
  return db.transaction(async (tx) => {
    const wrapped = wrapPgliteExecutor(tx);
    return fn(wrapped);
  });
}

function getDbMode() {
  return mode;
}

const pool = {
  query,
  async connect() {
    await ensureBackend();
    if (mode === 'postgres') return pgPool.connect();
    const db = await createPglite();
    return wrapPgliteExecutor(db);
  },
  async end() {
    if (pgPool) await pgPool.end();
    if (pgliteInstance) await pgliteInstance.close();
  }
};

module.exports = { pool, query, withTransaction, getDbMode };
