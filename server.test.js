const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.PG_EMBEDDED_MEMORY = '1';
process.env.NODE_ENV = 'test';
process.env.ENABLE_DEMO_ACCOUNTS = 'true';
process.env.ADMIN_PHONES = '09128889900';
process.env.ADMIN_DEFAULT_PASSWORD = 'AdmPass123!';
process.env.ADMIN_MASTER_CODE = 'MASTER-54-TEST';
process.env.ZIBAL_MERCHANT = 'zibal-test-merchant';
process.env.ZARINPAL_MERCHANT = 'zarinpal-test-merchant';

const { query, pool } = require('./db/pool');
const { initDatabase } = require('./db/schema');
const { app } = require('./server');

let server;
let baseUrl;
let originalFetch;
let gatewayStub = { zibal: null, zarinpal: null };

async function apiReq(path, opts = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    redirect: 'manual',
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {})
    }
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, json, text };
}

test.before(async () => {
  await initDatabase();

  originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    const urlStr = String(url);
    if (urlStr === 'https://gateway.zibal.ir/v1/verify' && gatewayStub.zibal) {
      const payload = typeof gatewayStub.zibal === 'function' ? gatewayStub.zibal(options) : gatewayStub.zibal;
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (urlStr === 'https://api.zarinpal.com/pg/v4/payment/verify.json' && gatewayStub.zarinpal) {
      const payload = typeof gatewayStub.zarinpal === 'function' ? gatewayStub.zarinpal(options) : gatewayStub.zarinpal;
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return originalFetch(url, options);
  };

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  global.fetch = originalFetch;
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await pool.end();
});

test('payment callbacks reject mismatched/NULL gateway IDs, mark failed on error, and enforce idempotency', async () => {
  const reg = await apiReq('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'کاربر پرداخت', phone: '09127770001', password: 'password123' })
  });
  assert.equal(reg.status, 201);
  const userId = reg.json.user.id;
  const token = reg.json.token;

  // 1. Zibal NULL track_id must be rejected even if gateway would return success
  await query(`
    INSERT INTO payments (id, user_id, user_name, user_phone, plan_id, plan_title, days, original_price, amount_toman, gateway, status, track_id)
    VALUES ('ORD-ZB-NULL', $1, 'Test', '09127770001', 'p1', 'یک‌ماهه', 30, 100000, 100000, 'zibal', 'pending', NULL)
  `, [userId]);
  gatewayStub.zibal = { result: 100, amount: 1000000, orderId: 'ORD-ZB-NULL', refNumber: 'REF-NULL' };

  const nullZibalRes = await apiReq('/api/payment/callback/zibal?orderId=ORD-ZB-NULL&trackId=99999&success=1');
  assert.equal(nullZibalRes.status, 302);
  assert.equal(nullZibalRes.headers.get('location'), '/?payment=failed');

  const afterNullCheck = await query('SELECT status FROM payments WHERE id = $1', ['ORD-ZB-NULL']);
  assert.equal(afterNullCheck.rows[0].status, 'pending');

  // 2. Zibal mismatched trackId must be rejected
  await query(`
    INSERT INTO payments (id, user_id, user_name, user_phone, plan_id, plan_title, days, original_price, amount_toman, gateway, status, track_id)
    VALUES ('ORD-ZB-MISMATCH', $1, 'Test', '09127770001', 'p1', 'یک‌ماهه', 30, 100000, 100000, 'zibal', 'pending', '12345')
  `, [userId]);
  const mismatchZibalRes = await apiReq('/api/payment/callback/zibal?orderId=ORD-ZB-MISMATCH&trackId=54321&success=1');
  assert.equal(mismatchZibalRes.status, 302);
  assert.equal(mismatchZibalRes.headers.get('location'), '/?payment=failed');

  // 3. Zarinpal NULL authority & gateway error transition to failed
  await query(`
    INSERT INTO payments (id, user_id, user_name, user_phone, plan_id, plan_title, days, original_price, amount_toman, gateway, status, authority)
    VALUES ('ORD-ZP-NULL', $1, 'Test', '09127770001', 'p1', 'یک‌ماهه', 30, 100000, 100000, 'zarinpal', 'pending', NULL)
  `, [userId]);
  const nullZpRes = await apiReq('/api/payment/callback/zarinpal?orderId=ORD-ZP-NULL&Authority=A0001&Status=OK');
  assert.equal(nullZpRes.status, 302);
  assert.equal(nullZpRes.headers.get('location'), '/?payment=failed');

  await query(`
    INSERT INTO payments (id, user_id, user_name, user_phone, plan_id, plan_title, days, original_price, amount_toman, gateway, status, authority)
    VALUES ('ORD-ZP-FAIL', $1, 'Test', '09127770001', 'p1', 'یک‌ماهه', 30, 100000, 100000, 'zarinpal', 'pending', 'A0002')
  `, [userId]);
  gatewayStub.zarinpal = { data: { code: -51 } };
  const failZpRes = await apiReq('/api/payment/callback/zarinpal?orderId=ORD-ZP-FAIL&Authority=A0002&Status=OK');
  assert.equal(failZpRes.status, 302);
  assert.equal(failZpRes.headers.get('location'), '/?payment=failed');
  const failZpRow = await query('SELECT status FROM payments WHERE id = $1', ['ORD-ZP-FAIL']);
  assert.equal(failZpRow.rows[0].status, 'failed');

  // 4. Valid Zibal callback fired concurrently twice grants VIP strictly once (30 days, idempotent)
  await query(`
    INSERT INTO payments (id, user_id, user_name, user_phone, plan_id, plan_title, days, original_price, amount_toman, gateway, status, track_id)
    VALUES ('ORD-ZB-OK', $1, 'Test', '09127770001', 'p1', 'یک‌ماهه', 30, 100000, 100000, 'zibal', 'pending', '778899')
  `, [userId]);
  gatewayStub.zibal = { result: 100, amount: 1000000, orderId: 'ORD-ZB-OK', refNumber: 'REF-778899' };

  const [cb1, cb2] = await Promise.all([
    apiReq('/api/payment/callback/zibal?orderId=ORD-ZB-OK&trackId=778899&success=1'),
    apiReq('/api/payment/callback/zibal?orderId=ORD-ZB-OK&trackId=778899&success=1')
  ]);
  assert.equal(cb1.status, 302);
  assert.equal(cb2.status, 302);
  assert.equal(cb1.headers.get('location'), '/?payment=success&ref=REF-778899');
  assert.equal(cb2.headers.get('location'), '/?payment=success&ref=REF-778899');

  const meRes = await apiReq('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.json.user.isVip, true);
  assert.ok(meRes.json.user.vipDaysLeft >= 29 && meRes.json.user.vipDaysLeft <= 31, `Expected ~30 VIP days, got ${meRes.json.user.vipDaysLeft}`);
});

test('admin auth enforces ADMIN_PHONES seeding and rejects exhausted ADMIN_MASTER_CODE', async () => {
  // 1. Seeded ADMIN_PHONES user logs in with admin privileges
  const adminLogin = await apiReq('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '09128889900', password: 'AdmPass123!' })
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.json.user.isAdmin, true);
  assert.equal(adminLogin.json.user.role, 'admin');

  // 2. Single-use admin code works once, then rejects subsequent unlock & registration attempts
  await query(`
    INSERT INTO admin_codes (code, label, max_uses, used_count, active)
    VALUES ('ONE-TIME-ADM', 'تست تک‌مصرف', 1, 0, TRUE)
  `);

  const u1 = await apiReq('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'پزشک اول', phone: '09127770011', password: 'password123' })
  });
  const u2 = await apiReq('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'پزشک دوم', phone: '09127770012', password: 'password123' })
  });
  assert.equal(u1.status, 201);
  assert.equal(u2.status, 201);

  const unlock1 = await apiReq('/api/auth/unlock-admin', {
    method: 'POST',
    headers: { Authorization: `Bearer ${u1.json.token}` },
    body: JSON.stringify({ code: 'ONE-TIME-ADM' })
  });
  assert.equal(unlock1.status, 200);
  assert.equal(unlock1.json.user.isAdmin, true);

  const unlock2 = await apiReq('/api/auth/unlock-admin', {
    method: 'POST',
    headers: { Authorization: `Bearer ${u2.json.token}` },
    body: JSON.stringify({ code: 'ONE-TIME-ADM' })
  });
  assert.equal(unlock2.status, 403);

  const u2Me = await apiReq('/api/auth/me', { headers: { Authorization: `Bearer ${u2.json.token}` } });
  assert.equal(u2Me.json.user.isAdmin, false);

  const regWithExhausted = await apiReq('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      name: 'پزشک سوم',
      phone: '09127770013',
      password: 'password123',
      adminCode: 'ONE-TIME-ADM'
    })
  });
  assert.equal(regWithExhausted.status, 400);

  const userRowCheck = await query('SELECT id FROM users WHERE phone = $1', ['09127770013']);
  assert.equal(userRowCheck.rows.length, 0);
});

test('guest progress merge persists notes and multi-color expHighlights while filtering invalid IDs', async () => {
  const qRes = await query(`SELECT id FROM questions WHERE status = 'published' LIMIT 2`);
  const [q1, q2] = qRes.rows.map(r => r.id);

  const reg = await apiReq('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'کاربر ادغام', phone: '09127770021', password: 'password123' })
  });
  assert.equal(reg.status, 201);
  const token = reg.json.token;

  const mergeRes = await apiReq('/api/progress/merge', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      guestProgress: {
        answers: { [q1]: { selectedIndex: 0 } },
        notes: {
          [q1]: 'نکته کلیدی بالینی مهمان',
          [q2]: 'یادداشت برای تست دوم',
          'q-nonexistent-999': 'باید فیلتر شود'
        },
        expHighlights: {
          [q1]: [{ index: 0, color: 'emerald' }, { index: 1, color: 'rose' }],
          'q-nonexistent-999': [0]
        }
      }
    })
  });
  assert.equal(mergeRes.status, 200);
  assert.equal(mergeRes.json.merged, 4);

  const quizSingle = await apiReq('/api/quiz/generate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ mode: 'study', source: 'single', questionId: q1 })
  });
  assert.equal(quizSingle.status, 200);
  assert.equal(quizSingle.json.questions[0].personalNote, 'نکته کلیدی بالینی مهمان');
  assert.deepEqual(quizSingle.json.questions[0].explanationHighlights, [
    { index: 0, color: 'emerald' },
    { index: 1, color: 'rose' }
  ]);

  const bookmarksRes = await apiReq('/api/bookmarks?filter=notes', {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(bookmarksRes.status, 200);
  assert.ok(bookmarksRes.json.items.some(i => i.id === q2 && i.personalNote === 'یادداشت برای تست دوم'));
  assert.ok(bookmarksRes.json.items.some(i => i.id === q1 && i.highlightCount === 2));

  const fakeProg = await query('SELECT 1 FROM user_question_progress WHERE user_id = $1 AND question_id = $2', [
    reg.json.user.id,
    'q-nonexistent-999'
  ]);
  assert.equal(fakeProg.rows.length, 0);
});

test('submit-exam deduplicates questionIds and separates blankCount from totalAnswered', async () => {
  const qRes = await query(`SELECT id, correct_index FROM questions WHERE status = 'published' LIMIT 3`);
  assert.equal(qRes.rows.length, 3);
  const [q1, q2, q3] = qRes.rows;

  const reg = await apiReq('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'کاربر آزمون', phone: '09127770031', password: 'password123' })
  });
  assert.equal(reg.status, 201);
  const token = reg.json.token;

  const submitRes = await apiReq('/api/quiz/submit-exam', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      questionIds: [q1.id, q1.id, q2.id, q3.id, q2.id],
      answers: {
        [q1.id]: Number(q1.correct_index),
        [q2.id]: (Number(q2.correct_index) + 1) % 4
      },
      elapsedSec: 90
    })
  });

  assert.equal(submitRes.status, 200);
  assert.equal(submitRes.json.summary.total, 3);
  assert.equal(submitRes.json.summary.correct, 1);
  assert.equal(submitRes.json.summary.wrong, 1);
  assert.equal(submitRes.json.summary.blank, 1);
  assert.equal(submitRes.json.review.length, 3);

  const meRes = await apiReq('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.json.userStats.totalAnswered, 2);
  assert.equal(meRes.json.userStats.correctCount, 1);
  assert.equal(meRes.json.userStats.wrongCount, 1);
  assert.equal(meRes.json.userStats.blankCount, 1);
});
