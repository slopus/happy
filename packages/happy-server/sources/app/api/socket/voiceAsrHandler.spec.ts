import { describe, expect, it, vi } from "vitest";
import { voiceAsrHandler, type VoiceAsrSessionHandle } from "./voiceAsrHandler";
import type { VolcengineAsrSessionCallbacks } from "@/app/voice/volcengineAsrClient";

vi.mock("@/utils/log", () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() }));

type Listener = (...args: any[]) => void;

class FakeSocket {
    private listeners = new Map<string, Listener[]>();
    readonly emitted: Array<{ event: string; data: unknown }> = [];

    on(event: string, listener: Listener) {
        const list = this.listeners.get(event) ?? [];
        list.push(listener);
        this.listeners.set(event, list);
        return this;
    }

    emit(event: string, data: unknown) {
        this.emitted.push({ event, data });
        return true;
    }

    receive(event: string, ...args: unknown[]) {
        for (const listener of this.listeners.get(event) ?? []) {
            listener(...args);
        }
    }
}

describe("voiceAsrHandler", () => {
    it("rejects start requests missing credentials without creating an upstream session", () => {
        const socket = new FakeSocket();
        const createSession = vi.fn();
        const ack = vi.fn();

        voiceAsrHandler("user-missing", socket as any, { createSession });
        socket.receive("voice-asr:start", {
            requestId: "req-1",
            config: {
                accessVersion: "v3-key",
                apiKey: "",
                resourceId: "volc.seedasr.sauc.duration",
            },
        }, ack);

        expect(ack).toHaveBeenCalledWith({
            ok: false,
            error: "Volcengine API Key is required",
        });
        expect(createSession).not.toHaveBeenCalled();
    });

    it("relays audio chunks, transcripts, finish, and disconnect cleanup", async () => {
        const socket = new FakeSocket();
        const receivedPcm: Buffer[] = [];
        let capturedCallbacks: VolcengineAsrSessionCallbacks | null = null;
        const finishSpy = vi.fn();
        const cancelSpy = vi.fn();

        voiceAsrHandler("user-stream", socket as any, {
            createSession: (_options, callbacks): VoiceAsrSessionHandle => {
                capturedCallbacks = callbacks;
                return {
                    connect: async () => {
                        callbacks.onReady?.();
                    },
                    sendAudio: (pcm) => {
                        receivedPcm.push(pcm);
                    },
                    finish: () => {
                        finishSpy();
                        callbacks.onDone("你好世界");
                    },
                    cancel: cancelSpy,
                };
            },
        });

        const ack = vi.fn();
        socket.receive("voice-asr:start", {
            requestId: "req-stream",
            config: {
                accessVersion: "v3-key",
                apiKey: "valid-key",
                resourceId: "volc.seedasr.sauc.duration",
            },
        }, ack);

        expect(ack).toHaveBeenCalledWith({ ok: true });
        await vi.waitFor(() => {
            expect(socket.emitted).toContainEqual({
                event: "voice-asr:event",
                data: { requestId: "req-stream", type: "ready" },
            });
        });

        socket.receive("voice-asr:audio", {
            requestId: "req-stream",
            pcm: Uint8Array.from([1, 2, 3, 4]),
        });
        expect(receivedPcm).toHaveLength(1);
        expect(receivedPcm[0]?.length).toBe(4);

        capturedCallbacks!.onTranscript("你好", false);
        expect(socket.emitted).toContainEqual({
            event: "voice-asr:event",
            data: { requestId: "req-stream", type: "transcript", text: "你好", isFinal: false },
        });

        socket.receive("voice-asr:finish", { requestId: "req-stream" });
        expect(finishSpy).toHaveBeenCalledTimes(1);
        expect(socket.emitted).toContainEqual({
            event: "voice-asr:event",
            data: { requestId: "req-stream", type: "done", text: "你好世界" },
        });
        expect(cancelSpy).not.toHaveBeenCalled();
    });

    it("cancels active ASR session when socket disconnects", () => {
        const socket = new FakeSocket();
        const cancelSpy = vi.fn();

        voiceAsrHandler("user-disconnect", socket as any, {
            createSession: (): VoiceAsrSessionHandle => ({
                connect: async () => undefined,
                sendAudio: vi.fn(),
                finish: vi.fn(),
                cancel: cancelSpy,
            }),
        });

        socket.receive("voice-asr:start", {
            requestId: "req-dc",
            config: {
                accessVersion: "v3-key",
                apiKey: "valid-key",
                resourceId: "volc.seedasr.sauc.duration",
            },
        }, vi.fn());

        socket.receive("disconnect");
        expect(cancelSpy).toHaveBeenCalledTimes(1);
    });
});
