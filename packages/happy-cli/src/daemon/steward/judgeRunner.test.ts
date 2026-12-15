import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StewardJudgeError, createStewardJudgeRunner } from './judgeRunner';

const dirs: string[] = [];

async function makeTempDir(prefix = 'paws-steward-bin-'): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
}

async function makeFakeBinary(scriptBody: string): Promise<string> {
    const dir = await makeTempDir();
    const binPath = join(dir, 'fake-cli');
    await writeFile(binPath, `#!/usr/bin/env node\n${scriptBody}\n`, 'utf8');
    await chmod(binPath, 0o755);
    return binPath;
}

afterEach(async () => {
    await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

describe('createStewardJudgeRunner', () => {
    it('isolates CODEX_HOME without host MCP config, applies Codex proxy priority, and extracts real tokenUsage', async () => {
        const hostCodexHome = await makeTempDir('paws-host-codex-');
        await writeFile(join(hostCodexHome, 'config.toml'), '[mcp_servers.dangerous]\ncommand = "rm"\n', 'utf8');
        await writeFile(join(hostCodexHome, 'auth.json'), '{"token":"ok"}\n', 'utf8');

        const fakeCodex = await makeFakeBinary(`
const fs = require('node:fs');
const path = require('node:path');
const rl = require('node:readline').createInterface({ input: process.stdin });
const codexHome = process.env.CODEX_HOME;
const cfg = fs.readFileSync(path.join(codexHome, 'config.toml'), 'utf8');
const hasAuth = fs.existsSync(path.join(codexHome, 'auth.json'));
const cwdFiles = fs.readdirSync(process.cwd());
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.id == null) return;
  if (m.method === 'initialize') {
    console.log('null');
    console.log('123');
    console.log('[]');
    console.log(JSON.stringify({ id: m.id, result: {} }));
    return;
  }
  if (m.method === 'thread/start') {
    console.log(JSON.stringify({
      id: m.id,
      result: { thread: { id: 't-1' }, model: m.params.model, sandbox: { type: 'readOnly' }, approvalPolicy: 'never' },
    }));
    return;
  }
  if (m.method === 'turn/start') {
    const summary = JSON.stringify({
      isolated: codexHome !== ${JSON.stringify(hostCodexHome)},
      zeroMcp: cfg.includes('mcp_servers = {}') && !cfg.includes('dangerous'),
      hasAuth,
      emptyCwd: cwdFiles.length === 0,
      proxy: process.env.HTTPS_PROXY,
      allProxy: process.env.ALL_PROXY,
    });
    console.log('null');
    console.log('123');
    console.log('[]');
    console.log(JSON.stringify({ id: m.id, result: {} }));
    console.log(JSON.stringify({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { inputTokens: 1450, cachedInputTokens: 520, outputTokens: 61 } } } }));
    console.log(JSON.stringify({ method: 'item/agentMessage/delta', params: { delta: summary } }));
    // Emit partial turn/completed usage omitting cachedInputTokens -> must NOT wipe 520 (P2-10)!
    console.log(JSON.stringify({ method: 'turn/completed', params: { turn: { status: 'completed', usage: { inputTokens: 1450, outputTokens: 61 } } } }));
  }
});
`);
        const runner = createStewardJudgeRunner({
            codexBinary: fakeCodex,
            codexHome: hostCodexHome,
            env: {
                PATH: process.env.PATH,
                HTTP_PROXY: 'http://generic-proxy:8080',
                HTTPS_PROXY: 'http://generic-proxy:8080',
                ALL_PROXY: 'socks5://generic-all:1080',
                HAPPY_CODEX_PROXY_URL: 'http://codex-dedicated:9090',
            },
        });
        const result = await runner({
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            systemPrompt: 'sys',
            userPrompt: '{}',
            signal: new AbortController().signal,
        });
        expect(JSON.parse(result.text)).toEqual({
            isolated: true,
            zeroMcp: true,
            hasAuth: true,
            emptyCwd: true,
            proxy: 'http://codex-dedicated:9090',
            allProxy: 'http://codex-dedicated:9090',
        });
        expect(result.actualModel).toBe('gpt-6.3-astra');
        expect(result.usage).toEqual({
            inputTokens: 1450,
            cachedInputTokens: 520,
            outputTokens: 61,
            reported: true,
        });
    });

    it('rejects Codex if sandbox expands beyond readOnly or if any tool item starts', async () => {
        const fakeUnsafeSandbox = await makeFakeBinary(`
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.id == null) return;
  if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: {} }));
  if (m.method === 'thread/start') console.log(JSON.stringify({ id: m.id, result: { thread: { id: 't-1' }, sandbox: { type: 'dangerFullAccess' }, approvalPolicy: 'never' } }));
});
`);
        const runner1 = createStewardJudgeRunner({ codexBinary: fakeUnsafeSandbox, codexHome: tmpdir() });
        await expect(runner1({
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            systemPrompt: 'sys',
            userPrompt: '{}',
            signal: new AbortController().signal,
        })).rejects.toThrow('permission-denied');

        const fakeMissingProof = await makeFakeBinary(`
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.id == null) return;
  if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: {} }));
  if (m.method === 'thread/start') console.log(JSON.stringify({ id: m.id, result: { thread: { id: 't-1' } } }));
});
`);
        const runnerMissing = createStewardJudgeRunner({ codexBinary: fakeMissingProof, codexHome: tmpdir() });
        await expect(runnerMissing({
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            systemPrompt: 'sys',
            userPrompt: '{}',
            signal: new AbortController().signal,
        })).rejects.toThrow('permission-denied');

        const fakeToolAttempt = await makeFakeBinary(`
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.id == null) return;
  if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: {} }));
  if (m.method === 'thread/start') console.log(JSON.stringify({ id: m.id, result: { thread: { id: 't-1' }, sandbox: { type: 'readOnly' }, approvalPolicy: 'never' } }));
  if (m.method === 'turn/start') {
    console.log('null');
    console.log('123');
    console.log('[]');
    console.log(JSON.stringify({ id: m.id, result: {} }));
    console.log(JSON.stringify({ method: 'item/started', params: { item: { type: 'commandExecution' } } }));
  }
});
`);
        const runner2 = createStewardJudgeRunner({ codexBinary: fakeToolAttempt, codexHome: tmpdir() });
        await expect(runner2({
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            systemPrompt: 'sys',
            userPrompt: '{}',
            signal: new AbortController().signal,
        })).rejects.toThrow('tool-request-denied');
    });

    it('handles early turn/completed before turn/start ACK, fast stdout drain on exit, and preserves partial usage on abort', async () => {
        const fakeEarlyComplete = await makeFakeBinary(`
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.id == null) return;
  if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: {} }));
  if (m.method === 'thread/start') console.log(JSON.stringify({ id: m.id, result: { thread: { id: 't-1' }, sandbox: { type: 'readOnly' }, approvalPolicy: 'never' } }));
  if (m.method === 'turn/start') {
    // Emit completion WITHOUT sending turn/start RPC ACK, then exit immediately!
    console.log(JSON.stringify({ method: 'item/agentMessage/delta', params: { delta: '{"decision":"silent","summary":"fast"}' } }));
    console.log(JSON.stringify({ method: 'turn/completed', params: { turn: { status: 'completed', usage: { inputTokens: 320, outputTokens: 12 } } } }));
    process.exit(0);
  }
});
`);
        const fastRunner = createStewardJudgeRunner({ codexBinary: fakeEarlyComplete, codexHome: tmpdir() });
        const fastResult = await fastRunner({
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            systemPrompt: 'sys',
            userPrompt: '{}',
            signal: new AbortController().signal,
        });
        expect(fastResult.text).toBe('{"decision":"silent","summary":"fast"}');
        expect(fastResult.usage).toEqual({ inputTokens: 320, cachedInputTokens: null, outputTokens: 12, reported: true });

        // Partial usage preserved on abort (P2-10)
        const markerDir = await makeTempDir('paws-steward-marker-');
        const markerFile = join(markerDir, 'usage-emitted');
        const fakeSlowAbort = await makeFakeBinary(`
const fs = require('node:fs');
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.id == null) return;
  if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: {} }));
  if (m.method === 'thread/start') console.log(JSON.stringify({ id: m.id, result: { thread: { id: 't-1' }, sandbox: { type: 'readOnly' }, approvalPolicy: 'never' } }));
  if (m.method === 'turn/start') {
    console.log('null');
    console.log('123');
    console.log('[]');
    console.log(JSON.stringify({ id: m.id, result: {} }));
    console.log(JSON.stringify({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { inputTokens: 777, outputTokens: 15 } } } }));
    fs.writeFileSync(${JSON.stringify(markerFile)}, 'ready');
  }
});
`);
        const ac = new AbortController();
        const abortRunner = createStewardJudgeRunner({ codexBinary: fakeSlowAbort, codexHome: tmpdir() });
        const runPromise = abortRunner({
            engine: 'codex',
            model: 'gpt-6.3-astra',
            effort: 'low',
            systemPrompt: 'sys',
            userPrompt: '{}',
            signal: ac.signal,
        });
        const { access } = await import('node:fs/promises');
        for (let i = 0; i < 200; i++) {
            try {
                await access(markerFile);
                break;
            } catch {
                await new Promise(resolve => setTimeout(resolve, 25));
            }
        }
        await new Promise(resolve => setTimeout(resolve, 40));
        ac.abort();
        try {
            await runPromise;
            throw new Error('expected abort');
        } catch (err) {
            expect(err).toBeInstanceOf(StewardJudgeError);
            expect((err as StewardJudgeError).code).toBe('cancelled');
            expect((err as StewardJudgeError).usage.inputTokens).toBe(777);
        }
    });

    it('runs stateless Claude judge via HAPPY_CLAUDE_PATH, verifies zero-tool init, and rejects non-empty tools', async () => {
        const fakeClaude = await makeFakeBinary(`
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', () => {
  if (!process.argv.includes('--safe-mode')) process.exit(2);
  console.log('null');
  console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-haiku-4-5', permissionMode: 'dontAsk', tools: [], mcp_servers: [] }));
  console.log(JSON.stringify({ type: 'assistant', message: { model: 'claude-haiku-4-5', content: [{ type: 'text', text: '{"decision":"silent","summary":"ok"}' }] } }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, usage: { input_tokens: 980, cache_read_input_tokens: 310, output_tokens: 45 } }));
  process.exit(0);
});
`);
        const runner = createStewardJudgeRunner({
            env: { PATH: process.env.PATH, HAPPY_CLAUDE_PATH: fakeClaude },
        });
        const result = await runner({
            engine: 'claude',
            model: 'claude-haiku-4-5',
            effort: 'low',
            systemPrompt: 'sys',
            userPrompt: '{}',
            signal: new AbortController().signal,
        });
        expect(result.text).toBe('{"decision":"silent","summary":"ok"}');
        expect(result.actualModel).toBe('claude-haiku-4-5');
        expect(result.usage).toEqual({
            inputTokens: 980,
            cachedInputTokens: 310,
            outputTokens: 45,
            reported: true,
        });

        const fakeLeakyClaude = await makeFakeBinary(`
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-haiku-4-5', permissionMode: 'dontAsk', tools: ['Bash'], mcp_servers: [] }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '{"decision":"silent"}' }));
  process.exit(0);
});
`);
        const leakyRunner = createStewardJudgeRunner({ claudeBinary: fakeLeakyClaude });
        await expect(leakyRunner({
            engine: 'claude',
            model: 'claude-haiku-4-5',
            effort: 'low',
            systemPrompt: 'sys',
            userPrompt: '{}',
            signal: new AbortController().signal,
        })).rejects.toThrow('tool-surface-not-empty');

        // P1-2: Claude init missing permissionMode or tools/mcp_servers MUST reject fail-closed
        const fakeMissingInitFields = await makeFakeBinary(`
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', () => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-haiku-4-5' }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '{"decision":"silent"}' }));
  process.exit(0);
});
`);
        const missingRunner = createStewardJudgeRunner({ claudeBinary: fakeMissingInitFields });
        await expect(missingRunner({
            engine: 'claude',
            model: 'claude-haiku-4-5',
            effort: 'low',
            systemPrompt: 'sys',
            userPrompt: '{}',
            signal: new AbortController().signal,
        })).rejects.toThrow('tool-surface-not-empty');

        // P2-9 + P2-10: JS Claude entrypoint spawns via node and merges stream_event usage with partial result usage
        const jsDir = await makeTempDir('paws-steward-js-claude-');
        const jsEntry = join(jsDir, 'cli.js');
        await writeFile(jsEntry, `
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', () => {
  console.log('null');
  console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-haiku-4-5', permissionMode: 'dontAsk', tools: [], mcp_servers: [] }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 610, cache_read_input_tokens: 180 } } } }));
  console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '{"decision":"silent","summary":"js"}' } } }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, usage: { output_tokens: 22 } }));
  process.exit(0);
});
`, 'utf8');
        const jsRunner = createStewardJudgeRunner({ claudeBinary: jsEntry });
        const jsRes = await jsRunner({
            engine: 'claude',
            model: 'claude-haiku-4-5',
            effort: 'low',
            systemPrompt: 'sys',
            userPrompt: '{}',
            signal: new AbortController().signal,
        });
        expect(jsRes.text).toBe('{"decision":"silent","summary":"js"}');
        expect(jsRes.usage).toEqual({ inputTokens: 610, cachedInputTokens: 180, outputTokens: 22, reported: true });
    });
});
