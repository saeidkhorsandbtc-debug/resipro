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
  getPaymentConfig,
  safeSecretEqual,
  normalizePhone,
  parseStrictInt,
  parseBoundedInt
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
  assert.equal(passengerWithPort.target, '5001');
  assert.equal(passengerWithPort.host, null);
  assert.equal(passengerWithPort.isPassenger, true);
});

test('resolveFrontendPaths returns absolute paths and prefers dist/ when dist/index.html exists', () => {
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
});

test('resolveJwtSecret reads env var strictly and uses random CSPRNG ephemeral fallback when unset', () => {
  const configured = resolveJwtSecret({ JWT_SECRET: 'super-secret-value' });
  assert.equal(configured.secret, 'super-secret-value');
  assert.equal(configured.ephemeral, false);

  const eph1 = resolveJwtSecret({});
  const eph2 = resolveJwtSecret({});
  assert.equal(eph1.ephemeral, true);
  assert.equal(eph1.secret.length, 64);
  assert.notEqual(eph1.secret, eph2.secret);
  assert.notEqual(eph1.secret, 'resipro-v2-dev-secret-key');
});

test('getPaymentConfig reads gateway keys and ZarinPal sandbox flag strictly from env', () => {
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
});

test('safeSecretEqual performs exact match and rejects empty strings', () => {
  assert.equal(safeSecretEqual('my-admin-code', 'my-admin-code'), true);
  assert.equal(safeSecretEqual('wrong', 'my-admin-code'), false);
  assert.equal(safeSecretEqual('', ''), false);
});

test('parseStrictInt/parseBoundedInt reject Number() coercion traps (null/true/[]/floats)', () => {
  // Accepted: real integers and canonical digit strings
  assert.equal(parseStrictInt(0), 0);
  assert.equal(parseStrictInt(3), 3);
  assert.equal(parseStrictInt('2'), 2);
  assert.equal(parseStrictInt(' -1 '), -1);
  // Rejected: values Number() would silently coerce to a valid option index
  assert.equal(parseStrictInt(null), null); // Number(null) === 0
  assert.equal(parseStrictInt(undefined), null);
  assert.equal(parseStrictInt(true), null); // Number(true) === 1
  assert.equal(parseStrictInt(false), null);
  assert.equal(parseStrictInt([]), null); // Number([]) === 0
  assert.equal(parseStrictInt(['2']), null);
  assert.equal(parseStrictInt({}), null);
  assert.equal(parseStrictInt(''), null);
  assert.equal(parseStrictInt('x'), null);
  assert.equal(parseStrictInt(1.5), null);
  assert.equal(parseStrictInt('1.5'), null);
  assert.equal(parseStrictInt(NaN), null);

  assert.equal(parseBoundedInt(0, 0, 3), 0);
  assert.equal(parseBoundedInt(3, 0, 3), 3);
  assert.equal(parseBoundedInt(4, 0, 3), null);
  assert.equal(parseBoundedInt(-1, 0, 3), null);
  assert.equal(parseBoundedInt(null, 0, 3), null);
  assert.equal(parseBoundedInt(true, 0, 3), null);
});

test('normalizePhone canonicalizes +98/0098/98 prefixes, separators, and Persian digits', () => {
  assert.equal(normalizePhone('09121112222'), '09121112222');
  assert.equal(normalizePhone('+989121112222'), '09121112222');
  assert.equal(normalizePhone('00989121112222'), '09121112222');
  assert.equal(normalizePhone('989121112222'), '09121112222');
  assert.equal(normalizePhone('0912-111-2222'), '09121112222');
  assert.equal(normalizePhone('0912 111 2222'), '09121112222');
  assert.equal(normalizePhone('۰۹۱۲۱۱۱۲۲۲۲'), '09121112222');
  assert.equal(normalizePhone('+98 912 111 2222'), '09121112222');
  assert.equal(normalizePhone(''), '');
  assert.equal(normalizePhone(null), '');
  // Garbage stays garbage (registration regex rejects it downstream)
  assert.match(normalizePhone('12345'), /^12345$/);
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
