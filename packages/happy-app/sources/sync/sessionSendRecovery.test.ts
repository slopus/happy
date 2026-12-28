import { describe, expect, it, vi } from 'vitest';
import type { Machine, Session } from './storageTypes';
import { SessionSendRecovery } from './sessionSendRecovery';

const session = (updatedAt = 1) => ({ id: 'original', active: true, metadata: { flavor: 'codex', machineId: 'machine', hostPid: 1234,
    codexThreadId: 'original-thread', codexAccountProfileId: 'original-account', capabilities: { codexCredentialRecovery: true } },
    agentState: { turnStatus: { status: 'failed', updatedAt, turnId: 'turn' } },
}) as Session;

describe('failed account session recovery before delivery', () => {
    it('holds concurrent messages until one original-session resume completes', async () => {
        let finish!: (result: { type: 'success'; sessionId: string }) => void;
        const resume = vi.fn(() => new Promise<{ type: 'success'; sessionId: string }>(resolve => { finish = resolve; }));
        const recovery = new SessionSendRecovery();
        const owner = {};
        const deliver = vi.fn();
        const send = async () => { await recovery.ensure(session(), owner, resume); deliver(); };
        const first = send(); const second = send();
        expect(resume).toHaveBeenCalledTimes(1);
        expect(deliver).not.toHaveBeenCalled();
        finish({ type: 'success', sessionId: 'original' });
        await Promise.all([first, second]);
        expect(deliver).toHaveBeenCalledTimes(2);
        await send();
        expect(resume).toHaveBeenCalledTimes(1);
        await recovery.ensure(session(2), owner, vi.fn(async () => ({ type: 'success' as const, sessionId: 'original' })));
    });

    it('preserves the unsent message on failure and permits a later recovery attempt', async () => {
        const recovery = new SessionSendRecovery(); const owner = {};
        const resume = vi.fn(async () => ({ type: 'error' as const, errorMessage: 'account needs authorization' }));
        const deliver = vi.fn();
        await expect((async () => { await recovery.ensure(session(), owner, resume); deliver(); })()).rejects.toThrow('authorization');
        expect(deliver).not.toHaveBeenCalled();
        await expect(recovery.ensure(session(), owner, async () => ({ type: 'success', sessionId: 'original' }))).resolves.toBeUndefined();
    });

    it('rejects a replacement conversation and rechecks after account runtime changes', async () => {
        const recovery = new SessionSendRecovery();
        await expect(recovery.ensure(session(), {}, async () => ({ type: 'success', sessionId: 'new' }))).rejects.toThrow('id-changed');
        const resume = vi.fn(async () => ({ type: 'success' as const, sessionId: 'original' }));
        await recovery.ensure(session(), {}, resume); await recovery.ensure(session(), {}, resume);
        expect(resume).toHaveBeenCalledTimes(2);
    });

    it.each(['completed', 'cancelled'])('upgrades an idle legacy %s worker before the first new message', async status => {
        const value = session(); value.agentState!.turnStatus!.status = status as 'completed';
        value.metadata!.capabilities = {};
        const resume = vi.fn(async () => ({ type: 'success' as const, sessionId: 'original' }));
        await new SessionSendRecovery().ensure(value, {}, resume);
        expect(resume).toHaveBeenCalledTimes(1);
    });


    it.each(['completed', 'cancelled'])('restores an offline modern %s worker before delivering', async status => {
        const value = session(); value.active = false;
        value.agentState!.turnStatus!.status = status as 'completed';
        let finish!: (result: { type: 'success'; sessionId: string }) => void;
        const resume = vi.fn(() => new Promise<{ type: 'success'; sessionId: string }>(resolve => { finish = resolve; }));
        const recovery = new SessionSendRecovery(); const owner = {}; const deliver = vi.fn();
        const send = async () => { await recovery.ensure(value, owner, resume); deliver(); };
        const first = send(); const second = send();
        expect(resume).toHaveBeenCalledTimes(1);
        expect(deliver).not.toHaveBeenCalled();
        finish({ type: 'success', sessionId: 'original' });
        await Promise.all([first, second]);
        expect(deliver).toHaveBeenCalledTimes(2);
    });

    it('rechecks an unchanged completed turn when its worker becomes offline', async () => {
        const value = session(); value.agentState!.turnStatus!.status = 'completed';
        const recovery = new SessionSendRecovery(); const owner = {};
        const resume = vi.fn(async () => ({ type: 'success' as const, sessionId: 'original' }));
        await recovery.ensure(value, owner, resume);
        expect(resume).not.toHaveBeenCalled();
        value.active = false;
        await recovery.ensure(value, owner, resume);
        expect(resume).toHaveBeenCalledTimes(1);
    });

    it.each(['running', 'completed', 'cancelled'])('keeps a %s worker running', async status => {
        const value = session(); value.agentState!.turnStatus!.status = status as 'running';
        const resume = vi.fn(); await new SessionSendRecovery().ensure(value, {}, resume);
        expect(resume).not.toHaveBeenCalled();
    });
});

describe('Antigravity wake before delivery', () => {
    const machine = { id: 'machine', active: true, metadata: { antigravityResume: 1, scheduledTasksAntigravity: 1 } } as Machine;
    const offline = () => ({ id: 'original', active: false, presence: 1, metadata: { machineId: 'machine', hostPid: 123,
        flavor: 'antigravity', antigravitySessionId: '08d1c817-e892-4dc8-9668-1c7d54244a1c' },
        agentState: { turnStatus: { status: 'completed', turnId: 'scheduled', updatedAt: 1 } } }) as Session;

    it('holds concurrent replies until the original Paws worker is ready and retries for a different PID', async () => {
        const recovery = new SessionSendRecovery();
        const owner = {};
        let ready!: () => void;
        const wait = new Promise<void>(resolve => { ready = resolve; });
        const resume = vi.fn(async () => { await wait; return { type: 'success' as const, sessionId: 'original' }; });
        const send = vi.fn();
        const submit = (s: Session) => recovery.ensure(s, owner, resume, machine).then(send);
        const pending = [submit(offline()), submit(offline())];
        expect(resume).toHaveBeenCalledTimes(1);
        expect(send).not.toHaveBeenCalled();
        ready();
        await Promise.all(pending);
        expect(send).toHaveBeenCalledTimes(2);
        const next = offline();
        next.metadata!.hostPid = 456;
        await submit(next);
        expect(resume).toHaveBeenCalledTimes(2);
    });

    it('never accepts another session and permits a retry on failed load', async () => {
        const recovery = new SessionSendRecovery();
        const owner = {};
        await expect(recovery.ensure(offline(), owner, async () => ({ type: 'success', sessionId: 'new' }), machine)).rejects.toThrow('id-changed');
        await expect(recovery.ensure(offline(), owner, async () => ({ type: 'error', errorMessage: 'not found' }), machine)).rejects.toThrow('not found');
        await expect(recovery.ensure(offline(), owner, async () => ({ type: 'success', sessionId: 'original' }), machine)).resolves.toBeUndefined();
    });

    it('requires a valid, inactive, unarchived binding and the original, upgraded online machine', async () => {
        const recovery = new SessionSendRecovery();
        const resume = vi.fn();
        const owner = {};
        for (const bad of [undefined, { ...machine, id: 'other' }, { ...machine, active: false }, { ...machine, metadata: null }]) {
            await expect(recovery.ensure(offline(), owner, resume, bad)).rejects.toThrow('unavailable');
        }
        const legacy = offline();
        delete legacy.metadata!.antigravitySessionId;
        await expect(recovery.ensure(legacy, owner, resume, machine)).rejects.toThrow('unavailable');
        await recovery.ensure({ ...legacy, seq: 0, agentState: null }, owner, resume, machine);
        for (const patch of [{ antigravitySessionId: 'local-id' },
            { lifecycleState: 'archived' }, { lifecycleState: 'archiveRequested' }, { codexThreadId: 'foreign' }, { hostPid: undefined }]) {
            const value = offline();
            Object.assign(value.metadata!, patch);
            await expect(recovery.ensure(value, owner, resume, machine)).rejects.toThrow('unavailable');
        }
        const live = offline();
        live.agentState!.turnStatus!.status = 'running';
        await expect(recovery.ensure(live, owner, resume, machine)).rejects.toThrow('unavailable');
        live.active = true;
        await recovery.ensure(live, owner, resume, machine);
        expect(resume).not.toHaveBeenCalled();
    });
});
