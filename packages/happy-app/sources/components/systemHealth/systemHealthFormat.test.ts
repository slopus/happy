import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (v: any) => v.web ?? v.default },
}));
vi.mock('expo-localization', () => ({
    getLocales: () => [{ languageCode: 'en', languageTag: 'en-US' }],
}));

import { appThemes } from '@/themePacks';
import {
    formatBytesCompact,
    formatHealthAlertMessage,
    formatMsCompact,
    formatUptimeCompact,
    getHealthLevelColor,
} from './systemHealthFormat';

describe('systemHealthFormat', () => {
    it('formats byte sizes, durations, and uptimes cleanly', () => {
        expect(formatBytesCompact(512)).toBe('512 B');
        expect(formatBytesCompact(12 * 1024)).toBe('12 KB');
        expect(formatBytesCompact(420 * 1024 ** 2)).toBe('420 MB');
        expect(formatBytesCompact(23.3 * 1024 ** 3)).toBe('23.3 GB');
        expect(formatBytesCompact(null)).toBe('—');

        expect(formatMsCompact(42.4)).toBe('42 ms');
        expect(formatMsCompact(1450)).toBe('1.45 s');
        expect(formatUptimeCompact(90)).toBe('1m');
        expect(formatUptimeCompact(7500)).toBe('2h 5m');
        expect(formatUptimeCompact(2 * 86400 + 3 * 3600)).toBe('2d 3h');
    });

    it('maps health severity strictly from current theme tokens (including ginghamDark)', () => {
        for (const themeName of ['caramelLight', 'caramelDark', 'ginghamDark'] as const) {
            const colors = appThemes[themeName].colors;
            expect(getHealthLevelColor('healthy', colors)).toBe(colors.markdown.alerts.tip.title);
            expect(getHealthLevelColor('warning', colors)).toBe(colors.markdown.alerts.warning.title);
            expect(getHealthLevelColor('critical', colors)).toBe(colors.status.error);
        }
    });

    it('renders explicit human-readable text for every alert type (not color-only)', () => {
        const msg1 = formatHealthAlertMessage({
            code: 'machine-swap-high',
            level: 'critical',
            scope: 'machine',
            targetId: 'm1',
            targetName: 'Mac mini',
            value: 23.3 * 1024 ** 3,
        });
        expect(msg1).toContain('Mac mini');
        expect(msg1).toContain('23.3 GB');

        const msg2 = formatHealthAlertMessage({
            code: 'server-latency-high',
            level: 'warning',
            scope: 'server',
            value: 1400,
        });
        expect(msg2).toContain('1.40 s');

        const msg3 = formatHealthAlertMessage({
            code: 'client-disconnected',
            level: 'critical',
            scope: 'client',
            value: 0,
        });
        expect(msg3.length).toBeGreaterThan(0);
    });
});
