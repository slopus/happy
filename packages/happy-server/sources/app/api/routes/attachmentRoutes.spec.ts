import fastify from "fastify";
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from "fastify-type-provider-zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Fastify } from "../types";

const {
    state,
    dbMock,
    filesMock,
    fsMock,
    resetState,
    seedSession
} = vi.hoisted(() => {
    const state = {
        sessions: [] as Array<{ id: string; accountId: string }>,
        uploads: new Map<string, Buffer>(),
        useLocalStorage: true,
        s3PostUrl: "https://s3.test/post-url",
        s3PutUrl: "https://s3.test/put-url",
        s3GetUrl: "https://s3.test/get-url",
        s3PolicyMaxLength: 0,
    };

    const resetState = () => {
        state.sessions = [];
        state.uploads = new Map();
        state.useLocalStorage = true;
        state.s3PolicyMaxLength = 0;
    };

    const seedSession = (id: string, accountId: string) => {
        state.sessions.push({ id, accountId });
    };

    const sessionFindFirst = vi.fn(async (args: any) => {
        return state.sessions.find((s) =>
            s.id === args?.where?.id && s.accountId === args?.where?.accountId,
        ) ?? null;
    });

    const sessionFindMany = vi.fn(async (args: any) => {
        const ids: string[] = args?.where?.id?.in ?? [];
        return state.sessions
            .filter((s) => ids.includes(s.id) && s.accountId === args?.where?.accountId)
            .map((s) => ({ id: s.id }));
    });

    const dbMock = { session: { findFirst: sessionFindFirst, findMany: sessionFindMany } };

    const filesMock = {
        s3client: {
            newPostPolicy: () => {
                const policy = {
                    bucket: "",
                    key: "",
                    expires: new Date(),
                    minLen: 0,
                    maxLen: 0,
                    setBucket(b: string) { policy.bucket = b; },
                    setKey(k: string) { policy.key = k; },
                    setExpires(d: Date) { policy.expires = d; },
                    setContentLengthRange(min: number, max: number) {
                        policy.minLen = min;
                        policy.maxLen = max;
                        state.s3PolicyMaxLength = max;
                    },
                };
                return policy;
            },
            presignedPostPolicy: vi.fn(async (_policy: any) => ({
                postURL: state.s3PostUrl,
                formData: { key: _policy.key, policy: "stub-policy" },
            })),
            presignedGetObject: vi.fn(async (_bucket: string, _key: string, _ttl: number) => state.s3GetUrl),
            presignedPutObject: vi.fn(async (_bucket: string, _key: string, _ttl: number) => state.s3PutUrl),
        },
        s3bucket: "test-bucket",
        isLocalStorage: vi.fn(() => state.useLocalStorage),
        getLocalFilesDir: vi.fn(() => "/tmp/test-files"),
        putLocalFile: vi.fn(async (filePath: string, data: Buffer) => {
            state.uploads.set(filePath, data);
        }),
        retainedAttachmentExists: vi.fn(async (filePath: string) => state.uploads.has(filePath)),
        copyRetainedAttachment: vi.fn(async (source: string, destination: string) => {
            if (state.uploads.has(destination)) return;
            const bytes = state.uploads.get(source);
            if (!bytes) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
            state.uploads.set(destination, Buffer.from(bytes));
        }),
    };

    const fsMock = {
        existsSync: vi.fn((p: string) => {
            const rel = p.replace(/^\/tmp\/test-files\//, "");
            return state.uploads.has(rel);
        }),
        readFileSync: vi.fn((p: string) => {
            const rel = p.replace(/^\/tmp\/test-files\//, "");
            return state.uploads.get(rel) ?? Buffer.alloc(0);
        }),
    };

    return { state, dbMock, filesMock, fsMock, resetState, seedSession };
});

vi.mock("@/storage/db", () => ({ db: dbMock }));
vi.mock("@/storage/files", () => filesMock);
vi.mock("fs", async () => {
    const actual = await vi.importActual<typeof import("fs")>("fs");
    return { ...actual, existsSync: fsMock.existsSync, readFileSync: fsMock.readFileSync };
});

import { attachmentRoutes, retainedAttachmentRef } from "./attachmentRoutes";

async function createApp() {
    const app = fastify();
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    const typed = app.withTypeProvider<ZodTypeProvider>() as unknown as Fastify;

    typed.decorate("authenticate", async (request: any, reply: any) => {
        const userId = request.headers["x-user-id"];
        if (typeof userId !== "string") {
            return reply.code(401).send({ error: "Unauthorized" });
        }
        request.userId = userId;
    });

    // Octet-stream parser is normally registered in api.ts startApi() — mirror
    // that here so PUT bodies arrive as Buffer in the handler.
    app.addContentTypeParser(
        "application/octet-stream",
        { parseAs: "buffer" },
        (_req, body, done) => done(null, body),
    );

    attachmentRoutes(typed);
    await typed.ready();
    return typed;
}

describe("attachmentRoutes — request-upload", () => {
    let app: Fastify;
    beforeEach(() => { resetState(); });
    afterEach(async () => { if (app) await app.close(); });

    it("returns 200 with .enc ref + method=PUT in local mode for the session owner", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = true;
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-upload",
            headers: { "x-user-id": "u1" },
            payload: { filename: "screenshot.exe", size: 1024 },
        });

        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.method).toBe("PUT");
        expect(body.ref).toMatch(/^sessions\/s1\/attachments\/[A-Fa-f0-9-]+\.enc$/);
        expect(body.uploadUrl).toContain("/v1/sessions/s1/attachments/");
        expect(body.uploadUrl).toMatch(/\.enc$/);
    });

    it("returns 200 with method=POST + formFields and a content-length-range policy in S3 mode", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = false;
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-upload",
            headers: { "x-user-id": "u1" },
            payload: { filename: "img.jpg", size: 1024 },
        });

        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.method).toBe("POST");
        expect(body.uploadUrl).toBe("https://s3.test/post-url");
        expect(body.formFields).toBeDefined();
        expect(state.s3PolicyMaxLength).toBe(50 * 1024 * 1024);
    });

    it("returns 404 when the requesting user is not the session owner", async () => {
        seedSession("s1", "u1");
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-upload",
            headers: { "x-user-id": "u2" },
            payload: { filename: "x.png", size: 100 },
        });
        expect(res.statusCode).toBe(404);
    });

    it("returns 401 when unauthenticated", async () => {
        seedSession("s1", "u1");
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-upload",
            payload: { filename: "x.png", size: 100 },
        });
        expect(res.statusCode).toBe(401);
    });

    it("returns 413 when the declared size exceeds the 50MB limit", async () => {
        seedSession("s1", "u1");
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-upload",
            headers: { "x-user-id": "u1" },
            payload: { filename: "huge.bin", size: 50 * 1024 * 1024 + 1 },
        });
        // Zod schema rejects size > 50MB at validation stage with 400.
        expect([400, 413]).toContain(res.statusCode);
    });

    it("returns a presigned PUT and preserves an allowlisted media extension in S3 mode", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = false;
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-upload",
            headers: { "x-user-id": "u1" },
            payload: { filename: "voice.mp3", size: 3 * 1024 * 1024, kind: "audio" },
        });

        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.method).toBe("PUT");
        expect(body.uploadUrl).toBe("https://s3.test/put-url");
        expect(body.formFields).toBeUndefined();
        expect(body.ref).toMatch(/^sessions\/s1\/attachments\/[A-Fa-f0-9-]+\.mp3$/);
    });

    it("allows video up to 500MB but still rejects it above that", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = false;
        app = await createApp();

        const ok = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-upload",
            headers: { "x-user-id": "u1" },
            payload: { filename: "clip.mp4", size: 400 * 1024 * 1024, kind: "video" },
        });
        expect(ok.statusCode).toBe(200);
        expect(ok.json().method).toBe("PUT");

        const tooBig = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-upload",
            headers: { "x-user-id": "u1" },
            payload: { filename: "clip.mp4", size: 500 * 1024 * 1024 + 1, kind: "video" },
        });
        expect([400, 413]).toContain(tooBig.statusCode);
    });

    it("caps local-mode video at the buffered 50MB PUT limit", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = true;
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-upload",
            headers: { "x-user-id": "u1" },
            payload: { filename: "clip.mp4", size: 50 * 1024 * 1024 + 1, kind: "video" },
        });
        expect(res.statusCode).toBe(413);
        expect(res.json().error).toContain("max 50MB");
    });

    it("still caps images at 50MB even though the media ceiling is higher", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = false;
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-upload",
            headers: { "x-user-id": "u1" },
            // Under the 500MB body-schema ceiling but over the 50MB image limit:
            // must be rejected by the per-kind handler check, not accepted.
            payload: { filename: "big.png", size: 60 * 1024 * 1024, kind: "image" },
        });
        expect(res.statusCode).toBe(413);
    });
});

describe("attachmentRoutes — PUT (local-mode upload)", () => {
    let app: Fastify;
    beforeEach(() => { resetState(); });
    afterEach(async () => { if (app) await app.close(); });

    it("accepts the encrypted blob from the session owner and stores it under the session prefix", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = true;
        app = await createApp();

        const blob = Buffer.from("encrypted-bytes");
        const res = await app.inject({
            method: "PUT",
            url: "/v1/sessions/s1/attachments/abc.enc",
            headers: { "x-user-id": "u1", "content-type": "application/octet-stream" },
            payload: blob,
        });

        expect(res.statusCode).toBe(200);
        expect(state.uploads.get("sessions/s1/attachments/abc.enc")).toEqual(blob);
    });

    it("rejects path traversal in attachment file segment", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = true;
        app = await createApp();

        const evil = await app.inject({
            method: "PUT",
            url: "/v1/sessions/s1/attachments/..evil",
            headers: { "x-user-id": "u1", "content-type": "application/octet-stream" },
            payload: Buffer.from("x"),
        });
        expect(evil.statusCode).toBe(404);
    });

    it("rejects upload from a non-owner of the session", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = true;
        app = await createApp();

        const res = await app.inject({
            method: "PUT",
            url: "/v1/sessions/s1/attachments/abc.enc",
            headers: { "x-user-id": "u2", "content-type": "application/octet-stream" },
            payload: Buffer.from("x"),
        });
        expect(res.statusCode).toBe(404);
    });

    it("returns 404 for PUT in S3 mode (direct upload not available)", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = false;
        app = await createApp();

        const res = await app.inject({
            method: "PUT",
            url: "/v1/sessions/s1/attachments/abc.enc",
            headers: { "x-user-id": "u1", "content-type": "application/octet-stream" },
            payload: Buffer.from("x"),
        });
        expect(res.statusCode).toBe(404);
    });
});

describe("attachmentRoutes — POST request-download", () => {
    let app: Fastify;
    beforeEach(() => { resetState(); });
    afterEach(async () => { if (app) await app.close(); });

    it("returns a server-relative downloadUrl for the session owner in local mode", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = true;
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-download",
            headers: { "x-user-id": "u1" },
            payload: { ref: "sessions/s1/attachments/abc.enc" },
        });

        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.downloadUrl).toContain("/v1/sessions/s1/attachments/abc.enc");
    });

    it("returns a presigned S3 GET URL in S3 mode", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = false;
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-download",
            headers: { "x-user-id": "u1" },
            payload: { ref: "sessions/s1/attachments/abc.enc" },
        });

        expect(res.statusCode).toBe(200);
        expect(res.json().downloadUrl).toBe("https://s3.test/get-url");
    });

    it("rejects a ref that does not belong to the requested session (cross-session attack)", async () => {
        seedSession("s1", "u1");
        seedSession("s2", "u1");
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-download",
            headers: { "x-user-id": "u1" },
            payload: { ref: "sessions/s2/attachments/abc.enc" },
        });

        expect(res.statusCode).toBe(400);
    });

    it("rejects path traversal inside the ref", async () => {
        seedSession("s1", "u1");
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-download",
            headers: { "x-user-id": "u1" },
            payload: { ref: "sessions/s1/attachments/../escape" },
        });

        expect(res.statusCode).toBe(400);
    });

    it("returns 404 for a non-owner of the session", async () => {
        seedSession("s1", "u1");
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-download",
            headers: { "x-user-id": "u2" },
            payload: { ref: "sessions/s1/attachments/abc.enc" },
        });

        expect(res.statusCode).toBe(404);
    });

    it("returns 401 when unauthenticated", async () => {
        seedSession("s1", "u1");
        app = await createApp();

        const res = await app.inject({
            method: "POST",
            url: "/v1/sessions/s1/attachments/request-download",
            payload: { ref: "sessions/s1/attachments/abc.enc" },
        });

        expect(res.statusCode).toBe(401);
    });
});

describe("attachmentRoutes — GET (download)", () => {
    let app: Fastify;
    beforeEach(() => { resetState(); });
    afterEach(async () => { if (app) await app.close(); });

    it("serves the encrypted blob to the session owner in local mode", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = true;
        state.uploads.set("sessions/s1/attachments/abc.enc", Buffer.from("payload"));
        app = await createApp();

        const res = await app.inject({
            method: "GET",
            url: "/v1/sessions/s1/attachments/abc.enc",
            headers: { "x-user-id": "u1" },
        });

        expect(res.statusCode).toBe(200);
        expect(res.headers["content-type"]).toContain("application/octet-stream");
        expect(res.rawPayload).toEqual(Buffer.from("payload"));
    });

    it("serves MP4 with a directly playable content type in local mode", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = true;
        state.uploads.set("sessions/s1/attachments/clip.mp4", Buffer.from("video-bytes"));
        app = await createApp();

        const res = await app.inject({
            method: "GET",
            url: "/v1/sessions/s1/attachments/clip.mp4",
            headers: { "x-user-id": "u1" },
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers["content-type"]).toContain("video/mp4");
    });

    it("redirects to a presigned GET URL in S3 mode for the session owner", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = false;
        app = await createApp();

        const res = await app.inject({
            method: "GET",
            url: "/v1/sessions/s1/attachments/abc.enc",
            headers: { "x-user-id": "u1" },
        });

        expect(res.statusCode).toBe(302);
        expect(res.headers.location).toBe("https://s3.test/get-url");
    });

    it("returns 404 for non-owner", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = true;
        state.uploads.set("sessions/s1/attachments/abc.enc", Buffer.from("payload"));
        app = await createApp();

        const res = await app.inject({
            method: "GET",
            url: "/v1/sessions/s1/attachments/abc.enc",
            headers: { "x-user-id": "u2" },
        });
        expect(res.statusCode).toBe(404);
    });

    it("rejects path traversal", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = true;
        app = await createApp();

        const res = await app.inject({
            method: "GET",
            url: "/v1/sessions/s1/attachments/..evil",
            headers: { "x-user-id": "u1" },
        });
        expect(res.statusCode).toBe(404);
    });

    it("returns 404 when the attachment file is missing in local mode", async () => {
        seedSession("s1", "u1");
        state.useLocalStorage = true;
        app = await createApp();

        const res = await app.inject({
            method: "GET",
            url: "/v1/sessions/s1/attachments/missing.enc",
            headers: { "x-user-id": "u1" },
        });
        expect(res.statusCode).toBe(404);
    });
});


describe("attachmentRoutes — retain inherited attachments", () => {
    let app: Fastify;
    const source = { sourceSessionId: "source", ref: "sessions/source/attachments/original.enc" };
    const request = (attachments = [source], userId = "owner", target = "target") => ({
        method: "POST" as const, url: `/v1/sessions/${target}/attachments/retain`,
        headers: { "x-user-id": userId }, payload: { attachments },
    });
    beforeEach(() => {
        resetState(); vi.clearAllMocks();
        seedSession("source", "owner"); seedSession("target", "owner");
        state.uploads.set(source.ref, Buffer.from("opaque authenticated encrypted bytes"));
    });
    afterEach(async () => { if (app) await app.close(); });

    it("retains a destination-owned byte copy that remains readable after the original is deleted", async () => {
        app = await createApp();
        const result = await app.inject(request());
        const retainedRef = retainedAttachmentRef("target", source.sourceSessionId, source.ref);
        expect(result.statusCode).toBe(200);
        expect(result.json()).toEqual({ attachments: [{ ...source, retainedRef }] });
        const originalBytes = state.uploads.get(source.ref)!;
        expect(state.uploads.get(retainedRef)).toEqual(originalBytes);
        expect(state.uploads.get(retainedRef)).not.toBe(originalBytes);
        state.sessions = state.sessions.filter(session => session.id !== "source");
        state.uploads.delete(source.ref);
        const download = await app.inject({ method: "GET", url: `/v1/sessions/target/attachments/${retainedRef.split("/").at(-1)}`,
            headers: { "x-user-id": "owner" } });
        expect(download.statusCode).toBe(200);
        expect(download.rawPayload).toEqual(originalBytes);
        const denied = await app.inject({ method: "GET", url: `/v1/sessions/target/attachments/${retainedRef.split("/").at(-1)}`,
            headers: { "x-user-id": "another-account" } });
        expect(denied.statusCode).toBe(404);
    });

    it("uses a stable ref and leaves retained bytes unchanged on retry", async () => {
        app = await createApp();
        const first = await app.inject(request());
        const retainedRef = first.json().attachments[0].retainedRef;
        const bytes = state.uploads.get(retainedRef);
        state.uploads.set(source.ref, Buffer.from("later source replacement"));
        const second = await app.inject(request());
        expect(second.statusCode).toBe(200);
        expect(second.json()).toEqual(first.json());
        expect(state.uploads.get(retainedRef)).toEqual(bytes);
        expect(retainedRef).toMatch(/^sessions\/target\/attachments\/retained-[a-f0-9]{64}$/);
    });

    it("confirms an existing target-owned copy after source deletion without reading the source", async () => {
        app = await createApp();
        const first = await app.inject(request());
        state.sessions = state.sessions.filter(session => session.id !== "source"); state.uploads.delete(source.ref);
        filesMock.copyRetainedAttachment.mockClear();
        const retry = await app.inject(request());
        expect(retry.statusCode).toBe(200);
        expect(retry.json()).toEqual(first.json());
        expect(filesMock.copyRetainedAttachment).not.toHaveBeenCalled();
    });

    it.each(["target", "source"])("checks ownership of %s before any copy", async id => {
        state.sessions.find(session => session.id === id)!.accountId = "another-account";
        app = await createApp();
        expect((await app.inject(request())).statusCode).toBe(404);
        expect(filesMock.copyRetainedAttachment).not.toHaveBeenCalled();
    });

    it("authorizes every source before starting a batch", async () => {
        seedSession("foreign", "another-account");
        app = await createApp();
        const result = await app.inject(request([source, { sourceSessionId: "foreign", ref: "sessions/foreign/attachments/image.enc" }]));
        expect(result.statusCode).toBe(404);
        expect(filesMock.copyRetainedAttachment).not.toHaveBeenCalled();
    });

    it.each([
        "sessions/another/attachments/image.enc", "sessions/source/attachments/../secret", "sessions/source/attachments/nested/image.enc",
        "sessions/source/attachments/..evil", "sessions/source/attachments/%2e%2e", "https://example.test/image.enc",
    ])("rejects unsafe ref %s before copying any item", async ref => {
        app = await createApp();
        expect((await app.inject(request([source, { sourceSessionId: "source", ref }]))).statusCode).toBe(400);
        expect(filesMock.copyRetainedAttachment).not.toHaveBeenCalled();
    });

    it("rejects unauthenticated requests and unbounded batches", async () => {
        app = await createApp();
        const noAuth = request(); delete (noAuth as any).headers;
        expect((await app.inject(noAuth)).statusCode).toBe(401);
        expect((await app.inject(request(Array.from({ length: 101 }, () => source)))).statusCode).toBe(400);
        expect(filesMock.copyRetainedAttachment).not.toHaveBeenCalled();
    });

    it("does not acknowledge a missing source blob", async () => {
        state.uploads.clear(); app = await createApp();
        const result = await app.inject(request());
        expect(result.statusCode).toBe(404);
        expect(result.json()).toEqual({ error: "Attachment not found" });
    });

    it("keeps storage diagnostics private and never acknowledges a failed copy", async () => {
        app = await createApp();
        filesMock.copyRetainedAttachment.mockRejectedValueOnce(new Error("private storage URL and credentials"));
        const result = await app.inject(request());
        expect(result.statusCode).toBe(503);
        expect(result.json()).toEqual({ error: "Attachment retention failed" });
    });

    it("does not acknowledge a target deleted during copy", async () => {
        app = await createApp();
        filesMock.copyRetainedAttachment.mockImplementationOnce(async () => { state.sessions = state.sessions.filter(session => session.id !== "target"); });
        expect((await app.inject(request())).statusCode).toBe(404);
    });

    it("blocks attempts to overwrite a retained copy through local PUT", async () => {
        app = await createApp();
        const result = await app.inject({ method: "PUT", url: "/v1/sessions/target/attachments/retained-test",
            headers: { "x-user-id": "owner", "content-type": "application/octet-stream" }, payload: Buffer.from("replacement") });
        expect(result.statusCode).toBe(404);
        expect(filesMock.putLocalFile).not.toHaveBeenCalled();
    });

    it("checks and copies multi-attachment batches with bounded concurrency", async () => {
        app = await createApp();
        const batch = Array.from({ length: 12 }, (_, i) => {
            const ref = `sessions/source/attachments/file-${i}.enc`;
            state.uploads.set(ref, Buffer.from(`bytes-${i}`));
            return { sourceSessionId: "source", ref };
        });
        let activeExists = 0;
        let maxExists = 0;
        let activeCopy = 0;
        let maxCopy = 0;
        const origExists = filesMock.retainedAttachmentExists.getMockImplementation()!;
        const origCopy = filesMock.copyRetainedAttachment.getMockImplementation()!;
        filesMock.retainedAttachmentExists.mockImplementation(async (ref: string) => {
            activeExists++;
            maxExists = Math.max(maxExists, activeExists);
            await new Promise(resolve => setTimeout(resolve, 10));
            activeExists--;
            return origExists(ref);
        });
        filesMock.copyRetainedAttachment.mockImplementation(async (src: string, dst: string) => {
            activeCopy++;
            maxCopy = Math.max(maxCopy, activeCopy);
            await new Promise(resolve => setTimeout(resolve, 10));
            activeCopy--;
            return origCopy(src, dst);
        });
        const result = await app.inject(request(batch));
        expect(result.statusCode).toBe(200);
        expect(result.json().attachments).toHaveLength(12);
        expect(maxExists).toBeGreaterThan(1);
        expect(maxExists).toBeLessThanOrEqual(10);
        expect(maxCopy).toBeGreaterThan(1);
        expect(maxCopy).toBeLessThanOrEqual(8);
    });

    it("returns already-retained entries on 404 when a deleted source has partially retained items and deduplicates copies", async () => {
        app = await createApp();
        const retainedFirst = retainedAttachmentRef("target", source.sourceSessionId, source.ref);
        const missing = { sourceSessionId: "source", ref: "sessions/source/attachments/missing.enc" };
        // First retain source.ref, then delete source session so missing.ref cannot be copied.
        expect((await app.inject(request([source, source]))).statusCode).toBe(200);
        expect(filesMock.copyRetainedAttachment).toHaveBeenCalledTimes(1);
        state.sessions = state.sessions.filter(session => session.id !== "source");
        state.uploads.delete(source.ref);
        const partial = await app.inject(request([source, missing]));
        expect(partial.statusCode).toBe(404);
        expect(partial.json()).toEqual({
            error: "Session not found",
            retained: [{ ...source, retainedRef: retainedFirst }],
        });
    });

    it("copies available attachments and returns per-item retained receipts on 404 when a live source has missing files", async () => {
        app = await createApp();
        const availableRef = "sessions/source/attachments/available.enc";
        const missingRef = "sessions/source/attachments/missing-file.enc";
        state.uploads.set(availableRef, Buffer.from("available-bytes"));
        const available = { sourceSessionId: "source", ref: availableRef };
        const missing = { sourceSessionId: "source", ref: missingRef };
        const expectedRetainedRef = retainedAttachmentRef("target", "source", availableRef);

        const response = await app.inject(request([available, missing]));
        expect(response.statusCode).toBe(404);
        expect(response.json()).toEqual({
            error: "Attachment not found",
            retained: [{ ...available, retainedRef: expectedRetainedRef }],
        });
        expect(state.uploads.get(expectedRetainedRef)).toEqual(Buffer.from("available-bytes"));
    });
});
