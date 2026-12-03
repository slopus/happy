import { describe, expect, it, vi } from 'vitest';
import { ApiMachineClient } from './apiMachine';
import { encodeBase64, encrypt } from './encryption';

const machine = () => ({ id: 'machine', encryptionKey: new Uint8Array(32), encryptionVariant: 'legacy', metadata: {
    host: 'test', platform: 'test', homeDir: '/home', happyHomeDir: '/home/.happy', happyLibDir: '/runtime', happyCliVersion: 'test',
} } as any);
const required = () => ({ spawnSession: vi.fn(), stopSession: vi.fn(), requestShutdown: vi.fn() });
describe('machine conversation submission boundary', () => {
    it('registers a typed queue/read/cancel RPC and rejects unknown payloads before invoking the coordinator', async () => {
        const client = new ApiMachineClient('token', machine());
        const queueConversationInput = vi.fn(async () => ({ success: false as const, errorCode: 'not-found' as const }));
        client.setRPCHandlers({ ...required(), queueConversationInput });
        const handler = (client as any).rpcHandlerManager.handlers.get('machine:queue-conversation-input');
        const request = { action: 'read', rootId: 'root', requestId: '00000000-0000-4000-8000-000000000001' };
        expect(await handler(request)).toEqual({ success: false, errorCode: 'not-found' });
        expect(queueConversationInput).toHaveBeenCalledExactlyOnceWith(request);
        expect(await handler({ ...request, prompt: 'PRIVATE' })).toEqual({ success: false, errorCode: 'invalid-request' });
        expect(queueConversationInput).toHaveBeenCalledOnce();
    });
    it('advertises the capability only with a registered coordinator and clears a stale saved capability when it is unavailable', async () => {
        const saved = machine(); const client = new ApiMachineClient('token', saved);
        const update = vi.spyOn(client, 'updateMachineMetadata').mockResolvedValue();
        (client as any).socket = { connected: true };
        const connected = vi.fn();
        client.setRPCHandlers({ ...required(), queueConversationInput: vi.fn(), conversationInputConnected: connected });
        expect(connected).toHaveBeenCalledOnce();
        expect(update.mock.calls.some(([change]) => change(saved.metadata).conversationInputDispatch === 1)).toBe(true);
        saved.metadata.conversationInputDispatch = 1; update.mockClear();
        client.setRPCHandlers(required());
        expect((client as any).rpcHandlerManager.hasHandler('queue-conversation-input')).toBe(false);
        expect(update.mock.calls.some(([change]) => change(saved.metadata).conversationInputDispatch === undefined)).toBe(true);
    });
    it('preserves the explicit root fence protocol and source-seq guard on encrypted metadata CAS', async () => {
        const client = new ApiMachineClient('token', machine());
        const emit = vi.fn(async (_method, body) => ({ result: 'success', version: body.expectedVersion + 1, metadata: body.metadata }));
        (client as any).socket = { connected: true, timeout: () => ({ emitWithAck: emit }) };
        const guard = { fenceProtocolVersion: 1 as const, conversationSource: { sessionId: 'source', seq: 10 } };
        await client.compareAndSetSessionMetadata('root', { encryptionKey: new Uint8Array(32), encryptionVariant: 'legacy' }, 7,
            { path: '/project' } as any, guard);
        expect(emit).toHaveBeenCalledWith('update-metadata', expect.objectContaining({ sid: 'root', expectedVersion: 7, ...guard }));
    });
    it('distinguishes unavailable RPC transport from a confirmed native handler rejection', async () => {
        const client = new ApiMachineClient('token', machine());
        const key = { encryptionKey: new Uint8Array(32), encryptionVariant: 'legacy' as const };
        const emit = vi.fn(async () => { throw new Error('SECRET connection error'); });
        (client as any).socket = { connected: true, timeout: () => ({ emitWithAck: emit }) };
        await expect(client.callSessionRpc('target', key, 'conversation-prepare', {})).rejects.toMatchObject({ rpcKind: 'transport' });
        emit.mockImplementationOnce(async () => ({ ok: true, result: encodeBase64(encrypt(key.encryptionKey, 'legacy', { error: 'Model is unavailable' })) }) as never);
        await expect(client.callSessionRpc('target', key, 'conversation-prepare', {})).rejects.toMatchObject({ rpcKind: 'handler' });
    });
});
