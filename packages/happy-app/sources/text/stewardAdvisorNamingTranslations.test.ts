import { describe, expect, it } from 'vitest';
import { en as defaultEn } from './_default';
import { en as enTranslation } from './translations/en';
import { zhHans } from './translations/zh-Hans';

function collectStringLeaves(node: unknown, prefix = ''): Array<{ path: string; value: string }> {
    if (typeof node === 'string') {
        return [{ path: prefix, value: node }];
    }
    if (!node || typeof node !== 'object') {
        return [];
    }
    const entries: Array<{ path: string; value: string }> = [];
    for (const [key, value] of Object.entries(node)) {
        const nextPrefix = prefix ? `${prefix}.${key}` : key;
        entries.push(...collectStringLeaves(value, nextPrefix));
    }
    return entries;
}

describe('Steward Bot vs Advisor naming translations', () => {
    it('distinguishes background Advisor labels from Global Steward Bot in Simplified Chinese', () => {
        expect(zhHans.stewardBot).toMatchObject({
            globalDefaultName: '大总管',
            handoffAction: '转大总管 Bot 接手',
            handoffTooltip: '转大总管 Bot 接手（新开线程）',
            handoffLaunching: '正在转交大总管 Bot…',
            handoffUnavailable: '当前会话暂无法转交大总管 Bot（请确认本机在线且已升级新版 CLI）。',
            handoffFailed: '转交大总管 Bot 失败，请稍后重试。',
        });

        expect(zhHans.steward).toMatchObject({
            title: '协作参谋',
            settingsTitle: '协作参谋',
            capsuleAccessibilityLabel: '协作参谋轻建议',
            sessionToggleLabel: '当前会话开启协作参谋',
            openSettings: '参谋设置',
        });

        const leakingKeys = collectStringLeaves(zhHans.steward, 'steward')
            .filter(({ value }) => value.includes('大总管'));
        expect(leakingKeys).toEqual([]);
    });

    it('distinguishes background Advisor labels from Global Steward Bot across runtime English and en translation', () => {
        const expectedEnBotHandoff = {
            globalDefaultName: 'Global Steward',
            handoffAction: 'Hand off to Steward Bot',
            handoffTooltip: 'Send to Steward Bot (new thread)',
            handoffLaunching: 'Handing off to Steward Bot…',
            handoffUnavailable: 'Unable to hand off this session to Steward Bot (ensure the machine is online with updated Paws CLI).',
            handoffFailed: 'Failed to hand off session to Steward Bot.',
        };
        expect(defaultEn.stewardBot).toMatchObject(expectedEnBotHandoff);
        expect(enTranslation.stewardBot).toMatchObject(expectedEnBotHandoff);

        for (const locale of [defaultEn, enTranslation]) {
            expect(locale.steward).toMatchObject({
                title: 'Advisor',
                settingsTitle: 'Advisor',
                capsuleAccessibilityLabel: 'Advisor suggestion',
                sessionToggleLabel: 'Enable Advisor for this session',
                openSettings: 'Advisor settings',
            });

            const leakingKeys = collectStringLeaves(locale.steward, 'steward')
                .filter(({ value }) => /steward/i.test(value));
            expect(leakingKeys).toEqual([]);
        }
    });
});
