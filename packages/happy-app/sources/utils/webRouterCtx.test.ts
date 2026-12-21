import fs from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const appPackageDir = path.resolve(__dirname, '../..');
const appRoutesDir = path.resolve(appPackageDir, 'sources/app');
const metroWebRoutes = require(path.join(appPackageDir, 'metroWebRoutes.cjs')) as {
    CORE_WEB_ROUTE_REGEX: RegExp;
    EXCLUDED_WEB_ROUTE_REGEX: RegExp;
    computeWebRouteKeysHash: (keys: string[]) => string;
    isCoreWebRouteKey: (key: string) => boolean;
    isDeferredWebRouteKey: (key: string) => boolean;
    scanWebDeferredRouteKeys: (appDir: string) => string[];
};

function extractContextFilterRegex(filePath: string): RegExp {
    const source = fs.readFileSync(filePath, 'utf8');
    const match = source.match(/\.context\(\s*'\.\.\/app',\s*true,\s*(\/[^\n]+\/),\s*'sync'/);
    if (!match) {
        throw new Error(`Could not extract require.context RegExp from ${filePath}`);
    }
    const literal = match[1];
    return new RegExp(literal.slice(1, -1));
}

function collectAllFilesUnderApp(dir: string, root = dir): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...collectAllFilesUnderApp(fullPath, root));
        } else if (entry.isFile()) {
            out.push(`./${path.relative(root, fullPath).replace(/\\/g, '/')}`);
        }
    }
    return out.sort();
}

describe('metroWebRoutes and Web expo-router/_ctx splitting', () => {
    it('classifies core routes synchronously and defers all other Web route files', () => {
        const deferredKeys = metroWebRoutes.scanWebDeferredRouteKeys(appRoutesDir);

        expect(deferredKeys.length).toBeGreaterThanOrEqual(60);
        // Core layouts + / + /new stay synchronous in the entry chunk
        expect(deferredKeys).not.toContain('./_layout.tsx');
        expect(deferredKeys).not.toContain('./(app)/_layout.tsx');
        expect(deferredKeys).not.toContain('./(app)/index.tsx');
        expect(deferredKeys).not.toContain('./(app)/new/index.tsx');
        expect(deferredKeys).not.toContain('./share/_layout.tsx');

        // Special Expo / test / native-only files stay excluded
        expect(deferredKeys).not.toContain('./+html.tsx');
        expect(deferredKeys.some((key) => /\.test\.[cm]?[jt]sx?$/.test(key))).toBe(false);
        expect(deferredKeys.some((key) => /\.(?:ios|android|native)\.[tj]sx?$/.test(key))).toBe(false);

        // Heavy non-/new routes are deferred
        expect(deferredKeys).toContain('./(app)/session/[id].tsx');
        expect(deferredKeys).toContain('./(app)/projects.tsx');
        expect(deferredKeys).toContain('./(app)/scheduled-tasks.tsx');
        expect(deferredKeys).toContain('./(app)/settings/index.tsx');
        expect(deferredKeys).toContain('./(app)/dev/index.tsx');
        expect(deferredKeys).toContain('./share/[publicId].tsx');

        // Future nested layouts stay synchronous automatically
        expect(metroWebRoutes.isCoreWebRouteKey('./(app)/nested/_layout.tsx')).toBe(true);
        expect(metroWebRoutes.isDeferredWebRouteKey('./(app)/nested/_layout.tsx')).toBe(false);
        expect(metroWebRoutes.isDeferredWebRouteKey('./(app)/types.d.ts')).toBe(false);
    });

    it('keeps require.context regexes in webRouterCtx.web.ts and webDeferredRoutes.web.ts in exact lockstep with metroWebRoutes.cjs', () => {
        const coreContextRegex = extractContextFilterRegex(
            path.join(appPackageDir, 'sources/utils/webRouterCtx.web.ts')
        );
        const deferredContextRegex = extractContextFilterRegex(
            path.join(appPackageDir, 'sources/utils/webDeferredRoutes.web.ts')
        );

        const allKeys = collectAllFilesUnderApp(appRoutesDir);
        const scannedDeferred = metroWebRoutes.scanWebDeferredRouteKeys(appRoutesDir);
        const regexCore = allKeys.filter((key) => coreContextRegex.test(key));
        const regexDeferred = allKeys.filter((key) => deferredContextRegex.test(key));

        expect(regexCore).toEqual([
            './(app)/_layout.tsx',
            './(app)/index.tsx',
            './(app)/new/index.tsx',
            './_layout.tsx',
            './share/_layout.tsx',
        ]);
        expect(regexDeferred).toEqual(scannedDeferred);

        // Core and deferred sets must be strictly disjoint
        const coreSet = new Set(regexCore);
        expect(regexDeferred.filter((key) => coreSet.has(key))).toEqual([]);
    });

    it('redirects expo-router/_ctx to webRouterCtx.web.ts only on web and publishes route keys env + cacheVersion hash', () => {
        const metroConfig = require(path.join(appPackageDir, 'metro.config.js'));
        const expectedKeys = metroWebRoutes.scanWebDeferredRouteKeys(appRoutesDir);
        const expectedHash = metroWebRoutes.computeWebRouteKeysHash(expectedKeys);

        expect(JSON.parse(process.env.EXPO_PUBLIC_PAWS_WEB_DEFERRED_ROUTE_KEYS || '[]')).toEqual(
            expectedKeys
        );
        expect(metroConfig.cacheVersion).toContain(expectedHash);

        const fallback = vi.fn((_ctx, moduleName: string, platform: string) => ({
            type: 'sourceFile',
            filePath: `/default/${platform}/${moduleName}`,
        }));

        const webResolved = metroConfig.resolver.resolveRequest(
            { resolveRequest: fallback },
            'expo-router/_ctx',
            'web'
        );
        expect(webResolved).toEqual({
            type: 'sourceFile',
            filePath: path.join(appPackageDir, 'sources/utils/webRouterCtx.web.ts'),
        });

        const androidResolved = metroConfig.resolver.resolveRequest(
            { resolveRequest: fallback },
            'expo-router/_ctx',
            'android'
        );
        expect(androidResolved.filePath).not.toBe(
            path.join(appPackageDir, 'sources/utils/webRouterCtx.web.ts')
        );

        const iosResolved = metroConfig.resolver.resolveRequest(
            { resolveRequest: fallback },
            'expo-router/_ctx',
            'ios'
        );
        expect(iosResolved.filePath).not.toBe(
            path.join(appPackageDir, 'sources/utils/webRouterCtx.web.ts')
        );
    });

    it('eagerly preloads deferred routes only for non-core web paths so /new keeps zero eager regression while /projects avoids serial waterfall', () => {
        const source = fs.readFileSync(path.join(appPackageDir, 'sources/utils/webRouterCtx.web.ts'), 'utf8');
        expect(source).toContain('shouldPreloadDeferredRoutes');
        expect(source).toContain("normalized !== '/' && normalized !== '/new'");
        expect(source).toContain('void loadDeferredRoutesCtx().catch(() => undefined)');
    });
});
