'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * Resolves absolute paths for frontend static assets and SPA entry HTML.
 * Supports built `dist/` folders automatically while falling back to `public/`.
 */
function resolveFrontendPaths(rootDir) {
  const baseDir = path.resolve(rootDir);
  const distDir = path.resolve(baseDir, 'dist');
  const distIndex = path.resolve(distDir, 'index.html');
  const publicDir = path.resolve(baseDir, 'public');
  const publicIndex = path.resolve(publicDir, 'index.html');

  const useDist = fs.existsSync(distIndex);
  const frontendDir = useDist ? distDir : publicDir;
  const indexHtmlPath = useDist ? distIndex : publicIndex;
  const threeVendorDir = path.resolve(baseDir, 'node_modules', 'three', 'build');

  return {
    rootDir: baseDir,
    frontendDir,
    indexHtmlPath,
    threeVendorDir,
    usingDist: useDist
  };
}

/**
 * Computes safe Express listen configuration compatible with both
 * cPanel Phusion Passenger (socket/pipe interception) and standard Node hosting.
 */
function resolveListenConfig(env = process.env, isPassenger = typeof globalThis.PhusionPassenger !== 'undefined') {
  const rawPort = String(env.PORT || '').trim();

  if (isPassenger) {
    // With PhusionPassenger.configure({ autoInstall: false }), Passenger only intercepts 'passenger'
    return {
      target: 'passenger',
      host: null,
      isPassenger: true
    };
  }

  if (rawPort && !/^\d+$/.test(rawPort)) {
    // Only allow explicit Unix domain socket or Windows named pipe paths
    const isSocketPath =
      rawPort.startsWith('/') ||
      rawPort.startsWith('./') ||
      rawPort.startsWith('../') ||
      rawPort.startsWith('\\\\.\\pipe\\') ||
      rawPort.endsWith('.sock');
    if (!isSocketPath) {
      throw new Error(`Invalid PORT value: "${rawPort}". Expected integer 1-65535 or socket path.`);
    }
    return {
      target: rawPort,
      host: null,
      isPassenger: false
    };
  }

  const numericPort = rawPort ? Number(rawPort) : 3000;
  if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) {
    throw new Error(`PORT must be an integer between 1 and 65535 (got "${rawPort}").`);
  }
  const port = numericPort;
  const host = String(env.HOST || '0.0.0.0').trim() || '0.0.0.0';

  return {
    target: port,
    host,
    isPassenger: false
  };
}

/**
 * Reads JWT signing secret strictly from runtime environment.
 * In production, requires JWT_SECRET to be set and at least 32 bytes.
 * Outside production, falls back to an ephemeral per-process CSPRNG key.
 */
function resolveJwtSecret(env = process.env) {
  const configured = String(env.JWT_SECRET || '').trim();
  const isProduction = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';

  if (configured) {
    const byteLen = Buffer.byteLength(configured, 'utf8');
    if (byteLen < 32) {
      if (isProduction) {
        throw new Error('JWT_SECRET must be at least 32 bytes in production.');
      }
      return { secret: configured, ephemeral: false, weak: true };
    }
    return { secret: configured, ephemeral: false, weak: false };
  }

  if (isProduction) {
    throw new Error('JWT_SECRET must be set (minimum 32 bytes) in production.');
  }

  return {
    secret: crypto.randomBytes(32).toString('hex'),
    ephemeral: true,
    weak: false
  };
}

/**
 * Validates and normalizes BASE_URL for payment gateway callbacks.
 * Never falls back to untrusted request Host/protocol headers.
 * In production, requires an https:// URL.
 */
function resolveBaseUrl(env = process.env) {
  const raw = String(env.BASE_URL || '').trim();
  if (!raw) return null;
  const isProduction = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (isProduction) {
    if (parsed.protocol !== 'https:') return null;
  } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Reads payment gateway configuration strictly from runtime environment variables.
 */
function getPaymentConfig(env = process.env) {
  const isProduction = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const rawMode = String(env.PAYMENT_MODE || '').trim().toLowerCase();
  const allowedModes = isProduction ? ['zibal', 'zarinpal'] : ['sandbox', 'zibal', 'zarinpal'];
  const mode = allowedModes.includes(rawMode) ? rawMode : (isProduction ? 'disabled' : 'sandbox');
  const zibalMerchant = String(env.ZIBAL_MERCHANT || '').trim();
  const zarinpalMerchant = String(env.ZARINPAL_MERCHANT || '').trim();
  const zarinpalSandbox = String(env.ZARINPAL_SANDBOX || '').trim().toLowerCase() === 'true';
  const zarinpalApiHost = zarinpalSandbox ? 'https://sandbox.zarinpal.com' : 'https://api.zarinpal.com';
  const zarinpalStartHost = zarinpalSandbox ? 'https://sandbox.zarinpal.com' : 'https://www.zarinpal.com';

  return {
    mode,
    zibalMerchant,
    zarinpalMerchant,
    zarinpalSandbox,
    zarinpalRequestUrl: `${zarinpalApiHost}/pg/v4/payment/request.json`,
    zarinpalVerifyUrl: `${zarinpalApiHost}/pg/v4/payment/verify.json`,
    zarinpalStartPayBase: `${zarinpalStartHost}/pg/StartPay`
  };
}

/**
 * Constant-time string comparison helper for admin passcodes.
 * Hashes both values with SHA-256 to eliminate length-mismatch timing leaks.
 */
function safeSecretEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!provided || !expected) return false;
  const hashA = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

module.exports = {
  resolveFrontendPaths,
  resolveListenConfig,
  resolveJwtSecret,
  resolveBaseUrl,
  getPaymentConfig,
  safeSecretEqual
};
