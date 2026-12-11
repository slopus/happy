import { describe, expect, it } from 'vitest';
import { MessageMetaSchema } from './types';

describe('MessageMetaSchema', () => {
  it('preserves reasoning effort metadata', () => {
    const meta = MessageMetaSchema.parse({
      model: 'gpt-5.5',
      effort: 'xhigh',
    });

    expect(meta).toMatchObject({
      model: 'gpt-5.5',
      effort: 'xhigh',
    });
  });

  it('preserves edited user message metadata', () => {
    const meta = MessageMetaSchema.parse({ editedFromMessageId: 'message-1' });

    expect(meta.editedFromMessageId).toBe('message-1');
  });

  it('preserves sessionMail and displayText metadata', () => {
    const meta = MessageMetaSchema.parse({
      sentFrom: 'paws-session-mail',
      displayText: '[来自 codex · Worker] Done\n\nSummary',
      sessionMail: {
        mailId: 'mail_1',
        kind: 'task_done',
        fromSessionId: 'child-1',
        fromTitle: 'Worker',
        fromAgent: 'codex',
        toSessionId: 'parent-1',
        taskId: 'task-1',
        subject: 'Done',
        autoFallback: true,
        hopCount: 1,
      },
    });

    expect(meta.sessionMail?.mailId).toBe('mail_1');
    expect(meta.displayText).toContain('Summary');
  });
});
