// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (values: Record<string, unknown>) => values.web ?? values.default },
}));
vi.mock('@/auth/accountRuntime', () => ({
    getActiveAccountKey: () => 'acct-test',
}));
vi.mock('react-native-unistyles', async () => {
    const { appThemes } = await import('@/themePacks');
    return { useUnistyles: () => ({ theme: appThemes.ginghamDark }) };
});
vi.mock('@/text', async () => {
    const { zhHans } = await import('@/text/translations/zh-Hans');
    return {
        t: (key: string, params?: unknown) => {
            const value = key.split('.').reduce((acc: any, part) => acc[part], zhHans);
            return typeof value === 'function' ? value(params) : value;
        },
    };
});
vi.mock('./bringBackRuntime', async () => {
    const { createBringBackDraftStore } = await import('./bringBackDraft');
    const { useCallback, useSyncExternalStore } = await import('react');
    let seq = 0;
    const store = createBringBackDraftStore({
        read: () => undefined,
        write: () => {},
        newId: () => `bb-test-${++seq}`,
    });
    return {
        bringBackDraftStore: store,
        useBringBackSnippets: (sessionId: string) =>
            useSyncExternalStore(store.subscribe, useCallback(() => store.getSnapshot(sessionId), [sessionId])),
        prepareBringBackMessage: () => ({ text: '', displayText: '', snippets: [], commit: () => {} }),
        restoreBringBackSnippets: () => {},
    };
});

import { BringBackComposer, guardDirtyBringBackEditor } from './BringBackComposer.web';
import { bringBackDraftStore } from './bringBackRuntime';

let root: Root;
let mount: HTMLDivElement;
let sessionSeq = 0;

beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    mount = document.createElement('div');
    document.body.append(mount);
    root = createRoot(mount);
});

afterEach(() => {
    act(() => root.unmount());
    mount.remove();
});

describe('BringBackComposer.web', () => {
    it('renders nothing (0 height) when there are no snippets', () => {
        const sessionId = `empty-${++sessionSeq}`;
        act(() => root.render(<BringBackComposer sessionId={sessionId} />));
        expect(mount.innerHTML).toBe('');
    });

    it('opens editable popover with theme tokens, supports variant switch, Escape focus return, and save', () => {
        const sessionId = `active-${++sessionSeq}`;
        bringBackDraftStore.add(sessionId, {
            sourceSessionId: 'side-1',
            sourceTitle: '摘要 · 排查卡顿',
            sourceAgentLabel: 'Codex',
            kind: 'summary',
            variants: {
                balanced: '• 默认平衡摘要',
                compact: '一句话精简版结论。',
                detailed: '附带技术细节与文件路径 fileIO.ts。',
            },
        });

        act(() => root.render(<BringBackComposer sessionId={sessionId} />));
        const editButton = document.querySelector('[data-testid=bring-back-pill-edit]') as HTMLButtonElement;
        expect(editButton).not.toBeNull();

        act(() => editButton.click());
        const dialog = document.querySelector('[data-testid=bring-back-editor]') as HTMLElement;
        expect(dialog).not.toBeNull();
        // Verifies non-default ginghamDark surface token rather than hardcoded white/black
        expect(getComputedStyle(dialog).backgroundColor).toBe('rgb(26, 35, 48)');

        act(() => (document.querySelector('[data-testid=bring-back-variant-compact]') as HTMLButtonElement).click());
        const textarea = document.querySelector('[data-testid=bring-back-textarea]') as HTMLTextAreaElement;
        expect(textarea.value).toBe('一句话精简版结论。');

        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '手工微调后的结论');
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        });
        act(() => (document.querySelector('[data-testid=bring-back-editor-save]') as HTMLButtonElement).click());
        expect(document.querySelector('[data-testid=bring-back-editor]')).toBeNull();
        expect(bringBackDraftStore.getSnapshot(sessionId)[0].text).toBe('手工微调后的结论');
        // Persists chosen variant together with customized text (R1-P2-6)
        expect(bringBackDraftStore.getSnapshot(sessionId)[0].variant).toBe('compact');
        expect(document.activeElement).toBe(editButton);

        // Re-open and verify Compact variant is still selected and clean Escape dismisses & restores focus
        act(() => editButton.click());
        expect(document.querySelector('[data-testid=bring-back-editor]')).not.toBeNull();
        expect((document.querySelector('[data-testid=bring-back-variant-compact]') as HTMLButtonElement).getAttribute('aria-pressed')).toBe('true');

        // Escape during IME composition must NOT close the editor (R1-P1-11)
        act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })));
        expect(document.querySelector('[data-testid=bring-back-editor]')).not.toBeNull();

        act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        expect(document.querySelector('[data-testid=bring-back-editor]')).toBeNull();
        expect(document.activeElement).toBe(editButton);

        // Dirty edit + outside click, pill trigger click, remove click, AND external send guard are ALL blocked until explicit Save/Discard (R1-P1-11, R2-P1-7)
        act(() => editButton.click());
        const dirtyTextarea = document.querySelector('[data-testid=bring-back-textarea]') as HTMLTextAreaElement;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(dirtyTextarea, '尚未保存的新改法');
            dirtyTextarea.dispatchEvent(new Event('input', { bubbles: true }));
        });
        // External composer Send check returns true and opens guard
        let blocked = false;
        act(() => { blocked = guardDirtyBringBackEditor(sessionId); });
        expect(blocked).toBe(true);
        expect(document.querySelector('[data-testid=bring-back-dirty-guard]')).not.toBeNull();

        // Clicking the pill trigger or remove button while dirty must NOT silently dismiss or delete
        act(() => editButton.click());
        expect(document.querySelector('[data-testid=bring-back-editor]')).not.toBeNull();
        act(() => (document.querySelector('[data-testid=bring-back-remove]') as HTMLButtonElement).click());
        expect(bringBackDraftStore.getSnapshot(sessionId)).toHaveLength(1);
        expect(document.querySelector('[data-testid=bring-back-editor]')).not.toBeNull();

        act(() => (document.querySelector('[data-testid=bring-back-dirty-save]') as HTMLButtonElement).click());
        expect(document.querySelector('[data-testid=bring-back-editor]')).toBeNull();
        expect(bringBackDraftStore.getSnapshot(sessionId)[0].text).toBe('尚未保存的新改法');
        expect(guardDirtyBringBackEditor(sessionId)).toBe(false);

        // Remove pill -> renders null again
        act(() => (document.querySelector('[data-testid=bring-back-remove]') as HTMLButtonElement).click());
        expect(mount.innerHTML).toBe('');
    });

    it('preserves dirty edits across route/tab unmount and guards Send on remount (R3-P1-9)', () => {
        const sessionId = `parent-bb-${++sessionSeq}`;
        bringBackDraftStore.add(sessionId, {
            sourceSessionId: 'side-unmount',
            sourceTitle: '摘要 · 跨页编辑',
            kind: 'summary',
            variants: { balanced: '原始内容', compact: '短版', detailed: '详细' },
        });

        act(() => root.render(<BringBackComposer sessionId={sessionId} />));
        act(() => (document.querySelector('[data-testid=bring-back-pill-edit]') as HTMLButtonElement).click());
        const ta = document.querySelector('[data-testid=bring-back-textarea]') as HTMLTextAreaElement;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, '跨路由保留的草稿修改');
            ta.dispatchEvent(new Event('input', { bubbles: true }));
        });

        // Simulate route/tab unmount and remount
        act(() => root.unmount());
        root = createRoot(mount);
        act(() => root.render(<BringBackComposer sessionId={sessionId} />));

        // Pill shows unsaved indicator and guardDirtyBringBackEditor blocks Send + reopens editor with preserved text
        expect(document.querySelector('[data-testid=bring-back-unsaved-dot]')).not.toBeNull();
        let blocked = false;
        act(() => { blocked = guardDirtyBringBackEditor(sessionId); });
        expect(blocked).toBe(true);
        const restoredTextarea = document.querySelector('[data-testid=bring-back-textarea]') as HTMLTextAreaElement;
        expect(restoredTextarea).not.toBeNull();
        expect(restoredTextarea.value).toBe('跨路由保留的草稿修改');
        expect(document.querySelector('[data-testid=bring-back-dirty-guard]')).not.toBeNull();

        // Explicit discard clears preserved draft and unlocks Send
        act(() => (document.querySelector('[data-testid=bring-back-dirty-discard]') as HTMLButtonElement).click());
        expect(document.querySelector('[data-testid=bring-back-unsaved-dot]')).toBeNull();
        expect(guardDirtyBringBackEditor(sessionId)).toBe(false);
    });
});
