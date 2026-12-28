import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import axios from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeBase64, decrypt } from '@/api/encryption';
import type { TrackedSession } from '@/daemon/types';
import { createDaemonSessionMailboxRuntime, createSessionMailboxService } from './service';

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

afterEach(() => {
    vi.restoreAllMocks();
    while (tempDirs.length > 0) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
});

describe('Bot async milestone push (non-blocking, idempotent, 409-resilient)', () => {
    it('delivers ordered milestones as role=agent async envelopes without waking parent turn, deduplicates retries, and never consumes hop budget', async () => {
        const dir = makeTempDir('paws-milestone-runtime-');
        const encryptionKey = new Uint8Array(32).fill(7);
        const parentTracked: TrackedSession = {
            startedBy: 'daemon',
            happySessionId: 'parent-bot',
            pid: process.pid,
            encryption: { encryptionKey, encryptionVariant: 'dataKey', seq: 1, metadataVersion: 1, agentStateVersion: 1 },
            happySessionMetadataFromLocalWebhook: {
                path: '/tmp/video-bot',
                host: 'mac-mini',
                machineId: 'machine-1',
                hostPid: process.pid,
                flavor: 'antigravity',
                name: 'Jacky 视频工作室',
            } as any,
        };
        const childTracked: TrackedSession = {
            startedBy: 'daemon',
            happySessionId: 'child-video',
            pid: process.pid,
            encryption: { encryptionKey, encryptionVariant: 'dataKey', seq: 1, metadataVersion: 1, agentStateVersion: 1 },
            happySessionMetadataFromLocalWebhook: {
                path: '/tmp/video-bot',
                host: 'mac-mini',
                machineId: 'machine-1',
                hostPid: process.pid,
                flavor: 'codex',
                name: 'EP01 后台渲染',
                parentSessionId: 'parent-bot',
                delegatedTask: { taskId: 'task-ep01' },
            } as any,
        };
        const sessions = new Map<string, TrackedSession>([
            ['parent-bot', parentTracked],
            ['child-video', childTracked],
        ]);
        let parentMetaVersion = 3;
        const postedWireMessages: Array<{ localId: string; decrypted: any }> = [];
        let injectOneStale409 = true;

        vi.spyOn(axios, 'post').mockImplementation(async (_url, body: any) => {
            const msg = body.messages[0];
            if (injectOneStale409) {
                injectOneStale409 = false;
                parentMetaVersion += 1;
                return {
                    status: 409,
                    data: { error: 'conversation-write-fence-stale', messages: [] },
                } as any;
            }
            const decrypted = decrypt(encryptionKey, 'dataKey', decodeBase64(msg.content));
            postedWireMessages.push({ localId: msg.localId, decrypted });
            return {
                status: 200,
                data: { messages: [{ localId: msg.localId, seq: postedWireMessages.length }] },
            } as any;
        });

        const runtime = createDaemonSessionMailboxRuntime({
            directory: dir,
            machineId: 'machine-1',
            serverUrl: 'https://relay.example',
            token: 'token-1',
            findSession: id => sessions.get(id),
            fetchSnapshot: async id => {
                const tracked = sessions.get(id);
                if (!tracked) return null;
                return {
                    metadata: tracked.happySessionMetadataFromLocalWebhook as any,
                    metadataVersion: id === 'parent-bot' ? parentMetaVersion : 1,
                    agentState: null,
                    active: true,
                };
            },
            resolveChildTask: id => (id === 'child-video'
                ? { taskId: 'task-ep01', version: 1, parentSessionId: 'parent-bot', title: 'EP01 后台渲染', agent: 'codex' }
                : undefined),
        });

        // Push 5 sequential milestones (more than maxAutoHops=3) — first collides with 409 stale fence and retries cleanly.
        const stages = ['环境就绪', '实机录屏', '配音质检', '成片渲染', '已交付成片'];
        const firstRes = await runtime.reportMilestone({
            fromSessionId: 'child-video',
            requestId: 'ms-stage-0',
            stage: stages[0],
            summary: '无头浏览器与画风素材包已就绪。',
            status: 'running',
        });
        expect(firstRes).toMatchObject({ success: true, delivered: true, toSessionId: 'parent-bot', hopCount: 0 });

        // Exact retry deduplicates cleanly without re-posting.
        const dupRes = await runtime.reportMilestone({
            fromSessionId: 'child-video',
            requestId: 'ms-stage-0',
            stage: stages[0],
            summary: '无头浏览器与画风素材包已就绪。',
            status: 'running',
        });
        expect(dupRes).toMatchObject({ success: true, delivered: true, duplicate: true, mailId: firstRes.mailId });
        expect(postedWireMessages).toHaveLength(1);

        // Conflicting reuse of same requestId fails loudly.
        const conflictRes = await runtime.reportMilestone({
            fromSessionId: 'child-video',
            requestId: 'ms-stage-0',
            stage: '篡改阶段',
            summary: '不同内容',
        });
        expect(conflictRes).toMatchObject({ success: false, delivered: false, reason: 'invalid_request' });

        // Push remaining 4 milestones -> all succeed with hopCount=0 (never blocked by hop ceiling).
        for (let i = 1; i < stages.length; i++) {
            const res = await runtime.reportMilestone({
                fromSessionId: 'child-video',
                requestId: `ms-stage-${i}`,
                stage: stages[i],
                summary: `已完成第 ${i + 1} 阶段。`,
                status: i === stages.length - 1 ? 'done' : 'running',
            });
            expect(res).toMatchObject({ success: true, delivered: true, hopCount: 0 });
        }

        expect(postedWireMessages).toHaveLength(5);
        expect(postedWireMessages.map(m => m.decrypted.meta.botMilestone.stage)).toEqual(stages);
        // Crucial invariant: every milestone uses role="agent" + delivery="async" so parent LLM turn is NEVER locked/woken!
        for (const item of postedWireMessages) {
            expect(item.localId.startsWith('bot-milestone:')).toBe(true);
            expect(item.decrypted.role).toBe('agent');
            expect(item.decrypted.content.type).toBe('session');
            expect(item.decrypted.content.data.turn).toBe(`bot-milestone:${item.decrypted.meta.botMilestone.milestoneId}`);
            expect(item.decrypted.content.data.ev.delivery).toBe('async');
            expect(item.decrypted.meta.sentFrom).toBe('paws-bot-milestone');
            expect(item.decrypted.meta.botMilestone.taskId).toBe('task-ep01');
        }
        expect(postedWireMessages[4].decrypted.meta.botMilestone.status).toBe('done');
        runtime.dispose();
    });

    it('rejects unlinked sessions, blind review members, and archived parent sessions', async () => {
        const dir = makeTempDir('paws-milestone-guards-');
        const delivered: unknown[] = [];
        const service = createSessionMailboxService({
            directory: dir,
            deps: {
                async inspectSession(id) {
                    if (id === 'archived-parent') return { sessionId: id, status: 'archived', deliverable: false };
                    return { sessionId: id, status: 'idle', deliverable: true, title: id, agent: 'codex' };
                },
                async deliverMessage() {},
                async deliverMilestoneMessage(payload) { delivered.push(payload); },
                resolveBlindBatchMembership: id => (id === 'blind-reviewer'
                    ? { batchId: 'b1', role: 'reviewer', parentSessionId: 'parent' }
                    : undefined),
            },
        });
        service.registerLink({ childSessionId: 'child-archived', parentSessionId: 'archived-parent', source: 'delegation' });
        service.registerLink({ childSessionId: 'child-a', parentSessionId: 'live-parent', source: 'delegation' });
        service.registerLink({ childSessionId: 'child-b', parentSessionId: 'live-parent', source: 'delegation' });

        // Sibling target must be rejected (milestones are strictly parent-only)
        expect(await service.reportMilestone({
            fromSessionId: 'child-a',
            toSessionId: 'child-b',
            requestId: 'r-sibling',
            stage: 'Test',
            summary: 'No sibling injection',
        })).toMatchObject({ success: false, reason: 'not_linked' });

        // Unlinked sender
        expect(await service.reportMilestone({
            fromSessionId: 'stranger',
            requestId: 'r1',
            stage: 'Test',
            summary: 'No link',
        })).toMatchObject({ success: false, reason: 'not_linked' });

        // Blind batch reviewer blocked
        expect(await service.reportMilestone({
            fromSessionId: 'blind-reviewer',
            requestId: 'r2',
            stage: 'Test',
            summary: 'Leak',
        })).toMatchObject({ success: false, reason: 'not_linked' });

        // Archived parent blocked
        expect(await service.reportMilestone({
            fromSessionId: 'child-archived',
            requestId: 'r3',
            stage: 'Test',
            summary: 'Too late',
        })).toMatchObject({ success: false, reason: 'target_archived' });

        expect(delivered).toHaveLength(0);
        service.dispose();
    });
});
