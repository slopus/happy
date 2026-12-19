import {
    createBundledHighlighter,
    createSingletonShorthands,
    guessEmbeddedLanguages,
} from '@shikijs/core';
import {
    createJavaScriptRegexEngine,
    defaultJavaScriptRegexConstructor,
} from '@shikijs/engine-javascript';
import githubDarkDefault from '@shikijs/themes/github-dark-default';
import githubLightDefault from '@shikijs/themes/github-light-default';
import type {
    DynamicImportLanguageRegistration,
    DynamicImportThemeRegistration,
    LanguageRegistration,
    RegexEngine,
} from '@shikijs/types';

export * from '@shikijs/core';
export { createJavaScriptRegexEngine, defaultJavaScriptRegexConstructor };

// Paws Web defaults to Shiki's JS regex engine (`preferredHighlighter: 'shiki-js'`).
// Fallback any accidental Oniguruma call to the JS engine so the 623 KB WASM
// binary is never bundled into the web app.
export async function createOnigurumaEngine(_wasm?: unknown): Promise<RegexEngine> {
    return createJavaScriptRegexEngine();
}

export async function loadWasm(_wasm?: unknown): Promise<void> {
    // Intentional no-op on Web (JS regex engine requires no WASM).
}

export const bundledThemes: Record<string, DynamicImportThemeRegistration> = {
    'github-dark-default': () => Promise.resolve({ default: githubDarkDefault }),
    'github-light-default': () => Promise.resolve({ default: githubLightDefault }),
};

export const bundledThemesInfo = [
    {
        id: 'github-dark-default',
        displayName: 'GitHub Dark Default',
        type: 'dark' as const,
        import: bundledThemes['github-dark-default'],
    },
    {
        id: 'github-light-default',
        displayName: 'GitHub Light Default',
        type: 'light' as const,
        import: bundledThemes['github-light-default'],
    },
];

type WebLanguagesModule = typeof import('./shikiWebLanguages.web');

let languagesModulePromise: Promise<WebLanguagesModule> | null = null;

function loadWebLanguagesModule(): Promise<WebLanguagesModule> {
    if (!languagesModulePromise) {
        languagesModulePromise = import('./shikiWebLanguages.web').catch((error) => {
            languagesModulePromise = null;
            throw error;
        });
    }
    return languagesModulePromise;
}

const DISALLOWED_LANGUAGE_KEYS = new Set([
    '__proto__',
    'constructor',
    'prototype',
    'toString',
    'valueOf',
    'hasOwnProperty',
    'isPrototypeOf',
    'propertyIsEnumerable',
    'toLocaleString',
    '__defineGetter__',
    '__defineSetter__',
    '__lookupGetter__',
    '__lookupSetter__',
    'then',
    'default',
    '__esModule',
]);

function isSafeLanguageKey(prop: PropertyKey): prop is string {
    return (
        typeof prop === 'string' &&
        prop.length > 0 &&
        !DISALLOWED_LANGUAGE_KEYS.has(prop)
    );
}

function createPlainTextFallbackGrammar(lang: string): LanguageRegistration[] {
    const safeSuffix = lang.replace(/[^a-zA-Z0-9_-]/g, '_');
    return [
        {
            name: lang,
            scopeName: `source.plain.${safeSuffix || 'text'}`,
            patterns: [],
            repository: {},
        },
    ];
}

const languageLoaderCache = new Map<string, DynamicImportLanguageRegistration>();

function getLanguageLoader(lang: string): DynamicImportLanguageRegistration {
    let loader = languageLoaderCache.get(lang);
    if (!loader) {
        loader = async () => {
            const { resolveBundledWebLanguage } = await loadWebLanguagesModule();
            const resolved = resolveBundledWebLanguage(lang);
            return {
                default: resolved ?? createPlainTextFallbackGrammar(lang),
            };
        };
        languageLoaderCache.set(lang, loader);
    }
    return loader;
}

// Proxy over a null-prototype target so `@pierre/diffs`'s
// `Object.prototype.hasOwnProperty.call(bundledLanguages, lang)` check succeeds
// for both the 59 bundled developer languages (loaded via one lazy chunk) and
// exotic unlisted languages (which gracefully fall back to plain text instead
// of throwing).
export const bundledLanguages: Record<string, DynamicImportLanguageRegistration> = new Proxy(
    Object.create(null) as Record<string, DynamicImportLanguageRegistration>,
    {
        get(_target, prop) {
            if (!isSafeLanguageKey(prop)) {
                return undefined;
            }
            return getLanguageLoader(prop);
        },
        has(_target, prop) {
            return isSafeLanguageKey(prop);
        },
        getOwnPropertyDescriptor(_target, prop) {
            if (!isSafeLanguageKey(prop)) {
                return undefined;
            }
            return {
                configurable: true,
                enumerable: true,
                value: getLanguageLoader(prop),
                writable: false,
            };
        },
    },
);

export const bundledLanguagesBase = bundledLanguages;
export const bundledLanguagesAlias: Record<string, DynamicImportLanguageRegistration> = {};
export const bundledLanguagesInfo: Array<{
    id: string;
    name: string;
    import: DynamicImportLanguageRegistration;
}> = [];

export const createHighlighter = createBundledHighlighter({
    langs: bundledLanguages,
    themes: bundledThemes,
    engine: () => createJavaScriptRegexEngine(),
});

export const {
    codeToHtml,
    codeToHast,
    codeToTokens,
    codeToTokensBase,
    codeToTokensWithThemes,
    getSingletonHighlighter,
    getLastGrammarState,
} = createSingletonShorthands(createHighlighter, { guessEmbeddedLanguages });
