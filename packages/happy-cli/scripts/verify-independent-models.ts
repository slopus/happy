/** Opt-in native catalog regression. Does not send a prompt, change models or restart the daemon. */
import assert from 'node:assert/strict';
import { CodexAppServerClient } from '../src/codex/codexAppServerClient';
import { readClaudeModelCatalog } from '../src/claude/modelCatalog';
import { readAntigravityModelCatalog } from '../src/agent/acp/antigravityModelCatalog';
import { AcpBackend } from '../src/agent/acp/AcpBackend';
import { DefaultTransport } from '../src/agent/transport';
import { extractConfigOptionsFromPayload, mergeAcpSessionConfigIntoMetadata } from '../src/agent/acp/sessionConfigMetadata';
import { independentSelection, independentTaskSchema } from '../src/daemon/independentSessions';
import { selectCode, selectClaudeConfiguration, selectCodexConfiguration, type IndependentSelection } from '../src/daemon/independentSelection';
import type { Model } from '../src/codex/codexAppServerTypes';
import type { Metadata } from '../src/api/types';

const directory = process.cwd();
const base = { path: directory, host: '', homeDir: '', happyHomeDir: '', happyLibDir: '', happyToolsDir: '' };

function verify(
    agent: 'codex' | 'claude' | 'antigravity' | 'opencode',
    models: { code: string; supportedEffortLevels?: string[] }[],
    resolve: (selection: IndependentSelection) => IndependentSelection,
) {
    assert.ok(models.length, 'No visible models for ' + agent);
    let combinations = 0;
    for (const { code: model, supportedEffortLevels: levels } of models) {
        for (const effort of levels?.length ? levels : [undefined]) {
            const expected = { model, ...(effort ? { effort } : {}) };
            for (const explicit of [false, true]) {
                const task = independentTaskSchema.parse({
                    requestId: 'catalog', title: 'check', prompt: 'not delivered',
                    ...(explicit ? { agent, ...expected } : {}),
                });
                const selected = independentSelection(task, {
                    ...base, flavor: explicit ? (agent === 'codex' ? 'claude' : 'codex') : agent,
                    currentModelCode: explicit ? 'foreign' : model,
                    currentThoughtLevelCode: explicit ? 'foreign' : effort,
                });
                assert.deepEqual(selected, expected);
                assert.deepEqual(resolve(selected), expected);
            }
            combinations++;
        }
    }
    console.log(agent, models.length, 'models,', combinations, 'advertised combinations, both inherited and explicit selection passed');
}

async function codex() {
    const client = new CodexAppServerClient();
    try {
        await client.connect();
        const catalog: Model[] = [];
        let cursor: string | null = null;
        do {
            const page: Awaited<ReturnType<typeof client.listModels>> = await client.listModels({ cursor, includeHidden: false, limit: 100 });
            catalog.push(...page.data.filter(model => !model.hidden));
            cursor = page.nextCursor ?? null;
        } while (cursor);
        verify('codex', catalog.map(entry => ({
            code: entry.model, supportedEffortLevels: entry.supportedReasoningEfforts.map(level => level.reasoningEffort),
        })), request => selectCodexConfiguration(request, catalog));
    } finally {
        await client.disconnect({ waitForExit: true });
    }
}

async function opencode(): Promise<NonNullable<Metadata['models']>> {
    const backend = new AcpBackend({
        agentName: 'opencode', cwd: directory, command: 'opencode', args: ['acp'], startupAttempts: 1,
        transportHandler: new DefaultTransport('opencode'), mcpServers: {},
        permissionHandler: { handleToolCall: async () => ({ decision: 'denied' }) },
    });
    let metadata: Metadata = { ...base, flavor: 'opencode' };
    backend.onMessage(message => {
        if (message.type !== 'event' || message.name !== 'config_options_update') return;
        const configOptions = extractConfigOptionsFromPayload(message.payload);
        if (configOptions) metadata = mergeAcpSessionConfigIntoMetadata(metadata, { configOptions });
    });
    try {
        await backend.startSession();
        return (metadata.models ?? []).map(model => model.code === metadata.currentModelCode
            ? { ...model, supportedEffortLevels: metadata.thoughtLevels?.map(level => level.code) } : model);
    } finally {
        await backend.dispose();
    }
}

await codex();
if (process.argv.includes('--all')) {
    const claude = await readClaudeModelCatalog({ directory });
    verify('claude', claude.models, request => selectClaudeConfiguration(request, claude.models, 'default'));
    for (const agent of ['antigravity', 'opencode'] as const) {
        // ACP can expose extra levels only after a model switch. Inspect only the initial snapshot.
        const models = agent === 'opencode' ? await opencode() : (await readAntigravityModelCatalog({ directory })).models;
        verify(agent, models, request => {
            const model = selectCode(models, request.model, 'model');
            if (request.effort) selectCode((model.supportedEffortLevels ?? []).map(code => ({ code })), request.effort, 'effort');
            return request;
        });
    }
}
