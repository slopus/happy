import { describe, expect, it } from 'vitest';
import { parseReviewVerdictResult } from '@/daemon/delegation/verdict';
import { buildChildSessionMailPrompt, createDelegationPromptLifecycle } from './delegationPrompt';

describe('delegation discovery and child session mail prompt', () => {
    it('discovers live roles for a parent with async mailbox guidance and keeps prompt available until sent', () => {
        const lifecycle = createDelegationPromptLifecycle({ delegatedChild: false });
        const prompt = lifecycle.getPrompt();
        expect(prompt).toContain('agent_roles with action="list"');
        expect(prompt).toContain('explicit user role/executor choice first');
        expect(prompt).toContain('autoDelegate=true');
        expect(prompt).toContain('autoDelegate=false requires an explicit user request');
        expect(prompt).toContain('Save, change, or delete roles only when the user asks');
        expect(prompt).toContain('returned taskId for revisions');
        expect(prompt).toContain('<paws-session-mail>');
        expect(prompt).toContain('send_session_message');
        expect(prompt).toContain('REVISION_LIMIT_REACHED');
        expect(prompt).toContain('NEVER bypass the limit via terminal codex exec');
        expect(prompt).toContain('```paws-verdict fenced JSON block in the final reply');
        expect(prompt).toContain('"checks" is optional and MUST be an object using only build/typecheck/tests/testSummary');
        expect(prompt).toContain('no extra top-level keys');
        // Never emit non-JSON TypeScript optional syntax inside the JSON schema snippet
        expect(prompt).not.toContain('"build"?:');
        expect(prompt).not.toContain('the delegation call waits for an outcome');
        expect(lifecycle.getPrompt()).toBe(prompt);
        lifecycle.markPromptSent();
        expect(lifecycle.getPrompt()).toBeUndefined();
    });

    it('never enables nested delegation for a delegated child and provides child mailbox guidance when parentSessionId is supplied', () => {
        const silent = createDelegationPromptLifecycle({ delegatedChild: true });
        expect(silent.getPrompt()).toBeUndefined();
        silent.markPromptSent();
        expect(silent.getPrompt()).toBeUndefined();

        const child = createDelegationPromptLifecycle({ delegatedChild: true, parentSessionId: 'parent-1', taskId: 'task-1' });
        const childPrompt = child.getPrompt();
        expect(childPrompt).toContain('parent-1');
        expect(childPrompt).toContain('report_task_done');
        expect(childPrompt).toContain('send_session_message');
        expect(childPrompt).toContain('Delegating further tasks is disabled');
        expect(childPrompt).toContain('end your final reply with a ```paws-verdict fenced JSON block');
        expect(childPrompt).toContain('"checks" is optional and MUST be an object using only build/typecheck/tests/testSummary');
        expect(childPrompt).not.toContain('"build"?:');
        expect(childPrompt).toBe(buildChildSessionMailPrompt({ parentSessionId: 'parent-1', taskId: 'task-1' }));
        // Non-delegated independent child sessions (without taskId) stay concise without verdict boilerplate
        expect(buildChildSessionMailPrompt({ parentSessionId: 'parent-1' })).not.toContain('paws-verdict');

        // Confirm an example following the prompt contract parses cleanly as valid
        const sampleReply = [
            'Reviewed diff and ran tests.',
            '```paws-verdict',
            JSON.stringify({
                decision: 'approve-with-notes',
                summary: 'No blocking issues',
                checks: { build: 'pass', typecheck: 'pass', tests: 'pass', testSummary: '18/18 passed' },
                findings: [{ id: 'P2-1', severity: 'P2', title: 'Nit', impact: 'Minor readability', evidence: 'calc.js:9', suggestedFix: 'Rename var' }],
            }),
            '```',
        ].join('\n');
        expect(parseReviewVerdictResult(sampleReply)).toMatchObject({ status: 'valid' });

        child.markPromptSent();
        expect(child.getPrompt()).toBeUndefined();
    });
});
