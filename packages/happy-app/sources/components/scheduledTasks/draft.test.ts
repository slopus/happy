import { expect, it } from 'vitest';
import {
    createScheduleDraft,
    isCompatibleScheduledSessionFlavor,
    mapSessionFlavorToScheduledAgent,
    prepareScheduleDraft,
} from './draft';

it('validates a future local date and preserves a fixed interval anchor on edits', () => {
    const now = Date.parse('2026-11-23T00:00:00Z');
    const draft = { ...createScheduleDraft(now), title: 'News', prompt: 'Summarize news', machineId: 'machine', directory: '/work',
        repeat: 'once' as const, date: '2026-11-23', time: '09:00', timezone: 'Asia/Shanghai' };
    expect(prepareScheduleDraft(draft, now).rule).toEqual({ type: 'once', at: Date.parse('2026-11-23T01:00:00Z'), timezone: 'Asia/Shanghai' });
    expect(() => prepareScheduleDraft({ ...draft, time: '07:00' }, now)).toThrow('time-must-be-future');
    expect(() => prepareScheduleDraft({ ...draft, prompt: '  ' }, now)).toThrow();
    expect(prepareScheduleDraft({ ...draft, repeat: 'interval', hours: '2', intervalAnchor: now - 1000 }, now).rule)
        .toEqual({ type: 'interval', hours: 2, anchor: now - 1000, timezone: 'Asia/Shanghai' });
});
it('requires an explicit conversation reset for incompatible fixed-session changes', () => {
    const draft = { ...createScheduleDraft(1000), title: 'Task', prompt: 'Go', machineId: 'machine', directory: '/new' };
    const previous = { agent: 'codex' as const, directory: '/old', permissionMode: 'read-only' as const, title: 'Task', prompt: 'Go' };
    expect(() => prepareScheduleDraft(draft, 1000, { config: previous, machineId: 'machine' })).toThrow('binding-reset-required');
    expect(prepareScheduleDraft({ ...draft, resetBinding: true }, 1000, { config: previous, machineId: 'machine' }).resetBinding).toBe(true);
});

it('supports minute intervals, webhook rules, verified agents, yolo permission, and existing session bindings', () => {
    const now = Date.parse('2026-11-23T00:00:00Z');
    const minuteDraft = {
        ...createScheduleDraft(now),
        title: 'PR monitor',
        prompt: 'Check PR every 5 minutes',
        machineId: 'machine',
        directory: '/work',
        agent: 'claude' as const,
        permissionMode: 'yolo' as const,
        repeat: 'interval' as const,
        intervalUnit: 'minutes' as const,
        minutes: '5',
        conversationSessionId: 'session-cr-1',
        timezone: 'Asia/Shanghai',
    };
    const preparedMinute = prepareScheduleDraft(minuteDraft, now);
    expect(preparedMinute.rule).toEqual({ type: 'interval', minutes: 5, anchor: now + 300_000, timezone: 'Asia/Shanghai' });
    expect(preparedMinute.config.agent).toBe('claude');
    expect(preparedMinute.config.permissionMode).toBe('yolo');
    expect(preparedMinute.conversationSessionId).toBe('session-cr-1');

    const webhookDraft = {
        ...createScheduleDraft(now),
        title: 'Video card webhook',
        prompt: 'Extract {{body.url}} into a card',
        machineId: 'machine',
        directory: '/work',
        agent: 'codex' as const,
        repeat: 'webhook' as const,
        timezone: 'UTC',
    };
    const preparedWebhook = prepareScheduleDraft(webhookDraft, now);
    expect(preparedWebhook.rule).toEqual({ type: 'webhook', timezone: 'UTC' });
    expect(preparedWebhook.config.agent).toBe('codex');

    expect(mapSessionFlavorToScheduledAgent('antigravity')).toBe('antigravity');
    expect(isCompatibleScheduledSessionFlavor('antigravity')).toBe(true);
    expect(isCompatibleScheduledSessionFlavor('opencode')).toBe(false);
    const preparedAntigravity = prepareScheduleDraft({
        ...createScheduleDraft(now),
        title: 'AGY check',
        prompt: 'Check status',
        machineId: 'machine',
        directory: '/work',
        agent: 'antigravity',
        model: 'gemini-4-neon',
        effort: 'high',
        newChatEachRun: true,
        timezone: 'UTC',
    }, now);
    expect(preparedAntigravity.config.agent).toBe('antigravity');
    expect(preparedAntigravity.config.model).toBe('gemini-4-neon');
    expect(preparedAntigravity.config.effort).toBe('high');
    expect(preparedAntigravity.conversationSessionId).toBeNull();
});
