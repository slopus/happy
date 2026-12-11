import { gunzipSync, gzipSync } from "node:zlib";
import { z } from "zod";

export const VOLCENGINE_ASR_DEFAULT_ENDPOINT = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";
export const VOLCENGINE_ASR_DEFAULT_RESOURCE_ID = "volc.seedasr.sauc.duration";
export const VOLCENGINE_ASR_DEFAULT_SAMPLE_RATE = 16000;
export const VOLCENGINE_ASR_PACKET_MS = 200;
export const VOLCENGINE_MAX_GUNZIP_BYTES = 2 * 1024 * 1024;

export const VolcengineAccessVersionSchema = z.enum(["v3-key", "legacy", "agent-plan"]);
export type VolcengineAccessVersion = z.infer<typeof VolcengineAccessVersionSchema>;

export const VolcengineAsrConfigSchema = z.object({
    accessVersion: VolcengineAccessVersionSchema.default("v3-key"),
    apiKey: z.string().trim().max(512).optional(),
    appId: z.string().trim().max(256).optional(),
    accessToken: z.string().trim().max(512).optional(),
    resourceId: z.string().trim().min(1).max(128).default(VOLCENGINE_ASR_DEFAULT_RESOURCE_ID),
    customEndpoint: z.string().trim().max(512).nullish(),
    language: z.string().trim().max(32).nullish(),
    sampleRate: z.number().int().min(8000).max(48000).default(VOLCENGINE_ASR_DEFAULT_SAMPLE_RATE),
});

export type VolcengineAsrConfig = z.infer<typeof VolcengineAsrConfigSchema>;

// Strict printable ASCII token (no CR/LF/whitespace/control chars) so header injection
// and undici TypeError echoing of raw credential values are impossible.
const SAFE_HEADER_TOKEN_RE = /^[\x21-\x7E]+$/;
const VALID_HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

const ALLOWED_VOLCENGINE_EXACT_HOSTS = new Set([
    "openspeech.bytedance.com",
    "openspeech.volcengine.com",
    "openspeech.volces.com",
    "voice.ap-southeast-1.bytepluses.com",
    "voice.ap-southeast-1.byteplus.com",
]);

const ALLOWED_VOLCENGINE_HOST_PATTERNS = [
    /^openspeech(?:-[a-z0-9-]+)?\.bytedance\.com$/,
    /^[a-z0-9-]+\.openspeech\.bytedance\.com$/,
    /^openspeech(?:-[a-z0-9-]+)?\.volcengine\.com$/,
    /^openspeech(?:-[a-z0-9-]+)?\.volces\.com$/,
    /^voice(?:\.[a-z0-9-]+)?\.byteplus(?:es)?\.com$/,
];

export function validateVolcengineEndpoint(customEndpoint?: string | null): string {
    const raw = customEndpoint?.trim();
    if (!raw) {
        return VOLCENGINE_ASR_DEFAULT_ENDPOINT;
    }

    let parsed: URL;
    try {
        parsed = new URL(raw);
    } catch {
        throw new Error("Invalid Volcengine WebSocket endpoint URL");
    }

    if (parsed.protocol !== "wss:") {
        throw new Error("Volcengine endpoint must use wss:// protocol");
    }
    if (parsed.username || parsed.password) {
        throw new Error("Volcengine endpoint must not contain embedded credentials");
    }
    if (parsed.port !== "" && parsed.port !== "443") {
        throw new Error("Volcengine endpoint must use standard port 443");
    }

    const hostname = parsed.hostname.toLowerCase();
    if (!VALID_HOSTNAME_RE.test(hostname)) {
        throw new Error("Volcengine endpoint host is invalid");
    }
    const isAllowed = ALLOWED_VOLCENGINE_EXACT_HOSTS.has(hostname)
        || ALLOWED_VOLCENGINE_HOST_PATTERNS.some((pattern) => pattern.test(hostname));
    if (!isAllowed) {
        throw new Error("Volcengine endpoint host is not in the allowlist");
    }
    if (!parsed.pathname.startsWith("/api/")) {
        throw new Error("Volcengine endpoint path must start with /api/");
    }

    return parsed.toString();
}

export function validateVolcengineCredentials(config: VolcengineAsrConfig): void {
    const resourceId = config.resourceId.trim();
    if (!resourceId || !SAFE_HEADER_TOKEN_RE.test(resourceId)) {
        throw new Error("Volcengine Resource ID contains invalid characters");
    }

    if (config.accessVersion === "legacy") {
        const appId = config.appId?.trim() ?? "";
        const accessToken = config.accessToken?.trim() ?? "";
        if (!appId || !accessToken) {
            throw new Error("Legacy Volcengine mode requires both App ID and Access Token");
        }
        if (!SAFE_HEADER_TOKEN_RE.test(appId) || !SAFE_HEADER_TOKEN_RE.test(accessToken)) {
            throw new Error("Volcengine App ID or Access Token contains invalid characters");
        }
        return;
    }

    const apiKey = config.apiKey?.trim() ?? "";
    if (!apiKey) {
        throw new Error("Volcengine API Key is required");
    }
    if (!SAFE_HEADER_TOKEN_RE.test(apiKey)) {
        throw new Error("Volcengine API Key contains invalid characters");
    }
}

export function buildVolcengineAsrHeaders(
    config: VolcengineAsrConfig,
    connectId: string,
): Record<string, string> {
    validateVolcengineCredentials(config);

    const baseHeaders: Record<string, string> = {
        "X-Api-Resource-Id": config.resourceId.trim() || VOLCENGINE_ASR_DEFAULT_RESOURCE_ID,
        "X-Api-Connect-Id": connectId,
        "X-Api-Request-Id": connectId,
        "X-Api-Sequence": "-1",
    };

    if (config.accessVersion === "legacy") {
        return {
            ...baseHeaders,
            "X-Api-App-Key": config.appId!.trim(),
            "X-Api-Access-Key": config.accessToken!.trim(),
        };
    }

    return {
        ...baseHeaders,
        "X-Api-Key": config.apiKey!.trim(),
    };
}

export function normalizeVolcengineLanguage(language?: string | null): string | undefined {
    const trimmed = language?.trim();
    if (!trimmed || trimmed.toLowerCase() === "auto") {
        return undefined;
    }
    return trimmed;
}

export function buildVolcengineAsrConfigPayload(params: {
    uid: string;
    sampleRate?: number;
    language?: string | null;
}): Record<string, unknown> {
    const sampleRate = params.sampleRate ?? VOLCENGINE_ASR_DEFAULT_SAMPLE_RATE;
    const language = normalizeVolcengineLanguage(params.language);

    const audio: Record<string, unknown> = {
        format: "pcm",
        codec: "raw",
        rate: sampleRate,
        bits: 16,
        channel: 1,
    };
    if (language) {
        audio.language = language;
    }

    return {
        user: { uid: params.uid },
        audio,
        request: {
            model_name: "bigmodel",
            enable_itn: true,
            enable_punc: true,
            enable_ddc: true,
            show_utterances: true,
            enable_nonstream: true,
            end_window_size: 800,
            force_to_speech_time: 1000,
            result_type: "full",
        },
    };
}

// ─── OpenSpeech V3 Binary Framing ────────────────────────────────────────────

const HEADER_BYTE0 = 0x11; // protocol version 1, header size 1 * 4 bytes
const MSG_FULL_CLIENT_REQUEST = 0b0001;
const MSG_AUDIO_ONLY_REQUEST = 0b0010;
const MSG_FULL_SERVER_RESPONSE = 0b1001;
const MSG_ERROR = 0b1111;

const FLAG_NO_SEQUENCE = 0b0000;
const FLAG_POSITIVE_SEQUENCE = 0b0001;
const FLAG_LAST_WITHOUT_SEQUENCE = 0b0010;
const FLAG_LAST_WITH_NEGATIVE_SEQUENCE = 0b0011;

const SERIALIZATION_NONE = 0b0000;
const SERIALIZATION_JSON = 0b0001;

const COMPRESSION_NONE = 0b0000;
const COMPRESSION_GZIP = 0b0001;

export type VolcengineUtterance = {
    text?: string;
    start_time?: number;
    end_time?: number;
    definite?: boolean;
};

export type VolcengineServerResult = {
    text?: string;
    utterances?: VolcengineUtterance[];
};

export type VolcengineServerFrame =
    | {
        kind: "response";
        sequence: number | null;
        isLast: boolean;
        result: VolcengineServerResult | null;
        raw: unknown;
    }
    | {
        kind: "error";
        code: number;
        message: string;
    };

export type ParsedVolcengineFrame = {
    frame: VolcengineServerFrame;
    consumed: number;
};

export function encodeFullClientRequest(
    payload: unknown,
    options: { gzip?: boolean } = { gzip: true },
): Buffer {
    const jsonBytes = Buffer.from(JSON.stringify(payload), "utf8");
    const useGzip = options.gzip !== false;
    const body = useGzip ? gzipSync(jsonBytes) : jsonBytes;
    const header = Buffer.from([
        HEADER_BYTE0,
        (MSG_FULL_CLIENT_REQUEST << 4) | FLAG_NO_SEQUENCE,
        (SERIALIZATION_JSON << 4) | (useGzip ? COMPRESSION_GZIP : COMPRESSION_NONE),
        0x00,
    ]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length, 0);
    return Buffer.concat([header, size, body]);
}

export function encodeAudioFrame(
    pcm: Buffer,
    options: { last?: boolean; gzip?: boolean } = {},
): Buffer {
    const isLast = options.last === true;
    const useGzip = options.gzip !== false;
    const body = useGzip ? gzipSync(pcm) : pcm;
    const flags = isLast ? FLAG_LAST_WITHOUT_SEQUENCE : FLAG_NO_SEQUENCE;
    const header = Buffer.from([
        HEADER_BYTE0,
        (MSG_AUDIO_ONLY_REQUEST << 4) | flags,
        (SERIALIZATION_NONE << 4) | (useGzip ? COMPRESSION_GZIP : COMPRESSION_NONE),
        0x00,
    ]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length, 0);
    return Buffer.concat([header, size, body]);
}

function extractResultObject(parsed: unknown): VolcengineServerResult | null {
    if (!parsed || typeof parsed !== "object") return null;
    const root = parsed as Record<string, unknown>;
    const candidate = (root.result
        ?? (root.payload_msg as Record<string, unknown> | undefined)?.result) as VolcengineServerResult | undefined;
    if (!candidate || typeof candidate !== "object") return null;
    return candidate;
}

export function extractTranscriptText(result: VolcengineServerResult | null): string {
    if (!result) return "";
    if (typeof result.text === "string" && result.text.length > 0) {
        return result.text;
    }
    if (Array.isArray(result.utterances) && result.utterances.length > 0) {
        return result.utterances
            .map((utterance) => (typeof utterance.text === "string" ? utterance.text : ""))
            .join("");
    }
    return "";
}

export function tryParseServerFrame(buffer: Buffer): ParsedVolcengineFrame | null {
    if (buffer.length < 4) return null;
    const headerSizeBytes = (buffer[0]! & 0x0f) * 4;
    if (headerSizeBytes < 4) {
        return {
            frame: {
                kind: "error",
                code: -1,
                message: "Invalid Volcengine frame header size",
            },
            consumed: buffer.length,
        };
    }
    if (buffer.length < headerSizeBytes) return null;

    const messageType = (buffer[1]! >> 4) & 0x0f;
    const flags = buffer[1]! & 0x0f;
    const serialization = (buffer[2]! >> 4) & 0x0f;
    const compression = buffer[2]! & 0x0f;

    if (messageType === MSG_ERROR) {
        if (buffer.length < headerSizeBytes + 8) return null;
        const code = buffer.readUInt32BE(headerSizeBytes);
        const messageSize = buffer.readUInt32BE(headerSizeBytes + 4);
        const totalSize = headerSizeBytes + 8 + messageSize;
        if (buffer.length < totalSize) return null;
        let payload: Buffer = buffer.subarray(headerSizeBytes + 8, totalSize);
        if (compression === COMPRESSION_GZIP && payload.length > 0) {
            try {
                payload = gunzipSync(payload, { maxOutputLength: VOLCENGINE_MAX_GUNZIP_BYTES });
            } catch {
                // Keep raw bytes as fallback
            }
        }
        return {
            frame: {
                kind: "error",
                code,
                message: payload.toString("utf8"),
            },
            consumed: totalSize,
        };
    }

    if (messageType !== MSG_FULL_SERVER_RESPONSE) {
        return {
            frame: {
                kind: "error",
                code: -1,
                message: `Unknown Volcengine server message type: 0b${messageType.toString(2)}`,
            },
            consumed: buffer.length,
        };
    }

    let offset = headerSizeBytes;
    let sequence: number | null = null;
    const hasSequence = flags === FLAG_POSITIVE_SEQUENCE || flags === FLAG_LAST_WITH_NEGATIVE_SEQUENCE;
    const isLast = flags === FLAG_LAST_WITHOUT_SEQUENCE || flags === FLAG_LAST_WITH_NEGATIVE_SEQUENCE;

    if (hasSequence) {
        if (buffer.length < offset + 4) return null;
        sequence = buffer.readInt32BE(offset);
        offset += 4;
    }

    if (buffer.length < offset + 4) return null;
    const payloadSize = buffer.readUInt32BE(offset);
    offset += 4;
    if (buffer.length < offset + payloadSize) return null;

    let payload: Buffer = buffer.subarray(offset, offset + payloadSize);
    if (compression === COMPRESSION_GZIP && payload.length > 0) {
        try {
            payload = gunzipSync(payload, { maxOutputLength: VOLCENGINE_MAX_GUNZIP_BYTES });
        } catch {
            return {
                frame: {
                    kind: "error",
                    code: -1,
                    message: "Failed to gunzip Volcengine server payload",
                },
                consumed: offset + payloadSize,
            };
        }
    }

    let parsed: unknown = null;
    if (serialization === SERIALIZATION_JSON && payload.length > 0) {
        try {
            parsed = JSON.parse(payload.toString("utf8"));
        } catch {
            parsed = null;
        }
    }

    return {
        frame: {
            kind: "response",
            sequence,
            isLast,
            result: extractResultObject(parsed),
            raw: parsed,
        },
        consumed: offset + payloadSize,
    };
}

export function formatVolcengineAsrError(code: number | undefined, rawMessage: string): string {
    const cleaned = rawMessage.trim();
    if (code === 45000010 || /auth|unauthorized|401|invalid api key/i.test(cleaned)) {
        return "Volcengine authentication failed (45000010). Check your API Key / App ID and access version.";
    }
    if (/grant not found|resource/i.test(cleaned) || code === 45000030) {
        return `Volcengine resource grant not found (${code ?? "resource"}). Verify that Streaming ASR 2.0 is activated under the same project as your API Key.`;
    }
    if (code && code > 0) {
        return cleaned ? `Volcengine ASR error (${code}): ${cleaned}` : `Volcengine ASR error (${code})`;
    }
    return cleaned || "Volcengine ASR connection failed";
}

export function getAsrPacketBytes(sampleRate = VOLCENGINE_ASR_DEFAULT_SAMPLE_RATE): number {
    return Math.max(320, Math.round((sampleRate * 2 * VOLCENGINE_ASR_PACKET_MS) / 1000));
}
