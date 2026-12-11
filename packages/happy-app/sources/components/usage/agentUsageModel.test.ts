import { describe, expect, it, vi } from 'vitest';
import {
    buildUnifiedProviders,
    collectAllCodexAccountWindows,
    formatCountdownDuration,
    formatProviderStatusLabel,
    formatRelativeUpdatedAt,
    getDisplayPercent,
    getHealthTone,
    getTightestWindow,
    LOCAL_CODEX_PROFILE_ID,
    mergeAgentUsageSnapshots,
    parseAgentUsageSnapshot,
} from './agentUsageModel';
import type { CodexAccountProfile } from '@/sync/apiCodexAccounts';
import type { Machine } from '@/sync/storageTypes';

vi.mock('@/text', () => ({
    t: (key: string, params?: Record<string, unknown>) => (
        params ? `${key}:${JSON.stringify(params)}` : key
    ),
}));

const NOW = Date.parse('2026-12-11T10:00:00.000Z');

function makeMachine(overrides: Partial<Machine> = {}): Machine {
    return {
        id: 'machine-1',
        seq: 1,
        createdAt: 1,
        updatedAt: 1,
        active: true,
        activeAt: NOW,
        metadata: { host: 'Mac-mini', cliAvailability: { codex: true, antigravity: true, claude: true, ask: true, gemini: false, opencode: false, openclaw: false, detectedAt: NOW } } as any,
        metadataVersion: 1,
        daemonState: null,
        daemonStateVersion: 1,
        ...overrides,
    };
}

function makeCodexProfile(overrides: Partial<CodexAccountProfile> = {}): CodexAccountProfile {
    return {
        id: '00000000-0000-4000-8000-000000000001',
        displayName: 'Codex · Main',
        status: 'available',
        credentialVersion: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-11T00:00:00.000Z',
        lastValidatedAt: '2026-12-11T00:00:00.000Z',
        quota: {
            state: 'current',
            remainingPercent: 44,
            weeklyResetsAt: '2026-12-17T09:00:00.000Z',
            observedAt: '2026-12-11T09:50:00.000Z',
        },
        ...overrides,
    };
}

describe('agentUsageModel', () => {
    it('parses valid agentUsage snapshots and rejects malformed payloads', () => {
        expect(parseAgentUsageSnapshot(null)).toBeNull();
        expect(parseAgentUsageSnapshot({ agentUsage: { version: 2 } })).toBeNull();

        const parsed = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: NOW,
                providers: {
                    antigravity: {
                        provider: 'antigravity',
                        status: 'ok',
                        updatedAt: NOW,
                        stale: true,
                        windows: [
                            { id: 'gemini-weekly', group: 'Gemini', windowMinutes: 10080, usedPercent: 19, resetsAt: NOW + 3600_000, observedAt: NOW },
                        ],
                    },
                },
            },
        });
        expect(parsed?.providers.antigravity?.stale).toBe(true);
        expect(parsed?.providers.antigravity?.windows).toHaveLength(1);
        expect(parsed?.providers.antigravity?.windows[0].usedPercent).toBe(19);
    });

    it('merges Codex 5h daemon windows with authoritative server weekly quota and sorts providers tightest-first', () => {
        const machine = makeMachine();
        const profile = makeCodexProfile({
            quota: {
                state: 'current',
                remainingPercent: 44,
                weeklyResetsAt: '2026-12-17T09:00:00.000Z',
                observedAt: '2026-12-11T09:59:00.000Z',
            },
        });
        const snapshot = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: NOW,
                providers: {
                    antigravity: {
                        provider: 'antigravity',
                        status: 'ok',
                        updatedAt: NOW,
                        windows: [
                            { id: 'gemini-weekly', group: 'Gemini', windowMinutes: 10080, usedPercent: 18, resetsAt: NOW + 5 * 86_400_000 },
                            { id: 'gemini-5h', group: 'Gemini', windowMinutes: 300, usedPercent: 3, resetsAt: NOW + 4 * 3600_000 },
                        ],
                    },
                    claude: {
                        provider: 'claude',
                        status: 'ok',
                        planType: 'Max 20x',
                        updatedAt: NOW,
                        windows: [
                            { id: 'weekly', windowMinutes: 10080, usedPercent: 85, resetsAt: NOW + 2 * 86_400_000 },
                        ],
                    },
                },
                codexAccountWindows: {
                    [profile.id]: {
                        profileId: profile.id,
                        planType: 'Pro',
                        updatedAt: NOW - 120_000,
                        weeklyObservedAt: NOW - 120_000,
                        sessionObservedAt: NOW - 120_000,
                        windows: [
                            { id: '5h', windowMinutes: 300, usedPercent: 25, resetsAt: NOW + 3 * 3600_000, observedAt: NOW - 120_000 },
                            { id: 'weekly', windowMinutes: 10080, usedPercent: 50, resetsAt: Date.parse('2026-12-17T09:00:00.000Z'), observedAt: NOW - 120_000 },
                        ],
                    },
                },
            },
        });

        const providers = buildUnifiedProviders({
            machine,
            machines: [machine],
            snapshot,
            codexProfiles: [profile],
            codexBindings: [{ machineId: machine.id, profileId: profile.id, version: 1 }],
            activeCodexProfileId: profile.id,
            now: NOW,
        });

        // Sorted tightest-first: Claude (85%) > Codex (56% from authoritative server observation) > Antigravity (18%)
        expect(providers.map((p) => p.provider)).toEqual(['claude', 'codex', 'antigravity']);
        const codex = providers[1];
        expect(codex.planType).toBe('Pro');
        expect(codex.windows).toHaveLength(2);
        expect(codex.windows[0]).toMatchObject({ id: 'weekly', usedPercent: 56 });
        expect(codex.windows[1]).toMatchObject({ id: '5h', usedPercent: 25 });
        expect(codex.refreshTarget).toEqual({ kind: 'managed-codex', profileId: profile.id, machineId: machine.id });
    });

    it('aggregates managed Codex 5h windows across machines and labels the source device', () => {
        const profileA = makeCodexProfile({
            id: '00000000-0000-4000-8000-00000000000a',
            displayName: 'Codex · A',
            quota: {
                state: 'current',
                remainingPercent: 80,
                weeklyResetsAt: '2026-12-17T09:00:00.000Z',
                observedAt: '2026-12-11T09:55:00.000Z',
            },
        });
        const profileB = makeCodexProfile({
            id: '00000000-0000-4000-8000-00000000000b',
            displayName: 'Codex · B',
            quota: {
                state: 'current',
                remainingPercent: 60,
                weeklyResetsAt: '2026-12-17T09:00:00.000Z',
                observedAt: '2026-12-11T09:58:00.000Z',
            },
        });
        const machineA = makeMachine({
            id: 'machine-a',
            metadata: { displayName: 'MacBook A', host: 'mac-a' } as any,
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: NOW,
                    providers: {},
                },
            },
        });
        const machineB = makeMachine({
            id: 'machine-b',
            metadata: { displayName: 'Studio B', host: 'studio-b' } as any,
            daemonState: {
                agentUsage: {
                    version: 1,
                    scannedAt: NOW,
                    providers: {},
                    codexAccountWindows: {
                        [profileB.id]: {
                            profileId: profileB.id,
                            planType: 'Pro',
                            updatedAt: NOW - 30_000,
                            sessionObservedAt: NOW - 30_000,
                            sourceMachineId: 'machine-b',
                            windows: [
                                { id: '5h', windowMinutes: 300, usedPercent: 33, resetsAt: NOW + 2 * 3600_000, observedAt: NOW - 30_000 },
                            ],
                        },
                    },
                },
            },
        });

        const allAccountWindows = collectAllCodexAccountWindows([machineA, machineB]);
        expect(allAccountWindows[profileB.id]?.sourceMachineId).toBe('machine-b');

        // Viewing machine A, manually selecting profile B (which is bound on machine B):
        // 5h window from machine B still appears, sourceMachineName is Studio B, and refreshTarget points to machine B!
        const providers = buildUnifiedProviders({
            machine: machineA,
            machines: [machineA, machineB],
            snapshot: parseAgentUsageSnapshot(machineA.daemonState),
            allCodexAccountWindows: allAccountWindows,
            codexProfiles: [profileA, profileB],
            codexBindings: [
                { machineId: 'machine-a', profileId: profileA.id, version: 1 },
                { machineId: 'machine-b', profileId: profileB.id, version: 1 },
            ],
            activeCodexProfileId: profileB.id,
            now: NOW,
        });

        const codex = providers.find((p) => p.provider === 'codex')!;
        expect(codex.accountLabel).toBe('Codex · B');
        expect(codex.sourceMachineName).toBe('Studio B');
        expect(codex.refreshTarget).toEqual({ kind: 'managed-codex', profileId: profileB.id, machineId: 'machine-b' });
        expect(codex.windows).toEqual([
            expect.objectContaining({ id: 'weekly', usedPercent: 40 }),
            expect.objectContaining({ id: '5h', usedPercent: 33 }),
        ]);
    });

    it('guards against local Codex fallback while managed accounts are still loading', () => {
        const machine = makeMachine();
        const snapshot = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: NOW,
                providers: {
                    codex: {
                        provider: 'codex',
                        status: 'ok',
                        source: 'local',
                        planType: 'Plus',
                        updatedAt: NOW,
                        windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 72, resetsAt: NOW + 3600_000 }],
                    },
                },
            },
        });

        const loadingProviders = buildUnifiedProviders({
            machine,
            machines: [machine],
            snapshot,
            codexProfiles: [],
            codexBindings: [],
            codexAccountsLoading: true,
            activeCodexProfileId: null,
            now: NOW,
        });
        const loadingCodex = loadingProviders.find((p) => p.provider === 'codex')!;
        expect(loadingCodex.awaitingInitialRead).toBe(true);
        expect(loadingCodex.windows).toEqual([]);

        // Once loaded with zero managed accounts, local Codex login renders cleanly.
        const loadedProviders = buildUnifiedProviders({
            machine,
            machines: [machine],
            snapshot,
            codexProfiles: [],
            codexBindings: [],
            codexAccountsLoading: false,
            activeCodexProfileId: null,
            now: NOW,
        });
        const loadedCodex = loadedProviders.find((p) => p.provider === 'codex')!;
        expect(loadedCodex.status).toBe('ok');
        expect(loadedCodex.windows[0]?.usedPercent).toBe(72);
        expect(loadedCodex.refreshTarget).toEqual({ kind: 'machine-provider', provider: 'codex', machineId: machine.id });
    });

    it('merges daemon and RPC snapshots granularly by provider and account timestamps without regressing newer updates', () => {
        const daemonSnap = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 2000,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'ok',
                        updatedAt: 1000,
                        windows: [{ id: '5h', windowMinutes: 300, usedPercent: 10, resetsAt: NOW + 3600_000 }],
                    },
                },
                codexAccountWindows: {
                    p1: {
                        profileId: 'p1',
                        updatedAt: 2500,
                        sessionObservedAt: 2500,
                        windows: [{ id: '5h', windowMinutes: 300, usedPercent: 22, resetsAt: NOW + 3600_000, observedAt: 2500 }],
                    },
                },
            },
        });
        const rpcSnap = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 2000,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'ok',
                        updatedAt: 2000,
                        windows: [{ id: '5h', windowMinutes: 300, usedPercent: 15, resetsAt: NOW + 3600_000 }],
                    },
                },
                codexAccountWindows: {
                    p1: {
                        profileId: 'p1',
                        updatedAt: 1500,
                        sessionObservedAt: 1500,
                        windows: [{ id: '5h', windowMinutes: 300, usedPercent: 5, resetsAt: NOW + 3600_000, observedAt: 1500 }],
                    },
                },
            },
        });

        const merged = mergeAgentUsageSnapshots(daemonSnap, rpcSnap)!;
        // Keeps newer Claude from RPC (t=2000) AND newer Codex account window from daemon (t=2500)!
        expect(merged.providers.claude?.windows[0]?.usedPercent).toBe(15);
        expect(merged.codexAccountWindows?.p1?.windows[0]?.usedPercent).toBe(22);

        // Newer stale/rate-limited transition at the SAME updatedAt (t=2000) with higher checkedAt MUST NOT be dropped!
        const staleRpc = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 3000,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'ok',
                        updatedAt: 2000,
                        checkedAt: 3000,
                        stale: true,
                        errorCode: 'rate-limited',
                        windows: [{ id: '5h', windowMinutes: 300, usedPercent: 15, resetsAt: NOW + 3600_000 }],
                    },
                },
            },
        });
        const mergedWithStale = mergeAgentUsageSnapshots(merged, staleRpc)!;
        expect(mergedWithStale.providers.claude?.stale).toBe(true);
        expect(mergedWithStale.providers.claude?.errorCode).toBe('rate-limited');
    });

    it('invalidates legacy unattributed Round-1 Codex snapshots without source=local and supports unbound local selection', () => {
        const machine = makeMachine({ id: 'unbound-mac' });
        const legacySnapshot = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: NOW,
                providers: {
                    codex: {
                        provider: 'codex',
                        status: 'ok',
                        // Missing `source` (Round 1 mixed snapshot)
                        updatedAt: NOW,
                        windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 91, resetsAt: NOW + 3600_000 }],
                    },
                },
            },
        });
        const afterLegacy = buildUnifiedProviders({
            machine,
            machines: [machine],
            snapshot: legacySnapshot,
            codexProfiles: [],
            codexBindings: [],
            codexAccountsLoading: false,
            activeCodexProfileId: null,
            now: NOW,
        });
        const legacyCodex = afterLegacy.find((p) => p.provider === 'codex')!;
        expect(legacyCodex.windows).toEqual([]);
        expect(legacyCodex.status).toBe('unavailable');

        // Unbound machine with verified `source: 'local'` can select LOCAL_CODEX_PROFILE_ID even when other profiles exist.
        const verifiedLocalSnapshot = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: NOW,
                providers: {
                    codex: {
                        provider: 'codex',
                        status: 'ok',
                        source: 'local',
                        updatedAt: NOW,
                        windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 27, resetsAt: NOW + 3600_000 }],
                    },
                },
            },
        });
        const otherProfile = makeCodexProfile({ id: '00000000-0000-4000-8000-0000000000ff', displayName: 'Other Mac Profile' });
        const unboundProviders = buildUnifiedProviders({
            machine,
            machines: [machine],
            snapshot: verifiedLocalSnapshot,
            codexProfiles: [otherProfile],
            codexBindings: [{ machineId: 'other-mac', profileId: otherProfile.id, version: 1 }],
            codexAccountsLoading: false,
            activeCodexProfileId: LOCAL_CODEX_PROFILE_ID,
            now: NOW,
        });
        const unboundCodex = unboundProviders.find((p) => p.provider === 'codex')!;
        expect(unboundCodex.hasLocalCodexOption).toBe(true);
        expect(unboundCodex.windows[0]?.usedPercent).toBe(27);
        expect(unboundCodex.refreshTarget).toEqual({ kind: 'machine-provider', provider: 'codex', machineId: 'unbound-mac' });
    });

    it('drops expired windows from tightest selection and computes display percent, health tones, and new error labels', () => {
        const tightest = getTightestWindow([
            { id: 'expired', windowMinutes: 300, usedPercent: 99, resetsAt: NOW - 1000 },
            { id: 'active', windowMinutes: 10080, usedPercent: 40, resetsAt: NOW + 60_000 },
        ], NOW);
        expect(tightest?.id).toBe('active');

        expect(getDisplayPercent(19, 'used')).toBe(19);
        expect(getDisplayPercent(19, 'remaining')).toBe(81);
        expect(getHealthTone(79)).toBe('healthy');
        expect(getHealthTone(80)).toBe('warning');
        expect(getHealthTone(95)).toBe('critical');

        expect(formatProviderStatusLabel({
            provider: 'claude',
            displayName: 'Claude',
            status: 'error',
            planType: null,
            accountLabel: null,
            sourceMachineName: null,
            updatedAt: NOW,
            windows: [],
            tightestWindow: null,
            errorCode: 'forbidden',
            stale: false,
            retryAt: null,
            awaitingInitialRead: false,
            refreshTarget: { kind: 'machine-provider', provider: 'claude', machineId: 'm1' },
        })).toBe('usage.forbidden');

        expect(formatProviderStatusLabel({
            provider: 'claude',
            displayName: 'Claude',
            status: 'unauthenticated',
            planType: null,
            accountLabel: null,
            sourceMachineName: null,
            updatedAt: NOW,
            windows: [],
            tightestWindow: null,
            errorCode: 'keychain-locked',
            stale: false,
            retryAt: null,
            awaitingInitialRead: false,
            refreshTarget: { kind: 'machine-provider', provider: 'claude', machineId: 'm1' },
        })).toBe('usage.keychainLocked');
    });

    it('formats countdowns and relative updated captions cleanly', () => {
        expect(formatCountdownDuration(NOW + (5 * 24 + 7) * 3600_000, NOW))
            .toBe('usage.durationDaysHours:{"days":5,"hours":7}');
        expect(formatCountdownDuration(NOW + (4 * 60 + 48) * 60_000, NOW))
            .toBe('usage.durationHoursMinutes:{"hours":4,"minutes":48}');
        expect(formatCountdownDuration(NOW - 1000, NOW)).toBeNull();
        expect(formatRelativeUpdatedAt(NOW - 10_000, NOW)).toBe('usage.updatedJustNow');
        expect(formatRelativeUpdatedAt(NOW - 5 * 60_000, NOW)).toBe('usage.updatedMinutesAgo:{"count":5}');
    });

    it('never lets a stale 500 push with higher checkedAt roll back a fresher 65% RPC reading in App merge', () => {
        const daemonStale500 = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 2000,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'ok',
                        source: 'oauth',
                        accountFingerprint: 'fp-c',
                        updatedAt: 1000,
                        checkedAt: 2000,
                        stale: true,
                        errorCode: 'probe-failed',
                        windows: [{ id: '5h', windowMinutes: 300, usedPercent: 22, resetsAt: NOW + 3600_000 }],
                    },
                },
            },
        });
        const rpcFresh65 = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 1500,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'ok',
                        source: 'oauth',
                        accountFingerprint: 'fp-c',
                        updatedAt: 1500,
                        checkedAt: 1500,
                        windows: [{ id: '5h', windowMinutes: 300, usedPercent: 65, resetsAt: NOW + 3600_000 }],
                    },
                },
            },
        });

        expect(mergeAgentUsageSnapshots(daemonStale500, rpcFresh65)?.providers.claude?.windows[0]?.usedPercent).toBe(65);
        expect(mergeAgentUsageSnapshots(rpcFresh65, daemonStale500)?.providers.claude?.windows[0]?.usedPercent).toBe(65);
    });

    it('drops old Codex account windows when a newer probe loses its verifiable fingerprint and retains Claude retryAt even if in-flight 200 arrives after 429', () => {
        const oldCodexA = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 1000,
                providers: {
                    codex: {
                        provider: 'codex',
                        status: 'ok',
                        source: 'local',
                        accountFingerprint: 'fp-account-a',
                        updatedAt: 1000,
                        checkedAt: 1000,
                        windows: [{ id: 'weekly', windowMinutes: 10080, usedPercent: 44, resetsAt: NOW + 3600_000 }],
                    },
                },
            },
        });
        const lostFingerprintErr = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 2000,
                providers: {
                    codex: {
                        provider: 'codex',
                        status: 'error',
                        source: 'local',
                        accountFingerprint: null,
                        updatedAt: 2000,
                        checkedAt: 2000,
                        windows: [],
                        errorCode: 'probe-failed',
                    },
                },
            },
        });
        const mergedCodex = mergeAgentUsageSnapshots(oldCodexA, lostFingerprintErr);
        expect(mergedCodex?.providers.codex?.status).toBe('error');
        expect(mergedCodex?.providers.codex?.windows).toEqual([]);

        const claude429 = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 1999,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'error',
                        source: 'oauth',
                        accountFingerprint: 'fp-claude',
                        updatedAt: 1999,
                        checkedAt: 1999,
                        windows: [],
                        errorCode: 'rate-limited',
                        retryAt: 1999 + 7_200_000,
                    },
                },
            },
        });
        const claudeLate200 = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 2000,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'ok',
                        source: 'oauth',
                        accountFingerprint: 'fp-claude',
                        updatedAt: 2000,
                        checkedAt: 2000,
                        windows: [{ id: '5h', windowMinutes: 300, usedPercent: 31, resetsAt: NOW + 3600_000 }],
                    },
                },
            },
        });
        expect(mergeAgentUsageSnapshots(claude429, claudeLate200)?.providers.claude?.windows[0]?.usedPercent).toBe(31);
        expect(mergeAgentUsageSnapshots(claude429, claudeLate200)?.providers.claude?.retryAt).toBe(1999 + 7_200_000);
        expect(mergeAgentUsageSnapshots(claudeLate200, claude429)?.providers.claude?.windows[0]?.usedPercent).toBe(31);
        expect(mergeAgentUsageSnapshots(claudeLate200, claude429)?.providers.claude?.retryAt).toBe(1999 + 7_200_000);

        // Warm-cache 429 (with preserved 22% windows) + concurrent late 200 (65%) retains BOTH 65% AND retryAt in both orders.
        const warm429WithWindows = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 1999,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'ok',
                        source: 'oauth',
                        accountFingerprint: 'fp-claude',
                        updatedAt: 1000,
                        checkedAt: 1999,
                        stale: true,
                        errorCode: 'rate-limited',
                        retryAt: 1999 + 7_200_000,
                        windows: [{ id: '5h', windowMinutes: 300, usedPercent: 22, resetsAt: NOW + 3600_000 }],
                    },
                },
            },
        });
        expect(mergeAgentUsageSnapshots(warm429WithWindows, claudeLate200)?.providers.claude?.windows[0]?.usedPercent).toBe(31);
        expect(mergeAgentUsageSnapshots(warm429WithWindows, claudeLate200)?.providers.claude?.retryAt).toBe(1999 + 7_200_000);
        expect(mergeAgentUsageSnapshots(claudeLate200, warm429WithWindows)?.providers.claude?.windows[0]?.usedPercent).toBe(31);
        expect(mergeAgentUsageSnapshots(claudeLate200, warm429WithWindows)?.providers.claude?.retryAt).toBe(1999 + 7_200_000);
    });

    it('evicts cached Claude Account A on a newer checkedAt=0 account-switch discard while preserving published Account B in both orders', () => {
        const cachedA = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 1500,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'ok',
                        source: 'oauth',
                        accountFingerprint: 'fp-a',
                        updatedAt: 1500,
                        checkedAt: 1500,
                        windows: [{ id: '5h', windowMinutes: 300, usedPercent: 22, resetsAt: NOW + 3600_000 }],
                    },
                },
            },
        });
        const publishedB = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 1800,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'ok',
                        source: 'oauth',
                        accountFingerprint: 'fp-b',
                        updatedAt: 1800,
                        checkedAt: 1800,
                        windows: [{ id: '5h', windowMinutes: 300, usedPercent: 55, resetsAt: NOW + 3600_000 }],
                    },
                },
            },
        });
        const switchDiscard = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 2000,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'unavailable',
                        source: 'oauth',
                        accountFingerprint: 'fp-b',
                        updatedAt: 2000,
                        checkedAt: 0,
                        errorCode: 'probe-failed',
                        windows: [],
                    },
                },
            },
        });

        // Cached A + newer discard (in BOTH orders) evicts Account A!
        expect(mergeAgentUsageSnapshots(cachedA, switchDiscard)?.providers.claude?.status).toBe('unavailable');
        expect(mergeAgentUsageSnapshots(cachedA, switchDiscard)?.providers.claude?.windows).toEqual([]);
        expect(mergeAgentUsageSnapshots(switchDiscard, cachedA)?.providers.claude?.status).toBe('unavailable');
        expect(mergeAgentUsageSnapshots(switchDiscard, cachedA)?.providers.claude?.windows).toEqual([]);

        // Published B + discard carrying fp-b (in BOTH orders) preserves Account B!
        expect(mergeAgentUsageSnapshots(publishedB, switchDiscard)?.providers.claude?.windows[0]?.usedPercent).toBe(55);
        expect(mergeAgentUsageSnapshots(switchDiscard, publishedB)?.providers.claude?.windows[0]?.usedPercent).toBe(55);

        // Later background keychain-deferred scan NEVER replaces the switchDiscard tombstone,
        // so merging with cached Account A can never resurrect Account A!
        const bgDeferred = parseAgentUsageSnapshot({
            agentUsage: {
                version: 1,
                scannedAt: 5000,
                providers: {
                    claude: {
                        provider: 'claude',
                        status: 'unavailable',
                        source: 'oauth',
                        updatedAt: 5000,
                        checkedAt: 5000,
                        errorCode: 'keychain-deferred',
                        windows: [],
                    },
                },
            },
        });
        const afterDeferred1 = mergeAgentUsageSnapshots(switchDiscard, bgDeferred);
        expect(afterDeferred1?.providers.claude?.errorCode).toBe('probe-failed');
        expect(afterDeferred1?.providers.claude?.checkedAt).toBe(0);
        const afterDeferred2 = mergeAgentUsageSnapshots(bgDeferred, switchDiscard);
        expect(afterDeferred2?.providers.claude?.errorCode).toBe('probe-failed');
        expect(afterDeferred2?.providers.claude?.checkedAt).toBe(0);
        // Merging cached Account A against that preserved tombstone still evicts Account A!
        expect(mergeAgentUsageSnapshots(afterDeferred1, cachedA)?.providers.claude?.windows).toEqual([]);
        expect(mergeAgentUsageSnapshots(cachedA, afterDeferred1)?.providers.claude?.windows).toEqual([]);
    });

    it('marks cached managed Codex profiles stale/network on catalog error and nullifies refresh target while reloading', () => {
        const machine = makeMachine({
            id: 'mac-stale-cat',
            active: true,
            metadata: { host: 'Catalog Mac', displayName: 'Catalog Mac' } as any,
            daemonState: {},
        });
        const profile = {
            id: '00000000-0000-4000-8000-000000000099',
            displayName: 'Cached Pro',
            status: 'available' as const,
            credentialVersion: 1,
            createdAt: '2026-09-01T00:00:00.000Z',
            updatedAt: '2026-09-01T00:00:00.000Z',
            lastValidatedAt: '2026-09-01T00:00:00.000Z',
            quota: { state: 'current' as const, remainingPercent: 72, weeklyResetsAt: new Date(NOW + 86_400_000).toISOString(), observedAt: new Date(NOW - 60_000).toISOString() },
        };

        // Cross-view reload with stale binding in state MUST NOT expose a clickable refreshTarget.machineId!
        const reloadingRows = buildUnifiedProviders({
            machine,
            machines: [machine],
            snapshot: null,
            codexProfiles: [profile],
            codexBindings: [{ machineId: machine.id, profileId: profile.id, version: 1 }],
            codexAccountsLoading: true,
            codexAccountsError: false,
            activeCodexProfileId: profile.id,
            now: NOW,
        });
        expect(reloadingRows.find((r) => r.provider === 'codex')?.refreshTarget).toEqual({
            kind: 'managed-codex',
            profileId: profile.id,
            machineId: null,
        });

        // Catalog error with cached profile MUST flag stale + network error instead of healthy green state!
        const erroredRows = buildUnifiedProviders({
            machine,
            machines: [machine],
            snapshot: null,
            codexProfiles: [profile],
            codexBindings: [],
            codexAccountsLoading: false,
            codexAccountsError: true,
            activeCodexProfileId: profile.id,
            now: NOW,
        });
        const erroredCodex = erroredRows.find((r) => r.provider === 'codex')!;
        expect(erroredCodex.stale).toBe(true);
        expect(erroredCodex.errorCode).toBe('network');
        expect(erroredCodex.refreshTarget.machineId).toBeNull();
    });
});
