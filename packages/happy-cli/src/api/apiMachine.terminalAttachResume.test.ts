/**
 * `terminalAttach` on `resume-happy-session` and the `terminalAttachResume` daemon-state capability (Saycode Desktop
 * specs/terminal-native-agent R10). The RPC destructures its parameters, so an unread field is dropped without a word.
 */
import { describe, expect, it, vi } from 'vitest';
import { ApiMachineClient } from './apiMachine';
import { decodeBase64, decrypt } from './encryption';
import { DaemonStateSchema } from './types';

function machine(resumeSession: unknown) {
    const client = new ApiMachineClient('token', { id: 'machine-1', encryptionKey: new Uint8Array(32), encryptionVariant: 'legacy' } as any);
    client.setRPCHandlers({
        spawnSession: vi.fn(),
        resumeSession,
        stopSession: () => Promise.resolve(),
        requestShutdown: () => Promise.resolve(),
        portRegistry: { allocate: () => undefined, get: () => undefined, release: () => undefined, list: () => [], sweep: () => undefined },
    } as any);
    const registered = (client as any).rpcHandlerManager.handlers as Map<string, (params: any) => Promise<any>>;
    return { client, resume: registered.get('machine-1:resume-happy-session')! };
}

async function publish(client: ApiMachineClient): Promise<unknown> {
    let published: unknown;
    Object.assign(client, { socket: { emitWithAck: vi.fn(async (_event: string, request: { daemonState: string; expectedVersion: number }) => {
        published = decrypt(new Uint8Array(32), 'legacy', decodeBase64(request.daemonState));
        return { result: 'success', version: request.expectedVersion + 1, daemonState: request.daemonState };
    }) } });
    await client.updateDaemonState((state) => ({ ...state, status: 'running' }));
    return published;
}

describe('terminalAttach on resume', () => {
    it('reaches the daemon, and a request without it is exactly as before', async () => {
        const resumeSession = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'happy-1' });
        const { resume } = machine(resumeSession);

        await resume({ sessionId: 'happy-1', terminalAttach: true });
        expect(resumeSession.mock.calls[0][1]).toMatchObject({ terminalAttach: true });

        for (const params of [{}, { terminalAttach: false }]) {
            await resume({ sessionId: 'happy-1', ...params });
            expect(resumeSession.mock.lastCall![1]).not.toHaveProperty('terminalAttach');
        }
    });

    it('refuses a value that is not a boolean', async () => {
        const resumeSession = vi.fn();
        const { resume } = machine(resumeSession);
        await expect(resume({ sessionId: 'happy-1', terminalAttach: 'yes' })).rejects.toThrow('must be a boolean');
        expect(resumeSession).not.toHaveBeenCalled();
    });

    it('is announced in every daemon state this process publishes', async () => {
        const { client } = machine(vi.fn());
        const published = await publish(client);
        expect(DaemonStateSchema.parse(published)).toMatchObject({ terminalAttachResume: 1 });
        expect(DaemonStateSchema.parse({ status: 'running' }).terminalAttachResume).toBeUndefined();
    });

    // Its stop only starts a drain, so a conversation the app runs could be ended without reopening.
    it('is not announced by the standalone Windows trial', async () => {
        const { client } = machine(vi.fn());
        client.setWindowsStandaloneTrial();
        expect(DaemonStateSchema.parse(await publish(client)).terminalAttachResume).toBeUndefined();
    });
});
