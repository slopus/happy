import { Platform } from 'react-native';
import { apiSocket } from '@/sync/apiSocket';
import { uint8ArrayToBase64 } from './pcmUtils';
import type { VolcengineAsrRequestConfig } from './volcengineVoiceConfig';

export type VolcengineAsrSocketEvent =
    | { requestId: string; type: 'ready' }
    | { requestId: string; type: 'transcript'; text: string; isFinal: boolean }
    | { requestId: string; type: 'done'; text: string }
    | { requestId: string; type: 'error'; error: string; code?: number };

export interface VolcengineDictationTransport {
    onMessage: (event: string, listener: (data: any) => void) => () => void;
    onStatusChange: (listener: (status: 'disconnected' | 'connecting' | 'connected' | 'error') => void) => () => void;
    emitWithAck: (event: string, data: any) => Promise<unknown>;
    send: (event: string, data: any) => boolean;
}

export interface VolcengineDictationSessionHandle {
    requestId: string;
    sendAudio: (pcm: Uint8Array) => void;
    finish: () => void;
    cancel: () => void;
}

type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export class VolcengineDictationClient {
    private readonly eventListeners = new Map<string, (event: VolcengineAsrSocketEvent) => void>();
    private readonly statusListeners = new Map<string, (status: ConnectionStatus) => void>();
    private unsubscribeSharedMessage: (() => void) | null = null;
    private unsubscribeSharedStatus: (() => void) | null = null;
    private latestStatus: ConnectionStatus = 'connecting';

    constructor(
        private readonly transport: VolcengineDictationTransport = apiSocket,
        private readonly ackTimeoutMs = 10_000,
    ) {}

    private ensureSharedSubscriptions(): void {
        if (!this.unsubscribeSharedMessage) {
            this.unsubscribeSharedMessage = this.transport.onMessage('voice-asr:event', (event: VolcengineAsrSocketEvent) => {
                if (!event || typeof event.requestId !== 'string') return;
                const listener = this.eventListeners.get(event.requestId);
                listener?.(event);
            });
        }
        if (!this.unsubscribeSharedStatus) {
            this.unsubscribeSharedStatus = this.transport.onStatusChange((status) => {
                this.latestStatus = status;
                for (const listener of Array.from(this.statusListeners.values())) {
                    listener(status);
                }
            });
        }
    }

    private teardownSharedSubscriptionsIfIdle(): void {
        if (this.eventListeners.size === 0 && this.unsubscribeSharedMessage) {
            const unsub = this.unsubscribeSharedMessage;
            this.unsubscribeSharedMessage = null;
            unsub();
        }
        if (this.statusListeners.size === 0 && this.unsubscribeSharedStatus) {
            const unsub = this.unsubscribeSharedStatus;
            this.unsubscribeSharedStatus = null;
            unsub();
        }
    }

    private isTransportUnavailable(): boolean {
        return this.latestStatus === 'disconnected' || this.latestStatus === 'error';
    }

    private safeSend(event: string, data: unknown): void {
        try {
            this.transport.send(event, data);
        } catch {
            // Transport may be disconnected or switched accounts during cleanup
        }
    }

    async start(
        config: VolcengineAsrRequestConfig,
        onEvent: (event: VolcengineAsrSocketEvent) => void,
    ): Promise<VolcengineDictationSessionHandle> {
        const requestId = `vasr_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        let ended = false;
        let acknowledged = false;

        const cleanup = () => {
            if (ended) return;
            ended = true;
            this.eventListeners.delete(requestId);
            this.statusListeners.delete(requestId);
            this.teardownSharedSubscriptionsIfIdle();
        };

        this.eventListeners.set(requestId, (event) => {
            if (ended) return;
            onEvent(event);
            if (event.type === 'done' || event.type === 'error') {
                cleanup();
            }
        });

        this.statusListeners.set(requestId, (status) => {
            if (acknowledged && !ended && (status === 'disconnected' || status === 'error')) {
                cleanup();
                onEvent({
                    requestId,
                    type: 'error',
                    error: 'Server connection lost during voice dictation',
                });
            }
        });

        this.ensureSharedSubscriptions();

        if (this.isTransportUnavailable()) {
            cleanup();
            throw new Error('Server connection unavailable');
        }

        let timeout: ReturnType<typeof setTimeout> | undefined;
        let ackResponse: { ok: true } | { ok: false; error: string };
        try {
            ackResponse = await Promise.race([
                this.transport.emitWithAck('voice-asr:start', { requestId, config }),
                new Promise<never>((_resolve, reject) => {
                    timeout = setTimeout(() => {
                        reject(new Error('Voice dictation start timed out. Check server connection.'));
                    }, this.ackTimeoutMs);
                }),
            ]) as { ok: true } | { ok: false; error: string };
        } catch (error) {
            cleanup();
            throw error;
        } finally {
            if (timeout) clearTimeout(timeout);
        }

        if (!ackResponse || typeof ackResponse.ok !== 'boolean') {
            cleanup();
            throw new Error('Invalid response from voice dictation server');
        }
        if (!ackResponse.ok) {
            cleanup();
            throw new Error(ackResponse.error || 'Failed to start voice dictation');
        }

        acknowledged = true;
        if (!ended && this.isTransportUnavailable()) {
            cleanup();
            throw new Error('Server connection unavailable');
        }

        return {
            requestId,
            sendAudio: (pcm: Uint8Array) => {
                if (ended || pcm.byteLength === 0) return;
                // On Web send binary Uint8Array directly; on native send base64 so
                // React Native Hermes Socket.IO serialization stays deterministic.
                const payload = Platform.OS === 'web' ? pcm : uint8ArrayToBase64(pcm);
                this.safeSend('voice-asr:audio', { requestId, pcm: payload });
            },
            finish: () => {
                if (ended) return;
                this.safeSend('voice-asr:finish', { requestId });
            },
            cancel: () => {
                if (ended) return;
                cleanup();
                this.safeSend('voice-asr:cancel', { requestId });
            },
        };
    }
}

export const volcengineDictationClient = new VolcengineDictationClient();
