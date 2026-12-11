import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
    buildVolcengineAsrConfigPayload,
    buildVolcengineAsrHeaders,
    encodeAudioFrame,
    encodeFullClientRequest,
    extractTranscriptText,
    formatVolcengineAsrError,
    tryParseServerFrame,
    validateVolcengineEndpoint,
    VOLCENGINE_ASR_DEFAULT_ENDPOINT,
    VOLCENGINE_ASR_DEFAULT_RESOURCE_ID,
} from "./volcengineAsrProtocol";
import {
    testVolcengineAsrConnection,
    VolcengineAsrSession,
    type AsrWebSocketLike,
} from "./volcengineAsrClient";

function buildMockServerResponseFrame(payload: unknown, options: { sequence?: number; last?: boolean; gzip?: boolean } = {}): Buffer {
    const raw = Buffer.from(JSON.stringify(payload), "utf8");
    const body = options.gzip ? gzipSync(raw) : raw;
    let flags = 0b0000;
    if (options.sequence !== undefined && options.last) flags = 0b0011;
    else if (options.sequence !== undefined) flags = 0b0001;
    else if (options.last) flags = 0b0010;

    const header = Buffer.from([
        0x11,
        (0b1001 << 4) | flags,
        (0b0001 << 4) | (options.gzip ? 0b0001 : 0b0000),
        0x00,
    ]);
    const parts: Buffer[] = [header];
    if (options.sequence !== undefined) {
        const seq = Buffer.alloc(4);
        seq.writeInt32BE(options.sequence, 0);
        parts.push(seq);
    }
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length, 0);
    parts.push(size, body);
    return Buffer.concat(parts);
}

function buildMockServerErrorFrame(code: number, message: string): Buffer {
    const body = Buffer.from(message, "utf8");
    const header = Buffer.from([0x11, 0b1111 << 4, 0x00, 0x00]);
    const meta = Buffer.alloc(8);
    meta.writeUInt32BE(code, 0);
    meta.writeUInt32BE(body.length, 4);
    return Buffer.concat([header, meta, body]);
}

class FakeAsrWebSocket implements AsrWebSocketLike {
    binaryType = "arraybuffer";
    readyState = 0;
    sent: Buffer[] = [];
    closed = false;
    private listeners = new Map<string, Array<(event: any) => void>>();

    addEventListener(type: string, listener: (event: any) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(listener);
        this.listeners.set(type, list);
    }

    send(data: Buffer | Uint8Array | ArrayBuffer): void {
        if (Buffer.isBuffer(data)) this.sent.push(data);
        else if (data instanceof ArrayBuffer) this.sent.push(Buffer.from(data));
        else this.sent.push(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    }

    close(): void {
        this.closed = true;
        this.readyState = 3;
    }

    emitOpen(): void {
        this.readyState = 1;
        for (const listener of this.listeners.get("open") ?? []) listener(undefined);
    }

    emitMessage(data: Buffer): void {
        const arrayBuffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        for (const listener of this.listeners.get("message") ?? []) listener({ data: arrayBuffer });
    }

    emitError(message: string): void {
        for (const listener of this.listeners.get("error") ?? []) listener({ error: new Error(message) });
    }

    emitClose(code: number, reason = ""): void {
        this.readyState = 3;
        for (const listener of this.listeners.get("close") ?? []) listener({ code, reason });
    }
}

describe("volcengineAsrProtocol", () => {
    it("builds headers for v3-key, legacy, and agent-plan versions", () => {
        const v3 = buildVolcengineAsrHeaders({
            accessVersion: "v3-key",
            apiKey: "test-v3-key",
            resourceId: VOLCENGINE_ASR_DEFAULT_RESOURCE_ID,
            sampleRate: 16000,
        }, "conn-1");
        expect(v3["X-Api-Key"]).toBe("test-v3-key");
        expect(v3["X-Api-Resource-Id"]).toBe("volc.seedasr.sauc.duration");
        expect(v3["X-Api-Connect-Id"]).toBe("conn-1");
        expect(v3["X-Api-App-Key"]).toBeUndefined();

        const legacy = buildVolcengineAsrHeaders({
            accessVersion: "legacy",
            appId: "app-123",
            accessToken: "token-456",
            resourceId: "volc.bigasr.sauc.duration",
            sampleRate: 16000,
        }, "conn-2");
        expect(legacy["X-Api-App-Key"]).toBe("app-123");
        expect(legacy["X-Api-Access-Key"]).toBe("token-456");
        expect(legacy["X-Api-Key"]).toBeUndefined();

        const agentPlan = buildVolcengineAsrHeaders({
            accessVersion: "agent-plan",
            apiKey: "agent-plan-key",
            resourceId: VOLCENGINE_ASR_DEFAULT_RESOURCE_ID,
            sampleRate: 16000,
        }, "conn-3");
        expect(agentPlan["X-Api-Key"]).toBe("agent-plan-key");
    });

    it("enforces wss:// and allowlisted Volcengine hosts for custom endpoints", () => {
        expect(validateVolcengineEndpoint(null)).toBe(VOLCENGINE_ASR_DEFAULT_ENDPOINT);
        expect(validateVolcengineEndpoint("wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async"))
            .toBe("wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async");
        expect(validateVolcengineEndpoint("wss://openspeech.bytedance.com/api/v3/plan/sauc/bigmodel_async"))
            .toBe("wss://openspeech.bytedance.com/api/v3/plan/sauc/bigmodel_async");

        expect(() => validateVolcengineEndpoint("ws://openspeech.bytedance.com/api/v3/sauc/bigmodel_async"))
            .toThrow(/wss:\/\//);
        expect(() => validateVolcengineEndpoint("wss://openspeech.bytedance.com:8443/api/v3/sauc/bigmodel_async"))
            .toThrow(/443/);
        expect(() => validateVolcengineEndpoint("wss://user:pass@openspeech.bytedance.com/api/v3/sauc/bigmodel_async"))
            .toThrow(/credentials/);
        expect(() => validateVolcengineEndpoint("wss://.bytedance.com/api/v3/sauc/bigmodel_async"))
            .toThrow(/invalid/i);
        expect(() => validateVolcengineEndpoint("wss://bucket.volces.com/api/v3/sauc/bigmodel_async"))
            .toThrow(/allowlist/);
        expect(() => validateVolcengineEndpoint("wss://openspeech.bytedance.com/internal/admin"))
            .toThrow(/\/api\//);
        expect(() => validateVolcengineEndpoint("wss://127.0.0.1:8080/internal"))
            .toThrow(/443|allowlist/);
        expect(() => validateVolcengineEndpoint("wss://evil.example.com/sauc"))
            .toThrow(/allowlist/);
    });

    it("rejects credentials containing CR/LF control chars without echoing the secret", async () => {
        expect(() => buildVolcengineAsrHeaders({
            accessVersion: "v3-key",
            apiKey: "super-secret-value\r\nX-Injected: 1",
            resourceId: VOLCENGINE_ASR_DEFAULT_RESOURCE_ID,
            sampleRate: 16000,
        }, "conn-crlf")).toThrow("Volcengine API Key contains invalid characters");

        const result = await testVolcengineAsrConnection(
            {
                accessVersion: "v3-key",
                apiKey: "good-key",
                resourceId: VOLCENGINE_ASR_DEFAULT_RESOURCE_ID,
                sampleRate: 16000,
            },
            {
                createWebSocket: () => {
                    throw new TypeError('Headers.append: "super-secret-value" is an invalid header value.');
                },
            },
        );
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.error).not.toContain("super-secret-value");
            expect(result.error).toBe("Invalid Volcengine authentication header");
        }
    });

    it("encodes full client request and audio frames with valid OpenSpeech V3 headers", () => {
        const payload = buildVolcengineAsrConfigPayload({ uid: "u1", language: "zh-CN" });
        const fullFrame = encodeFullClientRequest(payload, { gzip: true });
        expect(fullFrame[0]).toBe(0x11);
        expect(fullFrame[1]).toBe(0x10);
        expect(fullFrame[2]).toBe(0x11);
        expect(fullFrame.readUInt32BE(4)).toBe(fullFrame.length - 8);

        const audioFrame = encodeAudioFrame(Buffer.from([1, 2, 3, 4]), { last: true, gzip: false });
        expect(audioFrame[0]).toBe(0x11);
        expect(audioFrame[1]).toBe(0x22);
        expect(audioFrame[2]).toBe(0x00);
        expect(audioFrame.readUInt32BE(4)).toBe(4);
    });

    it("parses gzipped server response frames with sequence/last flags and error frames", () => {
        const respFrame = buildMockServerResponseFrame(
            { result: { text: "你好火山引擎", utterances: [{ text: "你好火山引擎", definite: true }] } },
            { sequence: -3, last: true, gzip: true },
        );
        const parsed = tryParseServerFrame(respFrame);
        expect(parsed).not.toBeNull();
        expect(parsed?.consumed).toBe(respFrame.length);
        expect(parsed?.frame.kind).toBe("response");
        if (parsed?.frame.kind === "response") {
            expect(parsed.frame.sequence).toBe(-3);
            expect(parsed.frame.isLast).toBe(true);
            expect(extractTranscriptText(parsed.frame.result)).toBe("你好火山引擎");
        }

        const errFrame = buildMockServerErrorFrame(45000010, "invalid api key");
        const parsedErr = tryParseServerFrame(errFrame);
        expect(parsedErr?.frame).toEqual({
            kind: "error",
            code: 45000010,
            message: "invalid api key",
        });
        expect(formatVolcengineAsrError(45000010, "invalid api key")).toContain("45000010");
    });

    it("streams audio chunks through VolcengineAsrSession and emits transcript and done", async () => {
        let capturedHeaders: Record<string, string> | null = null;
        const fakeWs = new FakeAsrWebSocket();
        const transcripts: Array<{ text: string; isFinal: boolean }> = [];
        let doneText: string | null = null;

        const session = new VolcengineAsrSession(
            {
                uid: "user-1",
                config: {
                    accessVersion: "v3-key",
                    apiKey: "secret-key",
                    resourceId: VOLCENGINE_ASR_DEFAULT_RESOURCE_ID,
                    sampleRate: 16000,
                },
                createWebSocket: (_url, headers) => {
                    capturedHeaders = headers;
                    return fakeWs;
                },
            },
            {
                onTranscript: (text, isFinal) => transcripts.push({ text, isFinal }),
                onDone: (text) => { doneText = text; },
                onError: (msg) => { throw new Error(`unexpected error: ${msg}`); },
            },
        );

        const connectPromise = session.connect();
        fakeWs.emitOpen();
        await connectPromise;

        expect(capturedHeaders?.["X-Api-Key"]).toBe("secret-key");
        expect(fakeWs.sent.length).toBe(1); // initial config frame

        session.sendAudio(Buffer.alloc(6400));
        expect(fakeWs.sent.length).toBe(2);

        fakeWs.emitMessage(buildMockServerResponseFrame({ result: { text: "测试" } }, { sequence: 1 }));
        await new Promise((r) => setTimeout(r, 10));
        expect(transcripts).toEqual([{ text: "测试", isFinal: false }]);

        session.finish();
        expect(fakeWs.sent.length).toBe(3);

        fakeWs.emitMessage(buildMockServerResponseFrame({ result: { text: "测试完成。" } }, { sequence: -2, last: true }));
        await new Promise((r) => setTimeout(r, 10));
        expect(transcripts).toEqual([
            { text: "测试", isFinal: false },
            { text: "测试完成。", isFinal: true },
        ]);
        expect(doneText).toBe("测试完成。");
        expect(fakeWs.closed).toBe(true);
    });

    it("measures latency in testVolcengineAsrConnection and surfaces Volcengine error codes", async () => {
        const okWs = new FakeAsrWebSocket();
        const okPromise = testVolcengineAsrConnection(
            {
                accessVersion: "v3-key",
                apiKey: "good-key",
                resourceId: VOLCENGINE_ASR_DEFAULT_RESOURCE_ID,
                sampleRate: 16000,
            },
            {
                createWebSocket: () => okWs,
            },
        );
        okWs.emitOpen();
        okWs.emitMessage(buildMockServerResponseFrame({ result: { text: "" } }, { last: true }));
        const okResult = await okPromise;
        expect(okResult.ok).toBe(true);
        if (okResult.ok) {
            expect(okResult.resourceId).toBe(VOLCENGINE_ASR_DEFAULT_RESOURCE_ID);
            expect(okResult.totalMs).toBeGreaterThanOrEqual(1);
        }

        const errWs = new FakeAsrWebSocket();
        const errPromise = testVolcengineAsrConnection(
            {
                accessVersion: "v3-key",
                apiKey: "bad-key",
                resourceId: VOLCENGINE_ASR_DEFAULT_RESOURCE_ID,
                sampleRate: 16000,
            },
            {
                createWebSocket: () => errWs,
            },
        );
        errWs.emitOpen();
        errWs.emitMessage(buildMockServerErrorFrame(45000010, "auth failed"));
        const errResult = await errPromise;
        expect(errResult.ok).toBe(false);
        if (!errResult.ok) {
            expect(errResult.code).toBe(45000010);
            expect(errResult.error).toContain("45000010");
        }
    });

    it("preserves final transcript and error codes when message and close fire synchronously in the same tick", async () => {
        const fakeWs = new FakeAsrWebSocket();
        let doneText = "";

        const session = new VolcengineAsrSession(
            {
                uid: "user-sync-close",
                config: {
                    accessVersion: "v3-key",
                    apiKey: "sync-key",
                    resourceId: VOLCENGINE_ASR_DEFAULT_RESOURCE_ID,
                    sampleRate: 16000,
                },
                createWebSocket: () => fakeWs,
            },
            {
                onTranscript: () => undefined,
                onDone: (text) => { doneText = text; },
                onError: (msg) => { throw new Error(`unexpected: ${msg}`); },
            },
        );

        const connectPromise = session.connect();
        // Queue audio and call finish() BEFORE upstream WebSocket finishes handshaking (readyState === 0)
        session.sendAudio(Buffer.alloc(3200));
        session.finish();
        fakeWs.emitOpen();
        await connectPromise;

        // Config frame + final audio frame carrying the buffered tail must both be sent
        expect(fakeWs.sent.length).toBe(2);

        // Emit fragmented frame then immediate synchronous close(1000)
        const finalFrame = buildMockServerResponseFrame({ result: { text: "短句测试。" } }, { last: true, gzip: true });
        fakeWs.emitMessage(finalFrame.subarray(0, 6));
        fakeWs.emitMessage(finalFrame.subarray(6));
        fakeWs.emitClose(1000);

        expect(doneText).toBe("短句测试。");

        // Corrupt zero-header-size frame returns error instead of stalling forever
        const corrupt = tryParseServerFrame(Buffer.from([0x10, 0x90, 0x10, 0x00]));
        expect(corrupt?.frame.kind).toBe("error");
    });
});
