import * as React from 'react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { appThemes } from '@/themePacks';

// @ts-expect-error react-test-renderer has no published type declarations.
import TestRenderer from 'react-test-renderer';

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (values: Record<string, unknown>) => values.web ?? values.default },
    View: 'View',
    ScrollView: 'ScrollView',
    Pressable: 'Pressable',
}));
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('react-native-unistyles', async () => {
    const { appThemes: actualThemes } = await vi.importActual<typeof import('@/themePacks')>('@/themePacks');
    const theme = actualThemes.ginghamDark;
    return {
        StyleSheet: {
            hairlineWidth: 1,
            create: (factory: unknown) => typeof factory === 'function'
                ? (factory as (value: typeof theme) => object)(theme)
                : factory,
        },
        useUnistyles: () => ({ theme }),
    };
});

import { UsageChart } from './UsageChart';

describe('UsageChart', () => {
    it('reserves space for value labels and rotated axis labels so max bars never clip', () => {
        const data = [
            { timestamp: 1796601600, tokens: { 'gpt-5': 940000 }, cost: { 'gpt-5': 2.5 }, reportCount: 1 },
            { timestamp: 1796688000, tokens: { 'gpt-5': 349000 }, cost: { 'gpt-5': 0.9 }, reportCount: 1 },
        ];
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<UsageChart data={data} metric="tokens" height={200} />);
        });

        const bars = renderer.root.findAllByType('View').filter((node: any) => {
            const style = Array.isArray(node.props.style) ? Object.assign({}, ...node.props.style) : node.props.style;
            return style?.borderRadius === 4 && typeof style?.height === 'number';
        });
        expect(bars).toHaveLength(2);
        const maxBarStyle = Object.assign({}, ...bars[0].props.style);
        // height (200) - value label (22) - bottom labels (44) = 134
        expect(maxBarStyle.height).toBe(134);
        expect(maxBarStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.accent);

        // Cost metric uses semantic warning token instead of hardcoded hex.
        act(() => {
            renderer.update(<UsageChart data={data} metric="cost" height={200} />);
        });
        const costBars = renderer.root.findAllByType('View').filter((node: any) => {
            const style = Array.isArray(node.props.style) ? Object.assign({}, ...node.props.style) : node.props.style;
            return style?.borderRadius === 4 && typeof style?.height === 'number';
        });
        const costStyle = Object.assign({}, ...costBars[0].props.style);
        expect(costStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.box.warning.text);

        act(() => renderer.unmount());
    });

    it('uses non-double-counted bucket totals for real CLI usage-report payloads', () => {
        const data = [
            {
                timestamp: 1796601600,
                tokens: { total: 100, input: 70, output: 20, cache_creation: 5, cache_read: 5 },
                cost: { total: 0.05, input: 0.03, output: 0.02 },
                reportCount: 1,
            },
        ];
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<UsageChart data={data} metric="tokens" height={200} />);
        });
        const tokenTexts = renderer.root.findAllByType('Text').map((n: any) => String(n.props.children ?? ''));
        expect(tokenTexts).toContain('100');
        expect(tokenTexts).not.toContain('200');

        act(() => {
            renderer.update(<UsageChart data={data} metric="cost" height={200} />);
        });
        const costTexts = renderer.root.findAllByType('Text').map((n: any) => String(n.props.children ?? ''));
        expect(costTexts).toContain('$0.05');
        expect(costTexts).not.toContain('$0.10');

        act(() => renderer.unmount());
    });

    it('renders all 31 calendar buckets for a 30-day span so chart and totals share one bucket set', () => {
        const data = Array.from({ length: 31 }, (_, idx) => ({
            timestamp: 1794000000 + idx * 86_400,
            tokens: { total: (idx + 1) * 1000, input: (idx + 1) * 1000 },
            cost: { total: 0.1 },
            reportCount: 1,
        }));
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<UsageChart data={data} metric="tokens" height={200} />);
        });
        const bars = renderer.root.findAllByType('View').filter((node: any) => {
            const style = Array.isArray(node.props.style) ? Object.assign({}, ...node.props.style) : node.props.style;
            return style?.borderRadius === 4 && typeof style?.height === 'number';
        });
        expect(bars).toHaveLength(31);
        act(() => renderer.unmount());
    });
});
