import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const require = createRequire(import.meta.url);

describe('zodLocalesShim and Metro resolution', () => {
    it('exports callable English and Simplified Chinese Zod v4 locales only', () => {
        const shim = require('./zodLocalesShim.cjs') as Record<string, () => { localeError: unknown }>;
        expect(Object.keys(shim).sort()).toEqual(['en', 'zhCN']);
        expect(typeof shim.en().localeError).toBe('function');
        expect(typeof shim.zhCN().localeError).toBe('function');
    });

    it('keeps default Zod validation and error formatting functional', () => {
        const result = z.string().min(3).safeParse('a');
        expect(result.success).toBe(false);
        if (!result.success) {
            expect(result.error.issues[0]?.message).toContain('3');
        }
    });

    it('pins happy-wire and root zod to CJS and redirects zod locales in metro.config.js', () => {
        const metroConfigPath = path.resolve(__dirname, '../../metro.config.js');
        const config = require(metroConfigPath) as {
            resolver: {
                resolveRequest: (
                    context: { resolveRequest: (ctx: unknown, mod: string, platform: string) => { filePath: string; type: string } },
                    moduleName: string,
                    platform: string,
                ) => { filePath: string; type: string };
            };
        };
        const zodDir = path.dirname(require.resolve('zod'));
        const stubContext = {
            resolveRequest: (_ctx: unknown, mod: string) => ({
                filePath: mod,
                type: 'sourceFile',
            }),
        };

        const wireRes = config.resolver.resolveRequest(stubContext, '@slopus/happy-wire', 'web');
        expect(wireRes.filePath.endsWith(path.join('packages', 'happy-wire', 'dist', 'index.cjs'))).toBe(true);

        const aiServicesRes = config.resolver.resolveRequest(stubContext, '@slopus/happy-wire/ai-services', 'web');
        expect(aiServicesRes.filePath.endsWith(path.join('packages', 'happy-wire', 'dist', 'aiServices.cjs'))).toBe(true);

        const zodEsmRes = config.resolver.resolveRequest(stubContext, path.join(zodDir, 'index.js'), 'web');
        expect(zodEsmRes.filePath.endsWith(path.join('zod', 'index.cjs'))).toBe(true);

        const localesRes = config.resolver.resolveRequest(stubContext, path.join(zodDir, 'v4', 'locales', 'index.cjs'), 'web');
        expect(localesRes.filePath.endsWith(path.join('sources', 'utils', 'zodLocalesShim.cjs'))).toBe(true);

        // Nested package zod (e.g. v3 inside another dependency) must remain untouched.
        const nestedZodPath = '/virtual/node_modules/privacy-kit/node_modules/zod/index.js';
        const nestedRes = config.resolver.resolveRequest(stubContext, nestedZodPath, 'web');
        expect(nestedRes.filePath).toBe(nestedZodPath);
    });
});
