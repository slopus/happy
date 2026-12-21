import { describe, expect, it } from 'vitest';
import type { Machine } from './storageTypes';
import {
    formatAutoResumeWaitSeconds,
    readSessionAutoResumeStatus,
    selectAutoResumeMachine,
} from './sessionAutoResumeStatus';

function makeMachine(overrides: Partial<Machine> = {}): Machine {
    return {
        id: 'm1',
        seq: 1,
        createdAt: 1000,
        updatedAt: 1000,
        active: true,
        activeAt: 2000,
        metadata: {
            host: 'mac-mini',
            platform: 'darwin',
            happyCliVersion: '1.3.20',
            happyHomeDir: '/Users/test/.happy',
            homeDir: '/Users/test',
            sessionAutoResume: 1,
        },
        metadataVersion: 1,
        daemonState: null,
        daemonStateVersion: 1,
        ...overrides,
    };
}

describe('sessionAutoResumeStatus helpers', () => {
    it('parses matching failed-turn auto-resume status and ignores stale or malformed entries', () => {
        const machine = makeMachine({
            daemonState: {
                status: 'running',
                sessionAutoResume: {
                    'sess-1': {
                        state: 'scheduled',
                        turnKey: 'turn-1:1700000000',
                        attempt: 1,
                        maxAttempts: 2,
                        updatedAt: 1700000100,
                        nextAttemptAt: 1700015100,
                        errorCode: 'network-reset',
                        reason: 'ECONNRESET',
                        retryable: true,
                    },
                    'sess-bad': { state: 'invalid-state' },
                },
            },
        });

        expect(readSessionAutoResumeStatus(machine, 'sess-1', {
            status: 'failed',
            turnId: 'turn-1',
            updatedAt: 1700000000,
        })).toMatchObject({
            state: 'scheduled',
            attempt: 1,
            maxAttempts: 2,
        });

        // Empty turnId fallback match by updatedAt
        const machineNoTurnId = makeMachine({
            daemonState: {
                sessionAutoResume: {
                    'sess-2': {
                        state: 'exhausted',
                        turnKey: ':1700000500',
                        attempt: 2,
                        maxAttempts: 2,
                        updatedAt: 1700000600,
                        retryable: true,
                    },
                },
            },
        });
        expect(readSessionAutoResumeStatus(machineNoTurnId, 'sess-2', {
            status: 'failed',
            updatedAt: 1700000500,
        })?.state).toBe('exhausted');

        // Completed turn or mismatched turn returns null
        expect(readSessionAutoResumeStatus(machine, 'sess-1', {
            status: 'completed',
            turnId: 'turn-1',
            updatedAt: 1700000000,
        })).toBeNull();
        expect(readSessionAutoResumeStatus(machine, 'sess-1', {
            status: 'failed',
            turnId: 'turn-other',
            updatedAt: 1700099999,
        })).toBeNull();
        expect(readSessionAutoResumeStatus(machine, 'sess-bad', {
            status: 'failed',
            turnId: 'turn-1',
            updatedAt: 1700000000,
        })).toBeNull();
    });

    it('formats remaining backoff seconds safely', () => {
        expect(formatAutoResumeWaitSeconds(100_000 + 14_200, 100_000)).toBe(15);
        expect(formatAutoResumeWaitSeconds(99_000, 100_000)).toBe(1);
        expect(formatAutoResumeWaitSeconds(undefined, 100_000)).toBe(15);
    });

    it('selects the most recently active online machine with sessionAutoResume capability', () => {
        const offline = makeMachine({ id: 'm-off', active: false, activeAt: 9999 });
        const legacy = makeMachine({
            id: 'm-old',
            active: true,
            activeAt: 8000,
            metadata: {
                host: 'legacy',
                platform: 'darwin',
                happyCliVersion: '1.3.10',
                happyHomeDir: '/h',
                homeDir: '/u',
            },
        });
        const activeOlder = makeMachine({ id: 'm-a', active: true, activeAt: 3000 });
        const activeNewer = makeMachine({ id: 'm-b', active: true, activeAt: 5000 });

        expect(selectAutoResumeMachine([offline, legacy, activeOlder, activeNewer])?.id).toBe('m-b');
        expect(selectAutoResumeMachine([offline, legacy])).toBeNull();
    });
});
