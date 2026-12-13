import axios from 'axios';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiMachineClient } from '@/api/apiMachine';
import { encodeBase64, encrypt } from '@/api/encryption';
import type { Metadata } from '@/api/types';
import { PORTABLE_CONTEXT_DIRECTORY_NAME, PortableContextStore } from '@/continuation/portableContextStore';
import {
    buildFrozenParentArchive,
    buildPortableItemsFromDecryptedRows,
    mountFrozenArchiveToChild,
} from './portableHistory';

vi.mock('axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const tempDirs: string[] = [];
const stores: PortableContextStore[] = [];

afterEach(async () => {
    for (const store of stores.splice(0)) await store.dispose();
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
});

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const enc = (key: Uint8Array, value: unknown) => ({
    t: 'encrypted',
    c: encodeBase64(encrypt(key, 'legacy', value)),
});

describe('delegated frozen parent history & deterministic map mounting', () => {
    it('projects user messages, screenshots, structured tool calls, missing results, and excludes private reasoning/sidechains', () => {
        const items = buildPortableItemsFromDecryptedRows('parent-1', [
            { seq: 1, content: { role: 'user', content: { type: 'text', text: 'Build phase 1' } } },
            {
                seq: 2,
                content: {
                    role: 'session',
                    content: {
                        type: 'session',
                        data: {
                            id: 'f1',
                            time: 2,
                            role: 'user',
                            ev: {
                                t: 'file',
                                ref: 'sessions/parent-1/attachments/screen-1.png',
                                name: 'screen-1.png',
                                size: 4200,
                                kind: 'image',
                                mimeType: 'image/png',
                                encrypted: true,
                            },
                        },
                    },
                },
            },
            {
                seq: 3,
                content: {
                    role: 'session',
                    content: {
                        type: 'session',
                        data: {
                            id: 'r1',
                            time: 3,
                            role: 'agent',
                            ev: { t: 'tool-call-start', call: 'priv-1', name: 'GeminiReasoning', args: { secret: true } },
                        },
                    },
                },
            },
            {
                seq: 4,
                content: {
                    role: 'session',
                    content: {
                        type: 'session',
                        data: {
                            id: 'r2',
                            time: 4,
                            role: 'agent',
                            ev: { t: 'tool-call-end', call: 'priv-1', output: 'private thought' },
                        },
                    },
                },
            },
            {
                seq: 5,
                content: {
                    role: 'session',
                    content: {
                        type: 'session',
                        data: {
                            id: 't1',
                            time: 5,
                            role: 'agent',
                            ev: { t: 'tool-call-start', call: 'call-1', name: 'edit_file', args: { Path: '/repo/src/a.ts' } },
                        },
                    },
                },
            },
            {
                seq: 6,
                content: {
                    role: 'session',
                    content: {
                        type: 'session',
                        data: {
                            id: 't2',
                            time: 6,
                            role: 'agent',
                            ev: { t: 'tool-call-end', call: 'call-1', status: 'completed' },
                        },
                    },
                },
            },
            {
                seq: 7,
                content: {
                    role: 'session',
                    content: {
                        type: 'session',
                        data: {
                            id: 's1',
                            time: 7,
                            role: 'agent',
                            subagent: 'sub-1',
                            ev: { t: 'text', text: 'sidechain noise' },
                        },
                    },
                },
            },
        ]);

        expect(items.map(i => i.id)).toEqual(['parent-1/1/0', 'parent-1/2/0', 'parent-1/5/0', 'parent-1/6/0']);
        expect(items[1].attachments?.[0]).toMatchObject({
            id: 'parent-1/2/0/attachment',
            name: 'screen-1.png',
            kind: 'image',
        });
        expect(items[3].nativeResultMissing).toBe(true);
        expect(JSON.stringify(items)).not.toContain('private thought');
        expect(JSON.stringify(items)).not.toContain('sidechain noise');
    });

    it('merges inherited prefix with explicit & legacy parent-retained attachments, rewrites storage to child ownership, preserves original blobKeys, and passes live child thread_read', async () => {
        const happyHome = mkdtempSync(join(tmpdir(), 'paws-home-'));
        tempDirs.push(happyHome);
        const parentKey = new Uint8Array(32).fill(7);
        const childKey = new Uint8Array(32).fill(9);
        const ancestorKey = new Uint8Array(32).fill(3);
        const serverUrl = 'https://relay.test';

        const parentExplicitStorageRef = `sessions/parent-session/attachments/retained-${sha256('ancestor\0sessions/ancestor/attachments/mockup.png')}`;
        const legacyParentCopyRef = `sessions/parent-session/attachments/retained-${sha256('ancestor\0sessions/ancestor/attachments/legacy.png')}`;

        // Seed parent's inherited prefix archive with BOTH an explicit parent-owned storage attachment AND a legacy manifest-only ancestor attachment.
        const ancestorArchive = {
            snapshot: {
                version: 1 as const,
                id: '11111111-1111-4111-8111-111111111111',
                rootSessionId: 'ancestor',
                sourceSessionId: 'ancestor',
                heads: [{ sessionId: 'ancestor', afterSeq: 0, throughSeq: 5 }],
                items: [
                    {
                        id: 'ancestor/2/0',
                        sourceSessionId: 'ancestor',
                        seq: 2,
                        role: 'tool' as const,
                        text: 'Historical attachment: mockup.png\nUse thread_attachment with attachmentId ancestor/2/0/attachment to read the original.',
                        attachments: [{
                            id: 'ancestor/2/0/attachment',
                            sourceSessionId: 'ancestor',
                            ref: 'sessions/ancestor/attachments/mockup.png',
                            storage: { sessionId: 'parent-session', ref: parentExplicitStorageRef },
                            name: 'mockup.png',
                            size: 1024,
                            kind: 'image' as const,
                            mimeType: 'image/png',
                            encrypted: true,
                        }],
                    },
                    {
                        id: 'ancestor/3/0',
                        sourceSessionId: 'ancestor',
                        seq: 3,
                        role: 'tool' as const,
                        text: 'Historical attachment: legacy.png\nUse thread_attachment with attachmentId ancestor/3/0/attachment to read the original.',
                        attachments: [{
                            id: 'ancestor/3/0/attachment',
                            sourceSessionId: 'ancestor',
                            ref: 'sessions/ancestor/attachments/legacy.png',
                            name: 'legacy.png',
                            size: 512,
                            kind: 'image' as const,
                            mimeType: 'image/png',
                            encrypted: true,
                        }],
                    },
                ],
            },
            blobKeys: { ancestor: encodeBase64(ancestorKey) },
        };
        const rawAncestor = JSON.stringify(ancestorArchive);
        const ancestorSha = sha256(rawAncestor);

        const parentStore = new PortableContextStore({
            directory: join(happyHome, PORTABLE_CONTEXT_DIRECTORY_NAME),
            sessionId: 'parent-session',
            serverUrl,
            token: 'token',
            encryptionKey: parentKey,
            descriptor: () => undefined,
        });
        stores.push(parentStore);
        await parentStore.initialize();
        await parentStore.upload({ action: 'append', snapshotId: ancestorArchive.snapshot.id, index: 0, chunk: rawAncestor });
        const committedParent = await parentStore.upload({
            action: 'commit',
            snapshotId: ancestorArchive.snapshot.id,
            chunks: 1,
            sha256: ancestorSha,
        });

        vi.mocked(axios.get).mockResolvedValueOnce({
            data: {
                messages: [
                    { seq: 1, content: enc(parentKey, { role: 'user', content: { type: 'text', text: 'Keep existing Tab shortcut untouched.' } }) },
                    { seq: 2, content: enc(parentKey, { role: 'session', content: { type: 'session', data: { id: 'm2', time: 2, role: 'agent', ev: { t: 'text', text: '## Final Plan\nImplement Phase 1 cleanly.' } } } }) },
                ],
                hasMore: false,
            },
        });

        const prepared = await buildFrozenParentArchive({
            happyHomeDir: happyHome,
            serverUrl,
            token: 'token',
            parentId: 'parent-session',
            parentMetadata: {
                path: '/repo',
                flavor: 'antigravity',
                machineId: 'machine-1',
                portableContext: committedParent.descriptor,
            } as Metadata,
            encryptionKey: parentKey,
            encryptionVariant: 'legacy',
            pinnedItemIds: ['parent-session/1/0'],
        });

        expect(prepared.summary.itemCount).toBe(4);
        expect(prepared.summary.attachmentCount).toBe(2);
        expect(prepared.previewText).toContain('mockup.png');
        expect(prepared.previewText).toContain('legacy.png');

        // Mock retain endpoint: primary legacy ancestor ref returns 404 (ancestor deleted),
        // so mounter falls back to parent's implicit retained copy and rewrites BOTH attachments to child storage!
        vi.mocked(axios.post).mockImplementation(async (url: string, body: unknown) => {
            expect(url).toBe(`${serverUrl}/v1/sessions/child-session/attachments/retain`);
            const req = body as { attachments: Array<{ sourceSessionId: string; ref: string }> };
            if (req.attachments.some(a => a.sourceSessionId === 'ancestor' && a.ref === 'sessions/ancestor/attachments/legacy.png')) {
                return { status: 404, data: { error: 'Session not found' } };
            }
            return {
                status: 200,
                data: {
                    attachments: req.attachments.map(a => ({
                        sourceSessionId: a.sourceSessionId,
                        ref: a.ref,
                        retainedRef: `sessions/child-session/attachments/retained-${sha256(`${a.sourceSessionId}\0${a.ref}`)}`,
                    })),
                },
            };
        });

        const childStore = new PortableContextStore({
            directory: join(happyHome, PORTABLE_CONTEXT_DIRECTORY_NAME),
            sessionId: 'child-session',
            serverUrl,
            token: 'token',
            encryptionKey: childKey,
            descriptor: () => undefined,
        });
        stores.push(childStore);
        await childStore.initialize();

        const callSessionRpc = vi.fn(async (_id: string, _enc: unknown, method: string, body: unknown) => {
            if (method === 'portable-context-upload') return childStore.upload(body);
            if (method === 'portable-context-verify') {
                const req = body as { snapshotId: string; sha256: string };
                const probe = await childStore.read({ limit: 1 });
                const parsed = JSON.parse(probe.content[0].type === 'text' ? probe.content[0].text : '{}') as { snapshotId: string; total: number };
                return { verified: true as const, snapshotId: parsed.snapshotId, sha256: req.sha256, total: parsed.total };
            }
            throw new Error(`Unexpected RPC ${method}`);
        }) as unknown as ApiMachineClient['callSessionRpc'];

        const mounted = await mountFrozenArchiveToChild({
            serverUrl,
            token: 'token',
            parentId: 'parent-session',
            childId: 'child-session',
            childPid: 555,
            childMetadata: {
                path: '/repo--paws-1234',
                flavor: 'codex',
                machineId: 'machine-1',
                hostPid: 555,
                portableContextProtocol: 1,
                portableContextAttachmentStorage: { version: 1, hostPid: 555 },
                portableContextCompression: { gzip: true, hostPid: 555 },
            } as Metadata,
            childEncryption: { encryptionKey: childKey, encryptionVariant: 'legacy' },
            archive: prepared.archive,
            sha256: prepared.sha256,
            callSessionRpc,
        });

        expect(mounted.descriptor.id).toBe(prepared.summary.snapshotId);
        // Verify portable-context-verify received attachmentsRetained: true so child persists retained marker.
        expect(callSessionRpc).toHaveBeenCalledWith(
            'child-session',
            expect.anything(),
            'portable-context-verify',
            expect.objectContaining({ snapshotId: prepared.summary.snapshotId, attachmentsRetained: true }),
            30_000,
        );
        // Verify child archive rewrote storage to child-session ownership while preserving ancestor sourceSessionId & blobKey.
        const exported = await childStore.exportPage({ textOffset: 0 });
        const persistedArchive = JSON.parse(exported.chunk) as typeof prepared.archive;
        expect(persistedArchive.blobKeys.ancestor).toBe(encodeBase64(ancestorKey));
        expect(persistedArchive.snapshot.items[0].attachments?.[0].sourceSessionId).toBe('ancestor');
        expect(persistedArchive.snapshot.items[0].attachments?.[0].storage).toEqual({
            sessionId: 'child-session',
            ref: `sessions/child-session/attachments/retained-${sha256(`parent-session\0${parentExplicitStorageRef}`)}`,
        });
        expect(persistedArchive.snapshot.items[1].attachments?.[0].storage).toEqual({
            sessionId: 'child-session',
            ref: `sessions/child-session/attachments/retained-${sha256(`parent-session\0${legacyParentCopyRef}`)}`,
        });
    });

    it('honors a local durable clear tombstone even before server metadata updates, and fails loudly when pagination exceeds page cap with hasMore=true', async () => {
        const happyHome = mkdtempSync(join(tmpdir(), 'paws-tombstone-'));
        tempDirs.push(happyHome);
        const parentKey = new Uint8Array(32).fill(11);
        const serverUrl = 'https://relay.test';

        const parentStore = new PortableContextStore({
            directory: join(happyHome, PORTABLE_CONTEXT_DIRECTORY_NAME),
            sessionId: 'parent-clear',
            serverUrl,
            token: 'token',
            encryptionKey: parentKey,
            descriptor: () => undefined,
        });
        stores.push(parentStore);
        await parentStore.initialize();
        await parentStore.revoke({ id: '99999999-9999-4999-8999-999999999999', afterSeq: 10 });

        vi.mocked(axios.get).mockResolvedValueOnce({
            data: {
                messages: [
                    { seq: 11, content: enc(parentKey, { role: 'user', content: { type: 'text', text: 'Post-clear message' } }) },
                ],
                hasMore: false,
            },
        });

        const frozen = await buildFrozenParentArchive({
            happyHomeDir: happyHome,
            serverUrl,
            token: 'token',
            parentId: 'parent-clear',
            parentMetadata: { path: '/repo', flavor: 'codex', machineId: 'm' } as Metadata,
            encryptionKey: parentKey,
            encryptionVariant: 'legacy',
        });
        expect(vi.mocked(axios.get).mock.calls[0][1]?.params).toEqual({ after_seq: 10, limit: 100 });
        expect(frozen.archive.snapshot.heads).toEqual([{ sessionId: 'parent-clear', afterSeq: 10, throughSeq: 11 }]);

        // Pagination cap with hasMore=true must fail explicitly rather than truncating silently.
        vi.mocked(axios.get).mockReset();
        vi.mocked(axios.get)
            .mockResolvedValueOnce({ data: { messages: [{ seq: 1, content: enc(parentKey, { role: 'user', content: { type: 'text', text: 'p1' } }) }], hasMore: true } })
            .mockResolvedValueOnce({ data: { messages: [{ seq: 2, content: enc(parentKey, { role: 'user', content: { type: 'text', text: 'p2' } }) }], hasMore: true } });
        await expect(buildFrozenParentArchive({
            serverUrl,
            token: 'token',
            parentId: 'parent-huge',
            parentMetadata: { path: '/repo', flavor: 'codex', machineId: 'm' } as Metadata,
            encryptionKey: parentKey,
            encryptionVariant: 'legacy',
            maxPages: 2,
        })).rejects.toThrow(/exceeded 2 pages; refusing partial frozen snapshot/);
    });

    it('fails explicitly without silent downgrade when child lacks portableContextProtocol or fails thread_read verification', async () => {
        const archive = {
            snapshot: {
                version: 1 as const,
                id: '22222222-2222-4222-8222-222222222222',
                rootSessionId: 'p',
                sourceSessionId: 'p',
                heads: [{ sessionId: 'p', afterSeq: 0, throughSeq: 1 }],
                items: [{ id: 'p/1/0', sourceSessionId: 'p', seq: 1, role: 'user' as const, text: 'hello' }],
            },
            blobKeys: {},
        };
        const sha = sha256(JSON.stringify(archive));
        const rpc = vi.fn();

        await expect(mountFrozenArchiveToChild({
            serverUrl: 'https://relay.test',
            token: 'token',
            parentId: 'p',
            childId: 'child',
            childPid: 1,
            childMetadata: { path: '/repo', flavor: 'codex', machineId: 'm', hostPid: 1 } as Metadata,
            childEncryption: { encryptionKey: new Uint8Array(32).fill(1), encryptionVariant: 'legacy' },
            archive,
            sha256: sha,
            callSessionRpc: rpc as unknown as ApiMachineClient['callSessionRpc'],
        })).rejects.toThrow(/portableContextProtocol=1/);
        expect(rpc).not.toHaveBeenCalled();

        rpc.mockImplementation(async (_id, _enc, method) => {
            if (method === 'portable-context-upload') {
                return {
                    success: true,
                    descriptor: {
                        version: 1,
                        id: archive.snapshot.id,
                        sha256: sha,
                        rootSessionId: 'p',
                        sourceSessionId: 'p',
                        heads: archive.snapshot.heads,
                    },
                };
            }
            if (method === 'portable-context-verify') {
                return { verified: true, snapshotId: archive.snapshot.id, sha256: sha, total: 999 };
            }
            return {};
        });

        await expect(mountFrozenArchiveToChild({
            serverUrl: 'https://relay.test',
            token: 'token',
            parentId: 'p',
            childId: 'child',
            childPid: 1,
            childMetadata: { path: '/repo', flavor: 'codex', machineId: 'm', hostPid: 1, portableContextProtocol: 1 } as Metadata,
            childEncryption: { encryptionKey: new Uint8Array(32).fill(1), encryptionVariant: 'legacy' },
            archive,
            sha256: sha,
            callSessionRpc: rpc as unknown as ApiMachineClient['callSessionRpc'],
        })).rejects.toThrow(/failed live thread_read verification/);
    });

    it('extracts native CLI role=session envelopes (direct content.ev without content.data wrapper) and filters private reasoning', () => {
        const items = buildPortableItemsFromDecryptedRows('parent-cli', [
            {
                seq: 1,
                content: {
                    role: 'session',
                    content: { id: 'e1', time: 1, role: 'agent', ev: { t: 'text', text: 'Native CLI assistant response' } },
                    meta: { sentFrom: 'cli' },
                },
            },
            {
                seq: 2,
                content: {
                    role: 'session',
                    content: { id: 'e2', time: 2, role: 'agent', ev: { t: 'tool-call-start', call: 'priv-cli', name: 'CodexReasoning', args: {} } },
                    meta: { sentFrom: 'cli' },
                },
            },
            {
                seq: 3,
                content: {
                    role: 'session',
                    content: { id: 'e3', time: 3, role: 'agent', ev: { t: 'tool-call-end', call: 'priv-cli', output: 'secret reasoning' } },
                    meta: { sentFrom: 'cli' },
                },
            },
            {
                seq: 4,
                content: {
                    role: 'session',
                    content: { id: 'e4', time: 4, role: 'agent', ev: { t: 'tool-call-start', call: 'c1', name: 'read_file', args: { Path: '.gitignore' } } },
                    meta: { sentFrom: 'cli' },
                },
            },
            {
                seq: 5,
                content: {
                    role: 'session',
                    content: {
                        id: 'e5',
                        time: 5,
                        role: 'agent',
                        ev: { t: 'tool-call-end', call: 'c1', status: 'failed', output: 'node_modules/', exitCode: 1, error: { code: 'EACCES', summary: 'Permission denied' } },
                    },
                    meta: { sentFrom: 'cli' },
                },
            },
        ]);
        expect(items.map(item => item.id)).toEqual(['parent-cli/1/0', 'parent-cli/4/0', 'parent-cli/5/0']);
        expect(items[0].text).toBe('Native CLI assistant response');
        expect(items[2].text).toContain('Exit code: 1');
        expect(items[2].text).toContain('Failure:');
        expect(items[2].text).toContain('Permission denied');
        expect(JSON.stringify(items)).not.toContain('secret reasoning');
    });

    it('rejects non-monotonic or duplicate sequence numbers within a single page and batches legacy ancestor retention', async () => {
        const key = new Uint8Array(32).fill(5);
        vi.mocked(axios.get).mockResolvedValueOnce({
            data: {
                messages: [
                    { seq: 5, content: enc(key, { role: 'user', content: { type: 'text', text: 'first' } }) },
                    { seq: 3, content: enc(key, { role: 'user', content: { type: 'text', text: 'out-of-order' } }) },
                ],
                hasMore: false,
            },
        });
        await expect(buildFrozenParentArchive({
            serverUrl: 'https://relay.test',
            token: 'token',
            parentId: 'parent-bad-seq',
            parentMetadata: { path: '/repo', flavor: 'codex', machineId: 'm' } as Metadata,
            encryptionKey: key,
            encryptionVariant: 'legacy',
        })).rejects.toThrow(/non-monotonic sequence/);

        // Multiple legacy ancestor attachments from one deleted ancestor must be batched (1 primary + 1 fallback POST, not 1 per attachment).
        const legacyArchive = {
            snapshot: {
                version: 1 as const,
                id: '77777777-7777-4777-8777-777777777777',
                rootSessionId: 'old-ancestor',
                sourceSessionId: 'parent-x',
                heads: [
                    { sessionId: 'old-ancestor', afterSeq: 0, throughSeq: 3 },
                    { sessionId: 'parent-x', afterSeq: 0, throughSeq: 1 },
                ],
                items: [1, 2, 3].map(seq => ({
                    id: `old-ancestor/${seq}/0`,
                    sourceSessionId: 'old-ancestor',
                    seq,
                    role: 'tool' as const,
                    text: `Historical attachment: pic-${seq}.png`,
                    attachments: [{
                        id: `old-ancestor/${seq}/0/attachment`,
                        sourceSessionId: 'old-ancestor',
                        ref: `sessions/old-ancestor/attachments/pic-${seq}.png`,
                        name: `pic-${seq}.png`,
                        size: 128,
                        kind: 'image' as const,
                        mimeType: 'image/png',
                        encrypted: true,
                    }],
                })),
            },
            blobKeys: { 'old-ancestor': encodeBase64(key) },
        };
        const legacySha = sha256(JSON.stringify(legacyArchive));
        vi.mocked(axios.post).mockReset();
        vi.mocked(axios.post).mockImplementation(async (_url: string, body: unknown) => {
            const req = body as { attachments: Array<{ sourceSessionId: string; ref: string }> };
            if (req.attachments[0]?.sourceSessionId === 'old-ancestor') {
                return { status: 404, data: { error: 'Deleted ancestor' } };
            }
            return {
                status: 200,
                data: {
                    attachments: req.attachments.map(a => ({
                        sourceSessionId: a.sourceSessionId,
                        ref: a.ref,
                        retainedRef: `sessions/child-x/attachments/retained-${sha256(`${a.sourceSessionId}\0${a.ref}`)}`,
                    })),
                },
            };
        });
        const rpc = vi.fn(async (_id, _enc, method, body) => {
            if (method === 'portable-context-upload') {
                const payload = body as { action: string; sha256?: string };
                if (payload.action === 'append') return { success: true };
                return {
                    success: true,
                    descriptor: {
                        version: 1,
                        id: legacyArchive.snapshot.id,
                        sha256: payload.sha256!,
                        rootSessionId: legacyArchive.snapshot.rootSessionId,
                        sourceSessionId: legacyArchive.snapshot.sourceSessionId,
                        heads: legacyArchive.snapshot.heads,
                    },
                };
            }
            const req = body as { snapshotId: string; sha256: string };
            return { verified: true, snapshotId: req.snapshotId, sha256: req.sha256, total: 3 };
        }) as unknown as ApiMachineClient['callSessionRpc'];

        await mountFrozenArchiveToChild({
            serverUrl: 'https://relay.test',
            token: 'token',
            parentId: 'parent-x',
            childId: 'child-x',
            childPid: 9,
            childMetadata: {
                path: '/repo',
                flavor: 'codex',
                machineId: 'm',
                hostPid: 9,
                portableContextProtocol: 1,
                portableContextAttachmentStorage: { version: 1, hostPid: 9 },
            } as Metadata,
            childEncryption: { encryptionKey: key, encryptionVariant: 'legacy' },
            archive: legacyArchive,
            sha256: legacySha,
            callSessionRpc: rpc,
        });
        // Exactly 2 retain HTTP calls for 3 legacy attachments (1 primary batch of 3 -> 404, 1 parent-copy batch of 3 -> 200).
        expect(vi.mocked(axios.post)).toHaveBeenCalledTimes(2);
        expect((vi.mocked(axios.post).mock.calls[0][1] as { attachments: unknown[] }).attachments).toHaveLength(3);
        expect((vi.mocked(axios.post).mock.calls[1][1] as { attachments: unknown[] }).attachments).toHaveLength(3);

        // Mixed-availability batch: pic-1 & pic-2 exist ONLY on old-ancestor, pic-3 exists ONLY as parent-x's retained copy.
        // Dual-404 bisection must resolve all 3 without failing!
        const pic3ParentRef = `sessions/parent-x/attachments/retained-${sha256('old-ancestor\0sessions/old-ancestor/attachments/pic-3.png')}`;
        const existingObjects = new Set([
            'old-ancestor\0sessions/old-ancestor/attachments/pic-1.png',
            'old-ancestor\0sessions/old-ancestor/attachments/pic-2.png',
            `parent-x\0${pic3ParentRef}`,
        ]);
        vi.mocked(axios.post).mockReset();
        vi.mocked(axios.post).mockImplementation(async (_url: string, body: unknown) => {
            const req = body as { attachments: Array<{ sourceSessionId: string; ref: string }> };
            if (req.attachments.some(a => !existingObjects.has(`${a.sourceSessionId}\0${a.ref}`))) {
                return { status: 404, data: { error: 'Attachment not found' } };
            }
            return {
                status: 200,
                data: {
                    attachments: req.attachments.map(a => ({
                        sourceSessionId: a.sourceSessionId,
                        ref: a.ref,
                        retainedRef: `sessions/child-x/attachments/retained-${sha256(`${a.sourceSessionId}\0${a.ref}`)}`,
                    })),
                },
            };
        });
        await expect(mountFrozenArchiveToChild({
            serverUrl: 'https://relay.test',
            token: 'token',
            parentId: 'parent-x',
            childId: 'child-x',
            childPid: 9,
            childMetadata: {
                path: '/repo',
                flavor: 'codex',
                machineId: 'm',
                hostPid: 9,
                portableContextProtocol: 1,
                portableContextAttachmentStorage: { version: 1, hostPid: 9 },
            } as Metadata,
            childEncryption: { encryptionKey: key, encryptionVariant: 'legacy' },
            archive: legacyArchive,
            sha256: legacySha,
            callSessionRpc: rpc,
        })).resolves.toMatchObject({ descriptor: { id: legacyArchive.snapshot.id } });

        // 32 alternating mixed-availability attachments with server per-item 404 `retained` receipts
        // must finish in EXACTLY 2 HTTP requests (never approaching the 60/min upload rate limit).
        const mixed32Archive = {
            snapshot: {
                version: 1 as const,
                id: '88888888-8888-4888-8888-888888888888',
                rootSessionId: 'old-ancestor',
                sourceSessionId: 'parent-x',
                heads: [
                    { sessionId: 'old-ancestor', afterSeq: 0, throughSeq: 32 },
                    { sessionId: 'parent-x', afterSeq: 0, throughSeq: 1 },
                ],
                items: Array.from({ length: 32 }, (_, idx) => {
                    const seq = idx + 1;
                    return {
                        id: `old-ancestor/${seq}/0`,
                        sourceSessionId: 'old-ancestor',
                        seq,
                        role: 'tool' as const,
                        text: `Historical attachment: mix-${seq}.png`,
                        attachments: [{
                            id: `old-ancestor/${seq}/0/attachment`,
                            sourceSessionId: 'old-ancestor',
                            ref: `sessions/old-ancestor/attachments/mix-${seq}.png`,
                            name: `mix-${seq}.png`,
                            size: 128,
                            kind: 'image' as const,
                            mimeType: 'image/png',
                            encrypted: true,
                        }],
                    };
                }),
            },
            blobKeys: { 'old-ancestor': encodeBase64(key) },
        };
        const mixed32Sha = sha256(JSON.stringify(mixed32Archive));
        const existing32 = new Set<string>();
        for (let seq = 1; seq <= 32; seq += 1) {
            const ref = `sessions/old-ancestor/attachments/mix-${seq}.png`;
            if (seq % 2 === 1) {
                existing32.add(`old-ancestor\0${ref}`);
            } else {
                existing32.add(`parent-x\0sessions/parent-x/attachments/retained-${sha256(`old-ancestor\0${ref}`)}`);
            }
        }
        vi.mocked(axios.post).mockReset();
        vi.mocked(axios.post).mockImplementation(async (_url: string, body: unknown) => {
            const req = body as { attachments: Array<{ sourceSessionId: string; ref: string }> };
            const okItems = req.attachments
                .filter(a => existing32.has(`${a.sourceSessionId}\0${a.ref}`))
                .map(a => ({
                    sourceSessionId: a.sourceSessionId,
                    ref: a.ref,
                    retainedRef: `sessions/child-x/attachments/retained-${sha256(`${a.sourceSessionId}\0${a.ref}`)}`,
                }));
            if (okItems.length !== req.attachments.length) {
                return { status: 404, data: { error: 'Attachment not found', retained: okItems } };
            }
            return { status: 200, data: { attachments: okItems } };
        });
        const rpc32 = vi.fn(async (_id, _enc, method, body) => {
            if (method === 'portable-context-upload') {
                const payload = body as { action: string; sha256?: string };
                if (payload.action === 'append') return { success: true };
                return {
                    success: true,
                    descriptor: {
                        version: 1,
                        id: mixed32Archive.snapshot.id,
                        sha256: payload.sha256!,
                        rootSessionId: mixed32Archive.snapshot.rootSessionId,
                        sourceSessionId: mixed32Archive.snapshot.sourceSessionId,
                        heads: mixed32Archive.snapshot.heads,
                    },
                };
            }
            const req = body as { snapshotId: string; sha256: string };
            return { verified: true, snapshotId: req.snapshotId, sha256: req.sha256, total: 32 };
        }) as unknown as ApiMachineClient['callSessionRpc'];
        await mountFrozenArchiveToChild({
            serverUrl: 'https://relay.test',
            token: 'token',
            parentId: 'parent-x',
            childId: 'child-x',
            childPid: 9,
            childMetadata: {
                path: '/repo',
                flavor: 'codex',
                machineId: 'm',
                hostPid: 9,
                portableContextProtocol: 1,
                portableContextAttachmentStorage: { version: 1, hostPid: 9 },
            } as Metadata,
            childEncryption: { encryptionKey: key, encryptionVariant: 'legacy' },
            archive: mixed32Archive,
            sha256: mixed32Sha,
            callSessionRpc: rpc32,
        });
        expect(vi.mocked(axios.post)).toHaveBeenCalledTimes(2);
    });
});
