import { open, realpath, readdir, stat, unlink, rename } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep, dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { ArtifactError } from '../artifacts/files';
import { run as runRipgrep } from '@/modules/ripgrep/index';
import type { RpcHandlerManager } from '@/api/rpc/RpcHandlerManager';
import { validateMachineReadPath } from './machineReadPath';
const hash = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const failure = (error: unknown) => ({ success: false as const, error: error instanceof Error ? error.message : String(error), ...(error instanceof ArtifactError ? { code: error.code, operationId: error.operationId } : {}) });

const inside = (target: string, root: string) => {
    const child = relative(root, target);
    return !isAbsolute(child) && child !== '..' && !child.startsWith('..' + sep);
};

async function resolveScopedWorkspacePath(workingDirectory: string, path: string, canonicalRoot?: string): Promise<string> {
    if (typeof path !== 'string' || !path || path.includes('\0')) throw new Error('Invalid workspace path');
    const resolvedWorkingDir = resolve(workingDirectory);
    const lexical = resolve(resolvedWorkingDir, path);
    const lexicalAllowed = inside(lexical, resolvedWorkingDir)
        || (canonicalRoot !== undefined && inside(lexical, canonicalRoot));
    if (!lexicalAllowed) {
        // Only permit absolute OS path aliases (e.g. /var -> /private/var on macOS)
        // when the canonical target actually lands inside canonicalRoot; never leak
        // ENOENT outside the workspace.
        if (canonicalRoot !== undefined && isAbsolute(path)) {
            let target: string;
            try { target = await realpath(lexical); } catch { throw new Error('Access denied: outside workspace'); }
            if (inside(target, canonicalRoot)) return target;
        }
        throw new Error('Access denied: outside workspace');
    }
    const [root, target] = await Promise.all([
        canonicalRoot !== undefined ? Promise.resolve(canonicalRoot) : realpath(resolvedWorkingDir),
        realpath(lexical),
    ]);
    if (!inside(target, root)) throw new Error('Access denied: symlink outside workspace');
    return target;
}

async function readBoundedBytes(path: string, limit: number): Promise<Buffer> {
    const file = await open(path, 'r');
    try {
        const info = await file.stat();
        if (!info.isFile()) throw new Error('Not a regular file');
        if (info.size > limit) throw new Error('Workspace file too large');
        // Bounded read even if another process grows the file after stat.
        const bytes = Buffer.alloc(Math.min(info.size + 1, limit + 1));
        let offset = 0;
        while (offset < bytes.length) {
            const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
            if (!bytesRead) break;
            offset += bytesRead;
        }
        if (offset > limit) throw new Error('Workspace file too large');
        if (offset > info.size) throw new Error('File changed during read; retry');
        return bytes.subarray(0, offset);
    } finally { await file.close(); }
}

async function performScopedWorkspaceWrite(
    locks: Map<string, Promise<unknown>>,
    workingDirectory: string,
    data: { path: string; content: string; expectedHash?: string | null },
    getArtifactStore?: () => Promise<import('../artifacts/store').ArtifactStore>,
    canonicalRoot?: string,
) {
    if (typeof data.expectedHash !== 'string' || !/^[a-f0-9]{64}$/.test(data.expectedHash)) throw new Error('Expected file hash required');
    if (typeof data.content !== 'string' || data.content.length > Math.ceil(2 * 1024 * 1024 / 3) * 4) throw new Error('Workspace file too large');
    const bytes = Buffer.from(data.content, 'base64');
    if (bytes.length > 2 * 1024 * 1024) throw new Error('Workspace file too large');
    const path = await resolveScopedWorkspacePath(workingDirectory, data.path, canonicalRoot);
    const perform = async () => {
        const previous = locks.get(path) ?? Promise.resolve();
        const operation = previous.catch(() => {}).then(async () => {
            if (hash(await readBoundedBytes(path, 2 * 1024 * 1024)) !== data.expectedHash) throw new Error('File hash mismatch; reload before saving');
            const info = await stat(path);
            const temporary = join(dirname(path), `.paws-save-${randomUUID()}.tmp`);
            let staged: Awaited<ReturnType<typeof open>> | undefined;
            let created = false;
            try {
                staged = await open(temporary, 'wx', 0o600);
                created = true;
                await staged.writeFile(bytes);
                await staged.chmod(info.mode & 0o777);
                await staged.sync();
                await staged.close();
                staged = undefined;
                // Preparing the replacement can take time. Never overwrite a
                // newer file merely because it matched before the temp write.
                if (await resolveScopedWorkspacePath(workingDirectory, data.path, canonicalRoot) !== path || hash(await readBoundedBytes(path, 2 * 1024 * 1024)) !== data.expectedHash) throw new Error('File hash mismatch; reload before saving');
                await rename(temporary, path);
                created = false;
                return { success: true as const, hash: hash(bytes) };
            } finally {
                await staged?.close().catch(() => {});
                if (created) await unlink(temporary).catch(() => {});
            }
        });
        locks.set(path, operation);
        try { return await operation; } finally { if (locks.get(path) === operation) locks.delete(path); }
    };
    return getArtifactStore ? await (await getArtifactStore()).workspaceWrite(canonicalRoot ?? workingDirectory, { ...data, path }, perform) : await perform();
}

/** Dedicated methods make older CLIs fail closed rather than silently ignore a scope flag. */
export function createWorkspaceFileHandlers(workingDirectory: string, getArtifactStore?: () => Promise<import('../artifacts/store').ArtifactStore>) {
    const locks = new Map<string, Promise<unknown>>();
    return {
        async read(data: { path: string }) {
            try { const bytes = await readBoundedBytes(await resolveScopedWorkspacePath(workingDirectory, data.path), 10 * 1024 * 1024); return { success: true as const, content: bytes.toString('base64'), hash: hash(bytes) }; }
            catch (error) { return failure(error); }
        },
        async list(data: { path: string }) {
            try {
                const entries = await readdir(await resolveScopedWorkspacePath(workingDirectory, data.path), { withFileTypes: true });
                return { success: true as const, entries: entries.map(entry => ({ name: entry.name, type: entry.isDirectory() ? 'directory' as const : entry.isFile() ? 'file' as const : 'other' as const })) };
            } catch (error) { return failure(error); }
        },
        async write(data: { path: string; content: string; expectedHash?: string | null }) {
            try { return await performScopedWorkspaceWrite(locks, workingDirectory, data, getArtifactStore); }
            catch (error) { return failure(error); }
        },
    };
}
export function registerWorkspaceFileHandlers(manager: RpcHandlerManager, directory: string, getArtifactStore?: () => Promise<import('../artifacts/store').ArtifactStore>) {
    const handlers = createWorkspaceFileHandlers(directory, getArtifactStore);
    manager.registerHandler('workspaceReadFile', handlers.read);
    manager.registerHandler('workspaceListDirectory', handlers.list);
    manager.registerHandler('workspaceWriteFile', handlers.write);
}

/**
 * Machine-level workspace-scoped RPC handlers registered on the resident daemon.
 * Each request passes an explicit `workspaceRoot` that is validated against
 * canonical HOME, daemon cwd, and discovered mounted volumes before applying
 * strict workspace containment to `path`/`cwd`.
 */
export function createMachineWorkspaceFileHandlers(
    daemonWorkingDirectory: string,
    home: string = homedir(),
    getArtifactStore?: () => Promise<import('../artifacts/store').ArtifactStore>,
    mountedVolumes?: readonly string[],
) {
    const locks = new Map<string, Promise<unknown>>();
    const validateWorkspaceRoot = async (workspaceRoot: unknown): Promise<{ lexicalRoot: string; canonicalRoot: string }> => {
        if (typeof workspaceRoot !== 'string' || !workspaceRoot || workspaceRoot.includes('\0') || !isAbsolute(workspaceRoot)) {
            throw new Error('Invalid workspace root');
        }
        const validation = await validateMachineReadPath(workspaceRoot, daemonWorkingDirectory, home, mountedVolumes);
        if (!validation.valid || !validation.resolvedPath) {
            throw new Error(validation.error || 'Access denied: invalid workspace root');
        }
        const info = await stat(validation.resolvedPath);
        if (!info.isDirectory()) {
            throw new Error('Workspace root is not a directory');
        }
        return { lexicalRoot: resolve(workspaceRoot), canonicalRoot: validation.resolvedPath };
    };

    return {
        async read(data: { workspaceRoot: string; path: string }) {
            try {
                const { lexicalRoot, canonicalRoot } = await validateWorkspaceRoot(data?.workspaceRoot);
                const bytes = await readBoundedBytes(await resolveScopedWorkspacePath(lexicalRoot, data?.path, canonicalRoot), 10 * 1024 * 1024);
                return { success: true as const, content: bytes.toString('base64'), hash: hash(bytes) };
            } catch (error) {
                return failure(error);
            }
        },
        async list(data: { workspaceRoot: string; path: string }) {
            try {
                const { lexicalRoot, canonicalRoot } = await validateWorkspaceRoot(data?.workspaceRoot);
                const entries = await readdir(await resolveScopedWorkspacePath(lexicalRoot, data?.path, canonicalRoot), { withFileTypes: true });
                return { success: true as const, entries: entries.map(entry => ({ name: entry.name, type: entry.isDirectory() ? 'directory' as const : entry.isFile() ? 'file' as const : 'other' as const })) };
            } catch (error) {
                return failure(error);
            }
        },
        async write(data: { workspaceRoot: string; path: string; content: string; expectedHash?: string | null }) {
            try {
                const { lexicalRoot, canonicalRoot } = await validateWorkspaceRoot(data?.workspaceRoot);
                return await performScopedWorkspaceWrite(locks, lexicalRoot, { path: data?.path, content: data?.content, expectedHash: data?.expectedHash }, getArtifactStore, canonicalRoot);
            } catch (error) {
                return failure(error);
            }
        },
        async ripgrep(data: { workspaceRoot: string; args: string[]; cwd?: string }) {
            try {
                const { lexicalRoot, canonicalRoot } = await validateWorkspaceRoot(data?.workspaceRoot);
                if (!Array.isArray(data?.args) || data.args.some(arg => typeof arg !== 'string')) {
                    throw new Error('Invalid ripgrep arguments');
                }
                const effectiveCwd = data.cwd ? await resolveScopedWorkspacePath(lexicalRoot, data.cwd, canonicalRoot) : canonicalRoot;
                if (data.cwd && !(await stat(effectiveCwd)).isDirectory()) {
                    throw new Error('Ripgrep working directory is not a directory');
                }
                const result = await runRipgrep(data.args, { cwd: effectiveCwd });
                return {
                    success: true as const,
                    exitCode: result.exitCode,
                    stdout: result.stdout.toString(),
                    stderr: result.stderr.toString(),
                };
            } catch (error) {
                return {
                    success: false as const,
                    error: error instanceof Error ? error.message : 'Failed to run ripgrep',
                };
            }
        },
    };
}

export function registerMachineWorkspaceFileHandlers(
    manager: RpcHandlerManager,
    daemonWorkingDirectory: string,
    getArtifactStore?: () => Promise<import('../artifacts/store').ArtifactStore>,
) {
    const handlers = createMachineWorkspaceFileHandlers(daemonWorkingDirectory, homedir(), getArtifactStore);
    manager.registerHandler('machineWorkspaceReadFile', handlers.read);
    manager.registerHandler('machineWorkspaceListDirectory', handlers.list);
    manager.registerHandler('machineWorkspaceWriteFile', handlers.write);
    manager.registerHandler('machineRipgrep', handlers.ripgrep);
}
