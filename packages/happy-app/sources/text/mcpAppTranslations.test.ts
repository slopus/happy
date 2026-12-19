import { describe, expect, it } from 'vitest';
import { en } from './translations/en';
import { zhHans } from './translations/zh-Hans';

describe('MCP App translation shape', () => {
    it('provides non-empty state and link-confirmation copy in every supported locale', () => {
        const translations = { en, 'zh-Hans': zhHans };
        const keys = [
            'loading', 'offline', 'retry', 'unsupported', 'unavailable',
            'openLinkTitle', 'openLinkMessage', 'openLinkConfirm', 'openLinkCancel',
        ] as const;

        for (const [locale, translation] of Object.entries(translations)) {
            for (const key of keys) {
                expect(translation.mcpApps[key], `${locale}.${key}`).toEqual(expect.any(String));
                expect(translation.mcpApps[key].trim(), `${locale}.${key}`).not.toBe('');
            }
        }
    });
});
