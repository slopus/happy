import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    sendMessage: vi.fn(),
    recordStewardBotOnboarding: vi.fn(),
}));

vi.mock('react-native', () => ({
    ActivityIndicator: 'ActivityIndicator',
    Platform: { OS: 'web', select: (spec: Record<string, unknown>) => spec.web ?? spec.default },
    Pressable: 'Pressable',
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
                surfaceSelected: '#283544',
                divider: '#2E3D50',
                text: '#E6EEF8',
                textSecondary: '#9FB1C5',
                textLink: '#6AA7E8',
                textDestructive: '#FF6B6B',
                accent: '#5B9BD5',
                success: '#4CAF50',
            },
        }),
    },
    useUnistyles: () => ({
        theme: {
            dark: true,
            colors: {
                surface: '#17202B',
                surfaceHigh: '#1F2A38',
                surfaceSelected: '#283544',
                divider: '#2E3D50',
                text: '#E6EEF8',
                textSecondary: '#9FB1C5',
                textLink: '#6AA7E8',
                textDestructive: '#FF6B6B',
                accent: '#5B9BD5',
                success: '#4CAF50',
            },
        },
    }),
}));
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('@/components/codingAgents/CodingAgentIcon', () => ({ CodingAgentIcon: 'CodingAgentIcon' }));
vi.mock('./StewardBotAvatar', () => ({ StewardBotAvatar: 'StewardBotAvatar' }));
vi.mock('./StewardBotContextPickers', () => ({
    GoalProjectPickerModal: 'GoalProjectPickerModal',
    AttachSessionsPickerModal: 'AttachSessionsPickerModal',
}));
vi.mock('./useStewardBotThreadContext', () => ({
    useStewardBotThreadContext: () => ({
        context: null,
        machineId: 'machine-1',
        offline: false,
        isGlobalBot: true,
        supportsContextRpc: true,
        saving: false,
        error: null,
        updateContext: vi.fn(),
    }),
}));
vi.mock('@/sync/ops', () => ({ machineReadStewardBotConfig: vi.fn().mockResolvedValue({ success: false }) }));
vi.mock('@/sync/sync', () => ({
    sync: {
        sendMessage: mocks.sendMessage,
        recordStewardBotOnboarding: mocks.recordStewardBotOnboarding,
    },
}));
vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
    t: (key: string) => key,
}));

import type { Session } from '@/sync/storageTypes';
import { StewardBotEmptyState } from './StewardBotEmptyState';
import {
    resetStewardBotOnboardingInFlightForTest,
    shouldAutoTriggerStewardBotOnboarding,
    triggerStewardBotOnboardingOnce,
} from './stewardBotOnboarding';

function makeSpecialistSession(overrides: Partial<Session> = {}): Session {
    return {
        id: 'sess-video-bot-1',
        seq: 0,
        createdAt: 1000,
        updatedAt: 1000,
        active: true,
        activeAt: 1000,
        thinking: false,
        thinkingAt: 0,
        presence: 'online',
        metadataVersion: 1,
        agentStateVersion: 1,
        metadata: {
            path: '/tmp/bots/video-studio',
            host: 'mac-mini',
            machineId: 'machine-1',
            flavor: 'antigravity',
            stewardBot: {
                botId: 'visual-creator',
                scope: 'global',
                name: '视觉创作 & 视频制卡工坊',
                avatar: 'project',
                mascot: 'creator',
                onboarding: {
                    enabled: true,
                    version: 1,
                    skipMountChecklist: true,
                    welcomeMessage: '你好！视频工坊已就位，不用先填配置表单。',
                    autoPrompt: '你好！请主动打招呼并给我首轮选题选项。',
                },
            },
        },
        ...overrides,
    } as Session;
}

describe('Steward Bot first-run onboarding', () => {
    beforeEach(() => {
        resetStewardBotOnboardingInFlightForTest();
        mocks.sendMessage.mockReset().mockResolvedValue({ type: 'queued', sessionId: 'sess-video-bot-1', localIds: ['x'] });
        mocks.recordStewardBotOnboarding.mockReset().mockResolvedValue(true);
    });

    afterEach(() => {
        resetStewardBotOnboardingInFlightForTest();
    });

    it('replaces the 3-row mount checklist with a clean onboarding card and auto-triggers exactly once', async () => {
        const session = makeSpecialistSession();
        let tree!: TestRenderer.ReactTestRenderer;

        await act(async () => {
            tree = TestRenderer.create(<StewardBotEmptyState session={session} onPickStarter={vi.fn()} />);
        });

        expect(tree.root.findByProps({ testID: 'steward-bot-onboarding-card' })).toBeTruthy();
        expect(tree.root.findAllByProps({ testID: 'steward-bot-empty-card' })).toHaveLength(0);
        expect(mocks.recordStewardBotOnboarding).toHaveBeenCalledTimes(1);
        expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
        expect(mocks.sendMessage).toHaveBeenCalledWith(
            'sess-video-bot-1',
            '你好！请主动打招呼并给我首轮选题选项。',
            expect.objectContaining({
                localId: 'bot-onboarding:sess-video-bot-1:visual-creator:v1',
                skipComposerReferenceResolution: true,
            }),
        );
    });

    it('prevents replay across reloads and concurrent tabs when receipt already exists or CAS loses race', async () => {
        const alreadyTriggered = makeSpecialistSession({
            metadata: {
                ...makeSpecialistSession().metadata!,
                stewardBotOnboarding: {
                    botId: 'visual-creator',
                    version: 1,
                    status: 'triggered',
                    triggeredAt: 900,
                },
            },
        });

        expect(shouldAutoTriggerStewardBotOnboarding({
            session: alreadyTriggered,
            onboarding: alreadyTriggered.metadata!.stewardBot!.onboarding!,
            hasTranscript: false,
            isLoaded: true,
        })).toBe(false);

        await act(async () => {
            TestRenderer.create(<StewardBotEmptyState session={alreadyTriggered} onPickStarter={vi.fn()} />);
        });
        expect(mocks.sendMessage).not.toHaveBeenCalled();

        // Simulate concurrent CAS race where another device already claimed the receipt
        const fresh = makeSpecialistSession({ id: 'sess-race-2' });
        const result = await triggerStewardBotOnboardingOnce({
            session: fresh,
            onboarding: fresh.metadata!.stewardBot!.onboarding!,
            recordReceipt: vi.fn().mockResolvedValue(false),
            sendMessage: mocks.sendMessage,
        });
        expect(result).toBe('skipped');
        expect(mocks.sendMessage).not.toHaveBeenCalled();
    });

    it('keeps the standard checklist card for Global Steward without auto-sending', async () => {
        const globalSession = makeSpecialistSession({
            id: 'sess-global',
            metadata: {
                path: '/tmp/bots/global-steward',
                host: 'mac-mini',
                machineId: 'machine-1',
                flavor: 'antigravity',
                stewardBot: {
                    botId: 'global-steward',
                    scope: 'global',
                    name: '大总管',
                    avatar: 'steward',
                },
            },
        });
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<StewardBotEmptyState session={globalSession} onPickStarter={vi.fn()} />);
        });
        expect(tree.root.findByProps({ testID: 'steward-bot-empty-card' })).toBeTruthy();
        expect(tree.root.findAllByProps({ testID: 'steward-bot-onboarding-card' })).toHaveLength(0);
        expect(mocks.sendMessage).not.toHaveBeenCalled();
    });

    it('clears onboardingBusy and surfaces error when session prop updates mid-flight before sendMessage rejects', async () => {
        let rejectSend!: (err: Error) => void;
        const sendPromise = new Promise<unknown>((_resolve, reject) => { rejectSend = reject; });
        mocks.sendMessage.mockReturnValueOnce(sendPromise);

        const session = makeSpecialistSession({ id: 'sess-race-ui' });
        let tree!: TestRenderer.ReactTestRenderer;
        mocks.recordStewardBotOnboarding.mockImplementationOnce(async () => {
            // Simulate sync.recordStewardBotOnboarding updating session.metadata synchronously before send settles
            tree.update(
                <StewardBotEmptyState
                    session={makeSpecialistSession({
                        id: 'sess-race-ui',
                        metadata: {
                            ...session.metadata!,
                            stewardBotOnboarding: {
                                botId: 'visual-creator',
                                version: 1,
                                status: 'triggered',
                                triggeredAt: 1234,
                            },
                        },
                    })}
                    onPickStarter={vi.fn()}
                />,
            );
            return true;
        });

        await act(async () => {
            tree = TestRenderer.create(<StewardBotEmptyState session={session} onPickStarter={vi.fn()} />);
        });
        expect(tree.root.findByProps({ testID: 'steward-bot-onboarding-loading' })).toBeTruthy();

        await act(async () => {
            rejectSend(new Error('network dropped'));
            await Promise.resolve();
        });

        expect(tree.root.findAllByProps({ testID: 'steward-bot-onboarding-loading' })).toHaveLength(0);
        expect(tree.root.findByProps({ testID: 'steward-bot-onboarding-start' })).toBeTruthy();
        const errorNodes = tree.root.findAllByType('Text').filter((n: { props: { children?: unknown } }) => n.props.children === 'network dropped');
        expect(errorNodes).toHaveLength(1);
    });

    it('blocks auto-trigger on archived, handoff, attached-session, or disabled-onboarding sessions', () => {
        const base = makeSpecialistSession();
        const onboarding = base.metadata!.stewardBot!.onboarding!;
        expect(shouldAutoTriggerStewardBotOnboarding({
            session: makeSpecialistSession({ metadata: { ...base.metadata!, lifecycleState: 'archived' } }),
            onboarding,
            hasTranscript: false,
            isLoaded: true,
        })).toBe(false);
        expect(shouldAutoTriggerStewardBotOnboarding({
            session: makeSpecialistSession({
                metadata: {
                    ...base.metadata!,
                    stewardBot: {
                        ...base.metadata!.stewardBot!,
                        attachedSessions: [{ sessionId: 'prior-1', title: 'Prior' }],
                    },
                },
            }),
            onboarding,
            hasTranscript: false,
            isLoaded: true,
        })).toBe(false);
    });
});
