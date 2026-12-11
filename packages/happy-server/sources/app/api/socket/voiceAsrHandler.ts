import type { Socket } from "socket.io";
import { z } from "zod";
import { log } from "@/utils/log";
import {
    VolcengineAsrSession,
    type VolcengineAsrSessionCallbacks,
    type VolcengineAsrSessionOptions,
} from "@/app/voice/volcengineAsrClient";
import {
    VolcengineAsrConfigSchema,
    validateVolcengineCredentials,
    validateVolcengineEndpoint,
} from "@/app/voice/volcengineAsrProtocol";

export type VoiceAsrSocketEvent =
    | { requestId: string; type: "ready" }
    | { requestId: string; type: "transcript"; text: string; isFinal: boolean }
    | { requestId: string; type: "done"; text: string }
    | { requestId: string; type: "error"; error: string; code?: number };

export interface VoiceAsrSessionHandle {
    connect(): Promise<void>;
    sendAudio(pcm: Buffer): void;
    finish(): void;
    cancel(): void;
}

export interface VoiceAsrHandlerDependencies {
    createSession: (
        options: VolcengineAsrSessionOptions,
        callbacks: VolcengineAsrSessionCallbacks,
    ) => VoiceAsrSessionHandle;
    maxSessionDurationMs?: number;
    idleAudioTimeoutMs?: number;
    maxConcurrentPerUser?: number;
}

type VoiceAsrSocket = Pick<Socket, "on" | "emit">;

const voiceAsrStartSchema = z.object({
    requestId: z.string().min(1).max(100),
    config: VolcengineAsrConfigSchema,
});

const voiceAsrAudioSchema = z.object({
    requestId: z.string().min(1).max(100),
    pcm: z.unknown(),
});

const voiceAsrControlSchema = z.object({
    requestId: z.string().min(1).max(100),
});

const MAX_AUDIO_CHUNK_BYTES = 256 * 1024;
const DEFAULT_MAX_SESSION_DURATION_MS = 5 * 60 * 1000;
const DEFAULT_IDLE_AUDIO_TIMEOUT_MS = 30 * 1000;
const DEFAULT_MAX_CONCURRENT_PER_USER = 2;
const RATE_WINDOW_MS = 60_000;
const MAX_STARTS_PER_WINDOW = 60;
const MAX_RATE_STATE_ENTRIES = 10_000;

const startRateState = new Map<string, { startedAt: number; count: number }>();
const activeUserSessions = new Map<string, number>();

function pruneRateState(now: number): void {
    if (startRateState.size <= MAX_RATE_STATE_ENTRIES) return;
    for (const [key, entry] of startRateState) {
        if (now - entry.startedAt >= RATE_WINDOW_MS) {
            startRateState.delete(key);
        }
    }
}

function canStartVoiceAsr(userId: string): boolean {
    const now = Date.now();
    pruneRateState(now);
    const state = startRateState.get(userId);
    if (!state || now - state.startedAt >= RATE_WINDOW_MS) {
        startRateState.set(userId, { startedAt: now, count: 1 });
        return true;
    }
    if (state.count >= MAX_STARTS_PER_WINDOW) {
        return false;
    }
    state.count += 1;
    return true;
}

function incrementUserSession(userId: string, maxConcurrent: number): boolean {
    const current = activeUserSessions.get(userId) ?? 0;
    if (current >= maxConcurrent) return false;
    activeUserSessions.set(userId, current + 1);
    return true;
}

function decrementUserSession(userId: string): void {
    const current = activeUserSessions.get(userId) ?? 0;
    if (current <= 1) activeUserSessions.delete(userId);
    else activeUserSessions.set(userId, current - 1);
}

function sanitizeErrorMessage(error: unknown, fallback: string): string {
    const raw = error instanceof Error ? error.message : typeof error === "string" ? error : fallback;
    if (/Headers\.append|invalid header/i.test(raw)) {
        return "Invalid Volcengine authentication header";
    }
    return raw || fallback;
}

function decodePcmChunk(raw: unknown): Buffer | null {
    if (Buffer.isBuffer(raw)) return raw;
    if (raw instanceof ArrayBuffer) return Buffer.from(raw);
    if (ArrayBuffer.isView(raw)) {
        return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
    }
    if (typeof raw === "string" && raw.length > 0 && raw.length <= MAX_AUDIO_CHUNK_BYTES * 2) {
        return Buffer.from(raw, "base64");
    }
    return null;
}

function defaultDependencies(): VoiceAsrHandlerDependencies {
    return {
        createSession: (options, callbacks) => new VolcengineAsrSession(options, callbacks),
    };
}

export function voiceAsrHandler(
    userId: string,
    socket: VoiceAsrSocket,
    dependencies: VoiceAsrHandlerDependencies = defaultDependencies(),
): void {
    const maxSessionDurationMs = dependencies.maxSessionDurationMs ?? DEFAULT_MAX_SESSION_DURATION_MS;
    const idleAudioTimeoutMs = dependencies.idleAudioTimeoutMs ?? DEFAULT_IDLE_AUDIO_TIMEOUT_MS;
    const maxConcurrentPerUser = dependencies.maxConcurrentPerUser ?? DEFAULT_MAX_CONCURRENT_PER_USER;

    let active: {
        requestId: string;
        session: VoiceAsrSessionHandle;
        maxTimer: ReturnType<typeof setTimeout>;
        idleTimer: ReturnType<typeof setTimeout>;
        finishing: boolean;
    } | null = null;

    const clearActive = (targetRequestId?: string) => {
        if (!active) return;
        if (targetRequestId && active.requestId !== targetRequestId) return;
        clearTimeout(active.maxTimer);
        clearTimeout(active.idleTimer);
        active = null;
        decrementUserSession(userId);
    };

    const resetIdleTimer = (requestId: string) => {
        if (!active || active.requestId !== requestId || active.finishing) return;
        clearTimeout(active.idleTimer);
        active.idleTimer = setTimeout(() => {
            if (!active || active.requestId !== requestId) return;
            active.finishing = true;
            active.session.finish();
        }, idleAudioTimeoutMs);
    };

    const emitEvent = (event: VoiceAsrSocketEvent) => {
        socket.emit("voice-asr:event", event);
    };

    socket.on("voice-asr:start", (
        input: unknown,
        acknowledge?: (response: { ok: true } | { ok: false; error: string }) => void,
    ) => {
        const parsed = voiceAsrStartSchema.safeParse(input);
        if (!parsed.success) {
            acknowledge?.({ ok: false, error: "Invalid Volcengine ASR start request" });
            return;
        }
        if (!canStartVoiceAsr(userId)) {
            acknowledge?.({ ok: false, error: "Too many voice dictation requests" });
            return;
        }

        const { requestId, config } = parsed.data;
        try {
            validateVolcengineCredentials(config);
            validateVolcengineEndpoint(config.customEndpoint);
        } catch (error) {
            acknowledge?.({
                ok: false,
                error: sanitizeErrorMessage(error, "Invalid Volcengine configuration"),
            });
            return;
        }

        if (active) {
            const stale = active;
            clearActive();
            stale.session.cancel();
        }

        if (!incrementUserSession(userId, maxConcurrentPerUser)) {
            acknowledge?.({ ok: false, error: "Too many concurrent voice dictation sessions" });
            return;
        }

        const session = dependencies.createSession(
            {
                uid: `paws_${userId}`,
                config,
            },
            {
                onReady: () => {
                    if (active?.requestId !== requestId) return;
                    emitEvent({ requestId, type: "ready" });
                },
                onTranscript: (text, isFinal) => {
                    if (active?.requestId !== requestId) return;
                    emitEvent({ requestId, type: "transcript", text, isFinal });
                },
                onDone: (text) => {
                    if (active?.requestId !== requestId) return;
                    clearActive(requestId);
                    emitEvent({ requestId, type: "done", text });
                },
                onError: (error, code) => {
                    if (active?.requestId !== requestId) return;
                    clearActive(requestId);
                    const safeError = sanitizeErrorMessage(error, "Volcengine ASR stream error");
                    log({ module: "voice-asr" }, `Volcengine ASR stream error for ${userId}: ${safeError}`);
                    emitEvent({ requestId, type: "error", error: safeError, ...(code !== undefined ? { code } : {}) });
                },
            },
        );

        const maxTimer = setTimeout(() => {
            if (!active || active.requestId !== requestId) return;
            active.finishing = true;
            active.session.finish();
        }, maxSessionDurationMs);

        const idleTimer = setTimeout(() => {
            if (!active || active.requestId !== requestId) return;
            active.finishing = true;
            active.session.finish();
        }, idleAudioTimeoutMs);

        active = {
            requestId,
            session,
            maxTimer,
            idleTimer,
            finishing: false,
        };

        log(
            { module: "voice-asr" },
            `Volcengine ASR started for ${userId} (version=${config.accessVersion}, resource=${config.resourceId})`,
        );
        acknowledge?.({ ok: true });

        void session.connect().catch((error) => {
            if (active?.requestId !== requestId) return;
            clearActive(requestId);
            const message = sanitizeErrorMessage(error, "Failed to connect to Volcengine ASR");
            log({ module: "voice-asr" }, `Volcengine ASR connect failed for ${userId}: ${message}`);
            emitEvent({ requestId, type: "error", error: message });
        });
    });

    socket.on("voice-asr:audio", (input: unknown) => {
        const parsed = voiceAsrAudioSchema.safeParse(input);
        if (!parsed.success || !active || active.requestId !== parsed.data.requestId || active.finishing) {
            return;
        }
        const pcm = decodePcmChunk(parsed.data.pcm);
        if (!pcm || pcm.length === 0 || pcm.length > MAX_AUDIO_CHUNK_BYTES) {
            return;
        }
        resetIdleTimer(parsed.data.requestId);
        active.session.sendAudio(pcm);
    });

    socket.on("voice-asr:finish", (input: unknown) => {
        const parsed = voiceAsrControlSchema.safeParse(input);
        if (!parsed.success || !active || active.requestId !== parsed.data.requestId || active.finishing) {
            return;
        }
        active.finishing = true;
        clearTimeout(active.idleTimer);
        active.session.finish();
    });

    socket.on("voice-asr:cancel", (input: unknown) => {
        const parsed = voiceAsrControlSchema.safeParse(input);
        if (!parsed.success || !active || active.requestId !== parsed.data.requestId) {
            return;
        }
        const sessionToCancel = active.session;
        clearActive(parsed.data.requestId);
        sessionToCancel.cancel();
    });

    socket.on("disconnect", () => {
        if (!active) return;
        const sessionToCancel = active.session;
        clearActive();
        sessionToCancel.cancel();
    });
}
