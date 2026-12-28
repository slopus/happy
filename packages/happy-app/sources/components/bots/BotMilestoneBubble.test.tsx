import * as React from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';

const unistylesState = vi.hoisted(() => ({ themeOverride: null as Record<string, unknown> | null }));

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (spec: Record<string, unknown>) => spec.web ?? spec.default },
    View: 'View',
}));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', () => ({
    StyleSheet: {
        hairlineWidth: 1,
        create: (factory: (theme: unknown) => unknown) => factory({
            dark: true,
            colors: {
                surface: '#17202B',
                surfaceHigh: '#1F2A38',
                divider: '#2E3D50',
                text: '#E6EEF8',
                textSecondary: '#9FB1C5',
                accent: '#5B9BD5',
                success: '#4CAF50',
                box: { warning: { border: '#F59E0B', text: '#FBBF24' } },
                markdown: { alerts: { tip: { title: '#34D399' }, warning: { title: '#FBBF24' } } },
            },
        }),
    },
    useUnistyles: () => ({
        theme: unistylesState.themeOverride ?? {
            dark: true,
            colors: {
                surface: '#17202B',
                surfaceHigh: '#1F2A38',
                divider: '#2E3D50',
                text: '#E6EEF8',
                textSecondary: '#9FB1C5',
                accent: '#5B9BD5',
                success: '#4CAF50',
                box: { warning: { border: '#F59E0B', text: '#FBBF24' } },
                markdown: { alerts: { tip: { title: '#34D399' }, warning: { title: '#FBBF24' } } },
            },
        },
    }),
}));
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('@/text', () => ({ t: (key: string) => key }));

import { appThemes } from '@/themePacks';
import { multiplyColorOpacity } from '@/utils/colorOpacity';
import { normalizeRawMessage } from '@/sync/typesRaw';
import { BotMilestoneBubble, SilentNoopScheduledPill } from './BotMilestoneBubble';

function flattenStyle(style: unknown): Record<string, unknown> {
    if (!style) return {};
    if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
    if (typeof style === 'object') return style as Record<string, unknown>;
    return {};
}

describe('BotMilestoneBubble & SilentNoopScheduledPill', () => {
    afterEach(() => {
        unistylesState.themeOverride = null;
    });

    it('renders running, done, and blocked milestone cards with ginghamDark and caramelLight high-contrast semantic tokens', async () => {
        const ginghamDark = appThemes.ginghamDark;
        unistylesState.themeOverride = ginghamDark as unknown as Record<string, unknown>;
        let tree!: TestRenderer.ReactTestRenderer;

        await act(async () => {
            tree = TestRenderer.create(
                <BotMilestoneBubble
                    milestone={{
                        milestoneId: 'mail_ms1',
                        stage: '实机录屏完成',
                        summary: '已完成 1080p 静默录屏，正在进行 Jackie 配音与剪辑合成。',
                        details: '共录制 1,199 帧 · 零前台窗口弹出',
                        status: 'running',
                        fromSessionId: 'child-1',
                        fromAgent: 'codex',
                        fromTitle: 'Excalidraw 教程录制',
                        createdAt: 1000,
                    }}
                />,
            );
        });

        const cardStyle = flattenStyle(tree.root.findByProps({ testID: 'bot-milestone-bubble' }).props.style);
        expect(cardStyle.backgroundColor).toBe(ginghamDark.colors.surfaceHigh);
        expect(cardStyle.borderLeftColor).toBe(ginghamDark.colors.accent);
        const runningStageText = tree.root.findByProps({ testID: 'bot-milestone-stage' }).findAllByType('Text')[0];
        expect(flattenStyle(runningStageText.props.style).color).toBe(ginghamDark.colors.text);
        expect(tree.root.findByProps({ testID: 'bot-milestone-summary' }).props.children).toContain('1080p');
        expect(tree.root.findByProps({ testID: 'bot-milestone-source' }).props.children).toBe('codex · Excalidraw 教程录制');

        // Verify caramelLight uses WCAG high-contrast semantic alert titles & high-contrast secondary copy
        const caramelLight = appThemes.caramelLight;
        unistylesState.themeOverride = caramelLight as unknown as Record<string, unknown>;
        await act(async () => {
            tree.update(
                <BotMilestoneBubble
                    milestone={{
                        milestoneId: 'mail_ms2',
                        stage: '成片已交付',
                        summary: '1080p 30fps 成片已就绪，请审看。',
                        details: '音画自检通过',
                        status: 'done',
                        fromSessionId: 'child-1',
                        createdAt: 2000,
                    }}
                />,
            );
        });
        const doneStageText = tree.root.findByProps({ testID: 'bot-milestone-stage' }).findAllByType('Text')[0];
        expect(flattenStyle(doneStageText.props.style).color).toBe(caramelLight.colors.markdown.alerts.tip.title);
        const detailsStyle = flattenStyle(tree.root.findByProps({ testID: 'bot-milestone-details' }).props.style);
        expect(detailsStyle.color).toBe(multiplyColorOpacity(caramelLight.colors.text, 0.74));

        await act(async () => {
            tree.update(
                <BotMilestoneBubble
                    milestone={{
                        milestoneId: 'mail_ms3',
                        stage: '需要确认',
                        summary: '登录态失效，需要扫码续签。',
                        status: 'blocked',
                        fromSessionId: 'child-1',
                        createdAt: 3000,
                    }}
                />,
            );
        });
        const blockedStageText = tree.root.findByProps({ testID: 'bot-milestone-stage' }).findAllByType('Text')[0];
        expect(flattenStyle(blockedStageText.props.style).color).toBe(caramelLight.colors.markdown.alerts.warning.title);
    });

    it('renders [PAWS_SILENT_NOOP] scheduled checks as a compact muted pill', async () => {
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<SilentNoopScheduledPill text="[PAWS_SILENT_NOOP] 磁盘余量充足 (78%)" />);
        });
        const pill = tree.root.findByProps({ testID: 'scheduled-silent-noop-pill' });
        expect(pill.findAllByType('Text')[0].props.children).toContain('磁盘余量充足 (78%)');
    });

    it('round-trips daemon deliverMilestoneMessage session envelope through normalizeRawMessage without dropping', () => {
        const milestone = {
            milestoneId: 'mail_roundtrip_1',
            stage: '录屏完成',
            summary: '已完成 1080p 无头实机录屏。',
            status: 'running' as const,
            fromSessionId: 'child-video',
            fromAgent: 'codex',
            fromTitle: 'Excalidraw 教程',
            notify: true,
            createdAt: 1798458000000,
        };
        // Exact wire envelope produced by deliverMilestoneMessage in happy-cli
        const rawPayload = {
            role: 'agent' as const,
            content: {
                type: 'session' as const,
                data: {
                    id: milestone.milestoneId,
                    time: milestone.createdAt,
                    role: 'agent' as const,
                    turn: `bot-milestone:${milestone.milestoneId}`,
                    ev: {
                        t: 'text' as const,
                        text: '**· 录屏完成** — 已完成 1080p 无头实机录屏。',
                        delivery: 'async' as const,
                    },
                },
            },
            meta: {
                sentFrom: 'paws-bot-milestone',
                botMilestone: milestone,
            },
        };
        const normalized = normalizeRawMessage('wire-1', `bot-milestone:${milestone.milestoneId}`, milestone.createdAt, rawPayload);
        expect(normalized).not.toBeNull();
        expect(normalized?.role).toBe('agent');
        expect(normalized?.meta?.botMilestone).toEqual(milestone);
        if (normalized?.role === 'agent') {
            expect(normalized.content[0]).toMatchObject({ type: 'text', text: '**· 录屏完成** — 已完成 1080p 无头实机录屏。' });
        }
        // Defense-in-depth: also survives if an older daemon omits `turn` on a botMilestone async text envelope.
        const withoutTurn = {
            ...rawPayload,
            content: {
                type: 'session' as const,
                data: {
                    id: milestone.milestoneId,
                    time: milestone.createdAt,
                    role: 'agent' as const,
                    ev: rawPayload.content.data.ev,
                },
            },
        };
        expect(normalizeRawMessage('wire-2', null, milestone.createdAt, withoutTurn)?.meta?.botMilestone).toEqual(milestone);
    });
});
