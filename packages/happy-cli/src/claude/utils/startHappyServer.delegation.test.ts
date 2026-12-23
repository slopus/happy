import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { build } from 'esbuild';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSessionClient } from '@/api/apiSession';
import type { DelegationResponse } from '@slopus/happy-wire';
import {
    launchDelegationDaemonSession,
    listLinkedDaemonSessions,
    reportDaemonTaskDone,
    sendDaemonSessionMessage,
} from '@/daemon/controlClient';
import { DELEGATION_MCP_TOOL_NAMES } from '@/delegation/mcpTools';
import { SESSION_MAIL_MCP_TOOL_NAMES } from '@/delegation/sessionMailMcpTools';
import { startHappyServer } from './startHappyServer';

vi.mock('@/daemon/controlClient', () => ({
    launchIndependentDaemonSession: vi.fn(),
    launchDelegationDaemonSession: vi.fn(),
    listLinkedDaemonSessions: vi.fn(),
    reportDaemonTaskDone: vi.fn(),
    sendDaemonSessionMessage: vi.fn(),
}));

const role = { id: 'writer', name: 'Writer', description: 'Write from supplied facts', agent: 'antigravity' as const, model: 'native-neon-code', autoDelegate: true, createdAt: 1, updatedAt: 1 };
const completed: DelegationResponse = { success: true, task: {
    id: 'task-one', parentSessionId: 'parent-one', childSessionId: 'actual-child', title: 'README', roleId: 'writer', roleName: 'Writer',
    agent: 'antigravity', model: 'native-neon-code', version: 2, status: 'completed', startedAt: 1, updatedAt: 4, finishedAt: 4,
    resultAvailable: true, prompt: 'Do not duplicate this prompt into the result', context: 'Private handoff text',
    history: [{ version: 1, prompt: 'Old prompt', status: 'completed', startedAt: 1, updatedAt: 2, result: { text: 'Old full draft' } }],
    result: { text: '# Actual revised draft', turnId: 'native:turn/two' },
} };

describe('parent-bound delegation and session mail MCP tools', () => {
    beforeEach(() => {
        vi.mocked(launchDelegationDaemonSession).mockReset();
        vi.mocked(listLinkedDaemonSessions).mockReset();
        vi.mocked(reportDaemonTaskDone).mockReset();
        vi.mocked(sendDaemonSessionMessage).mockReset();
    });

    it('discovers first-party delegation and session mail tools over real HTTP and dispatches delegate_task asynchronously (protocolVersion 4)', async () => {
        vi.mocked(launchDelegationDaemonSession).mockResolvedValue(completed);
        const context = { permissionMode: 'read-only' as const, appendSystemPrompt: 'Keep role and model separate' };
        const server = await startHappyServer({ sessionId: 'parent-one' } as ApiSessionClient, { delegationContext: () => context });
        const client = new Client({ name: 'delegation-http-test', version: '1' });
        try {
            await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));
            const tools = (await client.listTools()).tools;
            expect(tools.map(tool => tool.name)).toEqual(server.toolNames);
            for (const name of DELEGATION_MCP_TOOL_NAMES) {
                expect(tools.find(tool => tool.name === name)?.inputSchema.properties).not.toHaveProperty('parentSessionId');
            }
            for (const name of SESSION_MAIL_MCP_TOOL_NAMES) {
                expect(tools.find(tool => tool.name === name)?.inputSchema.properties).not.toHaveProperty('fromSessionId');
            }
            const args = { requestId: 'write-request', roleId: 'writer', intent: 'explicit', prompt: 'Write the README', context: 'Verified facts' };
            const response = await client.callTool({ name: 'delegate_task', arguments: args });
            expect(launchDelegationDaemonSession).toHaveBeenCalledWith('parent-one', { ...args, protocolVersion: 4, action: 'start', wait: false }, context);
            expect(response.isError).toBe(false);
            const text = JSON.stringify(response.content);
            expect(text).toContain('Actual revised draft');
            expect(text).toContain('<happy-session>');
            expect(text).toContain('actual-child');
            expect(text).not.toContain('Private handoff text');
            expect(text).not.toContain('Old full draft');
        } finally { await client.close(); server.stop(); }
    });

    it('binds CRUD/read/cancel to the parent and rejects spoofed scope, credentials, and ambiguous task identities', async () => {
        vi.mocked(launchDelegationDaemonSession).mockResolvedValue({ success: true, roles: [role] });
        const onDelegationWait = vi.fn(() => vi.fn());
        const server = await startHappyServer({ sessionId: 'parent-one' } as ApiSessionClient, { onDelegationWait });
        const client = new Client({ name: 'delegation-scope-test', version: '1' });
        try {
            await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));
            const { createdAt: _created, updatedAt: _updated, ...inputRole } = role;
            await client.callTool({ name: 'agent_roles', arguments: { action: 'list' } });
            await client.callTool({ name: 'agent_roles', arguments: { action: 'save', role: inputRole } });
            await client.callTool({ name: 'agent_roles', arguments: { action: 'delete', roleId: 'writer' } });
            await client.callTool({ name: 'read_delegated_task', arguments: { taskId: 'task-one' } });
            await client.callTool({ name: 'cancel_delegated_task', arguments: { taskId: 'task-one' } });
            expect(launchDelegationDaemonSession).toHaveBeenNthCalledWith(1, 'parent-one', { protocolVersion: 4, action: 'roles-list', includeBots: true }, undefined);
            expect(launchDelegationDaemonSession).toHaveBeenNthCalledWith(2, 'parent-one', { protocolVersion: 4, action: 'roles-save', role: inputRole }, undefined);
            expect(launchDelegationDaemonSession).toHaveBeenNthCalledWith(3, 'parent-one', { protocolVersion: 4, action: 'roles-delete', roleId: 'writer' }, undefined);
            expect(launchDelegationDaemonSession).toHaveBeenNthCalledWith(4, 'parent-one', { protocolVersion: 4, action: 'read', taskId: 'task-one' }, undefined);
            expect(launchDelegationDaemonSession).toHaveBeenNthCalledWith(5, 'parent-one', { protocolVersion: 4, action: 'cancel', taskId: 'task-one' }, undefined);
            for (const input of [
                { name: 'agent_roles', arguments: { action: 'list', parentSessionId: 'other-parent' } },
                { name: 'agent_roles', arguments: { action: 'save', role: { ...inputRole, apiKey: 'forbidden' } } },
                { name: 'delegate_task', arguments: { requestId: 'request', prompt: 'Revise', roleId: 'writer', taskId: 'task-one' } },
                { name: 'delegate_task', arguments: { requestId: 'request', prompt: 'Missing role and task' } },
            ]) {
                const result = await client.callTool(input);
                expect(result.isError).toBe(true);
            }
            expect(launchDelegationDaemonSession).toHaveBeenCalledTimes(5);
            expect(onDelegationWait).not.toHaveBeenCalled();
        } finally { await client.close(); server.stop(); }
    });

    it('maps stable-ID create/update and temporary routes through protocolVersion 4 with explicit intent and non-blocking start', async () => {
        vi.mocked(launchDelegationDaemonSession).mockResolvedValue({ success: true, roles: [role] });
        const onDelegationWait = vi.fn(() => vi.fn());
        const server = await startHappyServer({ sessionId: 'parent-one' } as ApiSessionClient, { onDelegationWait });
        const client = new Client({ name: 'delegation-contract-v4-test', version: '4' });
        try {
            await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));
            const draft = { name: 'New writer', description: 'Write supplied facts', agent: 'antigravity' };
            expect((await client.callTool({ name: 'agent_roles', arguments: { action: 'create', role: draft } })).isError).toBe(false);
            expect(launchDelegationDaemonSession).toHaveBeenNthCalledWith(1, 'parent-one', { protocolVersion: 4, action: 'roles-create', role: { ...draft, autoDelegate: false } }, undefined);
            await client.callTool({ name: 'agent_roles', arguments: { action: 'update', roleId: 'writer', patch: { name: 'Renamed', effort: null } } });
            expect(launchDelegationDaemonSession).toHaveBeenNthCalledWith(2, 'parent-one', { protocolVersion: 4, action: 'roles-update', roleId: 'writer', patch: { name: 'Renamed', effort: null } }, undefined);
            const oneOff = { requestId: 'temporary-route', route: { agent: 'antigravity', model: 'Neon', effort: 'High' }, intent: 'explicit', prompt: 'Write once' };
            await client.callTool({ name: 'delegate_task', arguments: oneOff });
            expect(launchDelegationDaemonSession).toHaveBeenNthCalledWith(3, 'parent-one', { ...oneOff, protocolVersion: 4, action: 'start', wait: false }, undefined);
            expect(onDelegationWait).not.toHaveBeenCalled();
            expect((await client.callTool({ name: 'delegate_task', arguments: { requestId: 'no-intent', roleId: 'writer', prompt: 'Choose' } })).isError).toBe(true);
            expect((await client.callTool({ name: 'delegate_task', arguments: { ...oneOff, intent: 'automatic' } })).isError).toBe(true);
            expect((await client.callTool({ name: 'agent_roles', arguments: { action: 'update', roleId: 'writer', patch: { id: 'different' } } })).isError).toBe(true);
            expect(launchDelegationDaemonSession).toHaveBeenCalledTimes(3);
        } finally { await client.close(); server.stop(); }
    });

    it('binds each HTTP delegation and session mail call to its live session across a swap and rejects spoofed caller IDs', async () => {
        let currentParent = 'parent-one';
        vi.mocked(launchDelegationDaemonSession).mockResolvedValue(completed);
        vi.mocked(listLinkedDaemonSessions).mockResolvedValue({ success: true, sessionId: 'parent-two', sessions: [] });
        vi.mocked(reportDaemonTaskDone).mockResolvedValue({ success: true, delivered: true, mailId: 'mail_1', toSessionId: 'parent-one', hopCount: 1 });
        vi.mocked(sendDaemonSessionMessage).mockResolvedValue({ success: true, delivered: true, mailId: 'mail_2', toSessionId: 'child-1', hopCount: 1 });
        const server = await startHappyServer({ sessionId: 'original-client' } as ApiSessionClient, {
            currentDelegationSessionId: () => currentParent,
        });
        const client = new Client({ name: 'delegation-swap-test', version: '1' });
        const first = { requestId: 'before-swap', roleId: 'writer', intent: 'explicit', prompt: 'First task' };
        const second = { requestId: 'after-swap', roleId: 'writer', intent: 'explicit', prompt: 'Second task' };
        try {
            await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));
            expect((await client.callTool({ name: 'delegate_task', arguments: first })).isError).toBe(false);
            currentParent = 'parent-two';
            expect((await client.callTool({ name: 'delegate_task', arguments: second })).isError).toBe(false);
            expect(launchDelegationDaemonSession).toHaveBeenNthCalledWith(1, 'parent-one', { ...first, protocolVersion: 4, action: 'start', wait: false }, undefined);
            expect(launchDelegationDaemonSession).toHaveBeenNthCalledWith(2, 'parent-two', { ...second, protocolVersion: 4, action: 'start', wait: false }, undefined);

            expect((await client.callTool({ name: 'list_linked_sessions', arguments: {} })).isError).toBe(false);
            expect(listLinkedDaemonSessions).toHaveBeenCalledWith('parent-two');

            expect((await client.callTool({
                name: 'report_task_done',
                arguments: { requestId: 'done-1', status: 'succeeded', summary: 'Finished' },
            })).isError).toBe(false);
            expect(reportDaemonTaskDone).toHaveBeenCalledWith({
                fromSessionId: 'parent-two',
                requestId: 'done-1',
                status: 'succeeded',
                summary: 'Finished',
            });

            expect((await client.callTool({
                name: 'send_session_message',
                arguments: { requestId: 'msg-1', toSessionId: 'child-1', kind: 'message', subject: 'Hi', body: 'Hello' },
            })).isError).toBe(false);
            expect(sendDaemonSessionMessage).toHaveBeenCalledWith({
                fromSessionId: 'parent-two',
                requestId: 'msg-1',
                toSessionId: 'child-1',
                kind: 'message',
                subject: 'Hi',
                body: 'Hello',
            });

            // Reject forged session IDs supplied by model arguments
            expect((await client.callTool({ name: 'delegate_task', arguments: { ...second, parentSessionId: 'caller-chosen-parent' } })).isError).toBe(true);
            expect((await client.callTool({ name: 'send_session_message', arguments: { fromSessionId: 'spoof', requestId: 'msg-2', toSessionId: 'child-1', subject: 'Hi', body: 'Hello' } })).isError).toBe(true);
            expect((await client.callTool({ name: 'report_task_done', arguments: { fromSessionId: 'spoof', requestId: 'done-2', status: 'succeeded', summary: 'Spoofed' } })).isError).toBe(true);
            expect(sendDaemonSessionMessage).toHaveBeenCalledTimes(1);
            expect(reportDaemonTaskDone).toHaveBeenCalledTimes(1);
        } finally { await client.close(); server.stop(); }
    });

    it('returns an MCP error cleanly when daemon or context fails', async () => {
        vi.mocked(launchDelegationDaemonSession).mockRejectedValue(new Error('Synthetic daemon failure'));
        const server = await startHappyServer({ sessionId: 'parent-one' } as ApiSessionClient, {
            delegationContext: () => { throw new Error('Synthetic context failure'); },
        });
        const client = new Client({ name: 'delegation-failure-test', version: '1' });
        try {
            await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));
            const response = await client.callTool({ name: 'delegate_task', arguments: { requestId: 'failed-request', roleId: 'writer', intent: 'explicit', prompt: 'Write the draft' } });
            expect(response.isError).toBe(true);
            expect(launchDelegationDaemonSession).not.toHaveBeenCalled();
        } finally { await client.close(); server.stop(); }
    });

    it('forwards revisions cleanly with taskId and async protocolVersion 4', async () => {
        vi.mocked(launchDelegationDaemonSession).mockResolvedValue({
            ...completed,
            task: { ...completed.task!, status: 'starting', resultAvailable: false, result: undefined, finishedAt: undefined },
        });
        const server = await startHappyServer({ sessionId: 'parent-one' } as ApiSessionClient);
        const client = new Client({ name: 'delegation-revision-test', version: '1' });
        try {
            await client.connect(new StreamableHTTPClientTransport(new URL(server.url)));
            const args = { requestId: 'same-revision-request', taskId: 'task-one', intent: 'explicit', prompt: 'Shorten the introduction' };
            const response = await client.callTool({ name: 'delegate_task', arguments: args });
            expect(launchDelegationDaemonSession).toHaveBeenCalledWith('parent-one', { ...args, protocolVersion: 4, action: 'start', wait: false }, undefined);
            expect(launchDelegationDaemonSession).toHaveBeenCalledTimes(1);
            const text = JSON.stringify(response.content);
            expect(text).toContain('task-one');
            expect(text).toContain('actual-child');
        } finally { await client.close(); server.stop(); }
    });

    it('discovers and invokes delegation and session mail tools through the real stdio bridge and HTTP server', async () => {
        vi.mocked(launchDelegationDaemonSession).mockResolvedValue(completed);
        vi.mocked(sendDaemonSessionMessage).mockResolvedValue({ success: true, delivered: true, mailId: 'mail_stdio', toSessionId: 'actual-child', hopCount: 1 });
        const server = await startHappyServer({ sessionId: 'parent-one' } as ApiSessionClient);
        const cliRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
        const cache = join(cliRoot, 'node_modules', '.cache');
        await mkdir(cache, { recursive: true });
        const directory = await mkdtemp(join(cache, 'delegation-stdio-'));
        const entry = join(directory, 'bridge.mjs');
        const client = new Client({ name: 'delegation-stdio-test', version: '1' });
        try {
            // Bundle the production stdio entry only; no daemon or model worker is launched.
            await build({ entryPoints: [join(cliRoot, 'src/codex/happyMcpStdioBridge.ts')], outfile: entry,
                platform: 'node', format: 'esm', bundle: true, packages: 'external', logLevel: 'silent', tsconfig: join(cliRoot, 'tsconfig.json') });
            await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, '--url', server.url], cwd: cliRoot, stderr: 'pipe' }));
            const tools = (await client.listTools()).tools;
            expect(tools.map(tool => tool.name)).toEqual(server.toolNames);
            const args = { requestId: 'stdio-request', roleId: 'writer', intent: 'explicit', prompt: 'Write a grounded README' };
            const response = await client.callTool({ name: 'delegate_task', arguments: args });
            expect(launchDelegationDaemonSession).toHaveBeenCalledWith('parent-one', { ...args, protocolVersion: 4, action: 'start', wait: false }, undefined);
            expect(JSON.stringify(response.content)).toContain('Actual revised draft');

            const mailRes = await client.callTool({
                name: 'send_session_message',
                arguments: { requestId: 'stdio-mail', toSessionId: 'actual-child', subject: 'Follow up', body: 'Also check tests' },
            });
            expect(mailRes.isError).toBe(false);
            expect(sendDaemonSessionMessage).toHaveBeenCalledWith({
                fromSessionId: 'parent-one',
                requestId: 'stdio-mail',
                toSessionId: 'actual-child',
                subject: 'Follow up',
                body: 'Also check tests',
            });
        } finally { await client.close(); server.stop(); await rm(directory, { recursive: true, force: true }); }
    }, 20_000);
});
