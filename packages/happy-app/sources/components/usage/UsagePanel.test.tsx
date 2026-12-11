import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UsagePanel, type UsagePanelTab } from './UsagePanel';
import { useAgentUsage, type AgentUsageController } from '@/hooks/useAgentUsage';
import { appThemes } from '@/themePacks';
import { calculateTotals as realCalculateTotals } from '@/sync/usageAggregation';

// react-test-renderer does not publish TypeScript declarations with the package.
// @ts-expect-error The test only needs the small create/unmount surface typed below.
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    scrollToEnd: vi.fn(),
    credentials: { token: 'test' } as { token: string } | null,
    currentMachineId: null as string | null,
    currentCodexProfileId: null as string | null,
    extraSessions: {} as Record<string, { metadata: { machineId: string } }>,
    getUsageForPeriod: vi.fn(),
    language: 'en',
    machineRPC: vi.fn(),
    percentageDisplay: 'used' as 'used' | 'remaining',
    rosterMode: 'compact' as 'detailed' | 'compact',
    codexRefresh: vi.fn(),
    codexReload: vi.fn(),
    codexLoading: false,
    codexError: null as string | null,
    codexBindings: [] as Array<{ machineId: string; profileId: string | null; version: number }>,
    codexProfiles: [] as Array<{
        id: string;
        displayName: string;
        status: 'available' | 'needs-refresh' | 'invalid';
        credentialVersion: number;
        createdAt: string;
        updatedAt: string;
        lastValidatedAt: string | null;
        quota: {
            state: 'unknown' | 'current' | 'stale' | 'reset';
            remainingPercent: number | null;
            weeklyResetsAt: string | null;
            observedAt: string | null;
        };
    }>,
    machines: [] as Array<{
        active?: boolean;
        activeAt?: number;
        daemonState: unknown;
        id?: string;
        metadata?: { host?: string; displayName?: string; cliAvailability?: Record<string, boolean> };
    }>,
    requestCodexQuotaGrant: vi.fn(),
}));

vi.mock('react-native', () => {
    class Value {
        value: number;
        constructor(value: number) { this.value = value; }
        setValue(value: number) { this.value = value; }
        stopAnimation() {}
        interpolate(config: object) { return { value: this, ...config }; }
    }
    const animation = (value: Value, options: { toValue: number }) => ({
        start: (done?: (result: { finished: boolean }) => void) => {
            value.setValue(options.toValue);
            done?.({ finished: true });
        },
        stop: () => {},
    });
    return {
        ActivityIndicator: 'ActivityIndicator',
        Image: 'Image',
        Platform: {
            OS: 'web',
            select: (values: Record<string, unknown>) => values.web ?? values.default,
        },
        Pressable: 'Pressable',
        ScrollView: 'ScrollView',
        View: 'View',
        AccessibilityInfo: {
            isReduceMotionEnabled: () => Promise.resolve(true),
            addEventListener: () => ({ remove: () => {} }),
        },
        Animated: { Value, View: 'AnimatedView', timing: animation, spring: animation },
    };
});
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', async () => {
    const { appThemes: actualThemes } = await vi.importActual<typeof import('@/themePacks')>('@/themePacks');
    const theme = actualThemes.ginghamDark;
    return {
        StyleSheet: {
            hairlineWidth: 1,
            absoluteFillObject: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
            create: (factory: unknown) => typeof factory === 'function'
                ? (factory as (value: typeof theme) => object)(theme)
                : factory,
        },
        useUnistyles: () => ({ theme }),
    };
});
vi.mock('@/auth/AuthContext', () => ({
    useAuth: () => ({ credentials: mocks.credentials }),
}));
vi.mock('@/sync/storage', () => ({
    storage: (selector: (state: unknown) => unknown) => selector({
        currentViewingSessionId: mocks.currentMachineId ? 'current-session' : null,
        sessions: {
            ...mocks.extraSessions,
            ...(mocks.currentMachineId ? {
                'current-session': {
                    metadata: {
                        machineId: mocks.currentMachineId,
                        codexAccountProfileId: mocks.currentCodexProfileId,
                    },
                },
            } : {}),
        },
    }),
    useAllMachines: () => mocks.machines,
    useLocalSettingMutable: (key: string) => {
        const [val, setVal] = React.useState(
            key === 'usagePercentageDisplay' ? mocks.percentageDisplay : mocks.rosterMode,
        );
        return [val, (next: any) => {
            if (key === 'usagePercentageDisplay') mocks.percentageDisplay = next;
            if (key === 'usageRosterMode') mocks.rosterMode = next;
            setVal(next);
        }];
    },
}));
vi.mock('@/sync/apiUsage', async () => {
    const aggregation = await vi.importActual<typeof import('@/sync/usageAggregation')>('@/sync/usageAggregation');
    return {
        ...aggregation,
        getUsageForPeriod: mocks.getUsageForPeriod,
    };
});
vi.mock('@/sync/apiCodexAccounts', async () => {
    const actual = await vi.importActual<typeof import('@/sync/apiCodexAccounts')>('@/sync/apiCodexAccounts');
    return {
        ...actual,
        requestCodexQuotaGrant: mocks.requestCodexQuotaGrant,
    };
});
vi.mock('@/sync/apiSocket', () => ({
    apiSocket: { machineRPC: mocks.machineRPC },
}));
vi.mock('@/hooks/useCodexAccounts', () => ({
    useCodexAccounts: () => ({
        profiles: mocks.codexProfiles,
        bindings: mocks.codexBindings,
        migration: 'none',
        loading: mocks.codexLoading,
        busy: false,
        error: mocks.codexError,
        reload: mocks.codexReload,
        refresh: mocks.codexRefresh,
        rename: vi.fn(),
        remove: vi.fn(),
        bind: vi.fn(),
    }),
}));
vi.mock('./UsageChart', () => ({ UsageChart: 'UsageChart' }));
vi.mock('./UsageBar', () => ({ UsageBar: 'UsageBar' }));
vi.mock('@/components/ItemGroup', () => ({ ItemGroup: 'ItemGroup' }));
vi.mock('@/components/Item', () => ({ Item: 'Item' }));
vi.mock('@/utils/errors', () => ({ HappyError: class HappyError extends Error {} }));
vi.mock('@/text', () => ({
    getCurrentLanguage: () => mocks.language,
    t: (key: string, values?: Record<string, unknown>) => {
        if (key === 'machine.codexUsageHeatmapDay' && mocks.language === 'zh-Hans' && values) {
            return `${values.date}：${values.tokens} token · ${values.sessions} 个会话`;
        }
        return values ? `${key}:${JSON.stringify(values)}` : key;
    },
}));

async function renderUsagePanel(props?: { sessionId?: string; initialTab?: UsagePanelTab; initialProvider?: 'codex' | 'antigravity' | 'claude' | null }) {
    let renderer: any;
    await act(async () => {
        renderer = TestRenderer.create(<UsagePanel {...props} />, {
            createNodeMock: (element: { props: { testID?: string } }) =>
                element.props.testID === 'codex-usage-heatmap-scroll'
                    ? { scrollToEnd: mocks.scrollToEnd }
                    : null,
        });
    });
    await act(async () => {
        await Promise.resolve();
    });
    return renderer;
}

function findPressableByTestID(renderer: any, testID: string) {
    const match = renderer.root
        .findAllByType('Pressable')
        .find((node: any) => node.props.testID === testID);
    if (!match) {
        throw new Error(`Pressable with testID="${testID}" not found`);
    }
    return match;
}

function textValue(node: { props: { children?: unknown } }): string {
    const children = node.props.children;
    if (Array.isArray(children)) {
        return children.map((item) => (typeof item === 'string' || typeof item === 'number' ? String(item) : '')).join('');
    }
    return String(children ?? '');
}

describe('UsagePanel', () => {
    const originalConsoleError = console.error;
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        mocks.credentials = { token: 'test' };
        mocks.currentMachineId = null;
        mocks.extraSessions = {};
        mocks.currentCodexProfileId = null;
        mocks.language = 'en';
        mocks.machines = [];
        mocks.codexProfiles = [];
        mocks.codexBindings = [];
        mocks.codexLoading = false;
        mocks.codexError = null;
        mocks.percentageDisplay = 'used';
        mocks.rosterMode = 'compact';
        mocks.getUsageForPeriod.mockReset();
        mocks.machineRPC.mockReset();
        mocks.codexRefresh.mockReset();
        mocks.codexReload.mockReset();
        mocks.requestCodexQuotaGrant.mockReset();
        mocks.machineRPC.mockResolvedValue({ type: 'success' });
        mocks.codexRefresh.mockResolvedValue(true);
        mocks.codexReload.mockResolvedValue(undefined);
        mocks.requestCodexQuotaGrant.mockResolvedValue({ grant: 'g'.repeat(43) });
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation((...values: unknown[]) => {
            if (values[0] === 'react-test-renderer is deprecated. See https://react.dev/warnings/react-test-renderer') return;
            originalConsoleError(...values);
        });
    });

    afterEach(() => {
        vi.useRealTimers();
        consoleErrorSpy.mockRestore();
    });

    it('renders the unified multi-agent roster on overview, toggles used/remaining, uses sibling refresh buttons, and lazy-loads history', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-11T10:00:00.000Z'));
        mocks.getUsageForPeriod.mockResolvedValue({ usage: [] });
        mocks.machines = [{
            id: 'mac-1',
            active: true,
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: Date.parse('2026-12-11T09:59:00.000Z'),
                    providers: {
                        codex: {
                            provider: 'codex',
                            status: 'ok',
                            source: 'local',
                            planType: 'Pro',
                            updatedAt: Date.parse('2026-12-11T09:59:00.000Z'),
                            windows: [
                                { id: 'weekly', windowMinutes: 10080, usedPercent: 56, resetsAt: Date.parse('2026-12-17T09:00:00.000Z') },
                                { id: '5h', windowMinutes: 300, usedPercent: 14, resetsAt: Date.parse('2026-12-11T14:00:00.000Z') },
                            ],
                        },
                        antigravity: {
                            provider: 'antigravity',
                            status: 'ok',
                            updatedAt: Date.parse('2026-12-11T09:59:00.000Z'),
                            windows: [
                                { id: 'gemini-weekly', group: 'Gemini', label: 'Gemini', windowMinutes: 10080, usedPercent: 19, resetsAt: Date.parse('2026-12-16T17:00:00.000Z') },
                                { id: 'gemini-5h', group: 'Gemini', label: 'Gemini', windowMinutes: 300, usedPercent: 3, resetsAt: Date.parse('2026-12-11T14:48:00.000Z') },
                            ],
                        },
                        claude: {
                            provider: 'claude',
                            status: 'unauthenticated',
                            updatedAt: Date.parse('2026-12-11T09:59:00.000Z'),
                            windows: [],
                            errorCode: 'not-signed-in',
                        },
                    },
                },
            },
        }];

        const renderer = await renderUsagePanel();
        expect(renderer.root.findByProps({ testID: 'agent-usage-roster' })).toBeTruthy();
        // Lazy-loading: Overview tab must NOT fetch API usage history or refresh-codex-usage.
        expect(mocks.getUsageForPeriod).not.toHaveBeenCalled();
        expect(mocks.machineRPC).not.toHaveBeenCalled();

        // Provider drill-down row and its inline refresh button must be SIBLINGS (no nested <button>).
        const agyRow = findPressableByTestID(renderer, 'agent-usage-row-antigravity');
        expect(agyRow.findAllByType('Pressable')).toHaveLength(1); // only itself, never nesting refresh button
        expect(findPressableByTestID(renderer, 'agent-usage-refresh-antigravity')).toBeTruthy();

        let texts = renderer.root.findAllByType('Text').map(textValue);
        expect(texts).toContain('56%');
        expect(texts).toContain('19%');

        // Toggle from used → remaining
        act(() => findPressableByTestID(renderer, 'agent-usage-display-toggle').props.onPress());
        texts = renderer.root.findAllByType('Text').map(textValue);
        expect(texts).toContain('44%');
        expect(texts).toContain('81%');

        // Drill down into Antigravity detail view
        act(() => findPressableByTestID(renderer, 'agent-usage-row-antigravity').props.onPress());
        expect(renderer.root.findByProps({ testID: 'agent-usage-detail-antigravity' })).toBeTruthy();
        texts = renderer.root.findAllByType('Text').map(textValue);
        expect(texts).toContain('97%'); // 100 - 3% remaining for 5h

        // Navigate back to roster
        act(() => findPressableByTestID(renderer, 'agent-usage-detail-back').props.onPress());
        expect(renderer.root.findByProps({ testID: 'agent-usage-roster' })).toBeTruthy();

        act(() => renderer.unmount());
    });

    it('keeps machine, displayed Codex account, and refresh target aligned when switching machines A → B', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-11T10:00:00.000Z'));
        const profileA = {
            id: '00000000-0000-4000-8000-00000000000a',
            displayName: 'Codex · A',
            status: 'available' as const,
            credentialVersion: 1,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-11T00:00:00.000Z',
            lastValidatedAt: '2026-12-11T00:00:00.000Z',
            quota: { state: 'current' as const, remainingPercent: 80, weeklyResetsAt: '2026-12-17T09:00:00.000Z', observedAt: '2026-12-11T09:50:00.000Z' },
        };
        const profileB = {
            id: '00000000-0000-4000-8000-00000000000b',
            displayName: 'Codex · B',
            status: 'available' as const,
            credentialVersion: 1,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-11T00:00:00.000Z',
            lastValidatedAt: '2026-12-11T00:00:00.000Z',
            quota: { state: 'current' as const, remainingPercent: 35, weeklyResetsAt: '2026-12-17T09:00:00.000Z', observedAt: '2026-12-11T09:50:00.000Z' },
        };
        mocks.codexProfiles = [profileA, profileB];
        mocks.codexBindings = [
            { machineId: 'machine-a', profileId: profileA.id, version: 1 },
            { machineId: 'machine-b', profileId: profileB.id, version: 1 },
        ];
        mocks.currentMachineId = 'machine-a';
        mocks.currentCodexProfileId = profileA.id;
        mocks.machines = [
            { id: 'machine-a', active: true, metadata: { displayName: 'Mac A' }, daemonState: null },
            { id: 'machine-b', active: true, metadata: { displayName: 'Mac B' }, daemonState: null },
        ];

        const renderer = await renderUsagePanel();
        // Starts on Machine A showing Codex · A (20% used).
        expect(renderer.root.findAllByType('Text').map(textValue)).toContain('20%');

        // Switch device to Machine B -> MUST switch displayed account to Codex · B (65% used), NOT stay on A's session profile!
        act(() => findPressableByTestID(renderer, 'agent-usage-machine-machine-b').props.onPress());
        expect(renderer.root.findAllByType('Text').map(textValue)).toContain('65%');

        // Refreshing Codex on Machine B triggers ONLY the managed refresh for profile B on machine-b (no local Codex probe).
        mocks.machineRPC.mockClear();
        mocks.codexRefresh.mockClear();
        await act(async () => {
            findPressableByTestID(renderer, 'agent-usage-refresh-codex').props.onPress();
            await Promise.resolve();
        });
        expect(mocks.codexRefresh).toHaveBeenCalledExactlyOnceWith(profileB.id, 'machine-b');
        expect(mocks.machineRPC).not.toHaveBeenCalledWith(
            'machine-b',
            'refresh-agent-usage',
            expect.anything(),
            expect.anything(),
        );

        act(() => renderer.unmount());
    });

    it('surfaces explicit inline error feedback on real server RPC method not available and decrypted { error } payloads', async () => {
        mocks.machines = [{
            id: 'legacy-mac',
            active: true,
            metadata: { displayName: 'Legacy Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: Date.now(),
                    providers: {
                        antigravity: {
                            provider: 'antigravity',
                            status: 'ok',
                            updatedAt: Date.now(),
                            windows: [{ id: 'gemini-weekly', group: 'Gemini', windowMinutes: 10080, usedPercent: 18, resetsAt: Date.now() + 3600_000 }],
                        },
                        claude: {
                            provider: 'claude',
                            status: 'ok',
                            updatedAt: Date.now(),
                            windows: [{ id: '5h', windowMinutes: 300, usedPercent: 10, resetsAt: Date.now() + 3600_000 }],
                        },
                    },
                },
            },
        }];
        // Real happy-server rpcHandler error string when old daemon lacks refresh-agent-usage.
        mocks.machineRPC.mockRejectedValueOnce(new Error('RPC method not available'));

        const renderer = await renderUsagePanel();
        await act(async () => {
            findPressableByTestID(renderer, 'agent-usage-refresh-antigravity').props.onPress();
            await Promise.resolve();
        });

        let texts = renderer.root.findAllByType('Text').map(textValue);
        expect(texts).toContain('usage.daemonUnsupported');

        // Registered handler returning decrypted `{ type: 'error', error: '...' }` must also surface failure!
        mocks.machineRPC.mockResolvedValueOnce({ type: 'error', error: 'probe failed' });
        await act(async () => {
            findPressableByTestID(renderer, 'agent-usage-refresh-claude').props.onPress();
            await Promise.resolve();
        });
        texts = renderer.root.findAllByType('Text').map(textValue);
        expect(texts).toContain('usage.refreshFailed');

        // A `{ type: 'success' }` RPC response with missing target provider (`providers: {}`)
        // or mismatched provider ID inside the key must ALSO report failure instead of clearing errors!
        mocks.machineRPC.mockResolvedValueOnce({
            type: 'success',
            agentUsage: {
                version: 1,
                scannedAt: Date.now(),
                providers: {
                    antigravity: { provider: 'codex', status: 'ok', updatedAt: Date.now(), windows: [] },
                },
            },
        });
        await act(async () => {
            findPressableByTestID(renderer, 'agent-usage-refresh-antigravity').props.onPress();
            await Promise.resolve();
        });
        texts = renderer.root.findAllByType('Text').map(textValue);
        expect(texts).toContain('usage.refreshFailed');

        act(() => renderer.unmount());
    });

    it('does not double-count real CLI usage-report totals and keeps period selector visible when 7d history is empty', async () => {
        const realUsagePoint = [{
            timestamp: 1733904000,
            tokens: { total: 100, input: 70, output: 20, cache_creation: 5, cache_read: 5 },
            cost: { total: 0.05, input: 0.03, output: 0.02 },
            reportCount: 1,
        }];
        expect(realCalculateTotals(realUsagePoint).totalTokens).toBe(100);

        mocks.getUsageForPeriod.mockImplementation((_creds: unknown, period: string) => {
            if (period === '7days') return Promise.resolve({ usage: [] });
            return Promise.resolve({ usage: realUsagePoint });
        });

        const renderer = await renderUsagePanel({ initialTab: 'history' });

        // Even though 7days is empty, the period selector MUST remain visible so the user can switch to 30days!
        expect(renderer.root.findByProps({ testID: 'usage-period-selector' })).toBeTruthy();
        expect(renderer.root.findAllByType('Text').map(textValue)).toContain('usage.noData');

        // Switch to 30days -> displays exact non-doubled total (100, NOT 200) and $0.0500 (NOT $0.1000).
        await act(async () => {
            findPressableByTestID(renderer, 'usage-period-30days').props.onPress();
            await Promise.resolve();
        });
        const texts = renderer.root.findAllByType('Text').map(textValue);
        expect(texts).toContain('100');
        expect(texts).not.toContain('200');
        expect(texts).toContain('$0.0500');
        expect(texts).not.toContain('$0.1000');
        // Breakdown fields ('total', 'input', 'output') MUST NOT be shown as models in UsageBar.
        expect(renderer.root.findAllByType('UsageBar')).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it('switches Codex account quota in detail while preserving current machine local activity in history', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-09-14T10:00:00.000Z'));
        mocks.getUsageForPeriod.mockResolvedValue({ usage: [] });
        mocks.percentageDisplay = 'remaining';
        mocks.codexProfiles = [
            {
                id: '00000000-0000-4000-8000-000000000001', displayName: 'Codex · 5C7D', status: 'available', credentialVersion: 1,
                createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', lastValidatedAt: '2026-09-01T00:00:00.000Z',
                quota: { state: 'current', remainingPercent: 77, weeklyResetsAt: '2026-09-19T09:15:00.000Z', observedAt: '2026-09-14T09:00:00.000Z' },
            },
            {
                id: '00000000-0000-4000-8000-000000000002', displayName: 'Codex · 8A6C', status: 'available', credentialVersion: 1,
                createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', lastValidatedAt: '2026-09-01T00:00:00.000Z',
                quota: { state: 'current', remainingPercent: 98, weeklyResetsAt: '2026-09-19T08:15:00.000Z', observedAt: '2026-09-14T09:05:00.000Z' },
            },
        ];
        mocks.currentMachineId = 'current-machine';
        mocks.currentCodexProfileId = mocks.codexProfiles[1].id;
        const day = (date: string, totalTokens: number) => ({
            date, inputTokens: totalTokens, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0,
            totalTokens, tokenCountEvents: 1, sessions: 1, totalOnlyTokens: 0,
        });
        mocks.machines = [{
            id: 'current-machine',
            active: true,
            daemonState: {
                codexUsage: { source: 'codex-session-jsonl', scannedAt: Date.UTC(2026, 8, 14), days: [day('2026-09-14', 300)] },
                codexAccountUsage: [
                    { profileId: mocks.codexProfiles[0].id, usage: { source: 'codex-session-jsonl', scannedAt: Date.UTC(2026, 8, 14), days: [day('2026-09-14', 100)] } },
                    { profileId: mocks.codexProfiles[1].id, usage: { source: 'codex-session-jsonl', scannedAt: Date.UTC(2026, 8, 14), days: [day('2026-09-14', 900)] } },
                ],
            },
        }];

        const renderer = await renderUsagePanel({ initialProvider: 'codex' });
        expect(renderer.root.findAllByType('Text').map(textValue)).toContain('98%');

        const firstAccount = renderer.root.findByProps({ testID: `codex-usage-scope-${mocks.codexProfiles[0].id}` });
        act(() => firstAccount.props.onPress());
        expect(renderer.root.findAllByType('Text').map(textValue)).toContain('77%');

        // Switch to History & Stats tab — local machine heatmap remains 300 tokens regardless of chosen profile.
        await act(async () => {
            renderer.root.findByProps({ testID: 'usage-panel-tab-history' }).props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findByProps({ testID: 'codex-usage-day-2026-09-14' }).props.accessibilityLabel).toContain('"tokens":"300"');

        act(() => renderer.unmount());
    });

    it('uses semantic ginghamDark surface states for Codex account scope chips', async () => {
        mocks.getUsageForPeriod.mockResolvedValue({ usage: [] });
        mocks.codexProfiles = [{
            id: '00000000-0000-4000-8000-000000000001', displayName: 'Codex · 5C7D', status: 'available', credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', lastValidatedAt: null,
            quota: { state: 'unknown', remainingPercent: null, weeklyResetsAt: null, observedAt: null },
        }];

        const renderer = await renderUsagePanel({ initialProvider: 'codex' });
        const selectedAccount = findPressableByTestID(renderer, `codex-usage-scope-${mocks.codexProfiles[0].id}`);

        expect(typeof selectedAccount.props.style).toBe('function');
        expect(selectedAccount.props.style({ pressed: false })).toContainEqual(expect.objectContaining({ backgroundColor: appThemes.ginghamDark.colors.surface }));
        expect(selectedAccount.props.style({ pressed: true })).toContainEqual(expect.objectContaining({ backgroundColor: appThemes.ginghamDark.colors.surfacePressed }));
        expect(selectedAccount.props.style({ pressed: false })).toContainEqual(expect.objectContaining({ backgroundColor: appThemes.ginghamDark.colors.surfaceSelected }));

        act(() => renderer.unmount());
    });

    it('does not leak unattributed local JSONL log rate limits as a Codex account balance', async () => {
        mocks.getUsageForPeriod.mockResolvedValue({ usage: [] });
        mocks.machines = [{
            daemonState: {
                codexUsage: {
                    source: 'codex-session-jsonl',
                    scannedAt: 200,
                    latestEvent: {
                        rateLimits: {
                            planType: 'pro',
                            primary: { usedPercent: 49, windowMinutes: 10080 },
                        },
                    },
                },
            },
        }];

        const renderer = await renderUsagePanel();
        const texts = renderer.root.findAllByType('Text').map(textValue);

        expect(texts).not.toContain('51%');
        expect(texts).not.toContain('49%');

        act(() => renderer.unmount());
    });

    it.each([
        ['current', 'current', true, '100'],
        ['missing', 'missing', false, null],
        ['ambiguous', null, true, null],
    ] as const)('isolates local history with %s machine context', async (_, currentId, active, expected) => {
        mocks.getUsageForPeriod.mockResolvedValue({ usage: [] });
        mocks.currentMachineId = currentId;
        mocks.machines = ['current', 'other'].map((id, index) => ({
            id,
            active,
            daemonState: {
                codexUsage: {
                    source: 'codex-session-jsonl',
                    scannedAt: Date.UTC(2026, 8, 14),
                    days: [{ date: '2026-09-14', totalTokens: (index + 1) * 100, sessions: 1 }],
                },
            },
        }));
        const renderer = await renderUsagePanel({ initialTab: 'history' });
        const cells = renderer.root.findAllByProps({ testID: 'codex-usage-day-2026-09-14' });
        if (expected) {
            expect(cells).toHaveLength(1);
            expect(cells[0].props.accessibilityLabel).toContain(`"tokens":"${expected}"`);
            expect(mocks.machineRPC).toHaveBeenCalledWith(
                'current',
                'refresh-codex-usage',
                {},
                expect.objectContaining({ timeoutMs: expect.any(Number) }),
            );
        } else {
            expect(cells).toHaveLength(0);
            expect(mocks.machineRPC).not.toHaveBeenCalled();
        }
        act(() => renderer.unmount());
    });

    it('uses explicit session context and resets selected day when changing machines', async () => {
        mocks.getUsageForPeriod.mockResolvedValue({ usage: [] });
        mocks.currentMachineId = 'current';
        mocks.extraSessions = { explicit: { metadata: { machineId: 'other' } } };
        mocks.machines = ['current', 'other'].map((id, index) => ({
            id,
            active: true,
            daemonState: {
                codexUsage: {
                    source: 'codex-session-jsonl',
                    scannedAt: Date.UTC(2026, 8, 14),
                    days: [{ date: '2026-09-14', totalTokens: (index + 1) * 100, sessions: 1 }],
                },
            },
        }));
        const renderer = await renderUsagePanel({ initialTab: 'history' });
        act(() => renderer.root.findByProps({ testID: 'codex-usage-day-2026-09-13' }).props.onPress());
        mocks.machineRPC.mockClear();
        await act(async () => renderer.update(<UsagePanel sessionId="explicit" initialTab="history" />));
        const day = renderer.root.findByProps({ testID: 'codex-usage-day-2026-09-14' });
        expect(day.props.accessibilityLabel).toContain('"tokens":"200"');
        expect(day.props.accessibilityState.selected).toBe(true);
        expect(mocks.machineRPC).toHaveBeenCalledWith(
            'other',
            'refresh-codex-usage',
            {},
            expect.objectContaining({ timeoutMs: expect.any(Number) }),
        );
        act(() => renderer.unmount());
    });

    it('uses selected-tab semantics for API token and cost charts in history tab', async () => {
        const usage = [{
            timestamp: 1,
            tokens: { 'claude-sonnet-4': 12 },
            cost: { 'claude-sonnet-4': 0.01 },
            reportCount: 1,
        }];
        mocks.getUsageForPeriod.mockResolvedValue({ usage });
        const renderer = await renderUsagePanel({ initialTab: 'history' });

        const metricTabs = renderer.root.findAllByType('Pressable')
            .filter((node: any) => node.props.accessibilityRole === 'tab')
            .filter((node: any) => {
                const text = node.findAllByType('Text').map(textValue);
                return text.includes('usage.tokens') || text.includes('usage.cost');
            });

        expect(metricTabs.map((node: any) => node.props['aria-selected'])).toEqual([true, false]);

        act(() => metricTabs[1].props.onPress());
        const updatedMetricTabs = renderer.root.findAllByType('Pressable')
            .filter((node: any) => node.props.accessibilityRole === 'tab')
            .filter((node: any) => {
                const text = node.findAllByType('Text').map(textValue);
                return text.includes('usage.tokens') || text.includes('usage.cost');
            });
        expect(updatedMetricTabs.map((node: any) => node.props['aria-selected'])).toEqual([false, true]);

        act(() => renderer.unmount());
    });

    it('ignores an older API usage request that resolves after the latest session request', async () => {
        let resolveFirst!: (value: { usage: unknown[] }) => void;
        let resolveSecond!: (value: { usage: unknown[] }) => void;
        const firstRequest = new Promise<{ usage: unknown[] }>((resolve) => {
            resolveFirst = resolve;
        });
        const secondRequest = new Promise<{ usage: unknown[] }>((resolve) => {
            resolveSecond = resolve;
        });
        mocks.getUsageForPeriod.mockImplementation((_credentials: unknown, _period: unknown, sessionId: string) => (
            sessionId === 'first' ? firstRequest : secondRequest
        ));

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<UsagePanel sessionId="first" initialTab="history" />);
        });
        await act(async () => {
            renderer.update(<UsagePanel sessionId="second" initialTab="history" />);
        });

        const latestUsage = [{
            timestamp: 2,
            tokens: { latest: 5 },
            cost: { latest: 0.02 },
            reportCount: 1,
        }];
        await act(async () => {
            resolveSecond({ usage: latestUsage });
            await Promise.resolve();
        });
        expect(renderer.root.findByType('UsageChart').props.data).toEqual(latestUsage);

        const staleUsage = [{
            timestamp: 1,
            tokens: { stale: 9 },
            cost: { stale: 0.09 },
            reportCount: 1,
        }];
        await act(async () => {
            resolveFirst({ usage: staleUsage });
            await Promise.resolve();
        });
        expect(renderer.root.findByType('UsageChart').props.data).toEqual(latestUsage);

        act(() => renderer.unmount());
    });

    it('disables history retry while loading and clears stale error immediately when switching period', async () => {
        let resolveRetry!: (value: { usage: unknown[] }) => void;
        let resolveNextPeriod!: (value: { usage: unknown[] }) => void;
        const retryRequest = new Promise<{ usage: unknown[] }>((resolve) => {
            resolveRetry = resolve;
        });
        const nextPeriodRequest = new Promise<{ usage: unknown[] }>((resolve) => {
            resolveNextPeriod = resolve;
        });
        mocks.getUsageForPeriod
            .mockRejectedValueOnce(new Error('network boom'))
            .mockReturnValueOnce(retryRequest)
            .mockReturnValueOnce(nextPeriodRequest);

        const renderer = await renderUsagePanel({ initialTab: 'history' });
        const retryBtn = findPressableByTestID(renderer, 'usage-history-retry');
        expect(retryBtn.props.disabled).toBe(false);
        expect(mocks.getUsageForPeriod).toHaveBeenCalledTimes(1);

        // Rapid double-press on retry only triggers one request because the button disables while loading.
        act(() => {
            retryBtn.props.onPress();
        });
        const disabledRetryBtn = findPressableByTestID(renderer, 'usage-history-retry');
        expect(disabledRetryBtn.props.disabled).toBe(true);
        expect(disabledRetryBtn.props.accessibilityState).toEqual({ disabled: true });
        act(() => {
            disabledRetryBtn.props.onPress();
        });
        expect(mocks.getUsageForPeriod).toHaveBeenCalledTimes(2);

        // Switching period while error is present immediately clears the error banner for the new query.
        act(() => {
            findPressableByTestID(renderer, 'usage-period-30days').props.onPress();
        });
        expect(renderer.root.findAllByProps({ testID: 'usage-history-retry' })).toHaveLength(0);
        expect(mocks.getUsageForPeriod).toHaveBeenCalledTimes(3);

        await act(async () => {
            resolveRetry({ usage: [] });
            resolveNextPeriod({ usage: [] });
            await Promise.resolve();
        });
        act(() => renderer.unmount());
    });

    it.each([
        ['empty providers map', {}],
        ['mismatched provider ID', { antigravity: { provider: 'codex', status: 'ok', updatedAt: Date.now(), windows: [] } }],
        ['stale probe-failed reading', {
            antigravity: {
                provider: 'antigravity',
                status: 'ok',
                stale: true,
                errorCode: 'probe-failed',
                updatedAt: Date.now() - 60_000,
                windows: [{ id: 'gemini-weekly', group: 'Gemini', windowMinutes: 10080, usedPercent: 18, resetsAt: Date.now() + 3600_000 }],
            },
        }],
    ] as const)('reports refreshFailed from a clean state when RPC success returns %s', async (_label, providersPayload) => {
        mocks.machines = [{
            id: 'mac-clean',
            active: true,
            metadata: { displayName: 'Clean Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: Date.now(),
                    providers: {
                        antigravity: {
                            provider: 'antigravity',
                            status: 'ok',
                            updatedAt: Date.now(),
                            windows: [{ id: 'gemini-weekly', group: 'Gemini', windowMinutes: 10080, usedPercent: 18, resetsAt: Date.now() + 3600_000 }],
                        },
                    },
                },
            },
        }];
        mocks.machineRPC.mockResolvedValueOnce({
            type: 'success',
            agentUsage: {
                version: 1,
                scannedAt: Date.now(),
                providers: providersPayload,
            },
        });

        const renderer = await renderUsagePanel();
        expect(renderer.root.findAllByType('Text').map(textValue)).not.toContain('usage.refreshFailed');

        await act(async () => {
            findPressableByTestID(renderer, 'agent-usage-refresh-antigravity').props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findAllByType('Text').map(textValue)).toContain('usage.refreshFailed');

        act(() => renderer.unmount());
    });

    it('aborts in-flight history requests when switching period or unmounting', async () => {
        const signals: AbortSignal[] = [];
        mocks.getUsageForPeriod.mockImplementation((_creds: unknown, _period: unknown, _sessionId: unknown, options?: { signal?: AbortSignal }) => {
            if (options?.signal) signals.push(options.signal);
            return new Promise(() => {});
        });

        const renderer = await renderUsagePanel({ initialTab: 'history' });
        expect(signals).toHaveLength(1);
        expect(signals[0].aborted).toBe(false);

        act(() => {
            findPressableByTestID(renderer, 'usage-period-30days').props.onPress();
        });
        expect(signals[0].aborted).toBe(true);
        expect(signals).toHaveLength(2);
        expect(signals[1].aborted).toBe(false);

        act(() => renderer.unmount());
        expect(signals[1].aborted).toBe(true);
    });

    it('isolates refreshErrorNonce per machine so a delayed failure on machine A never perturbs machine B', async () => {
        let rejectMachineA!: (err: Error) => void;
        const pendingMachineA = new Promise((_resolve, reject) => {
            rejectMachineA = reject;
        });
        mocks.machines = [
            {
                id: 'mac-a',
                active: true,
                metadata: { displayName: 'Mac A' },
                daemonState: { agentUsage: { version: 1, scannedAt: Date.now(), providers: {} } },
            },
            {
                id: 'mac-b',
                active: true,
                metadata: { displayName: 'Mac B' },
                daemonState: { agentUsage: { version: 1, scannedAt: Date.now(), providers: {} } },
            },
        ];
        mocks.machineRPC
            .mockReturnValueOnce(pendingMachineA)
            .mockRejectedValueOnce(new Error('machine B boom'));

        let latest!: AgentUsageController;
        function Harness() {
            latest = useAgentUsage();
            return null;
        }

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness />);
            await Promise.resolve();
        });
        expect(latest.selectedMachineId).toBe('mac-a');

        // Start refresh on Machine A (stays pending).
        let machineARefresh!: Promise<void>;
        act(() => {
            machineARefresh = latest.refreshProvider('antigravity');
        });

        // Switch to Machine B and record one failure on Machine B.
        act(() => {
            latest.setSelectedMachineId('mac-b');
        });
        await act(async () => {
            await latest.refreshProvider('antigravity');
        });
        expect(latest.selectedMachineId).toBe('mac-b');
        expect(latest.lastRefreshAllError).toBe('failed');
        const nonceBeforeLateFailure = latest.refreshErrorNonce;
        expect(nonceBeforeLateFailure).toBe(1);

        // Now Machine A's delayed RPC rejects — Machine B's refreshErrorNonce MUST NOT change!
        await act(async () => {
            rejectMachineA(new Error('late machine A boom'));
            await machineARefresh;
        });
        expect(latest.selectedMachineId).toBe('mac-b');
        expect(latest.refreshErrorNonce).toBe(nonceBeforeLateFailure);

        act(() => renderer.unmount());
    });

    it('reports refreshFailed when local Codex switches account mid-probe (unavailable + probe-failed)', async () => {
        mocks.machines = [{
            id: 'mac-switch',
            active: true,
            metadata: { displayName: 'Switch Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: Date.now(),
                    providers: {
                        codex: {
                            provider: 'codex',
                            status: 'ok',
                            updatedAt: Date.now(),
                            windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 30, resetsAt: Date.now() + 3600_000 }],
                        },
                    },
                },
            },
        }];
        mocks.machineRPC.mockResolvedValueOnce({
            type: 'success',
            agentUsage: {
                version: 1,
                scannedAt: Date.now(),
                providers: {
                    codex: {
                        provider: 'codex',
                        status: 'unavailable',
                        errorCode: 'probe-failed',
                        updatedAt: Date.now(),
                        windows: [],
                    },
                },
            },
        });

        const renderer = await renderUsagePanel();
        expect(renderer.root.findAllByType('Text').map(textValue)).not.toContain('usage.refreshFailed');
        await act(async () => {
            findPressableByTestID(renderer, 'agent-usage-refresh-codex').props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findAllByType('Text').map(textValue)).toContain('usage.refreshFailed');

        act(() => renderer.unmount());
    });

    it('isolates shared managed Codex refresh failures per selected machine context', async () => {
        let resolveCodexRefresh!: (ok: boolean) => void;
        mocks.codexRefresh.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
            resolveCodexRefresh = resolve;
        }));
        mocks.codexProfiles = [{
            id: '00000000-0000-4000-8000-000000000010',
            displayName: 'Shared Pro',
            status: 'available',
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            quota: { state: 'current', remainingPercent: 80, weeklyResetsAt: '2026-12-20T00:00:00.000Z', observedAt: '2026-12-11T09:00:00.000Z' },
        }];
        mocks.codexBindings = [{ machineId: 'mac-shared', profileId: mocks.codexProfiles[0].id, version: 1 }];
        mocks.machines = [
            { id: 'mac-a', active: true, metadata: { displayName: 'Mac A' }, daemonState: {} },
            { id: 'mac-b', active: true, metadata: { displayName: 'Mac B' }, daemonState: {} },
            { id: 'mac-shared', active: true, metadata: { displayName: 'Shared Mac' }, daemonState: {} },
        ];

        let latest!: AgentUsageController;
        function Harness() {
            latest = useAgentUsage();
            return null;
        }
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness />);
            await Promise.resolve();
        });
        expect(latest.selectedMachineId).toBe('mac-a');

        let pendingRefresh!: Promise<void>;
        act(() => {
            pendingRefresh = latest.refreshProvider('codex');
        });

        // Switch to Mac B before Mac A's shared managed Codex refresh fails.
        act(() => {
            latest.setSelectedMachineId('mac-b');
        });
        await act(async () => {
            resolveCodexRefresh(false);
            await pendingRefresh;
        });

        expect(latest.selectedMachineId).toBe('mac-b');
        expect(latest.lastRefreshAllError).toBeNull();
        expect(latest.refreshErrorNonce).toBe(0);

        act(() => renderer.unmount());
    });

    it('keeps unbound machine pinned to local Codex on mid-probe account switch even when managed accounts exist', async () => {
        mocks.codexProfiles = [{
            id: '00000000-0000-4000-8000-000000000020',
            displayName: 'Other Device Pro',
            status: 'available',
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            quota: { state: 'current', remainingPercent: 88, weeklyResetsAt: '2026-12-20T00:00:00.000Z', observedAt: '2026-12-11T09:00:00.000Z' },
        }];
        mocks.codexBindings = [{ machineId: 'mac-other', profileId: mocks.codexProfiles[0].id, version: 1 }];
        mocks.machines = [
            {
                id: 'mac-unbound',
                active: true,
                metadata: { displayName: 'Unbound Local Mac' },
                daemonState: {
                    agentUsage: {
                        version: 1,
                        scannedAt: Date.now(),
                        providers: {
                            codex: {
                                provider: 'codex',
                                status: 'ok',
                                source: 'local',
                                updatedAt: Date.now(),
                                windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 25, resetsAt: Date.now() + 3600_000 }],
                            },
                        },
                    },
                },
            },
            { id: 'mac-other', active: true, metadata: { displayName: 'Other Mac' }, daemonState: {} },
        ];
        mocks.machineRPC.mockResolvedValueOnce({
            type: 'success',
            agentUsage: {
                version: 1,
                scannedAt: Date.now() + 1000,
                providers: {
                    codex: {
                        provider: 'codex',
                        status: 'unavailable',
                        source: 'local',
                        errorCode: 'probe-failed',
                        updatedAt: Date.now() + 1000,
                        windows: [],
                    },
                },
            },
        });

        let latest!: AgentUsageController;
        function Harness() {
            latest = useAgentUsage();
            return null;
        }
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness />);
            await Promise.resolve();
        });
        expect(latest.selectedMachineId).toBe('mac-unbound');
        expect(latest.providers.find((p) => p.provider === 'codex')?.refreshTarget).toEqual({
            kind: 'machine-provider',
            provider: 'codex',
            machineId: 'mac-unbound',
        });

        await act(async () => {
            await latest.refreshProvider('codex');
        });
        // Must STAY on local Codex (never auto-switch to Other Device Pro!) and keep refresh failure visible.
        expect(latest.providers.find((p) => p.provider === 'codex')?.refreshTarget).toEqual({
            kind: 'machine-provider',
            provider: 'codex',
            machineId: 'mac-unbound',
        });
        expect(latest.getProviderRefreshError('codex')).toBe('failed');

        // A subsequent background push with `unavailable + errorCode: null` MUST STILL keep local Codex pinned!
        mocks.machines = [
            {
                id: 'mac-unbound',
                active: true,
                metadata: { displayName: 'Unbound Local Mac' },
                daemonState: {
                    agentUsage: {
                        version: 1,
                        scannedAt: Date.now() + 5_000,
                        providers: {
                            codex: {
                                provider: 'codex',
                                status: 'unavailable',
                                source: 'local',
                                errorCode: null,
                                updatedAt: Date.now() + 5_000,
                                checkedAt: Date.now() + 5_000,
                                windows: [],
                            },
                        },
                    },
                },
            },
            { id: 'mac-other', active: true, metadata: { displayName: 'Other Mac' }, daemonState: {} },
        ];
        act(() => {
            renderer.update(<Harness />);
        });
        expect(latest.providers.find((p) => p.provider === 'codex')?.refreshTarget).toEqual({
            kind: 'machine-provider',
            provider: 'codex',
            machineId: 'mac-unbound',
        });
        expect(latest.getProviderRefreshError('codex')).toBe('failed');

        // A later healthy push with strictly newer `updatedAt` automatically clears the stale failure banner!
        mocks.machines = [
            {
                id: 'mac-unbound',
                active: true,
                metadata: { displayName: 'Unbound Local Mac' },
                daemonState: {
                    agentUsage: {
                        version: 1,
                        scannedAt: Date.now() + 10_000,
                        providers: {
                            codex: {
                                provider: 'codex',
                                status: 'ok',
                                source: 'local',
                                updatedAt: Date.now() + 10_000,
                                checkedAt: Date.now() + 10_000,
                                windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 30, resetsAt: Date.now() + 3600_000 }],
                            },
                        },
                    },
                },
            },
            { id: 'mac-other', active: true, metadata: { displayName: 'Other Mac' }, daemonState: {} },
        ];
        await act(async () => {
            renderer.update(<Harness />);
            await Promise.resolve();
        });
        expect(latest.getProviderRefreshError('codex')).toBeNull();

        act(() => renderer.unmount());
    });

    it('keeps managed Codex refresh failure visible when bound device goes offline mid-refresh', async () => {
        let resolveRefresh!: (ok: boolean) => void;
        mocks.codexRefresh.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
            resolveRefresh = resolve;
        }));
        mocks.codexProfiles = [{
            id: '00000000-0000-4000-8000-000000000021',
            displayName: 'Bound Pro',
            status: 'available',
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            quota: { state: 'current', remainingPercent: 75, weeklyResetsAt: '2026-12-20T00:00:00.000Z', observedAt: '2026-12-11T09:00:00.000Z' },
        }];
        mocks.codexBindings = [{ machineId: 'mac-bound', profileId: mocks.codexProfiles[0].id, version: 1 }];
        mocks.machines = [{ id: 'mac-bound', active: true, metadata: { displayName: 'Bound Mac' }, daemonState: {} }];

        let latest!: AgentUsageController;
        function Harness({ tick }: { tick: number }) {
            void tick;
            latest = useAgentUsage();
            return null;
        }
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness tick={0} />);
            await Promise.resolve();
        });

        let pending!: Promise<void>;
        act(() => {
            pending = latest.refreshProvider('codex');
        });
        // Bound machine drops offline while refresh is in flight -> refreshTarget.machineId becomes null.
        mocks.machines = [{ id: 'mac-bound', active: false, metadata: { displayName: 'Bound Mac' }, daemonState: {} }];
        act(() => {
            renderer.update(<Harness tick={1} />);
        });
        await act(async () => {
            resolveRefresh(false);
            await pending;
        });

        expect(latest.providers.find((p) => p.provider === 'codex')?.refreshTarget).toEqual({
            kind: 'managed-codex',
            profileId: mocks.codexProfiles[0].id,
            machineId: null,
        });
        expect(latest.getProviderRefreshError('codex')).toBe('failed');
        expect(latest.lastRefreshAllError).toBe('failed');

        // Once a fresher server quota observation arrives for this profile, the stale failure clears automatically.
        mocks.codexProfiles = [{
            ...mocks.codexProfiles[0],
            quota: {
                ...mocks.codexProfiles[0].quota,
                remainingPercent: 70,
                observedAt: '2026-12-11T10:05:00.000Z',
            },
        }];
        await act(async () => {
            renderer.update(<Harness tick={2} />);
            await Promise.resolve();
        });
        expect(latest.getProviderRefreshError('codex')).toBeNull();

        act(() => renderer.unmount());
    });

    it('does not fire speculative local Codex RPC during Refresh All while managed account bindings are still loading', async () => {
        mocks.codexLoading = true;
        mocks.codexProfiles = [];
        mocks.codexBindings = [];
        mocks.machines = [{
            id: 'mac-loading',
            active: true,
            metadata: { displayName: 'Loading Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: Date.now(),
                    providers: {
                        codex: {
                            provider: 'codex',
                            status: 'ok',
                            source: 'local',
                            updatedAt: Date.now(),
                            windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 19, resetsAt: Date.now() + 3600_000 }],
                        },
                    },
                },
            },
        }];
        mocks.machineRPC.mockResolvedValueOnce({
            type: 'success',
            agentUsage: { version: 1, scannedAt: Date.now(), providers: { antigravity: { provider: 'antigravity', status: 'ok', updatedAt: Date.now(), windows: [] }, claude: { provider: 'claude', status: 'ok', updatedAt: Date.now(), windows: [] } } },
        });

        let latest!: AgentUsageController;
        function Harness() {
            latest = useAgentUsage();
            return null;
        }
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness />);
            await Promise.resolve();
        });

        expect(latest.providers.find((p) => p.provider === 'codex')?.refreshTarget).toEqual({
            kind: 'machine-provider',
            provider: 'codex',
            machineId: null,
        });
        await act(async () => {
            await latest.refreshAll();
        });
        expect(mocks.machineRPC).toHaveBeenCalledWith(
            'mac-loading',
            'refresh-agent-usage',
            { providers: ['antigravity', 'claude'], force: true },
            expect.anything(),
        );

        act(() => renderer.unmount());
    });

    it('clears a pinned local Codex selection synchronously when switching sessions to a bound machine', async () => {
        const boundProfileId = '00000000-0000-4000-8000-000000000031';
        mocks.codexProfiles = [{
            id: boundProfileId,
            displayName: 'Bound B Pro',
            status: 'available',
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            quota: { state: 'current', remainingPercent: 60, weeklyResetsAt: '2026-12-20T00:00:00.000Z', observedAt: '2026-12-11T09:00:00.000Z' },
        }];
        mocks.codexBindings = [{ machineId: 'mac-b', profileId: boundProfileId, version: 1 }];
        mocks.extraSessions = {
            'sess-a': { metadata: { machineId: 'mac-a' } },
            'sess-b': { metadata: { machineId: 'mac-b' } },
        };
        mocks.machines = [
            {
                id: 'mac-a',
                active: true,
                metadata: { displayName: 'Unbound Mac A' },
                daemonState: {
                    agentUsage: {
                        version: 1,
                        scannedAt: Date.now(),
                        providers: {
                            codex: {
                                provider: 'codex',
                                status: 'ok',
                                source: 'local',
                                updatedAt: Date.now(),
                                windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 15, resetsAt: Date.now() + 3600_000 }],
                            },
                        },
                    },
                },
            },
            { id: 'mac-b', active: true, metadata: { displayName: 'Bound Mac B' }, daemonState: {} },
        ];
        mocks.machineRPC.mockResolvedValue({
            type: 'success',
            agentUsage: {
                version: 1,
                scannedAt: Date.now(),
                providers: {
                    antigravity: { provider: 'antigravity', status: 'ok', updatedAt: Date.now(), windows: [] },
                    claude: { provider: 'claude', status: 'ok', updatedAt: Date.now(), windows: [] },
                },
            },
        });

        let latest!: AgentUsageController;
        function Harness({ sessionId }: { sessionId: string }) {
            latest = useAgentUsage({ sessionId });
            return null;
        }
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness sessionId="sess-a" />);
            await Promise.resolve();
        });
        expect(latest.selectedMachineId).toBe('mac-a');
        // Explicitly pin local Codex on Unbound Mac A.
        act(() => {
            latest.setSelectedCodexProfileId('__local__');
        });
        expect(latest.providers.find((p) => p.provider === 'codex')?.refreshTarget).toEqual({
            kind: 'machine-provider',
            provider: 'codex',
            machineId: 'mac-a',
        });

        // Switch active session to Bound Mac B — pin MUST clear synchronously on the first render!
        act(() => {
            renderer.update(<Harness sessionId="sess-b" />);
        });
        expect(latest.selectedMachineId).toBe('mac-b');
        expect(latest.providers.find((p) => p.provider === 'codex')?.refreshTarget).toEqual({
            kind: 'managed-codex',
            profileId: boundProfileId,
            machineId: 'mac-b',
        });

        await act(async () => {
            await latest.refreshAll();
        });
        expect(mocks.machineRPC).toHaveBeenCalledWith(
            'mac-b',
            'refresh-agent-usage',
            { providers: ['antigravity', 'claude'], force: true },
            expect.anything(),
        );
        expect(mocks.codexRefresh).toHaveBeenCalledWith(boundProfileId, 'mac-b');

        act(() => renderer.unmount());
    });

    it('blocks local Codex fallback when managed account binding fetch fails', async () => {
        mocks.codexLoading = false;
        mocks.codexError = 'codex-account-operation-failed';
        mocks.codexProfiles = [];
        mocks.codexBindings = [];
        mocks.machines = [{
            id: 'mac-err',
            active: true,
            metadata: { displayName: 'Error Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: Date.now(),
                    providers: {
                        codex: {
                            provider: 'codex',
                            status: 'ok',
                            source: 'local',
                            updatedAt: Date.now(),
                            windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 42, resetsAt: Date.now() + 3600_000 }],
                        },
                    },
                },
            },
        }];
        mocks.machineRPC.mockResolvedValueOnce({
            type: 'success',
            agentUsage: {
                version: 1,
                scannedAt: Date.now(),
                providers: {
                    antigravity: { provider: 'antigravity', status: 'ok', updatedAt: Date.now(), windows: [] },
                    claude: { provider: 'claude', status: 'ok', updatedAt: Date.now(), windows: [] },
                },
            },
        });

        let latest!: AgentUsageController;
        function Harness({ tick }: { tick: number }) {
            void tick;
            latest = useAgentUsage();
            return null;
        }
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness tick={0} />);
            await Promise.resolve();
        });

        const codexRow = latest.providers.find((p) => p.provider === 'codex');
        expect(codexRow?.status).toBe('error');
        expect(codexRow?.refreshTarget).toEqual({
            kind: 'machine-provider',
            provider: 'codex',
            machineId: null,
        });
        expect(codexRow?.hasLocalCodexOption).toBe(false);

        await act(async () => {
            await latest.refreshAll();
        });
        expect(mocks.machineRPC).toHaveBeenCalledWith(
            'mac-err',
            'refresh-agent-usage',
            { providers: ['antigravity', 'claude'], force: true },
            expect.anything(),
        );

        // Even when profiles were cached before a reload error wiped bindings, never misclassify as unbound local Codex.
        mocks.codexProfiles = [{
            id: '00000000-0000-4000-8000-000000000032',
            displayName: 'Cached Pro',
            status: 'available',
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            quota: { state: 'current', remainingPercent: 80, weeklyResetsAt: '2026-12-20T00:00:00.000Z', observedAt: '2026-12-11T09:00:00.000Z' },
        }];
        act(() => {
            renderer.update(<Harness tick={1} />);
        });
        const cachedCodexRow = latest.providers.find((p) => p.provider === 'codex');
        expect(cachedCodexRow?.refreshTarget).toEqual({
            kind: 'managed-codex',
            profileId: '00000000-0000-4000-8000-000000000032',
            machineId: null,
        });
        expect(cachedCodexRow?.hasLocalCodexOption).toBe(false);

        act(() => renderer.unmount());
    });

    it('auto-clears managed Codex refresh error when a fresher daemon 5h window push arrives', async () => {
        const profileId = '00000000-0000-4000-8000-000000000033';
        mocks.codexRefresh.mockResolvedValueOnce(false);
        mocks.codexProfiles = [{
            id: profileId,
            displayName: '5h Push Pro',
            status: 'available',
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            quota: { state: 'current', remainingPercent: 75, weeklyResetsAt: '2026-12-20T00:00:00.000Z', observedAt: '2026-12-11T09:00:00.000Z' },
        }];
        mocks.codexBindings = [{ machineId: 'mac-5h', profileId, version: 1 }];
        const initialDaemonObs = Date.parse('2026-12-11T09:05:00.000Z');
        mocks.machines = [{
            id: 'mac-5h',
            active: true,
            metadata: { displayName: '5h Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: initialDaemonObs,
                    providers: {},
                    codexAccountWindows: {
                        [profileId]: {
                            updatedAt: initialDaemonObs,
                            windows: [{ id: 'five-hour', windowMinutes: 300, usedPercent: 12, resetsAt: initialDaemonObs + 3600_000 }],
                        },
                    },
                },
            },
        }];

        let latest!: AgentUsageController;
        function Harness({ tick }: { tick: number }) {
            void tick;
            latest = useAgentUsage();
            return null;
        }
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness tick={0} />);
            await Promise.resolve();
        });

        await act(async () => {
            await latest.refreshProvider('codex');
        });
        expect(latest.getProviderRefreshError('codex')).toBe('failed');

        // Daemon pushes a strictly newer 5h observation (server weekly observedAt stays unchanged!).
        const newerDaemonObs = initialDaemonObs + 60_000;
        mocks.machines = [{
            id: 'mac-5h',
            active: true,
            metadata: { displayName: '5h Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: newerDaemonObs,
                    providers: {},
                    codexAccountWindows: {
                        [profileId]: {
                            updatedAt: newerDaemonObs,
                            windows: [{ id: 'five-hour', windowMinutes: 300, usedPercent: 18, resetsAt: newerDaemonObs + 3600_000 }],
                        },
                    },
                },
            },
        }];
        await act(async () => {
            renderer.update(<Harness tick={1} />);
            await Promise.resolve();
        });
        expect(latest.getProviderRefreshError('codex')).toBeNull();

        act(() => renderer.unmount());
    });

    it('auto-clears managed Codex error on fresher 5h push even when server weekly observedAt is strictly newer', async () => {
        const profileId = '00000000-0000-4000-8000-000000000034';
        mocks.codexRefresh.mockResolvedValueOnce(false);
        mocks.codexProfiles = [{
            id: profileId,
            displayName: 'Skew Pro',
            status: 'available',
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            // Server weekly is fixed at 09:10 (strictly newer than both 09:05 and 09:06!).
            quota: { state: 'current', remainingPercent: 75, weeklyResetsAt: '2026-12-20T00:00:00.000Z', observedAt: '2026-12-11T09:10:00.000Z' },
        }];
        mocks.codexBindings = [{ machineId: 'mac-skew', profileId, version: 1 }];
        const initial5h = Date.parse('2026-12-11T09:05:00.000Z');
        mocks.machines = [{
            id: 'mac-skew',
            active: true,
            metadata: { displayName: 'Skew Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: initial5h,
                    providers: {},
                    codexAccountWindows: {
                        [profileId]: {
                            updatedAt: initial5h,
                            windows: [{ id: '5h', windowMinutes: 300, usedPercent: 12, resetsAt: initial5h + 3600_000 }],
                        },
                    },
                },
            },
        }];

        let latest!: AgentUsageController;
        function Harness({ tick }: { tick: number }) {
            void tick;
            latest = useAgentUsage();
            return null;
        }
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness tick={0} />);
            await Promise.resolve();
        });
        await act(async () => {
            await latest.refreshProvider('codex');
        });
        expect(latest.getProviderRefreshError('codex')).toBe('failed');

        // Fresh 5h push arrives at 09:06 (> 09:05 baseline, though still < 09:10 weekly!) -> MUST clear error!
        const next5h = Date.parse('2026-12-11T09:06:00.000Z');
        mocks.machines = [{
            id: 'mac-skew',
            active: true,
            metadata: { displayName: 'Skew Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: next5h,
                    providers: {},
                    codexAccountWindows: {
                        [profileId]: {
                            updatedAt: next5h,
                            windows: [{ id: '5h', windowMinutes: 300, usedPercent: 18, resetsAt: next5h + 3600_000 }],
                        },
                    },
                },
            },
        }];
        await act(async () => {
            renderer.update(<Harness tick={1} />);
            await Promise.resolve();
        });
        expect(latest.getProviderRefreshError('codex')).toBeNull();

        act(() => renderer.unmount());
    });

    it('reloads Codex accounts catalog on Refresh All after initial 503 and does not spin skipped Codex when bindings arrive mid-batch', async () => {
        // Part A: Initial 503 -> Refresh All invokes codexAccounts.reload alongside antigravity/claude.
        mocks.codexLoading = false;
        mocks.codexError = 'codex-account-operation-failed';
        mocks.codexProfiles = [];
        mocks.codexBindings = [];
        mocks.machines = [{ id: 'mac-recover', active: true, metadata: { displayName: 'Recover Mac' }, daemonState: {} }];
        mocks.machineRPC.mockResolvedValueOnce({
            type: 'success',
            agentUsage: {
                version: 1,
                scannedAt: Date.now(),
                providers: {
                    antigravity: { provider: 'antigravity', status: 'ok', updatedAt: Date.now(), windows: [] },
                    claude: { provider: 'claude', status: 'ok', updatedAt: Date.now(), windows: [] },
                },
            },
        });

        let latest!: AgentUsageController;
        function Harness({ tick }: { tick: number }) {
            void tick;
            latest = useAgentUsage();
            return null;
        }
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness tick={0} />);
            await Promise.resolve();
        });
        expect(latest.canRefreshProvider('codex')).toBe(true);
        await act(async () => {
            await latest.refreshAll();
        });
        expect(mocks.codexReload).toHaveBeenCalledTimes(1);

        // Part B: Refresh All starts while bindings are loading (skips Codex); bindings arrive mid-batch ->
        // Codex must NOT falsely spin and must stay immediately refreshable!
        let resolveBatchRpc!: (value: unknown) => void;
        mocks.machineRPC.mockReturnValueOnce(new Promise((resolve) => {
            resolveBatchRpc = resolve;
        }));
        mocks.codexLoading = true;
        mocks.codexError = null;
        act(() => {
            renderer.update(<Harness tick={1} />);
        });
        let pendingAll!: Promise<void>;
        act(() => {
            pendingAll = latest.refreshAll();
        });
        expect(latest.isProviderRefreshing('antigravity')).toBe(true);
        expect(latest.isProviderRefreshing('codex')).toBe(false);

        const profileId = '00000000-0000-4000-8000-000000000035';
        mocks.codexLoading = false;
        mocks.codexProfiles = [{
            id: profileId,
            displayName: 'Mid-Batch Pro',
            status: 'available',
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            quota: { state: 'current', remainingPercent: 80, weeklyResetsAt: '2026-12-20T00:00:00.000Z', observedAt: '2026-12-11T09:00:00.000Z' },
        }];
        mocks.codexBindings = [{ machineId: 'mac-recover', profileId, version: 1 }];
        act(() => {
            renderer.update(<Harness tick={2} />);
        });
        expect(latest.isProviderRefreshing('codex')).toBe(false);
        expect(latest.canRefreshProvider('codex')).toBe(true);

        await act(async () => {
            resolveBatchRpc({
                type: 'success',
                agentUsage: {
                    version: 1,
                    scannedAt: Date.now(),
                    providers: {
                        antigravity: { provider: 'antigravity', status: 'ok', updatedAt: Date.now(), windows: [] },
                        claude: { provider: 'claude', status: 'ok', updatedAt: Date.now(), windows: [] },
                    },
                },
            });
            await pendingAll;
        });
        act(() => renderer.unmount());
    });

    it('updates Codex detail card immediately from Local account to managed profile after rebinding the same machine', async () => {
        const profileId = '00000000-0000-4000-8000-000000000036';
        mocks.codexProfiles = [{
            id: profileId,
            displayName: 'Rebound Pro',
            status: 'available',
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            quota: { state: 'current', remainingPercent: 68, weeklyResetsAt: '2026-12-20T00:00:00.000Z', observedAt: '2026-12-11T09:00:00.000Z' },
        }];
        mocks.codexBindings = [];
        mocks.machines = [{
            id: 'mac-rebind',
            active: true,
            metadata: { displayName: 'Rebind Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: Date.now(),
                    providers: {
                        codex: {
                            provider: 'codex',
                            status: 'ok',
                            source: 'local',
                            updatedAt: Date.now(),
                            windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 14, resetsAt: Date.now() + 3600_000 }],
                        },
                    },
                },
            },
        }];

        const renderer = await renderUsagePanel({ initialProvider: 'codex' });
        // Explicitly pin local Codex on the unbound machine.
        act(() => {
            findPressableByTestID(renderer, 'codex-usage-scope-__local__').props.onPress();
        });
        expect(renderer.root.findAllByType('Text').map(textValue)).toContain('usage.localAccount');

        // Rebind the SAME machine to Rebound Pro -> detail card MUST immediately drop Local account label!
        mocks.codexBindings = [{ machineId: 'mac-rebind', profileId, version: 2 }];
        await act(async () => {
            renderer.update(<UsagePanel initialProvider="codex" />);
            await Promise.resolve();
        });
        const textsAfterRebind = renderer.root.findAllByType('Text').map(textValue);
        expect(textsAfterRebind).toContain('Rebound Pro');
        expect(textsAfterRebind).not.toContain('usage.localAccount');

        act(() => renderer.unmount());
    });

    it('auto-clears managed Codex error when daemon 5h sessionObservedAt advances under a newer daemon weeklyObservedAt', async () => {
        const profileId = '00000000-0000-4000-8000-000000000037';
        mocks.codexRefresh.mockResolvedValueOnce(false);
        mocks.codexProfiles = [{
            id: profileId,
            displayName: 'Daemon Skew Pro',
            status: 'available',
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            quota: { state: 'current', remainingPercent: 70, weeklyResetsAt: '2026-12-20T00:00:00.000Z', observedAt: '2026-12-11T09:00:00.000Z' },
        }];
        mocks.codexBindings = [{ machineId: 'mac-dskew', profileId, version: 1 }];
        const weeklyObs = Date.parse('2026-12-11T09:10:00.000Z');
        const initial5h = Date.parse('2026-12-11T09:05:00.000Z');
        mocks.machines = [{
            id: 'mac-dskew',
            active: true,
            metadata: { displayName: 'Daemon Skew Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: weeklyObs,
                    providers: {},
                    codexAccountWindows: {
                        [profileId]: {
                            profileId,
                            updatedAt: weeklyObs,
                            weeklyObservedAt: weeklyObs,
                            sessionObservedAt: initial5h,
                            windows: [
                                { id: 'weekly', windowMinutes: 10080, usedPercent: 30, resetsAt: weeklyObs + 86_400_000, observedAt: weeklyObs },
                                { id: '5h', windowMinutes: 300, usedPercent: 12, resetsAt: initial5h + 3_600_000, observedAt: initial5h },
                            ],
                        },
                    },
                },
            },
        }];

        let latest!: AgentUsageController;
        function Harness({ tick }: { tick: number }) {
            void tick;
            latest = useAgentUsage();
            return null;
        }
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness tick={0} />);
            await Promise.resolve();
        });
        await act(async () => {
            await latest.refreshProvider('codex');
        });
        expect(latest.getProviderRefreshError('codex')).toBe('failed');

        // Daemon 5h advances 09:05 -> 09:06 while daemon weekly stays at 09:10 (so entry.updatedAt stays 09:10!).
        const next5h = Date.parse('2026-12-11T09:06:00.000Z');
        mocks.machines = [{
            id: 'mac-dskew',
            active: true,
            metadata: { displayName: 'Daemon Skew Mac' },
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: weeklyObs,
                    providers: {},
                    codexAccountWindows: {
                        [profileId]: {
                            profileId,
                            updatedAt: weeklyObs,
                            weeklyObservedAt: weeklyObs,
                            sessionObservedAt: next5h,
                            windows: [
                                { id: 'weekly', windowMinutes: 10080, usedPercent: 30, resetsAt: weeklyObs + 86_400_000, observedAt: weeklyObs },
                                { id: '5h', windowMinutes: 300, usedPercent: 16, resetsAt: next5h + 3_600_000, observedAt: next5h },
                            ],
                        },
                    },
                },
            },
        }];
        await act(async () => {
            renderer.update(<Harness tick={1} />);
            await Promise.resolve();
        });
        expect(latest.getProviderRefreshError('codex')).toBeNull();

        act(() => renderer.unmount());
    });

    it('disables Codex refresh during cross-view reload and surfaces failure when catalog retry fails on cached profiles', async () => {
        const profileId = '00000000-0000-4000-8000-000000000038';
        mocks.codexProfiles = [{
            id: profileId,
            displayName: 'Cached Retry Pro',
            status: 'available',
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            quota: { state: 'current', remainingPercent: 80, weeklyResetsAt: '2026-12-20T00:00:00.000Z', observedAt: '2026-12-11T09:00:00.000Z' },
        }];
        mocks.codexBindings = [{ machineId: 'mac-cat', profileId, version: 1 }];
        mocks.codexLoading = true;
        mocks.machines = [{ id: 'mac-cat', active: true, metadata: { displayName: 'Cat Mac' }, daemonState: {} }];

        let latest!: AgentUsageController;
        function Harness({ tick }: { tick: number }) {
            void tick;
            latest = useAgentUsage();
            return null;
        }
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<Harness tick={0} />);
            await Promise.resolve();
        });
        // While reloading with old bindings still present, refresh MUST be disabled and emit zero RPCs!
        expect(latest.canRefreshProvider('codex')).toBe(false);
        await act(async () => {
            await latest.refreshProvider('codex');
        });
        expect(mocks.codexRefresh).not.toHaveBeenCalled();
        expect(latest.getProviderRefreshError('codex')).toBeNull();

        // Reload fails (503) leaving cached profile + empty bindings -> retry fails -> surfaces 'failed' error!
        mocks.codexLoading = false;
        mocks.codexError = 'codex-account-operation-failed';
        mocks.codexBindings = [];
        mocks.codexReload.mockResolvedValueOnce(false);
        act(() => {
            renderer.update(<Harness tick={1} />);
        });
        expect(latest.canRefreshProvider('codex')).toBe(true);
        await act(async () => {
            await latest.refreshProvider('codex');
        });
        expect(mocks.codexReload).toHaveBeenCalledTimes(1);
        expect(latest.getProviderRefreshError('codex')).toBe('failed');
        expect(latest.lastRefreshAllError).toBe('failed');

        act(() => renderer.unmount());
    });
});
