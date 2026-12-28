/** Draft validation shared by the task editor and its non-visual tests. */
import {
    ScheduleRuleSchema,
    ScheduledTaskConfigSchema,
    scheduledDateTimeAt,
    type ScheduleRule,
    type ScheduledTaskAgent,
    type ScheduledTaskConfig,
} from '@slopus/happy-wire';

export interface ScheduleDraft {
    title: string;
    prompt: string;
    machineId: string;
    directory: string;
    agent: ScheduledTaskAgent;
    model: string;
    effort: string;
    permissionMode: ScheduledTaskConfig['permissionMode'];
    repeat: ScheduleRule['type'];
    date: string;
    time: string;
    timezone: string;
    intervalUnit: 'minutes' | 'hours';
    minutes: string;
    hours: string;
    intervalAnchor?: number;
    weekdays: number[];
    newChatEachRun: boolean;
    resetBinding: boolean;
    conversationSessionId: string | null;
    notificationPolicy: 'all' | 'important' | 'none';
    codexAccountProfileId?: string;
}

export function localScheduleDateTime(at: number, timezone: string): { date: string; time: string } {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(at);
    const part = (key: string) => parts.find(p => p.type === key)!.value;
    return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
}

export function createScheduleDraft(now = Date.now()): ScheduleDraft {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    return {
        title: '',
        prompt: '',
        machineId: '',
        directory: '',
        agent: 'codex',
        model: '',
        effort: '',
        permissionMode: 'read-only',
        repeat: 'daily',
        date: localScheduleDateTime(now + 120000, timezone).date,
        time: '09:00',
        timezone,
        intervalUnit: 'hours',
        minutes: '5',
        hours: '1',
        weekdays: [1],
        newChatEachRun: false,
        resetBinding: false,
        conversationSessionId: null,
        notificationPolicy: 'important',
    };
}

export function mapSessionFlavorToScheduledAgent(flavor?: string | null): ScheduledTaskAgent {
    const normalized = (flavor ?? '').trim().toLowerCase();
    if (normalized === 'claude') return 'claude';
    if (normalized === 'antigravity') return 'antigravity';
    return 'codex';
}

export function isCompatibleScheduledSessionFlavor(flavor?: string | null): boolean {
    const normalized = (flavor ?? '').trim().toLowerCase();
    return normalized === 'codex' || normalized === 'claude' || normalized === 'antigravity';
}

export function prepareScheduleDraft(
    draft: ScheduleDraft,
    now: number,
    previous?: {
        config: ScheduledTaskConfig;
        machineId: string;
        conversationSessionId?: string | null;
        boundSessionAgent?: ScheduledTaskAgent;
    },
) {
    if (!draft.machineId || !/^(\/|[A-Za-z]:[\\/]|\\\\)/.test(draft.directory)) throw new Error('invalid-directory');
    const config = ScheduledTaskConfigSchema.parse({
        title: draft.title,
        prompt: draft.prompt,
        directory: draft.directory,
        agent: draft.agent,
        permissionMode: draft.permissionMode,
        ...(draft.model ? { model: draft.model } : {}),
        ...(draft.effort ? { effort: draft.effort } : {}),
        ...(draft.agent === 'codex' && draft.codexAccountProfileId ? { codexAccountProfileId: draft.codexAccountProfileId } : {}),
        ...(previous?.config.silentWhenNoop ? { silentWhenNoop: true } : {}),
    });
    const keepingSameBoundSession = Boolean(
        !draft.newChatEachRun
        && draft.conversationSessionId
        && draft.conversationSessionId === (previous?.conversationSessionId ?? null),
    );
    const previousEffectiveAgent = keepingSameBoundSession && previous?.boundSessionAgent
        ? previous.boundSessionAgent
        : previous?.config.agent;
    const previousEffectiveCodexProfile = keepingSameBoundSession && previous?.boundSessionAgent && previous.boundSessionAgent !== 'codex'
        ? undefined
        : previous?.config.codexAccountProfileId;
    const bindingTargetChanged = Boolean(
        previous && (
            previous.machineId !== draft.machineId
            || previousEffectiveAgent !== config.agent
            || previous.config.directory !== config.directory
            || previousEffectiveCodexProfile !== config.codexAccountProfileId
        ),
    );
    const switchingToExplicitSession = Boolean(
        !draft.newChatEachRun
        && draft.conversationSessionId
        && draft.conversationSessionId !== (previous?.conversationSessionId ?? null),
    );
    if (bindingTargetChanged && !draft.resetBinding && !draft.newChatEachRun && !switchingToExplicitSession) {
        throw new Error('binding-reset-required');
    }
    let rule: ScheduleRule;
    if (draft.repeat === 'webhook') {
        rule = ScheduleRuleSchema.parse({ type: 'webhook', timezone: draft.timezone });
    } else if (draft.repeat === 'once') {
        const at = scheduledDateTimeAt(draft.date, draft.time, draft.timezone);
        if (at === null) throw new Error('invalid-time');
        if (at <= now) throw new Error('time-must-be-future');
        rule = { type: 'once', at, timezone: draft.timezone };
    } else if (draft.repeat === 'interval') {
        if (draft.intervalUnit === 'minutes') {
            const minutes = Number(draft.minutes);
            rule = ScheduleRuleSchema.parse({
                type: 'interval',
                minutes,
                anchor: draft.intervalAnchor ?? now + minutes * 60_000,
                timezone: draft.timezone,
            });
        } else {
            const hours = Number(draft.hours);
            rule = ScheduleRuleSchema.parse({
                type: 'interval',
                hours,
                anchor: draft.intervalAnchor ?? now + hours * 3_600_000,
                timezone: draft.timezone,
            });
        }
    } else {
        rule = ScheduleRuleSchema.parse({
            type: draft.repeat,
            time: draft.time,
            timezone: draft.timezone,
            ...(draft.repeat === 'weekly' ? { weekdays: draft.weekdays } : {}),
        });
    }
    const conversationSessionId = draft.newChatEachRun ? null : draft.conversationSessionId;
    return { config, rule, resetBinding: draft.resetBinding, conversationSessionId };
}
