import { describe, expect, it, vi } from 'vitest';
import {
    VolcengineDictationClient,
    type VolcengineAsrSocketEvent,
    type VolcengineDictationTransport,
} from './volcengineDictationClient';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('@/sync/apiSocket', () => ({ apiSocket: {} }));

function createFakeTransport() {
    const messageHandlers = new Map<string, (data: any) => void>();
    const statusHandlers = new Set<(status: 'disconnected' | 'connecting' | 'connected' | 'error') => void>();
    const sent: Array<{ event: string; data: any }> = [];

    const transport: VolcengineDictationTransport = {
        onMessage: (event, listener) => {
            messageHandlers.set(event, listener);
            return () => messageHandlers.delete(event);
        },
        onStatusChange: (listener) => {
            statusHandlers.add(listener);
            listener('connected');
            return () => statusHandlers.delete(listener);
        },
        emitWithAck: vi.fn(async () => ({ ok: true })),
        send: vi.fn((event, data) => {
            sent.push({ event, data });
            return true;
        }),
    };

    return {
        transport,
        sent,
        emitServerEvent: (event: VolcengineAsrSocketEvent) => messageHandlers.get('voice-asr:event')?.(event),
        setStatus: (status: 'disconnected' | 'connecting' | 'connected' | 'error') => {
            for (const listener of statusHandlers) listener(status);
        },
    };
}

describe('VolcengineDictationClient', () => {
    it('streams PCM chunks and routes matching transcript and done events', async () => {
        const fake = createFakeTransport();
        const client = new VolcengineDictationClient(fake.transport);
        const events: VolcengineAsrSocketEvent[] = [];

        const handle = await client.start(
            {
                accessVersion: 'v3-key',
                apiKey: 'test-key',
                resourceId: 'volc.seedasr.sauc.duration',
                sampleRate: 16000,
            },
            (event) => events.push(event),
        );

        fake.emitServerEvent({ requestId: handle.requestId, type: 'ready' });
        handle.sendAudio(Uint8Array.from([1, 2, 3, 4]));
        fake.emitServerEvent({ requestId: handle.requestId, type: 'transcript', text: '你好', isFinal: false });
        fake.emitServerEvent({ requestId: 'other-request', type: 'transcript', text: 'ignored', isFinal: false });
        handle.finish();
        fake.emitServerEvent({ requestId: handle.requestId, type: 'done', text: '你好。' });

        expect(events).toEqual([
            { requestId: handle.requestId, type: 'ready' },
            { requestId: handle.requestId, type: 'transcript', text: '你好', isFinal: false },
            { requestId: handle.requestId, type: 'done', text: '你好。' },
        ]);
        expect(fake.sent).toHaveLength(2);
        expect(fake.sent[0]?.event).toBe('voice-asr:audio');
        expect(fake.sent[1]).toEqual({ event: 'voice-asr:finish', data: { requestId: handle.requestId } });
    });

    it('surfaces an error if socket disconnects mid-dictation', async () => {
        const fake = createFakeTransport();
        const client = new VolcengineDictationClient(fake.transport);
        const events: VolcengineAsrSocketEvent[] = [];

        await client.start(
            {
                accessVersion: 'v3-key',
                apiKey: 'test-key',
                resourceId: 'volc.seedasr.sauc.duration',
                sampleRate: 16000,
            },
            (event) => events.push(event),
        );

        fake.setStatus('disconnected');
        expect(events).toHaveLength(1);
        expect(events[0]?.type).toBe('error');
    });

    it('preserves active listeners across overlapping sessions and swallows send errors on disconnect', async () => {
        const fake = createFakeTransport();
        const client = new VolcengineDictationClient(fake.transport);
        const events1: VolcengineAsrSocketEvent[] = [];
        const events2: VolcengineAsrSocketEvent[] = [];

        const handle1 = await client.start(
            { accessVersion: 'v3-key', apiKey: 'k', resourceId: 'volc.seedasr.sauc.duration', sampleRate: 16000 },
            (event) => events1.push(event),
        );
        const handle2 = await client.start(
            { accessVersion: 'v3-key', apiKey: 'k', resourceId: 'volc.seedasr.sauc.duration', sampleRate: 16000 },
            (event) => events2.push(event),
        );

        // Cancelling older session must NOT drop newer session's shared message listener
        handle1.cancel();
        fake.emitServerEvent({ requestId: handle2.requestId, type: 'transcript', text: '继续有效', isFinal: false });
        expect(events2).toEqual([
            { requestId: handle2.requestId, type: 'transcript', text: '继续有效', isFinal: false },
        ]);

        // Throwing transport.send on disconnect must never crash callers
        (fake.transport.send as ReturnType<typeof vi.fn>).mockImplementation(() => {
            throw new Error('socket disconnected');
        });
        expect(() => handle2.sendAudio(Uint8Array.from([1, 2]))).not.toThrow();
        expect(() => handle2.finish()).not.toThrow();
        expect(() => handle2.cancel()).not.toThrow();
    });

    it('fails fast when socket is already disconnected instead of waiting for ack timeout', async () => {
        const fake = createFakeTransport();
        fake.transport.onStatusChange = (listener) => {
            listener('disconnected');
            return () => undefined;
        };
        const neverResolvingAck = vi.fn(() => new Promise(() => undefined));
        fake.transport.emitWithAck = neverResolvingAck;

        const client = new VolcengineDictationClient(fake.transport, 10_000);
        await expect(
            client.start(
                { accessVersion: 'v3-key', apiKey: 'k', resourceId: 'volc.seedasr.sauc.duration', sampleRate: 16000 },
                vi.fn(),
            ),
        ).rejects.toThrow(/unavailable/i);
        expect(neverResolvingAck).not.toHaveBeenCalled();
    });
});
