/** Metadata-only identity for the installed native Antigravity account and configuration. */
import { createHash, randomUUID } from 'node:crypto';
import { realpath, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { resolveExecutable } from '@/environment/processRunner';

async function signature(path: string, depth = 0): Promise<unknown> {
    try {
        const target = await realpath(path);
        const entry = await stat(target);
        const own = [target, entry.ino, entry.size, entry.mtimeMs, entry.ctimeMs];
        if (!entry.isDirectory() || depth === 0) return own;
        const children = (await readdir(target)).sort();
        // Unknown, unusually large config trees disable reuse rather than
        // silently ignoring possible account/project changes beyond a limit.
        if (children.length > 128) return [...own, randomUUID()];
        return [...own, await Promise.all(children.map(child => signature(join(target, child), depth - 1)))];
    } catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return [path, null];
        throw error;
    }
}

/** Never reads credential bytes or logs account identifiers. Keychain-only switches still require native refresh. */
export async function readAntigravityModelCatalogContext(options: {
    command?: string;
    homeDirectory?: string;
    env?: NodeJS.ProcessEnv;
} = {}): Promise<string> {
    const env = options.env ?? process.env;
    const home = options.homeDirectory ?? homedir();
    const command = options.command ?? await resolveExecutable('agy', env.PATH, [join(home, '.local/bin/agy')]);
    if (!command) throw new Error('Antigravity is not installed on this machine');
    const appData = env.JETSKI_APP_DATA_DIR ?? join(home, '.gemini', 'antigravity-cli');
    const variables = Object.keys(env).filter(key => /^(AGY_|JETSKI_|GOOGLE_|GEMINI_|XDG_)/.test(key) || ['HOME', 'PATH'].includes(key)).sort()
        .map(key => [key, env[key]]);
    const paths = [command, join(appData, 'settings.json'), join(appData, 'acp-auth-state.json'),
        join(appData, 'jetski_state.pbtxt'), join(appData, 'default_project_id.txt'),
        ...(env.GOOGLE_APPLICATION_CREDENTIALS ? [env.GOOGLE_APPLICATION_CREDENTIALS] : [])];
    const files = await Promise.all(paths.map(path => signature(path)));
    const projects = await signature(join(home, '.gemini', 'config', 'projects'), 2);
    return createHash('sha256').update(JSON.stringify([home, appData, variables, files, projects])).digest('hex');
}
