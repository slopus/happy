import { describe, expect, it, vi } from 'vitest';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { BROWSER_STEP_TOOL_DESCRIPTION } from '@/browser/browserStepReportingPrompt';
import {
    HAPPY_MCP_BRIDGE_TOOL_NAMES,
    registerHappyBridgeTools,
} from './happyMcpBridgeTools';

type ToolRegistration = {
    name: string;
    config: {
        description?: string;
        title?: string;
        inputSchema?: Record<string, unknown>;
    };
    handler: (args: Record<string, unknown>) => Promise<unknown>;
};

function createServerMock(): { server: McpServer; registrations: ToolRegistration[] } {
    const registrations: ToolRegistration[] = [];
    const server = {
        registerTool: vi.fn((
            name: string,
            config: ToolRegistration['config'],
            handler: ToolRegistration['handler']
        ) => {
            registrations.push({ name, config, handler });
        }),
    };

    return { server: server as unknown as McpServer, registrations };
}

describe('registerHappyBridgeTools', () => {
    it('forwards delegation with an explicit eleven minute MCP timeout and keeps the original request identity', async () => {
        const { server, registrations } = createServerMock();
        const callTool = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'result' }] }));
        registerHappyBridgeTools(server, async () => ({ callTool }) as unknown as Client);
        const args = { requestId: 'stable-request', taskId: 'same-task', intent: 'explicit', prompt: 'Make the draft shorter' };
        await registrations.find(item => item.name === 'delegate_task')!.handler(args);
        expect(callTool).toHaveBeenCalledWith({ name: 'delegate_task', arguments: args }, undefined, { timeout: 11 * 60_000 });
    });

    it('forwards project canvas changes without accepting a caller-supplied project path', async () => {
        const { server, registrations } = createServerMock();
        const callTool = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'saved' }] }));
        registerHappyBridgeTools(server, async () => ({ callTool }) as unknown as Client);
        const change = registrations.find(item => item.name === 'project_canvas_change')!;
        const args = { revision: 3, changes: [{ type: 'upsert-category', id: 'concepts', name: 'Concept art' }] };
        await change.handler(args);
        expect(callTool).toHaveBeenCalledWith({ name: 'project_canvas_change', arguments: args }, undefined, { timeout: 125_000 });
        await expect(change.handler({ ...args, projectPath: '/other-project' })).resolves.toMatchObject({ isError: true });
        expect(callTool).toHaveBeenCalledTimes(1);
    });

    it('exposes and forwards independent tasks through the actual Codex bridge registration', async () => {
        const { server, registrations } = createServerMock();
        const callTool = vi.fn(async () => ({ content: [{ type: 'text' as const, text: '<happy-session>child</happy-session>' }] }));
        registerHappyBridgeTools(server, async () => ({ callTool }) as unknown as Client);
        const args = { requestId: 'task-a', title: 'Audit', prompt: 'Read source', directory: '/project', model: 'new', effort: 'ultra' };
        const tool = registrations.find(item => item.name === 'start_session');
        expect(HAPPY_MCP_BRIDGE_TOOL_NAMES).toContain('start_session');
        expect(tool?.config.inputSchema).toHaveProperty('requestId');
        expect(tool?.config.inputSchema).toHaveProperty('model');
        expect(tool?.config.inputSchema).toHaveProperty('effort');
        await tool!.handler(args);
        expect(callTool).toHaveBeenCalledWith({ name: 'start_session', arguments: args });
    });

    it('exposes and forwards all three session mail MCP tools through the Codex bridge', async () => {
        const { server, registrations } = createServerMock();
        const callTool = vi.fn(async () => ({ content: [{ type: 'text' as const, text: '{"success":true}' }] }));
        registerHappyBridgeTools(server, async () => ({ callTool }) as unknown as Client);

        expect(HAPPY_MCP_BRIDGE_TOOL_NAMES).toEqual(expect.arrayContaining([
            'list_linked_sessions',
            'report_task_done',
            'send_session_message',
        ]));

        await registrations.find(item => item.name === 'list_linked_sessions')!.handler({});
        const reportArgs = { requestId: 'done-1', status: 'succeeded', summary: 'Finished' };
        await registrations.find(item => item.name === 'report_task_done')!.handler(reportArgs);
        const msgArgs = { requestId: 'msg-1', toSessionId: 'parent', kind: 'reply', subject: 'Re', body: 'Ack', replyToMailId: 'mail_1' };
        await registrations.find(item => item.name === 'send_session_message')!.handler(msgArgs);

        expect(callTool).toHaveBeenNthCalledWith(1, { name: 'list_linked_sessions', arguments: {} });
        expect(callTool).toHaveBeenNthCalledWith(2, { name: 'report_task_done', arguments: reportArgs });
        expect(callTool).toHaveBeenNthCalledWith(3, { name: 'send_session_message', arguments: msgArgs });
    });

    it('preserves an explicit Cloudflare channel across the Codex bridge', async () => {
        const { server, registrations } = createServerMock();
        const callTool = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'published' }] }));
        registerHappyBridgeTools(server, async () => ({ callTool }) as unknown as Client);
        const args = { previewId: '11111111-1111-4111-8111-111111111111', mode: 'tunnel' };
        await registrations.find((tool) => tool.name === 'publish_preview')!.handler(args);
        expect(callTool).toHaveBeenCalledWith({ name: 'publish_preview', arguments: args });
    });
    it('forwards preview inventory and scoped close calls', async () => {
        const { server, registrations } = createServerMock();
        const callTool = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }));
        registerHappyBridgeTools(server, async () => ({ callTool }) as unknown as Client);
        await registrations.find((tool) => tool.name === 'list_previews')!.handler({});
        const args = { previewId: '11111111-1111-4111-8111-111111111111' };
        await registrations.find((tool) => tool.name === 'close_preview')!.handler(args);
        expect(callTool).toHaveBeenNthCalledWith(1, { name: 'list_previews', arguments: {} });
        expect(callTool).toHaveBeenNthCalledWith(2, { name: 'close_preview', arguments: args });
    });
    it('registers every first-party Happy bridge tool, including media delivery and finance_chart', () => {
        const { server, registrations } = createServerMock();

        registerHappyBridgeTools(server, async () => ({}) as Client);

        expect(registrations.map((registration) => registration.name)).toEqual([...HAPPY_MCP_BRIDGE_TOOL_NAMES]);
        expect(HAPPY_MCP_BRIDGE_TOOL_NAMES).toContain('finance_chart');
        expect(registrations.find((registration) => registration.name === 'send_image')?.config).toMatchObject({
            title: 'Send Image To Chat',
        });
        expect(registrations.find((registration) => registration.name === 'send_image')?.config.description)
            .toContain('current chat');
        expect(registrations.find((registration) => registration.name === 'send_image')?.config.inputSchema)
            .toHaveProperty('path');
        expect(registrations.find((registration) => registration.name === 'send_image')?.config.inputSchema)
            .toHaveProperty('prompt');
        expect(registrations.find((registration) => registration.name === 'send_file')?.config).toMatchObject({
            title: 'Send File To Chat',
        });
        expect(registrations.find((registration) => registration.name === 'send_file')?.config.inputSchema)
            .toHaveProperty('path');
        expect(registrations.find((registration) => registration.name === 'finance_chart')?.config).toMatchObject({
            title: 'Fetch Finance Chart',
        });
        expect(registrations.find((registration) => registration.name === 'finance_chart')?.config.inputSchema)
            .toHaveProperty('query');
    });

    it('forwards send_file calls to the per-session HTTP MCP server', async () => {
        const { server, registrations } = createServerMock();
        const callTool = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'ok send_file' }], isError: false }));
        registerHappyBridgeTools(server, async () => ({ callTool }) as unknown as Client);

        const sendFile = registrations.find((registration) => registration.name === 'send_file');
        const result = await sendFile?.handler({ path: '/tmp/acceptance.mp4', mimeType: 'video/mp4' });

        expect(callTool).toHaveBeenCalledWith({
            name: 'send_file',
            arguments: { path: '/tmp/acceptance.mp4', mimeType: 'video/mp4' },
        });
        expect(result).toMatchObject({ content: [{ type: 'text', text: 'ok send_file' }], isError: false });
    });

    it('forwards send_image calls to the HTTP MCP client', async () => {
        const { server, registrations } = createServerMock();
        const callTool = vi.fn(async (params: { name: string; arguments?: Record<string, unknown> }) => ({
            content: [{ type: 'text' as const, text: `ok ${params.name}` }],
            isError: false,
        }));

        registerHappyBridgeTools(server, async () => ({ callTool }) as unknown as Client);

        const sendImage = registrations.find((registration) => registration.name === 'send_image');
        expect(sendImage).toBeDefined();

        const result = await sendImage?.handler({ path: '/tmp/render.png', prompt: 'draw a cat', batchId: 'batch-1' });

        expect(callTool).toHaveBeenCalledWith({
            name: 'send_image',
            arguments: { path: '/tmp/render.png', prompt: 'draw a cat', batchId: 'batch-1' },
        });
        expect(result).toMatchObject({
            content: [{ type: 'text', text: 'ok send_image' }],
            isError: false,
        });
    });

    it('forwards browser step screenshots without using the chat image tool', async () => {
        const { server, registrations } = createServerMock();
        const callTool = vi.fn(async (params: { name: string; arguments?: Record<string, unknown> }) => ({
            content: [{ type: 'text' as const, text: `ok ${params.name}` }],
            isError: false,
        }));
        registerHappyBridgeTools(server, async () => ({ callTool }) as unknown as Client);

        expect(HAPPY_MCP_BRIDGE_TOOL_NAMES).toContain('report_browser_step');
        const reportBrowserStep = registrations.find((registration) => registration.name === 'report_browser_step');
        expect(reportBrowserStep).toBeDefined();
        expect(reportBrowserStep?.config.description).toBe(BROWSER_STEP_TOOL_DESCRIPTION);

        const result = await reportBrowserStep?.handler({
            path: '/tmp/ego-step.png',
            label: '已打开订单详情',
            runId: 'ego-task-42',
            skillName: 'ego-ops',
        });

        expect(callTool).toHaveBeenCalledWith({
            name: 'report_browser_step',
            arguments: { path: '/tmp/ego-step.png', label: '已打开订单详情', runId: 'ego-task-42', skillName: 'ego-ops' },
        });
        expect(result).toMatchObject({
            content: [{ type: 'text', text: 'ok report_browser_step' }],
            isError: false,
        });
    });

    it('forwards finance_chart calls to the HTTP MCP client', async () => {
        const { server, registrations } = createServerMock();
        const callTool = vi.fn(async (params: { name: string; arguments?: Record<string, unknown> }) => ({
            content: [{ type: 'text' as const, text: `ok ${params.name}` }],
            isError: false,
        }));

        registerHappyBridgeTools(server, async () => ({ callTool }) as unknown as Client);

        const financeChart = registrations.find((registration) => registration.name === 'finance_chart');
        expect(financeChart).toBeDefined();

        const result = await financeChart?.handler({ query: '上证指数', range: '1mo' });

        expect(callTool).toHaveBeenCalledWith({
            name: 'finance_chart',
            arguments: { query: '上证指数', range: '1mo' },
        });
        expect(result).toMatchObject({
            content: [{ type: 'text', text: 'ok finance_chart' }],
            isError: false,
        });
    });

    it('returns an MCP error result when forwarding fails', async () => {
        const { server, registrations } = createServerMock();

        registerHappyBridgeTools(server, async () => {
            throw new Error('HTTP MCP unavailable');
        });

        const sendImage = registrations.find((registration) => registration.name === 'send_image');
        expect(sendImage).toBeDefined();

        const result = await sendImage?.handler({ path: '/tmp/render.png' });

        expect(result).toMatchObject({
            content: [{ type: 'text', text: 'Failed to send image: HTTP MCP unavailable' }],
            isError: true,
        });
    });

    it('emits Codex/OpenAI-compatible array schemas without tuple array-form items or prefixItems', async () => {
        const server = new McpServer({ name: 'schema-compat-test', version: '1.0.0' });
        registerHappyBridgeTools(server, async () => ({ callTool: vi.fn() }) as unknown as Client);
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        await server.connect(serverTransport);
        const client = new Client({ name: 'schema-compat-client', version: '1.0.0' });
        await client.connect(clientTransport);
        try {
            const { tools } = await client.listTools();
            const walk = (node: unknown, path: string): void => {
                if (!node || typeof node !== 'object') return;
                if (Array.isArray(node)) {
                    node.forEach((child, idx) => walk(child, `${path}[${idx}]`));
                    return;
                }
                const obj = node as Record<string, unknown>;
                if ('items' in obj) {
                    expect(Array.isArray(obj.items), `Tuple array-form items found at ${path}`).toBe(false);
                }
                expect('prefixItems' in obj, `prefixItems found at ${path}`).toBe(false);
                expect('additionalItems' in obj, `additionalItems found at ${path}`).toBe(false);
                for (const [key, value] of Object.entries(obj)) {
                    walk(value, `${path}.${key}`);
                }
            };
            for (const tool of tools) {
                walk(tool.inputSchema, tool.name);
            }
            const htmlRender = tools.find((tool) => tool.name === 'html_render');
            expect(htmlRender).toBeDefined();
            expect((htmlRender?.inputSchema as any)?.properties?.heights).toMatchObject({
                type: 'array',
                items: {
                    type: 'array',
                    items: { type: 'integer' },
                    minItems: 2,
                    maxItems: 2,
                },
            });
        } finally {
            await client.close();
            await server.close();
        }
    });
});
