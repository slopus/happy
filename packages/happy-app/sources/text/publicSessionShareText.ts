import * as Localization from 'expo-localization';
import { en, type TranslationStructure } from './_default';
import { zhHans } from './translations/zh-Hans';
import type { SupportedLanguage } from './_all';

const publicTranslations: Record<SupportedLanguage, TranslationStructure['sessionShare']> = {
    en: en.sessionShare,
    'zh-Hans': zhHans.sessionShare,
};

export function resolvePublicLanguage(
    locales: ReadonlyArray<{ languageCode?: string | null; languageScriptCode?: string | null }> = Localization.getLocales(),
): SupportedLanguage {
    for (const locale of locales) {
        if (locale.languageCode === 'zh') return 'zh-Hans';
        if (locale.languageCode && locale.languageCode in publicTranslations) {
            return locale.languageCode as SupportedLanguage;
        }
    }
    return 'en';
}

const language = resolvePublicLanguage();

export function publicSessionShareText(
    key: `sessionShare.${keyof TranslationStructure['sessionShare'] & string}`,
    params?: Record<string, unknown>,
): string {
    const sessionShareKey = key.slice('sessionShare.'.length) as keyof TranslationStructure['sessionShare'];
    const value = publicTranslations[language][sessionShareKey];
    if (typeof value === 'function') return (value as (input: Record<string, unknown>) => string)(params ?? {});
    return value;
}
