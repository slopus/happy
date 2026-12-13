import { describe, expect, it } from 'vitest';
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
        expect(childPrompt).toBe(buildChildSessionMailPrompt({ parentSessionId: 'parent-1', taskId: 'task-1' }));
        child.markPromptSent();
        expect(child.getPrompt()).toBeUndefined();
    });
});
