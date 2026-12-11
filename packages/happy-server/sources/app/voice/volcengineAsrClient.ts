import * as crypto from "node:crypto";
import { WebSocket as UndiciWebSocket } from "undici";
import {
    buildVolcengineAsrConfigPayload,
    buildVolcengineAsrHeaders,
    encodeAudioFrame,
    encodeFullClientRequest,
    extractTranscriptText,
    formatVolcengineAsrError,
    getAsrPacketBytes,
    tryParseServerFrame,
    validateVolcengineCredentials,
    validateVolcengineEndpoint,
    type VolcengineAsrConfig,
} from "./volcengineAsrProtocol";

export interface AsrWebSocketLike {
    binaryType: string;
    readyState: number;
    send(data: Buffer | Uint8Array | ArrayBuffer): void;
    close(code?: number, reason?: string): void;
    addEventListener(type: "open", listener: () => void): void;
    addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
    addEventListener(type: "error", listener: (event: { error?: unknown; message?: string }) => void): void;
    addEventListener(type: "close", listener: (event: { code?: number; reason?: string }) => void): void;
}

export type AsrWebSocketFactory = (
    url: string,
    headers: Record<string, string>,
) => AsrWebSocketLike;

export function defaultCreateAsrWebSocket(
    url: string,
    headers: Record<string, string>,
): AsrWebSocketLike {
    return new UndiciWebSocket(url, { headers }) as unknown as AsrWebSocketLike;
}

export interface VolcengineAsrSessionCallbacks {
    onReady?: () => void;
    onTranscript: (text: string, isFinal: boolean) => void;
    onDone: (finalText: string) => void;
    onError: (message: string, code?: number) => void;
}

export interface VolcengineAsrSessionOptions {
    uid: string;
    config: VolcengineAsrConfig;
    connectTimeoutMs?: number;
    finishTimeoutMs?: number;
    createWebSocket?: AsrWebSocketFactory;
}

const MAX_PENDING_AUDIO_BYTES = 2 * 1024 * 1024;
const MAX_INBOUND_BUFFER_BYTES = 4 * 1024 * 1024;

function normalizeBinaryMessageSync(data: unknown): Buffer | null {
    if (Buffer.isBuffer(data)) return data;
    if (data instanceof ArrayBuffer) return Buffer.from(data);
    if (ArrayBuffer.isView(data)) {
        return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    }
    if (typeof data === "string") {
        return Buffer.from(data, "utf8");
    }
    return null;
}

function isBlobLike(data: unknown): data is Blob {
    return Boolean(data && typeof (data as Blob).arrayBuffer === "function");
}

function extractSocketErrorMessage(event: { error?: unknown; message?: string }): string {
    const raw = event.error instanceof Error && event.error.message
        ? event.error.message
        : typeof event.message === "string" && event.message.trim()
            ? event.message.trim()
            : "WebSocket connection error";
    // Never forward undici Headers.append messages that might echo header values
    if (/Headers\.append|invalid header/i.test(raw)) {
        return "Invalid Volcengine authentication header";
    }
    return raw;
}

export class VolcengineAsrSession {
    private ws: AsrWebSocketLike | null = null;
    private inbound: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    private pendingAudio: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    private readonly packetBytes: number;
    private latestTranscript = "";
    private closed = false;
    private finishing = false;
    private finalAudioSent = false;
    private finishedEmitted = false;
    private finishTimer: ReturnType<typeof setTimeout> | null = null;
    private pendingBlobDecodes = 0;
    private blobDecodeQueue: Promise<void> = Promise.resolve();
    private deferredCloseEvent: { code?: number; reason?: string } | null = null;
    private readonly connectTimeoutMs: number;
    private readonly finishTimeoutMs: number;
    private readonly createWebSocket: AsrWebSocketFactory;

    constructor(
        private readonly options: VolcengineAsrSessionOptions,
        private readonly callbacks: VolcengineAsrSessionCallbacks,
    ) {
        this.packetBytes = getAsrPacketBytes(options.config.sampleRate);
        this.connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
        this.finishTimeoutMs = options.finishTimeoutMs ?? 4_000;
        this.createWebSocket = options.createWebSocket ?? defaultCreateAsrWebSocket;
    }

    async connect(): Promise<void> {
        validateVolcengineCredentials(this.options.config);
        const endpoint = validateVolcengineEndpoint(this.options.config.customEndpoint);
        const connectId = crypto.randomUUID();
        const headers = buildVolcengineAsrHeaders(this.options.config, connectId);

        let ws: AsrWebSocketLike;
        try {
            ws = this.createWebSocket(endpoint, headers);
        } catch {
            throw new Error("Failed to initialize Volcengine WebSocket connection");
        }
        ws.binaryType = "arraybuffer";
        this.ws = ws;

        await new Promise<void>((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                this.closeInternal();
                reject(new Error("Volcengine ASR connection timed out"));
            }, this.connectTimeoutMs);

            const finishResolve = () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve();
            };

            const finishReject = (error: Error) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                this.closeInternal();
                reject(error);
            };

            ws.addEventListener("open", () => {
                if (this.closed) {
                    finishReject(new Error("Volcengine ASR session cancelled"));
                    return;
                }
                try {
                    const configPayload = buildVolcengineAsrConfigPayload({
                        uid: this.options.uid,
                        sampleRate: this.options.config.sampleRate,
                        language: this.options.config.language,
                    });
                    ws.send(encodeFullClientRequest(configPayload));
                    this.flushPendingAudio();
                    this.callbacks.onReady?.();
                    if (this.finishing && !this.finalAudioSent) {
                        this.sendFinalAudioAndWait();
                    }
                    finishResolve();
                } catch (error) {
                    finishReject(error instanceof Error ? error : new Error("Failed to send ASR init frame"));
                }
            });

            ws.addEventListener("message", (event) => {
                this.handleIncomingMessage(event.data);
            });

            ws.addEventListener("error", (event) => {
                const message = formatVolcengineAsrError(undefined, extractSocketErrorMessage(event));
                if (!settled) {
                    finishReject(new Error(message));
                    return;
                }
                this.failPostConnect(message);
            });

            ws.addEventListener("close", (event) => {
                if (!settled) {
                    const reason = event.reason ? `: ${event.reason}` : "";
                    finishReject(new Error(formatVolcengineAsrError(
                        event.code,
                        `Volcengine connection closed before handshake (${event.code ?? 1006})${reason}`,
                    )));
                    return;
                }
                if (this.pendingBlobDecodes > 0) {
                    this.deferredCloseEvent = event;
                    return;
                }
                this.handlePostConnectClose(event);
            });
        });
    }

    sendAudio(pcm: Buffer): void {
        if (this.closed || this.finishing || pcm.length === 0) return;
        if (this.pendingAudio.length + pcm.length > MAX_PENDING_AUDIO_BYTES) {
            this.failPostConnect("Audio buffer limit exceeded before Volcengine connection became ready");
            return;
        }
        this.pendingAudio = Buffer.concat([this.pendingAudio, pcm]);
        if (this.ws && this.ws.readyState === 1) {
            this.flushPendingAudio();
        }
    }

    finish(): void {
        if (this.closed || this.finishing) return;
        this.finishing = true;
        if (!this.ws) {
            this.emitDoneAndClose();
            return;
        }
        // If upstream WS is still handshaking (readyState === 0), defer final flush
        // until the open handler runs so buffered audio is never silently dropped.
        if (this.ws.readyState === 0) {
            return;
        }
        if (this.ws.readyState !== 1) {
            this.emitDoneAndClose();
            return;
        }
        this.sendFinalAudioAndWait();
    }

    cancel(): void {
        if (this.closed) return;
        this.closed = true;
        this.finishedEmitted = true;
        this.closeInternal();
    }

    private sendFinalAudioAndWait(): void {
        if (this.finalAudioSent || this.closed) return;
        this.finalAudioSent = true;
        if (!this.ws || this.ws.readyState !== 1) {
            this.emitDoneAndClose();
            return;
        }
        try {
            // Flush whole packets first, then send tail (or empty) as the final frame.
            this.flushPendingAudio();
            if (this.closed || !this.ws || this.ws.readyState !== 1) {
                return;
            }
            const tail = this.pendingAudio.length > 0 ? Buffer.from(this.pendingAudio) : Buffer.alloc(0);
            this.pendingAudio = Buffer.alloc(0);
            this.ws.send(encodeAudioFrame(tail, { last: true }));
        } catch {
            this.emitDoneAndClose();
            return;
        }
        this.finishTimer = setTimeout(() => {
            this.emitDoneAndClose();
        }, this.finishTimeoutMs);
    }

    private flushPendingAudio(): void {
        if (!this.ws || this.ws.readyState !== 1 || this.closed) return;
        try {
            while (this.pendingAudio.length >= this.packetBytes) {
                const chunk = Buffer.from(this.pendingAudio.subarray(0, this.packetBytes));
                this.pendingAudio = this.pendingAudio.subarray(this.packetBytes);
                this.ws.send(encodeAudioFrame(chunk, { last: false }));
            }
        } catch {
            this.failPostConnect("Failed to transmit audio stream to Volcengine");
        }
    }

    private handleIncomingMessage(rawData: unknown): void {
        if (this.closed) return;
        const syncBytes = normalizeBinaryMessageSync(rawData);
        if (syncBytes) {
            if (this.pendingBlobDecodes > 0) {
                // Preserve strict frame ordering if any Blob frame is still decoding
                this.blobDecodeQueue = this.blobDecodeQueue.then(() => {
                    this.processInboundBytes(syncBytes);
                });
                return;
            }
            this.processInboundBytes(syncBytes);
            return;
        }
        if (isBlobLike(rawData)) {
            this.pendingBlobDecodes += 1;
            const blob = rawData;
            this.blobDecodeQueue = this.blobDecodeQueue
                .then(async () => {
                    const ab = await blob.arrayBuffer();
                    this.processInboundBytes(Buffer.from(ab));
                })
                .catch(() => undefined)
                .finally(() => {
                    this.pendingBlobDecodes -= 1;
                    if (this.pendingBlobDecodes === 0 && this.deferredCloseEvent) {
                        const pendingClose = this.deferredCloseEvent;
                        this.deferredCloseEvent = null;
                        this.handlePostConnectClose(pendingClose);
                    }
                });
        }
    }

    private processInboundBytes(bytes: Buffer): void {
        if (this.closed || bytes.length === 0) return;
        if (this.inbound.length + bytes.length > MAX_INBOUND_BUFFER_BYTES) {
            this.failPostConnect("Volcengine response buffer limit exceeded");
            return;
        }

        this.inbound = Buffer.concat([this.inbound, bytes]);
        for (;;) {
            const parsed = tryParseServerFrame(this.inbound);
            if (!parsed) return;
            this.inbound = this.inbound.subarray(parsed.consumed);
            const { frame } = parsed;

            if (frame.kind === "error") {
                this.failPostConnect(formatVolcengineAsrError(frame.code, frame.message), frame.code);
                return;
            }

            const text = extractTranscriptText(frame.result);
            if (text && text !== this.latestTranscript) {
                this.latestTranscript = text;
                const allDefinite = Boolean(
                    frame.isLast
                    || (frame.result?.utterances?.length
                        && frame.result.utterances.every((u) => u.definite)),
                );
                this.callbacks.onTranscript(text, allDefinite);
            }

            if (frame.isLast && this.finishing) {
                this.emitDoneAndClose();
                return;
            }
        }
    }

    private handlePostConnectClose(event: { code?: number; reason?: string }): void {
        if (this.closed || this.finishedEmitted) return;
        if (this.finishing || event.code === 1000 || event.code === 1005) {
            this.emitDoneAndClose();
            return;
        }
        const reason = event.reason ? `: ${event.reason}` : "";
        this.failPostConnect(
            formatVolcengineAsrError(event.code, `Volcengine ASR disconnected (${event.code ?? 1006})${reason}`),
            event.code,
        );
    }

    private failPostConnect(message: string, code?: number): void {
        if (this.closed || this.finishedEmitted) return;
        this.closed = true;
        this.finishedEmitted = true;
        this.closeInternal();
        this.callbacks.onError(message, code);
    }

    private emitDoneAndClose(): void {
        if (this.finishedEmitted) return;
        this.finishedEmitted = true;
        this.closed = true;
        this.closeInternal();
        this.callbacks.onDone(this.latestTranscript);
    }

    private clearTimers(): void {
        if (this.finishTimer) {
            clearTimeout(this.finishTimer);
            this.finishTimer = null;
        }
    }

    private closeInternal(): void {
        this.clearTimers();
        const socket = this.ws;
        this.ws = null;
        if (socket) {
            try {
                socket.close(1000, "done");
            } catch {
                // Ignore close failures during teardown
            }
        }
    }
}

export type VolcengineSpeedTestResult =
    | {
        ok: true;
        connectMs: number;
        firstResponseMs: number;
        totalMs: number;
        endpoint: string;
        resourceId: string;
    }
    | {
        ok: false;
        error: string;
        code?: number;
        totalMs: number;
    };

export async function testVolcengineAsrConnection(
    config: VolcengineAsrConfig,
    options: {
        uid?: string;
        timeoutMs?: number;
        createWebSocket?: AsrWebSocketFactory;
    } = {},
): Promise<VolcengineSpeedTestResult> {
    const startedAt = Date.now();
    const timeoutMs = options.timeoutMs ?? 10_000;
    const createWebSocket = options.createWebSocket ?? defaultCreateAsrWebSocket;

    let endpoint: string;
    let headers: Record<string, string>;
    let ws: AsrWebSocketLike;
    try {
        validateVolcengineCredentials(config);
        endpoint = validateVolcengineEndpoint(config.customEndpoint);
        headers = buildVolcengineAsrHeaders(config, crypto.randomUUID());
        ws = createWebSocket(endpoint, headers);
    } catch (error) {
        const raw = error instanceof Error ? error.message : "Invalid Volcengine configuration";
        const safeMessage = /Headers\.append|invalid header/i.test(raw)
            ? "Invalid Volcengine authentication header"
            : raw;
        return {
            ok: false,
            error: safeMessage,
            totalMs: Date.now() - startedAt,
        };
    }

    ws.binaryType = "arraybuffer";

    return await new Promise<VolcengineSpeedTestResult>((resolve) => {
        let settled = false;
        let connectMs = 0;
        let inbound: Buffer<ArrayBufferLike> = Buffer.alloc(0);
        let pendingBlobs = 0;
        let blobQueue: Promise<void> = Promise.resolve();
        let deferredClose: { code?: number; reason?: string } | null = null;

        const cleanup = () => {
            clearTimeout(timer);
            try {
                ws.close(1000, "speed-test-complete");
            } catch {
                // ignore
            }
        };

        const finish = (result: VolcengineSpeedTestResult) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(result);
        };

        const processBytes = (bytes: Buffer) => {
            if (settled || bytes.length === 0) return;
            if (inbound.length + bytes.length > MAX_INBOUND_BUFFER_BYTES) {
                finish({
                    ok: false,
                    error: "Volcengine response buffer limit exceeded",
                    totalMs: Date.now() - startedAt,
                });
                return;
            }
            inbound = Buffer.concat([inbound, bytes]);
            for (;;) {
                const parsed = tryParseServerFrame(inbound);
                if (!parsed) return;
                inbound = inbound.subarray(parsed.consumed);
                if (parsed.frame.kind === "error") {
                    finish({
                        ok: false,
                        error: formatVolcengineAsrError(parsed.frame.code, parsed.frame.message),
                        code: parsed.frame.code,
                        totalMs: Date.now() - startedAt,
                    });
                    return;
                }
                const now = Date.now();
                finish({
                    ok: true,
                    connectMs,
                    firstResponseMs: Math.max(1, now - startedAt - connectMs),
                    totalMs: Math.max(1, now - startedAt),
                    endpoint,
                    resourceId: config.resourceId,
                });
                return;
            }
        };

        const handleClose = (event: { code?: number; reason?: string }) => {
            if (settled) return;
            const reason = event.reason ? `: ${event.reason}` : "";
            finish({
                ok: false,
                error: formatVolcengineAsrError(
                    event.code,
                    `Connection closed (${event.code ?? 1006})${reason}`,
                ),
                code: event.code,
                totalMs: Date.now() - startedAt,
            });
        };

        const timer = setTimeout(() => {
            finish({
                ok: false,
                error: "Volcengine speed test timed out",
                totalMs: Date.now() - startedAt,
            });
        }, timeoutMs);

        ws.addEventListener("open", () => {
            connectMs = Date.now() - startedAt;
            try {
                const payload = buildVolcengineAsrConfigPayload({
                    uid: options.uid ?? "paws-speed-test",
                    sampleRate: config.sampleRate,
                    language: config.language,
                });
                ws.send(encodeFullClientRequest(payload));
                // Send a short 400ms silent PCM frame marked as final so Volcengine
                // validates the resource grant and produces a real server response.
                const silenceBytes = Math.round((config.sampleRate * 2 * 400) / 1000);
                ws.send(encodeAudioFrame(Buffer.alloc(silenceBytes), { last: true }));
            } catch (error) {
                finish({
                    ok: false,
                    error: error instanceof Error ? error.message : "Failed to send probe audio",
                    totalMs: Date.now() - startedAt,
                });
            }
        });

        ws.addEventListener("message", (event) => {
            if (settled) return;
            const syncBytes = normalizeBinaryMessageSync(event.data);
            if (syncBytes) {
                if (pendingBlobs > 0) {
                    blobQueue = blobQueue.then(() => processBytes(syncBytes));
                } else {
                    processBytes(syncBytes);
                }
                return;
            }
            if (isBlobLike(event.data)) {
                pendingBlobs += 1;
                const blob = event.data;
                blobQueue = blobQueue
                    .then(async () => {
                        const ab = await blob.arrayBuffer();
                        processBytes(Buffer.from(ab));
                    })
                    .catch(() => undefined)
                    .finally(() => {
                        pendingBlobs -= 1;
                        if (pendingBlobs === 0 && deferredClose) {
                            const pending = deferredClose;
                            deferredClose = null;
                            handleClose(pending);
                        }
                    });
            }
        });

        ws.addEventListener("error", (event) => {
            finish({
                ok: false,
                error: formatVolcengineAsrError(undefined, extractSocketErrorMessage(event)),
                totalMs: Date.now() - startedAt,
            });
        });

        ws.addEventListener("close", (event) => {
            if (pendingBlobs > 0) {
                deferredClose = event;
                return;
            }
            handleClose(event);
        });
    });
}
