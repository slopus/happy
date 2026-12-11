import { describe, expect, it } from 'vitest';
import { MessageMetaSchema } from './typesMessageMeta';

describe('MessageMetaSchema', () => {
    it('accepts arbitrary permission mode keys', () => {
        const parsed = MessageMetaSchema.parse({
            permissionMode: 'team-custom-mode',
            permissionModeExplicit: true,
            model: 'custom-model',
        });

        expect(parsed.permissionMode).toBe('team-custom-mode');
        expect(parsed.permissionModeExplicit).toBe(true);
        expect(parsed.model).toBe('custom-model');
    });

    it('preserves the user message replaced by an edited resend', () => {
        const parsed = MessageMetaSchema.parse({ editedFromMessageId: 'message-1' });

        expect(parsed.editedFromMessageId).toBe('message-1');
    });

    it('preserves sessionMail metadata for cross-session async mailbox messages', () => {
        const parsed = MessageMetaSchema.parse({
            sentFrom: 'paws-session-mail',
            displayText: '[来自 codex · Audit] Done\n\nAll green',
            sessionMail: {
                mailId: 'mail_abc',
                kind: 'task_done',
                fromSessionId: 'child-1',
                fromTitle: 'Audit',
                fromAgent: 'codex',
                toSessionId: 'parent-1',
                taskId: 'task-1',
                subject: 'Done',
                autoFallback: false,
                hopCount: 1,
            },
        });

        expect(parsed.sessionMail).toMatchObject({
            mailId: 'mail_abc',
            kind: 'task_done',
            fromSessionId: 'child-1',
            toSessionId: 'parent-1',
            hopCount: 1,
        });
        expect(parsed.displayText).toContain('All green');
    });
});
