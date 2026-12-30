const { Pool } = require('pg');

let pgPool = null;
let pgliteInstance = null;
let initPromise = null;
let mode = (process.env.DATABASE_URL || '').trim() ? 'postgres' : 'pglite';

function parsePoolMax(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.min(100, Math.max(1, Math.floor(n)));
}

function readDbEnvConfig(env = process.env) {
  const connectionString = String(env.DATABASE_URL || '').trim();
  const isProduction = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const pgSslRaw = String(env.PG_SSL || '').trim().toLowerCase();
  const rejectRaw = String(env.PG_SSL_REJECT_UNAUTHORIZED || '').trim().toLowerCase();

  let sslModeFromUrl = '';
  if (connectionString) {
    try {
      const parsed = new URL(connectionString);
      sslModeFromUrl = String(parsed.searchParams.get('sslmode') || '').trim().toLowerCase();
    } catch {
      const m = connectionString.match(/[?&]sslmode=([^&]+)/i);
      if (m) sslModeFromUrl = decodeURIComponent(m[1]).trim().toLowerCase();
    }
  }

  let useSsl = false;
  let rejectUnauthorized = rejectRaw !== 'false';

  if (pgSslRaw === 'false') {
    useSsl = false;
  } else if (pgSslRaw === 'true') {
    useSsl = true;
  } else if (sslModeFromUrl === 'disable') {
    useSsl = false;
  } else if (sslModeFromUrl === 'no-verify') {
    useSsl = true;
    if (rejectRaw !== 'true') rejectUnauthorized = false;
  } else if (
    ['require', 'verify-ca', 'verify-full', 'prefer'].includes(sslModeFromUrl) ||
    Boolean(connectionString && /neon\.tech|supabase\.co|render\.com/i.test(connectionString))
  ) {
    useSsl = true;
  }

  const ssl = useSsl ? { rejectUnauthorized } : false;
  const maxPool = parsePoolMax(env.PG_POOL_MAX);
  return { connectionString, isProduction, useSsl, rejectUnauthorized, ssl, maxPool };
}

function isMultiStatement(sql, params) {
  if (params && params.length > 0) return false;
  const text = String(sql || '');
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let sawSemicolon = false;
  let hasContentAfterSemicolon = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'" && next === "'") {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"' && next === '"') {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      if (sawSemicolon) hasContentAfterSemicolon = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      if (sawSemicolon) hasContentAfterSemicolon = true;
      continue;
    }
    if (ch === ';') {
      if (sawSemicolon && hasContentAfterSemicolon) return true;
      sawSemicolon = true;
      continue;
    }
    if (sawSemicolon && !/\s/.test(ch)) {
      hasContentAfterSemicolon = true;
      return true;
    }
  }
  return false;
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
    const { connectionString, isProduction, ssl, maxPool } = readDbEnvConfig();

    if (!connectionString && isProduction) {
      throw new Error('DATABASE_URL must be configured when NODE_ENV=production. Refusing to fall back to ephemeral in-memory PGlite.');
    }

    if (connectionString) {
      const candidate = new Pool({
        connectionString,
        ssl,
        max: maxPool,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 8000,
        statement_timeout: 30000,
        query_timeout: 30000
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
        throw new Error(`External PostgreSQL connection failed (${err.message}). Refusing to fall back to ephemeral in-memory PGlite when DATABASE_URL is set.`);
      }
    }

    mode = 'pglite';
    await createPglite();
  })();

  try {
    return await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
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
    const activePg = pgPool;
    const activePglite = pgliteInstance;
    pgPool = null;
    pgliteInstance = null;
    initPromise = null;
    if (activePg) await activePg.end();
    if (activePglite) await activePglite.close();
  }
};

module.exports = { pool, query, withTransaction, getDbMode, readDbEnvConfig, isMultiStatement };
