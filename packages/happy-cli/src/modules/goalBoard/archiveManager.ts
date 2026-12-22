import { randomInt, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import {
    GOAL_TRASH_RETENTION_MS,
    GoalManageArchiveRequestSchema,
    GoalManageCreateRequestSchema,
    GoalManageMoveRequestSchema,
    GoalManagePurgeRequestSchema,
    GoalManageRenameRequestSchema,
    GoalManageRestoreRequestSchema,
    GoalManageTrashRequestSchema,
    type GoalArchiveEntry,
    type GoalManageCreateResponse,
    type GoalManagedCounts,
    type GoalManagedKind,
    type GoalTrashEntry,
} from '@slopus/happy-wire';
import { discoverRoots, readProjects, safePath, within } from './catalog';
import { digest, readDocument, titleOf } from './parser';

const ENTRY_ID_RE = /^[a-z0-9][a-z0-9_-]{3,120}$/i;
const TASK_ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const TASK_ID_RE = /^GFT-[a-z0-9]{8}$/;

function isSafeDirName(value: unknown): value is string {
    return typeof value === 'string'
        && value.length > 0
        && value !== '.'
        && value !== '..'
        && !value.includes('/')
        && !value.includes('\\')
        && !value.includes('\0');
}

export type StoredEntryMetadata = {
    version: 1;
    id: string;
    kind: GoalManagedKind;
    title: string;
    originalPath: string;
    originalParentPath: string;
    parentTitle?: string;
    dirName: string;
    taskId?: string;
    removedParentLine?: string;
    summary?: GoalManagedCounts;
    archivedAt?: number;
    trashedAt?: number;
    expiresAt?: number;
};

export function resolveLibraryRoot(projectsRoot: string, homeDirectory = homedir()): string {
    if (basename(projectsRoot) !== 'projects') {
        throw new Error('Archive management requires a standard Goal First projects/ root');
    }
    const libraryRoot = dirname(projectsRoot);
    if (libraryRoot === dirname(libraryRoot) || libraryRoot === homeDirectory) {
        throw new Error('Unsafe Goal First library root');
    }
    return libraryRoot;
}

export function isValidTrashMetadata(value: unknown, expectedId: string): value is StoredEntryMetadata & { trashedAt: number; expiresAt: number } {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    return record.version === 1
        && record.id === expectedId
        && (record.kind === 'project' || record.kind === 'feature' || record.kind === 'task')
        && typeof record.title === 'string' && record.title.length > 0
        && typeof record.originalPath === 'string' && record.originalPath.length > 0
        && typeof record.originalParentPath === 'string'
        && isSafeDirName(record.dirName)
        && typeof record.trashedAt === 'number' && Number.isFinite(record.trashedAt) && record.trashedAt >= 0
        && typeof record.expiresAt === 'number' && Number.isFinite(record.expiresAt) && record.expiresAt >= record.trashedAt;
}

export function isValidArchiveMetadata(value: unknown, expectedId: string): value is StoredEntryMetadata & { archivedAt: number } {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    return record.version === 1
        && record.id === expectedId
        && (record.kind === 'project' || record.kind === 'feature' || record.kind === 'task')
        && typeof record.title === 'string' && record.title.length > 0
        && typeof record.originalPath === 'string' && record.originalPath.length > 0
        && typeof record.originalParentPath === 'string'
        && isSafeDirName(record.dirName)
        && typeof record.archivedAt === 'number' && Number.isFinite(record.archivedAt) && record.archivedAt >= 0;
}

async function assertSafeExistingDirectory(root: string, dirPath: string): Promise<string> {
    const realRoot = await realpath(root);
    if (!within(realRoot, dirPath) && !within(root, dirPath)) {
        throw new Error('Directory escapes authorized Goal First root');
    }
    const baseRoot = within(realRoot, dirPath) ? realRoot : root;
    const rel = relative(baseRoot, dirPath);
    if (rel.startsWith('..')) throw new Error('Directory escapes authorized Goal First root');
    const segments = rel ? rel.split(/[\\/]/).filter(Boolean) : [];
    let cursor = baseRoot;
    for (const segment of segments) {
        cursor = join(cursor, segment);
        const info = await lstat(cursor);
        if (info.isSymbolicLink() || !info.isDirectory()) {
            throw new Error('Symbolic link or non-directory inside Goal First hierarchy is not allowed');
        }
    }
    const resolved = await realpath(cursor);
    if (!within(realRoot, resolved)) {
        throw new Error('Directory resolves outside authorized Goal First root');
    }
    return resolved;
}

async function ensureContainedDirectory(root: string, dirPath: string, mode?: number): Promise<string> {
    const realRoot = await realpath(root);
    const baseRoot = within(realRoot, dirPath) ? realRoot : root;
    if (!within(baseRoot, dirPath)) {
        throw new Error('Target directory escapes authorized Goal First root');
    }
    const rel = relative(baseRoot, dirPath);
    if (rel.startsWith('..')) throw new Error('Target directory escapes authorized Goal First root');
    const segments = rel ? rel.split(/[\\/]/).filter(Boolean) : [];
    let cursor = baseRoot;
    for (const segment of segments) {
        cursor = join(cursor, segment);
        const info = await lstat(cursor).catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return null;
            throw error;
        });
        if (!info) {
            await mkdir(cursor, mode !== undefined ? { mode } : undefined);
        } else if (info.isSymbolicLink() || !info.isDirectory()) {
            throw new Error('Refusing to write through symbolic link or non-directory container');
        }
    }
    const resolved = await realpath(cursor);
    if (!within(realRoot, resolved)) {
        throw new Error('Target directory resolves outside authorized Goal First root');
    }
    return resolved;
}

async function readSafeLocalFile(root: string, filePath: string): Promise<string | null> {
    const realRoot = await realpath(root);
    const info = await lstat(filePath).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
    });
    if (!info) return null;
    if (info.isSymbolicLink() || !info.isFile()) {
        throw new Error('Refusing to follow symbolic link for Goal First document');
    }
    const resolved = await realpath(filePath);
    if (!within(realRoot, resolved)) {
        throw new Error('Document resolves outside authorized Goal First root');
    }
    return readFile(resolved, 'utf8');
}

async function assertWritableLocalFile(root: string, filePath: string): Promise<void> {
    const realRoot = await realpath(root);
    const parentReal = await assertSafeExistingDirectory(realRoot, dirname(filePath));
    if (!within(realRoot, parentReal)) {
        throw new Error('Target file parent escapes authorized Goal First root');
    }
    const info = await lstat(filePath).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
    });
    if (info && (info.isSymbolicLink() || !info.isFile())) {
        throw new Error('Refusing to overwrite symbolic link or non-file document');
    }
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
    const temp = join(dirname(filePath), `.${basename(filePath)}.${randomUUID()}.tmp`);
    const handle = await open(temp, 'wx', 0o644);
    try {
        await handle.writeFile(content, 'utf8');
        await handle.sync();
    } finally {
        await handle.close();
    }
    try {
        await rename(temp, filePath);
    } catch (error) {
        await rm(temp, { force: true }).catch(() => {});
        throw error;
    }
}

function sanitizeSlug(title: string, fallbackPrefix: string): string {
    const cleaned = title
        .trim()
        .replace(/[<>:"/\\|?*\x00-\x1f\x7f()[\]#]/g, '')
        .replace(/\s+/g, '-')
        .replace(/^\.+/, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60);
    return cleaned || `${fallbackPrefix}-${randomUUID().slice(0, 8)}`;
}

async function uniqueDirectoryName(parentDir: string, baseName: string): Promise<string> {
    let candidate = baseName;
    for (let index = 2; index < 1000; index++) {
        const exists = await lstat(join(parentDir, candidate)).then(() => true, () => false);
        if (!exists) return candidate;
        candidate = `${baseName}-${index}`;
    }
    return `${baseName}-${randomUUID().slice(0, 8)}`;
}

async function generateUniqueTaskId(projectsRoot: string): Promise<string> {
    const assigned = new Set<string>();
    const TASK_ID_SCAN_CONCURRENCY = 16;
    const runBounded = async <T>(items: T[], worker: (item: T) => Promise<void>) => {
        for (let i = 0; i < items.length; i += TASK_ID_SCAN_CONCURRENCY) {
            await Promise.all(items.slice(i, i + TASK_ID_SCAN_CONCURRENCY).map(worker));
        }
    };
    const isScannableDir = (entry: { isDirectory: () => boolean; name: string }) =>
        entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'templates';

    const taskIndexPaths: string[] = [];
    const collectTaskContainers = async (container: string) => {
        const entries = await readdir(container, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
            if (isScannableDir(entry)) {
                taskIndexPaths.push(join(container, entry.name, 'index.md'));
            }
        }
    };

    const projectDirs = (await readdir(projectsRoot, { withFileTypes: true }).catch(() => [])).filter(isScannableDir);
    const taskContainers: string[] = [];
    await runBounded(projectDirs, async project => {
        const pPath = join(projectsRoot, project.name);
        taskContainers.push(join(pPath, 'tasks'));
        const featuresDir = join(pPath, 'features');
        const features = (await readdir(featuresDir, { withFileTypes: true }).catch(() => [])).filter(isScannableDir);
        for (const feature of features) {
            taskContainers.push(join(featuresDir, feature.name, 'tasks'));
            taskContainers.push(join(featuresDir, feature.name, 'archive'));
        }
    });
    await runBounded(taskContainers, collectTaskContainers);
    await runBounded(taskIndexPaths, async indexPath => {
        const raw = await readFile(indexPath, 'utf8').catch(() => '');
        const frontmatter = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
        const id = frontmatter.match(/^task_id:\s*(GFT-[a-z0-9]{8})\s*$/m)?.[1];
        if (id) assigned.add(id);
    });
    for (let attempt = 0; attempt < 200; attempt++) {
        const candidate = 'GFT-' + Array.from({ length: 8 }, () => TASK_ID_ALPHABET[randomInt(TASK_ID_ALPHABET.length)]).join('');
        if (!assigned.has(candidate)) return candidate;
    }
    throw new Error('Could not allocate a unique task ID');
}

function relativeIndexTarget(parentDir: string, itemDir: string): string {
    return relative(parentDir, join(itemDir, 'index.md')).split(sep).join('/');
}

function normalizeLinkHref(rawHref: string): string {
    let cleaned = rawHref.trim();
    if (cleaned.startsWith('<') && cleaned.endsWith('>')) {
        cleaned = cleaned.slice(1, -1).trim();
    } else {
        // Strip optional Markdown link title: (path "title")
        cleaned = cleaned.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim();
    }
    cleaned = cleaned.replace(/[?#].*$/, '').replace(/\\/g, '/');
    while (cleaned.startsWith('./')) cleaned = cleaned.slice(2);
    return cleaned;
}

function linkTargetsMatch(rawHref: string, expectedRel: string): boolean {
    const expected = normalizeLinkHref(expectedRel);
    const candidate = normalizeLinkHref(rawHref);
    if (candidate === expected) return true;
    try {
        return decodeURIComponent(candidate) === expected;
    } catch {
        return false;
    }
}

const MARKDOWN_LINK_RE = /\[([^\]]+)\]\((<[^>]+>|[^()\r\n]+(?:\([^()\r\n]*\)[^()\r\n]*)*)\)/g;

function lineContainsLinkTarget(line: string, relTarget: string): boolean {
    MARKDOWN_LINK_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = MARKDOWN_LINK_RE.exec(line)) !== null) {
        if (linkTargetsMatch(match[2], relTarget)) return true;
    }
    return false;
}

function formatTaskLinkLabel(dirName: string, title: string): string {
    const match = dirName.match(/^(\d{2,})-/);
    if (!match) return title;
    const prefix = match[1];
    const numeric = String(Number(prefix));
    if (new RegExp(`^(?:TASK\\s*)?0*${numeric}(?:\\s*[·\\-—:：.、]\\s*|\\s+)`, 'i').test(title.trim())) {
        return title.trim();
    }
    return `${prefix} · ${title}`;
}

async function appendParentIndexLink(
    root: string,
    parentDir: string,
    relTarget: string,
    label: string,
    preservedLine?: string,
): Promise<string | null> {
    const indexPath = join(parentDir, 'index.md');
    const existing = await readSafeLocalFile(root, indexPath);
    if (existing === null) return null;
    if (lineContainsLinkTarget(existing, relTarget)) return existing;
    const formattedTarget = /[\s()]/.test(relTarget) ? `<${relTarget}>` : relTarget;
    const line = preservedLine && lineContainsLinkTarget(preservedLine, relTarget)
        ? preservedLine
        : `- [${label}](${formattedTarget})`;
    const next = existing.trimEnd() + '\n' + line + '\n';
    await assertWritableLocalFile(root, indexPath);
    await atomicWriteFile(indexPath, next);
    return existing;
}

async function removeParentIndexLink(
    root: string,
    parentDir: string,
    relTarget: string,
): Promise<{ removed?: string; previousContent: string | null }> {
    const indexPath = join(parentDir, 'index.md');
    const existing = await readSafeLocalFile(root, indexPath);
    if (existing === null) return { previousContent: null };
    const lines = existing.split(/\r?\n/);
    const eol = existing.includes('\r\n') ? '\r\n' : '\n';
    let removed: string | undefined;
    const kept = lines.filter(line => {
        if (
            removed === undefined
            && lineContainsLinkTarget(line, relTarget)
            && (/^\s*(?:[-*]|\d+[.)、])\s+/.test(line) || /^\s*\|.*\|\s*$/.test(line))
        ) {
            removed = line;
            return false;
        }
        return true;
    });
    if (removed !== undefined) {
        await assertWritableLocalFile(root, indexPath);
        await atomicWriteFile(indexPath, kept.join(eol).replace(/(\r?\n){3,}/g, `${eol}${eol}`));
    }
    return { removed, previousContent: existing };
}

async function renameParentIndexLink(root: string, parentDir: string, relTarget: string, nextTitle: string): Promise<void> {
    const indexPath = join(parentDir, 'index.md');
    const existing = await readSafeLocalFile(root, indexPath);
    if (existing === null) return;
    let changed = false;
    const updated = existing.replace(MARKDOWN_LINK_RE, (full, _label: string, href: string) => {
        if (!linkTargetsMatch(href, relTarget)) return full;
        changed = true;
        return `[${nextTitle}](${href})`;
    });
    if (changed && updated !== existing) {
        await assertWritableLocalFile(root, indexPath);
        await atomicWriteFile(indexPath, updated);
    }
}

async function countDescendants(dir: string, kind: GoalManagedKind): Promise<GoalManagedCounts | undefined> {
    if (kind === 'task') return undefined;
    let features = 0;
    let tasks = 0;
    const countTaskDirs = async (tasksDir: string) => {
        const entries = await readdir(tasksDir, { withFileTypes: true }).catch(() => []);
        let count = 0;
        for (const entry of entries) {
            if (!entry.isDirectory() || entry.name === 'templates' || entry.name.startsWith('.')) continue;
            const hasIndex = await stat(join(tasksDir, entry.name, 'index.md')).then(s => s.isFile(), () => false);
            if (hasIndex) count++;
        }
        return count;
    };
    if (kind === 'feature') {
        tasks = await countTaskDirs(join(dir, 'tasks'));
        return tasks > 0 ? { tasks } : undefined;
    }
    // project
    tasks += await countTaskDirs(join(dir, 'tasks'));
    const featureEntries = await readdir(join(dir, 'features'), { withFileTypes: true }).catch(() => []);
    for (const entry of featureEntries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const fDir = join(dir, 'features', entry.name);
        const hasIndex = await stat(join(fDir, 'index.md')).then(s => s.isFile(), () => false);
        if (!hasIndex) continue;
        features++;
        tasks += await countTaskDirs(join(fDir, 'tasks'));
    }
    if (!features && !tasks) return undefined;
    return { ...(features ? { features } : {}), ...(tasks ? { tasks } : {}) };
}

function updateHeadingAndFields(
    source: string,
    updates: { title: string; summary?: string; status?: 'pending' | 'running' | 'review' | 'done' | 'blocked'; isTask: boolean },
): string {
    const eol = source.includes('\r\n') ? '\r\n' : '\n';
    const fmMatch = source.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/);
    let frontmatterInner = fmMatch ? fmMatch[1] : null;
    let body = fmMatch ? source.slice(fmMatch[0].length) : source;

    if (updates.isTask && updates.status) {
        if (frontmatterInner !== null) {
            if (/^status:/m.test(frontmatterInner)) {
                frontmatterInner = frontmatterInner.replace(/^status:.*$/m, () => `status: ${updates.status}`);
            } else {
                frontmatterInner = `status: ${updates.status}${eol}${frontmatterInner}`;
            }
        } else {
            frontmatterInner = `status: ${updates.status}`;
        }
    }

    if (updates.isTask && updates.summary !== undefined) {
        const trimmed = updates.summary.trim().replace(/[\r\n]+/g, ' ');
        if (frontmatterInner !== null && /^goal:/m.test(frontmatterInner)) {
            if (trimmed) {
                const yamlSafe = trimmed.replace(/[\[\]{}]/g, '');
                frontmatterInner = frontmatterInner.replace(/^goal:.*$/m, () => `goal: ${yamlSafe}`);
            } else {
                frontmatterInner = frontmatterInner.replace(/^goal:.*\r?\n?/m, '').replace(/\r?\n$/, '');
            }
        }
        if (/^目标摘要：.*$/m.test(body)) {
            body = trimmed
                ? body.replace(/^目标摘要：.*$/m, () => `目标摘要：${trimmed}`)
                : body.replace(/^目标摘要：.*\r?\n?/m, '');
        } else if (trimmed && !(frontmatterInner !== null && /^goal:/m.test(frontmatterInner))) {
            if (/^#\s+.+$/m.test(body)) {
                body = body.replace(/^#\s+.+$/m, heading => `${heading}${eol}${eol}目标摘要：${trimmed}`);
            } else {
                body = `目标摘要：${trimmed}${eol}${eol}${body}`;
            }
        }
    }

    if (/^#\s+.+$/m.test(body)) {
        body = body.replace(/^#\s+.+$/m, () => `# ${updates.title}`);
    } else {
        body = `${eol}# ${updates.title}${eol}${eol}${body.replace(/^\r?\n+/, '')}`;
    }

    if (frontmatterInner !== null) {
        const bodyLead = body.startsWith('\n') || body.startsWith('\r\n') ? '' : eol;
        return `---${eol}${frontmatterInner}${eol}---${eol}${bodyLead}${body}`;
    }
    return body.replace(/^\r?\n+/, '');
}

function readTaskIdFromIndex(source: string): string | undefined {
    const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
    const candidate = frontmatter.match(/^task_id:\s*(GFT-[a-z0-9]{8})\s*$/m)?.[1];
    return candidate && TASK_ID_RE.test(candidate) ? candidate : undefined;
}

async function readStoredBucket<T extends StoredEntryMetadata>(
    libraryRoot: string,
    bucket: '.archive' | '.trash',
    validator: (value: unknown, id: string) => value is T,
): Promise<Array<{ entryDir: string; contentDir: string; meta: T }>> {
    const container = join(libraryRoot, bucket);
    const exists = await lstat(container).then(s => s.isDirectory() && !s.isSymbolicLink(), () => false);
    if (!exists) return [];
    const actualContainer = await realpath(container);
    if (!within(libraryRoot, actualContainer)) return [];
    const dirs = await readdir(actualContainer, { withFileTypes: true }).catch(() => []);
    const result: Array<{ entryDir: string; contentDir: string; meta: T }> = [];
    for (const entry of dirs) {
        if (!entry.isDirectory() || entry.isSymbolicLink() || !ENTRY_ID_RE.test(entry.name)) continue;
        const entryDir = join(actualContainer, entry.name);
        const metaPath = join(entryDir, 'metadata.json');
        const contentDir = join(entryDir, 'content');
        try {
            const metaStat = await lstat(metaPath);
            if (!metaStat.isFile() || metaStat.isSymbolicLink() || metaStat.size > 64 * 1024) continue;
            const parsed = JSON.parse(await readFile(metaPath, 'utf8'));
            if (!validator(parsed, entry.name)) continue;
            const contentStat = await lstat(contentDir);
            if (!contentStat.isDirectory() || contentStat.isSymbolicLink()) continue;
            result.push({ entryDir, contentDir, meta: parsed });
        } catch {
            // Skip unregistered or corrupted entries safely without touching them.
        }
    }
    return result;
}

export type GoalArchiveManagerDependencies = {
    workingDirectory: string;
    homeDirectory?: string;
    now?: () => number;
    changed: () => void | Promise<void>;
    onTrashChanged?: () => void;
};

export function createGoalArchiveManager(deps: GoalArchiveManagerDependencies) {
    const now = deps.now ?? (() => Date.now());
    const home = deps.homeDirectory ?? homedir();
    const locks = new Map<string, Promise<unknown>>();

    const withRootLock = async <T>(libraryRoot: string, fn: () => Promise<T>): Promise<T> => {
        const previous = locks.get(libraryRoot) ?? Promise.resolve();
        const run = previous.catch(() => {}).then(fn);
        locks.set(libraryRoot, run);
        try {
            return await run;
        } finally {
            if (locks.get(libraryRoot) === run) locks.delete(libraryRoot);
        }
    };

    const getRoots = async () => discoverRoots(deps.workingDirectory, home);

    const resolveRootForPath = async (candidatePath: string) => {
        const roots = await getRoots();
        const actual = await realpath(candidatePath);
        const projectsRoot = roots.find(root => within(root, actual));
        if (!projectsRoot) throw new Error('Target is outside the authorized Goal projects root');
        const libraryRoot = resolveLibraryRoot(projectsRoot, home);
        return { roots, projectsRoot, libraryRoot, actual };
    };

    const nextTaskNumber = async (tasksDir: string): Promise<number> => {
        const entries = await readdir(tasksDir, { withFileTypes: true }).catch(() => []);
        let max = 0;
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const match = entry.name.match(/^(\d{2,})-/);
            if (match) max = Math.max(max, Number(match[1]));
        }
        return max + 1;
    };

    const checkSiblingTitleConflict = async (parentDir: string, kind: GoalManagedKind, title: string, ignorePath?: string) => {
        const normalized = title.trim().toLowerCase();
        const container = kind === 'project' ? parentDir : kind === 'feature' ? join(parentDir, 'features') : join(parentDir, 'tasks');
        const entries = await readdir(container, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
            if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'templates') continue;
            const dirPath = join(container, entry.name);
            if (ignorePath && (await realpath(dirPath).catch(() => dirPath)) === ignorePath) continue;
            const text = await readFile(join(dirPath, 'index.md'), 'utf8').catch(() => '');
            const existingTitle = (titleOf(text) || entry.name).trim().toLowerCase();
            if (existingTitle === normalized) {
                throw new Error(`此位置已有同名${kind === 'project' ? '项目' : kind === 'feature' ? '子目标' : '任务'}`);
            }
        }
    };

    const describeParentTitle = async (projectsRoot: string, kind: GoalManagedKind, parentPath: string): Promise<string | undefined> => {
        if (kind === 'project') return undefined;
        if (kind === 'feature') {
            const pText = (await readSafeLocalFile(projectsRoot, join(parentPath, 'index.md')).catch(() => null)) ?? '';
            return titleOf(pText) || basename(parentPath);
        }
        // task: parentPath is either a featurePath or a direct projectPath
        const featureText = (await readSafeLocalFile(projectsRoot, join(parentPath, 'index.md')).catch(() => null)) ?? '';
        const featureTitle = titleOf(featureText) || basename(parentPath);
        if (basename(dirname(parentPath)) === 'features') {
            const projDir = dirname(dirname(parentPath));
            if (within(projectsRoot, projDir)) {
                const projText = (await readSafeLocalFile(projectsRoot, join(projDir, 'index.md')).catch(() => null)) ?? '';
                const projTitle = titleOf(projText) || basename(projDir);
                return `${projTitle} / ${featureTitle}`;
            }
        }
        return featureTitle;
    };

    const isParentActive = async (projectsRoot: string, kind: GoalManagedKind, originalParentPath: string): Promise<boolean> => {
        try {
            const realProjectsRoot = await realpath(projectsRoot);
            if (kind === 'project') {
                if (originalParentPath !== '' && originalParentPath !== projectsRoot && originalParentPath !== realProjectsRoot) return false;
                const info = await lstat(realProjectsRoot);
                return info.isDirectory() && !info.isSymbolicLink();
            }
            if (!originalParentPath) return false;
            const realParent = await assertSafeExistingDirectory(realProjectsRoot, originalParentPath);
            if (realParent === realProjectsRoot) return false;
            const indexInfo = await lstat(join(realParent, 'index.md'));
            if (indexInfo.isSymbolicLink() || !indexInfo.isFile()) return false;
            if (kind === 'feature') {
                return dirname(realParent) === realProjectsRoot;
            }
            // task: parent must be either a direct project dir or a project's features/<feature> dir
            if (dirname(realParent) === realProjectsRoot) return true;
            return basename(dirname(realParent)) === 'features' && dirname(dirname(dirname(realParent))) === realProjectsRoot;
        } catch {
            return false;
        }
    };

    const state = async () => {
        const roots = await getRoots();
        const archived: GoalArchiveEntry[] = [];
        const trashed: GoalTrashEntry[] = [];
        const visited = new Set<string>();
        for (const projectsRoot of roots) {
            let libraryRoot: string;
            try { libraryRoot = resolveLibraryRoot(projectsRoot, home); } catch { continue; }
            if (visited.has(libraryRoot)) continue;
            visited.add(libraryRoot);
            for (const { meta } of await readStoredBucket(libraryRoot, '.archive', isValidArchiveMetadata)) {
                const parentActive = await isParentActive(projectsRoot, meta.kind, meta.originalParentPath);
                archived.push({
                    id: meta.id,
                    kind: meta.kind,
                    title: meta.title,
                    originalPath: meta.originalPath,
                    originalParentPath: meta.originalParentPath,
                    ...(meta.parentTitle ? { parentTitle: meta.parentTitle } : {}),
                    archivedAt: meta.archivedAt,
                    restoreBlocked: !parentActive,
                    ...(meta.summary ? { summary: meta.summary } : {}),
                });
            }
            for (const { meta } of await readStoredBucket(libraryRoot, '.trash', isValidTrashMetadata)) {
                const parentActive = await isParentActive(projectsRoot, meta.kind, meta.originalParentPath);
                trashed.push({
                    id: meta.id,
                    kind: meta.kind,
                    title: meta.title,
                    originalPath: meta.originalPath,
                    originalParentPath: meta.originalParentPath,
                    ...(meta.parentTitle ? { parentTitle: meta.parentTitle } : {}),
                    trashedAt: meta.trashedAt,
                    expiresAt: meta.expiresAt,
                    restoreBlocked: !parentActive,
                    ...(meta.summary ? { summary: meta.summary } : {}),
                });
            }
        }
        archived.sort((a, b) => b.archivedAt - a.archivedAt || a.id.localeCompare(b.id));
        trashed.sort((a, b) => b.trashedAt - a.trashedAt || a.id.localeCompare(b.id));
        return { success: true as const, archived: archived.slice(0, 500), trashed: trashed.slice(0, 500) };
    };

    const create = async (input: unknown): Promise<GoalManageCreateResponse> => {
        const data = GoalManageCreateRequestSchema.parse(input);
        const roots = await getRoots();
        if (!roots.length) throw new Error('No installed Goal First projects root found');
        if (data.kind === 'project') {
            const projectsRoot = data.parentPath
                ? (roots.find(root => root === data.parentPath) ?? (() => { throw new Error('Invalid projects root'); })())
                : roots[0];
            const libraryRoot = resolveLibraryRoot(projectsRoot, home);
            return withRootLock(libraryRoot, async () => {
                await assertSafeExistingDirectory(libraryRoot, projectsRoot);
                await checkSiblingTitleConflict(projectsRoot, 'project', data.title);
                const dirName = await uniqueDirectoryName(projectsRoot, sanitizeSlug(data.title, 'project'));
                const projectPath = join(projectsRoot, dirName);
                await ensureContainedDirectory(projectsRoot, join(projectPath, 'features'));
                let parentIndexBefore: string | null = null;
                try {
                    const body = [
                        `# ${data.title}`,
                        '',
                        ...(data.summary?.trim() ? [data.summary.trim(), ''] : []),
                    ].join('\n');
                    await atomicWriteFile(join(projectPath, 'index.md'), body);
                    parentIndexBefore = await appendParentIndexLink(projectsRoot, projectsRoot, `${dirName}/index.md`, data.title);
                } catch (error) {
                    if (parentIndexBefore !== null) await atomicWriteFile(join(projectsRoot, 'index.md'), parentIndexBefore).catch(() => {});
                    await rm(projectPath, { recursive: true, force: true }).catch(() => {});
                    throw error;
                }
                await deps.changed();
                const realProject = await realpath(projectPath);
                return {
                    success: true as const,
                    kind: 'project' as const,
                    path: realProject,
                    projectPath: realProject,
                    title: data.title,
                };
            });
        }
        if (!data.parentPath) throw new Error('A parent path is required');
        const { projectsRoot, libraryRoot, actual: parentDir } = await resolveRootForPath(data.parentPath);
        return withRootLock(libraryRoot, async () => {
            await assertSafeExistingDirectory(projectsRoot, parentDir);
            const realProjectsRoot = await realpath(projectsRoot);
            if (data.kind === 'feature') {
                const validProjectParent = dirname(parentDir) === realProjectsRoot
                    && await readDocument(realProjectsRoot, join(parentDir, 'index.md')).then(() => true, () => false);
                if (!validProjectParent) throw new Error('Target parent is not a valid project');
                await checkSiblingTitleConflict(parentDir, 'feature', data.title);
                const featuresDir = await ensureContainedDirectory(projectsRoot, join(parentDir, 'features'));
                const dirName = await uniqueDirectoryName(featuresDir, sanitizeSlug(data.title, 'feature'));
                const featurePath = join(featuresDir, dirName);
                await ensureContainedDirectory(projectsRoot, featurePath);
                let parentIndexBefore: string | null = null;
                try {
                    const indexBody = [
                        `# ${data.title}`,
                        '',
                        '[项目入口](../../index.md) · [原始问题与边界](problem.md)',
                        '',
                        ...(data.summary?.trim() ? [data.summary.trim(), ''] : []),
                    ].join('\n');
                    await atomicWriteFile(join(featurePath, 'index.md'), indexBody);
                    await atomicWriteFile(join(featurePath, 'problem.md'), `# ${data.title} · 原始问题与边界\n\n${data.summary?.trim() ?? ''}\n`);
                    parentIndexBefore = await appendParentIndexLink(projectsRoot, parentDir, `features/${dirName}/index.md`, data.title);
                } catch (error) {
                    if (parentIndexBefore !== null) await atomicWriteFile(join(parentDir, 'index.md'), parentIndexBefore).catch(() => {});
                    await rm(featurePath, { recursive: true, force: true }).catch(() => {});
                    throw error;
                }
                await deps.changed();
                const realFeature = await realpath(featurePath);
                return {
                    success: true as const,
                    kind: 'feature' as const,
                    path: realFeature,
                    projectPath: parentDir,
                    featurePath: realFeature,
                    title: data.title,
                };
            }
            // kind === 'task': validate target parent directly without scanning unrelated projects.
            let ownerProjectPath: string | null = null;
            if (dirname(parentDir) === realProjectsRoot) {
                const readable = await readDocument(realProjectsRoot, join(parentDir, 'index.md')).then(() => true, () => false);
                if (readable) ownerProjectPath = parentDir;
            } else if (basename(dirname(parentDir)) === 'features' && dirname(dirname(dirname(parentDir))) === realProjectsRoot) {
                const candidateProject = dirname(dirname(parentDir));
                const featureReadable = await readDocument(realProjectsRoot, join(parentDir, 'index.md')).then(() => true, () => false);
                if (featureReadable) ownerProjectPath = candidateProject;
            }
            if (!ownerProjectPath) throw new Error('Target parent is not a valid project or feature');
            await checkSiblingTitleConflict(parentDir, 'task', data.title);
            const tasksDir = await ensureContainedDirectory(projectsRoot, join(parentDir, 'tasks'));
            const num = await nextTaskNumber(tasksDir);
            const codePrefix = String(num).padStart(2, '0');
            const dirName = await uniqueDirectoryName(tasksDir, `${codePrefix}-${sanitizeSlug(data.title, 'task')}`);
            const taskDir = join(tasksDir, dirName);
            const taskId = await generateUniqueTaskId(projectsRoot);
            const status = data.status ?? 'pending';
            const displayTitle = data.title;
            await ensureContainedDirectory(projectsRoot, taskDir);
            let parentIndexBefore: string | null = null;
            try {
                const indexBody = [
                    '---',
                    `status: ${status}`,
                    `task_id: ${taskId}`,
                    '---',
                    '',
                    `# ${displayTitle}`,
                    '',
                    ...(data.summary?.trim() ? [`目标摘要：${data.summary.trim().replace(/[\r\n]+/g, ' ')}`, ''] : []),
                ].join('\n');
                await atomicWriteFile(join(taskDir, 'index.md'), indexBody);
                parentIndexBefore = await appendParentIndexLink(projectsRoot, parentDir, `tasks/${dirName}/index.md`, formatTaskLinkLabel(dirName, displayTitle));
            } catch (error) {
                if (parentIndexBefore !== null) await atomicWriteFile(join(parentDir, 'index.md'), parentIndexBefore).catch(() => {});
                await rm(taskDir, { recursive: true, force: true }).catch(() => {});
                throw error;
            }
            await deps.changed();
            const realTask = await realpath(taskDir);
            return {
                success: true as const,
                kind: 'task' as const,
                path: realTask,
                projectPath: ownerProjectPath,
                featurePath: parentDir,
                taskId,
                title: displayTitle,
            };
        });
    };

    const resolveActiveTarget = async (projectsRoot: string, kind: GoalManagedKind, targetPath: string) => {
        const actual = await safePath(projectsRoot, targetPath);
        if (!(await stat(actual)).isDirectory()) throw new Error('Target must be a directory');
        const indexPath = await safePath(projectsRoot, join(actual, 'index.md'));
        const projects = await readProjects([projectsRoot]);
        if (kind === 'project') {
            const project = projects.find(p => p.projectPath === actual);
            if (!project) throw new Error('Target is not a valid project');
            return { actual, indexPath, parentDir: projectsRoot, project };
        }
        if (kind === 'feature') {
            const project = projects.find(p => p.features.some(f => f.featurePath === actual));
            if (!project) throw new Error('Target is not a valid feature');
            return { actual, indexPath, parentDir: project.projectPath, project };
        }
        // task
        if (basename(dirname(actual)) !== 'tasks') throw new Error('Target is not a valid task directory');
        const featureDir = dirname(dirname(actual));
        const project = projects.find(p => p.projectPath === featureDir || p.features.some(f => f.featurePath === featureDir));
        if (!project) throw new Error('Task parent feature is outside the catalog');
        return { actual, indexPath, parentDir: featureDir, project };
    };

    const renameItem = async (input: unknown) => {
        const data = GoalManageRenameRequestSchema.parse(input);
        const { projectsRoot, libraryRoot } = await resolveRootForPath(data.targetPath);
        return withRootLock(libraryRoot, async () => {
            const { actual, indexPath, parentDir } = await resolveActiveTarget(projectsRoot, data.kind, data.targetPath);
            await assertSafeExistingDirectory(projectsRoot, actual);
            await checkSiblingTitleConflict(parentDir, data.kind, data.title, actual);
            const original = await readSafeLocalFile(projectsRoot, indexPath);
            if (original === null) throw new Error('Target index.md does not exist');
            const updated = updateHeadingAndFields(original, {
                title: data.title,
                summary: data.summary,
                status: data.status,
                isTask: data.kind === 'task',
            });
            await assertWritableLocalFile(projectsRoot, indexPath);
            await atomicWriteFile(indexPath, updated);
            const relTarget = relativeIndexTarget(parentDir, actual);
            const linkLabel = data.kind === 'task'
                ? formatTaskLinkLabel(basename(actual), data.title)
                : data.title;
            await renameParentIndexLink(projectsRoot, parentDir, relTarget, linkLabel);
            await deps.changed();
            return { success: true as const, path: actual, title: data.title };
        });
    };

    const moveItem = async (input: unknown) => {
        const data = GoalManageMoveRequestSchema.parse(input);
        const { projectsRoot, libraryRoot } = await resolveRootForPath(data.targetPath);
        const destResolved = await resolveRootForPath(data.destinationParentPath);
        if (destResolved.projectsRoot !== projectsRoot) {
            throw new Error('Moving across different Goal First roots is not supported');
        }
        return withRootLock(libraryRoot, async () => {
            const { actual: oldPath, indexPath, parentDir: oldParent } = await resolveActiveTarget(projectsRoot, data.kind, data.targetPath);
            await assertSafeExistingDirectory(projectsRoot, oldPath);
            const destParent = await assertSafeExistingDirectory(projectsRoot, destResolved.actual);
            if (oldParent === destParent) throw new Error('Item is already in this destination');
            const projects = await readProjects([projectsRoot]);
            const sourceText = await readSafeLocalFile(projectsRoot, indexPath);
            if (sourceText === null) throw new Error('Target index.md does not exist');
            const title = titleOf(sourceText) || basename(oldPath);

            if (data.kind === 'feature') {
                const destProject = projects.find(p => p.projectPath === destParent);
                if (!destProject) throw new Error('Destination must be an active project');
                await checkSiblingTitleConflict(destParent, 'feature', title);
                const destFeaturesDir = await ensureContainedDirectory(projectsRoot, join(destParent, 'features'));
                const newDirName = await uniqueDirectoryName(destFeaturesDir, basename(oldPath));
                const newPath = join(destFeaturesDir, newDirName);
                const oldRel = relativeIndexTarget(oldParent, oldPath);
                await rename(oldPath, newPath);
                let oldParentIndexBefore: string | null = null;
                let destParentIndexBefore: string | null = null;
                try {
                    const removed = await removeParentIndexLink(projectsRoot, oldParent, oldRel);
                    oldParentIndexBefore = removed.previousContent;
                    destParentIndexBefore = await appendParentIndexLink(projectsRoot, destParent, `features/${newDirName}/index.md`, title);
                } catch (error) {
                    if (destParentIndexBefore !== null) await atomicWriteFile(join(destParent, 'index.md'), destParentIndexBefore).catch(() => {});
                    if (oldParentIndexBefore !== null) await atomicWriteFile(join(oldParent, 'index.md'), oldParentIndexBefore).catch(() => {});
                    await rename(newPath, oldPath).catch(() => {});
                    throw error;
                }
                await deps.changed();
                const realNew = await realpath(newPath);
                return { success: true as const, oldPath, newPath: realNew, projectPath: destProject.projectPath, featurePath: realNew };
            }

            // kind === 'task'
            const destProject = projects.find(p => p.projectPath === destParent || p.features.some(f => f.featurePath === destParent));
            if (!destProject) throw new Error('Destination must be an active feature or project');
            await checkSiblingTitleConflict(destParent, 'task', title);
            const destTasksDir = await ensureContainedDirectory(projectsRoot, join(destParent, 'tasks'));
            const strippedSlug = basename(oldPath).replace(/^\d{2,}-/, '') || sanitizeSlug(title, 'task');
            const num = await nextTaskNumber(destTasksDir);
            const codePrefix = String(num).padStart(2, '0');
            const newDirName = await uniqueDirectoryName(destTasksDir, `${codePrefix}-${strippedSlug}`);
            const newPath = join(destTasksDir, newDirName);
            const oldRel = relativeIndexTarget(oldParent, oldPath);
            await rename(oldPath, newPath);
            let oldParentIndexBefore: string | null = null;
            let destParentIndexBefore: string | null = null;
            try {
                const removed = await removeParentIndexLink(projectsRoot, oldParent, oldRel);
                oldParentIndexBefore = removed.previousContent;
                destParentIndexBefore = await appendParentIndexLink(
                    projectsRoot,
                    destParent,
                    `tasks/${newDirName}/index.md`,
                    formatTaskLinkLabel(newDirName, title),
                );
            } catch (error) {
                if (destParentIndexBefore !== null) await atomicWriteFile(join(destParent, 'index.md'), destParentIndexBefore).catch(() => {});
                if (oldParentIndexBefore !== null) await atomicWriteFile(join(oldParent, 'index.md'), oldParentIndexBefore).catch(() => {});
                await rename(newPath, oldPath).catch(() => {});
                throw error;
            }
            await deps.changed();
            const realNew = await realpath(newPath);
            return {
                success: true as const,
                oldPath,
                newPath: realNew,
                projectPath: destProject.projectPath,
                featurePath: destParent,
                taskId: readTaskIdFromIndex(sourceText) ?? digest(join(realNew, 'index.md')),
            };
        });
    };

    const moveIntoBucket = async (
        projectsRoot: string,
        libraryRoot: string,
        kind: GoalManagedKind,
        targetPath: string,
        bucket: '.archive' | '.trash',
    ) => {
        const { actual, indexPath, parentDir } = await resolveActiveTarget(projectsRoot, kind, targetPath);
        await assertSafeExistingDirectory(projectsRoot, actual);
        const sourceText = await readSafeLocalFile(projectsRoot, indexPath);
        if (sourceText === null) throw new Error('Target index.md does not exist');
        const title = titleOf(sourceText) || basename(actual);
        const parentTitle = await describeParentTitle(projectsRoot, kind, parentDir);
        const summary = await countDescendants(actual, kind);
        const taskId = kind === 'task' ? readTaskIdFromIndex(sourceText) : undefined;
        const entryId = `${kind}-${now().toString(36)}-${randomUUID().slice(0, 8)}`;
        const bucketRoot = await ensureContainedDirectory(libraryRoot, join(libraryRoot, bucket), 0o700);
        const entryDir = join(bucketRoot, entryId);
        const contentDir = join(entryDir, 'content');
        await mkdir(entryDir, { recursive: false, mode: 0o700 });
        const relTarget = relativeIndexTarget(parentDir, actual);
        const { removed: removedParentLine, previousContent: parentIndexBefore } = await removeParentIndexLink(projectsRoot, parentDir, relTarget);
        const timestamp = now();
        const meta: StoredEntryMetadata = {
            version: 1,
            id: entryId,
            kind,
            title,
            originalPath: actual,
            originalParentPath: kind === 'project' ? '' : parentDir,
            ...(parentTitle ? { parentTitle } : {}),
            dirName: basename(actual),
            ...(taskId ? { taskId } : {}),
            ...(removedParentLine ? { removedParentLine } : {}),
            ...(summary ? { summary } : {}),
            ...(bucket === '.archive'
                ? { archivedAt: timestamp }
                : { trashedAt: timestamp, expiresAt: timestamp + GOAL_TRASH_RETENTION_MS }),
        };
        try {
            await rename(actual, contentDir);
            await atomicWriteFile(join(entryDir, 'metadata.json'), JSON.stringify(meta, null, 2));
        } catch (error) {
            await rename(contentDir, actual).catch(() => {});
            if (parentIndexBefore !== null) await atomicWriteFile(join(parentDir, 'index.md'), parentIndexBefore).catch(() => {});
            await rm(entryDir, { recursive: true, force: true }).catch(() => {});
            throw error;
        }
        return meta;
    };

    const archive = async (input: unknown) => {
        const data = GoalManageArchiveRequestSchema.parse(input);
        const { projectsRoot, libraryRoot } = await resolveRootForPath(data.targetPath);
        return withRootLock(libraryRoot, async () => {
            const meta = await moveIntoBucket(projectsRoot, libraryRoot, data.kind, data.targetPath, '.archive');
            await deps.changed();
            const entry: GoalArchiveEntry = {
                id: meta.id,
                kind: meta.kind,
                title: meta.title,
                originalPath: meta.originalPath,
                originalParentPath: meta.originalParentPath,
                ...(meta.parentTitle ? { parentTitle: meta.parentTitle } : {}),
                archivedAt: meta.archivedAt!,
                restoreBlocked: false,
                ...(meta.summary ? { summary: meta.summary } : {}),
            };
            return { success: true as const, entry };
        });
    };

    const findEntryAcrossRoots = async <T extends StoredEntryMetadata>(
        bucket: '.archive' | '.trash',
        entryId: string,
        validator: (value: unknown, id: string) => value is T,
    ) => {
        if (!ENTRY_ID_RE.test(entryId)) throw new Error('Invalid entry ID');
        const roots = await getRoots();
        for (const projectsRoot of roots) {
            let libraryRoot: string;
            try { libraryRoot = resolveLibraryRoot(projectsRoot, home); } catch { continue; }
            const items = await readStoredBucket(libraryRoot, bucket, validator);
            const found = items.find(item => item.meta.id === entryId);
            if (found) return { projectsRoot, libraryRoot, ...found };
        }
        return null;
    };

    const trash = async (input: unknown) => {
        const data = GoalManageTrashRequestSchema.parse(input);
        if (data.archiveId) {
            const found = await findEntryAcrossRoots('.archive', data.archiveId, isValidArchiveMetadata);
            if (!found) throw new Error('Archived entry not found');
            return withRootLock(found.libraryRoot, async () => {
                const stillThere = await lstat(found.contentDir).then(s => s.isDirectory() && !s.isSymbolicLink(), () => false);
                if (!stillThere) throw new Error('Archived entry not found');
                const trashId = `${found.meta.kind}-${now().toString(36)}-${randomUUID().slice(0, 8)}`;
                const trashBucket = await ensureContainedDirectory(found.libraryRoot, join(found.libraryRoot, '.trash'), 0o700);
                const entryDir = join(trashBucket, trashId);
                const contentDir = join(entryDir, 'content');
                await mkdir(entryDir, { recursive: false, mode: 0o700 });
                const timestamp = now();
                const meta: StoredEntryMetadata = {
                    version: 1,
                    id: trashId,
                    kind: found.meta.kind,
                    title: found.meta.title,
                    originalPath: found.meta.originalPath,
                    originalParentPath: found.meta.originalParentPath,
                    ...(found.meta.parentTitle ? { parentTitle: found.meta.parentTitle } : {}),
                    dirName: found.meta.dirName,
                    ...(found.meta.taskId ? { taskId: found.meta.taskId } : {}),
                    ...(found.meta.removedParentLine ? { removedParentLine: found.meta.removedParentLine } : {}),
                    ...(found.meta.summary ? { summary: found.meta.summary } : {}),
                    trashedAt: timestamp,
                    expiresAt: timestamp + GOAL_TRASH_RETENTION_MS,
                };
                try {
                    await rename(found.contentDir, contentDir);
                    await atomicWriteFile(join(entryDir, 'metadata.json'), JSON.stringify(meta, null, 2));
                    await rm(found.entryDir, { recursive: true, force: true });
                } catch (error) {
                    await rename(contentDir, found.contentDir).catch(() => {});
                    await rm(entryDir, { recursive: true, force: true }).catch(() => {});
                    throw error;
                }
                deps.onTrashChanged?.();
                await deps.changed();
                const parentActive = await isParentActive(found.projectsRoot, meta.kind, meta.originalParentPath);
                const entry: GoalTrashEntry = {
                    id: meta.id,
                    kind: meta.kind,
                    title: meta.title,
                    originalPath: meta.originalPath,
                    originalParentPath: meta.originalParentPath,
                    ...(meta.parentTitle ? { parentTitle: meta.parentTitle } : {}),
                    trashedAt: meta.trashedAt!,
                    expiresAt: meta.expiresAt!,
                    restoreBlocked: !parentActive,
                    ...(meta.summary ? { summary: meta.summary } : {}),
                };
                return { success: true as const, entry };
            });
        }
        const { projectsRoot, libraryRoot } = await resolveRootForPath(data.targetPath!);
        return withRootLock(libraryRoot, async () => {
            const meta = await moveIntoBucket(projectsRoot, libraryRoot, data.kind!, data.targetPath!, '.trash');
            deps.onTrashChanged?.();
            await deps.changed();
            const entry: GoalTrashEntry = {
                id: meta.id,
                kind: meta.kind,
                title: meta.title,
                originalPath: meta.originalPath,
                originalParentPath: meta.originalParentPath,
                ...(meta.parentTitle ? { parentTitle: meta.parentTitle } : {}),
                trashedAt: meta.trashedAt!,
                expiresAt: meta.expiresAt!,
                restoreBlocked: false,
                ...(meta.summary ? { summary: meta.summary } : {}),
            };
            return { success: true as const, entry };
        });
    };

    const restore = async (input: unknown) => {
        const data = GoalManageRestoreRequestSchema.parse(input);
        const bucket = data.source === 'archive' ? '.archive' : '.trash';
        const found = data.source === 'archive'
            ? await findEntryAcrossRoots('.archive', data.entryId, isValidArchiveMetadata)
            : await findEntryAcrossRoots('.trash', data.entryId, isValidTrashMetadata);
        if (!found) throw new Error(data.source === 'archive' ? 'Archived entry not found' : 'Trash entry not found');
        return withRootLock(found.libraryRoot, async () => {
            const { projectsRoot, entryDir, contentDir, meta } = found;
            const stillThere = await lstat(contentDir).then(s => s.isDirectory() && !s.isSymbolicLink(), () => false);
            if (!stillThere) throw new Error(data.source === 'archive' ? 'Archived entry not found' : 'Trash entry not found');
            const parentDir = meta.kind === 'project' ? projectsRoot : meta.originalParentPath;
            const parentActive = await isParentActive(projectsRoot, meta.kind, meta.originalParentPath);
            if (!parentActive) {
                throw new Error('请先恢复所属上级后再恢复此项');
            }
            const safeParentDir = meta.kind === 'project'
                ? await assertSafeExistingDirectory(found.libraryRoot, projectsRoot)
                : await assertSafeExistingDirectory(projectsRoot, parentDir);
            const container = meta.kind === 'project'
                ? safeParentDir
                : meta.kind === 'feature'
                    ? await ensureContainedDirectory(projectsRoot, join(safeParentDir, 'features'))
                    : await ensureContainedDirectory(projectsRoot, join(safeParentDir, 'tasks'));

            // Check both directory collision and title collision
            let finalDirName = meta.dirName;
            let finalTitle = meta.title;
            let renamed = false;
            const dirTaken = await lstat(join(container, finalDirName)).then(() => true, () => false);
            let titleTaken = false;
            try {
                await checkSiblingTitleConflict(safeParentDir, meta.kind, finalTitle);
            } catch {
                titleTaken = true;
            }
            if (dirTaken || titleTaken) {
                renamed = true;
                let suffix = 1;
                while (true) {
                    const candidateTitle = suffix === 1 ? `${meta.title}（恢复）` : `${meta.title}（恢复）${suffix}`;
                    try {
                        await checkSiblingTitleConflict(safeParentDir, meta.kind, candidateTitle);
                        finalTitle = candidateTitle;
                        break;
                    } catch {
                        suffix++;
                    }
                }
                finalDirName = await uniqueDirectoryName(container, `${meta.dirName}-restored`);
            }

            const restoredPath = join(container, finalDirName);
            await rename(contentDir, restoredPath);
            let restoredIndexBefore: string | null = null;
            let parentIndexBefore: string | null = null;
            try {
                if (renamed) {
                    const idxPath = join(restoredPath, 'index.md');
                    const raw = await readSafeLocalFile(projectsRoot, idxPath).catch(() => null);
                    if (raw) {
                        restoredIndexBefore = raw;
                        const updated = updateHeadingAndFields(raw, { title: finalTitle, isTask: meta.kind === 'task' });
                        await assertWritableLocalFile(projectsRoot, idxPath);
                        await atomicWriteFile(idxPath, updated);
                    }
                }
                const relTarget = relativeIndexTarget(safeParentDir, restoredPath);
                const linkLabel = meta.kind === 'task'
                    ? formatTaskLinkLabel(finalDirName, finalTitle)
                    : finalTitle;
                parentIndexBefore = await appendParentIndexLink(
                    projectsRoot,
                    safeParentDir,
                    relTarget,
                    linkLabel,
                    renamed ? undefined : meta.removedParentLine,
                );
                await rm(entryDir, { recursive: true, force: true });
            } catch (error) {
                if (parentIndexBefore !== null) await atomicWriteFile(join(safeParentDir, 'index.md'), parentIndexBefore).catch(() => {});
                if (restoredIndexBefore !== null) await atomicWriteFile(join(restoredPath, 'index.md'), restoredIndexBefore).catch(() => {});
                await rename(restoredPath, contentDir).catch(() => {});
                throw error;
            }
            if (bucket === '.trash') deps.onTrashChanged?.();
            await deps.changed();
            const realRestored = await realpath(restoredPath);
            let projectPath = realRestored;
            let featurePath: string | undefined;
            if (meta.kind === 'feature') {
                projectPath = safeParentDir;
                featurePath = realRestored;
            } else if (meta.kind === 'task') {
                featurePath = safeParentDir;
                projectPath = basename(dirname(featurePath)) === 'features' ? await realpath(dirname(dirname(featurePath))) : featurePath;
            }
            return {
                success: true as const,
                kind: meta.kind,
                restoredPath: realRestored,
                projectPath,
                ...(featurePath ? { featurePath } : {}),
                ...(meta.taskId ? { taskId: meta.taskId } : {}),
                title: finalTitle,
                ...(renamed ? { renamed: true } : {}),
            };
        });
    };

    const purge = async (input: unknown) => {
        const data = GoalManagePurgeRequestSchema.parse(input);
        const found = await findEntryAcrossRoots('.trash', data.entryId, isValidTrashMetadata);
        if (!found) throw new Error('Trash entry not found');
        return withRootLock(found.libraryRoot, async () => {
            const stillThere = await lstat(found.entryDir).then(s => s.isDirectory() && !s.isSymbolicLink(), () => false);
            if (!stillThere) throw new Error('Trash entry not found');
            const trashContainer = await realpath(join(found.libraryRoot, '.trash'));
            const actualEntry = await realpath(found.entryDir);
            if (dirname(actualEntry) !== trashContainer) throw new Error('Unsafe trash entry path');
            await rm(actualEntry, { recursive: true, force: true });
            deps.onTrashChanged?.();
            await deps.changed();
            return { success: true as const, entryId: data.entryId };
        });
    };

    const emptyTrash = async () => {
        const roots = await getRoots();
        const visited = new Set<string>();
        let purgedCount = 0;
        for (const projectsRoot of roots) {
            let libraryRoot: string;
            try { libraryRoot = resolveLibraryRoot(projectsRoot, home); } catch { continue; }
            if (visited.has(libraryRoot)) continue;
            visited.add(libraryRoot);
            await withRootLock(libraryRoot, async () => {
                const items = await readStoredBucket(libraryRoot, '.trash', isValidTrashMetadata);
                if (!items.length) return;
                const trashContainer = await realpath(join(libraryRoot, '.trash'));
                for (const item of items) {
                    const actualEntry = await realpath(item.entryDir);
                    if (dirname(actualEntry) !== trashContainer) continue;
                    await rm(actualEntry, { recursive: true, force: true });
                    purgedCount++;
                }
            });
        }
        if (purgedCount > 0) {
            deps.onTrashChanged?.();
            await deps.changed();
        }
        return { success: true as const, purgedCount };
    };

    const purgeExpired = async (): Promise<{ purgedCount: number; nextExpiresAt: number | null }> => {
        const roots = await getRoots();
        const visited = new Set<string>();
        const currentTime = now();
        let purgedCount = 0;
        let nextExpiresAt: number | null = null;
        for (const projectsRoot of roots) {
            let libraryRoot: string;
            try { libraryRoot = resolveLibraryRoot(projectsRoot, home); } catch { continue; }
            if (visited.has(libraryRoot)) continue;
            visited.add(libraryRoot);
            await withRootLock(libraryRoot, async () => {
                const items = await readStoredBucket(libraryRoot, '.trash', isValidTrashMetadata);
                if (!items.length) return;
                const trashContainer = await realpath(join(libraryRoot, '.trash'));
                for (const item of items) {
                    if (item.meta.expiresAt <= currentTime) {
                        const actualEntry = await realpath(item.entryDir);
                        if (dirname(actualEntry) !== trashContainer) continue;
                        await rm(actualEntry, { recursive: true, force: true });
                        purgedCount++;
                    } else if (nextExpiresAt === null || item.meta.expiresAt < nextExpiresAt) {
                        nextExpiresAt = item.meta.expiresAt;
                    }
                }
            });
        }
        if (purgedCount > 0) {
            try {
                await deps.changed();
            } catch {
                // Best-effort state revision notification; never abort background expiry scheduling.
            }
        }
        return { purgedCount, nextExpiresAt };
    };

    return {
        state,
        create,
        rename: renameItem,
        move: moveItem,
        archive,
        trash,
        restore,
        purge,
        emptyTrash,
        purgeExpired,
    };
}
