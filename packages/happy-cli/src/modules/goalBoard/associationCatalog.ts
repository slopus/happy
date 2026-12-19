import { readdir, stat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { GoalAssociationCatalogRequestSchema, type GoalAssociationTarget, type GoalAssociationTargetIdentity } from '@slopus/happy-wire';
import { discoverRoots, safePath, type CatalogRecord } from './catalog';
import { digest, parseBoard, readDocument, titleOf } from './parser';

export type AssociationCatalogSnapshot = {
    items: GoalAssociationTarget[];
    revision: string;
    complete: boolean;
    warnings: string[];
    directories: Map<string, string>;
};

type CachedAssociationCatalog = {
    roots: string[];
    stamps: Array<[path: string, stamp: string]>;
    snapshot: AssociationCatalogSnapshot;
};

const MAX_CACHE_ENTRIES = 8;
const STAT_BATCH_SIZE = 64;
const catalogCache = new Map<string, CachedAssociationCatalog>();
const catalogInFlight = new Map<string, Promise<AssociationCatalogSnapshot>>();

async function statStamp(path: string): Promise<string> {
    try {
        const info = await stat(path, { bigint: true });
        const kind = info.isDirectory() ? 'd' : info.isFile() ? 'f' : 'o';
        return `${kind}:${info.dev}:${info.ino}:${info.size}:${info.nlink}:${info.mtimeNs}:${info.ctimeNs}`;
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : `err:${code ?? 'unknown'}`;
    }
}

async function computeStamps(paths: Iterable<string>): Promise<Array<[string, string]>> {
    const list = [...paths];
    const result: Array<[string, string]> = new Array(list.length);
    for (let i = 0; i < list.length; i += STAT_BATCH_SIZE) {
        const slice = list.slice(i, i + STAT_BATCH_SIZE);
        const stamps = await Promise.all(slice.map(statStamp));
        for (let j = 0; j < slice.length; j++) result[i + j] = [slice[j], stamps[j]];
    }
    return result;
}

async function isCacheEntryFresh(entry: CachedAssociationCatalog, roots: string[]): Promise<boolean> {
    if (entry.roots.length !== roots.length || entry.roots.some((r, idx) => r !== roots[idx])) return false;
    for (let i = 0; i < entry.stamps.length; i += STAT_BATCH_SIZE) {
        const slice = entry.stamps.slice(i, i + STAT_BATCH_SIZE);
        const current = await Promise.all(slice.map(([p]) => statStamp(p)));
        for (let j = 0; j < slice.length; j++) {
            if (current[j] !== slice[j][1]) return false;
        }
    }
    return true;
}

export function clearAssociationCatalogCache(): void {
    catalogCache.clear();
}

export const associationIdentity = (value: GoalAssociationTargetIdentity) => JSON.stringify([value.kind, value.projectPath, value.featurePath, value.taskId ?? null]);
/** Enumerate actual indexed scopes; never resolve sessions or write the task identity store. */
export async function readAssociationCatalog(workingDirectory: string, homeDirectory?: string): Promise<AssociationCatalogSnapshot> {
    const cacheKey = JSON.stringify([workingDirectory, homeDirectory ?? null]);
    const existing = catalogInFlight.get(cacheKey);
    if (existing) return existing;

    const job = (async (): Promise<AssociationCatalogSnapshot> => {
        const roots = await discoverRoots(workingDirectory, homeDirectory);
        const cached = catalogCache.get(cacheKey);
        if (cached && await isCacheEntryFresh(cached, roots)) {
            // Refresh LRU position on hit.
            catalogCache.delete(cacheKey);
            catalogCache.set(cacheKey, cached);
            return cached.snapshot;
        }

        const watchedPaths = new Set<string>();
        let cacheable = true;
        const items: GoalAssociationTarget[] = [], warnings: string[] = [];
        const projects = new Set<string>(), features = new Set<string>(), directories = new Map<string, string>();
        const warn = () => { if (warnings.length < 50) warnings.push('Some archive entries could not be read. Reload after correcting the archive.'); };
        for (const root of roots) {
            watchedPaths.add(root);
            for (const name of (await readdir(root)).sort()) {
                let projectPath: string, projectTitle: string;
                const rawProjectPath = join(root, name);
                watchedPaths.add(rawProjectPath);
                try {
                    projectPath = await safePath(root, rawProjectPath); if (!(await stat(projectPath)).isDirectory() || projects.has(projectPath)) continue;
                    watchedPaths.add(projectPath);
                    const projectIndex = join(projectPath, 'index.md');
                    watchedPaths.add(projectIndex);
                    projectTitle = titleOf(await readDocument(root, projectIndex)) || name;
                } catch { continue; }
                projects.add(projectPath);
                items.push({ kind: 'project', projectPath, featurePath: projectPath, title: projectTitle, projectTitle });
                const entries: CatalogRecord[] = [];
                const rawFeaturesDir = join(projectPath, 'features');
                watchedPaths.add(rawFeaturesDir);
                try {
                    const directory = await safePath(root, rawFeaturesDir);
                    watchedPaths.add(directory);
                    for (const child of (await readdir(directory)).sort()) {
                        const rawFeaturePath = join(directory, child);
                        watchedPaths.add(rawFeaturePath);
                        try {
                            const featurePath = await safePath(root, rawFeaturePath); if (!(await stat(featurePath)).isDirectory() || features.has(featurePath)) continue;
                            watchedPaths.add(featurePath);
                            const featureIndex = join(featurePath, 'index.md');
                            watchedPaths.add(featureIndex);
                            const title = titleOf(await readDocument(root, featureIndex)) || child;
                            features.add(featurePath); items.push({ kind: 'feature', projectPath, featurePath, title, projectTitle, featureTitle: title });
                            entries.push({ root, projectPath, featurePath, title, projectTitle });
                        } catch { warn(); }
                    }
                } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') warn(); }
                const rawDirectTasks = join(projectPath, 'tasks');
                watchedPaths.add(rawDirectTasks);
                if (await stat(rawDirectTasks).then(x => x.isDirectory()).catch(() => false)) entries.push({ root, projectPath, featurePath: projectPath, title: projectTitle, projectTitle });
                for (const entry of entries) {
                    watchedPaths.add(join(entry.featurePath, 'tasks'));
                    try {
                        const { snapshot, watchDirectories, watchedFiles } = await parseBoard(entry, { featureOnly: true, finalOnly: true, associationListing: true });
                        if (watchDirectories.length >= 400) cacheable = false;
                        for (const dir of watchDirectories) watchedPaths.add(dir);
                        if (watchedFiles) for (const file of watchedFiles) watchedPaths.add(file);
                        if (snapshot.warnings.length) warn();
                        for (const task of snapshot.tasks) { const item: GoalAssociationTarget = { kind: 'task', projectPath, featurePath: entry.featurePath, taskId: task.id, title: task.title, projectTitle, featureTitle: entry.title }; items.push(item); directories.set(associationIdentity(item), task.indexPath.replace(/[\\/][^\\/]+$/, '')); }
                    } catch { warn(); cacheable = false; }
                }
                if (items.length > 50000) throw new Error('Association catalog safety limit exceeded; narrow the archive');
            }
        }
        // Duplicate stable task IDs are ambiguous even when their displayed parent names differ.
        const ids = new Map<string, number>(); for (const item of items) if (item.kind === 'task') ids.set(item.taskId!, (ids.get(item.taskId!) ?? 0) + 1);
        const unique = items.filter(item => item.kind !== 'task' || ids.get(item.taskId!) === 1);
        if (unique.length !== items.length) warn();
        for (const item of unique) if (item.kind !== 'task') directories.set(associationIdentity(item), item.featurePath);
        const revision = digest(JSON.stringify(unique));
        const snapshot: AssociationCatalogSnapshot = { items: unique, revision, complete: !warnings.length, warnings, directories };

        if (cacheable) {
            const stamps = await computeStamps(watchedPaths);
            catalogCache.delete(cacheKey);
            catalogCache.set(cacheKey, { roots, stamps, snapshot });
            if (catalogCache.size > MAX_CACHE_ENTRIES) {
                const oldestKey = catalogCache.keys().next().value;
                if (oldestKey !== undefined) catalogCache.delete(oldestKey);
            }
        } else {
            catalogCache.delete(cacheKey);
        }

        return snapshot;
    })();

    catalogInFlight.set(cacheKey, job);
    try {
        return await job;
    } finally {
        if (catalogInFlight.get(cacheKey) === job) catalogInFlight.delete(cacheKey);
    }
}
export async function associationCatalogPage(input: unknown, workingDirectory: string, homeDirectory?: string) {
    const data = GoalAssociationCatalogRequestSchema.parse(input), all = await readAssociationCatalog(workingDirectory, homeDirectory);
    const query = data.query?.trim().toLocaleLowerCase() ?? '';
    const projectPath = data.projectPath ? await realpath(data.projectPath) : undefined, featurePath = data.featurePath ? await realpath(data.featurePath) : undefined;
    if (projectPath && !all.items.some(x => x.kind === 'project' && x.projectPath === projectPath)) throw new Error('Project is outside the authorized Goal catalog');
    if (featurePath && !all.items.some(x => (x.kind === 'feature' || x.kind === 'project') && x.featurePath === featurePath && (!projectPath || x.projectPath === projectPath))) throw new Error('Feature is outside the authorized Goal catalog');
    const items = all.items.filter(item => {
        if (projectPath && item.projectPath !== projectPath) return false;
        if (featurePath && (item.featurePath !== featurePath || item.kind !== 'task')) return false;
        if (query) return [item.title, item.projectTitle, item.featureTitle, item.taskId].join(' ').toLocaleLowerCase().includes(query);
        return featurePath ? item.kind === 'task' : projectPath ? item.kind === 'feature' || (item.kind === 'task' && item.featurePath === projectPath) : item.kind === 'project';
    });
    const scope = digest(JSON.stringify([query, projectPath, featurePath])), revision = all.revision;
    let offset = 0;
    if (data.cursor) {
        const cursor = JSON.parse(Buffer.from(data.cursor, 'base64url').toString('utf8'));
        if (cursor.revision !== revision || cursor.scope !== scope || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0 || cursor.offset > items.length) throw new Error('Catalog changed. Restart this search.');
        offset = cursor.offset;
    }
    const next = offset + data.limit;
    return { success: true as const, items: items.slice(offset, next), revision, ...(next < items.length ? { nextCursor: Buffer.from(JSON.stringify({ revision, scope, offset: next })).toString('base64url') } : {}), complete: all.complete, warnings: all.warnings };
}
