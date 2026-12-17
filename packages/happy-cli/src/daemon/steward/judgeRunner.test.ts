import { chmod, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StewardJudgeError, createStewardJudgeRunner, linkAgyLoginKeychain } from './judgeRunner';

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

describe('AGY single-turn judge', () => {
    it.skipIf(process.platform === 'win32')('preserves only the standard native login keychain and never copies or removes it', async () => {
        const home = await makeTempDir();
        const root = await makeTempDir();
        const relative = 'Library/Keychains/login.keychain-db';
        const source = join(home, relative);
        const target = join(root, relative);
        await mkdir(join(home, 'Library/Keychains'), { recursive: true });
        await writeFile(source, 'fixture');
        await linkAgyLoginKeychain(root, home, join(home, 'other.keychain-db'));
        await expect(readlink(target)).rejects.toMatchObject({ code: 'ENOENT' });
        await linkAgyLoginKeychain(root, home, source);
        expect(await readlink(target)).toBe(source);
        await rm(root, { recursive: true, force: true });
        expect(await readFile(source, 'utf8')).toBe('fixture');
        await rm(source);
        await symlink(join(home, 'other.keychain-db'), source);
        await linkAgyLoginKeychain(root, home, source);
        await expect(readlink(target)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    async function fixture(hasFileLogin = true) {
        const home = await makeTempDir();
        const data = join(home, '.gemini', 'antigravity-cli');
        await mkdir(data, { recursive: true });
        if (hasFileLogin) await writeFile(join(data, 'antigravity-oauth-token'), 'fake');
        const binary = await makeFakeBinary(`
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const agent = 'paws-steward-judge';
if (args[0] === '--version') { console.log('1.5.21'); process.exit(0); }
if (args[0] === 'agents') { console.log(agent); process.exit(0); }
const get = flag => args[args.indexOf(flag) + 1];
const profile = path.join(process.env.HOME, '.gemini/config');
const definition = fs.readFileSync(path.join(profile, 'agents', agent + '.md'), 'utf8');
if (process.env.HOME === ${JSON.stringify(home)} || process.env.UNRELATED_SECRET ||
    !definition.includes('excludeDefaultComponents: true') || !definition.includes('tools: []') ||
    !fs.existsSync(path.join(profile, 'hooks.json')) || !args.includes('--disable-slash-commands') ||
    JSON.parse(get('--settings')).toolPermission !== 'strict' || get('--agent') !== agent ||
    get('--model') !== 'future' || get('--effort') !== 'deep' || args.includes('private')) process.exit(2);
const emit = x => console.log(JSON.stringify(x));
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
 const prompt = JSON.parse(line).message.content;
 if (prompt === 'signed-out') return emit({event:'result',result:{status:'ERROR',error:'authentication failed or timed out'}});
 emit({event:'init', init:{ agent: prompt === 'wrong' ? 'other' : agent, model:'future', permission_mode:'strict' }});
 if (prompt === 'tool') emit({event:'step_update',step_update:{step_type:'tool'}});
 if (prompt === 'timeout') {setTimeout(()=>{}, 60000); return;}
 fs.writeFileSync(path.join(process.env.JETSKI_APP_DATA_DIR, 'history'), prompt);
 emit({event:'result', result:{status:'SUCCESS',num_turns:prompt === 'extra' ? 2 : 1,
  response:process.env.HOME,usage:{input_tokens:33,cache_read_tokens:10,output_tokens:2}}});
});
`);
        const run = createStewardJudgeRunner({ agyBinary: binary, env: { PATH: process.env.PATH, HOME: home, UNRELATED_SECRET: 'private' } });
        return (userPrompt: string, timeoutMs?: number) => run({
            engine: 'antigravity', model: 'future', effort: 'deep', systemPrompt: 'private', userPrompt,
            signal: new AbortController().signal, timeoutMs,
        });
    }

    it('allows AGY startup and inference to outlast the inline relay deadline', async () => {
        const run = await fixture();
        const timeout = vi.spyOn(AbortSignal, 'timeout');
        try {
            await run('private');
            expect(timeout).toHaveBeenCalledWith(90_000);
        } finally {
            timeout.mockRestore();
        }
    });

    it('keeps prompts off argv, isolates native state, removes transient history and reports usage', async () => {
        const run = await fixture();
        const result = await run('private');
        expect(result.actualModel).toBe('future');
        expect(result.usage).toEqual({ inputTokens: 33, cachedInputTokens: 10, outputTokens: 2, reported: true });
        const { stat } = await import('node:fs/promises');
        await expect(stat(result.text)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('lets AGY use native credential storage without requiring a fallback file', async () => {
        const run = await fixture(false);
        expect((await run('private')).actualModel).toBe('future');
    });

    it.each([['signed-out', 'agy-login-unavailable'], ['wrong', 'permission-denied'], ['tool', 'tool-request-denied'], ['extra', 'agy-failed'], ['timeout', 'timeout']])(
        'rejects %s without switching engines', async (input, code) => {
            const run = await fixture();
            await expect(run(input, input === 'timeout' ? 500 : 5000)).rejects.toMatchObject({ code });
        },
    );

    it('reuses a warm isolated Codex worker across turns, defaults effort to low, and cleans up on dispose', async () => {
        const hostCodexHome = await makeTempDir('paws-warm-codex-');
        await writeFile(join(hostCodexHome, 'auth.json'), '{"token":"ok"}\n', 'utf8');
        const counterFile = join(hostCodexHome, 'counts.json');
        const fakeWarmCodex = await makeFakeBinary(`
const fs = require('node:fs');
const rl = require('node:readline').createInterface({ input: process.stdin });
const counterFile = ${JSON.stringify(counterFile)};
const bump = key => {
  const data = fs.existsSync(counterFile) ? JSON.parse(fs.readFileSync(counterFile, 'utf8')) : {};
  data[key] = (data[key] || 0) + 1;
  fs.writeFileSync(counterFile, JSON.stringify(data));
};
let seq = 0;
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.id == null) return;
  if (m.method === 'initialize') {
    bump('initialize');
    console.log(JSON.stringify({ id: m.id, result: {} }));
    return;
  }
  if (m.method === 'thread/start') {
    bump('threadStart');
    console.log(JSON.stringify({
      id: m.id,
      result: { thread: { id: 't-' + (++seq) }, model: 'gpt-6.3-astra', sandbox: { type: 'readOnly' }, approvalPolicy: 'never' },
    }));
    return;
  }
  if (m.method === 'turn/start') {
    bump('turnStart');
    console.log(JSON.stringify({ id: m.id, result: {} }));
    const payload = JSON.stringify({ effort: m.params.effort, codexHome: process.env.CODEX_HOME, threadId: m.params.threadId });
    console.log(JSON.stringify({ method: 'item/agentMessage/delta', params: { delta: payload } }));
    console.log(JSON.stringify({ method: 'turn/completed', params: { turn: { status: 'completed', usage: { inputTokens: 100, cachedInputTokens: 50, outputTokens: 10 } } } }));
  }
});
`);
        const runner = createStewardJudgeRunner({ codexBinary: fakeWarmCodex, codexHome: hostCodexHome });
        try {
            const first = await runner({
                engine: 'codex', model: 'default', effort: 'default', systemPrompt: 'sys', userPrompt: '{"turn":1}',
                signal: new AbortController().signal,
            });
            const second = await runner({
                engine: 'codex', model: 'default', effort: 'default', systemPrompt: 'sys', userPrompt: '{"turn":2}',
                signal: new AbortController().signal,
            });
            const p1 = JSON.parse(first.text);
            const p2 = JSON.parse(second.text);
            expect(p1.effort).toBe('low');
            expect(p2.effort).toBe('low');
            expect(p1.codexHome).toBe(p2.codexHome);
            expect(p1.threadId).not.toBe(p2.threadId);
            const counts = JSON.parse(await readFile(counterFile, 'utf8'));
            expect(counts).toEqual({ initialize: 1, threadStart: 2, turnStart: 2 });

            // Auth rotation / signout invalidates warm worker and tears down stale CODEX_HOME copy.
            await writeFile(join(hostCodexHome, 'auth.json'), '{"token":"rotated"}\n', 'utf8');
            const third = await runner({
                engine: 'codex', model: 'default', effort: 'default', systemPrompt: 'sys', userPrompt: '{"turn":3}',
                signal: new AbortController().signal,
            });
            const p3 = JSON.parse(third.text);
            expect(p3.codexHome).not.toBe(p1.codexHome);
            const { stat } = await import('node:fs/promises');
            await expect(stat(p1.codexHome)).rejects.toMatchObject({ code: 'ENOENT' });

            await runner.dispose?.();
            await expect(stat(p3.codexHome)).rejects.toMatchObject({ code: 'ENOENT' });
        } finally {
            await runner.dispose?.();
        }
    });

    it('rejects uncaught ENOENT spawn errors, ignores retired-thread events, cleans up concurrent cold runs on dispose, and falls back when implicit low effort is unsupported', async () => {
        const hostCodexHome = await makeTempDir('paws-codex-hardening-');
        await writeFile(join(hostCodexHome, 'auth.json'), '{"token":"ok"}\n', 'utf8');

        // 1. Missing binary fails cleanly without uncaught ChildProcess error event.
        const missingRunner = createStewardJudgeRunner({
            codexBinary: join(hostCodexHome, 'does-not-exist-codex'),
            codexHome: hostCodexHome,
        });
        await expect(missingRunner({
            engine: 'codex', model: 'default', effort: 'default', systemPrompt: 'sys', userPrompt: '{}',
            signal: new AbortController().signal,
        })).rejects.toMatchObject({ code: 'codex-unavailable' });
        await missingRunner.dispose?.();

        // 2. Concurrent cold runs + retired thread trailing events + implicit low effort fallback.
        const fakeHardenedCodex = await makeFakeBinary(`
const rl = require('node:readline').createInterface({ input: process.stdin });
let seq = 0;
let lastThread = null;
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.id == null) return;
  if (m.method === 'initialize') {
    console.log(JSON.stringify({ id: m.id, result: {} }));
    return;
  }
  if (m.method === 'thread/start') {
    const id = 't-' + (++seq);
    console.log(JSON.stringify({
      id: m.id,
      result: { thread: { id }, model: m.params.model || 'gpt-no-low', sandbox: { type: 'readOnly' }, approvalPolicy: 'never' },
    }));
    return;
  }
  if (m.method === 'turn/start') {
    if (m.params.model === 'no-low-model' && m.params.effort === 'low') {
      console.log(JSON.stringify({ id: m.id, error: { code: -32602, message: 'unsupported effort low' } }));
      return;
    }
    const threadId = m.params.threadId;
    const prevThread = lastThread;
    lastThread = threadId;
    console.log(JSON.stringify({ id: m.id, result: { turn: { id: 'turn-' + seq } } }));
    // Emit a stale delta/completion from the previous retired thread before replying on the active thread.
    if (prevThread) {
      console.log(JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId: prevThread, delta: '{"stale":true}' } }));
      console.log(JSON.stringify({ method: 'turn/completed', params: { threadId: prevThread, turn: { status: 'completed' } } }));
    }
    const body = JSON.stringify({ threadId, effort: m.params.effort ?? null, codexHome: process.env.CODEX_HOME });
    setTimeout(() => {
      console.log(JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId, turnId: 'turn-' + seq, delta: body } }));
      console.log(JSON.stringify({ method: 'turn/completed', params: { threadId, turnId: 'turn-' + seq, turn: { id: 'turn-' + seq, status: 'completed', usage: { inputTokens: 10, outputTokens: 5 } } } }));
    }, 30);
  }
});
`);
        const runner = createStewardJudgeRunner({ codexBinary: fakeHardenedCodex, codexHome: hostCodexHome });
        try {
            // Concurrent cold runs: both complete and BOTH temp homes are cleaned up after dispose().
            const [r1, r2] = await Promise.all([
                runner({ engine: 'codex', model: 'default', effort: 'default', systemPrompt: 'sys', userPrompt: '1', signal: new AbortController().signal }),
                runner({ engine: 'codex', model: 'default', effort: 'default', systemPrompt: 'sys', userPrompt: '2', signal: new AbortController().signal }),
            ]);
            const d1 = JSON.parse(r1.text);
            const d2 = JSON.parse(r2.text);
            expect(d1.stale).toBeUndefined();
            expect(d2.stale).toBeUndefined();

            // Next warm turn ignores retired-thread trailing events.
            const r3 = await runner({ engine: 'codex', model: 'default', effort: 'default', systemPrompt: 'sys', userPrompt: '3', signal: new AbortController().signal });
            const d3 = JSON.parse(r3.text);
            expect(d3.stale).toBeUndefined();
            expect(d3.threadId).toMatch(/^t-/);

            // Model rejecting implicit 'low' effort automatically falls back to native 'default' (omitted effort).
            const rFallback = await runner({ engine: 'codex', model: 'no-low-model', effort: 'default', systemPrompt: 'sys', userPrompt: '4', signal: new AbortController().signal });
            expect(JSON.parse(rFallback.text).effort).toBeNull();

            await runner.dispose?.();
            const { stat } = await import('node:fs/promises');
            await expect(stat(d1.codexHome)).rejects.toMatchObject({ code: 'ENOENT' });
            await expect(stat(d2.codexHome)).rejects.toMatchObject({ code: 'ENOENT' });
            await expect(stat(d3.codexHome)).rejects.toMatchObject({ code: 'ENOENT' });
        } finally {
            await runner.dispose?.();
        }
    });

    it('caches AGY version and agent discovery per binary and defaults effort to low', async () => {
        const home = await makeTempDir('paws-agy-cache-');
        const data = join(home, '.gemini', 'antigravity-cli');
        await mkdir(data, { recursive: true });
        await writeFile(join(data, 'antigravity-oauth-token'), 'fake');
        const counterFile = join(home, 'agy-counts.json');
        const binary = await makeFakeBinary(`
const fs = require('node:fs');
const args = process.argv.slice(2);
const agent = 'paws-steward-judge';
const counterFile = ${JSON.stringify(counterFile)};
const bump = key => {
  const d = fs.existsSync(counterFile) ? JSON.parse(fs.readFileSync(counterFile, 'utf8')) : {};
  d[key] = (d[key] || 0) + 1;
  fs.writeFileSync(counterFile, JSON.stringify(d));
};
if (args[0] === '--version') { bump('version'); console.log('1.5.21'); process.exit(0); }
if (args[0] === 'agents') { bump('agents'); console.log(agent); process.exit(0); }
const get = flag => args[args.indexOf(flag) + 1];
bump('run');
require('node:readline').createInterface({ input: process.stdin }).on('line', () => {
  console.log(JSON.stringify({ event: 'init', init: { agent, model: 'gemini-4-neon', permission_mode: 'strict' } }));
  console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', num_turns: 1, response: get('--effort'), usage: { input_tokens: 10, output_tokens: 2 } } }));
});
`);
        const runner = createStewardJudgeRunner({ agyBinary: binary, env: { PATH: process.env.PATH, HOME: home } });
        try {
            const r1 = await runner({ engine: 'antigravity', model: 'gemini-4-neon', effort: 'default', systemPrompt: 'sys', userPrompt: '1', signal: new AbortController().signal });
            const r2 = await runner({ engine: 'antigravity', model: 'gemini-4-neon', effort: 'default', systemPrompt: 'sys', userPrompt: '2', signal: new AbortController().signal });
            expect(r1.text).toBe('low');
            expect(r2.text).toBe('low');
            const counts = JSON.parse(await readFile(counterFile, 'utf8'));
            expect(counts).toEqual({ version: 1, agents: 1, run: 2 });
        } finally {
            await runner.dispose?.();
        }
    });
});
