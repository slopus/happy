import { afterEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { copyObject, statObject } = vi.hoisted(() => ({
    copyObject: vi.fn(async () => undefined),
    statObject: vi.fn(async (_bucket: string, _path: string) => { throw Object.assign(new Error('missing'), { code: 'NoSuchKey' }); }),
}));

vi.mock("minio", () => ({
    Client: class Client {
        copyObject = copyObject;
        statObject = statObject;
    },
}));

const originalEnv = { ...process.env };

async function importFilesWithEnv(env: NodeJS.ProcessEnv) {
    vi.resetModules();
    process.env = { ...originalEnv, ...env };
    return import("./files");
}

describe("getPublicUrl", () => {
    afterEach(() => {
        process.env = { ...originalEnv };
        vi.resetModules();
    });

    it("returns a server /files URL for public objects when S3 storage is private", async () => {
        const { getPublicUrl } = await importFilesWithEnv({
            S3_HOST: "oss-cn-hangzhou.aliyuncs.com",
            S3_ACCESS_KEY: "access",
            S3_SECRET_KEY: "secret",
            S3_BUCKET: "happy-attachments-jacky",
            S3_PUBLIC_URL: "https://happy-attachments-jacky.oss-cn-hangzhou.aliyuncs.com",
        });

        expect(getPublicUrl("public/users/u1/avatars/avatar.jpg", "https://happy.test")).toBe(
            "https://happy.test/files/public/users/u1/avatars/avatar.jpg",
        );
    });

    it("uses the object-store server-side copy primitive without downloading bytes", async () => {
        const { copyFile } = await importFilesWithEnv({
            S3_HOST: "oss-cn-hangzhou.aliyuncs.com",
            S3_ACCESS_KEY: "access",
            S3_SECRET_KEY: "secret",
            S3_BUCKET: "happy-attachments-jacky",
            S3_PUBLIC_URL: "https://happy-attachments-jacky.oss-cn-hangzhou.aliyuncs.com",
        });

        await copyFile("private/session-shares/share/active/cover", "private/session-shares/share/pending/cover");

        expect(copyObject).toHaveBeenCalledWith(
            "happy-attachments-jacky",
            "private/session-shares/share/pending/cover",
            "/happy-attachments-jacky/private/session-shares/share/active/cover",
        );
    });
});

describe('copyRetainedAttachment', () => {
    let directory: string | undefined;
    afterEach(async () => {
        if (directory) await fs.rm(directory, { recursive: true, force: true });
        directory = undefined; process.env = { ...originalEnv }; vi.resetModules(); vi.clearAllMocks();
    });
    const paths = { source: 'sessions/source/attachments/image.enc', destination: 'sessions/target/attachments/retained-copy' };
    async function setup(s3 = false) {
        directory = await fs.mkdtemp(join(tmpdir(), 'paws-retained-attachment-'));
        return importFilesWithEnv({ DATA_DIR: directory, S3_HOST: s3 ? 's3.test' : '', S3_BUCKET: 'attachments',
            S3_ACCESS_KEY: 'test-access', S3_SECRET_KEY: 'test-secret' });
    }
    it('publishes independent byte-identical local files and preserves them after source cleanup', async () => {
        const files = await setup(); const bytes = Buffer.from('opaque ciphertext');
        await files.putLocalFile(paths.source, bytes);
        await files.copyRetainedAttachment(paths.source, paths.destination);
        await files.deleteSessionAttachments('source');
        expect(files.readLocalFile(paths.source)).toBeNull();
        expect(files.readLocalFile(paths.destination)).toEqual(bytes);
        expect(await fs.readdir(join(files.getLocalFilesDir(), 'sessions/target/attachments'))).toEqual(['retained-copy']);
    });
    it('does not overwrite a published copy on retry or require the source to still exist', async () => {
        const files = await setup();
        await files.putLocalFile(paths.source, Buffer.from('original'));
        await files.copyRetainedAttachment(paths.source, paths.destination);
        await files.deleteSessionAttachments('source');
        await files.copyRetainedAttachment(paths.source, paths.destination);
        expect(files.readLocalFile(paths.destination)?.toString()).toBe('original');
    });
    it('does not publish a partial local copy when the source is missing', async () => {
        const files = await setup();
        await expect(files.copyRetainedAttachment(paths.source, paths.destination)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await files.retainedAttachmentExists(paths.destination)).toBe(false);
        expect(await fs.readdir(join(files.getLocalFilesDir(), 'sessions/target/attachments'))).toEqual([]);
    });
    it('copies mixed-storage local attachments locally even when S3 is configured', async () => {
        const files = await setup(true);
        await files.putLocalFile(paths.source, Buffer.from('local fallback'));
        await files.copyRetainedAttachment(paths.source, paths.destination);
        expect(files.readLocalFile(paths.destination)?.toString()).toBe('local fallback');
        expect(copyObject).not.toHaveBeenCalled();
    });
    it('uses the S3 copy primitive for remote bytes without downloading them', async () => {
        const files = await setup(true);
        await files.copyRetainedAttachment(paths.source, paths.destination);
        expect(copyObject).toHaveBeenCalledWith('attachments', paths.destination, `/attachments/${paths.source}`);
    });
    it('fails closed on object-store errors instead of treating them as absence', async () => {
        const files = await setup(true);
        statObject.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'AccessDenied' }));
        await expect(files.copyRetainedAttachment(paths.source, paths.destination)).rejects.toMatchObject({ code: 'AccessDenied' });
        expect(copyObject).not.toHaveBeenCalled();
    });
});
