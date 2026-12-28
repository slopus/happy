import { describe, expect, it } from 'vitest';
import type { Metadata } from '@/api/types';
import { resolveAcpAgentConfig } from '@/agent/acp/acpAgentConfig';
import { buildResumeLaunch } from './handleResumeCommand';
import { assertAntigravityBinding, sameAntigravityArchive, sessionReconnectEnvironment, takeAntigravityReconnect } from './antigravityResume';

const nativeId = '153e54cb-2218-472d-bc49-c8ac0a1bfc45';
const metadata = { flavor: 'antigravity', antigravitySessionId: nativeId, machineId: 'mac', path: '/work',
    hostPid: 42, antigravityScheduledPermission: 'read-only' } as Metadata;
const encryption = { encryptionKey: new Uint8Array(32), encryptionVariant: 'dataKey' as const, seq: 82,
    metadataVersion: 3, agentStateVersion: 4 };

describe('Antigravity native reconnect', () => {
    it('uses wrapper-only --resume and reconnects the same Paws ID with the existing message cursor', () => {
        const launch = buildResumeLaunch({ id: 'paws', active: false, metadata }, { startedBy: 'daemon' });
        expect(launch).toEqual({ cwd: '/work', args: ['acp', 'antigravity', '--resume', nativeId, '--started-by', 'daemon'] });
        expect(resolveAcpAgentConfig(launch.args.slice(1, -2))).toEqual({
            agentName: 'antigravity', command: 'agy', args: ['acp'], resumeSessionId: nativeId,
        });
        const env = sessionReconnectEnvironment('paws', metadata, encryption);
        expect(takeAntigravityReconnect('antigravity', nativeId, env)).toMatchObject({ id: 'paws', metadata, ...encryption });
        expect(env).toEqual({ HAPPY_SCHEDULED_PERMISSION_MODE: 'read-only' });
    });
    it.each([['read-only', 'yolo', 'read-only'], ['default', 'yolo', 'default'], ['yolo', 'read-only', 'read-only']] as const)(
        'retains the stricter ceiling between %s and %s', (saved, requested, effective) => {
            const env = { ...sessionReconnectEnvironment('paws', { ...metadata, antigravityScheduledPermission: saved }, encryption),
                HAPPY_SCHEDULED_PERMISSION_MODE: requested };
            takeAntigravityReconnect('antigravity', nativeId, env);
            expect(env.HAPPY_SCHEDULED_PERMISSION_MODE).toBe(effective);
        });
    it.each([{ path: '/other' }, { machineId: 'other' }, { antigravitySessionId: undefined },
        { antigravitySessionId: 'invalid' }, { antigravitySessionId: '16b6d091-5038-4ce8-9466-a71bfa2b2bdf' },
        { antigravityScheduledPermission: 'yolo' }, { claudeSessionId: 'foreign' }, { lifecycleState: 'archiveRequested' },
        { delegatedTask: {} }, { application: {} }])('rejects a changed binding %j', patch => {
        expect(() => assertAntigravityBinding(metadata, { ...metadata, ...patch } as Metadata, 'mac')).toThrow('Cannot verify');
    });
    it.each([{ HAPPY_RECONNECT_ENCRYPTION_KEY: 'bad' }, { HAPPY_RECONNECT_SEQ: 'NaN' },
        { HAPPY_RECONNECT_METADATA_JSON: '{}' }, { HAPPY_RECONNECT_SESSION_ID: '' }])('scrubs even invalid material %j', patch => {
        const env = { ...sessionReconnectEnvironment('paws', metadata, encryption), ...patch };
        expect(() => takeAntigravityReconnect('antigravity', nativeId, env)).toThrow();
        expect(env).toEqual({});
    });
    it.each(['archived', 'archiveRequested'])('only restores the exact user-selected %s snapshot', lifecycleState => {
        const archived = { ...metadata, lifecycleState, lifecycleStateSince: 10 };
        const env = sessionReconnectEnvironment('paws', archived, encryption);
        expect(() => assertAntigravityBinding(metadata, archived, 'mac')).toThrow();
        expect(() => takeAntigravityReconnect('antigravity', nativeId, { ...env })).toThrow();
        expect(() => takeAntigravityReconnect('antigravity', nativeId, { ...env, HAPPY_RECONNECT_RESTORE_VERSION: '2' })).toThrow();
        const restored = takeAntigravityReconnect('antigravity', nativeId, { ...env, HAPPY_RECONNECT_RESTORE_VERSION: '3' });
        expect(sameAntigravityArchive(archived, restored?.metadata)).toBe(true);
        expect(sameAntigravityArchive(archived, { ...archived, lifecycleStateSince: 11 })).toBe(false);
    });

    it('never treats a partial resume as permission to start a fresh session', () => {
        expect(() => takeAntigravityReconnect('antigravity', nativeId, {})).toThrow();
        expect(() => takeAntigravityReconnect('antigravity', undefined, sessionReconnectEnvironment('paws', metadata, encryption))).toThrow();
        expect(() => buildResumeLaunch({ id: 'paws', active: false, metadata: { ...metadata, antigravitySessionId: undefined } })).toThrow();
    });
});
