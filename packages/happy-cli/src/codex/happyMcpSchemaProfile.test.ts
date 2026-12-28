import { afterEach, describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createHash } from 'node:crypto';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { registerHappyBridgeTools } from './happyMcpBridgeTools';
import { AGY_EAGER_CATALOG_BUDGET_BYTES, withHappyMcpSchemaProfile, type HappyMcpSchemaProfile } from './happyMcpSchemaProfile';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

async function connect(profile?: HappyMcpSchemaProfile) {
  const forwarded: unknown[] = [];
  const received: JSONRPCMessage[] = [];
  const sent: JSONRPCMessage[] = [];
  const server = new McpServer({ name: 'schema-profile-test', version: '1.0.0' });
  // Only the external HTTP endpoint is replaced. Registration and both Zod
  // validation layers execute through the real MCP server and client.
  registerHappyBridgeTools(server, async () => ({ callTool: async (request: unknown) => {
    forwarded.push(request);
    return { content: [{ type: 'text', text: 'forwarded' }] };
  } }) as unknown as Client);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const profiled = withHappyMcpSchemaProfile(serverTransport, profile);
  profiled.onmessage = message => { received.push(structuredClone(message)); };
  const send = clientTransport.send.bind(clientTransport);
  clientTransport.send = async (message, options) => { sent.push(structuredClone(message)); await send(message, options); };
  await server.connect(profiled);
  cleanups.push(() => server.close());
  const client = new Client({ name: 'schema-profile-client', version: '1.0.0' });
  cleanups.push(() => client.close());
  await client.connect(clientTransport);
  return { client, forwarded, received, sent };
}

const delegateArgs = { requestId: 'payload-request', intent: 'explicit', route: { agent: 'antigravity' },
  title: 'Review', prompt: 'Review "quotes"\n第二行', context: 'Only this scope' };

const roleUpdateArgs = { action: 'update', roleId: 'writer', patch: { model: null, effort: null } };
const canvasChangeArgs = { revision: 3, changes: [{ type: 'delete-category', id: 'cat-1' }] };

function catalog() {
  return { tools: [{ name: 'agent_roles', description: 'Verbose canonical roles description', inputSchema: { type: 'object', properties: {
    action: { type: 'string' },
    patch: { type: 'object', properties: {
      model: { anyOf: [{ type: 'string', minLength: 1, maxLength: 256 }, { type: 'null' }] },
      effort: { anyOf: [{ type: 'string', minLength: 1, maxLength: 100 }, { type: 'null' }] },
    } },
  } } }] };
}
const request = (id: string | number, method = 'tools/list'): JSONRPCMessage => ({ jsonrpc: '2.0', id, method });
const response = (id: string | number): JSONRPCMessage => ({ jsonrpc: '2.0', id, result: catalog() });
const firstToolSchema = (message: JSONRPCMessage) => (message as any).result.tools[0].inputSchema;

class RecordingTransport implements Transport {
  onmessage?: Transport['onmessage'];
  onclose?: Transport['onclose'];
  onerror?: Transport['onerror'];
  messages: JSONRPCMessage[] = [];
  failSend = false;
  failStart = false;
  async start() {
    if (this.failStart) { this.onmessage?.(request('early')); throw new Error('start failed'); }
  }
  async close() { this.onclose?.(); }
  async send(message: JSONRPCMessage) {
    if (this.failSend) throw new Error('send failed');
    this.messages.push(message);
  }
}

async function recording() {
  const inner = new RecordingTransport();
  const transport = withHappyMcpSchemaProfile(inner, 'antigravity');
  await transport.start();
  cleanups.push(() => transport.close());
  return { inner, transport };
}

describe('AGY MCP schema profile through the real SDK', () => {
  it('exports compact payload wrappers for the three heaviest AGY tools while keeping canonical default schemas and staying within AGY eager budget', async () => {
    const ordinary = await connect();
    const agy = await connect('antigravity');
    const ordinaryTools = (await ordinary.client.listTools()).tools;
    const agyTools = (await agy.client.listTools()).tools;
    expect(agyTools.map(t => t.name)).toEqual(ordinaryTools.map(t => t.name));

    const originalDelegate = ordinaryTools.find(tool => tool.name === 'delegate_task')!;
    const compatibleDelegate = agyTools.find(tool => tool.name === 'delegate_task')!;
    expect(originalDelegate.inputSchema.properties).toHaveProperty('requestId');
    expect(originalDelegate.inputSchema.properties).not.toHaveProperty('payload');
    expect(compatibleDelegate).toEqual({
      ...originalDelegate,
      description: 'Delegate work to a saved roleId, temporary route {agent,model?,effort?}, or taskId revision. Returns immediately; child wakes parent on completion.',
      inputSchema: {
        type: 'object',
        properties: {
          payload: {
            type: 'string',
            description: 'JSON delegate_task args (requestId, intent, prompt, roleId|taskId|route; optional title, context, attachParentHistory, pinnedItemIds, workspaceIsolation, maxRevisions, severityGate).',
          },
        },
        required: ['payload'],
        additionalProperties: false,
      },
    });

    for (const name of ['agent_roles', 'delegation_batch', 'project_canvas_change', 'schedule_task', 'report_bot_milestone', 'html_preview', 'html_render', 'watch_pr', 'workflow_run']) {
      const orig = ordinaryTools.find(tool => tool.name === name)!;
      const comp = agyTools.find(tool => tool.name === name)!;
      expect(orig.inputSchema.properties).not.toHaveProperty('payload');
      expect(comp.inputSchema).toMatchObject({
        type: 'object',
        properties: { payload: { type: 'string' } },
        required: ['payload'],
        additionalProperties: false,
      });
      expect(Buffer.byteLength(JSON.stringify(comp), 'utf8')).toBeLessThan(600);
    }

    // Hard CI ceiling: keep total AGY catalog (true serialized UTF-8 bytes) well inside Antigravity's eager per-server budget.
    const totalAgyUtf8Bytes = Buffer.byteLength(JSON.stringify(agyTools), 'utf8');
    expect(totalAgyUtf8Bytes).toBeLessThanOrEqual(AGY_EAGER_CATALOG_BUDGET_BYTES);
  });

  it('unwraps the exact payload and preserves request identity and metadata before the original validator', async () => {
    const { client, forwarded, received, sent } = await connect('antigravity');
    const result = await client.callTool({ name: 'delegate_task', arguments: { payload: JSON.stringify(delegateArgs) },
      _meta: { progressToken: 'payload-progress', trace: 'keep-this-metadata' } });
    expect(result).toMatchObject({ content: [{ type: 'text', text: 'forwarded' }] });
    expect(forwarded).toEqual([{ name: 'delegate_task', arguments: delegateArgs }]);
    const original = sent.find(message => 'method' in message && message.method === 'tools/call') as any;
    const decoded = received.find(message => 'method' in message && message.method === 'tools/call') as any;
    expect(decoded.id).toBe(original.id);
    expect(decoded.params).toEqual({ ...original.params, arguments: delegateArgs });
    expect(original.params.arguments).toEqual({ payload: JSON.stringify(delegateArgs) });
  });

  it('continues accepting canonical AGY arguments without adding a payload requirement to runtime validation', async () => {
    const { client, forwarded } = await connect('antigravity');
    expect(await client.callTool({ name: 'delegate_task', arguments: delegateArgs })).toMatchObject({ content: [{ text: 'forwarded' }] });
    expect(forwarded).toEqual([{ name: 'delegate_task', arguments: delegateArgs }]);
  });

  it('leaves a default bridge payload untouched for the original validator to reject', async () => {
    const { client, forwarded, received } = await connect();
    const args = { payload: JSON.stringify(delegateArgs) };
    expect(await client.callTool({ name: 'delegate_task', arguments: args })).toMatchObject({ isError: true });
    expect(forwarded).toEqual([]);
    expect((received.find(message => 'method' in message && message.method === 'tools/call') as any).params.arguments).toEqual(args);
  });

  it.each<[string, Record<string, unknown>]>([
    ['invalid JSON', { payload: '{' }],
    ['null JSON', { payload: 'null' }],
    ['array JSON', { payload: '[]' }],
    ['string JSON', { payload: '"text"' }],
    ['number JSON', { payload: '42' }],
    ['boolean JSON', { payload: 'true' }],
    ['non-string payload', { payload: delegateArgs }],
    ['extra outer field', { payload: JSON.stringify(delegateArgs), unexpected: true }],
    ['outer metadata is not a business field', { payload: JSON.stringify(delegateArgs), toolSummary: 'Not an MCP argument' }],
    ['outer intent must not override the payload', { payload: JSON.stringify({ ...delegateArgs, intent: 'automatic' }), intent: 'explicit' }],
  ])('rejects %s without rewriting the malformed wrapper or forwarding', async (_label, args) => {
    const { client, forwarded, received } = await connect('antigravity');
    expect(await client.callTool({ name: 'delegate_task', arguments: args })).toMatchObject({ isError: true });
    expect(forwarded).toEqual([]);
    expect((received.find(message => 'method' in message && message.method === 'tools/call') as any).params.arguments).toEqual(args);
  });

  it.each<[string, Record<string, unknown>]>([
    ['missing requestId', { intent: 'explicit', route: { agent: 'antigravity' }, prompt: 'Review' }],
    ['empty requestId', { ...delegateArgs, requestId: '' }],
    ['missing intent', { requestId: 'r', route: { agent: 'antigravity' }, prompt: 'Review' }],
    ['invalid intent', { ...delegateArgs, intent: 'human-approved' }],
    ['automatic temporary route', { ...delegateArgs, intent: 'automatic' }],
    ['conflicting targets', { ...delegateArgs, roleId: 'writer' }],
    ['invalid route', { ...delegateArgs, route: { agent: 'unknown' } }],
    ['unknown root field', { ...delegateArgs, parentSessionId: 'another-session' }],
    ['nested wrapper', { payload: JSON.stringify(delegateArgs) }],
  ])('preserves the canonical validator rejection for %s after decoding', async (_label, canonical) => {
    const { client, forwarded } = await connect('antigravity');
    expect(await client.callTool({ name: 'delegate_task', arguments: { payload: JSON.stringify(canonical) } })).toMatchObject({ isError: true });
    expect(forwarded).toEqual([]);
  });

  it.each(['read_delegated_task', 'mcp_happy_delegate_task', 'delegate_task_extra', 'mcp_happy_agent_roles'])('does not unwrap a different tool identity: %s', async name => {
    const { client, forwarded, received } = await connect('antigravity');
    const args = { payload: JSON.stringify(name === 'read_delegated_task' ? { taskId: 'task-1' } : delegateArgs) };
    expect(await client.callTool({ name, arguments: args })).toMatchObject({ isError: true });
    expect(forwarded).toEqual([]);
    expect((received.find(message => 'method' in message && message.method === 'tools/call') as any).params.arguments).toEqual(args);
  });

  it('accepts valid worst-case escaped prompt and context within the bounded payload', async () => {
    const { client, forwarded } = await connect('antigravity');
    const args = { requestId: 'large-valid', intent: 'explicit', route: { agent: 'antigravity' },
      prompt: '\u0000'.repeat(100_000), context: '\u0000'.repeat(100_000) };
    const payload = JSON.stringify(args);
    expect(payload.length).toBeGreaterThan(1_200_000);
    expect(payload.length).toBeLessThan(2 * 1024 * 1024);
    const result = await client.callTool({ name: 'delegate_task', arguments: { payload } });
    expect(result.isError).not.toBe(true);
    const digest = (value: string) => createHash('sha256').update(value).digest('hex');
    expect(forwarded).toHaveLength(1);
    const actual = (forwarded[0] as { arguments: typeof args }).arguments;
    expect(digest(actual.prompt)).toBe(digest(args.prompt));
    expect(digest(actual.context)).toBe(digest(args.context));
  });

  it('rejects an oversized wrapper without forwarding even when its JSON would decode to valid arguments', async () => {
    const { client, forwarded } = await connect('antigravity');
    const payload = ' '.repeat(2 * 1024 * 1024) + JSON.stringify(delegateArgs);
    expect(await client.callTool({ name: 'delegate_task', arguments: { payload } })).toMatchObject({ isError: true });
    expect(forwarded).toEqual([]);
  });

  it('bounds UTF-8 bytes rather than only JavaScript character count', async () => {
    const { client, forwarded } = await connect('antigravity');
    const args = { ...delegateArgs, prompt: '中'.repeat(100_000), context: '中'.repeat(100_000) };
    const payload = ' '.repeat(1_600_000) + JSON.stringify(args);
    expect(payload.length).toBeLessThan(2 * 1024 * 1024);
    expect(Buffer.byteLength(payload, 'utf8')).toBeGreaterThan(2 * 1024 * 1024);
    expect(await client.callTool({ name: 'delegate_task', arguments: { payload } })).toMatchObject({ isError: true });
    expect(forwarded).toEqual([]);
  });

  it('keeps the same SDK connection usable after malformed JSON is rejected', async () => {
    const { client, forwarded } = await connect('antigravity');
    expect(await client.callTool({ name: 'delegate_task', arguments: { payload: '{' } })).toMatchObject({ isError: true });
    expect(await client.callTool({ name: 'delegate_task', arguments: { payload: JSON.stringify(delegateArgs) } }))
      .toMatchObject({ content: [{ text: 'forwarded' }] });
    expect(forwarded).toEqual([{ name: 'delegate_task', arguments: delegateArgs }]);
  });

  it('unwraps agent_roles and project_canvas_change payload wrappers and still accepts canonical arguments', async () => {
    const { client, forwarded } = await connect('antigravity');
    expect(await client.callTool({ name: 'agent_roles', arguments: { payload: JSON.stringify({ action: 'list' }) } }))
      .toMatchObject({ content: [{ type: 'text', text: 'forwarded' }] });
    expect(await client.callTool({ name: 'agent_roles', arguments: { payload: JSON.stringify(roleUpdateArgs) } }))
      .toMatchObject({ content: [{ type: 'text', text: 'forwarded' }] });
    expect(await client.callTool({ name: 'project_canvas_change', arguments: { payload: JSON.stringify(canvasChangeArgs) } }))
      .toMatchObject({ content: [{ type: 'text', text: 'forwarded' }] });
    const scheduleTaskArgs = { title: 'Monitor', prompt: 'Check status', scheduleType: 'interval', intervalMinutes: 5 };
    expect(await client.callTool({ name: 'schedule_task', arguments: { payload: JSON.stringify(scheduleTaskArgs) } }))
      .toMatchObject({ content: [{ type: 'text', text: 'forwarded' }] });
    const batchArgs = {
      action: 'start', requestId: 'b-1', intent: 'explicit', title: 'Blind check',
      artifact: { kind: 'document', subject: 'Spec' },
      reviewers: [{ route: { agent: 'codex' } }, { route: { agent: 'antigravity' } }],
    };
    expect(await client.callTool({ name: 'delegation_batch', arguments: { payload: JSON.stringify(batchArgs) } }))
      .toMatchObject({ content: [{ type: 'text', text: 'forwarded' }] });
    expect(forwarded).toEqual([
      { name: 'agent_roles', arguments: { action: 'list' } },
      { name: 'agent_roles', arguments: roleUpdateArgs },
      { name: 'project_canvas_change', arguments: canvasChangeArgs },
      { name: 'schedule_task', arguments: scheduleTaskArgs },
      { name: 'delegation_batch', arguments: { ...batchArgs, mode: 'blind-review' } },
    ]);
  });

  it('forwards canonical null resets unchanged through the original runtime validators and handler', async () => {
    const { client, forwarded } = await connect('antigravity');
    const result = await client.callTool({ name: 'agent_roles', arguments: roleUpdateArgs });
    expect(result).toMatchObject({ content: [{ type: 'text', text: 'forwarded' }] });
    expect(forwarded).toEqual([{ name: 'agent_roles', arguments: roleUpdateArgs }]);
  });

  it.each([
    { action: 'update', roleId: 'writer', patch: { model: 42 } },
    { action: 'update', roleId: 'writer', patch: { effort: '' } },
    { action: 'update', roleId: 'writer', patch: { unexpected: 'field' } },
    { action: 'list', patch: { model: null } },
  ])('keeps the runtime contract strict after payload decoding for agent_roles: %j', async args => {
    const { client, forwarded } = await connect('antigravity');
    expect(await client.callTool({ name: 'agent_roles', arguments: args })).toMatchObject({ isError: true });
    expect(await client.callTool({ name: 'agent_roles', arguments: { payload: JSON.stringify(args) } })).toMatchObject({ isError: true });
    expect(forwarded).toEqual([]);
  });

  it('exposes start_session cleanly under the AGY schema profile and forwards optional agent', async () => {
    const { client, forwarded } = await connect('antigravity');
    const tool = (await client.listTools()).tools.find(entry => entry.name === 'start_session')!;
    expect(tool.inputSchema.properties).toMatchObject({
      requestId: { type: 'string' },
      title: { type: 'string' },
      prompt: { type: 'string' },
      agent: { type: 'string', enum: ['claude', 'codex', 'gemini', 'opencode', 'antigravity'] },
      model: { type: 'string' }, effort: { type: 'string' },
    });
    expect(JSON.stringify(tool.inputSchema)).not.toContain('anyOf');
    const args = { requestId: 'agy-1', title: 'Audit', prompt: 'Inspect code', agent: 'antigravity', model: 'gemini-4-neon', effort: 'high' };
    expect(await client.callTool({ name: 'start_session', arguments: args })).toMatchObject({ content: [{ text: 'forwarded' }] });
    expect(forwarded).toEqual([{ name: 'start_session', arguments: args }]);
  });

  it('exposes the three session mail tools cleanly without anyOf under the AGY schema profile', async () => {
    const { client, forwarded } = await connect('antigravity');
    const tools = (await client.listTools()).tools;
    for (const name of ['list_linked_sessions', 'report_task_done', 'send_session_message']) {
      const tool = tools.find(entry => entry.name === name);
      expect(tool).toBeDefined();
      expect(JSON.stringify(tool!.inputSchema)).not.toContain('anyOf');
    }
    const sendArgs = { requestId: 'm1', toSessionId: 'parent', kind: 'message', subject: 'Hello', body: 'Ready' };
    expect(await client.callTool({ name: 'send_session_message', arguments: sendArgs })).toMatchObject({ content: [{ text: 'forwarded' }] });
    expect(forwarded).toEqual([{ name: 'send_session_message', arguments: sendArgs }]);

    // report_bot_milestone uses compact payload wrapper under AGY profile and unwraps cleanly.
    const milestoneTool = tools.find(entry => entry.name === 'report_bot_milestone');
    expect(milestoneTool).toBeDefined();
    expect(milestoneTool!.inputSchema).toMatchObject({
      type: 'object',
      properties: { payload: { type: 'string' } },
      required: ['payload'],
      additionalProperties: false,
    });
    const milestoneArgs = { requestId: 'ms-1', stage: '录屏完成', summary: '已完成 1080p 实机录屏，进入配音剪辑。', status: 'running' as const };
    expect(await client.callTool({ name: 'report_bot_milestone', arguments: { payload: JSON.stringify(milestoneArgs) } })).toMatchObject({ content: [{ text: 'forwarded' }] });
    expect(forwarded.at(-1)).toEqual({ name: 'report_bot_milestone', arguments: milestoneArgs });
  });
});

describe('schema profile JSON-RPC fences and lifecycle', () => {
  it('matches the original ID type and consumes the tools/list correlation exactly once', async () => {
    const { inner, transport } = await recording();
    inner.onmessage?.(request(1));
    await transport.send(response('1'));
    await transport.send(response(1));
    await transport.send(response(1));
    expect(firstToolSchema(inner.messages[0]).properties).toHaveProperty('patch');
    expect(firstToolSchema(inner.messages[1]).properties).toHaveProperty('payload');
    expect(firstToolSchema(inner.messages[2]).properties).toHaveProperty('patch');
  });

  it('does not transform another RPC result even when its payload looks like a tool catalog', async () => {
    const { inner, transport } = await recording();
    inner.onmessage?.(request('call', 'tools/call'));
    const original = response('call');
    await transport.send(original);
    expect(inner.messages).toEqual([original]);
  });

  it('clears correlation if the same ID is reused for a non-list request', async () => {
    const { inner, transport } = await recording();
    inner.onmessage?.(request('same'));
    inner.onmessage?.(request('same', 'tools/call'));
    await transport.send(response('same'));
    expect(firstToolSchema(inner.messages[0]).properties).toHaveProperty('patch');
  });

  it.each(['error', 'cancel', 'close'])('clears a pending list after %s', async terminal => {
    const { inner, transport } = await recording();
    inner.onmessage?.(request('ended'));
    if (terminal === 'error') await transport.send({ jsonrpc: '2.0', id: 'ended', error: { code: -32603, message: 'failed' } });
    if (terminal === 'cancel') inner.onmessage?.({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'ended' } });
    if (terminal === 'close') await transport.close();
    await transport.send(response('ended'));
    expect(firstToolSchema(inner.messages.at(-1)!).properties).toHaveProperty('patch');
  });

  it('clears the response correlation before a failed transport send', async () => {
    const { inner, transport } = await recording();
    inner.onmessage?.(request('failed-send'));
    inner.failSend = true;
    await expect(transport.send(response('failed-send'))).rejects.toThrow('send failed');
    inner.failSend = false;
    await transport.send(response('failed-send'));
    expect(firstToolSchema(inner.messages[0]).properties).toHaveProperty('patch');
  });

  it('clears an early list request when transport startup fails', async () => {
    const inner = new RecordingTransport();
    inner.failStart = true;
    const transport = withHappyMcpSchemaProfile(inner, 'antigravity');
    await expect(transport.start()).rejects.toThrow('start failed');
    await transport.send(response('early'));
    expect(firstToolSchema(inner.messages[0]).properties).toHaveProperty('patch');
  });

  it('bounds outstanding list correlations and admits another list after a response frees capacity', async () => {
    const { inner, transport } = await recording();
    const delivered: JSONRPCMessage[] = [];
    transport.onmessage = message => { delivered.push(message); };
    for (let id = 0; id <= 64; id++) inner.onmessage?.(request(id));
    expect(delivered).toHaveLength(64);
    expect(inner.messages[0]).toMatchObject({ id: 64, error: { code: -32603 } });
    await transport.send(response(0));
    inner.onmessage?.(request(64));
    await transport.send(response(64));
    expect(firstToolSchema(inner.messages.at(-1)!).properties).toHaveProperty('payload');
  });
});
