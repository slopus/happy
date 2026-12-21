import { parseGithubPrUrl, type ParsedGithubPrUrl, type PrWatchSnapshot } from '@slopus/happy-wire';
import type { Message } from './typesMessage';

const GITHUB_PR_URL_SCAN_RE = /https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/pull\/\d+(?:\/(?:files|commits|checks))?(?=$|\/|[?#\s)>"'`\]>。，；！？》）】])(?:[?#][^\s)>"'`\]>。，；！？》）】]*)?/gi;
const TRAILING_PUNCTUATION_RE = /[),.;:!?'"`\]>。，；！？》）】]+$/;
const MAX_SCAN_TEXT_LENGTH = 32_768;

// Skip file/search inspection tools so PR URLs inside docs, changelogs, or test fixtures
// do not trigger false-positive "Watch PR" suggestions.
const IGNORED_PR_SCAN_TOOL_NAMES = new Set([
    'read',
    'read_file',
    'write',
    'write_file',
    'edit',
    'edit_file',
    'multiedit',
    'grep',
    'grep_search',
    'glob',
    'find_by_name',
    'ls',
    'list_dir',
]);

/**
 * Extract valid canonical GitHub PR URLs from free-form text (prose, markdown links,
 * or CLI output such as `gh pr create`), preserving appearance order.
 */
export function extractGithubPrUrlsFromText(text: string): ParsedGithubPrUrl[] {
    if (!text) return [];
    const bounded = text.length > MAX_SCAN_TEXT_LENGTH ? text.slice(-MAX_SCAN_TEXT_LENGTH) : text;
    const matches = bounded.match(GITHUB_PR_URL_SCAN_RE);
    if (!matches || matches.length === 0) return [];
    const results: ParsedGithubPrUrl[] = [];
    for (const raw of matches) {
        const cleaned = raw.replace(TRAILING_PUNCTUATION_RE, '');
        const parsed = parseGithubPrUrl(cleaned);
        if (parsed) {
            results.push(parsed);
        }
    }
    return results;
}

function collectToolStrings(value: unknown, out: string[], depth = 0): void {
    if (depth > 3 || out.length >= 12 || value == null) return;
    if (typeof value === 'string') {
        if (value.includes('github.com/') && value.includes('/pull/')) {
            out.push(value);
        }
        return;
    }
    if (Array.isArray(value)) {
        for (const item of value) {
            collectToolStrings(item, out, depth + 1);
            if (out.length >= 12) return;
        }
        return;
    }
    if (typeof value === 'object') {
        const record = value as Record<string, unknown>;
        for (const key of ['url', 'prUrl', 'output', 'stdout', 'text', 'summary', 'message', 'content', 'rawOutput']) {
            if (Object.prototype.hasOwnProperty.call(record, key)) {
                collectToolStrings(record[key], out, depth + 1);
                if (out.length >= 12) return;
            }
        }
    }
}

function findLatestInChunks(chunks: readonly string[]): ParsedGithubPrUrl | null {
    for (let i = chunks.length - 1; i >= 0; i--) {
        const found = extractGithubPrUrlsFromText(chunks[i]);
        if (found.length > 0) return found[found.length - 1];
    }
    return null;
}

function extractLatestPrFromMessage(message: Message): ParsedGithubPrUrl | null {
    if (message.kind === 'agent-text') {
        if (message.isThinking) return null;
        const found = extractGithubPrUrlsFromText(message.text);
        return found.length > 0 ? found[found.length - 1] : null;
    }
    if (message.kind === 'user-text') {
        const found = extractGithubPrUrlsFromText(message.text);
        return found.length > 0 ? found[found.length - 1] : null;
    }
    if (message.kind === 'tool-call') {
        const normalizedToolName = (message.tool.name || '').trim().toLowerCase();
        if (IGNORED_PR_SCAN_TOOL_NAMES.has(normalizedToolName)) {
            return null;
        }
        // Prefer tool result (e.g. `gh pr create` stdout) over tool input.
        const resultChunks: string[] = [];
        collectToolStrings(message.tool.result, resultChunks);
        const fromResult = findLatestInChunks(resultChunks);
        if (fromResult) return fromResult;

        const inputChunks: string[] = [];
        collectToolStrings(message.tool.input, inputChunks);
        const fromInput = findLatestInChunks(inputChunks);
        if (fromInput) return fromInput;

        if (Array.isArray(message.children) && message.children.length > 0) {
            for (let i = message.children.length - 1; i >= 0; i--) {
                const nested = extractLatestPrFromMessage(message.children[i]);
                if (nested) return nested;
            }
        }
    }
    return null;
}

/**
 * Find the most recent GitHub PR URL mentioned in loaded session messages.
 * Works regardless of whether `messages` is sorted newest-first (FlatList inverted store)
 * or oldest-first. Scans at most `maxMessagesToScan` newest messages.
 */
export function detectLatestPrFromMessages(
    messages: readonly Message[] | null | undefined,
    maxMessagesToScan = 40,
): ParsedGithubPrUrl | null {
    if (!messages || messages.length === 0) return null;
    const isNewestFirst = messages.length < 2
        || messages[0].createdAt >= messages[messages.length - 1].createdAt;
    const limit = Math.min(messages.length, Math.max(1, maxMessagesToScan));
    if (isNewestFirst) {
        for (let i = 0; i < limit; i++) {
            const found = extractLatestPrFromMessage(messages[i]);
            if (found) return found;
        }
        return null;
    }
    for (let i = messages.length - 1; i >= messages.length - limit; i--) {
        const found = extractLatestPrFromMessage(messages[i]);
        if (found) return found;
    }
    return null;
}

/**
 * Decide whether a detected GitHub PR URL should be offered as a 1-click Watch suggestion.
 * - Never suggests while another PR is actively watched.
 * - Never re-suggests a PR that is already merged/closed on the current session watch.
 * - Automatically suggests a NEW PR created in the same session after an older PR merged/closed.
 */
export function shouldSuggestPrWatch(
    detected: ParsedGithubPrUrl | null | undefined,
    activeWatch: PrWatchSnapshot | null | undefined,
    dismissedUrls?: ReadonlySet<string> | readonly string[] | null,
): ParsedGithubPrUrl | null {
    if (!detected) return null;
    if (dismissedUrls) {
        const targetLower = detected.canonicalUrl.toLowerCase();
        const isDismissed = Array.isArray(dismissedUrls)
            ? dismissedUrls.some(url => url.toLowerCase() === targetLower)
            : Array.from(dismissedUrls as ReadonlySet<string>).some(url => url.toLowerCase() === targetLower);
        if (isDismissed) return null;
    }
    if (activeWatch) {
        if (activeWatch.state !== 'merged' && activeWatch.state !== 'closed') {
            return null;
        }
        if (
            activeWatch.repo.toLowerCase() === detected.fullRepo.toLowerCase()
            && activeWatch.prNumber === detected.prNumber
        ) {
            return null;
        }
    }
    return detected;
}
