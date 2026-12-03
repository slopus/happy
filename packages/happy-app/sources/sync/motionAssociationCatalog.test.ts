import { beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { MachineMetadataSchema } from './storageTypes';
const state = vi.hoisted(() => ({ account: { key: 'one', generation: 1 }, current: true, machine: {} as any, rpc: vi.fn() }));
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => state.current, getRuntimeAccountSelection: () => state.account }));
vi.mock('./storage', () => ({ storage: { getState: () => ({ machines: { machine: state.machine } }) } }));
vi.mock('./apiSocket', () => ({ apiSocket: { machineRPC: state.rpc } }));
vi.mock('./motionWorkbench.web', () => ({ MotionWorkbenchRpcError: class extends Error { constructor(readonly code: string, message: string) { super(message); } } }));
import { loadMachineFilmAssociations, validateMachineFilmAssociation } from './motionAssociationCatalog.web';
beforeEach(() => {
    state.current = true; state.account = { key: 'one', generation: 1 }; state.rpc.mockReset();
    state.machine = { active: true, metadata: { host: 'mac', platform: 'darwin', happyCliVersion: 'test', happyHomeDir: '/home', homeDir: '/home',
        motionWorkbench: { version: 1, daemonStartedAt: 10 }, motionAssociationCatalog: 1 }, daemonState: { status: 'running', startedAt: 10 } };
});
it('keeps the existing strict capability readable by older clients when advertising discovery', () => {
    // Freeze the previous nested wire contract: adding a key inside this strict
    // object invalidates the entire machine metadata on cached clients.
    const oldMetadata = MachineMetadataSchema.omit({ motionAssociationCatalog: true, goalAssociations: true }).extend({
        motionWorkbench: z.object({ version: z.literal(1), daemonStartedAt: z.number().int().positive().safe() }).strict().optional(),
    });
    const packet = MachineMetadataSchema.parse(state.machine.metadata);
    expect(oldMetadata.parse(packet).motionWorkbench).toEqual({ version: 1, daemonStartedAt: 10 });
    expect(oldMetadata.safeParse({ ...packet, motionWorkbench: { ...packet.motionWorkbench, associationCatalog: 1 } }).success).toBe(false);
});
it('discovers without a session ID and validates one explicit path without registration', async () => {
    state.rpc.mockResolvedValueOnce({ ok: true, value: { projects: [], truncated: false } });
    expect(await loadMachineFilmAssociations('machine', '/workspace')).toEqual({ projects: [], truncated: false });
    expect(state.rpc).toHaveBeenLastCalledWith('machine', 'motion-association-catalog', { action: 'list', workspacePath: '/workspace' }, { timeoutMs: 40_000 });
    const film = { projectId: 'a'.repeat(64), projectPath: '/external/film', title: '影片', modifiedAt: 1 };
    state.rpc.mockResolvedValueOnce({ ok: true, value: film });
    expect(await validateMachineFilmAssociation('machine', '/workspace', film.projectPath)).toEqual(film);
    expect(state.rpc.mock.calls.map(call => call[2].action)).toEqual(['list', 'validate']);
});
it.each(['account', 'daemon', 'capability'])('discards a reply after %s changes', async change => {
    let finish!: (value: unknown) => void;
    state.rpc.mockReturnValue(new Promise(done => { finish = done; }));
    const pending = loadMachineFilmAssociations('machine', '/workspace');
    if (change === 'account') state.account = { key: 'two', generation: 2 };
    if (change === 'daemon') state.machine.daemonState.startedAt = 20;
    if (change === 'capability') delete state.machine.metadata.motionAssociationCatalog;
    finish({ ok: true, value: { projects: [], truncated: false } });
    await expect(pending).rejects.toThrow('已变化');
});
it('does not dispatch when the daemon is not ready or the new capability is missing', async () => {
    delete state.machine.metadata.motionAssociationCatalog;
    await expect(loadMachineFilmAssociations('machine', '/workspace')).rejects.toThrow('执行机器');
    expect(state.rpc).not.toHaveBeenCalled();
});
