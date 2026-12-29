import { describe, expect, it, vi } from 'vitest';
import { query, type Options, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { claudeRemoteLauncher } from './claudeRemoteLauncher';
import type { Session } from './session';
import type { EnhancedMode } from './loop';
import type { Metadata } from '@/api/types';
import { MessageQueue2 } from '@/utils/MessageQueue2';
import { wrapClientTurnPrompt } from '@slopus/happy-wire';
import { logger } from '@/ui/logger';
import { hashObject } from '@/utils/deterministicJson';

vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
    ...await original<typeof import('@anthropic-ai/claude-agent-sdk')>(),
    query: vi.fn(),
}));

// Claude Code 2.1.308 as the runtime meets it: `init` opens every turn of a process, not only its first;
// `background_tasks_changed` comes only when the set changes; nothing is listed at startup.
const INIT = { type: 'system', subtype: 'init', session_id: '', tools: [], mcp_servers: [] };
const AGENT = { task_id: 'agent-1', task_type: 'local_agent', subagent_type: 'general-purpose', description: 'sleeper' };
const SERVER = { task_id: 'server-1', task_type: 'local_bash', description: 'dev server' };
const listed = (tasks: object[]) => ({ type: 'system', subtype: 'background_tasks_changed', tasks });
const result = (n: number) => ({ type: 'result', subtype: 'success', result: '', is_error: false, uuid: `result-${n}` });
const AGENT_RUNNING = { available: true, tasks: [{ taskId: 'agent-1', label: 'sleeper', kind: 'agent', taskType: 'local_agent', startedAt: expect.any(Number) }] };
const SERVER_RUNNING = { available: true, tasks: [{ taskId: 'server-1', label: 'dev server', kind: 'shell', taskType: 'local_bash', startedAt: expect.any(Number) }] };
const UNKNOWN = { available: true, tasks: null };

type Listed = NonNullable<Metadata['claudeBackgroundTasks']>;

function recordingClient(sessionId: string, handlers: Map<string, () => Promise<unknown>>) {
    let metadata: Record<string, any> = {};
    const published: Listed[] = [];
    const client = {
        sessionId,
        rpcHandlerManager: { registerHandler: (name: string, handler: () => Promise<unknown>) => handlers.set(name, handler) },
        updateAgentState: vi.fn(), updateMetadata: vi.fn((update) => {
            const before = metadata.claudeBackgroundTasks;
            metadata = update(metadata);
            if (metadata.claudeBackgroundTasks !== before) published.push(metadata.claudeBackgroundTasks);
        }), getMetadata: () => metadata,
        setClaudeRuntimeAccount: vi.fn(), sendClaudeSessionMessage: vi.fn(), sendStreamDelta: vi.fn(),
        setPendingTurnRequestId: vi.fn(), sendFinalAnswerForChannelTurn: vi.fn(),
        applyClaudeTurnResult: vi.fn(), noteContextUsageSignal: vi.fn(), closeClaudeSessionTurn: vi.fn(), sendSessionEvent: vi.fn(),
    };
    return { client, published, current: () => metadata.claudeBackgroundTasks as Listed | undefined };
}

function sessionOf(queue: MessageQueue2<EnhancedMode>, client: unknown): Session {
    return {
        lessonReviewLifecycle: { controller: new AbortController(), completedAssistantTurns: 0 },
        cancelLessonReview: vi.fn(),
        sessionId: null, path: process.cwd(), queue, client, mcpServers: {},
        api: { push: () => ({ sendSessionNotification: vi.fn() }) },
        consumeOneTimeFlags: vi.fn(), onThinkingChange: vi.fn(),
    } as unknown as Session;
}

function engine(response: AsyncGenerator<unknown>, engineChanges: unknown[], stopTask = async (_taskId: string) => {}) {
    return Object.assign(response, {
        mcpServerStatus: async () => [], setPermissionMode: async () => {}, stopTask,
        setModel: async (model?: string) => { engineChanges.push({ model }); },
        applyFlagSettings: async (settings: unknown) => { engineChanges.push(settings); },
    }) as unknown as ReturnType<typeof query>;
}

describe('background work across the turns of one Claude process', () => {
    it.each([
        ['sub-agent', AGENT, AGENT_RUNNING],
        // Never ends on its own: a message held for a restart would wait for it indefinitely.
        ['background command', SERVER, SERVER_RUNNING],
    ] as const)('keeps a running %s listed and answers in place every message it outlives', async (_work, task, running) => {
        const before: EnhancedMode = { permissionMode: 'default', model: 'claude-sonnet-5' };
        const after: EnhancedMode = { ...before, model: 'claude-fable-5-2' };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const { client, current } = recordingClient('work-across-turns', handlers);
        const received: Array<{ text: string; generation: number }> = [];
        const listedAfter: Record<string, Listed | undefined> = {};
        const launches: Options[] = [];
        const engineChanges: unknown[] = [];
        let workRunning = false;
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            launches.push(options!);
            const generation = launches.length;
            return engine((async function* () {
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    const text = String(message.message.content);
                    received.push({ text, generation });
                    yield INIT;
                    if (text === 'turn-0') { workRunning = true; yield listed([task]); }
                    yield result(received.length);
                    listedAfter[text] = current();
                    // The work outlives turn-1 and turn-2, then ends.
                    if (text === 'turn-2' && workRunning) { workRunning = false; yield listed([]); }
                    if (text === 'turn-3') { void handlers.get('switch')!(); return; }
                    queue.push(`turn-${received.length}`, after);
                }
                // Like Claude Code: an ended input does not end a process whose background work runs. Reached only
                // when a lost list sends a message to a restart; ending the work lets the test fail, not hang.
                if (workRunning) { await new Promise(resolve => setTimeout(resolve, 20)); workRunning = false; yield listed([]); }
            })(), engineChanges);
        });
        queue.push('turn-0', before);
        await claudeRemoteLauncher(sessionOf(queue, client));
        // What the apps show while the work runs: it stays listed through every turn it outlives.
        expect.soft(listedAfter['turn-0']).toEqual(expect.objectContaining(running));
        expect.soft(listedAfter['turn-1']).toEqual(expect.objectContaining(running));
        expect.soft(listedAfter['turn-2']).toEqual(expect.objectContaining(running));
        // Both messages sent while it ran are answered by the live provider; the first after it, by a restart.
        expect.soft(received).toEqual([
            { text: 'turn-0', generation: 1 },
            { text: 'turn-1', generation: 1 },
            { text: 'turn-2', generation: 1 },
            { text: 'turn-3', generation: 2 },
        ]);
        expect.soft(engineChanges).toEqual([{ model: 'claude-fable-5-2' }]);
        expect.soft(launches).toHaveLength(2);
        expect.soft(launches[1]).toMatchObject({ model: 'claude-fable-5-2' });
    }, 15_000);

    it.each([
        ['plain', '사용자 지침'],
        ['wrapped', wrapClientTurnPrompt('사용자 지침')!],
    ])('keeps the shell and accepts identical %s instructions after capability discovery', async (_, legacy) => {
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const { client } = recordingClient('late-capability', handlers);
        const before: EnhancedMode = { permissionMode: 'default', appendSystemPrompt: `공통\n\n${legacy}` };
        const promptText = '공통\n\n사용자 지침';
        const received: string[] = [];
        const stop = vi.fn(async () => {});
        vi.mocked(query).mockImplementation(({ prompt }) => engine((async function* () {
            for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                received.push(String(message.message.content));
                yield INIT;
                if (received.length === 1) yield listed([SERVER]);
                yield result(received.length);
                if (received.length === 2) { void handlers.get('switch')!(); return; }
                queue.push('next', { ...before, appendSystemPrompt: promptText, sessionPromptHash: hashObject(promptText) });
                queue.push('fallback', before);
            }
            throw new Error('closed the live shell');
        })(), [], stop));
        queue.push('start', before);
        await claudeRemoteLauncher(sessionOf(queue, client));
        expect(received).toEqual(['start', 'next']);
        expect(stop).not.toHaveBeenCalled();
        expect(client.closeClaudeSessionTurn).not.toHaveBeenCalledWith('failed');
    });

    it.each([
        // A Saycode update adds or rewrites a standing block while a dev server runs.
        ['another profile', { sessionPromptHash: 'second', appendSystemPrompt: '공통\n\n새 안내', saycodeSystemPromptEnabled: true }],
        // The mobile app sends no profile and archives nothing.
        ['a client without a profile', { sessionPromptHash: undefined, appendSystemPrompt: '공통\n\n새 안내', saycodePromptBlocks: { nextSteps: true } }],
    ] as const)('answers a message with %s on the live shell and restarts once the shell ends', async (_, change) => {
        const before: EnhancedMode = {
            permissionMode: 'default', sessionPromptHash: 'first', appendSystemPrompt: '공통\n\n이전 안내',
            saycodePromptBlocks: { nextSteps: true, archiveRequest: true },
        };
        const after: EnhancedMode = { ...before, ...change };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const { client } = recordingClient('instructions-travel', handlers);
        const received: Array<{ text: string; generation: number; archives: boolean | undefined }> = [];
        const launches: Options[] = [];
        const stop = vi.fn(async () => {});
        let archives: boolean | undefined;
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            launches.push(options!);
            const generation = launches.length;
            return engine((async function* () {
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    const { content } = message.message;
                    const text = typeof content === 'string' ? content : content.map(block => 'text' in block ? block.text : '').join('');
                    received.push({ text, generation, archives });
                    yield INIT;
                    if (received.length === 1) yield listed([SERVER]);
                    if (received.length === 4) yield listed([]);
                    yield result(received.length);
                    if (received.length === 1) queue.push('changed', after);
                    if (received.length === 2) queue.push('original', before);
                    if (received.length === 3) queue.push('again', before);
                    if (received.length === 4) queue.push('restarted', after);
                    if (received.length === 5) { void handlers.get('switch')!(); return; }
                }
            })(), [], stop);
        });
        queue.push('start', before);
        await claudeRemoteLauncher(Object.assign(sessionOf(queue, client), {
            // An organization adds its blocked tools at the turn boundary: the same ones on every turn.
            orgRequirements: { checkTurn: (mode: EnhancedMode) => ({ kind: 'run', mode: { ...mode, disallowedTools: ['WebFetch'] }, modeClamped: false }) },
            turnCards: { runner: 'claude', drawn: () => true, archives: () => archives === true, set: () => {}, setArchives: (value: boolean) => { archives = value; } },
        }));
        expect(client.closeClaudeSessionTurn).not.toHaveBeenCalledWith('failed');
        expect(stop).not.toHaveBeenCalled();
        expect(received.map(({ generation }) => generation)).toEqual([1, 1, 1, 1, 2]);
        expect(received[1].text).toContain('changed');
        expect(received[1].text).toContain('새 안내');
        expect(received[1].text).toContain('- 이전 안내');
        expect(received[1].text).not.toContain('공통');
        // The model keeps following a replacement until told otherwise: going back is said once.
        expect(received[2].text).toContain('original');
        expect(received[2].text).toContain('apply again');
        expect(received[3].text).toBe('again');
        // The restart puts the new instructions in the system prompt.
        expect(received[4].text).toBe('restarted');
        expect(JSON.stringify(launches[1].systemPrompt)).toContain('새 안내');
        expect(received.map(({ archives }) => archives)).toEqual([true, !('saycodePromptBlocks' in change), true, true, !('saycodePromptBlocks' in change)]);
    }, 15_000);

    it('revokes an earlier update when a later turn brings different instructions on the same live shell', async () => {
        const launched: EnhancedMode = { permissionMode: 'default', sessionPromptHash: 'first', appendSystemPrompt: '공통\n\n이전 안내' };
        const second: EnhancedMode = { ...launched, sessionPromptHash: 'second', appendSystemPrompt: '공통\n\n이전 안내\n\nB 지침: 모든 답을 영어로' };
        const third: EnhancedMode = { ...launched, sessionPromptHash: 'third', appendSystemPrompt: '공통\n\n이전 안내\n\nC 지침' };
        // A mobile message after a profile one: runClaude has cleared the profile prompt.
        const mobile: EnhancedMode = { permissionMode: 'default' };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const { client } = recordingClient('instructions-superseded', handlers);
        const received: string[] = [];
        vi.mocked(query).mockImplementation(({ prompt }) => engine((async function* () {
            for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                const { content } = message.message;
                received.push(typeof content === 'string' ? content : content.map(block => 'text' in block ? block.text : '').join(''));
                yield INIT;
                if (received.length === 1) yield listed([SERVER]);
                yield result(received.length);
                if (received.length === 1) queue.push('second', second);
                if (received.length === 2) queue.push('third', third);
                if (received.length === 3) queue.push('third again', third);
                if (received.length === 4) queue.push('mobile', mobile);
                if (received.length === 5) { void handlers.get('switch')!(); return; }
            }
        })(), []));
        queue.push('start', launched);
        await claudeRemoteLauncher(sessionOf(queue, client));
        expect(received).toHaveLength(5);
        expect(received[1]).toContain('B 지침');
        expect(received[1]).not.toContain('no longer applies');
        // C replaces B: the model is told B is gone, not only that C applies.
        expect(received[2]).toContain('C 지침');
        expect(received[2]).toContain('no longer applies');
        // The same update again revokes nothing new.
        expect(received[3]).toContain('C 지침');
        expect(received[3]).not.toContain('no longer applies');
        expect(received[4]).toContain('- 이전 안내');
        expect(received[4]).toContain('no longer applies');
    }, 15_000);

    it.each(['override', 'master', 'custom', 'upgrade override', 'upgrade master', 'isolated command', 'slash command', 'plan', 'tools'] as const)('preserves a live shell across a %s change without stalling the next compatible input', async change => {
        const debug = vi.spyOn(logger, 'debug');
        const upgrade = ['custom', 'upgrade override', 'upgrade master'].includes(change);
        const before: EnhancedMode = {
            permissionMode: 'default',
            sessionPromptHash: upgrade ? undefined : 'first',
            appendSystemPrompt: '개발 서버',
        };
        const next = upgrade ? { ...before, sessionPromptHash: hashObject('개발 서버'), appendSystemPrompt: '개발 서버' } : before;
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const { client } = recordingClient('preserve-server', handlers);
        const received: string[] = [];
        const stop = vi.fn(async () => {});
        vi.mocked(query).mockImplementation(({ prompt }) => engine((async function* () {
            for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                const text = String(message.message.content);
                received.push(text);
                yield INIT;
                if (text === 'start') yield listed([SERVER]);
                yield result(received.length);
                if (text !== 'start') { void handlers.get('switch')!(); return; }
                if (change === 'isolated command') queue.pushIsolated('/compact', before);
                else if (change === 'master' || change === 'upgrade master') queue.push('incompatible', { ...next, saycodeSystemPromptEnabled: false });
                else if (change === 'custom') queue.push('incompatible', { ...next, customSystemPrompt: '새 설정' });
                else if (change === 'override' || change === 'upgrade override') queue.push('incompatible', { ...next, saycodePromptBlocks: { agentOrchestration: false } });
                // New instructions alone would travel with the turn; these also need what only a launch can change.
                else queue.push(change === 'slash command' ? '/incompatible' : 'incompatible', { ...before, sessionPromptHash: 'second', appendSystemPrompt: '새 설정',
                    ...(change === 'plan' ? { permissionMode: 'plan' as const } : change === 'tools' ? { disallowedTools: ['Write'] } : {}) });
                queue.push('compatible', before);
            }
            // A real development server could wait forever here. Fail promptly on premature input closure.
            throw new Error('closed the live shell');
        })(), [], stop));
        queue.push('start', before);
        await claudeRemoteLauncher(sessionOf(queue, client));
        expect(received).toEqual(['start', 'compatible']);
        expect(stop).not.toHaveBeenCalled();
        expect(client.closeClaudeSessionTurn).toHaveBeenCalledWith('failed');
        const notice = JSON.stringify(client.sendClaudeSessionMessage.mock.calls);
        expect(notice).toContain('background');
        const logs = debug.mock.calls.map(([line]) => String(line)).filter(line => line.includes('background shell refused'));
        debug.mockRestore();
        if (change === 'isolated command') {
            expect(notice).not.toContain('instructions changed');
            expect(logs).toEqual([]);
        } else {
            expect(notice).toContain('Conversation instructions changed.');
            expect(logs).toHaveLength(1);
            expect(logs[0]).toContain({
                'slash command': 'standing context [-5 +4]',
                plan: 'standing context [-5 +4]',
                tools: 'standing context [-5 +4]',
                custom: 'customChanged=true',
                'upgrade master': 'masterChanged=true',
                'upgrade override': 'blocks=agentOrchestration',
                master: 'masterChanged=true',
                override: 'blocks=agentOrchestration',
            }[change]);
            expect(logs[0]).not.toMatch(/개발 서버|새 설정|incompatible|first|second/);
        }
    }, 10_000);

    it.each(['plan', 'profile', 'remove'])('starts a fresh process for a %s change with background work listed', async change => {
        const before: EnhancedMode = { permissionMode: 'default', model: 'claude-sonnet-5', sessionPromptHash: 'first', appendSystemPrompt: '첫 설정' };
        const planned: EnhancedMode = change === 'plan' ? { ...before, permissionMode: 'plan' }
            : { ...before, sessionPromptHash: change === 'remove' ? undefined : 'second', appendSystemPrompt: change === 'remove' ? undefined : '새 설정' };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const { client, published, current } = recordingClient('restart-resets-list', handlers);
        const received: Array<{ text: string; generation: number }> = [];
        const listedAfter: Record<string, Listed | undefined> = {};
        const launches: Options[] = [];
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            launches.push(options!);
            const generation = launches.length;
            return engine((async function* () {
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    const text = String(message.message.content);
                    received.push({ text, generation });
                    yield INIT;
                    if (text === 'turn-0') yield listed([AGENT]);
                    yield result(received.length);
                    listedAfter[text] = current();
                    if (text === 'turn-1') { void handlers.get('switch')!(); return; }
                    // Plan mode and the standing profile reach the SDK only at launch.
                    queue.push('turn-1', planned);
                }
                // The process goes away with the sub-agent still listed (no closing list arrives).
            })(), []);
        });
        queue.push('turn-0', before);
        await claudeRemoteLauncher(sessionOf(queue, client));
        expect(received).toEqual([{ text: 'turn-0', generation: 1 }, { text: 'turn-1', generation: 2 }]);
        // The ended process is marked unavailable, and the next one starts unknown rather than inheriting it.
        expect(published).toEqual([
            expect.objectContaining(UNKNOWN),
            expect.objectContaining(AGENT_RUNNING),
            expect.objectContaining({ ...AGENT_RUNNING, available: false }),
            expect.objectContaining(UNKNOWN),
            expect.objectContaining({ ...UNKNOWN, available: false }),
        ]);
        expect(listedAfter['turn-1']).toEqual(expect.objectContaining(UNKNOWN));
    }, 15_000);

    it('without background work the list stays unknown across turns and a settings change still restarts', async () => {
        const before: EnhancedMode = { permissionMode: 'default', model: 'claude-sonnet-5' };
        const after: EnhancedMode = { ...before, model: 'claude-fable-5-2' };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const { client, published, current } = recordingClient('no-background-work', handlers);
        const received: Array<{ text: string; generation: number }> = [];
        const listedAfter: Record<string, Listed | undefined> = {};
        const launches: Options[] = [];
        const engineChanges: unknown[] = [];
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            launches.push(options!);
            const generation = launches.length;
            return engine((async function* () {
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    const text = String(message.message.content);
                    received.push({ text, generation });
                    yield INIT;
                    yield result(received.length);
                    listedAfter[text] = current();
                    if (text === 'turn-2') { void handlers.get('switch')!(); return; }
                    queue.push(text === 'turn-0' ? 'turn-1' : 'turn-2', text === 'turn-0' ? before : after);
                }
            })(), engineChanges);
        });
        queue.push('turn-0', before);
        await claudeRemoteLauncher(sessionOf(queue, client));
        expect(received).toEqual([
            { text: 'turn-0', generation: 1 },
            { text: 'turn-1', generation: 1 },
            { text: 'turn-2', generation: 2 },
        ]);
        for (const turn of ['turn-0', 'turn-1', 'turn-2']) expect(listedAfter[turn]).toEqual(expect.objectContaining(UNKNOWN));
        // Every turn still starts a fresh unknown list, so a transcript fallback window starts at the turn.
        expect(published).toEqual([
            expect.objectContaining(UNKNOWN),
            expect.objectContaining(UNKNOWN),
            expect.objectContaining({ ...UNKNOWN, available: false }),
            expect.objectContaining(UNKNOWN),
            expect.objectContaining({ ...UNKNOWN, available: false }),
        ]);
        expect(engineChanges).toEqual([]);
        expect(launches[1]).toMatchObject({ model: 'claude-fable-5-2' });
    }, 15_000);

    it('starts the turn after the work ended from an unknown list, not from the empty one', async () => {
        const mode: EnhancedMode = { permissionMode: 'default', model: 'claude-sonnet-5' };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const { client, published, current } = recordingClient('ended-work', handlers);
        const listedAfter: Record<string, Listed | undefined> = {};
        let turns = 0;
        vi.mocked(query).mockImplementation(({ prompt }) => engine((async function* () {
            for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                const text = String(message.message.content);
                turns += 1;
                yield INIT;
                if (text === 'turn-0') { yield listed([AGENT]); yield listed([]); }
                yield result(turns);
                listedAfter[text] = current();
                if (text === 'turn-1') { void handlers.get('switch')!(); return; }
                queue.push('turn-1', mode);
            }
        })(), []));
        queue.push('turn-0', mode);
        await claudeRemoteLauncher(sessionOf(queue, client));
        expect(listedAfter['turn-0']).toEqual(expect.objectContaining({ available: true, tasks: [] }));
        expect(listedAfter['turn-1']).toEqual(expect.objectContaining(UNKNOWN));
        expect(published).toEqual([
            expect.objectContaining(UNKNOWN),
            expect.objectContaining(AGENT_RUNNING),
            expect.objectContaining({ available: true, tasks: [] }),
            expect.objectContaining(UNKNOWN),
            expect.objectContaining({ ...UNKNOWN, available: false }),
        ]);
    }, 15_000);

    it('stops one listed task through the live query and advertises it (specs/agent-background-work-panel R2)', async () => {
        const mode: EnhancedMode = { permissionMode: 'default', model: 'claude-sonnet-5' };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, (params?: unknown) => Promise<unknown>>();
        const { client, published } = recordingClient('stop-background-task', handlers as Map<string, () => Promise<unknown>>);
        const stopTask = vi.fn(async (_taskId: string) => {});
        const answers: unknown[] = [];
        const stop = (taskId: string) => handlers.get('background-task-stop')!({ taskId });
        vi.mocked(query).mockImplementation(({ prompt }) => engine((async function* () {
            for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
                yield INIT;
                yield { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'use-1', name: 'Bash', input: { command: 'npm run dev', run_in_background: true } }] } };
                yield listed([SERVER]);
                yield { type: 'system', subtype: 'task_started', task_id: 'server-1', tool_use_id: 'use-1', description: 'dev server' };
                answers.push(await stop('server-1'), await stop('not-listed'));
                yield listed([]);
                yield result(1);
                void handlers.get('switch')!();
                return;
            }
        })(), [], stopTask));
        queue.push('turn-0', mode);
        await claudeRemoteLauncher(sessionOf(queue, client));
        expect(client.getMetadata().runtimeCapabilities).toEqual(expect.objectContaining({ backgroundTaskStop: 1 }));
        // The command reaches the list once its `task_started` names the Bash call.
        expect(published).toContainEqual(expect.objectContaining({ tasks: [expect.objectContaining({ taskId: 'server-1', command: 'npm run dev', toolName: 'Bash' })] }));
        expect(answers).toEqual([{ status: 'requested' }, { status: 'not_found' }]);
        expect(stopTask).toHaveBeenCalledTimes(1);
        expect(stopTask).toHaveBeenCalledWith('server-1');
        // Without a live query (the process ended), a stop is not attempted.
        await expect(stop('server-1')).resolves.toEqual({ status: 'not_found' });
    }, 15_000);

    it('decides a settings change that lands in a turn Claude opened itself at that turn\'s end, where the work it started keeps the provider', async () => {
        // A background wait reported and Claude opened a turn of its own; the person's reply came in during it with a
        // routed model. Nothing was listed at that moment, so the reply used to restart the provider - its input ended -
        // but the turn then started a new wait, the process could not exit, and the reply was held until a stop.
        const before: EnhancedMode = { permissionMode: 'default', model: 'claude-opus-5', effort: 'max' };
        const routed: EnhancedMode = { ...before, model: 'claude-sonnet-5', effort: 'medium' };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const { client } = recordingClient('reply-in-own-turn', handlers);
        let refusedEarly = false;
        const received: Array<{ text: string; generation: number }> = [];
        const launches: Options[] = [];
        const engineChanges: unknown[] = [];
        // The reply must be taken while the turn runs, however slow the machine: that is the case under test.
        let replyTaken!: () => void;
        const taken = new Promise<void>(resolve => { replyTaken = resolve; });
        const collectBatch = (queue as any).collectBatch.bind(queue);
        (queue as any).collectBatch = (claim?: () => boolean) => {
            const batch = collectBatch(claim);
            if (batch?.message === 'unavailable') replyTaken();
            return batch;
        };
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            launches.push(options!);
            const generation = launches.length;
            let workRunning = false;
            return engine((async function* () {
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    const text = String(message.message.content);
                    received.push({ text, generation });
                    yield INIT;
                    yield result(received.length);
                    if (text !== 'turn-0') continue;
                    // The wait's report: a turn with no prompt of ours.
                    yield INIT;
                    queue.pushIsolated('unavailable', { ...before, promptError: 'Profile unavailable' });
                    queue.push('reply', routed);
                    await taken;
                    await new Promise(resolve => setTimeout(resolve, 20));
                    refusedEarly = client.closeClaudeSessionTurn.mock.calls.some(([status]) => status === 'failed');
                    // That turn starts a new wait before it ends.
                    workRunning = true;
                    yield listed([SERVER]);
                    yield result(received.length);
                }
                // Like Claude Code: an ended input does not end a process whose background work runs.
                if (workRunning) await untilAborted(options!.abortController!.signal);
            })(), engineChanges);
        });
        queue.push('turn-0', before);
        const launcher = claudeRemoteLauncher(sessionOf(queue, client));
        try {
            await vi.waitFor(() => expect(received).toContainEqual({ text: 'reply', generation: 1 }), { timeout: 10_000 });
        } finally {
            await handlers.get('switch')!();
            await launcher;
        }
        expect(refusedEarly).toBe(false);
        expect(client.closeClaudeSessionTurn).toHaveBeenCalledWith('failed');
        // Answered by the same process, its engine switched in place.
        expect(launches).toHaveLength(1);
        expect(engineChanges).toEqual([{ model: 'claude-sonnet-5' }, { effortLevel: 'medium' }]);
    }, 15_000);

    it.each([
        // Nothing keeps the process: the restart the change asks for happens at that turn's end, as it always did.
        ['the turn starts no work', 'ends'],
        // A stop ends the turn while it runs: the held reply goes to the next provider, as a held message always has.
        ['the turn is stopped while it runs', 'stopped'],
    ] as const)('still hands a settings change that lands in a turn Claude opened itself to a new provider when %s', async (_case, ownTurn) => {
        const before: EnhancedMode = { permissionMode: 'default', model: 'claude-opus-5', effort: 'max' };
        const routed: EnhancedMode = { ...before, model: 'claude-sonnet-5', effort: 'medium' };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const { client } = recordingClient(`reply-in-own-turn-${ownTurn}`, handlers);
        const received: Array<{ text: string; generation: number }> = [];
        const launches: Options[] = [];
        const engineChanges: unknown[] = [];
        let replyTaken!: () => void;
        const taken = new Promise<void>(resolve => { replyTaken = resolve; });
        const collectBatch = (queue as any).collectBatch.bind(queue);
        (queue as any).collectBatch = (claim?: () => boolean) => {
            const batch = collectBatch(claim);
            if (batch?.message === 'reply') replyTaken();
            return batch;
        };
        let markDecided!: () => void;
        const decided = new Promise<void>(resolve => { markDecided = resolve; });
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            launches.push(options!);
            const generation = launches.length;
            return engine((async function* () {
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    const text = String(message.message.content);
                    received.push({ text, generation });
                    yield INIT;
                    yield result(received.length);
                    if (text !== 'turn-0') continue;
                    yield INIT;
                    queue.push('reply', routed);
                    await taken;
                    await new Promise(resolve => setTimeout(resolve, 20));
                    markDecided();
                    if (ownTurn === 'stopped') {
                        await untilAborted(options!.abortController!.signal);
                        return;
                    }
                    yield result(received.length);
                }
            })(), engineChanges);
        });
        queue.push('turn-0', before);
        const launcher = claudeRemoteLauncher({ ...sessionOf(queue, client), onAbort: vi.fn() } as unknown as Session);
        try {
            if (ownTurn === 'stopped') {
                await decided;
                await handlers.get('abort')!();
            }
            await vi.waitFor(() => expect(received).toContainEqual({ text: 'reply', generation: 2 }), { timeout: 10_000 });
        } finally {
            await handlers.get('switch')!();
            await launcher;
        }
        expect(received).toEqual([{ text: 'turn-0', generation: 1 }, { text: 'reply', generation: 2 }]);
        expect(launches[1]).toMatchObject({ model: 'claude-sonnet-5', effort: 'medium' });
        expect(engineChanges).toEqual([]);
    }, 15_000);

    it('keeps reading a provider whose input a restart ended while its work runs, and hands the held message to the next one', async () => {
        // The process stays for its work and opens turns of its own when the work reports. The status check after such
        // a turn went unanswered, so nothing it said reached the app; and the input request after it would have taken
        // the held message into a provider that could no longer accept any.
        const before: EnhancedMode = { permissionMode: 'default', model: 'claude-sonnet-5' };
        const planned: EnhancedMode = { ...before, permissionMode: 'plan' };
        const queue = new MessageQueue2<EnhancedMode>(hashObject);
        const handlers = new Map<string, () => Promise<unknown>>();
        const { client } = recordingClient('ended-input-own-turns', handlers);
        const received: Array<{ text: string; generation: number }> = [];
        const launches: Options[] = [];
        const report = (id: string) => ({ type: 'assistant', uuid: id, session_id: 'claude-1', parent_tool_use_id: null,
            message: { id, role: 'assistant', model: 'claude-sonnet-5', content: [{ type: 'text', text: id }], usage: { input_tokens: 1, output_tokens: 1 } } });
        let endWork!: () => void;
        const workEnded = new Promise<void>(resolve => { endWork = resolve; });
        vi.mocked(query).mockImplementation(({ prompt, options }) => {
            launches.push(options!);
            const generation = launches.length;
            const signal = options!.abortController!.signal;
            let inputEnded = false;
            const response = engine((async function* () {
                for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
                    received.push({ text: String(message.message.content), generation });
                    yield INIT;
                    if (generation === 1) yield listed([SERVER]);
                    yield result(received.length);
                    // Plan mode reaches the SDK only at launch, so this message restarts the provider.
                    if (generation === 1) queue.push('plan this', planned);
                }
                inputEnded = true;
                if (generation > 1) return;
                for (const id of ['report-1', 'report-2']) {
                    yield INIT;
                    yield report(id);
                    yield result(received.length);
                }
                await workEnded;
                yield listed([]);
            })(), []);
            // Like Claude Code: a control request after the input ended is never answered, and fails when the query closes.
            return Object.assign(response, {
                mcpServerStatus: () => inputEnded
                    ? untilAborted(signal).then(() => { throw new Error('Query closed before response received'); })
                    : Promise.resolve([]),
            });
        });
        queue.push('turn-0', before);
        const launcher = claudeRemoteLauncher(sessionOf(queue, client));
        const sentReport = () => client.sendClaudeSessionMessage.mock.calls.some(([body]) => (body as { message?: { id?: string } }).message?.id === 'report-2');
        try {
            await vi.waitFor(() => expect(sentReport()).toBe(true), { timeout: 5_000 });
            endWork();
            await vi.waitFor(() => expect(received).toContainEqual({ text: 'plan this', generation: 2 }), { timeout: 5_000 });
        } finally {
            endWork();
            await handlers.get('switch')!();
            await launcher;
        }
        expect(received).toEqual([{ text: 'turn-0', generation: 1 }, { text: 'plan this', generation: 2 }]);
    }, 15_000);
});

function untilAborted(signal: AbortSignal): Promise<void> {
    return new Promise(resolve => {
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', () => resolve(), { once: true });
    });
}
