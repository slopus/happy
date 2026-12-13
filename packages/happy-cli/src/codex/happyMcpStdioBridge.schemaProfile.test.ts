import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { AGY_EAGER_CATALOG_BUDGET_BYTES } from './happyMcpSchemaProfile';

const cliRoot = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(import.meta.url);
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

function bridge(args: string[] = []) {
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ['--import', require.resolve('tsx'), join(cliRoot, 'src/codex/happyMcpStdioBridge.ts'),
      '--url', 'http://127.0.0.1:1', ...args], cwd: cliRoot, stderr: 'pipe' });
  let stderr = '';
  transport.stderr?.on('data', chunk => { stderr += chunk.toString(); });
  const client = new Client({ name: 'schema-profile-test', version: '1.0.0' });
  cleanups.push(() => client.close());
  return { client, transport, stderr: () => stderr };
}

describe('Happy MCP schema profiles through real STDIO', () => {
  it('exports compact AGY payload wrappers for the three heaviest tools while leaving other tools and the default catalog unchanged', async () => {
    const ordinary = bridge();
    await ordinary.client.connect(ordinary.transport);
    const original = await ordinary.client.listTools();
    const agy = bridge(['--schema-profile', 'antigravity']);
    await agy.client.connect(agy.transport);
    const compatible = await agy.client.listTools();

    for (const name of ['agent_roles', 'delegate_task', 'delegation_batch', 'project_canvas_change', 'schedule_task']) {
      const orig = original.tools.find(tool => tool.name === name)!;
      const comp = compatible.tools.find(tool => tool.name === name)!;
      expect(orig.inputSchema.properties).not.toHaveProperty('payload');
      expect(comp.inputSchema).toMatchObject({
        type: 'object',
        properties: { payload: { type: 'string' } },
        required: ['payload'],
        additionalProperties: false,
      });
      expect(Buffer.byteLength(JSON.stringify(comp), 'utf8')).toBeLessThan(600);
    }

    const otherTools = (catalog: typeof original) =>
      catalog.tools.filter(tool => !['agent_roles', 'delegate_task', 'delegation_batch', 'project_canvas_change', 'schedule_task'].includes(tool.name));
    expect(otherTools(compatible).map(tool => tool.name)).toEqual(otherTools(original).map(tool => tool.name));
    for (const tool of otherTools(compatible)) {
      expect(tool.inputSchema).not.toHaveProperty('$schema');
      expect((tool.description ?? '').length).toBeLessThanOrEqual(200);
    }
    const totalAgyUtf8Bytes = Buffer.byteLength(JSON.stringify(compatible.tools), 'utf8');
    expect(totalAgyUtf8Bytes).toBeLessThanOrEqual(AGY_EAGER_CATALOG_BUDGET_BYTES);
  });

  it.each([{ args: ['--schema-profile', 'unknown'] }, { args: ['--schema-profile'] }])('rejects an unsupported or missing profile before accepting a connection: %j', async ({ args }) => {
    const instance = bridge(args);
    await expect(instance.client.connect(instance.transport)).rejects.toThrow(/Connection closed/i);
    expect(instance.stderr()).toMatch(/schema profile/i);
  });
});
