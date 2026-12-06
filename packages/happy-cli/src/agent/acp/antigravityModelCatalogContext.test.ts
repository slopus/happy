import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAntigravityModelCatalogContext } from './antigravityModelCatalogContext';

const roots: string[] = [];
afterEach(async () => {
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});
it('invalidates native snapshots after executable, account-state, project config or environment changes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'paws-agy-context-'));
    roots.push(directory);
    const command = join(directory, 'agy');
    const appData = join(directory, '.gemini', 'antigravity-cli');
    const projectConfig = join(directory, '.gemini', 'config', 'projects', 'project');
    await mkdir(appData, { recursive: true });
    await mkdir(projectConfig, { recursive: true });
    await writeFile(command, 'binary-v1');
    const env = { AGY_ACCOUNT: 'first' };
    const read = () => readAntigravityModelCatalogContext({ command, homeDirectory: directory, env });
    const initial = await read();
    expect(await read()).toBe(initial);
    await writeFile(command, 'binary-version-two');
    const upgraded = await read();
    expect(upgraded).not.toBe(initial);
    await writeFile(join(appData, 'acp-auth-state.json'), '{}');
    const authChanged = await read();
    expect(authChanged).not.toBe(upgraded);
    await writeFile(join(projectConfig, 'settings.json'), '{}');
    const projectChanged = await read();
    expect(projectChanged).not.toBe(authChanged);
    env.AGY_ACCOUNT = 'second';
    const accountChanged = await read();
    expect(accountChanged).not.toBe(projectChanged);
    expect(accountChanged).toMatch(/^[a-f0-9]{64}$/);
    expect(accountChanged).not.toContain('second');
});
