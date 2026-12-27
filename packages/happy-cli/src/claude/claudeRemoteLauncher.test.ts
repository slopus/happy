import { describe, expect, it, vi } from 'vitest';
import { query, type Options, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { claudeRemoteLauncher } from './claudeRemoteLauncher';
import type { Session } from './session';
import type { EnhancedMode } from './loop';
import { MessageQueue2 } from '@/utils/MessageQueue2';
import { hashObject } from '@/utils/deterministicJson';
import { AUTOMATION_DELIVERY_PROMPT } from '@/prompt/automationDeliveryPrompt';

vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
    ...await original<typeof import('@anthropic-ai/claude-agent-sdk')>(),
    query: vi.fn(),
}));

describe('Claude model changes across provider restarts', () => {
    it('reports a routing epoch reset only when the queued clear resets the provider session', async () => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const clearSessionId = vi.fn(() => { void handlers.get('switch')!(); });
        const onSessionReset = vi.fn(() => {
            expect(clearSessionId).toHaveBeenCalledOnce();
        });
        const client = {
            sessionId: 'clear-epoch-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
            resetContextUsage: vi.fn(),
        };
        queue.pushIsolated('/clear', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), clearSessionId, onSessionReset,
        } as unknown as Session;
        expect(onSessionReset).not.toHaveBeenCalled();
        await claudeRemoteLauncher(session);
        expect(onSessionReset).toHaveBeenCalledOnce();
        // The context meter forgets the old conversation's windows too (Saycode specs/desktop-chat-context-window-meter R6).
        expect(client.resetContextUsage).toHaveBeenCalledOnce();
    });

    it.each(['model', 'effort', 'boundary-model', 'boundary-effort'] as const)('applies consecutive %s changes at the SDK boundary', async (field) => {
        const modes: EnhancedMode[] = field.endsWith('model')
            ? ['claude-sonnet-5', 'claude-fable-5-2', 'claude-opus-5', 'claude-opus-5'].map(model => ({ permissionMode: 'default', model }))
            : ['low', 'high', 'medium', 'medium'].map(effort => ({ permissionMode: 'default', model: 'claude-opus-5', effort: effort as EnhancedMode['effort'] }));
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const received: Array<{ text: unknown; model: Options['model']; effort: Options['effort'] }> = [];
        const launches: Options[] = [];
        const boundary = field.startsWith('boundary-');
        const resolveMode = () => boundary ? { model: modes[received.length].model!, effort: modes[received.length].effort ?? null } : null;
        const onModeApplied = vi.fn((_ids: string[] | undefined, _executionId: string) => resolveMode());
        const onModeResolved = vi.fn(resolveMode);
        const queuedMode = (index: number) => boundary ? modes[0] : modes[index];
        let metadata: Record<string, any> = {};
        const snapshots: any[] = [];
        const client = {
            sessionId: 'model-switch-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn((update) => {
                metadata = update(metadata);
                if (metadata.claudeBackgroundTasks) snapshots.push(metadata.claudeBackgroundTasks);
            }), getMetadata: () => metadata,
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            launches.push(options!);
            const generation = launches.length;
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [] };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    received.push({ text: message.message.content, model: options?.model, effort: options?.effort });
                    yield { type: 'system', subtype: 'background_tasks_changed', tasks: [
                        { task_id: `bg-${generation}`, task_type: 'local_bash', description: 'server' },
                        { task_id: 'watcher', task_type: 'local_bash', description: 'watch', ambient: true },
                    ] };
                    // The work ends before the next message, which a provider with live work would
                    // answer in place; the last turn's work is still live when the session ends.
                    if (received.length < modes.length) {
                        // No task_notification: the full empty snapshot must clear it.
                        yield { type: 'system', subtype: 'background_tasks_changed', tasks: [] };
                        // Bookends may arrive after a newer full snapshot; do not resurrect it.
                        yield { type: 'system', subtype: 'task_started', task_id: `bg-${generation}`, description: 'server' };
                    }
                    yield { type: 'result', subtype: 'success' , result: '', is_error: false, uuid: `result-${received.length}` };
                    if (received.length === modes.length) {
                        void handlers.get('switch')!();
                        return;
                    }
                    queue.push(`turn-${received.length}`, queuedMode(received.length), undefined, [`req-${received.length}`]);
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('turn-0', queuedMode(0), undefined, ['req-0']);
        const lessonReviewLifecycle = { controller: new AbortController(), completedAssistantTurns: 0 };
        const cancelLessonReview = vi.fn(() => lessonReviewLifecycle.controller.abort());
        const guidance = vi.fn(async () => 'checkpoint test guidance');
        const session = {
            checkpointComposition: { agentReader: { guidance } },
            lessonReviewLifecycle, cancelLessonReview,
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(), onModeApplied, onModeResolved,
        } as unknown as Session;
        await claudeRemoteLauncher(session);
        expect(received).toEqual(modes.map((mode, index) => ({ text: `turn-${index}`, model: mode.model, effort: mode.effort })));
        expect(launches).toHaveLength(3);
        expect(guidance).toHaveBeenCalledTimes(3);
        for (const launch of launches) expect(launch.systemPrompt).toMatchObject({ append: expect.stringContaining('checkpoint test guidance') });
        expect(onModeApplied.mock.calls.map(([ids]) => ids)).toEqual(modes.map((_, i) => [`req-${i}`]));
        expect(new Set(onModeApplied.mock.calls.map(([, id]) => id)).size).toBe(modes.length);
        expect(snapshots.filter(s => s.tasks === null && s.available).length).toBeGreaterThanOrEqual(3);
        expect(snapshots).toContainEqual(expect.objectContaining({ tasks: [expect.objectContaining({ taskId: 'bg-1', label: 'server', kind: 'shell' })], available: true }));
        expect(snapshots).toContainEqual(expect.objectContaining({ tasks: [], available: false }));
        expect(snapshots.at(-1)).toEqual(expect.objectContaining({ tasks: [expect.objectContaining({ taskId: 'bg-3', label: 'server', kind: 'shell' })], available: false }));
        expect(lessonReviewLifecycle.completedAssistantTurns).toBe(modes.length);
        expect(cancelLessonReview).toHaveBeenCalled();
        expect(lessonReviewLifecycle.controller.signal.aborted).toBe(true);
        expect(client.sendSessionEvent).not.toHaveBeenCalledWith(expect.objectContaining({ message: 'Process exited unexpectedly' }));
    });

    it('answers a message whose settings changed in the running provider while its background work is live', async () => {
        // A provider with live background work does not exit when its input ends, so a restart
        // for new settings used to leave every later message unanswered until that work ended.
        const before: EnhancedMode = { permissionMode: 'default', model: 'claude-sonnet-5', effort: 'low', appendSystemPrompt: 'turn context A' };
        const after: EnhancedMode = { ...before, model: 'claude-fable-5-2', effort: 'high', appendSystemPrompt: 'turn context B' };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const received: Array<{ text: unknown; generation: number }> = [];
        const launches: Options[] = [];
        const engineChanges: unknown[] = [];
        const client = {
            sessionId: 'background-mode-change-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            launches.push(options!);
            const generation = launches.length;
            let backgroundWorkLive = false;
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [] };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    received.push({ text: message.message.content, generation });
                    if (received.length === 1) {
                        backgroundWorkLive = true;
                        yield { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'ci-watch', task_type: 'local_bash', description: 'watch CI' }] };
                    }
                    if (received.length === 2) {
                        backgroundWorkLive = false;
                        yield { type: 'system', subtype: 'background_tasks_changed', tasks: [] };
                    }
                    yield { type: 'result', subtype: 'success', result: '', is_error: false, uuid: `result-${received.length}` };
                    if (received.length === 3) {
                        void handlers.get('switch')!();
                        return;
                    }
                    queue.push(`turn-${received.length}`, after);
                }
                // Like Claude Code: an ended input does not end a process whose background work runs.
                if (backgroundWorkLive) await new Promise((resolve) => options!.abortController!.signal.addEventListener('abort', resolve));
            })();
            return Object.assign(response, {
                mcpServerStatus: async () => [], setPermissionMode: async () => {},
                setModel: async (model?: string) => { engineChanges.push({ model }); },
                applyFlagSettings: async (settings: unknown) => { engineChanges.push(settings); },
            }) as unknown as ReturnType<typeof query>;
        });
        queue.push('turn-0', before);
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
        } as unknown as Session;
        await claudeRemoteLauncher(session);
        // Answered by the live provider with its engine switched in place; the prompt waits for a restart.
        expect(received).toEqual([
            { text: 'turn-0', generation: 1 },
            { text: 'turn-1', generation: 1 },
            { text: 'turn-2', generation: 2 },
        ]);
        expect(engineChanges).toEqual([{ model: 'claude-fable-5-2' }, { effortLevel: 'high' }]);
        // Once the work is done, the next message restarts the provider with every setting applied.
        expect(launches).toHaveLength(2);
        expect(launches[1]).toMatchObject({ model: 'claude-fable-5-2', effort: 'high', systemPrompt: { append: expect.stringContaining('turn context B') } });
    }, 15_000);

    // Saycode specs/automation-result-channel-delivery R9: the guidance rides on the scheduled turn's input.
    it.each([true, false])('tells only the scheduled turn that the app sends its result, in one provider (background work live: %s)', async (backgroundWork) => {
        const user: EnhancedMode = { permissionMode: 'default', model: 'claude-sonnet-5', appendSystemPrompt: 'turn context' };
        const scheduled: EnhancedMode = { ...user, saycodePromptBlocks: { automationDelivery: true } };
        const turns = [user, scheduled, user];
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const received: Array<{ text: unknown; generation: number }> = [];
        const launches: Options[] = [];
        const client = {
            sessionId: 'automation-delivery-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            launches.push(options!);
            const generation = launches.length;
            let backgroundWorkLive = false;
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [] };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    received.push({ text: message.message.content, generation });
                    if (received.length === 1 && backgroundWork) {
                        backgroundWorkLive = true;
                        yield { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'dev-server', task_type: 'local_bash', description: 'dev server' }] };
                    }
                    yield { type: 'result', subtype: 'success', result: '', is_error: false, uuid: `result-${received.length}` };
                    if (received.length === turns.length) {
                        void handlers.get('switch')!();
                        return;
                    }
                    queue.push(`turn-${received.length}`, turns[received.length]);
                }
                if (backgroundWorkLive) await new Promise((resolve) => options!.abortController!.signal.addEventListener('abort', resolve));
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('turn-0', turns[0]);
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
        } as unknown as Session;
        await claudeRemoteLauncher(session);
        expect(launches).toHaveLength(1);
        expect((launches[0].systemPrompt as { append?: string }).append).not.toContain(AUTOMATION_DELIVERY_PROMPT);
        expect(received).toEqual([
            { text: 'turn-0', generation: 1 },
            { text: `${AUTOMATION_DELIVERY_PROMPT}\n\nturn-1`, generation: 1 },
            { text: 'turn-2', generation: 1 },
        ]);
    }, 15_000);

    it('tries a failed in-place model switch again on the next turn', async () => {
        const before: EnhancedMode = { permissionMode: 'default', model: 'claude-sonnet-5', appendSystemPrompt: 'turn context A' };
        const after: EnhancedMode = { ...before, model: 'claude-fable-5-2', appendSystemPrompt: 'turn context B' };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const received: string[] = [];
        const setModel = vi.fn(async () => {})
            .mockRejectedValueOnce(new Error('control request failed'));
        const client = {
            sessionId: 'background-model-retry-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt }) => {
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [] };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    received.push(String(message.message.content));
                    yield { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'ci-watch', task_type: 'local_bash', description: 'watch CI' }] };
                    yield { type: 'result', subtype: 'success', result: '', is_error: false, uuid: `result-${received.length}` };
                    if (received.length === 3) {
                        void handlers.get('switch')!();
                        return;
                    }
                    queue.push(`turn-${received.length}`, after);
                }
            })();
            return Object.assign(response, {
                mcpServerStatus: async () => [], setPermissionMode: async () => {},
                setModel, applyFlagSettings: async () => {},
            }) as unknown as ReturnType<typeof query>;
        });
        queue.push('turn-0', before);
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
        } as unknown as Session;
        await claudeRemoteLauncher(session);
        // The failed switch still answers, and the next turn asks for the model again.
        expect(received).toEqual(['turn-0', 'turn-1', 'turn-2']);
        expect(setModel.mock.calls).toEqual([['claude-fable-5-2'], ['claude-fable-5-2']]);
    });

    it.each([
        // Tool lists are query options only; the running provider would still allow what the message disallows.
        ['a changed tool policy', { disallowedTools: ['Write'] }],
        // Plan mode reaches the SDK only at launch; the running provider would act outside it.
        ['a switch to plan mode', { permissionMode: 'plan' }],
    ] as const)('never answers %s on the provider that still runs the old one, background work or not', async (_change, override) => {
        const before: EnhancedMode = { permissionMode: 'default', model: 'claude-sonnet-5' };
        const narrowed: EnhancedMode = { ...before, ...override } as EnhancedMode;
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const received: string[] = [];
        let inputEnded = false;
        const client = {
            sessionId: 'background-tool-policy-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [] };
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    received.push(String(message.message.content));
                    yield { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'ci-watch', task_type: 'local_bash', description: 'watch CI' }] };
                    yield { type: 'result', subtype: 'success', result: '', is_error: false, uuid: `result-${received.length}` };
                    if (received.length === 1) queue.push('turn-1', narrowed);
                }
                inputEnded = true;
                await new Promise((resolve) => options!.abortController!.signal.addEventListener('abort', resolve));
            })();
            return Object.assign(response, {
                mcpServerStatus: async () => [], setPermissionMode: async () => {},
                setModel: async () => {}, applyFlagSettings: async () => {},
            }) as unknown as ReturnType<typeof query>;
        });
        queue.push('turn-0', before);
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
        } as unknown as Session;
        const launcher = claudeRemoteLauncher(session);
        // The restart path: the old provider's input ends instead of taking the message.
        await vi.waitFor(() => expect(inputEnded).toBe(true));
        expect(received).toEqual(['turn-0']);
        await handlers.get('switch')!();
        await launcher;
    });

    it.each([true, false])('reports a provider crash and exits only for run-once sessions (exitAfterFirstTurn=%s)', async (exitAfterFirstTurn) => {
        // Desktop specs/headless-standalone-server R21: root makes Claude Code exit at once; clients
        // stayed on "responding" because no turn was open to close.
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const order: string[] = [];
        const client = {
            sessionId: 'launch-failure-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(),
            closeClaudeSessionTurn: vi.fn((status: string) => order.push(`close:${status}`)),
            failClaudeLaunchTurn: vi.fn(() => order.push('fail-turn')),
            sendSessionEvent: vi.fn((event: { message?: string }) => order.push(`event:${event.message}`)),
        };
        vi.mocked(query).mockImplementation(({ prompt }) => {
            const response = (async function* () {
                for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                    if (exitAfterFirstTurn) throw new Error('Claude Code process exited with code 143');
                    throw new Error('Claude Code process exited with code 1. stderr: --dangerously-skip-permissions cannot be used with root/sudo privileges for security reasons');
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'bypassPermissions', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            exitAfterFirstTurn, sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
        } as unknown as Session;
        const running = claudeRemoteLauncher(session);
        await vi.waitFor(() => expect(client.failClaudeLaunchTurn).toHaveBeenCalledOnce());
        if (exitAfterFirstTurn) {
            await expect(running).resolves.toBe('exit');
        } else {
            await handlers.get('switch')!();
            await running;
        }
        expect(order).toEqual([expect.stringMatching(exitAfterFirstTurn ? /^event:.+/ : /^event:Claude Code could not start: .*root/), 'fail-turn']);
        expect(client.closeClaudeSessionTurn).not.toHaveBeenCalledWith('failed');
        // Saycode specs/channel-turn-failure-reasons — R2: refusing to run as root has its own cause, not a crash.
        expect(client.failClaudeLaunchTurn).toHaveBeenCalledWith(exitAfterFirstTurn ? { failureReason: 'runtime_crashed' } : undefined);
    });

    it('fails one turn for a malformed --plugin-dir and then waits for the next message (specs/cli-plugin-dir-and-env-scrub R5-a)', async () => {
        // Parsed before the first message, the error relaunched the provider at once, again and again.
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'plugin-dir-failure-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(),
            failClaudeLaunchTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockReset();
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {}, claudeArgs: ['--plugin-dir'],
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
        } as unknown as Session;
        const running = claudeRemoteLauncher(session);
        await vi.waitFor(() => expect(client.failClaudeLaunchTurn).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(client.failClaudeLaunchTurn).toHaveBeenCalledOnce();
        expect(client.sendSessionEvent).toHaveBeenCalledOnce();
        expect(client.sendSessionEvent).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('--plugin-dir requires') }));
        expect(query).not.toHaveBeenCalled();
        void handlers.get('switch')!();
        await running;
    });

    it('marks the notice of a failed launch as the turn failure, so clients can report it with its reason', async () => {
        // aplus specs/conversation-incident-alerts: walter-gpu 2026-11-09 capacity failures reached the
        // incident channel as "no error text" because the notice looked like any other status message.
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const client = {
            sessionId: 'launch-failure-marker-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(),
            failClaudeLaunchTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockReset();
        queue.push('hello', { permissionMode: 'default', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {}, claudeArgs: ['--plugin-dir'],
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
        } as unknown as Session;
        const running = claudeRemoteLauncher(session);
        await vi.waitFor(() => expect(client.failClaudeLaunchTurn).toHaveBeenCalled());
        expect(client.sendSessionEvent).toHaveBeenCalledWith({ type: 'message', message: expect.stringContaining('--plugin-dir requires'), isError: true });
        void handlers.get('switch')!();
        await running;
    });

    it('tells the user to sign in to Claude Code on this machine when it answers "Not logged in"', async () => {
        // Desktop specs/headless-standalone-server R36 (M1): without a Claude login Claude Code answers with a
        // synthetic "Not logged in · Please run /login" (shape captured from claude-code 2.1.296), which said
        // neither which machine nor how; Desktop showed it as an ordinary reply.
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const order: string[] = [];
        const client = {
            sessionId: 'not-signed-in-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(),
            closeClaudeSessionTurn: vi.fn((status: string) => order.push(`close:${status}`)),
            failClaudeLaunchTurn: vi.fn(),
            sendSessionEvent: vi.fn((event: { message?: string }) => order.push(`event:${event.message}`)),
        };
        vi.mocked(query).mockImplementation(({ prompt }) => {
            const response = (async function* () {
                for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                    yield { type: 'assistant', parent_tool_use_id: null, error: 'authentication_failed', message: { id: 'm1', model: '<synthetic>', role: 'assistant', type: 'message', content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } };
                    yield { type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' };
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'bypassPermissions', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
        } as unknown as Session;
        const running = claudeRemoteLauncher(session);
        await vi.waitFor(() => expect(order.some((entry) => entry.startsWith('event:Claude Code is not signed in'))).toBe(true));
        void handlers.get('switch')!();
        await running;
        expect(order.filter((entry) => entry.startsWith('event:Claude Code is not signed in'))).toHaveLength(1);
        expect(client.failClaudeLaunchTurn).not.toHaveBeenCalled();
    });

    it('logs a failed OAuth refresh to the session log without calling it a logout', async () => {
        // aplus-dev-studio specs/machine-session-readiness-hardening D2: 2026-10-18 a session failed with this
        // result while the terminal login worked; nothing recorded it, so the cause stayed a guess.
        const { logger } = await import('@/ui/logger');
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const order: string[] = [];
        const client = {
            sessionId: 'refresh-failed-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(),
            closeClaudeSessionTurn: vi.fn((status: string) => order.push(`close:${status}`)),
            failClaudeLaunchTurn: vi.fn(),
            sendSessionEvent: vi.fn((event: { message?: string }) => order.push(`event:${event.message}`)),
        };
        const text = 'Failed to authenticate: OAuth session expired and could not be refreshed';
        vi.mocked(query).mockImplementation(({ prompt }) => {
            const response = (async function* () {
                for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                    yield { type: 'assistant', parent_tool_use_id: null, error: 'authentication_failed', message: { id: 'm1', model: '<synthetic>', role: 'assistant', type: 'message', content: [{ type: 'text', text }] } };
                    yield { type: 'result', subtype: 'success', is_error: true, result: text };
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('hello', { permissionMode: 'bypassPermissions', model: 'claude-sonnet-5' });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
        } as unknown as Session;
        const running = claudeRemoteLauncher(session);
        await vi.waitFor(() => expect(warn.mock.calls.some(([message]) => /OAuth token refresh failed/.test(String(message)))).toBe(true));
        void handlers.get('switch')!();
        await running;
        const logged = warn.mock.calls.map(([message]) => String(message)).find((message) => /OAuth token refresh failed/.test(message))!;
        warn.mockRestore();
        expect(logged).toContain(`session process ${process.pid}`);
        // The raw result text never reaches the log.
        expect(logged).not.toContain(text);
        expect(order.some((entry) => entry.startsWith('event:Claude Code is not signed in'))).toBe(false);
    });

    it('records turn latency for a turn held back behind a provider restart', async () => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const modes: EnhancedMode[] = ['claude-sonnet-5', 'claude-opus-5'].map(model => ({ permissionMode: 'default', model }));
        const launches: Options[] = [];
        let received = 0;
        const client = {
            sessionId: 'restart-latency-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(), sendTurnLatency: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            launches.push(options!);
            const response = (async function* () {
                yield { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [] };
                for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                    received++;
                    yield { type: 'result', subtype: 'success', result: '', is_error: false, uuid: `result-${received}` };
                    if (received === modes.length) {
                        void handlers.get('switch')!();
                        return;
                    }
                    queue.push(`turn-${received}`, modes[received], undefined, undefined, { id: `trace-${received}`, receivedAt: performance.now() });
                }
            })();
            return Object.assign(response, { mcpServerStatus: async () => [], setPermissionMode: async () => {} }) as unknown as ReturnType<typeof query>;
        });
        queue.push('turn-0', modes[0], undefined, undefined, { id: 'trace-0', receivedAt: performance.now() });
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
        } as unknown as Session;
        await claudeRemoteLauncher(session);
        expect(launches).toHaveLength(2);
        expect(client.sendTurnLatency.mock.calls.map(([diagnostic]) => diagnostic.id)).toEqual(['trace-0', 'trace-1']);
    });
});

describe('/btw side question on the live provider', () => {
    it('answers mid-turn through the SDK control request and meters it apart from the transcript', async () => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, (params?: Record<string, unknown>) => Promise<unknown>>();
        const usageCalls = [{ inputTokens: 100, outputTokens: 10 }, { inputTokens: 130, outputTokens: 18 }];
        const controlRequests: unknown[] = [];
        const replies: unknown[] = [];
        const client = {
            sessionId: 'btw-test',
            rpcHandlerManager: { registerHandler: (name: string, handler: (params?: Record<string, unknown>) => Promise<unknown>) => handlers.set(name, handler) },
            updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
            setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
            setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
            applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
            reportSideQuestionUsage: vi.fn(),
        };
        vi.mocked(query).mockImplementation(({ prompt }) => {
            const response = (async function* () {
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    void message;
                    // Mid-turn: the side question runs while this turn has not reached its result.
                    replies.push(await handlers.get('side-question')!({ question: 'which file?' }));
                    yield { type: 'system', subtype: 'control_request_progress', request_id: 'x', status: 'started' };
                    yield { type: 'result', subtype: 'success', result: '', is_error: false, uuid: 'result-1' };
                    void handlers.get('switch')!();
                    return;
                }
            })();
            return Object.assign(response, {
                mcpServerStatus: async () => [], setPermissionMode: async () => {},
                request: async (body: { subtype: string }) => {
                    controlRequests.push(body);
                    if (body.subtype === 'get_usage') return { response: { session: { model_usage: { 'claude-opus-5-5': usageCalls.shift() } } } };
                    return { response: { response: 'src/app.ts', synthetic: false } };
                },
            }) as unknown as ReturnType<typeof query>;
        });
        queue.push('main turn', { permissionMode: 'default' }, undefined, ['req-0']);
        const session = {
            lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
            cancelLessonReview: vi.fn(),
            sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
            api: { push: () => ({ sendSessionNotification: vi.fn() }) },
            consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
        } as unknown as Session;

        await claudeRemoteLauncher(session);

        expect(controlRequests).toContainEqual({ subtype: 'side_question', question: 'which file?' });
        expect(replies).toEqual([expect.objectContaining({
            success: true, answer: 'src/app.ts', usageQuality: 'estimated',
            usage: { input: 30, output: 8, cacheRead: 0, cacheWrite: 0, total: 38 },
        })]);
        expect(client.reportSideQuestionUsage).toHaveBeenCalledOnce();
        expect(client.reportSideQuestionUsage.mock.calls[0][0]).toMatchObject({ model: 'claude-opus-5-5', quality: 'estimated' });
        expect(client.sendClaudeSessionMessage.mock.calls.flat()).not.toContainEqual(expect.objectContaining({ subtype: 'control_request_progress' }));
        // The same live control request asks for the context breakdown once the turn has its result.
        expect(client.noteContextUsageSignal).toHaveBeenCalledWith({ kind: 'breakdown-request', request: expect.any(Function) });
        expect(await handlers.get('side-question')!({ question: 'after exit?' })).toEqual({ success: false, error: 'side-question:not-running' });
    });
});

describe('an organization LLM endpoint session never leaves remote mode (aplus specs/org-llm-endpoints r3)', () => {
    it('refuses the switch to the terminal with a message, keeps running, and switches again once the session is no longer an endpoint one', async () => {
        vi.stubEnv('HAPPY_AI_AUTH_SOURCE', 'org-endpoint');
        try {
            const queue = new MessageQueue2<EnhancedMode>(hashObject);
            const handlers = new Map<string, () => Promise<unknown>>();
            const events: Array<{ type: string; message?: string }> = [];
            const client = {
                sessionId: 'endpoint-local-mode-test',
                rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
                updateAgentState: vi.fn(), updateMetadata: vi.fn(), getMetadata: () => ({}),
                setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
                setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
                applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(),
                sendSessionEvent: vi.fn((event: { type: string; message?: string }) => events.push(event)),
                setInputMode: vi.fn(),
            };
            const session = {
                lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
                cancelLessonReview: vi.fn(),
                sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
                api: { push: () => ({ sendSessionNotification: vi.fn() }) },
                consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
            } as unknown as Session;
            let settled = false;
            const launcher = claudeRemoteLauncher(session).finally(() => { settled = true; });
            await vi.waitFor(() => expect(handlers.has('switch')).toBe(true));
            const answer = await handlers.get('switch')!();
            expect(answer).toMatchObject({ success: false, error: expect.stringContaining('터미널') });
            expect(events).toContainEqual({ type: 'message', message: (answer as { error: string }).error });
            expect(client.setInputMode).not.toHaveBeenCalledWith('transitioning');
            await new Promise(resolve => setTimeout(resolve, 50));
            expect(settled).toBe(false);
            vi.unstubAllEnvs();
            await handlers.get('switch')!();
            await expect(launcher).resolves.toBe('switch');
        } finally { vi.unstubAllEnvs(); }
    });
});
