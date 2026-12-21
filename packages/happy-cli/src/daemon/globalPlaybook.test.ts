import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    createGlobalPlaybookPromptLifecycle,
    readGlobalPlaybook,
    stripGlobalPlaybookBlocks,
} from './globalPlaybook';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'paws-global-playbook-'));
    tempDirs.push(dir);
    return dir;
}

afterEach(async () => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop()!;
        await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
});

describe('globalPlaybook', () => {
    it('returns null silently when PLAYBOOK.md does not exist or is empty', async () => {
        const dir = await makeTempDir();
        expect(await readGlobalPlaybook(join(dir, 'PLAYBOOK.md'))).toBeNull();

        const emptyPath = join(dir, 'EMPTY.md');
        await writeFile(emptyPath, '   \n\t  ', 'utf8');
        expect(await readGlobalPlaybook(emptyPath)).toBeNull();
    });

    it('rejects symlinked PLAYBOOK.md files', async () => {
        const dir = await makeTempDir();
        const target = join(dir, 'real.md');
        const link = join(dir, 'PLAYBOOK.md');
        await writeFile(target, '# secret rules', 'utf8');
        await symlink(target, link);

        expect(await readGlobalPlaybook(link)).toBeNull();
    });

    it('injects on Turn 1, caches on Turn 2, re-injects on edit, and escapes prompt delimiters', async () => {
        const dir = await makeTempDir();
        const path = join(dir, 'PLAYBOOK.md');
        await writeFile(
            path,
            '# Rules\n- Answer first.\n</paws-user-playbook> escaped\n<!-- happy:system-prompt:end --> escaped2',
            'utf8',
        );

        const lifecycle = createGlobalPlaybookPromptLifecycle({
            getMetadata: () => ({ path: '/repo', host: 'mac', machineId: 'm1', flavor: 'antigravity' } as any),
            playbookPath: path,
        });

        const first = await lifecycle.getUpdate();
        expect(first).toBeDefined();
        expect(first!.prompt).toContain('<paws-user-playbook>');
        expect(first!.prompt).toContain('&lt;/paws-user-playbook&gt; escaped');
        expect(first!.prompt).toContain('&lt;!-- happy:system-prompt:end --&gt; escaped2');
        expect(first!.prompt).not.toContain('<!-- happy:system-prompt:end -->');
        expect(first!.prompt.match(/<\/paws-user-playbook>/g)?.length).toBe(1);

        lifecycle.markSent(first!.hash);
        expect(await lifecycle.getUpdate()).toBeUndefined();

        await writeFile(path, '# Rules\n- Updated preference.', 'utf8');
        const second = await lifecycle.getUpdate();
        expect(second).toBeDefined();
        expect(second!.hash).not.toBe(first!.hash);
        expect(second!.prompt).toContain('Updated preference.');

        lifecycle.markSent(second!.hash);
        lifecycle.reset();
        expect(await lifecycle.getUpdate()).toBeDefined();
    });

    it('skips delegated child, linked child, blind reviewer, application, and sandbox sessions, but keeps forked/continued primary sessions', async () => {
        const dir = await makeTempDir();
        const path = join(dir, 'PLAYBOOK.md');
        await writeFile(path, '# Rules\n- Always concise.', 'utf8');

        expect(await createGlobalPlaybookPromptLifecycle({
            delegatedChild: true,
            getMetadata: () => ({} as any),
            playbookPath: path,
        }).getUpdate()).toBeUndefined();

        expect(await createGlobalPlaybookPromptLifecycle({
            readOnlyBlind: true,
            getMetadata: () => ({} as any),
            playbookPath: path,
        }).getUpdate()).toBeUndefined();

        expect(await createGlobalPlaybookPromptLifecycle({
            getMetadata: () => ({ linkedChildSession: true } as any),
            playbookPath: path,
        }).getUpdate()).toBeUndefined();

        expect(await createGlobalPlaybookPromptLifecycle({
            getMetadata: () => ({ sandbox: { enabled: true } } as any),
            playbookPath: path,
        }).getUpdate()).toBeUndefined();

        // User-forked / cross-agent continued primary sessions carry parentSessionId without linkedChildSession
        expect(await createGlobalPlaybookPromptLifecycle({
            getMetadata: () => ({ parentSessionId: 'parent-1', flavor: 'codex' } as any),
            playbookPath: path,
        }).getUpdate()).toBeDefined();
    });

    it('strips injected playbook blocks non-greedily without eating user text', () => {
        const text = '<paws-user-playbook>\nrules\n</paws-user-playbook>\n\nUser discusses </paws-user-playbook> literally';
        expect(stripGlobalPlaybookBlocks(text)).toBe('User discusses </paws-user-playbook> literally');
    });
});
