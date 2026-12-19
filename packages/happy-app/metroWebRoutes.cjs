'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/**
 * Critical-path Expo Router files loaded synchronously in the Web entry chunk:
 * root/app/share layouts plus `/` and `/new`. Every other route file under
 * `sources/app` is deferred into a single lazy Web chunk so `/new` skips
 * session/project/settings/dev code without re-triggering Metro's eager
 * `__common-*.js` extraction.
 */
const CORE_WEB_ROUTE_REGEX = /^\.\/(?:(?:.+\/)?_layout|\(app\)\/index|\(app\)\/new\/index)\.[tj]sx?$/;

const EXCLUDED_WEB_ROUTE_REGEX = /^(?:\.\/)(?:\+html\.[tj]sx?$|.*(?:\+api|\+middleware|\+native-intent)\.[tj]sx?$|.*\.test\.[cm]?[jt]sx?$|.*\.d\.ts$|.*\.(?:ios|android|native)\.[tj]sx?$)/;

const ROUTE_EXT_REGEX = /\.[tj]sx?$/;

function toPosixKey(relativePath) {
  return `./${String(relativePath || '').replace(/\\/g, '/')}`;
}

function isCoreWebRouteKey(key) {
  return CORE_WEB_ROUTE_REGEX.test(key);
}

function isDeferredWebRouteKey(key) {
  if (!ROUTE_EXT_REGEX.test(key)) {
    return false;
  }
  if (EXCLUDED_WEB_ROUTE_REGEX.test(key)) {
    return false;
  }
  return !CORE_WEB_ROUTE_REGEX.test(key);
}

function scanWebDeferredRouteKeys(appDir) {
  const keys = [];

  function walk(dir) {
    if (!fs.existsSync(dir)) {
      return;
    }
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const key = toPosixKey(path.relative(appDir, fullPath));
        if (isDeferredWebRouteKey(key)) {
          keys.push(key);
        }
      }
    }
  }

  walk(appDir);
  keys.sort();
  return keys;
}

function computeWebRouteKeysHash(keys) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(keys))
    .digest('hex')
    .slice(0, 8);
}

module.exports = {
  CORE_WEB_ROUTE_REGEX,
  EXCLUDED_WEB_ROUTE_REGEX,
  computeWebRouteKeysHash,
  isCoreWebRouteKey,
  isDeferredWebRouteKey,
  scanWebDeferredRouteKeys,
};
