import { readdir, stat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { GoalAssociationCatalogRequestSchema, type GoalAssociationTarget, type GoalAssociationTargetIdentity } from '@slopus/happy-wire';
import { discoverRoots, safePath, type CatalogRecord } from './catalog';
import { digest, parseBoard, readDocument, titleOf } from './parser';

export const associationIdentity = (value: GoalAssociationTargetIdentity) => JSON.stringify([value.kind, value.projectPath, value.featurePath, value.taskId ?? null]);
/** Enumerate actual indexed scopes; never resolve sessions or write the task identity store. */
export async function readAssociationCatalog(workingDirectory: string, homeDirectory?: string) {
    const roots = await discoverRoots(workingDirectory, homeDirectory), items: GoalAssociationTarget[] = [], warnings: string[] = [];
    const projects = new Set<string>(), features = new Set<string>(), directories = new Map<string, string>();
    const warn = () => { if (warnings.length < 50) warnings.push('Some archive entries could not be read. Reload after correcting the archive.'); };
    for (const root of roots) {
        for (const name of (await readdir(root)).sort()) {
            let projectPath: string, projectTitle: string;
            try {
                projectPath = await safePath(root, join(root, name)); if (!(await stat(projectPath)).isDirectory() || projects.has(projectPath)) continue;
                projectTitle = titleOf(await readDocument(root, join(projectPath, 'index.md'))) || name;
            } catch { continue; }
            projects.add(projectPath);
            items.push({ kind: 'project', projectPath, featurePath: projectPath, title: projectTitle, projectTitle });
            const entries: CatalogRecord[] = [];
            try {
                const directory = await safePath(root, join(projectPath, 'features'));
                for (const child of (await readdir(directory)).sort()) {
                    try {
                        const featurePath = await safePath(root, join(directory, child)); if (!(await stat(featurePath)).isDirectory() || features.has(featurePath)) continue;
                        const title = titleOf(await readDocument(root, join(featurePath, 'index.md'))) || child;
                        features.add(featurePath); items.push({ kind: 'feature', projectPath, featurePath, title, projectTitle, featureTitle: title });
                        entries.push({ root, projectPath, featurePath, title, projectTitle });
                    } catch { warn(); }
                }
            } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') warn(); }
            if (await stat(join(projectPath, 'tasks')).then(x => x.isDirectory()).catch(() => false)) entries.push({ root, projectPath, featurePath: projectPath, title: projectTitle, projectTitle });
            for (const entry of entries) {
                try {
                    const { snapshot } = await parseBoard(entry, { featureOnly: true, finalOnly: true, associationListing: true });
                    if (snapshot.warnings.length) warn();
                    for (const task of snapshot.tasks) { const item: GoalAssociationTarget = { kind: 'task', projectPath, featurePath: entry.featurePath, taskId: task.id, title: task.title, projectTitle, featureTitle: entry.title }; items.push(item); directories.set(associationIdentity(item), task.indexPath.replace(/[\\/][^\\/]+$/, '')); }
                } catch { warn(); }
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
    return { items: unique, revision, complete: !warnings.length, warnings, directories };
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
