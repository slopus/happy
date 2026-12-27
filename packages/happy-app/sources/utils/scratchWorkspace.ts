/**
 * Scratch ("No project") workspace utilities.
 *
 * Mirrors T3 Code's isolated scratch workspace design on top of Paws's existing
 * `happyHomeDir` and daemon `spawn-happy-session` directory creation flow:
 * - New-session draft stores `SCRATCH_WORKSPACE_SENTINEL` when the user chooses
 *   "No project" so the draft never binds to a repository or home directory.
 * - On send, each scratch session resolves to its own clean directory under
 *   `<happyHomeDir>/scratch/<YYYY-MM-DD>-<shortId>` (outside Git repos).
 * - UI surfaces recognize paths inside `<happyHomeDir>/scratch` as "No project",
 *   collapse them into a single sidebar group, and keep raw scratch paths out of
 *   recent project lists.
 * - Spawn directory auto-approval uses the stricter `isAutoApprovableScratchDirectory`
 *   guard so relative, tilde, sentinel, nested, or out-of-root paths are never
 *   auto-approved for `fs.mkdir`.
 */

export const SCRATCH_WORKSPACE_SENTINEL = '__scratch__';

const SCRATCH_DIR_NAME = 'scratch';
const DEFAULT_HAPPY_DIR_NAMES = ['.happy', '.happy-dev'] as const;
const AUTO_APPROVABLE_FOLDER_PATTERN = /^\d{4}-\d{2}-\d{2}-[a-z0-9]{8,16}$/;

export interface ScratchPathContext {
    happyHomeDir?: string | null;
    homeDir?: string | null;
}

function detectSeparator(basePath: string): '/' | '\\' {
    return basePath.lastIndexOf('\\') > basePath.lastIndexOf('/') ? '\\' : '/';
}

function isAbsoluteMachinePath(rawPath: string): boolean {
    return rawPath.startsWith('/') || /^[A-Za-z]:[\\/]/.test(rawPath);
}

function stripTrailingSeparators(value: string): string {
    if (value === '/' || /^[A-Za-z]:[\\/]?$/.test(value)) {
        return value;
    }
    return value.replace(/[\\/]+$/, '');
}

function normalizeForComparison(
    rawPath: string,
    options?: { requireAbsolute?: boolean },
): { normalized: string; caseInsensitive: boolean } | null {
    const trimmed = rawPath.trim();
    if (!trimmed || trimmed.includes('\0')) {
        return null;
    }
    if (options?.requireAbsolute && !isAbsoluteMachinePath(trimmed)) {
        return null;
    }
    const slashed = trimmed.replace(/\\+/g, '/').replace(/\/{2,}/g, '/');
    const stripped = slashed === '/' || /^[A-Za-z]:\/?$/.test(slashed)
        ? slashed.replace(/\/$/, '')
        : slashed.replace(/\/+$/, '');
    const segments = stripped.split('/');
    if (segments.some((segment) => segment === '.' || segment === '..')) {
        return null;
    }
    const isWindowsDrive = /^[A-Za-z]:/.test(stripped);
    return {
        normalized: isWindowsDrive ? stripped.toLowerCase() : stripped,
        caseInsensitive: isWindowsDrive,
    };
}

function joinWithSeparator(basePath: string, ...segments: string[]): string {
    const sep = detectSeparator(basePath);
    const cleanBase = stripTrailingSeparators(basePath.trim());
    const cleanSegments = segments
        .map((segment) => segment.replace(/^[\\/]+|[\\/]+$/g, ''))
        .filter(Boolean);
    if (!cleanBase) {
        return cleanSegments.join(sep);
    }
    if (cleanBase === '/' || cleanBase === '\\') {
        return `${cleanBase}${cleanSegments.join(sep)}`;
    }
    return [cleanBase, ...cleanSegments].join(sep);
}

function generateShortId(): string {
    const webCrypto = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
    if (webCrypto && typeof webCrypto.randomUUID === 'function') {
        return webCrypto.randomUUID().replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase();
    }
    if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(4);
        webCrypto.getRandomValues(bytes);
        return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.slice(-8).toLowerCase();
}

export function isScratchWorkspaceSelection(path: string | null | undefined): boolean {
    return path?.trim() === SCRATCH_WORKSPACE_SENTINEL;
}

/**
 * Resolves the authoritative root directory that holds per-session scratch folders
 * for a machine. Uses `happyHomeDir` when available, falling back to `<homeDir>/.happy`.
 * Returns null if the resolved base path is missing, relative, or contains traversal segments.
 */
export function getScratchWorkspaceRoot(context: ScratchPathContext): string | null {
    const happyHome = context.happyHomeDir?.trim();
    if (happyHome) {
        if (!normalizeForComparison(happyHome, { requireAbsolute: true })) {
            return null;
        }
        return joinWithSeparator(happyHome, SCRATCH_DIR_NAME);
    }
    const home = context.homeDir?.trim();
    if (home) {
        if (!normalizeForComparison(home, { requireAbsolute: true })) {
            return null;
        }
        return joinWithSeparator(home, '.happy', SCRATCH_DIR_NAME);
    }
    return null;
}

/**
 * Creates a fresh per-session scratch directory path under `<happyHomeDir>/scratch`.
 * Format: `<scratchRoot>/<YYYY-MM-DD>-<8-char-id>`.
 */
export function createScratchSessionDirectory(options: ScratchPathContext & {
    now?: Date;
    id?: string;
}): string | null {
    const root = getScratchWorkspaceRoot(options);
    if (!root) {
        return null;
    }
    const date = (options.now ?? new Date()).toISOString().slice(0, 10);
    const rawId = options.id ?? generateShortId();
    const cleanId = rawId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16);
    const finalId = cleanId.length >= 8 ? cleanId : generateShortId();
    return joinWithSeparator(root, `${date}-${finalId}`);
}

/**
 * Strict authorization guard for `approvedNewDirectoryCreation: true`.
 * Only approves an absolute, traversal-free direct single-segment child of the
 * machine's single authoritative scratch root matching `YYYY-MM-DD-<8..16 alnum>`.
 * Never approves sentinels, unexpanded tilde paths, relative paths, root itself,
 * arbitrary nested paths, or sibling `.happy-dev` roots when `happyHomeDir` is set.
 */
export function isAutoApprovableScratchDirectory(
    targetPath: string | null | undefined,
    context?: ScratchPathContext,
): boolean {
    if (!targetPath || !context || isScratchWorkspaceSelection(targetPath)) {
        return false;
    }
    const authoritativeRoot = getScratchWorkspaceRoot(context);
    if (!authoritativeRoot) {
        return false;
    }
    const parsedRoot = normalizeForComparison(authoritativeRoot, { requireAbsolute: true });
    const parsedTarget = normalizeForComparison(targetPath, { requireAbsolute: true });
    if (!parsedRoot || !parsedTarget) {
        return false;
    }
    const root = parsedRoot.normalized;
    const target = parsedRoot.caseInsensitive ? parsedTarget.normalized.toLowerCase() : parsedTarget.normalized;
    const prefix = `${root}/`;
    if (!target.startsWith(prefix)) {
        return false;
    }
    const child = target.slice(prefix.length);
    if (!child || child.includes('/')) {
        return false;
    }
    return AUTO_APPROVABLE_FOLDER_PATTERN.test(child);
}

/**
 * UI display & grouping predicate.
 * Returns true when `path` is the scratch sentinel or resolves inside a known
 * scratch root (`<happyHomeDir>/scratch`, `<homeDir>/.happy(-dev)/scratch`, or
 * tilde forms). Do NOT use this for directory-creation authorization; use
 * `isAutoApprovableScratchDirectory` instead.
 */
export function isScratchSessionPath(
    path: string | null | undefined,
    context?: ScratchPathContext,
): boolean {
    if (!path) {
        return false;
    }
    if (isScratchWorkspaceSelection(path)) {
        return true;
    }

    const parsedTarget = normalizeForComparison(path);
    if (!parsedTarget) {
        return false;
    }

    const candidateRoots: string[] = [
        '~/.happy/scratch',
        '~/.happy-dev/scratch',
    ];

    const happyHome = context?.happyHomeDir?.trim();
    if (happyHome && normalizeForComparison(happyHome, { requireAbsolute: true })) {
        candidateRoots.push(joinWithSeparator(happyHome, SCRATCH_DIR_NAME));
    }

    const home = context?.homeDir?.trim();
    if (home && normalizeForComparison(home, { requireAbsolute: true })) {
        for (const dirName of DEFAULT_HAPPY_DIR_NAMES) {
            candidateRoots.push(joinWithSeparator(home, dirName, SCRATCH_DIR_NAME));
        }
    }

    return candidateRoots.some((candidate) => {
        const parsedRoot = normalizeForComparison(candidate);
        if (!parsedRoot) {
            return false;
        }
        const target = parsedRoot.caseInsensitive ? parsedTarget.normalized.toLowerCase() : parsedTarget.normalized;
        const root = parsedRoot.normalized;
        return target === root || target.startsWith(`${root}/`);
    });
}
