'use strict';

/**
 * Live-server regression tests for bugs found during the full debugging
 * session. Spawns a real `node server.js` (embedded PGlite) on a scratch
 * port and exercises the HTTP API end-to-end.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');

let child = null;
let base = '';
let adminToken = '';
let userToken = '';
let userPhone = '';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function api(method, p, { body, token, raw } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + p, {
    method,
    headers,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, contentType: res.headers.get('content-type') || '' };
}

test.before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      NODE_ENV: 'test',
      DATABASE_URL: '',
      JWT_SECRET: 'regression-test-secret',
      ADMIN_MASTER_CODE: 'regression-master-code',
      ADMIN_PHONES: '09120000000',
      ADMIN_DEFAULT_PASSWORD: 'AdminTest123!',
      ENABLE_DEMO_ACCOUNTS: 'false',
      PAYMENT_MODE: 'sandbox',
      BASE_URL: base
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });

  const deadline = Date.now() + 60000;
  for (;;) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) break;
    } catch {}
    if (Date.now() > deadline) {
      throw new Error(`server did not become ready. Logs:\n${logs.slice(-3000)}`);
    }
    if (child.exitCode !== null) {
      throw new Error(`server exited early (${child.exitCode}). Logs:\n${logs.slice(-3000)}`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }

  // Seeded admin (ADMIN_PHONES + ADMIN_DEFAULT_PASSWORD)
  const adminLogin = await api('POST', '/api/auth/login', {
    body: { phone: '09120000000', password: 'AdminTest123!' }
  });
  assert.equal(adminLogin.status, 200, `admin login failed: ${adminLogin.text}`);
  adminToken = adminLogin.json.token;
  assert.ok(adminToken);
});

test.after(async () => {
  if (!child) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise((r) => child.once('exit', r)),
    new Promise((r) => setTimeout(r, 3000)).then(() => child.kill('SIGKILL'))
  ]);
});

test('health reports embedded dbMode honestly', async () => {
  const res = await api('GET', '/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.json.dbMode, 'pglite');
});

test('register accepts +98-prefixed phone and canonicalizes it', async () => {
  userPhone = '0912' + String(Math.floor(1000000 + Math.random() * 8999999));
  const intlPhone = '+98' + userPhone.slice(1);
  const res = await api('POST', '/api/auth/register', {
    body: { name: 'Regression User', phone: intlPhone, password: 'TestPass123' }
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.json.user.phone, userPhone);
  userToken = res.json.token;
  assert.ok(userToken);
});

test('quiz answer rejects coercion tricks (null/true/[]) instead of treating them as option 0/1', async () => {
  for (const bad of [null, true, [], '', 1.5]) {
    const res = await api('POST', '/api/quiz/answer', {
      token: userToken,
      body: { questionId: 'q-bio-1', selectedIndex: bad }
    });
    assert.equal(res.status, 400, `selectedIndex=${JSON.stringify(bad)} should be 400, got ${res.status}: ${res.text}`);
  }
  const ok = await api('POST', '/api/quiz/answer', {
    token: userToken,
    body: { questionId: 'q-bio-1', selectedIndex: 0 }
  });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.isCorrect, true);
});

test('submit-exam dedupes duplicate questionIds (no score/XP multiplication)', async () => {
  const phone = '0912' + String(Math.floor(1000000 + Math.random() * 8999999));
  const reg = await api('POST', '/api/auth/register', {
    body: { name: 'Dup Tester', phone, password: 'TestPass123' }
  });
  assert.equal(reg.status, 201, reg.text);
  const res = await api('POST', '/api/quiz/submit-exam', {
    token: reg.json.token,
    body: { questionIds: ['q-bio-1', 'q-bio-1', 'q-bio-1'], answers: { 'q-bio-1': 0 }, elapsedSec: 30 }
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.summary.total, 1);
  assert.equal(res.json.summary.xpGained, 15);
});

test('malformed JSON returns JSON error shape, not an HTML stack page', async () => {
  const res = await api('POST', '/api/auth/login', { raw: '{not json' });
  assert.equal(res.status, 400);
  assert.match(res.contentType, /application\/json/);
  assert.ok(res.json && typeof res.json.error === 'string');
  assert.doesNotMatch(res.text, /<html|SyntaxError|at JSON\.parse/);
});

test('sandbox-complete cannot activate a cancelled order', async () => {
  const init = await api('POST', '/api/payment/initiate', {
    token: userToken,
    body: { planId: 'vip_1m' }
  });
  assert.equal(init.status, 200, init.text);
  const orderId = init.json.orderId;

  const cancel = await api('POST', '/api/payment/sandbox-complete', {
    token: userToken,
    body: { orderId, success: false }
  });
  assert.equal(cancel.status, 200, cancel.text);

  const completeAfterCancel = await api('POST', '/api/payment/sandbox-complete', {
    token: userToken,
    body: { orderId, success: true }
  });
  assert.equal(completeAfterCancel.status, 409, completeAfterCancel.text);

  const me = await api('GET', '/api/auth/me', { token: userToken });
  assert.equal(me.json.user.isVip, false);
});

test('payment initiate rejects an invalid coupon instead of silently charging full price', async () => {
  const res = await api('POST', '/api/payment/initiate', {
    token: userToken,
    body: { planId: 'vip_1m', couponCode: 'DEFINITELY-INVALID-CODE' }
  });
  assert.equal(res.status, 400, res.text);
});

test('mnemonic AI endpoints require authentication', async () => {
  const res = await api('POST', '/api/mnemonic', {
    body: { items: 'شستن دست\nپوشیدن گان' }
  });
  assert.equal(res.status, 401, res.text);
});

test('ai tutor enforces admin-set VIP access policy for non-VIP users', async () => {
  const patch = await api('PATCH', '/api/admin/ai-config', {
    token: adminToken,
    body: { userAccess: 'vip' }
  });
  assert.equal(patch.status, 200, patch.text);

  const res = await api('POST', '/api/ai/tutor', {
    token: userToken,
    body: { prompt: 'چرا بقیه گزینه‌ها غلط هستند؟' }
  });
  assert.equal(res.status, 403, res.text);
  assert.equal(res.json.vipRequired, true);

  // Restore default for any later suites sharing the DB file.
  await api('PATCH', '/api/admin/ai-config', { token: adminToken, body: { userAccess: 'all' } });
});
