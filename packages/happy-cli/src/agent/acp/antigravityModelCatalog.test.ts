import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AntigravityModelCatalog } from '@slopus/happy-wire';
import {
    readAntigravityModelCatalog,
    createAntigravityModelCatalogReader,
    registerAntigravityModelCatalogHandler,
} from './antigravityModelCatalog';
const roots: string[] = [];
afterEach(async () => {
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture(hang = false, shutdownDelay = 0) {
    const directory = await mkdtemp(join(tmpdir(), 'paws-agy-catalog-'));
    roots.push(directory);
    const log = join(directory, 'calls.jsonl');
    const snapshot = {
        sessionId: 'probe',
        configOptions: [
            {
                id: 'model',
                name: 'Model',
                type: 'select',
                category: 'model',
                currentValue: 'neon',
                options: [
                    { value: 'neon', name: 'Neon' },
                    { value: 'argon', name: 'Argon' },
                ],
            },
            {
                id: 'effort',
                name: 'Effort',
                type: 'select',
                category: 'thought_level',
                currentValue: 'high',
                options: [
                    { value: 'high', name: 'High' },
                    { value: 'xhigh', name: 'Extra' },
                ],
            },
        ],
        models: {
            currentModelId: 'neon-high',
            availableModels: [
                { modelId: 'neon-high', name: 'Neon High' },
                { modelId: 'argon-low', name: 'Argon Low' },
            ],
        },
    };
    const script = String.raw`const fs=require('node:fs'); if(${shutdownDelay})process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),${shutdownDelay})); require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({...m,pid:process.pid})+'\n');if(m.id===undefined)return;if(m.method==='initialize')process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{protocolVersion:1,agentCapabilities:{}}})+'\n');else if(m.method==='session/new'&&!${hang})process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:${JSON.stringify(snapshot)}})+'\n');else if(m.method!=='session/new')process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{}})+'\n');});`;
    return { directory, log, command: process.execPath, args: ['-e', script] };
}
it('reads actual categorized models and observed efforts through ACP without a prompt or model changes', async () => {
    const f = await fixture();
    const result = await readAntigravityModelCatalog(f);
    expect(result).toMatchObject({
        source: 'antigravity-native',
        currentModelCode: 'neon',
        currentThoughtLevelCode: 'high',
        models: [
            { code: 'neon', value: 'Neon', supportedEffortLevels: ['high', 'xhigh'] },
            { code: 'argon', value: 'Argon', supportedEffortLevels: ['low'] },
        ],
    });
    const calls = (await readFile(f.log, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
    expect(calls.filter((call) => call.id !== undefined).map((call) => call.method)).toEqual([
        'initialize',
        'session/new',
    ]);
    expect(calls.find((call) => call.method === 'session/new').params).toEqual({ cwd: f.directory, mcpServers: [] });
});
it('fails once at the deadline and closes a hung handshake instead of retrying in the background', async () => {
    const f = await fixture(true);
    await expect(readAntigravityModelCatalog({ ...f, timeoutMs: 1000 })).rejects.toThrow(/timed out|timeout/i);
    const calls = (await readFile(f.log, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
    expect(calls.filter((call) => call.method === 'session/new')).toHaveLength(1);
    expect(Number.isSafeInteger(calls[0].pid)).toBe(true);
    let alive = false;
    try {
        process.kill(calls[0].pid, 0);
        alive = true;
    } catch (error) {
        expect((error as NodeJS.ErrnoException).code).toBe('ESRCH');
    }
    expect(alive).toBe(false);
});
function catalog(directory: string, observedAt = 1000): AntigravityModelCatalog {
    return { source: 'antigravity-native', observedAt, directory, models: [{ code: directory, value: directory }] };
}
function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}
it('coalesces cold reads, caches successful snapshots, and serves another directory while verifying it', async () => {
    const first = deferred<AntigravityModelCatalog>();
    const second = deferred<AntigravityModelCatalog>();
    const directories: string[] = [];
    const reader = createAntigravityModelCatalogReader(directory => {
        directories.push(directory);
        return directories.length === 1 ? first.promise : second.promise;
    }, { now: () => 1000 });
    const a = reader('/a');
    const same = reader('/a');
    first.resolve(catalog('/a'));
    expect(await a).toEqual(catalog('/a'));
    expect(await same).toEqual(catalog('/a'));
    expect(await reader('/a')).toEqual(catalog('/a'));
    expect(await reader('/b')).toEqual(catalog('/a'));
    const verified = reader('/b', { refresh: true });
    second.resolve(catalog('/b'));
    expect(await verified).toEqual(catalog('/b'));
    expect(directories).toEqual(['/a', '/b']);
});
it('returns stale data immediately, joins one background refresh, and retains the last good result on failure', async () => {
    let now = 1000;
    let reads = 0;
    const refresh = deferred<AntigravityModelCatalog>();
    const reader = createAntigravityModelCatalogReader(async directory => {
        reads++;
        return reads === 1 ? catalog(directory) : refresh.promise;
    }, { now: () => now });
    await reader('/a');
    now += 5 * 60_000 + 1;
    expect(await reader('/a')).toEqual(catalog('/a'));
    expect(await reader('/a')).toEqual(catalog('/a'));
    const waiting = reader('/a', { refresh: true });
    refresh.reject(new Error('offline'));
    await expect(waiting).rejects.toThrow('offline');
    expect(reads).toBe(2);
    expect(await reader('/a')).toEqual(catalog('/a'));
});
it('reuses a completed background refresh for its observed snapshot and keeps explicit refresh forced', async () => {
    let now = 1000;
    let reads = 0;
    const background = deferred<AntigravityModelCatalog>();
    const reader = createAntigravityModelCatalogReader(async directory => {
        reads++;
        return reads === 2 ? background.promise : catalog(directory, now);
    }, { now: () => now });
    await reader('/a');
    now = 302000;
    expect((await reader('/a')).observedAt).toBe(1000);
    const joining = reader('/a', { refresh: true, expectedObservedAt: 1000 });
    background.resolve(catalog('/a', 302000));
    expect((await joining).observedAt).toBe(302000);
    expect((await reader('/a', { refresh: true, expectedObservedAt: 1000 })).observedAt).toBe(302000);
    expect(reads).toBe(2);
    await reader('/a', { refresh: true });
    expect(reads).toBe(3);
});
it('never satisfies a conditional target-directory refresh from a more recent home snapshot', async () => {
    const directories: string[] = [];
    const reader = createAntigravityModelCatalogReader(async directory => {
        directories.push(directory);
        return catalog(directory, 3000);
    }, { now: () => 3000 });
    await reader('/home');
    expect((await reader('/b', { refresh: true, expectedObservedAt: 1000 })).directory).toBe('/b');
    expect(directories).toEqual(['/home', '/b']);
});
it('preserves the observed snapshot condition through the validated machine RPC handler', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'paws-agy-rpc-'));
    roots.push(directory);
    let reads = 0;
    const reader = createAntigravityModelCatalogReader(async target => {
        reads++;
        return catalog(target, 3000);
    }, { now: () => 3000 });
    let handler!: (raw: unknown) => Promise<unknown>;
    registerAntigravityModelCatalogHandler({ registerHandler: (_name: string, h: typeof handler) => { handler = h; } } as any, reader);
    await handler({ directory });
    const refreshed = await handler({ directory, refresh: true, expectedObservedAt: 1000 });
    expect(refreshed).toMatchObject({ directory, observedAt: 3000 });
    expect(reads).toBe(1);
});
it('shows a finishing home prewarm immediately while exact-directory discovery remains queued', async () => {
    const home = deferred<AntigravityModelCatalog>();
    const project = deferred<AntigravityModelCatalog>();
    const directories: string[] = [];
    const reader = createAntigravityModelCatalogReader(directory => {
        directories.push(directory);
        return directory === '/home' ? home.promise : project.promise;
    }, { now: () => 1000 });
    const prewarm = reader('/home');
    const optimistic = reader('/b');
    let verified = false;
    const exact = reader('/b', { refresh: true }).then(result => { verified = true; return result; });
    home.resolve(catalog('/home'));
    await prewarm;
    expect((await optimistic).directory).toBe('/home');
    expect(verified).toBe(false);
    project.resolve(catalog('/b'));
    expect((await exact).directory).toBe('/b');
    expect(directories).toEqual(['/home', '/b']);
});
it('does not borrow another account prewarm and falls through a failed same-account prewarm', async () => {
    let context = 'account-a';
    const home = deferred<AntigravityModelCatalog>();
    const reader = createAntigravityModelCatalogReader(directory => directory === '/home' ? home.promise : Promise.resolve(catalog(directory)), {
        context: async () => context, now: () => 1000,
    });
    const prewarm = reader('/home');
    context = 'account-b';
    const isolated = reader('/b');
    home.resolve(catalog('/home'));
    await prewarm;
    expect((await isolated).directory).toBe('/b');

    const failingHome = deferred<AntigravityModelCatalog>();
    const recovering = createAntigravityModelCatalogReader(directory => directory === '/home' ? failingHome.promise : Promise.resolve(catalog(directory)), { now: () => 1000 });
    const failed = recovering('/home');
    const fallback = recovering('/b');
    failingHome.reject(new Error('home unavailable'));
    await expect(failed).rejects.toThrow('home unavailable');
    expect((await fallback).directory).toBe('/b');
});
it('serializes different cold directories instead of rejecting busy and isolates account context changes', async () => {
    let context = 'account-a';
    const first = deferred<AntigravityModelCatalog>();
    const directories: string[] = [];
    const reader = createAntigravityModelCatalogReader(async directory => {
        directories.push(directory);
        return directories.length === 1 ? first.promise : catalog(directory);
    }, { context: async () => context, now: () => 1000 });
    const a = reader('/a');
    const b = reader('/b');
    await Promise.resolve();
    await Promise.resolve();
    expect(directories).toEqual(['/a']);
    first.resolve(catalog('/a'));
    await Promise.all([a, b]);
    expect(directories).toEqual(['/a', '/b']);
    context = 'account-b';
    expect(await reader('/a')).toEqual(catalog('/a'));
    expect(directories).toEqual(['/a', '/b', '/a']);
});
it('returns a successful native catalog before slow shutdown and waits for cleanup before the next native probe', async () => {
    const f = await fixture(false, 900);
    const started = Date.now();
    await readAntigravityModelCatalog(f);
    expect(Date.now() - started).toBeLessThan(700);
    const pid = JSON.parse((await readFile(f.log, 'utf8')).split('\n')[0]).pid;
    await readAntigravityModelCatalog(await fixture());
    expect(() => process.kill(pid, 0)).toThrow();
});
it('rejects arbitrary spawn options and non-absolute directories before launching a probe', async () => {
    let handler!: (raw: unknown) => Promise<unknown>;
    const read = vi.fn();
    registerAntigravityModelCatalogHandler(
        {
            registerHandler: (_name: string, h: any) => {
                handler = h;
            },
        } as any,
        read,
    );
    await expect(handler({ directory: '/tmp', command: 'other' })).rejects.toThrow();
    await expect(handler({ directory: 'relative' })).rejects.toThrow(/absolute/);
    expect(read).not.toHaveBeenCalled();
});
it('retains more than 8 directory snapshots in LRU cache without triggering redundant probes', async () => {
    const read = vi.fn(async (directory: string) => catalog(directory, 1000));
    const reader = createAntigravityModelCatalogReader(read, { now: () => 1000 });
    for (let i = 0; i < 12; i++) {
        await reader(`/project-${i}`, { refresh: true });
    }
    expect(read).toHaveBeenCalledTimes(12);
    for (let i = 0; i < 12; i++) {
        const snap = await reader(`/project-${i}`);
        expect(snap.directory).toBe(`/project-${i}`);
    }
    expect(read).toHaveBeenCalledTimes(12);
});
