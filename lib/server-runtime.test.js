'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  resolveFrontendPaths,
  resolveListenConfig,
  resolveJwtSecret,
  resolveBaseUrl,
  getPaymentConfig,
  safeSecretEqual
} = require('./server-runtime');

test('resolveListenConfig honors process.env.PORT, defaults to 3000, and supports Passenger & Unix sockets', () => {
  const def = resolveListenConfig({}, false);
  assert.equal(def.target, 3000);
  assert.equal(def.host, '0.0.0.0');
  assert.equal(def.isPassenger, false);

  const custom = resolveListenConfig({ PORT: '4567', HOST: '127.0.0.1' }, false);
  assert.equal(custom.target, 4567);
  assert.equal(custom.host, '127.0.0.1');

  const sock = resolveListenConfig({ PORT: '/tmp/passenger.sock' }, false);
  assert.equal(sock.target, '/tmp/passenger.sock');
  assert.equal(sock.host, null);

  const passengerDefault = resolveListenConfig({}, true);
  assert.equal(passengerDefault.target, 'passenger');
  assert.equal(passengerDefault.host, null);
  assert.equal(passengerDefault.isPassenger, true);

  const passengerWithPort = resolveListenConfig({ PORT: '5001' }, true);
  assert.equal(passengerWithPort.target, 'passenger');
  assert.equal(passengerWithPort.host, null);
  assert.equal(passengerWithPort.isPassenger, true);

  const winPipe = resolveListenConfig({ PORT: '\\\\.\\pipe\\resipro' }, false);
  assert.equal(winPipe.target, '\\\\.\\pipe\\resipro');
  assert.equal(winPipe.host, null);

  assert.throws(() => resolveListenConfig({ PORT: 'abc' }, false), /Invalid PORT/);
  assert.throws(() => resolveListenConfig({ PORT: '0' }, false), /between 1 and 65535/);
  assert.throws(() => resolveListenConfig({ PORT: '99999' }, false), /between 1 and 65535/);
  assert.throws(() => resolveListenConfig({ PORT: '-5' }, false), /Invalid PORT/);
});

test('resolveFrontendPaths returns absolute paths, prefers dist/, and falls back to public/', () => {
  const projectRoot = path.resolve(__dirname, '..');
  const livePaths = resolveFrontendPaths(projectRoot);
  assert.equal(path.isAbsolute(livePaths.frontendDir), true);
  assert.equal(path.isAbsolute(livePaths.indexHtmlPath), true);
  assert.equal(path.isAbsolute(livePaths.threeVendorDir), true);
  assert.equal(fs.existsSync(livePaths.indexHtmlPath), true);

  // Temporary folder with dist/index.html should select dist/
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'resipro-paths-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'dist', 'index.html'), '<!doctype html>');
    const distPaths = resolveFrontendPaths(tmpDir);
    assert.equal(distPaths.usingDist, true);
    assert.equal(distPaths.frontendDir, path.resolve(tmpDir, 'dist'));
    assert.equal(distPaths.indexHtmlPath, path.resolve(tmpDir, 'dist', 'index.html'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Temporary folder without dist/index.html should fall back to public/
  const pubTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'resipro-pub-'));
  try {
    fs.mkdirSync(path.join(pubTmpDir, 'public'), { recursive: true });
    fs.writeFileSync(path.join(pubTmpDir, 'public', 'index.html'), '<!doctype html>');
    const pubPaths = resolveFrontendPaths(pubTmpDir);
    assert.equal(pubPaths.usingDist, false);
    assert.equal(pubPaths.frontendDir, path.resolve(pubTmpDir, 'public'));
    assert.equal(pubPaths.indexHtmlPath, path.resolve(pubTmpDir, 'public', 'index.html'));
  } finally {
    fs.rmSync(pubTmpDir, { recursive: true, force: true });
  }
});

test('resolveJwtSecret enforces >=32 bytes in production and uses random CSPRNG ephemeral fallback in dev', () => {
  const strong = 'a'.repeat(32);
  const configured = resolveJwtSecret({ JWT_SECRET: strong, NODE_ENV: 'production' });
  assert.equal(configured.secret, strong);
  assert.equal(configured.ephemeral, false);
  assert.equal(configured.weak, false);

  assert.throws(() => resolveJwtSecret({ NODE_ENV: 'production' }), /JWT_SECRET must be set/);
  assert.throws(() => resolveJwtSecret({ JWT_SECRET: 'too-short-secret', NODE_ENV: 'production' }), /at least 32 bytes/);

  const weakDev = resolveJwtSecret({ JWT_SECRET: 'super-secret-value' });
  assert.equal(weakDev.secret, 'super-secret-value');
  assert.equal(weakDev.ephemeral, false);
  assert.equal(weakDev.weak, true);

  const eph1 = resolveJwtSecret({});
  const eph2 = resolveJwtSecret({});
  assert.equal(eph1.ephemeral, true);
  assert.equal(eph1.weak, false);
  assert.equal(eph1.secret.length, 64);
  assert.notEqual(eph1.secret, eph2.secret);
  assert.notEqual(eph1.secret, 'resipro-v2-dev-secret-key');
});

test('resolveBaseUrl validates scheme and rejects missing, malformed, or credentialed URLs', () => {
  assert.equal(resolveBaseUrl({ BASE_URL: 'https://resipro.ir///', NODE_ENV: 'production' }), 'https://resipro.ir');
  assert.equal(resolveBaseUrl({ BASE_URL: 'http://resipro.ir', NODE_ENV: 'production' }), null);
  assert.equal(resolveBaseUrl({ NODE_ENV: 'production' }), null);
  assert.equal(resolveBaseUrl({ BASE_URL: 'https://user:pass@resipro.ir', NODE_ENV: 'production' }), null);
  assert.equal(resolveBaseUrl({ BASE_URL: 'not-a-url', NODE_ENV: 'development' }), null);
  assert.equal(resolveBaseUrl({ BASE_URL: 'http://localhost:3000/', NODE_ENV: 'development' }), 'http://localhost:3000');
});

test('getPaymentConfig reads gateway keys, ZarinPal sandbox flag, and falls back to sandbox on invalid mode', () => {
  const liveZp = getPaymentConfig({
    PAYMENT_MODE: 'zarinpal',
    ZARINPAL_MERCHANT: 'merchant-123',
    ZARINPAL_SANDBOX: 'false'
  });
  assert.equal(liveZp.mode, 'zarinpal');
  assert.equal(liveZp.zarinpalMerchant, 'merchant-123');
  assert.equal(liveZp.zarinpalSandbox, false);
  assert.equal(liveZp.zarinpalRequestUrl, 'https://api.zarinpal.com/pg/v4/payment/request.json');
  assert.equal(liveZp.zarinpalStartPayBase, 'https://www.zarinpal.com/pg/StartPay');

  const sbxZp = getPaymentConfig({
    PAYMENT_MODE: 'zarinpal',
    ZARINPAL_MERCHANT: 'merchant-sbx',
    ZARINPAL_SANDBOX: 'true'
  });
  assert.equal(sbxZp.zarinpalSandbox, true);
  assert.equal(sbxZp.zarinpalRequestUrl, 'https://sandbox.zarinpal.com/pg/v4/payment/request.json');
  assert.equal(sbxZp.zarinpalStartPayBase, 'https://sandbox.zarinpal.com/pg/StartPay');

  assert.equal(getPaymentConfig({ PAYMENT_MODE: 'unknown-gateway' }).mode, 'sandbox');
  assert.equal(getPaymentConfig({}).mode, 'sandbox');
  assert.equal(getPaymentConfig({ NODE_ENV: 'production' }).mode, 'disabled');
  assert.equal(getPaymentConfig({ NODE_ENV: 'production', PAYMENT_MODE: 'sandbox' }).mode, 'disabled');
  assert.equal(getPaymentConfig({ NODE_ENV: 'production', PAYMENT_MODE: 'zibal' }).mode, 'zibal');
});

test('safeSecretEqual performs exact match, rejects empty/non-strings, and handles Unicode/length mismatch', () => {
  assert.equal(safeSecretEqual('my-admin-code', 'my-admin-code'), true);
  assert.equal(safeSecretEqual('رمز-عبور-امن-۵۴', 'رمز-عبور-امن-۵۴'), true);
  assert.equal(safeSecretEqual('wrong', 'my-admin-code'), false);
  assert.equal(safeSecretEqual('رمز-عبور-امن-۵۴', 'رمز-عبور-امن-۵۳'), false);
  assert.equal(safeSecretEqual('', ''), false);
  assert.equal(safeSecretEqual(null, 'secret'), false);
  assert.equal(safeSecretEqual(undefined, 'secret'), false);
  assert.equal(safeSecretEqual({}, {}), false);
  assert.equal(safeSecretEqual(12345, '12345'), false);
});

test('loader.cjs points to existing server.js entry file', () => {
  const projectRoot = path.resolve(__dirname, '..');
  const loaderPath = path.resolve(projectRoot, 'loader.cjs');
  const serverPath = path.resolve(projectRoot, 'server.js');
  assert.equal(fs.existsSync(loaderPath), true);
  assert.equal(fs.existsSync(serverPath), true);
  const loaderSrc = fs.readFileSync(loaderPath, 'utf8');
  assert.match(loaderSrc, /path\.resolve\(__dirname,\s*'server\.js'\)/);
});
