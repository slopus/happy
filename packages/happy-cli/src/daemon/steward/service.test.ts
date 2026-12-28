import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StewardJudgeError, type StewardJudgeExecutor } from './judgeRunner';
import { buildStewardJudgePrompt, parseStewardJudgeOutput } from './prompt';
import { isCurrentAssignment, createStewardService } from './service';
import { StewardStore } from './store';

const createdDirs: string[] = [];

async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'paws-steward-test-'));
    createdDirs.push(dir);
    return dir;
}

afterEach(async () => {
    await Promise.all(createdDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

describe('createStewardService', () => {
    it('starts enabled by default with the native Codex model and effort and enforces zero-cost pre-flight gates', async () => {
        const dir = await makeTempDir();
        const executor = vi.fn<StewardJudgeExecutor>(async () => ({
            text: JSON.stringify({ decision: 'silent', summary: '正常问答' }),
            usage: { inputTokens: 1000, cachedInputTokens: 200, outputTokens: 30, reported: true },
        }));
        const service = createStewardService({ baseDir: dir, executor });

        const stateRes = await service.handle({ action: 'get_state', sessionId: 'sess-1' });
        expect(stateRes.success).toBe(true);
        if (!stateRes.success) throw new Error('unexpected');
        expect(stateRes.state?.config.enabled).toBe(true);
        expect(stateRes.state?.config.talkativeness).toBe('chatty');
        expect(stateRes.state?.config.engine).toBe('codex');
        expect(stateRes.state?.config.model).toBe('default');
        expect(stateRes.state?.config.effort).toBe('default');
        expect(stateRes.state?.config.thresholds.minTurns).toBe(1);
        expect(stateRes.state?.config.thresholds.cooldownTurns).toBe(0);
        expect(stateRes.state?.stewardV2).toBe(true);

        // Below minChars (default 80) -> zero-cost skip without invoking executor!
        const skipShort = await service.handle({
            action: 'advise',
            requestId: 'req-skip-1',
            sessionId: 'sess-1',
            turnId: 'turn-1',
            currentAgent: 'antigravity',
            availableAgents: ['codex', 'claude'],
            canOpenSideChat: false,
            turnCount: 1,
            lastAssistantChars: 20,
            recentMessages: [{ role: 'assistant', text: 'hello' }],
        });
        expect(skipShort.success).toBe(true);
        expect(executor).not.toHaveBeenCalled();

        // Session muted -> zero-cost skip!
        await service.handle({ action: 'set_session_mute', sessionId: 'sess-1', muted: true });
        const skipMuted = await service.handle({
            action: 'advise',
            requestId: 'req-skip-2',
            sessionId: 'sess-1',
            turnId: 'turn-2',
            currentAgent: 'antigravity',
            availableAgents: ['codex', 'claude'],
            canOpenSideChat: false,
            turnCount: 4,
            lastAssistantChars: 300,
            recentMessages: [{ role: 'assistant', text: 'long plan' }],
        });
        expect(skipMuted.success).toBe(true);
        expect(executor).not.toHaveBeenCalled();

        service.dispose();
    });

    it('preserves untouched thresholds on partial config patch and enforces monotonic cooldown independent of loaded window size', async () => {
        const dir = await makeTempDir();
        const executor = vi.fn<StewardJudgeExecutor>(async () => ({
            text: JSON.stringify({
                decision: 'suggest',
                kind: 'compact',
                reason: '上下文偏长，可先压缩',
                ctaLabel: '压缩上下文',
                prefillText: '/compact',
            }),
            usage: { inputTokens: 800, cachedInputTokens: 200, outputTokens: 25, reported: true },
        }));
        const service = createStewardService({ baseDir: dir, executor });

        // P2-3: Update one threshold, then another -> first must NOT revert to default!
        await service.handle({ action: 'update_config', patch: { thresholds: { minChars: 240 } } });
        const patched = await service.handle({ action: 'update_config', patch: { thresholds: { cooldownTurns: 2 } } });
        expect(patched.success).toBe(true);
        if (!patched.success) throw new Error('unexpected');
        expect(patched.state?.config.thresholds.minChars).toBe(240);
        expect(patched.state?.config.thresholds.cooldownTurns).toBe(2);

        // Turn 1 suggests -> lastSuggestedSeq = 1
        const r1 = await service.handle({
            action: 'advise',
            requestId: 'req-cd-1',
            sessionId: 'sess-cd',
            turnId: 'wire-1',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            turnCount: 3,
            lastAssistantChars: 300,
            recentMessages: [{ role: 'assistant', text: '长对话内容' }],
        });
        expect(r1.success && r1.record?.outcome).toBe('suggested');
        expect(executor).toHaveBeenCalledTimes(1);

        // P1-2: Duplicate cross-device advise on same turnId -> zero cost skip!
        const dup = await service.handle({
            action: 'advise',
            requestId: 'req-cd-dup',
            sessionId: 'sess-cd',
            turnId: 'wire-1',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            turnCount: 3,
            lastAssistantChars: 300,
            recentMessages: [{ role: 'assistant', text: '长对话内容' }],
        });
        expect(dup.success && dup.record).toBeNull();
        expect(executor).toHaveBeenCalledTimes(1);

        // P2-15: Pagination inflates turnCount from 3 -> 60 on turn 2 -> MUST STILL respect cooldown!
        const r2 = await service.handle({
            action: 'advise',
            requestId: 'req-cd-2',
            sessionId: 'sess-cd',
            turnId: 'wire-2',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            turnCount: 60,
            lastAssistantChars: 300,
            recentMessages: [{ role: 'assistant', text: '第二轮长内容' }],
        });
        expect(r2.success && r2.record).toBeNull();
        expect(executor).toHaveBeenCalledTimes(1);

        // P2-15: Reopen shrinks turnCount to 2 on turn 3 -> 2 observed turns elapsed -> eligible!
        const r3 = await service.handle({
            action: 'advise',
            requestId: 'req-cd-3',
            sessionId: 'sess-cd',
            turnId: 'wire-3',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            turnCount: 2,
            lastAssistantChars: 300,
            recentMessages: [{ role: 'assistant', text: '第三轮长内容' }],
        });
        expect(r3.success && r3.record?.outcome).toBe('suggested');
        expect(executor).toHaveBeenCalledTimes(2);

        // Restart persistence check: wire-1 still remembered as evaluated across daemon restart!
        service.dispose();
        const restarted = createStewardService({ baseDir: dir, executor });
        const afterRestart = await restarted.handle({
            action: 'advise',
            requestId: 'req-cd-restart',
            sessionId: 'sess-cd',
            turnId: 'wire-1',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            turnCount: 10,
            lastAssistantChars: 300,
            recentMessages: [{ role: 'assistant', text: '长对话内容' }],
        });
        expect(afterRestart.success && afterRestart.record).toBeNull();
        expect(executor).toHaveBeenCalledTimes(2);
        restarted.dispose();
    });

    it('keeps feedback idempotent per logId, rolls back opposite evidence on flip, never resurrects revoked rules, and enforces negative suppression even on invented keys', async () => {
        const dir = await makeTempDir();
        let nextKey = 'handoff-codex-review';
        const executor = vi.fn<StewardJudgeExecutor>(async () => ({
            text: JSON.stringify({
                decision: 'suggest',
                kind: 'handoff',
                targetAgent: 'codex',
                reason: '方案已成稿，要不要交给 Codex 独立审一轮？',
                ctaLabel: '交接给 Codex',
                prefillText: '请审阅上述方案并指出边界漏洞。',
                memoryKey: nextKey,
                summary: '方案成稿 → 建议交接给 Codex 审阅',
            }),
            usage: { inputTokens: 1620, cachedInputTokens: 640, outputTokens: 74, reported: true },
        }));
        const service = createStewardService({ baseDir: dir, executor });
        await service.handle({ action: 'update_config', patch: { thresholds: { cooldownTurns: 0 } } });

        const adviseRes = await service.handle({
            action: 'advise',
            requestId: 'req-1',
            sessionId: 'sess-1',
            turnId: 'turn-3',
            currentAgent: 'antigravity',
            availableAgents: ['codex', 'claude'],
            canOpenSideChat: false,
            projectPath: '/repo/happy',
            turnCount: 3,
            lastAssistantChars: 320,
            hasDraft: true,
            recentMessages: [
                { role: 'user', text: '整理一份完整改动方案' },
                { role: 'assistant', text: '方案已整理完成。' },
            ],
        });
        expect(adviseRes.success).toBe(true);
        if (!adviseRes.success || !adviseRes.record) throw new Error('expected record');
        expect(adviseRes.record.outcome).toBe('suggested');
        expect(adviseRes.record.memoryKey).toBe('handoff-codex');

        // Accept -> adds 1 positive preference (never action_grant)
        const outcomeRes = await service.handle({
            action: 'record_outcome',
            logId: adviseRes.record.id,
            outcome: 'accepted',
        });
        expect(outcomeRes.success && outcomeRes.memory?.kind).toBe('preference');
        expect(outcomeRes.success && outcomeRes.memory?.polarity).toBe('positive');

        // P2-6: Thumbs-down without note, then thumbs-down WITH note -> rolls back positive, counts ONCE (evidenceCount === 1)!
        const down1 = await service.handle({
            action: 'record_feedback',
            logId: adviseRes.record.id,
            feedback: 'down',
        });
        expect(down1.success && down1.memory?.polarity).toBe('negative');
        expect(down1.success && down1.memory?.evidenceCount).toBe(1);

        const down2 = await service.handle({
            action: 'record_feedback',
            logId: adviseRes.record.id,
            feedback: 'down',
            note: '这个项目前端方案别建议 Codex',
        });
        expect(down2.success && down2.memory?.polarity).toBe('negative');
        expect(down2.success && down2.memory?.evidenceCount).toBe(1);
        expect(down2.success && down2.memory?.choice).toBe('这个项目前端方案别建议 Codex');
        // Prior positive rule created solely from this log's accepted outcome was rolled back cleanly!
        if (!down2.success) throw new Error('unexpected');
        expect(down2.state?.memories.filter(m => m.key === 'handoff-codex' && m.polarity === 'positive')).toHaveLength(0);

        // P2-5: Even if model invents a brand-new memoryKey AND there are 15 positive rules, negative rule still suppresses!
        for (let i = 0; i < 15; i++) {
            await service.handle({
                action: 'upsert_memory',
                key: `extra-pos-${i}`,
                polarity: 'positive',
                scope: 'global',
                trigger: `t-${i}`,
                choice: `c-${i}`,
            });
        }
        nextKey = 'totally-invented-model-key';
        const suppressedRes = await service.handle({
            action: 'advise',
            requestId: 'req-2',
            sessionId: 'sess-1',
            turnId: 'turn-6',
            currentAgent: 'antigravity',
            availableAgents: ['codex', 'claude'],
            canOpenSideChat: false,
            projectPath: '/repo/happy',
            turnCount: 6,
            lastAssistantChars: 350,
            recentMessages: [{ role: 'assistant', text: '又一版前端方案。' }],
        });
        expect(suppressedRes.success && suppressedRes.record?.outcome).toBe('suppressed');
        expect(suppressedRes.success && suppressedRes.record?.suggestion).toBeNull();

        // P2-6: Revoke negative rule -> passive feedback on another log MUST NOT resurrect it!
        const negId = down2.memory!.id;
        await service.handle({ action: 'toggle_memory_state', id: negId, state: 'revoked' });
        const flippedBack = await service.handle({
            action: 'record_feedback',
            logId: suppressedRes.success && suppressedRes.record ? suppressedRes.record.id : '',
            feedback: 'down',
        });
        expect(flippedBack.success).toBe(true);
        if (flippedBack.success) {
            const rule = flippedBack.state?.memories.find(m => m.id === negId);
            expect(rule?.state).toBe('revoked');
        }

        // P1-4: Editing an unknown memory ID rejects with errorCode: 'not-found' instead of creating a new rule
        const unknownEdit = await service.handle({
            action: 'upsert_memory',
            id: 'missing-from-machine-b',
            polarity: 'positive',
            scope: 'global',
            trigger: 'foo',
            choice: 'bar',
        });
        expect(unknownEdit.success).toBe(false);
        if (!unknownEdit.success) {
            expect(unknownEdit.errorCode).toBe('not-found');
        }

        service.dispose();
    });

    it('blocks normal suggestions in optionsOnly bypass (P2-16), validates optionGroups (P2-12), and blocks sidechat when unavailable (P2-11)', async () => {
        const dir = await makeTempDir();
        let reply: unknown = {};
        const executor = vi.fn<StewardJudgeExecutor>(async () => ({
            text: JSON.stringify(reply),
            usage: { inputTokens: 900, cachedInputTokens: 300, outputTokens: 40, reported: true },
        }));
        const service = createStewardService({ baseDir: dir, executor });

        const created = await service.handle({
            action: 'upsert_memory',
            key: 'pref-p0p2',
            polarity: 'positive',
            scope: 'project',
            scopeTarget: '/repo/happy',
            trigger: '代码改完后的下一步',
            choice: '派 Codex 审查只修 P0-P2',
        });
        if (!created.success || !created.memory) throw new Error('expected memory');
        const prefId = created.memory.id;

        // P2-16: Below minTurns/minChars, only options qualify -> judge tries to emit 'suggest' -> MUST be dropped!
        reply = {
            decision: 'suggest',
            kind: 'compact',
            reason: '压缩上下文',
            ctaLabel: '压缩',
            prefillText: '/compact',
        };
        const blockedSuggest = await service.handle({
            action: 'advise',
            requestId: 'req-opt-only',
            sessionId: 'sess-2',
            turnId: 'turn-1',
            currentAgent: 'antigravity',
            availableAgents: ['codex', 'claude'],
            canOpenSideChat: false,
            projectPath: '/repo/happy',
            turnCount: 1,
            lastAssistantChars: 20,
            recentMessages: [{ role: 'assistant', text: '选哪个？' }],
            optionGroups: [
                { key: 'msg-1:0', items: ['先做预览', '直接合并'] },
                { key: 'msg-1:1', items: ['只看日志', '派 Codex 审查只修 P0-P2'] },
            ],
        });
        expect(blockedSuggest.success && blockedSuggest.record?.outcome).toBe('silent');
        expect(blockedSuggest.success && blockedSuggest.record?.suggestion).toBeNull();

        // P2-12: Exact optionGroupKey + local optionIndex
        reply = {
            decision: 'recommend_option',
            optionGroupKey: 'msg-1:1',
            optionIndex: 1,
            basis: 'happy 项目 · 历史偏好只修 P0-P2 并复审',
            memoryKey: 'pref-p0p2',
            matchedPreferenceId: prefId,
        };
        const recRes = await service.handle({
            action: 'advise',
            requestId: 'req-opt-2',
            sessionId: 'sess-2',
            turnId: 'turn-2',
            currentAgent: 'antigravity',
            availableAgents: ['codex', 'claude'],
            canOpenSideChat: false,
            projectPath: '/repo/happy',
            turnCount: 1,
            lastAssistantChars: 20,
            recentMessages: [{ role: 'assistant', text: '选哪个？' }],
            optionGroups: [
                { key: 'msg-1:0', items: ['先做预览', '直接合并'] },
                { key: 'msg-1:1', items: ['只看日志', '派 Codex 审查只修 P0-P2'] },
            ],
        });
        expect(recRes.success && recRes.record?.outcome).toBe('option_recommended');
        expect(recRes.success && recRes.record?.optionRecommendation?.optionGroupKey).toBe('msg-1:1');
        expect(recRes.success && recRes.record?.optionRecommendation?.optionIndex).toBe(1);
        expect(recRes.success && recRes.record?.optionRecommendation?.optionText).toBe('派 Codex 审查只修 P0-P2');

        // P2-11: canOpenSideChat=false must drop sidechat suggestion fail-closed
        reply = {
            decision: 'suggest',
            kind: 'sidechat',
            reason: '太长了去侧边问',
            ctaLabel: '开侧边对话',
        };
        const noSideChat = await service.handle({
            action: 'advise',
            requestId: 'req-no-sc',
            sessionId: 'sess-2',
            turnId: 'turn-3',
            currentAgent: 'antigravity',
            availableAgents: ['codex', 'claude'],
            canOpenSideChat: false,
            projectPath: '/repo/happy',
            turnCount: 5,
            lastAssistantChars: 300,
            recentMessages: [{ role: 'assistant', text: '超长架构说明' }],
        });
        expect(noSideChat.success && noSideChat.record?.outcome).toBe('silent');
        expect(noSideChat.success && noSideChat.record?.suggestion).toBeNull();

        service.dispose();
    });

    it('handles cold-start cancel, global disable abort, sanitized errors in errors bucket, partial usage, and corrupt-item recovery', async () => {
        const dir = await makeTempDir();
        const executor = vi.fn<StewardJudgeExecutor>(({ signal }) => new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new StewardJudgeError('cancelled', {
                inputTokens: 512,
                cachedInputTokens: null,
                outputTokens: null,
                reported: true,
            })), { once: true });
        }));
        const service = createStewardService({ baseDir: dir, executor });

        // P2-4: Cold-start synchronous cancel BEFORE store load resolves -> executor never invoked!
        const coldAdvise = service.handle({
            action: 'advise',
            requestId: 'req-cold',
            sessionId: 'sess-cold',
            turnId: 'turn-1',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            turnCount: 4,
            lastAssistantChars: 200,
            recentMessages: [{ role: 'assistant', text: '长回复内容' }],
        });
        const coldCancel = await service.handle({ action: 'cancel', requestId: 'req-cold' });
        expect(coldCancel.success && coldCancel.cancelled).toBe(true);
        const coldResult = await coldAdvise;
        expect(coldResult.success && coldResult.cancelled).toBe(true);
        expect(executor).not.toHaveBeenCalled();

        // P2-4 + P2-10: Global disable aborts in-flight run and keeps partial real token usage
        const inflight = service.handle({
            action: 'advise',
            requestId: 'req-disable-abort',
            sessionId: 'sess-abort',
            turnId: 'turn-3',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            turnCount: 4,
            lastAssistantChars: 200,
            recentMessages: [{ role: 'assistant', text: '长方案回复内容' }],
        });
        await new Promise(resolve => setTimeout(resolve, 25));
        await service.handle({ action: 'update_config', patch: { enabled: false } });
        const abortedRes = await inflight;
        expect(abortedRes.success && abortedRes.cancelled).toBe(true);
        expect(abortedRes.success && abortedRes.record?.usage.inputTokens).toBe(512);
        expect(abortedRes.success && abortedRes.stats?.today.byModel['Codex · default']?.inputReportedRuns).toBe(1);
        expect(abortedRes.success && abortedRes.stats?.today.byModel['Codex · default']?.cachedReportedRuns).toBe(0);
        service.dispose();

        // P2-7 + P2-10 + P2-8: Arbitrary exception with path/token -> allowlisted safe error code, counted in errors (not silent!)
        const failingService = createStewardService({
            baseDir: dir,
            executor: async () => {
                throw new Error(`token=secret_abc123 /Users/secret/path/${'x'.repeat(500)}`);
            },
        });
        await failingService.handle({ action: 'update_config', patch: { enabled: true } });
        const errRes = await failingService.handle({
            action: 'advise',
            requestId: 'req-err',
            sessionId: 'sess-err',
            turnId: 'turn-9',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            turnCount: 4,
            lastAssistantChars: 200,
            recentMessages: [{ role: 'assistant', text: '内容' }],
        });
        expect(errRes.success && errRes.record?.outcome).toBe('error');
        expect(errRes.success && errRes.record!.summary.length).toBeLessThanOrEqual(240);
        expect(errRes.success && errRes.record!.summary.includes('secret_abc123')).toBe(false);
        expect(errRes.success && errRes.record!.summary.includes('Users')).toBe(false);
        expect(errRes.success && errRes.record!.summary.includes('steward-judge-failed')).toBe(true);
        expect(errRes.success && typeof errRes.revision).toBe('number');
        expect(errRes.success && errRes.stats?.today.errors).toBe(1);
        expect(errRes.success && errRes.stats?.today.silent).toBe(0);
        failingService.dispose();

        // P2-7: Inject one corrupted log item into steward-state.json -> remaining valid logs survive reload!
        const statePath = join(dir, 'steward-state.json');
        const raw = JSON.parse(await readFile(statePath, 'utf8'));
        raw.logs.push({ id: 'corrupt', broken: true });
        await writeFile(statePath, JSON.stringify(raw), 'utf8');

        const reloaded = createStewardService({ baseDir: dir, executor });
        const snap = await reloaded.handle({ action: 'get_state' });
        expect(snap.success && (snap.state?.recentLogs.length ?? 0)).toBeGreaterThanOrEqual(2);
        reloaded.dispose();
    });

    it('fails closed on corrupt steward-state.json without overwriting disk, preserves negatives past 120 rules, and keeps revoked/feedback invariants', async () => {
        // P1-3: Corrupt JSON on disk MUST NOT fall back to enabled=true or overwrite the file!
        const corruptDir = await makeTempDir();
        const corruptPath = join(corruptDir, 'steward-state.json');
        await writeFile(corruptPath, '{corrupt json', 'utf8');
        const execCorrupt = vi.fn<StewardJudgeExecutor>();
        const corruptService = createStewardService({ baseDir: corruptDir, executor: execCorrupt });

        const corruptAdvise = await corruptService.handle({
            action: 'advise',
            requestId: 'req-c1',
            sessionId: 'sess-c',
            turnId: 't-1',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            turnCount: 5,
            lastAssistantChars: 200,
            recentMessages: [{ role: 'assistant', text: 'content' }],
        });
        expect(corruptAdvise.success).toBe(false);
        if (!corruptAdvise.success) expect(corruptAdvise.errorCode).toBe('storage-corrupt');
        expect(execCorrupt).not.toHaveBeenCalled();
        expect(await readFile(corruptPath, 'utf8')).toBe('{corrupt json');
        corruptService.dispose();

        // P2-6 & P2-7: Negatives survive >120 positives; explicit feedback prevents conflicting outcome;
        // revoking then flipping feedback does NOT delete/resurrect the revoked rule!
        const dir = await makeTempDir();
        const executor = vi.fn<StewardJudgeExecutor>(async () => ({
            text: JSON.stringify({
                decision: 'suggest',
                kind: 'compact',
                reason: '压缩',
                ctaLabel: '压缩',
                prefillText: '/compact',
            }),
            usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 10, reported: true },
        }));
        const service = createStewardService({ baseDir: dir, executor });

        const adv = await service.handle({
            action: 'advise',
            requestId: 'req-m1',
            sessionId: 'sess-m',
            turnId: 't-1',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            turnCount: 3,
            lastAssistantChars: 200,
            recentMessages: [{ role: 'assistant', text: 'long message' }],
        });
        if (!adv.success || !adv.record) throw new Error('expected record');
        expect(typeof adv.revision).toBe('number');

        // Explicit thumbs-down FIRST, then record_outcome('accepted') -> must NOT create positive memory!
        const fbDown = await service.handle({ action: 'record_feedback', logId: adv.record.id, feedback: 'down' });
        if (!fbDown.success || !fbDown.memory) throw new Error('expected negative memory');
        const negId = fbDown.memory.id;

        const outAcc = await service.handle({ action: 'record_outcome', logId: adv.record.id, outcome: 'accepted' });
        expect(outAcc.success).toBe(true);
        if (outAcc.success) {
            expect(outAcc.memory).toBeUndefined();
            expect(typeof outAcc.revision).toBe('number');
        }

        // Revoke negative rule, flip log to 👍, then flip back to 👎 -> rule MUST remain revoked (never deleted & recreated active)!
        await service.handle({ action: 'toggle_memory_state', id: negId, state: 'revoked' });
        await service.handle({ action: 'record_feedback', logId: adv.record.id, feedback: 'up' });
        const backToDown = await service.handle({ action: 'record_feedback', logId: adv.record.id, feedback: 'down' });
        expect(backToDown.success).toBe(true);
        if (backToDown.success) {
            const negRules = backToDown.state?.memories.filter(m => m.key === 'suggest-compact' && m.polarity === 'negative') ?? [];
            expect(negRules).toHaveLength(1);
            expect(negRules[0].state).toBe('revoked');
        }

        // P2-6: Add 125 positive memories -> existing negative rule MUST still be preserved!
        await service.handle({ action: 'toggle_memory_state', id: negId, state: 'active' });
        for (let i = 0; i < 125; i++) {
            await service.handle({
                action: 'upsert_memory',
                key: `pos-flood-${i}`,
                polarity: 'positive',
                scope: 'global',
                trigger: `t-${i}`,
                choice: `c-${i}`,
            });
        }
        const finalState = await service.handle({ action: 'get_state' });
        expect(finalState.success).toBe(true);
        if (finalState.success) {
            expect(finalState.state?.memories.some(m => m.id === negId)).toBe(true);
            expect(finalState.state?.memories.length).toBeLessThanOrEqual(120);
        }
        service.dispose();
    });

    it('closes Round 3 CLI edge cases: partial/empty config corruption, mid-flight pref revoke, 120-negative cap, revoked feedback+outcome, evicted feedback scoping, and locale fidelity', async () => {
        // P1-3: Existing v2 file with `{}` or `{"config":{}}`, and legacy `config.json` with `{}`, ALL fail closed!
        for (const [fileName, body] of [
            ['steward-state.json', '{}'],
            ['steward-state.json', '{"version":2,"config":{}}'],
            ['config.json', '{}'],
        ] as const) {
            const d = await makeTempDir();
            const target = join(d, fileName);
            await writeFile(target, body, 'utf8');
            const ex = vi.fn<StewardJudgeExecutor>();
            const svc = createStewardService({ baseDir: d, executor: ex });
            const res = await svc.handle({
                action: 'advise',
                requestId: 'r-partial',
                sessionId: 's-1',
                turnId: 't-1',
                currentAgent: 'antigravity',
                availableAgents: ['codex'],
                canOpenSideChat: false,
                turnCount: 4,
                lastAssistantChars: 200,
                recentMessages: [{ role: 'assistant', text: 'content' }],
            });
            expect(res.success).toBe(false);
            if (!res.success) expect(res.errorCode).toBe('storage-corrupt');
            expect(ex).not.toHaveBeenCalled();
            expect(await readFile(target, 'utf8')).toBe(body);
            svc.dispose();
        }

        // Other P2-2: Revoking the only positive preference WHILE executor is running drops returning option_recommended to silent!
        const dir = await makeTempDir();
        let releaseExec!: () => void;
        let seenPrompt = '';
        let activePrefId = '';
        const svc = createStewardService({
            baseDir: dir,
            executor: async input => {
                seenPrompt = input.systemPrompt;
                await new Promise<void>(resolve => { releaseExec = resolve; });
                return {
                    text: JSON.stringify({
                        decision: 'recommend_option',
                        optionIndex: 0,
                        basis: 'matched pref',
                        memoryKey: 'pref-midflight',
                        matchedPreferenceId: activePrefId,
                    }),
                    usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 10, reported: true },
                };
            },
        });
        const createdPref = await svc.handle({
            action: 'upsert_memory',
            key: 'pref-midflight',
            polarity: 'positive',
            scope: 'global',
            trigger: 'Next step',
            choice: 'Run review',
            language: 'en',
        });
        expect(createdPref.success && createdPref.memory?.evidenceLabel).toBe('Manual edit');
        if (!createdPref.success || !createdPref.memory) throw new Error('expected pref');
        activePrefId = createdPref.memory.id;

        const pendingAdvise = svc.handle({
            action: 'advise',
            requestId: 'req-mf',
            sessionId: 'sess-mf',
            turnId: 't-mf',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            language: 'zh-Hant',
            turnCount: 1,
            lastAssistantChars: 20,
            recentMessages: [{ role: 'assistant', text: '下一步？' }],
            options: ['Run review', 'Skip'],
        });
        await new Promise(resolve => setTimeout(resolve, 20));
        await svc.handle({ action: 'toggle_memory_state', id: activePrefId, state: 'revoked' });
        releaseExec();
        const mfRes = await pendingAdvise;
        expect(seenPrompt).toContain('Traditional Chinese');
        expect(mfRes.success && mfRes.record?.outcome).toBe('silent');
        expect(mfRes.success && mfRes.record?.optionRecommendation).toBeNull();

        // Other P2-3: Feedback on an evicted/missing logId preserves sessionMuted and never leaks another session's logs!
        await svc.handle({ action: 'set_session_mute', sessionId: 'sess-muted-other', muted: true });
        const evictedScoped = await svc.handle({
            action: 'record_feedback',
            logId: 'evicted-log-id',
            feedback: 'down',
            sessionId: 'sess-muted-other',
            language: 'en',
        });
        expect(evictedScoped.success).toBe(true);
        if (evictedScoped.success) {
            expect(evictedScoped.record).toBeNull();
            expect(evictedScoped.state?.sessionMuted).toBe(true);
            expect(evictedScoped.state?.recentLogs).toHaveLength(0);
        }
        const evictedUnscoped = await svc.handle({ action: 'record_feedback', logId: 'evicted-log-id', feedback: 'down' });
        expect(evictedUnscoped.success && evictedUnscoped.state).toBeUndefined();
        svc.dispose();

        // P2-7 + Other P2-4: Revoked negative rule + thumbs-down on new log + accepted outcome does NOT create opposite positive rule, and English labels stay English!
        const dir2 = await makeTempDir();
        const svc2 = createStewardService({
            baseDir: dir2,
            executor: async () => ({
                text: JSON.stringify({
                    decision: 'suggest',
                    kind: 'compact',
                    reason: 'Context is long',
                    ctaLabel: 'Compact context',
                    prefillText: '/compact',
                }),
                usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 10, reported: true },
            }),
        });
        const negRule = await svc2.handle({
            action: 'upsert_memory',
            key: 'suggest-compact',
            polarity: 'negative',
            scope: 'global',
            trigger: 'Long thread',
            choice: 'Do not suggest compact',
            language: 'en',
        });
        if (!negRule.success || !negRule.memory) throw new Error('expected neg');
        await svc2.handle({ action: 'toggle_memory_state', id: negRule.memory.id, state: 'revoked' });

        const enAdv = await svc2.handle({
            action: 'advise',
            requestId: 'req-en-1',
            sessionId: 'sess-en',
            turnId: 't-en-1',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            language: 'en',
            turnCount: 3,
            lastAssistantChars: 200,
            recentMessages: [{ role: 'assistant', text: 'Long English answer' }],
        });
        if (!enAdv.success || !enAdv.record) throw new Error('expected record');
        // Thumbs-down hits revoked negative rule (memory: undefined), yet STILL records appliedFeedbackByLogId!
        const downOnRevoked = await svc2.handle({ action: 'record_feedback', logId: enAdv.record.id, feedback: 'down', language: 'en' });
        expect(downOnRevoked.success && downOnRevoked.memory).toBeUndefined();
        // Subsequent record_outcome('accepted') MUST NOT create a conflicting positive rule!
        const accAfterDown = await svc2.handle({ action: 'record_outcome', logId: enAdv.record.id, outcome: 'accepted', language: 'en' });
        expect(accAfterDown.success && accAfterDown.memory).toBeUndefined();

        // P2-6: Fill 120 negative rules -> adding positive rule explicitly rejects with memory-limit-reached (no ghost rule!)
        for (let i = 0; i < 119; i++) {
            await svc2.handle({
                action: 'upsert_memory',
                key: `neg-cap-${i}`,
                polarity: 'negative',
                scope: 'global',
                trigger: `neg-${i}`,
                choice: `avoid-${i}`,
                language: 'en',
            });
        }
        const overflowPos = await svc2.handle({
            action: 'upsert_memory',
            key: 'pos-overflow',
            polarity: 'positive',
            scope: 'global',
            trigger: 'overflow',
            choice: 'cannot fit',
            language: 'en',
        });
        expect(overflowPos.success).toBe(false);
        if (!overflowPos.success) expect(overflowPos.errorCode).toBe('memory-limit-reached');
        svc2.dispose();
    });

    it('isolates manually edited rules from historical log feedback rollback and localizes system prompt persona (R4 P2-7, P2-8)', async () => {
        // P2-8: Zero Simplified Chinese in zh-Hant and en system prompts.
        const baseReq = {
            action: 'advise' as const,
            requestId: 'req-loc',
            sessionId: 'sess-loc',
            turnId: 't-loc',
            currentAgent: 'antigravity',
            availableAgents: ['codex' as const],
            canOpenSideChat: false,
            turnCount: 3,
            lastAssistantChars: 200,
            recentMessages: [{ role: 'assistant' as const, text: 'Draft ready' }],
        };
        const emptyPrefs = { positives: [], negatives: [], all: [] };
        const enPrompt = buildStewardJudgePrompt({ ...baseReq, language: 'en' }, emptyPrefs);
        expect(enPrompt.systemPrompt).not.toMatch(/[\u4e00-\u9fff]/);
        expect(enPrompt.systemPrompt).toContain('Paws Steward');
        const hantPrompt = buildStewardJudgePrompt({ ...baseReq, language: 'zh-Hant' }, emptyPrefs);
        expect(hantPrompt.systemPrompt).toContain('大總管');
        expect(hantPrompt.systemPrompt).not.toContain('大总管');

        // P2-7: Auto rule -> manual edit -> downvote original log MUST NOT decrement or delete the manual rule.
        const dir = await makeTempDir();
        const svc = createStewardService({
            baseDir: dir,
            executor: async () => ({
                text: JSON.stringify({
                    decision: 'suggest',
                    kind: 'compact',
                    reason: 'Context heavy',
                    ctaLabel: 'Compact',
                    prefillText: '/compact',
                    memoryKey: 'suggest-compact',
                    summary: 'Suggest compact',
                }),
                usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 20, reported: true },
            }),
        });
        const adv = await svc.handle({
            ...baseReq,
            language: 'en',
        });
        if (!adv.success || !adv.record) throw new Error('expected advise record');
        const accepted = await svc.handle({
            action: 'record_outcome',
            logId: adv.record.id,
            outcome: 'accepted',
            language: 'en',
        });
        if (!accepted.success || !accepted.memory) throw new Error('expected auto memory');
        expect(accepted.memory.evidenceCount).toBe(1);

        // User manually edits the auto-created rule in Settings.
        const edited = await svc.handle({
            action: 'upsert_memory',
            id: accepted.memory.id,
            polarity: 'positive',
            scope: 'global',
            trigger: 'After long debugging session',
            choice: 'Always suggest compact',
            language: 'en',
        });
        expect(edited.success).toBe(true);
        if (!edited.success || !edited.memory) throw new Error('expected edited memory');
        expect(edited.memory.evidenceLabel).toBe('Manual edit');

        // Later, user thumbs-down the original log -> must NOT delete or decrement the manually edited rule!
        await svc.handle({
            action: 'record_feedback',
            logId: adv.record.id,
            feedback: 'down',
            language: 'en',
        });
        const afterState = await svc.handle({ action: 'get_state', sessionId: 'sess-loc' });
        expect(afterState.success).toBe(true);
        if (afterState.success && afterState.state) {
            const survived = afterState.state.memories.find(m => m.id === accepted.memory!.id);
            expect(survived).toBeDefined();
            expect(survived?.choice).toBe('Always suggest compact');
            expect(survived?.evidenceLabel).toBe('Manual edit');
            expect(survived?.evidenceCount).toBeGreaterThanOrEqual(1);
        }
        svc.dispose();
    });

    it('re-validates live memories atomically inside commitJudgment even when revoke is queued ahead of commit (R4 P2-3)', async () => {
        const dir = await makeTempDir();
        let releaseJudge!: () => void;
        const judgeStarted = new Promise<void>(resolve => {
            releaseJudge = resolve;
        });
        let resolveJudge!: (text: string) => void;
        const svc = createStewardService({
            baseDir: dir,
            executor: async () => {
                releaseJudge();
                const text = await new Promise<string>(resolve => {
                    resolveJudge = resolve;
                });
                return {
                    text,
                    usage: { inputTokens: 120, cachedInputTokens: 0, outputTokens: 20, reported: true },
                };
            },
        });

        const posRule = await svc.handle({
            action: 'upsert_memory',
            key: 'opt-r4-atomic',
            polarity: 'positive',
            scope: 'global',
            trigger: 'Option pick',
            choice: 'Pick Alpha',
            language: 'en',
        });
        if (!posRule.success || !posRule.memory) throw new Error('expected rule');

        const advisePromise = svc.handle({
            action: 'advise',
            requestId: 'req-r4-atomic',
            sessionId: 'sess-r4-atomic',
            turnId: 't-r4-atomic',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            language: 'en',
            turnCount: 3,
            lastAssistantChars: 200,
            recentMessages: [{ role: 'assistant', text: 'Choose one' }],
            optionGroups: [{ key: 'msg-1:0', items: ['Pick Alpha', 'Pick Beta'] }],
        });
        await judgeStarted;

        // Enqueue revoke AND resolve judge simultaneously so revoke executes in store queue right before commitJudgment!
        const revokePromise = svc.handle({
            action: 'toggle_memory_state',
            id: posRule.memory.id,
            state: 'revoked',
        });
        resolveJudge(JSON.stringify({
            decision: 'recommend_option',
            optionGroupKey: 'msg-1:0',
            optionIndex: 0,
            basis: 'Matches preference',
            memoryKey: 'opt-r4-atomic',
            matchedPreferenceId: posRule.memory.id,
            summary: 'Recommend Alpha',
        }));

        const [, advRes] = await Promise.all([revokePromise, advisePromise]);
        expect(advRes.success).toBe(true);
        if (advRes.success) {
            expect(advRes.record?.outcome).toBe('silent');
            expect(advRes.record?.optionRecommendation).toBeNull();
        }
        svc.dispose();
    });

    it('rejects revoked explicit matchedPreferenceId without falling back to another active rule with the same memoryKey (R5 P2-1)', async () => {
        const dir = await makeTempDir();
        let capturedRuleAId = '';
        const svc = createStewardService({
            baseDir: dir,
            executor: async () => ({
                text: JSON.stringify({
                    decision: 'recommend_option',
                    optionGroupKey: 'msg-same-key:0',
                    optionIndex: 0,
                    basis: 'Matched rule A',
                    memoryKey: 'shared-opt-key',
                    matchedPreferenceId: capturedRuleAId,
                    summary: 'Recommend Alpha',
                }),
                usage: { inputTokens: 80, cachedInputTokens: 0, outputTokens: 15, reported: true },
            }),
        });
        const ruleA = await svc.handle({
            action: 'upsert_memory',
            key: 'shared-opt-key',
            polarity: 'positive',
            scope: 'global',
            trigger: 'Trigger A',
            choice: 'Alpha',
            language: 'en',
        });
        const ruleB = await svc.handle({
            action: 'upsert_memory',
            key: 'shared-opt-key',
            polarity: 'positive',
            scope: 'project',
            scopeTarget: '/repo/happy',
            trigger: 'Trigger B',
            choice: 'Beta',
            language: 'en',
        });
        if (!ruleA.success || !ruleA.memory || !ruleB.success || !ruleB.memory) throw new Error('expected rules');
        capturedRuleAId = ruleA.memory.id;
        // Revoke ruleA while ruleB with the EXACT SAME memoryKey remains active!
        await svc.handle({ action: 'toggle_memory_state', id: ruleA.memory.id, state: 'revoked' });

        const adv = await svc.handle({
            action: 'advise',
            requestId: 'req-r5-p2-1',
            sessionId: 'sess-r5',
            turnId: 't-r5-1',
            projectPath: '/repo/happy',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            language: 'en',
            turnCount: 3,
            lastAssistantChars: 200,
            recentMessages: [{ role: 'assistant', text: 'Pick one' }],
            optionGroups: [{ key: 'msg-same-key:0', items: ['Alpha', 'Beta'] }],
        });
        expect(adv.success).toBe(true);
        if (adv.success) {
            expect(adv.record?.outcome).toBe('silent');
            expect(adv.record?.optionRecommendation).toBeNull();
        }
        svc.dispose();
    });

    it('covers Round 6 CLI fixes: suggest matchedPreferenceId strictness, exact ID evidence credit, Windows backslash paths, and clearing scopeTarget to null', async () => {
        const dir = await makeTempDir();
        let nextPayload = '';
        const svc = createStewardService({
            baseDir: dir,
            executor: async () => ({
                text: nextPayload,
                usage: { inputTokens: 80, cachedInputTokens: 0, outputTokens: 15, reported: true },
            }),
        });

        // Create two positive rules sharing the EXACT same key, scope, and scopeTarget!
        const r1 = await svc.handle({
            action: 'upsert_memory',
            key: 'suggest-compact',
            polarity: 'positive',
            scope: 'project',
            scopeTarget: 'C:\\Work\\Happy',
            trigger: 'Rule 1',
            choice: 'Compact rule 1',
            language: 'en',
        });
        const r2 = await svc.handle({
            action: 'upsert_memory',
            key: 'suggest-compact',
            polarity: 'positive',
            scope: 'project',
            scopeTarget: 'C:\\Work\\Happy',
            trigger: 'Rule 2',
            choice: 'Compact rule 2',
            language: 'en',
        });
        if (!r1.success || !r1.memory || !r2.success || !r2.memory) throw new Error('expected rules');

        // R6 P2-2: Windows backslash subdirectory matches C:\Work\Happy!
        // R6 P2-1: Explicit matchedPreferenceId=r2 credits r2 (NOT r1) on accept!
        nextPayload = JSON.stringify({
            decision: 'suggest',
            kind: 'compact',
            reason: 'Long thread',
            ctaLabel: 'Compact',
            prefillText: '/compact',
            memoryKey: 'suggest-compact',
            matchedPreferenceId: r2.memory.id,
            summary: 'Compact now',
        });
        const adv1 = await svc.handle({
            action: 'advise',
            requestId: 'req-r6-win',
            sessionId: 'sess-r6',
            turnId: 't-r6-1',
            projectPath: 'C:\\Work\\Happy\\packages\\cli',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            language: 'en',
            turnCount: 3,
            lastAssistantChars: 200,
            recentMessages: [{ role: 'assistant', text: 'Long answer' }],
        });
        expect(adv1.success).toBe(true);
        if (!adv1.success || !adv1.record) throw new Error('expected adv1');
        expect(adv1.record.outcome).toBe('suggested');
        expect(adv1.record.suggestion?.matchedPreferenceId).toBe(r2.memory.id);

        const acc = await svc.handle({ action: 'record_outcome', logId: adv1.record.id, outcome: 'accepted', language: 'en' });
        expect(acc.success).toBe(true);
        if (acc.success) {
            expect(acc.memory?.id).toBe(r2.memory.id);
            expect(acc.memory?.evidenceCount).toBe(2);
            expect(acc.memory?.evidenceLabel).toBe('Manual edit');
        }

        // R6 P2-1: Revoking r2 while r1 (same key) is active MUST make suggest citing matchedPreferenceId=r2 silent!
        await svc.handle({ action: 'toggle_memory_state', id: r2.memory.id, state: 'revoked' });
        const adv2 = await svc.handle({
            action: 'advise',
            requestId: 'req-r6-revoked-sug',
            sessionId: 'sess-r6-2',
            turnId: 't-r6-2',
            projectPath: 'C:\\Work\\Happy\\packages\\cli',
            currentAgent: 'antigravity',
            availableAgents: ['codex'],
            canOpenSideChat: false,
            language: 'en',
            turnCount: 6,
            lastAssistantChars: 200,
            recentMessages: [{ role: 'assistant', text: 'Long answer 2' }],
        });
        expect(adv2.success).toBe(true);
        if (adv2.success) {
            expect(adv2.record?.outcome).toBe('silent');
            expect(adv2.record?.suggestion).toBeNull();
        }

        // R6 P2-5: Clearing project scopeTarget to null restores wildcard (must NOT retain old C:\Work\Happy)!
        const cleared = await svc.handle({
            action: 'upsert_memory',
            id: r1.memory.id,
            polarity: 'positive',
            scope: 'project',
            scopeTarget: null,
            trigger: 'Rule 1 wildcard',
            choice: 'Compact everywhere',
            language: 'en',
        });
        expect(cleared.success).toBe(true);
        if (cleared.success) {
            expect(cleared.memory?.scopeTarget).toBeNull();
        }
        svc.dispose();
    });
});

it('grounds model recommendations in the picker and suppresses stale references after upgrades', () => {
    const request = {
        action: 'advise' as const, requestId: 'request', sessionId: 'session', turnId: 'turn',
        currentAgent: 'codex', availableAgents: ['codex' as const, 'antigravity' as const], canOpenSideChat: true,
        preferredModels: { codex: 'gpt-6.3-astra' }, turnCount: 5, lastAssistantChars: 120,
        recentMessages: [{ role: 'assistant' as const, text: 'Old suggestion: Codex 6.1 Sol' }],
    };
    const prefs = { all: [], positives: [], negatives: [] };
    expect(JSON.parse(buildStewardJudgePrompt(request, prefs).userPrompt).preferredModels).toEqual(request.preferredModels);
    const decision = (model: string) => parseStewardJudgeOutput(JSON.stringify({
        decision: 'suggest', kind: 'delegate', ctaLabel: 'Review', reason: 'Review with ' + model, prefillText: 'Review it',
    }), request, prefs);
    expect(decision('Codex 6.1 Sol').outcome).toBe('silent');
    expect(decision('GPT-6.3 Astra').outcome).toBe('suggested');
    request.preferredModels.codex = 'gpt-9.4-next';
    expect(decision('GPT-6.3 Astra').outcome).toBe('silent');
    expect(decision('gpt-9.4-next').outcome).toBe('suggested');
    expect(decision('Codex').outcome).toBe('suggested');
});

it('saves AGY picks per machine and keeps actual AGY usage separate from Claude', async () => {
    const baseDir = await makeTempDir();
    const executor = vi.fn<StewardJudgeExecutor>(async () => ({
        text: '{"decision":"silent"}', actualModel: 'native-model',
        usage: { inputTokens: 2, cachedInputTokens: 1, outputTokens: 4, reported: true },
    }));
    const initial = createStewardService({ baseDir, executor });
    await initial.handle({ action: 'update_config', patch: { engine: 'antigravity', model: 'custom', effort: 'future' } });
    initial.dispose();
    const service = createStewardService({ baseDir, executor });
    const response = await service.handle({
        action: 'advise', requestId: 'req', sessionId: 's1', turnId: 'turn', currentAgent: 'codex',
        availableAgents: ['codex', 'antigravity'], canOpenSideChat: true, turnCount: 5, lastAssistantChars: 200,
        recentMessages: [{ role: 'assistant', text: 'test' }],
    });
    expect(executor).toHaveBeenCalledWith(expect.objectContaining({ engine: 'antigravity', model: 'custom', effort: 'future' }));
    expect(response.success && response.stats?.today.byModel['AGY · native-model (future)']?.runs).toBe(1);
    const changed = await service.handle({ action: 'update_config', patch: { engine: 'claude' } });
    expect(changed.success && changed.state?.config).toMatchObject({ engine: 'claude', model: 'default', effort: 'default' });
    service.dispose();
});

describe('confirmed model assignments', () => {
    const prefs = { positives: [], negatives: [], all: [] };
    const base = {
        action: 'advise' as const, requestId: 'route-1', sessionId: 'one', turnId: 'turn-3',
        currentAgent: 'codex', availableAgents: ['codex' as const, 'antigravity' as const],
        projectPath: '/repo/one', turnCount: 3, lastAssistantChars: 320, canOpenSideChat: false,
        modelRouting: true as const, recentMessages: [
            { role: 'user' as const, text: '请独立审查这个方案' },
            { role: 'assistant' as const, text: '这是当前方案。' },
        ],
    };
    const decision = {
        decision: 'suggest', kind: 'handoff', work: 'review', stage: 'review_requested', evidence: '独立审查',
        reason: '需要检查兼容性', ctaLabel: '审查', prefillText: '检查兼容性，不改代码', summary: '独立审查',
    };
    it.each(['先别审查', '不需要审查', '暂不开发', '只讨论', 'hold off on delegating'])('suppresses dispatch proposals on explicit refusal %s', text => {
        const raw = JSON.stringify({ ...decision });
        expect(parseStewardJudgeOutput(raw, { ...base, recentMessages: [{ role: 'user', text }] }, prefs).outcome).toBe('silent');
    });
    it('allows proactive proposals ahead of user confirmation and alongside <options>, while ignoring stale composer models', () => {
        const raw = JSON.stringify({ ...decision, targetAgent: 'antigravity' });
        const request = { ...base, preferredModels: { codex: 'deepseek/DeepSeek-V4.1-Flash' } };
        expect(buildStewardJudgePrompt(request, prefs).userPrompt).not.toContain('DeepSeek');
        const parsed = parseStewardJudgeOutput(raw, request, prefs);
        if (parsed.outcome !== 'suggested') throw new Error('Expected proposal');
        expect(parsed.suggestion).toMatchObject({
            targetAgent: 'codex', assignment: { work: 'review', route: { connection: 'codex', model: 'gpt-6.3-astra', effort: 'max' } },
        });
        // Think ahead of the user: questions, <options>, and existing drafts no longer gag proactive proposals.
        expect(parseStewardJudgeOutput(raw, {
            ...request,
            hasDraft: true,
            options: ['先做原型', '直接落地'],
            recentMessages: [{ role: 'user', text: 'OK，但是记忆层呢？' }, { role: 'assistant', text: '这是两种方案和选项。' }],
        }, prefs).outcome).toBe('suggested');
    });
    it('supports v2 commentary, tightens sidechat to active detours with prefill, and keeps × dismiss from writing negative memory', async () => {
        const dir = await makeTempDir();
        // Legacy state file without `talkativeness` loads cleanly and defaults to chatty.
        await writeFile(join(dir, 'steward-state.json'), JSON.stringify({
            version: 2,
            revision: 3,
            config: {
                enabled: true,
                mode: 'hint',
                engine: 'codex',
                model: 'default',
                effort: 'default',
                thresholds: { minTurns: 1, minChars: 80, cooldownTurns: 0, allowWithDraft: true },
            },
            memories: [],
            logs: [],
            mutedSessionIds: [],
            sessionTurns: {},
            evaluatedTurnKeys: [],
            appliedFeedbackByLogId: {},
            appliedOutcomeByLogId: {},
            usage: {
                daily: {},
                all: { runs: 0, silent: 0, suggested: 0, accepted: 0, dismissed: 0, cancelled: 0, errors: 0, totalDurationMs: 0, byModel: {} },
            },
        }), 'utf8');

        let reply: unknown = {
            decision: 'suggest',
            kind: 'commentary',
            reason: '这几个选项里建议优先选第 2 项，能避免改脏主干。',
            summary: '选项参谋：优先第 2 项',
        };
        const executor = vi.fn<StewardJudgeExecutor>(async () => ({
            text: JSON.stringify(reply),
            usage: { inputTokens: 200, cachedInputTokens: 100, outputTokens: 30, reported: true },
        }));
        const service = createStewardService({ baseDir: dir, executor });
        const initState = await service.handle({ action: 'get_state', sessionId: 'v2-sess' });
        expect(initState.success && initState.state?.config.talkativeness).toBe('chatty');

        // Legacy v1 client (without stewardV2: true) never receives commentary.
        const v1Res = await service.handle({
            ...base,
            requestId: 'v1-comment',
            sessionId: 'v2-sess',
            turnId: 'turn-v1',
        });
        expect(v1Res.success && v1Res.record?.outcome).toBe('silent');

        // v2 client receives button-free commentary even when <options> exist and user said "只讨论".
        const v2Res = await service.handle({
            ...base,
            stewardV2: true,
            requestId: 'v2-comment',
            sessionId: 'v2-sess',
            turnId: 'turn-v2',
            options: ['方案 A', '方案 B'],
            recentMessages: [{ role: 'user', text: '先只讨论，别急着派活' }, { role: 'assistant', text: '两个方案供选。' }],
        });
        expect(v2Res.success && v2Res.record?.outcome).toBe('suggested');
        if (!v2Res.success || !v2Res.record?.suggestion) throw new Error('expected commentary');
        expect(v2Res.record.suggestion.kind).toBe('commentary');
        expect(v2Res.record.suggestion.ctaLabel).toBeUndefined();

        // Dismissing with × records dismissed stat WITHOUT creating a negative suppression memory.
        const dismissed = await service.handle({
            action: 'record_outcome',
            logId: v2Res.record.id,
            outcome: 'dismissed',
        });
        expect(dismissed.success && dismissed.record?.outcome).toBe('dismissed');
        expect(dismissed.success && dismissed.memory).toBeUndefined();
        const afterDismiss = await service.handle({ action: 'get_state', sessionId: 'v2-sess' });
        expect(afterDismiss.success && afterDismiss.state?.memories).toHaveLength(0);
        expect(afterDismiss.success && afterDismiss.state?.stats.all.dismissed).toBe(1);

        // Explicit thumbs-down DOES record a negative memory, without blanket-muting unrelated commentaries.
        const thumbsDown = await service.handle({
            action: 'record_feedback',
            logId: v2Res.record.id,
            feedback: 'down',
            note: '别点评寒暄内容',
        });
        expect(thumbsDown.success && thumbsDown.memory?.polarity).toBe('negative');

        reply = {
            decision: 'suggest',
            kind: 'commentary',
            memoryKey: 'commentary-risk-check',
            reason: '这次改动涉及数据库索引，建议补一条迁移回滚检查。',
            summary: '提醒迁移回滚风险',
        };
        const nextCommentary = await service.handle({
            ...base,
            stewardV2: true,
            requestId: 'v2-comment-2',
            sessionId: 'v2-sess',
            turnId: 'turn-v2-next',
        });
        expect(nextCommentary.success && nextCommentary.record?.outcome).toBe('suggested');

        // Under stewardV2, empty sidechat or early-turn sidechat is blocked; turnCount >= 4 with concrete prefill passes.
        reply = {
            decision: 'suggest',
            kind: 'sidechat',
            reason: '这段原理拆解可以去侧边继续追问',
            ctaLabel: '打开侧边对话',
        };
        const emptySide = await service.handle({
            ...base,
            stewardV2: true,
            canOpenSideChat: true,
            turnCount: 5,
            requestId: 'v2-side-empty',
            sessionId: 'v2-sess-2',
            turnId: 'turn-side-1',
        });
        expect(emptySide.success && emptySide.record?.outcome).toBe('silent');

        reply = {
            decision: 'suggest',
            kind: 'sidechat',
            reason: '继续深挖 ACP 协议细节可转到侧边对话',
            ctaLabel: '带着问题开侧边',
            prefillText: '请结合刚才提到的 ACP 协议，举例说明 session/prompt 接力棒的完整时序。',
        };
        const earlySide = await service.handle({
            ...base,
            stewardV2: true,
            canOpenSideChat: true,
            turnCount: 2,
            requestId: 'v2-side-early',
            sessionId: 'v2-sess-2',
            turnId: 'turn-side-2',
        });
        expect(earlySide.success && earlySide.record?.outcome).toBe('silent');

        const validSide = await service.handle({
            ...base,
            stewardV2: true,
            canOpenSideChat: true,
            turnCount: 5,
            requestId: 'v2-side-valid',
            sessionId: 'v2-sess-2',
            turnId: 'turn-side-3',
        });
        expect(validSide.success && validSide.record?.outcome).toBe('suggested');
        expect(validSide.success && validSide.record?.suggestion?.prefillText).toContain('ACP');

        // Updating talkativeness persists cleanly.
        const quietPatch = await service.handle({ action: 'update_config', patch: { talkativeness: 'quiet' } });
        expect(quietPatch.success && quietPatch.state?.config.talkativeness).toBe('quiet');

        // L2 peerSessions radar is isolated as read-only metadata with ephemeral labels only (no real IDs or chat titles).
        const radarPrompt = buildStewardJudgePrompt({
            ...base,
            stewardV2: true,
            peerSessions: [{ label: 'peer-1', project: 'happy', sameProject: true, status: 'completed_unread', ageMinutes: 5 }],
        }, prefs);
        expect(radarPrompt.systemPrompt).toContain('READ-ONLY metadata radar');
        expect(radarPrompt.userPrompt).toContain('"label":"peer-1"');
        expect(radarPrompt.userPrompt).toContain('"project":"happy"');

        // v1 get_state negotiates away commentary suggestions so older apps never fail Zod validation,
        // while v2 get_state preserves commentary intact.
        const v1State = await service.handle({ action: 'get_state', sessionId: 'v2-sess' });
        expect(v1State.success).toBe(true);
        if (v1State.success && v1State.state) {
            expect(v1State.state.recentLogs.some(l => l.suggestion?.kind === 'commentary')).toBe(false);
        }
        const v2State = await service.handle({ action: 'get_state', stewardV2: true, sessionId: 'v2-sess' });
        expect(v2State.success).toBe(true);
        if (v2State.success && v2State.state) {
            expect(v2State.state.recentLogs.some(l => l.suggestion?.kind === 'commentary')).toBe(true);
        }

        // Explicit refusal phrased as "do not start a review" suppresses handoff dispatch.
        const refused = parseStewardJudgeOutput(
            JSON.stringify({ decision: 'suggest', kind: 'handoff', work: 'review', reason: 'r', ctaLabel: 'Review', prefillText: 'p', summary: 's' }),
            { ...base, recentMessages: [{ role: 'user', text: 'Please do not start a review yet, just explain.' }, { role: 'assistant', text: 'Explained.' }] },
            prefs,
        );
        expect(refused.outcome).toBe('silent');

        // Untrusted model memoryKey ("suggest-delegate") on commentary is isolated into commentary namespace
        // and thumbs-downing it must NEVER suppress real delegate suggestions.
        reply = {
            decision: 'suggest',
            kind: 'commentary',
            reason: '短评：别忘了补边界校验。',
            memoryKey: 'suggest-delegate',
            summary: '短评',
        };
        const untrustedNote = await service.handle({
            ...base,
            stewardV2: true,
            requestId: 'v2-untrusted-key',
            sessionId: 'v2-sess-3',
            turnId: 'turn-untrusted-1',
        });
        expect(untrustedNote.success && untrustedNote.record?.suggestion?.memoryKey).toBe('commentary:suggest-delegate');
        if (untrustedNote.success && untrustedNote.record) {
            const fb = await service.handle({
                action: 'record_feedback',
                stewardV2: true,
                logId: untrustedNote.record.id,
                feedback: 'down',
                sessionId: 'v2-sess-3',
            });
            expect(fb.success && fb.memory?.key.startsWith('commentary:')).toBe(true);
        }
        reply = {
            decision: 'suggest',
            kind: 'delegate',
            work: 'backend',
            reason: '方向明确，可以直接派发后端实现。',
            ctaLabel: '派发实现',
            prefillText: '按方案实现后端接口',
            summary: '派发后端实现',
        };
        const delegateAfter = await service.handle({
            ...base,
            stewardV2: true,
            requestId: 'v2-delegate-after-note',
            sessionId: 'v2-sess-3',
            turnId: 'turn-untrusted-2',
        });
        expect(delegateAfter.success && delegateAfter.record?.outcome).toBe('suggested');
        expect(delegateAfter.success && delegateAfter.record?.suggestion?.kind).toBe('delegate');

        await service.dispose();
    });
    it('accounts for durable dispatch before the app replies and deduplicates replays and legacy acknowledgments', async () => {
        const dir = await makeTempDir();
        const executor = vi.fn<StewardJudgeExecutor>(async () => ({ text: JSON.stringify(decision),
            usage: { inputTokens: 112, cachedInputTokens: 0, outputTokens: 48, reported: true } }));
        let persisted: string | undefined;
        const options = { baseDir: dir, executor, hasStewardAssignment: (parent: string, id: string) =>
            parent === base.sessionId && persisted === id };
        const service = createStewardService(options);
        const proposal = await service.handle(base);
        if (!proposal.success || !proposal.record?.suggestion?.assignment) throw Error('Expected proposal');
        const logId = proposal.record.id;
        const request = {
            action: 'start' as const, protocolVersion: 4 as const, intent: 'explicit' as const,
            parentSessionId: base.sessionId, requestId: logId, prompt: 'Review', attachParentHistory: true,
            steward: { work: 'review' as const, connection: 'magpie' as const, project: base.projectPath, profileId: null },
            route: { agent: 'codex' as const, model: 'gpt-6.3-astra', effort: 'max' },
        };
        const state = async () => {
            const response = await service.handle({ action: 'get_state', sessionId: base.sessionId });
            if (!response.success || !response.state) throw Error('Expected state');
            return response.state;
        };
        const start = vi.fn(async () => { persisted = logId; return { success: true, taskId: 'task' }; });
        expect((await service.dispatchAssignment({ ...request, parentSessionId: 'wrong' }, start)).success).toBe(false);
        expect(start).not.toHaveBeenCalled();
        expect((await service.dispatchAssignment(request, async () => ({ success: false, error: 'rejected' }))).success).toBe(false);
        expect((await state()).stats.all.accepted).toBe(0);
        await service.dispatchAssignment(request, start);
        // Read disk before any other RPC. The client may never see the response.
        const saved = JSON.parse(await readFile(join(dir, 'steward-state.json'), 'utf8'));
        expect(saved.logs[0].outcome).toBe('accepted');
        expect(saved.usage.all.accepted).toBe(1);
        expect((await service.dispatchAssignment(request, start)).success).toBe(true);
        await service.handle({ action: 'record_outcome', logId, outcome: 'accepted' });
        expect((await state()).stats.all.accepted).toBe(1);
        expect((await state()).memories).toEqual([]);
        service.dispose();

        // Simulate a crash between committing the task and saving its outcome.
        persisted = undefined;
        const next = createStewardService(options);
        const fresh = await next.handle({ ...base, sessionId: 'two', requestId: 'route-next', turnId: 'turn-next' });
        if (!fresh.success || !fresh.record?.suggestion?.assignment) throw Error('Expected another proposal');
        next.dispose();
        const second = { ...request, parentSessionId: 'two', requestId: fresh.record.id };
        const failing = createStewardService({ ...options, hasStewardAssignment: (parent, id) =>
            parent === 'two' && id === persisted });
        const write = vi.spyOn(StewardStore.prototype, 'recordOutcome').mockRejectedValueOnce(new Error('write failed'));
        try {
            const ack = await failing.dispatchAssignment(second, async () => {
                persisted = second.requestId;
                return { success: true, taskId: 'second' };
            });
            expect(ack).toMatchObject({ success: true, taskId: 'second' });
            expect(write).toHaveBeenCalledOnce();
        } finally {
            write.mockRestore();
            failing.dispose();
        }
        const restored = createStewardService({ ...options, hasStewardAssignment: (parent, id) =>
            parent === 'two' && id === persisted });
        const snapshots = await Promise.all([1, 2].map(() => restored.handle({ action: 'get_state' })));
        for (const snapshot of snapshots) {
            expect(snapshot.success && snapshot.state?.stats.all.accepted).toBe(2);
            expect(snapshot.success && snapshot.state?.memories).toEqual([]);
        }
        restored.dispose();
    });

    it('persists scoped settings and does not infer preference from accepting an assignment', async () => {
        const dir = await makeTempDir();
        const executor = vi.fn<StewardJudgeExecutor>(async () => ({ text: JSON.stringify(decision),
            usage: { inputTokens: 112, cachedInputTokens: 0, outputTokens: 48, reported: true } }));
        const service = createStewardService({ baseDir: dir, executor });
        const route = { connection: 'antigravity' as const, model: 'gemini-4-neon', effort: 'high' };
        await service.handle({ action: 'update_config', patch: { routingChange: { action: 'set', work: 'review', project: base.projectPath, route } } });
        service.dispose();
        const restored = createStewardService({ baseDir: dir, executor });
        const res = await restored.handle(base);
        if (!res.success || !res.record) throw new Error('Expected assignment');
        expect(res.record.suggestion?.assignment?.route).toEqual(route);
        const active = await restored.handle({ action: 'get_state', sessionId: base.sessionId });
        if (!active.success || !active.state) throw new Error('Expected current proposal');
        const start = {
            action: 'start' as const, parentSessionId: base.sessionId, requestId: res.record.id,
            steward: { work: 'review' as const, connection: 'codex' as const, project: base.projectPath, profileId: null },
            route: { agent: 'codex' as const, model: 'gpt-6.3-astra', effort: 'high' }, prompt: 'Review', attachParentHistory: true,
        };
        expect(isCurrentAssignment(active.state, start)).toBe(true);
        expect(isCurrentAssignment(active.state, { ...start, parentSessionId: 'other' })).toBe(false);
        expect(isCurrentAssignment(active.state, { ...start, route: { ...start.route, model: 'deepseek/DeepSeek-V4.1-Flash' } })).toBe(false);
        expect(isCurrentAssignment({ ...active.state, config: { ...active.state.config, routing: undefined } }, start)).toBe(false);
        await restored.handle({ action: 'record_outcome', logId: res.record.id, outcome: 'accepted' });
        const state = await restored.handle({ action: 'get_state', sessionId: base.sessionId });
        if (!state.success) throw new Error('Expected snapshot');
        expect(state.state?.modelRouting).toBe(true);
        expect(isCurrentAssignment(state.state!, start)).toBe(false);
        expect(state.state?.memories).toEqual([]);
        const other = await restored.handle({ ...base, projectPath: '/repo/two', sessionId: 'two', requestId: 'route-2' });
        expect(other.success && other.record?.suggestion?.assignment?.route.model).toBe('gpt-6.3-astra');
        restored.dispose();
    });

    it('injects daemon review context, honors isolated only for review, and allows blind review dispatch', async () => {
        const dir = await makeTempDir();
        const prompts: string[] = [];
        let judgeReply = {
            ...decision,
            work: 'review' as const,
            isolated: true,
            reason: '一审仍有未收口 P1 且方案尚未验证兜底路径，建议独立盲审。',
            prefillText: 'Read-only blind review of auth.ts: verify fallback path and return paws-verdict.',
        };
        const executor = vi.fn<StewardJudgeExecutor>(async (input) => {
            prompts.push(input.userPrompt);
            return {
                text: JSON.stringify(judgeReply),
                usage: { inputTokens: 120, cachedInputTokens: 0, outputTokens: 50, reported: true },
            };
        });
        let persisted: string | undefined;
        const service = createStewardService({
            baseDir: dir,
            executor,
            hasStewardAssignment: (parent, id) => parent === base.sessionId && persisted === id,
            getSessionReviewContext: (parent) => parent === base.sessionId ? {
                reviewRounds: 1,
                recentDelegations: [{
                    title: 'Plan Review',
                    agent: 'codex',
                    status: 'completed',
                    readOnly: true,
                    isolated: false,
                    versionCount: 1,
                    finishedAt: 1_700_000_000_000,
                    verdict: {
                        decision: 'request-changes',
                        summary: 'Fallback path unverified',
                        p0: 0,
                        p1: 2,
                        p2: 0,
                        topFindings: [{ severity: 'P1', title: 'Fallback skips guard', evidence: 'auth.ts:88' }],
                    },
                }],
            } : null,
        });

        const proposal = await service.handle(base);
        if (!proposal.success || !proposal.record?.suggestion?.assignment) throw new Error('Expected blind review proposal');
        expect(proposal.record.suggestion.assignment.isolated).toBe(true);
        const sentPayload = JSON.parse(prompts[0]);
        expect(sentPayload.reviewContext).toMatchObject({
            reviewRounds: 1,
            recentDelegations: [expect.objectContaining({
                verdict: expect.objectContaining({ decision: 'request-changes', p1: 2 }),
            })],
        });

        const blindDispatch = {
            action: 'start' as const, protocolVersion: 4 as const, intent: 'explicit' as const,
            parentSessionId: base.sessionId, requestId: proposal.record.id, prompt: 'Blind review brief',
            attachParentHistory: false,
            steward: { work: 'review' as const, connection: 'magpie' as const, project: base.projectPath, profileId: null },
            route: { agent: 'codex' as const, model: 'gpt-6.3-astra', effort: 'max' },
        };
        const dispatched = await service.dispatchAssignment(blindDispatch, async () => {
            persisted = blindDispatch.requestId;
            return { success: true, taskId: 'blind-task' };
        });
        expect(dispatched).toMatchObject({ success: true, taskId: 'blind-task' });
        const afterAccept = await service.handle({ action: 'get_state', sessionId: base.sessionId });
        expect(afterAccept.success && afterAccept.state?.blindReviewSupported).toBe(true);
        expect(afterAccept.success && afterAccept.state?.stats.all.accepted).toBe(1);

        // Non-review delegate ignores isolated=true and also tolerates isolated=null without dropping the suggestion.
        judgeReply = {
            decision: 'suggest',
            kind: 'delegate',
            work: 'backend',
            isolated: null,
            reason: '派发后端实现',
            ctaLabel: '派发后端',
            prefillText: 'Implement backend handler',
            summary: '派发后端',
        } as unknown as typeof judgeReply;
        const nonReview = await service.handle({ ...base, requestId: 'req-backend', turnId: 'turn-backend' });
        if (!nonReview.success || !nonReview.record?.suggestion?.assignment) throw new Error('Expected backend proposal');
        expect(nonReview.record.suggestion.assignment.isolated).toBeUndefined();
        const activeState = await service.handle({ action: 'get_state', sessionId: base.sessionId });
        if (!activeState.success || !activeState.state) throw new Error('Expected active state');
        expect(isCurrentAssignment(activeState.state, {
            ...blindDispatch,
            requestId: nonReview.record.id,
            steward: { ...blindDispatch.steward, work: 'backend' },
            attachParentHistory: false,
        })).toBe(false);
        expect(isCurrentAssignment(activeState.state, {
            ...blindDispatch,
            requestId: nonReview.record.id,
            steward: { ...blindDispatch.steward, work: 'backend' },
            attachParentHistory: true,
        })).toBe(true);

        await service.dispose();
    });
});
