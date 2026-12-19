'use strict';

function unwrapDefault(mod) {
  return mod && mod.__esModule && mod.default ? mod.default : mod;
}

// Keep only English and Simplified Chinese Zod v4 locales instead of pulling
// all 60+ locale tables (~300 KB raw) into every Metro bundle. Default English
// error formatting in zod/v4/classic/schemas.cjs imports zod/v4/locales/en.cjs
// directly and continues working unchanged.
const en = unwrapDefault(require('zod/v4/locales/en.cjs'));
const zhCN = unwrapDefault(require('zod/v4/locales/zh-CN.cjs'));

Object.defineProperty(exports, '__esModule', { value: true });
exports.en = en;
exports.zhCN = zhCN;
Object.freeze(exports);
