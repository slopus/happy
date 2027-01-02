import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
    bundledLanguages,
    bundledThemes,
    createHighlighter,
    createJavaScriptRegexEngine,
    createOnigurumaEngine,
    loadWasm,
} from './shikiWebShim.web';

const require = createRequire(import.meta.url);

describe('shikiWebShim.web', () => {
    it('exposes the two Paws diff themes with matching names', async () => {
        expect(Object.keys(bundledThemes).sort()).toEqual([
            'github-dark-default',
            'github-light-default',
        ]);

        const dark = await bundledThemes['github-dark-default']();
        const light = await bundledThemes['github-light-default']();
        expect(dark.default.name).toBe('github-dark-default');
        expect(light.default.name).toBe('github-light-default');
    });

    it('highlights bundled languages, Pierre filename aliases, and falls back to plain text for exotic languages', async () => {
        expect(Object.prototype.hasOwnProperty.call(bundledLanguages, 'typescript')).toBe(true);
        expect(Object.prototype.hasOwnProperty.call(bundledLanguages, 'zsh')).toBe(true);
        expect(Object.prototype.hasOwnProperty.call(bundledLanguages, 'cmd')).toBe(true);
        expect(Object.prototype.hasOwnProperty.call(bundledLanguages, 'tf')).toBe(true);
        expect(Object.prototype.hasOwnProperty.call(bundledLanguages, 'cobol')).toBe(true);

        // Prototype / thenable keys must never look like bundled languages.
        for (const forbidden of ['__proto__', 'constructor', 'prototype', 'toString', 'then', '__esModule']) {
            expect(Object.prototype.hasOwnProperty.call(bundledLanguages, forbidden)).toBe(false);
            expect(bundledLanguages[forbidden]).toBeUndefined();
        }

        const highlighter = await createHighlighter({
            themes: ['github-dark-default', 'github-light-default'],
            langs: ['typescript', 'vue', 'zsh', 'rust', 'cmd', 'tf', 'cobol'],
            engine: createJavaScriptRegexEngine(),
        });

        try {
            const tsHtml = highlighter.codeToHtml('export const answer: number = 42;', {
                lang: 'typescript',
                theme: 'github-dark-default',
            });
            expect(tsHtml).toContain('answer');
            expect(tsHtml).toContain('style="color:');

            const cmdHtml = highlighter.codeToHtml('@echo off\necho hello', {
                lang: 'cmd',
                theme: 'github-light-default',
            });
            expect(cmdHtml).toContain('echo');

            const tfHtml = highlighter.codeToHtml('resource "aws_s3_bucket" "b" {}', {
                lang: 'tf',
                theme: 'github-dark-default',
            });
            expect(tfHtml).toContain('aws_s3_bucket');

            const vueHtml = highlighter.codeToHtml('<template><div>{{ msg }}</div></template>', {
                lang: 'vue',
                theme: 'github-dark-default',
            });
            expect(vueHtml).toContain('template');

            // Unlisted exotic language falls back gracefully to plain text instead of throwing.
            const cobolHtml = highlighter.codeToHtml('DISPLAY "HELLO WORLD".', {
                lang: 'cobol',
                theme: 'github-dark-default',
            });
            expect(cobolHtml).toContain('DISPLAY');
        } finally {
            highlighter.dispose();
        }
    });

    it('falls back createOnigurumaEngine to the JS regex engine without WASM', async () => {
        await expect(loadWasm()).resolves.toBeUndefined();
        const engine = await createOnigurumaEngine({});
        expect(typeof engine.createScanner).toBe('function');
    });
});

describe('metroChunkPolicy and Metro Web resolution', () => {
    it('matches only nested lazy Mermaid/ELK/Pierre subtrees across POSIX and Windows paths', () => {
        const policy = require('../../metroChunkPolicy.cjs') as {
            shouldCollapseNestedAsyncModule: (p: string) => boolean;
        };

        expect(policy.shouldCollapseNestedAsyncModule('/repo/packages/happy-app/sources/components/markdown/mermaidWebRuntime.ts')).toBe(true);
        expect(policy.shouldCollapseNestedAsyncModule('C:\\repo\\packages\\happy-app\\sources\\components\\markdown\\mermaidWebRuntime.ts')).toBe(true);
        expect(policy.shouldCollapseNestedAsyncModule('/repo/node_modules/mermaid/dist/mermaid.core.mjs')).toBe(true);
        expect(policy.shouldCollapseNestedAsyncModule('/repo/node_modules/@mermaid-js/layout-elk/dist/mermaid-layout-elk.core.mjs')).toBe(true);
        expect(policy.shouldCollapseNestedAsyncModule('/repo/node_modules/@mermaid-js/parser/dist/mermaid-parser.core.mjs')).toBe(true);
        expect(policy.shouldCollapseNestedAsyncModule('/repo/node_modules/@pierre/diffs/dist/highlighter/shared_highlighter.js')).toBe(true);

        // Outer lazy boundaries and unrelated modules must stay untouched.
        expect(policy.shouldCollapseNestedAsyncModule('/repo/packages/happy-app/sources/components/markdown/MermaidRenderer.tsx')).toBe(false);
        expect(policy.shouldCollapseNestedAsyncModule('/repo/packages/happy-app/sources/components/diff/PierreDiffView.tsx')).toBe(false);
        expect(policy.shouldCollapseNestedAsyncModule('/repo/packages/happy-app/sources/utils/shikiWebShim.web.ts')).toBe(false);
    });

    it('collapses asyncType=async immutably on static web builds while preserving worker edges and native builds', () => {
        const policy = require('../../metroChunkPolicy.cjs') as {
            collapseNestedAsyncChunksForWeb: (graph: any, options: any) => any;
            wrapSerializerWithWebChunkPolicy: (serializer: any) => any;
        };

        const mermaidMod = {
            path: '/repo/node_modules/mermaid/dist/mermaid.core.mjs',
            dependencies: new Map([
                ['katex', { absolutePath: '/repo/node_modules/katex/dist/katex.mjs', data: { name: 'katex', data: { asyncType: 'async' } } }],
                ['./flowchart.mjs', { absolutePath: '/repo/node_modules/mermaid/dist/flowchart.mjs', data: { name: './flowchart.mjs', data: { asyncType: 'async' } } }],
                ['./worker.mjs', { absolutePath: '/repo/node_modules/mermaid/dist/worker.mjs', data: { name: './worker.mjs', data: { asyncType: 'worker' } } }],
            ]),
        };
        const outerRendererMod = {
            path: '/repo/packages/happy-app/sources/components/markdown/MermaidRenderer.tsx',
            dependencies: new Map([
                ['./mermaidWebRuntime', { absolutePath: '/repo/packages/happy-app/sources/components/markdown/mermaidWebRuntime.ts', data: { name: './mermaidWebRuntime', data: { asyncType: 'async' } } }],
            ]),
        };
        const webGraph = {
            transformOptions: { platform: 'web' },
            dependencies: new Map([
                [mermaidMod.path, mermaidMod],
                [outerRendererMod.path, outerRendererMod],
            ]),
        };

        const collapsed = policy.collapseNestedAsyncChunksForWeb(webGraph, {
            serializerOptions: { output: 'static', splitChunks: true },
        });
        expect(collapsed).not.toBe(webGraph);
        expect(collapsed.dependencies.get(mermaidMod.path).dependencies.get('katex').data.data.asyncType).toBe('async');
        expect(collapsed.dependencies.get(mermaidMod.path).dependencies.get('./flowchart.mjs').data.data.asyncType).toBeNull();
        expect(collapsed.dependencies.get(mermaidMod.path).dependencies.get('./worker.mjs').data.data.asyncType).toBe('worker');
        expect(collapsed.dependencies.get(outerRendererMod.path).dependencies.get('./mermaidWebRuntime').data.data.asyncType).toBe('async');

        // Original cached Metro graph and module objects must never be mutated.
        expect(mermaidMod.dependencies.get('./flowchart.mjs')?.data.data.asyncType).toBe('async');

        // Native and non-static builds return the exact graph reference untouched.
        const androidGraph = { ...webGraph, transformOptions: { platform: 'android' } };
        expect(policy.collapseNestedAsyncChunksForWeb(androidGraph, { serializerOptions: { output: 'static', splitChunks: true } })).toBe(androidGraph);
        expect(policy.collapseNestedAsyncChunksForWeb(webGraph, { serializerOptions: { output: 'static', splitChunks: false } })).toBe(webGraph);

        // Wrapper preserves Expo serializer marker properties.
        const baseSerializer = Object.assign(
            vi.fn((_entry: string, _pre: unknown[], _graph: unknown, _opts: unknown) => 'ok'),
            {
                __originalSerializer: null,
                __expoSerializer: true,
            },
        );
        const wrapped = policy.wrapSerializerWithWebChunkPolicy(baseSerializer);
        expect(wrapped.__originalSerializer).toBeNull();
        expect(wrapped.__expoSerializer).toBe(true);
        wrapped('entry.js', [], webGraph, { serializerOptions: { output: 'static', splitChunks: true } });
        expect(baseSerializer).toHaveBeenCalledTimes(1);
        expect(baseSerializer.mock.calls[0]?.[2]).not.toBe(webGraph);
    });

    it('redirects shiki and shiki/wasm in metro.config.js on web only', () => {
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
        const stubContext = {
            resolveRequest: (_ctx: unknown, mod: string) => ({
                filePath: mod,
                type: 'sourceFile',
            }),
        };

        const webShiki = config.resolver.resolveRequest(stubContext, 'shiki', 'web');
        expect(webShiki.filePath.endsWith(path.join('sources', 'utils', 'shikiWebShim.web.ts'))).toBe(true);

        const webWasm = config.resolver.resolveRequest(stubContext, 'shiki/wasm', 'web');
        expect(webWasm.filePath.endsWith(path.join('sources', 'utils', 'shikiWasmStub.web.ts'))).toBe(true);

        const androidShiki = config.resolver.resolveRequest(stubContext, 'shiki', 'android');
        expect(androidShiki.filePath).toBe('shiki');

        const iosWasm = config.resolver.resolveRequest(stubContext, 'shiki/wasm', 'ios');
        expect(iosWasm.filePath).toBe('shiki/wasm');
    });
});
