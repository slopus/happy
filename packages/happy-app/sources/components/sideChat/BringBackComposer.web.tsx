import * as React from 'react';
import { createPortal } from 'react-dom';
import { useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { getActiveAccountKey } from '@/auth/accountRuntime';
import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import {
    bringBackDraftStore,
    prepareBringBackMessage,
    restoreBringBackSnippets,
    useBringBackSnippets,
} from './bringBackRuntime';
import type { BringBackSnippet } from './bringBackDraft';
import type { BringBackVariant } from './summarizeSideChat';
import type { BringBackComposerProps } from './BringBackComposer';
export { prepareBringBackMessage, restoreBringBackSnippets, useBringBackSnippets };

type UnsavedEditDraft = {
    text: string;
    variant: BringBackVariant;
};

let unsavedAccountKey: string | null = null;
const unsavedEdits = new Map<string, UnsavedEditDraft>();
const unsavedListeners = new Set<() => void>();

function ensureUnsavedAccountScope() {
    const key = getActiveAccountKey();
    if (unsavedAccountKey !== key) {
        unsavedAccountKey = key;
        unsavedEdits.clear();
    }
}

function unsavedEditKey(sessionId: string, snippetId: string): string {
    return `${sessionId}::${snippetId}`;
}

function getUnsavedEdit(sessionId: string, snippetId: string): UnsavedEditDraft | undefined {
    ensureUnsavedAccountScope();
    return unsavedEdits.get(unsavedEditKey(sessionId, snippetId));
}

function setUnsavedEdit(sessionId: string, snippetId: string, draft: UnsavedEditDraft | null): void {
    ensureUnsavedAccountScope();
    const key = unsavedEditKey(sessionId, snippetId);
    if (!draft) {
        if (!unsavedEdits.delete(key)) return;
    } else {
        const existing = unsavedEdits.get(key);
        if (existing && existing.text === draft.text && existing.variant === draft.variant) return;
        unsavedEdits.set(key, draft);
    }
    unsavedListeners.forEach(listener => listener());
}

function findUnsavedSnippetForSession(sessionId: string, snippets: readonly BringBackSnippet[]): BringBackSnippet | undefined {
    ensureUnsavedAccountScope();
    return snippets.find(snippet => unsavedEdits.has(unsavedEditKey(sessionId, snippet.id)));
}

/**
 * Coordinates dirty bring-back editor guards across external composer submissions
 * and all pill trigger/remove exit paths — including preserved edits surviving unmount (R2-P1-7, R3-P1-9).
 */
const dirtyEditorGuards = new Map<string, () => boolean>();
const dirtyReopenHandlers = new Map<string, (snippetId: string) => boolean>();

export function guardDirtyBringBackEditor(sessionId: string): boolean {
    if (dirtyEditorGuards.get(sessionId)?.() === true) return true;
    const snippets = bringBackDraftStore.getSnapshot(sessionId);
    const unsaved = findUnsavedSnippetForSession(sessionId, snippets);
    if (!unsaved) return false;
    dirtyReopenHandlers.get(sessionId)?.(unsaved.id);
    return true;
}

function BringBackEditorPopover({
    sessionId,
    snippet,
    anchorEl,
    initialDirtyPrompt = null,
    onClose,
}: {
    sessionId: string;
    snippet: BringBackSnippet;
    anchorEl: HTMLElement;
    initialDirtyPrompt?: 'keyboard' | 'pointer' | null;
    onClose: (restoreFocus: boolean) => void;
}) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const popoverRef = React.useRef<HTMLDivElement>(null);
    const textareaRef = React.useRef<HTMLTextAreaElement>(null);
    const composingRef = React.useRef(false);
    const persistedDraft = React.useMemo(() => getUnsavedEdit(sessionId, snippet.id), [sessionId, snippet.id]);
    const [text, setText] = React.useState(persistedDraft?.text ?? snippet.text);
    const [variant, setVariant] = React.useState<BringBackVariant>(persistedDraft?.variant ?? snippet.variant);
    const [dirtyPrompt, setDirtyPrompt] = React.useState<'keyboard' | 'pointer' | null>(initialDirtyPrompt);
    const [position, setPosition] = React.useState<{ left: number; top: number }>({ left: 16, top: 16 });

    const isDirty = text.trim() !== snippet.text.trim() || variant !== snippet.variant;
    const dirtyRef = React.useRef(isDirty);
    dirtyRef.current = isDirty;

    // Persist unsaved edits outside component state so route/tab unmount never drops them (R3-P1-9).
    React.useLayoutEffect(() => {
        if (isDirty) {
            setUnsavedEdit(sessionId, snippet.id, { text, variant });
        } else {
            setUnsavedEdit(sessionId, snippet.id, null);
        }
    }, [isDirty, sessionId, snippet.id, text, variant]);

    React.useEffect(() => {
        const checkDirty = () => {
            if (!dirtyRef.current) return false;
            setDirtyPrompt('pointer');
            return true;
        };
        dirtyEditorGuards.set(sessionId, checkDirty);
        return () => {
            if (dirtyEditorGuards.get(sessionId) === checkDirty) {
                dirtyEditorGuards.delete(sessionId);
            }
        };
    }, [sessionId]);

    React.useEffect(() => {
        textareaRef.current?.focus({ preventScroll: true });
    }, []);

    React.useEffect(() => {
        if (!isDirty && dirtyPrompt) setDirtyPrompt(null);
    }, [dirtyPrompt, isDirty]);

    React.useLayoutEffect(() => {
        let frame: number | undefined;
        const updatePosition = () => {
            const panel = popoverRef.current;
            if (!panel || !anchorEl.isConnected) {
                onClose(false);
                return;
            }
            const rect = anchorEl.getBoundingClientRect();
            const panelRect = panel.getBoundingClientRect();
            const margin = 12;
            const maxLeft = Math.max(margin, window.innerWidth - panelRect.width - margin);
            const left = Math.max(margin, Math.min(rect.left, maxLeft));
            const aboveTop = rect.top - panelRect.height - 8;
            const belowTop = rect.bottom + 8;
            const top = aboveTop >= margin
                ? aboveTop
                : Math.min(belowTop, Math.max(margin, window.innerHeight - panelRect.height - margin));
            setPosition({ left, top });
        };
        const schedule = () => {
            if (frame === undefined) {
                frame = requestAnimationFrame(() => {
                    frame = undefined;
                    updatePosition();
                });
            }
        };
        updatePosition();
        window.addEventListener('resize', schedule);
        window.addEventListener('scroll', schedule, true);
        return () => {
            if (frame !== undefined) cancelAnimationFrame(frame);
            window.removeEventListener('resize', schedule);
            window.removeEventListener('scroll', schedule, true);
        };
    }, [anchorEl, dirtyPrompt, onClose]);

    useWebPopoverDismiss({
        enabled: true,
        isInside: (target) =>
            Boolean(popoverRef.current?.contains(target) || anchorEl.contains(target)),
        onDismiss: () => {
            // Never silently drop dirty edits on outside click (e.g. clicking Send);
            // ask the user to explicitly Save or Discard.
            if (dirtyRef.current) {
                setDirtyPrompt('pointer');
                return;
            }
            onClose(false);
        },
    });

    React.useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.isComposing || composingRef.current || event.keyCode === 229) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                if (dirtyRef.current) {
                    setDirtyPrompt('keyboard');
                    return;
                }
                onClose(true);
            }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [onClose]);

    const applyVariant = (nextVariant: BringBackVariant) => {
        setVariant(nextVariant);
        setText(snippet.variants[nextVariant]);
    };

    const handleSave = (restoreFocus: boolean) => {
        const trimmed = text.trim();
        setUnsavedEdit(sessionId, snippet.id, null);
        if (!trimmed) {
            bringBackDraftStore.remove(sessionId, snippet.id);
            onClose(restoreFocus);
            return;
        }
        bringBackDraftStore.updateText(sessionId, snippet.id, trimmed, variant);
        onClose(restoreFocus);
    };

    const handleRemove = () => {
        setUnsavedEdit(sessionId, snippet.id, null);
        bringBackDraftStore.remove(sessionId, snippet.id);
        onClose(true);
    };

    return createPortal(
        <div
            ref={popoverRef}
            role="dialog"
            aria-label={snippet.sourceTitle}
            data-testid="bring-back-editor"
            style={{
                position: 'fixed',
                left: position.left,
                top: position.top,
                zIndex: 10010,
                width: 'min(440px, calc(100vw - 24px))',
                boxSizing: 'border-box',
                background: c.surface,
                color: c.text,
                border: `1px solid ${c.divider}`,
                borderRadius: 14,
                padding: 14,
                boxShadow: `0 10px 32px ${c.shadow.color}`,
                fontFamily: 'inherit',
                fontSize: 13,
            }}
        >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <span style={{ fontWeight: 600, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {snippet.sourceTitle}
                </span>
                {snippet.sourceAgentLabel && (
                    <span style={{ fontSize: 11, color: c.textSecondary, background: c.surfaceHigh, borderRadius: 999, padding: '2px 8px', flexShrink: 0 }}>
                        {snippet.sourceAgentLabel}
                    </span>
                )}
                <button
                    type="button"
                    aria-label={t('common.cancel')}
                    onClick={() => {
                        if (isDirty) setDirtyPrompt('keyboard');
                        else onClose(true);
                    }}
                    style={{
                        border: 0,
                        background: 'transparent',
                        color: c.textSecondary,
                        cursor: 'pointer',
                        padding: '2px 6px',
                        borderRadius: 6,
                        font: 'inherit',
                        fontSize: 14,
                    }}
                >
                    ×
                </button>
            </div>
            <div style={{ fontSize: 12, color: c.textSecondary, marginBottom: 8, lineHeight: 1.5 }}>
                {t('sideChat.bringBackEditHint')}
            </div>
            <textarea
                ref={textareaRef}
                data-testid="bring-back-textarea"
                aria-label={snippet.sourceTitle}
                value={text}
                onCompositionStart={() => { composingRef.current = true; }}
                onCompositionEnd={() => { composingRef.current = false; }}
                onChange={event => setText(event.target.value)}
                onKeyDown={event => {
                    event.stopPropagation();
                    if (event.nativeEvent.isComposing || composingRef.current || event.keyCode === 229) return;
                    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                        event.preventDefault();
                        handleSave(true);
                    }
                }}
                style={{
                    width: '100%',
                    minHeight: 108,
                    maxHeight: 240,
                    boxSizing: 'border-box',
                    resize: 'vertical',
                    borderRadius: 10,
                    border: `1px solid ${c.divider}`,
                    background: c.surfaceHigh,
                    color: c.text,
                    font: 'inherit',
                    fontSize: 13,
                    lineHeight: 1.6,
                    padding: '9px 11px',
                    outlineColor: c.accent,
                }}
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                <button
                    type="button"
                    data-testid="bring-back-variant-compact"
                    aria-pressed={variant === 'compact'}
                    onClick={() => applyVariant('compact')}
                    style={{
                        border: `1px solid ${variant === 'compact' ? c.accent : c.divider}`,
                        background: variant === 'compact' ? c.surfaceSelected : c.surfaceHigh,
                        color: variant === 'compact' ? c.accent : c.textSecondary,
                        borderRadius: 999,
                        padding: '4px 10px',
                        font: 'inherit',
                        fontSize: 12,
                        cursor: 'pointer',
                    }}
                >
                    {t('sideChat.bringBackCompact')}
                </button>
                <button
                    type="button"
                    data-testid="bring-back-variant-detailed"
                    aria-pressed={variant === 'detailed'}
                    onClick={() => applyVariant('detailed')}
                    style={{
                        border: `1px solid ${variant === 'detailed' ? c.accent : c.divider}`,
                        background: variant === 'detailed' ? c.surfaceSelected : c.surfaceHigh,
                        color: variant === 'detailed' ? c.accent : c.textSecondary,
                        borderRadius: 999,
                        padding: '4px 10px',
                        font: 'inherit',
                        fontSize: 12,
                        cursor: 'pointer',
                    }}
                >
                    {t('sideChat.bringBackDetailed')}
                </button>
            </div>
            {dirtyPrompt && (
                <div
                    data-testid="bring-back-dirty-guard"
                    role="alert"
                    style={{
                        marginTop: 10,
                        padding: '8px 10px',
                        borderRadius: 10,
                        border: `1px solid ${c.accent}`,
                        background: c.surfaceSelected,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 12,
                    }}
                >
                    <span style={{ flex: 1, color: c.text }}>{t('sideChat.unsavedChanges')}</span>
                    <button
                        type="button"
                        data-testid="bring-back-dirty-discard"
                        onClick={() => {
                            setUnsavedEdit(sessionId, snippet.id, null);
                            onClose(dirtyPrompt === 'keyboard');
                        }}
                        style={{
                            border: 0,
                            background: 'transparent',
                            color: c.textDestructive,
                            cursor: 'pointer',
                            font: 'inherit',
                            fontSize: 12,
                            padding: '4px 6px',
                        }}
                    >
                        {t('sideChat.discardChanges')}
                    </button>
                    <button
                        type="button"
                        data-testid="bring-back-dirty-save"
                        onClick={() => handleSave(dirtyPrompt === 'keyboard')}
                        style={{
                            border: 0,
                            background: c.button.primary.background,
                            color: c.button.primary.tint,
                            borderRadius: 6,
                            cursor: 'pointer',
                            font: 'inherit',
                            fontSize: 12,
                            fontWeight: 600,
                            padding: '4px 10px',
                        }}
                    >
                        {t('common.save')}
                    </button>
                </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, paddingTop: 10, borderTop: `1px solid ${c.divider}` }}>
                <button
                    type="button"
                    data-testid="bring-back-editor-remove"
                    onClick={handleRemove}
                    style={{
                        border: 0,
                        background: 'transparent',
                        color: c.textDestructive,
                        borderRadius: 8,
                        padding: '6px 10px',
                        font: 'inherit',
                        fontSize: 12,
                        cursor: 'pointer',
                    }}
                >
                    {t('common.delete')}
                </button>
                <span style={{ flex: 1 }} />
                <button
                    type="button"
                    onClick={() => {
                        if (isDirty) setDirtyPrompt('keyboard');
                        else onClose(true);
                    }}
                    style={{
                        border: 0,
                        background: 'transparent',
                        color: c.textSecondary,
                        borderRadius: 8,
                        padding: '6px 10px',
                        font: 'inherit',
                        fontSize: 12,
                        cursor: 'pointer',
                    }}
                >
                    {t('common.cancel')}
                </button>
                <button
                    type="button"
                    data-testid="bring-back-editor-save"
                    onClick={() => handleSave(true)}
                    style={{
                        border: 0,
                        background: c.button.primary.background,
                        color: c.button.primary.tint,
                        borderRadius: 8,
                        padding: '6px 12px',
                        font: 'inherit',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer',
                    }}
                >
                    {t('common.save')}
                </button>
            </div>
        </div>,
        document.body,
    );
}

export function BringBackComposer({ sessionId }: BringBackComposerProps) {
    const snippets = useBringBackSnippets(sessionId);
    const { theme } = useUnistyles();
    const c = theme.colors;
    const [editing, setEditing] = React.useState<{ id: string; anchor: HTMLElement; prompt?: 'pointer' } | null>(null);
    const pillButtonRefs = React.useRef(new Map<string, HTMLButtonElement>());
    const [, bumpUnsaved] = React.useReducer(v => v + 1, 0);

    React.useEffect(() => {
        unsavedListeners.add(bumpUnsaved);
        return () => { unsavedListeners.delete(bumpUnsaved); };
    }, []);

    React.useEffect(() => {
        const reopen = (snippetId: string): boolean => {
            const anchor = pillButtonRefs.current.get(snippetId);
            if (!anchor) return false;
            setEditing({ id: snippetId, anchor, prompt: 'pointer' });
            return true;
        };
        dirtyReopenHandlers.set(sessionId, reopen);
        return () => {
            if (dirtyReopenHandlers.get(sessionId) === reopen) {
                dirtyReopenHandlers.delete(sessionId);
            }
        };
    }, [sessionId]);

    React.useEffect(() => {
        setEditing(null);
    }, [sessionId]);

    // Prune unsaved drafts for snippets that have already been removed/submitted.
    React.useEffect(() => {
        ensureUnsavedAccountScope();
        const activeIds = new Set(snippets.map(s => s.id));
        const prefix = `${sessionId}::`;
        for (const key of [...unsavedEdits.keys()]) {
            if (key.startsWith(prefix) && !activeIds.has(key.slice(prefix.length))) {
                unsavedEdits.delete(key);
            }
        }
    }, [sessionId, snippets]);

    const activeSnippet = editing ? snippets.find(item => item.id === editing.id) ?? null : null;

    const closeEditor = React.useCallback((restoreFocus: boolean) => {
        const target = editing?.anchor;
        setEditing(null);
        if (restoreFocus && target?.isConnected) {
            target.focus({ preventScroll: true });
        }
    }, [editing]);

    if (snippets.length === 0) return null;

    return (
        <div
            data-testid="bring-back-composer"
            style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 6,
                padding: '10px 14px 0',
                color: c.text,
            }}
        >
            <span style={{ fontSize: 11, color: c.textSecondary, flexShrink: 0 }}>
                {t('sideChat.bringBackLabel')}
            </span>
            {snippets.map(snippet => {
                const isOpen = editing?.id === snippet.id;
                const hasUnsaved = Boolean(getUnsavedEdit(sessionId, snippet.id));
                return (
                    <span
                        key={snippet.id}
                        data-testid="bring-back-pill"
                        data-snippet-id={snippet.id}
                        data-unsaved={hasUnsaved ? 'true' : undefined}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            maxWidth: '100%',
                            borderRadius: 999,
                            border: `1px solid ${isOpen || hasUnsaved ? c.accent : c.divider}`,
                            background: isOpen ? c.surfaceSelected : c.surfaceHigh,
                            color: c.text,
                            fontSize: 12,
                            overflow: 'hidden',
                        }}
                    >
                        <button
                            ref={el => {
                                if (el) pillButtonRefs.current.set(snippet.id, el);
                                else pillButtonRefs.current.delete(snippet.id);
                            }}
                            type="button"
                            data-testid="bring-back-pill-edit"
                            aria-expanded={isOpen}
                            title={snippet.text}
                            onClick={event => {
                                if (editing && editing.id !== snippet.id && guardDirtyBringBackEditor(sessionId)) return;
                                if (editing && editing.id === snippet.id && guardDirtyBringBackEditor(sessionId)) return;
                                if (isOpen) setEditing(null);
                                else setEditing({ id: snippet.id, anchor: event.currentTarget });
                            }}
                            style={{
                                border: 0,
                                background: 'transparent',
                                color: 'inherit',
                                padding: '5px 8px 5px 10px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                cursor: 'pointer',
                                font: 'inherit',
                                maxWidth: 260,
                                minWidth: 0,
                            }}
                        >
                            <span aria-hidden="true">📎</span>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {snippet.sourceTitle}
                            </span>
                            {hasUnsaved && (
                                <span
                                    aria-hidden="true"
                                    data-testid="bring-back-unsaved-dot"
                                    style={{
                                        width: 6,
                                        height: 6,
                                        borderRadius: 999,
                                        background: c.accent,
                                        flexShrink: 0,
                                    }}
                                />
                            )}
                            <span aria-hidden="true" style={{ color: c.textSecondary, fontSize: 11 }}>✎</span>
                        </button>
                        <button
                            type="button"
                            data-testid="bring-back-remove"
                            aria-label={t('common.delete')}
                            onClick={() => {
                                if (guardDirtyBringBackEditor(sessionId)) return;
                                if (isOpen) setEditing(null);
                                setUnsavedEdit(sessionId, snippet.id, null);
                                bringBackDraftStore.remove(sessionId, snippet.id);
                            }}
                            style={{
                                border: 0,
                                borderLeft: `1px solid ${c.divider}`,
                                background: 'transparent',
                                color: c.textSecondary,
                                padding: '5px 8px',
                                cursor: 'pointer',
                                font: 'inherit',
                                lineHeight: 1,
                            }}
                        >
                            ×
                        </button>
                    </span>
                );
            })}
            {activeSnippet && editing && (
                <BringBackEditorPopover
                    key={activeSnippet.id}
                    sessionId={sessionId}
                    snippet={activeSnippet}
                    anchorEl={editing.anchor}
                    initialDirtyPrompt={editing.prompt ?? null}
                    onClose={closeEditor}
                />
            )}
        </div>
    );
}
