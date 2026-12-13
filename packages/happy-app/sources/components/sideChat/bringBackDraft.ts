import type { BringBackVariant, BringBackVariants } from './summarizeSideChat';

export type BringBackSnippet = {
    id: string;
    sourceSessionId: string;
    sourceTitle: string;
    sourceAgentLabel?: string;
    kind: 'summary' | 'single-reply';
    text: string;
    variant: BringBackVariant;
    variants: BringBackVariants;
    createdAt: number;
    revision: number;
};

export type NewBringBackSnippetInput = {
    sourceSessionId: string;
    sourceTitle: string;
    sourceAgentLabel?: string;
    kind: 'summary' | 'single-reply';
    variants: BringBackVariants;
    variant?: BringBackVariant;
};

export const EMPTY_BRING_BACK_SNIPPETS: readonly BringBackSnippet[] = Object.freeze([]);

function isVariants(value: unknown): value is BringBackVariants {
    if (!value || typeof value !== 'object') return false;
    const v = value as Partial<BringBackVariants>;
    return typeof v.balanced === 'string' && typeof v.compact === 'string' && typeof v.detailed === 'string';
}

export function isBringBackSnippet(value: unknown): value is BringBackSnippet {
    if (!value || typeof value !== 'object') return false;
    const s = value as Partial<BringBackSnippet>;
    return typeof s.id === 'string'
        && s.id.length > 0
        && typeof s.sourceSessionId === 'string'
        && typeof s.sourceTitle === 'string'
        && (s.kind === 'summary' || s.kind === 'single-reply')
        && typeof s.text === 'string'
        && (s.variant === 'balanced' || s.variant === 'compact' || s.variant === 'detailed')
        && isVariants(s.variants)
        && typeof s.createdAt === 'number'
        && Number.isFinite(s.createdAt)
        && typeof s.revision === 'number'
        && Number.isInteger(s.revision)
        && s.revision >= 0;
}

export function createBringBackDraftStore(deps: {
    read: (sessionId: string) => string | undefined;
    write: (sessionId: string, value: string) => void;
    writeDurable?: (sessionId: string, value: string) => Promise<void>;
    readRetired?: () => ReadonlyArray<{ id: string; revision: number }>;
    recordRetired?: (entries: ReadonlyArray<{ id: string; revision: number }>) => boolean | void;
    confirmRetired?: (entries: ReadonlyArray<{ id: string; revision: number }>) => void;
    clearRetired?: (ids: readonly string[]) => void;
    newId: () => string;
    now?: () => number;
    isCurrent?: () => boolean;
}) {
    const cache = new Map<string, readonly BringBackSnippet[]>();
    const listeners = new Set<() => void>();
    const now = deps.now ?? (() => Date.now());
    const guard = () => {
        if (deps.isCurrent && !deps.isCurrent()) throw new Error('Account runtime changed');
    };
    const notify = () => listeners.forEach(listener => listener());

    const filterRetired = (items: readonly BringBackSnippet[]): readonly BringBackSnippet[] => {
        const retired = deps.readRetired?.();
        if (!retired || retired.length === 0) return items;
        const retiredTokens = new Set(retired.map(entry => `${entry.id}:${entry.revision}`));
        const filtered = items.filter(item => !retiredTokens.has(`${item.id}:${item.revision}`));
        return filtered.length === items.length ? items : (filtered.length ? filtered : EMPTY_BRING_BACK_SNIPPETS);
    };

    const load = (sessionId: string): readonly BringBackSnippet[] => {
        if (deps.isCurrent && !deps.isCurrent()) return EMPTY_BRING_BACK_SNIPPETS;
        const cached = cache.get(sessionId);
        if (cached) {
            const cleaned = filterRetired(cached);
            if (cleaned !== cached) cache.set(sessionId, cleaned);
            return cleaned;
        }
        let parsed: readonly BringBackSnippet[] = EMPTY_BRING_BACK_SNIPPETS;
        try {
            const raw = deps.read(sessionId);
            const value = raw ? JSON.parse(raw) : [];
            if (Array.isArray(value)) {
                const valid = filterRetired(value.filter(isBringBackSnippet));
                parsed = valid.length ? valid : EMPTY_BRING_BACK_SNIPPETS;
            }
        } catch {
            parsed = EMPTY_BRING_BACK_SNIPPETS;
        }
        cache.set(sessionId, parsed);
        return parsed;
    };

    const save = (sessionId: string, items: readonly BringBackSnippet[]) => {
        guard();
        const next = items.length ? items : EMPTY_BRING_BACK_SNIPPETS;
        deps.write(sessionId, JSON.stringify(next));
        cache.set(sessionId, next);
        notify();
    };

    return {
        subscribe(listener: () => void): () => void {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
        getSnapshot(sessionId: string): readonly BringBackSnippet[] {
            return load(sessionId);
        },
        add(sessionId: string, input: NewBringBackSnippetInput): BringBackSnippet {
            guard();
            const variant: BringBackVariant = input.variant ?? 'balanced';
            const body = (input.variants[variant] || input.variants.balanced || input.variants.detailed || input.variants.compact || '').trim();
            if (!body) {
                throw new Error('Bring-back snippet body cannot be empty');
            }
            const snippet: BringBackSnippet = {
                id: deps.newId(),
                sourceSessionId: input.sourceSessionId,
                sourceTitle: input.sourceTitle.trim() || 'Side Chat',
                ...(input.sourceAgentLabel ? { sourceAgentLabel: input.sourceAgentLabel } : {}),
                kind: input.kind,
                text: body,
                variant,
                variants: {
                    balanced: input.variants.balanced.trim() || body,
                    compact: input.variants.compact.trim() || body,
                    detailed: input.variants.detailed.trim() || body,
                },
                createdAt: now(),
                revision: 0,
            };
            const next = [...load(sessionId), snippet];
            save(sessionId, next);
            return snippet;
        },
        updateText(sessionId: string, id: string, text: string, variant?: BringBackVariant): void {
            guard();
            const trimmed = text.trim();
            if (!trimmed) return;
            const list = load(sessionId);
            const index = list.findIndex(item => item.id === id);
            if (index < 0) return;
            const current = list[index];
            const nextVariant = variant ?? current.variant;
            if (current.text === trimmed && current.variant === nextVariant) return;
            const next = [...list];
            next[index] = {
                ...current,
                text: trimmed,
                variant: nextVariant,
                revision: current.revision + 1,
            };
            save(sessionId, next);
        },
        selectVariant(sessionId: string, id: string, variant: BringBackVariant): void {
            guard();
            const list = load(sessionId);
            const index = list.findIndex(item => item.id === id);
            if (index < 0) return;
            const current = list[index];
            const nextText = current.variants[variant]?.trim();
            if (!nextText) return;
            const next = [...list];
            next[index] = {
                ...current,
                variant,
                text: nextText,
                revision: current.revision + 1,
            };
            save(sessionId, next);
        },
        remove(sessionId: string, id: string): void {
            guard();
            save(sessionId, load(sessionId).filter(item => item.id !== id));
        },
        clearSubmitted(sessionId: string, submitted: readonly BringBackSnippet[]): void {
            guard();
            if (submitted.length === 0) return;
            const entries = submitted.map(item => ({ id: item.id, revision: item.revision }));
            const versions = new Map(submitted.map(item => [item.id, item.revision]));
            // Read current BEFORE recording retired receipts so load() does not
            // pre-filter submitted items and skip primary storage cleanup.
            const current = load(sessionId);
            const remaining = current.filter(item => versions.get(item.id) !== item.revision);
            const receiptDurable = deps.recordRetired?.(entries) !== false;
            if (remaining.length === current.length) return;
            // The message has already been accepted by the queue. Retire submitted
            // revisions in memory AND durable receipt even if primary persistence fails,
            // so neither a subsequent send nor a reload can resurrect the accepted pill (R2-P1-9).
            try {
                save(sessionId, remaining);
                // Only confirm/prune synchronous receipts when no async durable writer is used.
                if (!deps.writeDurable) {
                    deps.confirmRetired?.(entries);
                }
            } catch (error) {
                if (!deps.isCurrent || deps.isCurrent()) {
                    const next = remaining.length ? remaining : EMPTY_BRING_BACK_SNIPPETS;
                    cache.set(sessionId, next);
                    notify();
                }
                throw error;
            }
            if (!receiptDurable && deps.writeDurable) {
                throw new Error('Bring-back retirement receipt persistence failed');
            }
        },
        async clearSubmittedDurable(sessionId: string, submitted: readonly BringBackSnippet[]): Promise<void> {
            guard();
            if (submitted.length === 0) return;
            const entries = submitted.map(item => ({ id: item.id, revision: item.revision }));
            const versions = new Map(submitted.map(item => [item.id, item.revision]));
            const current = load(sessionId);
            const remaining = current.filter(item => versions.get(item.id) !== item.revision);
            const receiptDurable = deps.recordRetired?.(entries) !== false;
            const next = remaining.length ? remaining : EMPTY_BRING_BACK_SNIPPETS;
            if (remaining.length !== current.length) {
                cache.set(sessionId, next);
                notify();
            }
            try {
                if (deps.writeDurable) {
                    await deps.writeDurable(sessionId, JSON.stringify(next));
                } else {
                    deps.write(sessionId, JSON.stringify(next));
                }
                // Primary storage durably committed the cleaned list; prune confirmed receipts (R3-P1-8).
                deps.confirmRetired?.(entries);
            } catch (error) {
                if (!receiptDurable) {
                    throw new Error('Bring-back cleanup and retirement receipt persistence failed');
                }
                throw error;
            }
        },
        restore(sessionId: string, restored: readonly BringBackSnippet[]): void {
            guard();
            if (restored.length === 0) return;
            deps.clearRetired?.(restored.map(item => item.id));
            const current = load(sessionId);
            const currentIds = new Set(current.map(item => item.id));
            const merged = [...restored.filter(item => !currentIds.has(item.id)), ...current];
            save(sessionId, merged);
        },
    };
}

export function formatBringBackLiteralPrefix(
    snippets: readonly BringBackSnippet[] | undefined,
    intro: string,
): string | undefined {
    const valid = (snippets ?? []).filter(snippet => snippet.text.trim().length > 0);
    if (valid.length === 0) return undefined;
    const blocks = valid.map((snippet, index) => {
        const meta = snippet.sourceAgentLabel
            ? `${snippet.sourceTitle} (${snippet.sourceAgentLabel})`
            : snippet.sourceTitle;
        return `[${index + 1}] ${meta}\n${snippet.text.trim()}`;
    });
    return `${intro}\n\n${blocks.join('\n\n')}`;
}

export function formatBringBackDisplayPrefix(
    snippets: readonly BringBackSnippet[] | undefined,
): string | undefined {
    const valid = (snippets ?? []).filter(snippet => snippet.text.trim().length > 0);
    if (valid.length === 0) return undefined;
    return valid
        .map(snippet => `📎 ${snippet.sourceTitle}\n${snippet.text.trim()}`)
        .join('\n\n');
}

export function formatBringBackMessage(
    text: string,
    snippets: readonly BringBackSnippet[],
    intro: string,
): { text: string; displayText: string } {
    const literalPrefix = formatBringBackLiteralPrefix(snippets, intro);
    const displayPrefix = formatBringBackDisplayPrefix(snippets);
    if (!literalPrefix || !displayPrefix) {
        return { text, displayText: text };
    }
    const trimmed = text.trim();
    const modelText = trimmed ? `${literalPrefix}\n\n${trimmed}` : literalPrefix;
    const displayText = trimmed ? `${displayPrefix}\n\n${trimmed}` : displayPrefix;
    return { text: modelText, displayText };
}
