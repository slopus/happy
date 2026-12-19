import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-localization', () => ({
    getLocales: () => [{ languageCode: 'en', languageScriptCode: null }],
}));

vi.mock('@/sync/persistence', () => ({
    loadSettings: () => ({ settings: { preferredLanguage: null } }),
}));

import { SUPPORTED_LANGUAGE_CODES, resolveAppLanguage } from './index';
import { resolvePublicLanguage } from './publicSessionShareText';
import { settingsParse } from '@/sync/settings';

describe('language support and legacy fallback', () => {
    it('supports only English and Simplified Chinese', () => {
        expect(SUPPORTED_LANGUAGE_CODES).toEqual(['en', 'zh-Hans']);
    });

    it('resolves explicit en and zh-Hans preferences directly', () => {
        expect(resolveAppLanguage('en', [{ languageCode: 'zh' }])).toBe('en');
        expect(resolveAppLanguage('zh-Hans', [{ languageCode: 'en' }])).toBe('zh-Hans');
    });

    it('maps legacy zh and zh-Hant preferences to zh-Hans', () => {
        expect(resolveAppLanguage('zh', [{ languageCode: 'en' }])).toBe('zh-Hans');
        expect(resolveAppLanguage('zh-Hant', [{ languageCode: 'en' }])).toBe('zh-Hans');
        expect(settingsParse({ preferredLanguage: 'zh' }).preferredLanguage).toBe('zh-Hans');
        expect(settingsParse({ preferredLanguage: 'zh-Hant' }).preferredLanguage).toBe('zh-Hans');
    });

    it('falls back from removed preferred languages to device locale or English', () => {
        expect(resolveAppLanguage('ja', [{ languageCode: 'zh', languageScriptCode: 'Hant' }])).toBe('zh-Hans');
        expect(resolveAppLanguage('ru', [{ languageCode: 'ja' }])).toBe('en');
        expect(resolveAppLanguage(null, [{ languageCode: 'zh', languageScriptCode: 'Hant' }])).toBe('zh-Hans');
        expect(resolveAppLanguage(null, [{ languageCode: 'es' }])).toBe('en');
    });

    it('maps all Chinese device locales to zh-Hans on public share pages', () => {
        expect(resolvePublicLanguage([{ languageCode: 'zh', languageScriptCode: 'Hant' }])).toBe('zh-Hans');
        expect(resolvePublicLanguage([{ languageCode: 'zh', languageScriptCode: 'Hans' }])).toBe('zh-Hans');
        expect(resolvePublicLanguage([{ languageCode: 'ja' }])).toBe('en');
    });
});
