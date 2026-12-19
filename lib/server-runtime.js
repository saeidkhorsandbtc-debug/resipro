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
    return {
      target: rawPort || 'passenger',
      host: null,
      isPassenger: true
    };
  }

  if (rawPort && !/^\d+$/.test(rawPort)) {
    // Named pipe or Unix domain socket path
    return {
      target: rawPort,
      host: null,
      isPassenger: false
    };
  }

  const numericPort = rawPort ? Number(rawPort) : 3000;
  const port = Number.isInteger(numericPort) && numericPort > 0 && numericPort <= 65535 ? numericPort : 3000;
  const host = String(env.HOST || '0.0.0.0').trim() || '0.0.0.0';

  return {
    target: port,
    host,
    isPassenger: false
  };
}

/**
 * Reads JWT signing secret strictly from runtime environment, falling back only to
 * an ephemeral per-process CSPRNG key (never a hardcoded literal secret).
 */
function resolveJwtSecret(env = process.env) {
  const configured = String(env.JWT_SECRET || '').trim();
  if (configured) {
    return { secret: configured, ephemeral: false };
  }
  return {
    secret: crypto.randomBytes(32).toString('hex'),
    ephemeral: true
  };
}

/**
 * Reads payment gateway configuration strictly from runtime environment variables.
 */
function getPaymentConfig(env = process.env) {
  const mode = String(env.PAYMENT_MODE || 'sandbox').trim().toLowerCase();
  const zibalMerchant = String(env.ZIBAL_MERCHANT || '').trim();
  const zarinpalMerchant = String(env.ZARINPAL_MERCHANT || '').trim();
  const zarinpalSandbox = String(env.ZARINPAL_SANDBOX || '').trim().toLowerCase() === 'true';
  const zarinpalApiHost = zarinpalSandbox ? 'https://sandbox.zarinpal.com' : 'https://api.zarinpal.com';
  const zarinpalStartHost = zarinpalSandbox ? 'https://sandbox.zarinpal.com' : 'https://www.zarinpal.com';

  return {
    mode: ['sandbox', 'zibal', 'zarinpal'].includes(mode) ? mode : 'sandbox',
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
 */
function safeSecretEqual(provided, expected) {
  const a = String(provided || '');
  const b = String(expected || '');
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Canonicalizes an Iranian mobile number to `09xxxxxxxxx` form.
 * Accepts Persian/Arabic digits, spaces/dashes/parentheses separators, and
 * international prefixes (+98, 0098, 98). Returns '' for empty/garbage input
 * (callers validate the final format).
 */
function normalizePhone(phone) {
  if (!phone) return '';
  const fa = '۰۱۲۳۴۵۶۷۸۹';
  const ar = '٠١٢٣٤٥٦٧٨٩';
  let s = String(phone)
    .replace(/[۰-۹]/g, (d) => fa.indexOf(d))
    .replace(/[٠-٩]/g, (d) => ar.indexOf(d))
    .replace(/[\s\-().]/g, '')
    .trim();
  if (s.startsWith('+98')) s = '0' + s.slice(3);
  else if (s.startsWith('0098')) s = '0' + s.slice(4);
  else if (/^98\d{10}$/.test(s)) s = '0' + s.slice(2);
  return s;
}

/**
 * Strict integer parser for API inputs. Unlike Number(value), this rejects
 * null/undefined/booleans/arrays/objects/floats/empty strings instead of
 * silently coercing them (Number(null) === 0, Number(true) === 1, ...),
 * which previously turned a missing answer into "option 0".
 * Accepts: integer numbers and canonical integer strings ("2", "-1").
 * Returns null when the value is not a strict integer.
 */
function parseStrictInt(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value : null;
  }
  if (typeof value === 'string') {
    const t = value.trim();
    if (!/^-?\d+$/.test(t)) return null;
    return Number(t);
  }
  return null;
}

/**
 * Strict integer bounded to [min, max]; returns null when invalid/out of range.
 */
function parseBoundedInt(value, min, max) {
  const n = parseStrictInt(value);
  if (n === null || n < min || n > max) return null;
  return n;
}

module.exports = {
  resolveFrontendPaths,
  resolveListenConfig,
  resolveJwtSecret,
  getPaymentConfig,
  safeSecretEqual,
  normalizePhone,
  parseStrictInt,
  parseBoundedInt
};
