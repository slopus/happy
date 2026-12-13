import { beforeEach, describe, expect, it, vi } from 'vitest';

const { readChunk, read, externalRead, list, externalList } = vi.hoisted(() => ({
    readChunk: vi.fn(),
    read: vi.fn(),
    externalRead: vi.fn(),
    list: vi.fn(),
    externalList: vi.fn(),
}));
vi.mock('@/sync/sessionFileRpc', () => ({
    sessionReadFileChunk: readChunk,
}));
vi.mock('@/sync/ops', () => ({
    sessionReadFile: externalRead,
    sessionWorkspaceReadFile: read,
    sessionWorkspaceListDirectory: list,
    sessionListDirectory: externalList,
    sessionWorkspaceWriteFile: vi.fn(),
}));
vi.mock('@/text', () => ({ t: (key: string, params?: { path: string }) => `${key}${params ? ':' + params.path : ''}` }));

import { readWorkspaceText } from './fileIO';

function mockBinaryChunks(source: Uint8Array, revision = 'rev-1') {
    readChunk.mockImplementation(async (_sessionId: string, req: { offset: number; length: number; maxBytes?: number }) => {
        if (req.maxBytes !== undefined && source.byteLength > req.maxBytes) {
            return { success: false, error: 'File exceeds size limit' };
        }
        return {
            success: true,
            bytes: source.subarray(req.offset, req.offset + req.length),
            offset: req.offset,
            totalSize: source.byteLength,
            revision,
        };
    });
}

beforeEach(() => {
    readChunk.mockReset();
    read.mockReset();
    externalRead.mockReset();
    list.mockReset();
    externalList.mockReset();
});

describe('workspace file reads', () => {
    it.each([
        ['画面-0000.jpg', 'image/jpeg'], ['PHOTO.JPEG', 'image/jpeg'], ['透明.png', 'image/png'],
        ['animated.gif', 'image/gif'], ['image.webp', 'image/webp'], ['image.avif', 'image/avif'],
    ])('opens %s as original image bytes via zero-Base64 binary chunked read', async (name, mime) => {
        const bytes = Uint8Array.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70]);
        mockBinaryChunks(bytes);
        const result = await readWorkspaceText('session', '/project/' + name);
        expect(result).toMatchObject({ content: '', media: { bytes, mime } });
        expect(result.hash).toBe(Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex'));
        expect(readChunk).toHaveBeenCalledWith('session', expect.objectContaining({
            path: '/project/' + name,
            scopeRoot: '.',
            offset: 0,
            length: 256 * 1024,
            maxBytes: 10 * 1024 * 1024,
            binary: true,
        }));
        expect(externalRead).not.toHaveBeenCalled();
    });

    it('reads a 1.5 MB text file (like pnpm-lock.yaml) smoothly in 256 KB binary chunks without single-frame blowup', async () => {
        const lockContent = 'lockfileVersion: 9.0\n' + 'x'.repeat(1536 * 1024 - 21);
        const lockBytes = new TextEncoder().encode(lockContent);
        mockBinaryChunks(lockBytes);
        const result = await readWorkspaceText('session', '/project/pnpm-lock.yaml', false, { root: '/project' });
        expect(result.content).toBe(lockContent);
        expect(readChunk).toHaveBeenCalledTimes(6);
        expect(readChunk.mock.calls.every(([, req]) => req.scopeRoot === '/project' && req.binary === true && req.length === 256 * 1024)).toBe(true);
    });

    it('reads a large external image without workspace scopeRoot and enforces the 10 MB image cap', async () => {
        const bytes = new Uint8Array(2 * 1024 * 1024 + 1);
        mockBinaryChunks(bytes);
        const result = await readWorkspaceText('session', '/skills/画面.jpg', true);
        expect(result.media?.bytes?.byteLength).toBe(bytes.length);
        expect(readChunk).toHaveBeenCalledTimes(9);
        expect(readChunk.mock.calls[0]?.[1]?.scopeRoot).toBeUndefined();
        expect(read).not.toHaveBeenCalled();

        readChunk.mockResolvedValueOnce({ success: false, error: 'File exceeds size limit' });
        await expect(readWorkspaceText('session', '/skills/画面.jpg', true)).rejects.toThrow('fileWorkspace.tooLarge');
    });

    it.each(['data.bin', 'data.constructor', 'data.__proto__'])('retains the text size limit and binary guard for %s', async name => {
        readChunk.mockResolvedValueOnce({ success: false, error: 'File exceeds size limit' });
        await expect(readWorkspaceText('session', '/project/large.txt')).rejects.toThrow('fileWorkspace.tooLarge');
        mockBinaryChunks(Uint8Array.from([65, 0, 66]));
        await expect(readWorkspaceText('session', '/project/' + name)).rejects.toThrow('fileWorkspace.binary');
    });

    it('decodes an empty or UTF-8 file and computes the content baseline', async () => {
        mockBinaryChunks(new Uint8Array(0));
        expect(await readWorkspaceText('session', '/project/empty.md')).toEqual({
            content: '', hash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        });
        mockBinaryChunks(new TextEncoder().encode('你好'));
        expect((await readWorkspaceText('session', '/project/doc.md')).content).toBe('你好');
    });

    it('explains the exact attempted path when a relative reference resolves to a missing file', async () => {
        readChunk.mockResolvedValue({ success: false, error: "ENOENT: no such file or directory, realpath '/project/paws/operations/doc.md'" });
        await expect(readWorkspaceText('session', '/project/paws/operations/doc.md'))
            .rejects.toThrow('fileWorkspace.fileNotFound:/project/paws/operations/doc.md');
    });

    it('reports a bounded read timeout with a retry instruction', async () => {
        readChunk.mockRejectedValue(Object.assign(new Error('RPC call timed out'), { name: 'TimeoutError' }));
        await expect(readWorkspaceText('session', '/project/doc.md')).rejects.toThrow('fileWorkspace.readTimeout');
    });

    it('preserves permission errors without treating them as a missing file', async () => {
        readChunk.mockResolvedValue({ success: false, error: 'Access denied: symlink outside workspace' });
        await expect(readWorkspaceText('session', '/project/doc.md')).rejects.toThrow('Access denied: symlink outside workspace');
        expect(readChunk).toHaveBeenCalledTimes(1);
        expect(list).not.toHaveBeenCalled();
        expect(externalList).not.toHaveBeenCalled();
    });

    it('opens a project directory with the scoped listing RPC for both new and legacy non-file errors', async () => {
        const entries = [{ name: '中文 文档.md', type: 'file' }, { name: '截图', type: 'directory' }];
        readChunk.mockResolvedValueOnce({ success: false, error: 'Not a regular file' });
        list.mockResolvedValueOnce({ success: true, entries });
        expect(await readWorkspaceText('session', '/project/参考拆解')).toEqual({ content: '', hash: '', directory: entries });
        expect(list).toHaveBeenCalledExactlyOnceWith('session', '/project/参考拆解');
        expect(externalList).not.toHaveBeenCalled();

        // Older worker returning 'Invalid file range' on directories also falls back to scoped listing
        readChunk.mockResolvedValueOnce({ success: false, error: 'Invalid file range' });
        list.mockResolvedValueOnce({ success: true, entries });
        expect(await readWorkspaceText('session', '/project/参考拆解')).toEqual({ content: '', hash: '', directory: entries });
    });

    it('opens external directory links on an already running CLI, including empty folders', async () => {
        readChunk.mockResolvedValue({ success: false, error: 'EISDIR: illegal operation on a directory, read' });
        externalList.mockResolvedValue({ success: true, entries: [] });
        expect(await readWorkspaceText('session', '/skills/参考拆解', true)).toEqual({ content: '', hash: '', directory: [] });
        expect(externalList).toHaveBeenCalledExactlyOnceWith('session', '/skills/参考拆解');
        expect(list).not.toHaveBeenCalled();
    });

    it('keeps directory access failures visible and never retries with a broader scope', async () => {
        readChunk.mockResolvedValue({ success: false, error: 'Not a regular file' });
        list.mockResolvedValue({ success: false, error: 'Access denied: symlink outside workspace' });
        await expect(readWorkspaceText('session', '/project/folder')).rejects.toThrow('Access denied: symlink outside workspace');
        expect(externalList).not.toHaveBeenCalled();
    });

    it('falls back to legacy single-shot read RPCs when an ancient CLI lacks readFileChunk', async () => {
        readChunk.mockResolvedValueOnce({ success: false, error: 'Method not found' });
        externalRead.mockResolvedValueOnce({ success: true, content: Buffer.from('# Skill').toString('base64') });
        expect((await readWorkspaceText('session', '/skills/SKILL.md', true)).content).toBe('# Skill');
        expect(externalRead).toHaveBeenCalledWith('session', '/skills/SKILL.md');
        expect(read).not.toHaveBeenCalled();
    });
});
