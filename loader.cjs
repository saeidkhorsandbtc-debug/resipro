'use strict';

/**
 * cPanel Phusion Passenger CommonJS Entry Bootstrapper (loader.cjs)
 * Safely loads .env relative to the application root and starts server.js
 * with async error logging, compatible with both CommonJS and ESM entry files.
 */
const path = require('path');
const { pathToFileURL } = require('url');

if (typeof PhusionPassenger !== 'undefined') {
  PhusionPassenger.configure({ autoInstall: false });
}

try {
  require('dotenv').config({ path: path.resolve(__dirname, '.env') });
} catch (envErr) {
  console.warn('⚠️ dotenv could not load .env from application root:', envErr.message);
}

async function bootstrap() {
  const entryPath = path.resolve(__dirname, 'server.js');
  try {
    const mod = await import(pathToFileURL(entryPath).href);
    const serverExports = mod?.default && typeof mod.default.start === 'function' ? mod.default : mod;
    if (serverExports && typeof serverExports.start === 'function') {
      await serverExports.start();
    }
  } catch (err) {
    console.error('❌ Failed to bootstrap server.js via loader.cjs:', err);
    process.exitCode = 1;
  }
}

bootstrap();
