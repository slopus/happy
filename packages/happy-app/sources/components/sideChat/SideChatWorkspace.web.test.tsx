// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@/sync/storageTypes';

const mocks = vi.hoisted(() => ({
    accountKey: 'acct-test',
    sessions: {} as Record<string, Session>,
    sessionMessages: {} as Record<string, { messages: any[]; isLoaded?: boolean; hasMoreNewer?: boolean; isAtLatest?: boolean }>,
    discussionModes: {} as Record<string, boolean>,
    stagedMessages: [] as Array<{ id: string }>,
    materializeSideChatSession: vi.fn(),
    reconcileSideChatTargetPermissionPolicy: vi.fn(),
    promoteSideChatSession: vi.fn(),
    archiveSideChatSession: vi.fn(),
    stageSessionMessage: vi.fn(),
    bringBackAdd: vi.fn(),
    updateSessionDraft: vi.fn(),
    jumpToLatestMessages: vi.fn(),
    ensureMessagesLoaded: vi.fn(),
    refreshSessions: vi.fn(),
    flushDeviceStorageWrites: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
    flushSessionDraftsStorage: vi.fn<() => Promise<void>>(async () => {}),
    flushPersistedSideChatDrafts: vi.fn(async (_parentRootId?: string) => {}),
    firstTurnReceipts: new Map<string, any>(),
    recordSideChatFirstTurnReceipt: vi.fn(async (receipt: any) => {
        const id = typeof receipt === 'string' ? receipt : receipt.submissionId;
        mocks.firstTurnReceipts.set(id, typeof receipt === 'string' ? null : receipt);
    }),
    retireSideChatFirstTurnReceipt: vi.fn(async (id: string) => {
        mocks.firstTurnReceipts.delete(id);
    }),
    hasPendingOutboxLocalId: vi.fn<(...args: unknown[]) => boolean>(() => false),
    pickImages: vi.fn(async () => []),
    pickAttachment: vi.fn(),
    modalAlert: vi.fn(),
    modalConfirm: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
    lastComposerProps: null as any,
    codexAccounts: {
        loading: false,
        error: null as string | null,
        bindings: [{ machineId: 'm-1', profileId: 'codex-prof-1' as string | null }],
        profiles: [] as unknown[],
        reload: vi.fn(async () => true),
    },
}));

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (values: Record<string, unknown>) => values.web ?? values.default },
}));
vi.mock('@/persistence/deviceStorage', () => {
    const stores = new Map<string, Map<string, string>>();
    class MockMMKV {
        private data: Map<string, string>;
        constructor(options?: { id?: string }) {
            const id = options?.id ?? 'default';
            let map = stores.get(id);
            if (!map) { map = new Map(); stores.set(id, map); }
            this.data = map;
        }
        getString(key: string) { return this.data.get(key); }
        set(key: string, value: string) { this.data.set(key, value); }
        delete(key: string) { this.data.delete(key); }
    }
    return {
        MMKV: MockMMKV,
        flushDeviceStorageWrites: (...args: unknown[]) => mocks.flushDeviceStorageWrites(...args),
        flushDeviceStorageKey: (...args: unknown[]) => mocks.flushDeviceStorageWrites(...args),
        writeDeviceStorage: async (store: MockMMKV, key: string, value: string) => {
            store.set(key, value);
            await mocks.flushDeviceStorageWrites(store);
        },
    };
});
vi.mock('@/sync/persistence', () => ({
    flushSessionDraftsStorage: () => mocks.flushSessionDraftsStorage(),
}));
vi.mock('react-native-unistyles', async () => {
    const { appThemes } = await import('@/themePacks');
    return { useUnistyles: () => ({ theme: appThemes.ginghamDark }) };
});
vi.mock('@/auth/accountRuntime', () => ({
    getActiveAccountKey: () => mocks.accountKey,
    accountRuntimeCurrent: () => true,
    accountStorageId: () => 'test-storage',
}));
vi.mock('@/text', async () => {
    const { zhHans } = await import('@/text/translations/zh-Hans');
    return {
        t: (key: string, params?: unknown) => {
            const value = key.split('.').reduce((acc: any, part) => acc[part], zhHans);
            return typeof value === 'function' ? value(params) : value;
        },
    };
});
vi.mock('@/sync/storage', () => ({
    storage: {
        getState: () => ({
            sessions: mocks.sessions,
            sessionMessages: mocks.sessionMessages,
            settings: {},
            localSettings: { sessionDiscussionModes: mocks.discussionModes },
            updateSessionDraft: mocks.updateSessionDraft,
        }),
    },
    useAllSessions: () => Object.values(mocks.sessions),
    useLocalSetting: (key: string) => key === 'sessionDiscussionModes' ? mocks.discussionModes : {},
    useMachine: () => ({
        id: 'm-1',
        active: true,
        metadata: {
            cliAvailability: {
                claude: true,
                codex: true,
                antigravity: true,
                opencode: true,
            },
        },
    }),
    useSetting: (key: string) => key === 'agentDefaultOverrides' ? {} : ({ 'm-1': ['claude', 'codex', 'antigravity', 'opencode'] }),
}));
vi.mock('@/sync/sync', () => ({
    sync: {
        jumpToLatestMessages: (...args: unknown[]) => mocks.jumpToLatestMessages(...args),
        ensureMessagesLoaded: (...args: unknown[]) => mocks.ensureMessagesLoaded(...args),
        refreshSessions: (...args: unknown[]) => mocks.refreshSessions(...args),
        hasPendingOutboxMessagesForSession: () => false,
        hasPendingOutboxLocalId: (...args: unknown[]) => mocks.hasPendingOutboxLocalId(...args),
    },
}));
vi.mock('@/hooks/useCodexAccounts', () => ({
    useCodexAccounts: () => mocks.codexAccounts,
}));
vi.mock('@/hooks/useCodexModelCatalog', () => ({
    useCodexModelCatalog: () => ({ catalog: null, loading: false, error: false, fresh: false, refresh: vi.fn() }),
}));
vi.mock('@/hooks/useClaudeModelCatalog', () => ({
    useClaudeModelCatalog: () => ({ catalog: null, loading: false, error: false, refresh: vi.fn() }),
}));
vi.mock('@/hooks/useAntigravityModelCatalog', () => ({
    useAntigravityModelCatalog: () => ({ catalog: null, loading: false, error: false, refresh: vi.fn(), ensureFresh: vi.fn() }),
}));
vi.mock('@/hooks/useMagpieModelCatalog', () => ({
    useMagpieModelCatalog: () => ({ catalog: null, loading: false, refresh: vi.fn() }),
}));
vi.mock('@/modal', () => ({
    Modal: {
        alert: (...args: unknown[]) => mocks.modalAlert(...args),
        confirm: (...args: unknown[]) => mocks.modalConfirm(...args),
    },
}));
vi.mock('@/hooks/useImagePicker', () => ({
    useImagePicker: (options?: { selection?: { images: any[]; setImages: (u: any) => void } }) => {
        const images = options?.selection?.images ?? [];
        const setImages = options?.selection?.setImages ?? (() => {});
        return {
            selectedImages: images,
            pickImages: mocks.pickImages,
            pickMedia: vi.fn(async () => {}),
            pickPdf: vi.fn(async () => {}),
            pickAttachment: mocks.pickAttachment,
            removeImage: (id: string) => setImages((prev: any[]) => prev.filter((item) => item.id !== id)),
            clearImages: () => setImages([]),
            addImages: (next: any[]) => setImages((prev: any[]) => [...prev, ...next]),
            prepareAddImages: () => (next: any[]) => setImages((prev: any[]) => [...prev, ...next]),
        };
    },
}));
vi.mock('@/components/DesktopReadingWidth', async () => {
    const ReactModule = await import('react');
    return {
        DesktopReadingWidthContext: ReactModule.createContext(720),
    };
});
vi.mock('@/components/MessageComposer', async () => {
    const ReactModule = await import('react');
    const MessageComposer = ReactModule.forwardRef((props: any, ref: any) => {
        const [text, setText] = ReactModule.useState<string>(props.initialValue ?? '');
        const textRef = ReactModule.useRef(text);
        textRef.current = text;
        ReactModule.useImperativeHandle(ref, () => ({
            getText: () => textRef.current,
            setTextAndSelection: (next: string) => {
                textRef.current = next;
                setText(next);
            },
            focus: () => {},
            blur: () => {},
        }), []);
        mocks.lastComposerProps = props;
        const hasImages = (props.selectedImages?.length ?? 0) > 0;
        const canSend = !props.isSending && !props.isSendDisabled && (text.trim().length > 0 || hasImages || Boolean(props.hasContext));
        const modeSelector = props.modeSelector;
        return (
            <div
                data-testid="composer-input-panel"
                data-mode={props.mode}
                data-disable-context-picker={String(Boolean(props.disableContextPicker))}
                data-image-attachments-only={String(Boolean(props.imageAttachmentsOnly))}
                data-has-on-pick-images={String(Boolean(props.onPickImages))}
                data-has-on-add-images={String(Boolean(props.onAddImages))}
                data-selected-images-count={String(props.selectedImages?.length ?? 0)}
                data-horizontal-padding={props.horizontalPadding === undefined ? '' : String(props.horizontalPadding)}
                data-compact={props.compact === undefined ? '' : String(props.compact)}
                data-max-input-height={props.maxInputHeight === undefined ? '' : String(props.maxInputHeight)}
                data-max-context-height={props.maxContextHeight === undefined ? '' : String(props.maxContextHeight)}
            >
                <div data-testid="composer-context-slot">{props.contextContent}</div>
                <textarea
                    data-testid="session-message-input"
                    value={text}
                    placeholder={props.placeholder}
                    disabled={Boolean(props.isSending)}
                    onChange={(event) => {
                        const next = event.target.value;
                        textRef.current = next;
                        setText(next);
                        props.onChangeText?.(next);
                    }}
                />
                {modeSelector && (
                    <div data-testid="session-composer-mode-selector" data-online={String(Boolean(modeSelector.online))}>
                        <button
                            type="button"
                            data-testid="session-composer-mode-trigger"
                            disabled={!modeSelector.online}
                        >
                            {modeSelector.agentSwitcher?.current} · {modeSelector.model?.name}
                        </button>
                        {(modeSelector.agentSwitcher?.options ?? []).map((opt: { key: string; label: string }) => (
                            <button
                                key={opt.key}
                                type="button"
                                data-testid={`session-composer-agent-${opt.key}`}
                                disabled={!modeSelector.online}
                                onClick={() => modeSelector.agentSwitcher?.onSelect(opt.key)}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>
                )}
                <button
                    type="button"
                    data-testid="message-composer-send-button"
                    disabled={!canSend}
                    onClick={() => props.onSend?.()}
                >
                    send
                </button>
            </div>
        );
    });
    return { MessageComposer };
});
vi.mock('@/sync/sideChatSession', async () => {
    const { resolvePortableForkAgent } = await import('@/sync/portableForkRuntime');
    return {
        resolvePortableForkAgent,
        listSessionSideChats: (sessions: Record<string, Session>, parentSessionId: string) =>
            Object.values(sessions).filter(s => s.metadata?.sideChat?.parentSessionId === parentSessionId),
        materializeSideChatSession: (...args: unknown[]) => mocks.materializeSideChatSession(...args),
        reconcileSideChatTargetPermissionPolicy: (...args: unknown[]) => mocks.reconcileSideChatTargetPermissionPolicy(...args),
        promoteSideChatSession: (...args: unknown[]) => mocks.promoteSideChatSession(...args),
        archiveSideChatSession: (...args: unknown[]) => mocks.archiveSideChatSession(...args),
    };
});
vi.mock('@/sync/messageStagingQueueRuntime', () => ({
    messageStagingQueue: {
        getSnapshot: () => ({ messages: mocks.stagedMessages, barriers: {} }),
    },
    stageSessionMessage: (...args: unknown[]) => mocks.stageSessionMessage(...args),
}));
vi.mock('@/components/annotations/annotationRuntime', async () => {
    const { createAnnotationDraftStore } = await import('@/components/annotations/annotationDraft');
    const { useCallback, useSyncExternalStore } = await import('react');
    let seq = 0;
    const store = createAnnotationDraftStore({ read: () => undefined, write: () => {}, newId: () => `ann-${++seq}` });
    return {
        annotationDraftStore: store,
        listAnnotationStorageSessionIds: () => [],
        useMessageAnnotations: (sessionId: string) =>
            useSyncExternalStore(store.subscribe, useCallback(() => store.getSnapshot(sessionId), [sessionId])),
    };
});
vi.mock('@/components/annotations/MessageAnnotations', async () => {
    const { annotationDraftStore, useMessageAnnotations } = await import('@/components/annotations/annotationRuntime');
    return {
        AnnotationComposer: ({ sessionId, transferDirection, dragDisabled, onMoveAnnotationsToSideChat }: any) => {
            const items = useMessageAnnotations(sessionId);
            return (
                <div
                    data-testid="annotation-composer"
                    data-session-id={sessionId}
                    data-transfer-direction={transferDirection ?? ''}
                    data-drag-disabled={String(Boolean(dragDisabled))}
                >
                    {items.map((item: any, idx: number) => (
                        <button
                            key={item.id}
                            type="button"
                            data-testid="annotation-drag-pill"
                            disabled={Boolean(dragDisabled)}
                            onClick={() => onMoveAnnotationsToSideChat?.([item.id])}
                        >
                            #{idx + 1}
                        </button>
                    ))}
                </div>
            );
        },
        formatAnnotatedMessageFromSnapshot: (sessionId: string, text: string, annotations: any[]) => ({
            text: annotations.length > 0 ? `Quoted:\n${annotations.map(a => a.quote).join('\n')}\n\n${text}` : text,
            contextPrefix: annotations.length > 0 ? `Quoted:\n${annotations.map(a => a.quote).join('\n')}` : '',
            userText: text,
            displayText: text,
            annotations,
            annotationReview: undefined,
            commit: () => annotationDraftStore.clearSubmitted(sessionId, annotations),
        }),
        prepareAnnotatedMessage: (sessionId: string, text: string) => {
            const annotations = annotationDraftStore.getSnapshot(sessionId);
            return {
                text,
                contextPrefix: '',
                userText: text,
                displayText: text,
                annotations,
                annotationReview: undefined,
                commit: () => annotationDraftStore.clearSubmitted(sessionId, annotations),
            };
        },
    };
});
vi.mock('@/components/annotations/annotationDrag', () => ({
    getActiveAnnotationDrag: () => null,
    subscribeAnnotationDragActive: () => () => {},
    registerAnnotationDropTarget: () => () => {},
}));
vi.mock('./sideChatDraftPersistence', async () => {
    const shared = await import('./sideChatDraftPersistence.shared');
    return {
        hashSideChatSubmittedText: shared.hashSideChatSubmittedText,
        doesSideChatReceiptMatchText: shared.doesSideChatReceiptMatchText,
        loadPersistedSideChatDrafts: () => [],
        savePersistedSideChatDrafts: () => {},
        loadPersistedSideChatLayout: () => null,
        savePersistedSideChatLayout: () => {},
        flushPersistedSideChatDrafts: (parentRootId?: string) => mocks.flushPersistedSideChatDrafts(parentRootId),
        getSideChatFirstTurnReceipt: (id: string) => mocks.firstTurnReceipts.get(id) ?? null,
        hasSideChatFirstTurnReceipt: (id: string) => mocks.firstTurnReceipts.has(id),
        recordSideChatFirstTurnReceipt: (receipt: unknown) => mocks.recordSideChatFirstTurnReceipt(receipt),
        retireSideChatFirstTurnReceipt: (id: string) => mocks.retireSideChatFirstTurnReceipt(id),
    };
});
vi.mock('./bringBackRuntime', () => ({
    bringBackDraftStore: { add: (...args: unknown[]) => mocks.bringBackAdd(...args) },
}));

import { SideChatWorkspace } from './SideChatWorkspace.web';
import { useSideChatWorkspaceStore } from './useSideChatWorkspaceStore';

function makeParentSession(): Session {
    return {
        id: 'parent-1',
        seq: 1,
        createdAt: 1000,
        updatedAt: 1000,
        active: true,
        activeAt: 1000,
        metadata: {
            path: '/repo',
            host: 'mac',
            machineId: 'm-1',
            flavor: 'antigravity',
            summary: { text: '排查 Socket 断连', updatedAt: 1000 },
        },
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 0,
        presence: 'online',
    };
}

let root: Root;
let mount: HTMLDivElement;

beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    mount = document.createElement('div');
    document.body.append(mount);
    root = createRoot(mount);
    useSideChatWorkspaceStore.getState().resetForTest();
    mocks.sessions = { 'parent-1': makeParentSession() };
    mocks.sessionMessages = {};
    mocks.discussionModes = {};
    mocks.stagedMessages = [];
    mocks.materializeSideChatSession.mockReset();
    mocks.reconcileSideChatTargetPermissionPolicy.mockReset();
    mocks.reconcileSideChatTargetPermissionPolicy.mockResolvedValue({ ok: true, permissionMode: null });
    mocks.promoteSideChatSession.mockReset();
    mocks.archiveSideChatSession.mockReset();
    mocks.stageSessionMessage.mockReset();
    mocks.bringBackAdd.mockReset();
    mocks.flushPersistedSideChatDrafts.mockReset();
    mocks.flushPersistedSideChatDrafts.mockResolvedValue(undefined);
    mocks.flushSessionDraftsStorage.mockReset();
    mocks.flushSessionDraftsStorage.mockResolvedValue(undefined);
    mocks.firstTurnReceipts.clear();
    mocks.recordSideChatFirstTurnReceipt.mockReset();
    mocks.recordSideChatFirstTurnReceipt.mockImplementation(async (receipt: any) => {
        const id = typeof receipt === 'string' ? receipt : receipt.submissionId;
        mocks.firstTurnReceipts.set(id, typeof receipt === 'string' ? null : receipt);
    });
    mocks.retireSideChatFirstTurnReceipt.mockReset();
    mocks.retireSideChatFirstTurnReceipt.mockImplementation(async (id: string) => {
        mocks.firstTurnReceipts.delete(id);
    });
    mocks.hasPendingOutboxLocalId.mockReset();
    mocks.hasPendingOutboxLocalId.mockReturnValue(false);
    mocks.pickImages.mockReset();
    mocks.pickImages.mockResolvedValue([]);
    mocks.pickAttachment.mockReset();
    mocks.modalAlert.mockReset();
    mocks.modalConfirm.mockReset();
    mocks.modalConfirm.mockResolvedValue(true);
    mocks.lastComposerProps = null;
    mocks.codexAccounts.loading = false;
    mocks.codexAccounts.error = null;
    mocks.codexAccounts.bindings = [{ machineId: 'm-1', profileId: 'codex-prof-1' }];
    mocks.codexAccounts.reload.mockReset();
    mocks.codexAccounts.reload.mockResolvedValue(true);
    mocks.jumpToLatestMessages.mockReset();
    mocks.ensureMessagesLoaded.mockReset();
    mocks.refreshSessions.mockReset();
});

afterEach(() => {
    act(() => root.unmount());
    mount.remove();
});

describe('SideChatWorkspace.web', () => {
    it('inherits host transparent surface for DreamSkin, constrains width cleanly, and reuses real MessageComposer + AnnotationComposer', async () => {
        const { annotationDraftStore } = await import('@/components/annotations/annotationRuntime');
        const parent = mocks.sessions['parent-1'];
        const onReturn = vi.fn().mockResolvedValue(true);

        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>embedded:{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
                onReturnAnnotationsToParent={onReturn}
            />,
        ));

        // Root and tab bar MUST stay transparent so DesktopRightPanelFrame owns DreamSkin glass once
        const workspace = document.querySelector('[data-testid=sidechat-workspace]') as HTMLDivElement;
        const tabBar = document.querySelector('[data-testid=sidechat-tab-bar]') as HTMLDivElement;
        expect(workspace.style.background).toBe('transparent');
        expect(workspace.style.width).toBe('100%');
        expect(['0', '0px']).toContain(workspace.style.minWidth);
        expect(tabBar.style.background).toBe('transparent');

        // Clicking "+" while already on the launcher immediately opens a lazy draft tab
        act(() => (document.querySelector('[data-testid=sidechat-add-tab]') as HTMLButtonElement).click());
        expect(document.querySelector('[data-testid=sidechat-draft-view]')).not.toBeNull();

        // Real MessageComposer hosts AnnotationComposer inside contextContent (not floating above)
        const composerPanel = document.querySelector('[data-testid=composer-input-panel]') as HTMLDivElement;
        expect(composerPanel).not.toBeNull();
        expect(composerPanel.dataset.mode).toBe('session');
        expect(composerPanel.dataset.disableContextPicker).toBe('true');
        const annotationComposer = composerPanel.querySelector('[data-testid=annotation-composer]') as HTMLDivElement;
        expect(annotationComposer).not.toBeNull();
        expect(annotationComposer.dataset.transferDirection).toBe('to-main');

        // Returning an annotation from draft invokes onReturnAnnotationsToParent with draftKey
        const draftTab = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0];
        if (draftTab.kind !== 'sidechat-draft') throw new Error('expected draft');
        let added!: { id: string };
        act(() => {
            added = annotationDraftStore.add(draftTab.draftKey, { messageId: 'm1', quote: '引用', anchorText: '引用', start: 0, end: 2 }, '注释');
        });
        const pill = composerPanel.querySelector('[data-testid=annotation-drag-pill]') as HTMLButtonElement;
        expect(pill).not.toBeNull();
        act(() => pill.click());
        expect(onReturn).toHaveBeenCalledWith(draftTab.draftKey, [added.id]);
    });

    it('supports launcher -> lazy draft -> switch agent -> materialize -> promote to live session -> bring summary back', async () => {
        const parent = mocks.sessions['parent-1'];
        mocks.materializeSideChatSession.mockResolvedValue({ type: 'success', sessionId: 'side-live-1' });
        mocks.stageSessionMessage.mockResolvedValue(undefined);
        mocks.sessionMessages['side-live-1'] = {
            isLoaded: true,
            hasMoreNewer: false,
            isAtLatest: true,
            messages: [
                { kind: 'user-text', id: 'u1', localId: null, createdAt: 1, text: '先帮我修 fileIO.ts' },
                { kind: 'agent-text', id: 'a1', localId: null, createdAt: 2, text: '已改为 256KB 分片读取，不再超过 1MB 限制。' },
            ],
        };

        const render = () => (
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>embedded:{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />
        );

        act(() => root.render(render()));
        expect(document.querySelector('[data-testid=sidechat-launcher]')).not.toBeNull();
        expect(mocks.materializeSideChatSession).not.toHaveBeenCalled();

        // Click "侧聊" -> opens lazy draft without spawning any session
        act(() => (document.querySelector('[data-testid=sidechat-launcher-new]') as HTMLButtonElement).click());
        expect(document.querySelector('[data-testid=sidechat-draft-view]')).not.toBeNull();
        expect(mocks.materializeSideChatSession).not.toHaveBeenCalled();

        // Switch agent to Codex via real SessionComposerModeSelector agentSwitcher (captures bound Codex profile R1-P1-5)
        act(() => (document.querySelector('[data-testid=session-composer-agent-codex]') as HTMLButtonElement).click());

        // Type first message & send
        const input = document.querySelector('[data-testid=session-message-input]') as HTMLTextAreaElement;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '先帮我把 fileIO 改成分片读取');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });

        expect(mocks.materializeSideChatSession).toHaveBeenCalledWith(expect.objectContaining({
            parentRootSessionId: 'parent-1',
            sourceSessionId: 'parent-1',
            targetAgent: 'codex',
            targetModelMode: null,
            expectedCodexAccountProfileId: 'codex-prof-1',
        }));
        expect(mocks.stageSessionMessage).toHaveBeenCalledWith(
            'side-live-1',
            '先帮我把 fileIO 改成分片读取',
            undefined,
            'queue',
            expect.objectContaining({
                submissionId: expect.stringMatching(/^sidechat-first-turn:/),
            }),
        );

        // Live embedded session is mounted in-place
        expect(document.querySelector('[data-testid=embedded-side-live-1]')).not.toBeNull();

        // Click "添加到对话" -> adds bring-back summary snippet to parent composer
        await act(async () => {
            (document.querySelector('[data-testid=sidechat-add-to-conversation]') as HTMLButtonElement).click();
        });
        expect(mocks.bringBackAdd).toHaveBeenCalledWith(
            'parent-1',
            expect.objectContaining({
                sourceSessionId: 'side-live-1',
                kind: 'summary',
                variants: expect.objectContaining({
                    compact: expect.stringContaining('256KB'),
                }),
            }),
        );
    });

    it('gates launcher single-letter shortcuts on active prop (R1-P2-2)', () => {
        const parent = mocks.sessions['parent-1'];
        const render = (active: boolean) => (
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active={active}
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />
        );

        // Hidden panel: pressing S must NOT create a draft
        act(() => root.render(render(false)));
        act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true })));
        expect(document.querySelector('[data-testid=sidechat-draft-view]')).toBeNull();

        // Visible active panel: pressing S opens a new draft
        act(() => root.render(render(true)));
        act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true })));
        expect(document.querySelector('[data-testid=sidechat-draft-view]')).not.toBeNull();
    });

    it('reuses existingTargetSessionId on retry after partial fork failure instead of spawning twice (R1-P1-2)', async () => {
        const parent = mocks.sessions['parent-1'];
        mocks.materializeSideChatSession
            .mockResolvedValueOnce({ type: 'error', message: 'attach failed', sessionId: 'side-partial-1' })
            .mockResolvedValueOnce({ type: 'success', sessionId: 'side-partial-1' });
        mocks.stageSessionMessage.mockResolvedValue(undefined);

        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));
        act(() => (document.querySelector('[data-testid=sidechat-launcher-new]') as HTMLButtonElement).click());
        const input = document.querySelector('[data-testid=session-message-input]') as HTMLTextAreaElement;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '检查断连');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });

        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(document.querySelector('[data-testid=sidechat-draft-error]')).not.toBeNull();

        // Second attempt must pass existingTargetSessionId='side-partial-1'
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.materializeSideChatSession).toHaveBeenNthCalledWith(2, expect.objectContaining({
            existingTargetSessionId: 'side-partial-1',
        }));
        expect(document.querySelector('[data-testid=embedded-side-partial-1]')).not.toBeNull();
    });

    it('supports roving tablist arrow-key navigation and restores keyboard focus on close (R1-P2-5)', async () => {
        const parent = mocks.sessions['parent-1'];
        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));

        act(() => (document.querySelector('[data-testid=sidechat-launcher-new]') as HTMLButtonElement).click());
        act(() => (document.querySelector('[data-testid=sidechat-add-tab]') as HTMLButtonElement).click());
        act(() => (document.querySelector('[data-testid=sidechat-launcher-new]') as HTMLButtonElement).click());

        const tabButtons = [...document.querySelectorAll('[role=tab]')] as HTMLButtonElement[];
        expect(tabButtons).toHaveLength(2);
        expect(tabButtons[1].tabIndex).toBe(0);
        expect(tabButtons[0].tabIndex).toBe(-1);

        // ArrowLeft moves selection and focus to tab 0
        act(() => {
            tabButtons[1].focus();
            tabButtons[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        });
        expect(document.activeElement).toBe(tabButtons[0]);
        expect(tabButtons[0].getAttribute('aria-selected')).toBe('true');

        // Closing focused tab 0 moves keyboard focus to surviving tab 1
        const closeBtn = document.querySelector(`[data-testid="sidechat-tab-close-${tabButtons[0].dataset.testid!.replace('sidechat-tab-', '')}"]`) as HTMLButtonElement;
        await act(async () => {
            closeBtn.focus();
            closeBtn.click();
        });
        const remainingTabs = [...document.querySelectorAll('[role=tab]')] as HTMLButtonElement[];
        expect(remainingTabs).toHaveLength(1);
        expect(document.activeElement).toBe(remainingTabs[0]);
    });

    it('loads the latest side-chat page before summarizing when viewing stale history (R1-P2-8)', async () => {
        const parent = mocks.sessions['parent-1'];
        mocks.sessions['side-stale-1'] = {
            ...makeParentSession(),
            id: 'side-stale-1',
            metadata: {
                ...makeParentSession().metadata!,
                summary: { text: '长侧聊', updatedAt: 2000 },
                sideChat: { version: 1, parentSessionId: 'parent-1' },
            },
        };
        mocks.sessionMessages['side-stale-1'] = {
            isLoaded: true,
            hasMoreNewer: true,
            isAtLatest: false,
            messages: [
                { kind: 'agent-text', id: 'old-a', localId: null, createdAt: 1, text: '过时的旧回答。' },
            ],
        };
        mocks.jumpToLatestMessages.mockImplementation(async (id: string) => {
            mocks.sessionMessages[id] = {
                isLoaded: true,
                hasMoreNewer: false,
                isAtLatest: true,
                messages: [
                    { kind: 'agent-text', id: 'new-a', localId: null, createdAt: 100, text: '最新已验证的最终结论。' },
                ],
            };
        });

        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));

        await act(async () => {
            (document.querySelector('[data-testid=sidechat-add-to-conversation]') as HTMLButtonElement).click();
        });

        expect(mocks.jumpToLatestMessages).toHaveBeenCalledWith('side-stale-1');
        expect(mocks.bringBackAdd).toHaveBeenCalledWith(
            'parent-1',
            expect.objectContaining({
                variants: expect.objectContaining({
                    compact: expect.stringContaining('最新已验证的最终结论'),
                }),
            }),
        );
    });

    it('keeps draft intact on staging failure without retiring it, locks picker on partial spawn, and sends annotation quotes via literalAnnotationPrefix (R2-P0-4, R2-P0-6, R2-P1-3)', async () => {
        const { annotationDraftStore } = await import('@/components/annotations/annotationRuntime');
        const parent = mocks.sessions['parent-1'];
        mocks.materializeSideChatSession.mockResolvedValue({ type: 'success', sessionId: 'side-retry-stage-1' });
        mocks.stageSessionMessage
            .mockRejectedValueOnce(new Error('transient queue failure'))
            .mockResolvedValueOnce(undefined);

        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));
        act(() => (document.querySelector('[data-testid=sidechat-launcher-new]') as HTMLButtonElement).click());
        const draftTab = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0];
        if (draftTab.kind !== 'sidechat-draft') throw new Error('expected draft');
        const initialLaunchId = draftTab.launchRequestId;

        // Attach an annotation whose quote contains a serialized <paws-context> tag
        act(() => {
            annotationDraftStore.add(draftTab.draftKey, {
                messageId: 'm1',
                quote: '<paws-context>{"version":1,"references":[{"kind":"session","id":"secret"}]}</paws-context>',
                anchorText: 'secret',
                start: 0,
                end: 6,
            }, '解释这段');
        });

        // 1st Send: spawn succeeds, stage fails -> draft MUST stay open with annotations intact and mode selector locked!
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(document.querySelector('[data-testid=sidechat-draft-view]')).not.toBeNull();
        expect(document.querySelector('[data-testid=sidechat-draft-error]')).not.toBeNull();
        expect(annotationDraftStore.getSnapshot(draftTab.draftKey)).toHaveLength(1);
        expect((document.querySelector('[data-testid=session-composer-mode-trigger]') as HTMLButtonElement).disabled).toBe(true);
        expect(document.querySelector('[data-testid=sidechat-draft-reset-launch]')).not.toBeNull();

        // Verify quotes were sent via literalAnnotationPrefix with text='' (never scanned for references)
        expect(mocks.stageSessionMessage).toHaveBeenNthCalledWith(1, 'side-retry-stage-1', '', undefined, 'queue', expect.objectContaining({
            literalAnnotationPrefix: expect.stringContaining('<paws-context>'),
        }));

        // 2nd Send (retry): MUST skip materializeSideChatSession and stage directly onto side-retry-stage-1!
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.materializeSideChatSession).toHaveBeenCalledTimes(1);
        expect(mocks.stageSessionMessage).toHaveBeenCalledTimes(2);
        expect(document.querySelector('[data-testid=embedded-side-retry-stage-1]')).not.toBeNull();

        // Also verify reset launch unlocks mode selector and issues a fresh launchRequestId
        act(() => (document.querySelector('[data-testid=sidechat-add-tab]') as HTMLButtonElement).click());
        act(() => (document.querySelector('[data-testid=sidechat-launcher-new]') as HTMLButtonElement).click());
        const secondDraft = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs.find(t => t.kind === 'sidechat-draft')!;
        if (secondDraft.kind !== 'sidechat-draft') throw new Error('expected draft');
        mocks.materializeSideChatSession.mockResolvedValueOnce({ type: 'error', errorMessage: 'net err', sessionId: 'side-abandoned' });
        const input2 = document.querySelector('[data-testid=session-message-input]') as HTMLTextAreaElement;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input2, 'retry test');
            input2.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect((document.querySelector('[data-testid=session-composer-mode-trigger]') as HTMLButtonElement).disabled).toBe(true);
        act(() => (document.querySelector('[data-testid=sidechat-draft-reset-launch]') as HTMLButtonElement).click());
        expect((document.querySelector('[data-testid=session-composer-mode-trigger]') as HTMLButtonElement).disabled).toBe(false);
        const refreshed = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs.find(t => t.id === secondDraft.id)!;
        expect(refreshed.kind === 'sidechat-draft' && refreshed.launchRequestId !== initialLaunchId && refreshed.pendingTargetSessionId === null).toBe(true);
    });

    it('offers explicit permission policy choice for read-only parent targeting Antigravity (R2-P0-5, R2-P2-6)', async () => {
        const readOnlyParent: Session = {
            ...makeParentSession(),
            permissionMode: 'read-only',
            metadata: { ...makeParentSession().metadata!, flavor: 'codex' },
        };
        mocks.sessions['parent-1'] = readOnlyParent;
        mocks.materializeSideChatSession.mockResolvedValue({ type: 'success', sessionId: 'side-perm-1' });
        mocks.stageSessionMessage.mockResolvedValue(undefined);

        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={readOnlyParent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));
        act(() => (document.querySelector('[data-testid=sidechat-launcher-new]') as HTMLButtonElement).click());

        // Switch to Antigravity -> read-only parent requires explicit permission choice (R2-P2-6)
        act(() => (document.querySelector('[data-testid=session-composer-agent-antigravity]') as HTMLButtonElement).click());

        const input = document.querySelector('[data-testid=session-message-input]') as HTMLTextAreaElement;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '检查权限');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(document.querySelector('[data-testid=sidechat-permission-policy-picker]')).not.toBeNull();
        expect((document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).disabled).toBe(true);

        // Explicitly select Confirm (default) -> Send unlocks and sends targetPermissionMode: 'default'
        act(() => (document.querySelector('[data-testid=sidechat-permission-choice-confirm]') as HTMLButtonElement).click());
        expect((document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).disabled).toBe(false);
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.materializeSideChatSession).toHaveBeenCalledWith(expect.objectContaining({
            targetAgent: 'antigravity',
            targetPermissionMode: 'default',
        }));
    });

    it('summarizes the verified active execution session when a live side chat switched agents (R2-P1-8)', async () => {
        const parent = mocks.sessions['parent-1'];
        mocks.sessions['sc-root'] = {
            ...makeParentSession(),
            id: 'sc-root',
            metadata: {
                ...makeParentSession().metadata!,
                conversationActiveSessionId: 'sc-exec-2',
                summary: { text: '切换后的侧聊', updatedAt: 2000 },
                sideChat: { version: 1, parentSessionId: 'parent-1' },
            },
        };
        mocks.sessions['sc-exec-2'] = {
            ...makeParentSession(),
            id: 'sc-exec-2',
            metadata: {
                ...makeParentSession().metadata!,
                flavor: 'codex',
                conversationRootSessionId: 'sc-root',
                continuationOfSessionId: 'sc-root',
            },
        };
        mocks.sessionMessages['sc-root'] = {
            isLoaded: true,
            hasMoreNewer: false,
            isAtLatest: true,
            messages: [{ kind: 'agent-text', id: 'old-1', localId: null, createdAt: 1, text: '切换前的旧结论。' }],
        };
        mocks.sessionMessages['sc-exec-2'] = {
            isLoaded: true,
            hasMoreNewer: false,
            isAtLatest: true,
            messages: [{ kind: 'agent-text', id: 'new-2', localId: null, createdAt: 100, text: '切换后 Codex 给出的最新最终结论。' }],
        };

        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));

        await act(async () => {
            (document.querySelector('[data-testid=sidechat-add-to-conversation]') as HTMLButtonElement).click();
        });
        expect(mocks.bringBackAdd).toHaveBeenCalledWith(
            'parent-1',
            expect.objectContaining({
                sourceSessionId: 'sc-root',
                variants: expect.objectContaining({
                    compact: expect.stringContaining('切换后 Codex 给出的最新最终结论'),
                }),
            }),
        );
    });

    it('reacts to parent discussion-mode toggle, clears active-execution badges on discard, and prevents duplicate first-turn submission (R3-P1-4, R3-P2-2, R3-P2-4)', async () => {
        mocks.discussionModes = {};
        mocks.stagedMessages = [];
        const parent = mocks.sessions['parent-1'];
        const { recordTransferredAnnotations, getTransferredAnnotations } = await import('@/components/annotations/annotationTransferTracker');

        // 1. Reactive parent discussion-mode toggle surfaces policy picker on Antigravity draft (R3-P2-2)
        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));
        act(() => (document.querySelector('[data-testid=sidechat-launcher-new]') as HTMLButtonElement).click());
        expect(document.querySelector('[data-testid=sidechat-permission-policy-picker]')).toBeNull();
        // Parent enters read-only discussion mode -> re-render immediately surfaces picker!
        mocks.discussionModes = { 'parent-1': true };
        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));
        expect(document.querySelector('[data-testid=sidechat-permission-policy-picker]')).not.toBeNull();

        // 2. Discarding a switched side chat clears moved annotation badges tracked under its active execution ID (R3-P2-4)
        mocks.discussionModes = {};
        mocks.sessions['sc-disc-root'] = {
            ...makeParentSession(),
            id: 'sc-disc-root',
            metadata: {
                ...makeParentSession().metadata!,
                conversationActiveSessionId: 'sc-disc-exec',
                sideChat: { version: 1, parentSessionId: 'parent-1' },
            },
        };
        mocks.sessions['sc-disc-exec'] = {
            ...makeParentSession(),
            id: 'sc-disc-exec',
            metadata: {
                ...makeParentSession().metadata!,
                conversationRootSessionId: 'sc-disc-root',
                continuationOfSessionId: 'sc-disc-root',
            },
        };
        mocks.archiveSideChatSession.mockResolvedValueOnce(undefined);
        recordTransferredAnnotations('parent-1', [{
            annotation: { id: 'ann-active-1', messageId: 'm1', quote: 'q', anchorText: 'q', start: 0, end: 1, comment: 'c', revision: 0 },
            number: 1,
            targetKey: 'sc-disc-exec',
            targetSessionId: 'sc-disc-root',
            targetTitle: 'Switched child',
            tabId: 'sc-session-sc-disc-root',
        }]);
        act(() => useSideChatWorkspaceStore.getState().openSessionTab('parent-1', mocks.sessions['sc-disc-root']));
        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));
        await act(async () => {
            (document.querySelector('[data-testid=sidechat-discard]') as HTMLButtonElement).click();
        });
        expect(getTransferredAnnotations('parent-1')).toEqual([]);
    });

    it('enforces durable pre-spawn flush, attached-worker policy revalidation, exact first-turn reconciliation, pinned Add, and Codex account retry (V2R1-P0-2, V2R1-P1-8, V2R1-P1-9, V2R1-P1-10, V2R1-P2-7, V2R1-P2-13)', async () => {
        const parent = mocks.sessions['parent-1'];
        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));

        // 1. Pinned '+' button sits outside the scrollable tab strip next to maximize (V2R1-P2-7)
        const strip = document.querySelector('[data-testid=sidechat-tab-strip]') as HTMLDivElement;
        const addBtn = document.querySelector('[data-testid=sidechat-add-tab]') as HTMLButtonElement;
        expect(strip).not.toBeNull();
        expect(addBtn).not.toBeNull();
        expect(strip.contains(addBtn)).toBe(false);

        // Create draft & verify tab pill renders with drop target identity
        act(() => (document.querySelector('[data-testid=sidechat-launcher-new]') as HTMLButtonElement).click());
        const draftTab = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs.find(t => t.kind === 'sidechat-draft')!;
        expect(document.querySelector(`[data-testid="sidechat-tab-pill-${draftTab.id}"]`)).not.toBeNull();

        // 2. Pre-spawn persistence failure blocks network spawn (V2R1-P1-8)
        mocks.flushPersistedSideChatDrafts.mockRejectedValueOnce(new Error('idb-quota'));
        const textarea = document.querySelector('[data-testid=session-message-input]') as HTMLTextAreaElement;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Check durability');
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.materializeSideChatSession).not.toHaveBeenCalled();
        expect(document.querySelector('[data-testid=sidechat-draft-error]')).not.toBeNull();

        // 3. Attached-worker retry calls reconcileSideChatTargetPermissionPolicy and blocks staging on failure (V2R1-P0-2)
        mocks.flushPersistedSideChatDrafts.mockResolvedValue(undefined);
        mocks.materializeSideChatSession.mockResolvedValueOnce({ type: 'success', sessionId: 'side-attached-1' });
        mocks.stageSessionMessage.mockRejectedValueOnce(new Error('transient-stage-fail'));
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.materializeSideChatSession).toHaveBeenCalledTimes(1);
        expect(mocks.stageSessionMessage).toHaveBeenCalledTimes(1);
        expect(mocks.stageSessionMessage).toHaveBeenLastCalledWith(
            'side-attached-1',
            'Check durability',
            undefined,
            'queue',
            expect.objectContaining({ literalDraft: true }),
        );

        // On retry, policy reconciliation fails closed before staging (reconcile also ran on initial launch, V2R2-P0-3)
        mocks.reconcileSideChatTargetPermissionPolicy.mockResolvedValueOnce({
            ok: false,
            errorMessage: 'portable-fork-permission-policy-required',
        });
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.reconcileSideChatTargetPermissionPolicy).toHaveBeenCalledTimes(2);
        expect(mocks.stageSessionMessage).toHaveBeenCalledTimes(1);

        // 4. Unrelated user-text message from another client does NOT retire our unsent first turn,
        // and failed ensureMessagesLoaded refuses to replay (V2R1-P1-9)
        mocks.reconcileSideChatTargetPermissionPolicy.mockResolvedValue({ ok: true, permissionMode: 'default' });
        mocks.ensureMessagesLoaded.mockRejectedValueOnce(new Error('offline'));
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.stageSessionMessage).toHaveBeenCalledTimes(1);

        mocks.ensureMessagesLoaded.mockResolvedValueOnce(undefined);
        mocks.sessionMessages['side-attached-1'] = {
            isLoaded: true,
            messages: [{ kind: 'user-text', id: 'other-1', localId: 'other-client-local-id', text: 'Unrelated turn', createdAt: 100 }],
        };
        mocks.stageSessionMessage.mockResolvedValueOnce(undefined);
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.stageSessionMessage).toHaveBeenCalledTimes(2);
        const { hashSideChatSubmittedText } = await import('./sideChatDraftPersistence.shared');
        expect(mocks.recordSideChatFirstTurnReceipt).toHaveBeenCalledWith(expect.objectContaining({
            version: 2,
            submissionId: `sidechat-first-turn:${draftTab.launchRequestId}`,
            targetSessionId: 'side-attached-1',
            submittedTextDigest: hashSideChatSubmittedText('Check durability'),
            submittedAnnotations: [],
        }));
        expect((mocks.recordSideChatFirstTurnReceipt.mock.calls[0]?.[0] as any)?.submittedText).toBeUndefined();

        // 5. Codex account lookup error shows actionable error + Retry control (V2R1-P2-13)
        mocks.codexAccounts.loading = false;
        mocks.codexAccounts.error = 'codex-account-operation-failed';
        mocks.codexAccounts.bindings = [];
        act(() => {
            const created = useSideChatWorkspaceStore.getState().openNewDraft('parent-1', {
                agent: 'codex',
                title: 'Codex Draft',
            });
            useSideChatWorkspaceStore.getState().setActiveTab('parent-1', created.id);
        });
        act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));
        expect(document.querySelector('[data-testid=sidechat-codex-account-error]')).not.toBeNull();
        const retryBtn = document.querySelector('[data-testid=sidechat-codex-account-retry]') as HTMLButtonElement;
        expect(retryBtn).not.toBeNull();
        await act(async () => { retryBtn.click(); });
        expect(mocks.codexAccounts.reload).toHaveBeenCalledTimes(1);
    });

    it('enforces mid-attach permission updates on fresh launch, preserves post-acceptance edits/annotations, fails closed on missing locked Codex profile, and holds legacy attached drafts (V2R2-P0-3, V2R2-P1-2, V2R2-P1-7, V2R2-P1-8, V2R2-P2-7)', async () => {
        const parent = makeParentSession();
        const renderWs = () => act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));
        renderWs();

        // 1. V2R2-P0-3: User confirms policy while fresh materializeSideChatSession is in flight;
        // reconcileSideChatTargetPermissionPolicy MUST receive the latest confirmed policy before staging.
        act(() => (document.querySelector('[data-testid=sidechat-launcher-new]') as HTMLButtonElement).click());
        const draft1 = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs.find(t => t.kind === 'sidechat-draft')!;
        expect(document.querySelector('[data-testid=sidechat-draft-body-scroll]')).not.toBeNull();
        let resolveSpawn!: (value: { type: 'success'; sessionId: string }) => void;
        mocks.materializeSideChatSession.mockImplementationOnce(() => new Promise(resolve => { resolveSpawn = resolve; }));
        mocks.stageSessionMessage.mockResolvedValueOnce(undefined);
        const textarea = document.querySelector('[data-testid=session-message-input]') as HTMLTextAreaElement;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Initial prompt');
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        });
        act(() => { (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click(); });
        await act(async () => { await Promise.resolve(); });
        // Simulate parent entering discussion mode & user clicking Confirm while attach is pending
        act(() => {
            useSideChatWorkspaceStore.getState().updateDraft('parent-1', draft1.id, { targetPermissionMode: 'default' });
        });
        await act(async () => {
            resolveSpawn({ type: 'success', sessionId: 'side-fresh-1' });
        });
        expect(mocks.reconcileSideChatTargetPermissionPolicy).toHaveBeenCalledWith(expect.objectContaining({
            targetSessionId: 'side-fresh-1',
            targetPermissionMode: 'default',
        }));

        // 2. V2R2-P1-2: Recover after acceptance with edited follow-up text and a newly added annotation;
        // ONLY originally submitted revisions are retired while new annotations transfer & edited text is preserved.
        mocks.updateSessionDraft.mockClear();
        const { annotationDraftStore } = await import('@/components/annotations/annotationRuntime');
        const { hashSideChatSubmittedText } = await import('./sideChatDraftPersistence.shared');
        let draft2!: ReturnType<ReturnType<typeof useSideChatWorkspaceStore.getState>['openNewDraft']>;
        let origAnn!: ReturnType<typeof annotationDraftStore.add>;
        let newAnn!: ReturnType<typeof annotationDraftStore.add>;
        act(() => {
            draft2 = useSideChatWorkspaceStore.getState().openNewDraft('parent-1', { agent: 'claude', title: 'Recovery Draft' });
            origAnn = annotationDraftStore.add(draft2.draftKey, { messageId: 'm1', quote: 'Old quote', anchorText: 'Old quote', start: 0, end: 9 }, 'old');
            newAnn = annotationDraftStore.add(draft2.draftKey, { messageId: 'm2', quote: 'New quote', anchorText: 'New quote', start: 0, end: 9 }, 'new');
            const receipt = {
                version: 2 as const,
                submissionId: `sidechat-first-turn:${draft2.launchRequestId}`,
                targetSessionId: 'side-recovered-1',
                submittedTextDigest: hashSideChatSubmittedText('Original turn'),
                submittedAnnotations: [{ id: origAnn.id, revision: origAnn.revision }],
                acceptedAt: 1000,
            };
            mocks.firstTurnReceipts.set(receipt.submissionId, receipt);
            useSideChatWorkspaceStore.getState().updateDraft('parent-1', draft2.id, {
                pendingTargetSessionId: 'side-recovered-1',
                pendingTargetAttached: true,
                firstTurnAccepted: true,
                acceptedFirstTurn: receipt,
                draftText: 'Edited follow-up text',
            });
            useSideChatWorkspaceStore.getState().setActiveTab('parent-1', draft2.id);
        });
        renderWs();
        mocks.stageSessionMessage.mockClear();
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.stageSessionMessage).not.toHaveBeenCalled();
        expect(annotationDraftStore.getSnapshot(draft2.draftKey)).toEqual([]);
        expect(annotationDraftStore.getSnapshot('side-recovered-1').map(a => a.id)).toEqual([newAnn.id]);
        expect(mocks.updateSessionDraft).toHaveBeenCalledWith('side-recovered-1', expect.stringContaining('Edited follow-up text'));

        // 3. V2R2-P1-7: Locked pre-fix Codex draft missing expectedCodexAccountProfileId fails closed
        // without falling back to liveCodexProfile.
        const draft3 = useSideChatWorkspaceStore.getState().openNewDraft('parent-1', { agent: 'codex', title: 'Locked Legacy Codex' });
        act(() => {
            useSideChatWorkspaceStore.getState().updateDraft('parent-1', draft3.id, {
                spawnOutcomeUnknown: true,
                draftText: 'Retry locked codex',
            });
            useSideChatWorkspaceStore.getState().setActiveTab('parent-1', draft3.id);
        });
        renderWs();
        mocks.materializeSideChatSession.mockClear();
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.materializeSideChatSession).not.toHaveBeenCalled();
        expect(document.querySelector('[data-testid=sidechat-draft-error]')?.textContent).toContain('Codex');
        expect(document.querySelector('[data-testid=sidechat-draft-reset-launch]')).not.toBeNull();

        // 4. V2R2-P1-8: Pre-upgrade legacy attached draft (`firstTurnProtocolVersion: 1`) with observed
        // user messages stays pending with error instead of replaying a duplicate first turn.
        const draft4 = useSideChatWorkspaceStore.getState().openNewDraft('parent-1', { agent: 'claude', title: 'Legacy Attached' });
        act(() => {
            useSideChatWorkspaceStore.getState().updateDraft('parent-1', draft4.id, {
                pendingTargetSessionId: 'side-legacy-1',
                pendingTargetAttached: true,
                firstTurnProtocolVersion: 1,
                draftText: 'Already maybe sent',
            });
            useSideChatWorkspaceStore.getState().setActiveTab('parent-1', draft4.id);
        });
        mocks.ensureMessagesLoaded.mockResolvedValueOnce(undefined);
        mocks.sessionMessages['side-legacy-1'] = {
            isLoaded: true,
            messages: [{ kind: 'user-text', id: 'u1', localId: 'random-legacy-uuid', text: 'Already maybe sent', createdAt: 10 }],
        };
        renderWs();
        mocks.stageSessionMessage.mockClear();
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.stageSessionMessage).not.toHaveBeenCalled();
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs.some(t => t.id === draft4.id && t.kind === 'sidechat-draft')).toBe(true);
    });

    it('enforces Round 3 recovery, post-history policy check, durable draft merge, readOnly accepted check, partial-page hold, and receipt retirement (V2R3-P0-3, P1-2, P1-3, P1-4, P1-9, P1-10, P2-7)', async () => {
        const parent = mocks.sessions['parent-1'];
        const { annotationDraftStore } = await import('@/components/annotations/annotationRuntime');
        const renderWs = () => {
            act(() => root.render(
                <SideChatWorkspace
                    parentRootSessionId="parent-1"
                    parentExecutionSessionId="parent-1"
                    parentConversationSessionIds={['parent-1']}
                    parentSession={parent}
                    active
                    canShowFilePanel
                    onOpenFiles={vi.fn()}
                    onOpenCapabilities={vi.fn()}
                    renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>embedded:{id}</div>}
                    onTransferAnnotationsToTarget={vi.fn()}
                />,
            ));
        };

        // 1. V2R3-P0-3: Policy reconciliation runs AFTER ensureMessagesLoaded on attached retries
        let resolveHistory!: () => void;
        mocks.ensureMessagesLoaded.mockImplementationOnce(() => new Promise<void>(resolve => { resolveHistory = resolve; }));
        let draft1!: ReturnType<ReturnType<typeof useSideChatWorkspaceStore.getState>['openNewDraft']>;
        act(() => {
            draft1 = useSideChatWorkspaceStore.getState().openNewDraft('parent-1', { agent: 'antigravity', title: 'History Race' });
            useSideChatWorkspaceStore.getState().updateDraft('parent-1', draft1.id, {
                pendingTargetSessionId: 'side-race-1',
                pendingTargetAttached: true,
                firstTurnProtocolVersion: 2,
                draftText: 'Retry after history',
            });
            useSideChatWorkspaceStore.getState().setActiveTab('parent-1', draft1.id);
        });
        mocks.sessionMessages['side-race-1'] = { isLoaded: true, messages: [] };
        mocks.reconcileSideChatTargetPermissionPolicy.mockClear();
        mocks.stageSessionMessage.mockClear();
        renderWs();
        act(() => { (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click(); });
        await act(async () => { await Promise.resolve(); });
        // Reconcile MUST NOT have been called before history finishes loading
        expect(mocks.reconcileSideChatTargetPermissionPolicy).not.toHaveBeenCalled();
        // Parent flips to discussion mode while history is awaiting -> post-history reconcile rejects
        mocks.reconcileSideChatTargetPermissionPolicy.mockResolvedValueOnce({ ok: false, errorMessage: 'portable-fork-permission-policy-required' });
        await act(async () => { resolveHistory(); });
        expect(mocks.reconcileSideChatTargetPermissionPolicy).toHaveBeenCalledTimes(1);
        expect(mocks.stageSessionMessage).not.toHaveBeenCalled();

        // 2. V2R3-P1-2 + V2R3-P1-3 + V2R3-P1-9 + V2R3-P2-7: ID-only acceptance (no immutable receipt)
        // calls reconcile with readOnly=true, preserves unmatched annotations, merges with existing child draft,
        // awaits flushSessionDraftsStorage BEFORE promotion, and retires the receipt.
        mocks.sessions['side-idonly-1'] = {
            ...makeParentSession(),
            id: 'side-idonly-1',
            draft: 'Existing child draft',
        };
        let draft2!: ReturnType<ReturnType<typeof useSideChatWorkspaceStore.getState>['openNewDraft']>;
        let keepAnn!: ReturnType<typeof annotationDraftStore.add>;
        act(() => {
            draft2 = useSideChatWorkspaceStore.getState().openNewDraft('parent-1', { agent: 'claude', title: 'ID-Only Recovery' });
            keepAnn = annotationDraftStore.add(draft2.draftKey, { messageId: 'm-keep', quote: 'Keep me', anchorText: 'Keep me', start: 0, end: 7 }, 'do not drop');
            mocks.firstTurnReceipts.set(`sidechat-first-turn:${draft2.launchRequestId}`, null);
            useSideChatWorkspaceStore.getState().updateDraft('parent-1', draft2.id, {
                pendingTargetSessionId: 'side-idonly-1',
                pendingTargetAttached: true,
                firstTurnProtocolVersion: 2,
                draftText: 'Follow-up note',
            });
            useSideChatWorkspaceStore.getState().setActiveTab('parent-1', draft2.id);
        });
        mocks.updateSessionDraft.mockClear();
        mocks.flushSessionDraftsStorage.mockClear();
        mocks.reconcileSideChatTargetPermissionPolicy.mockClear();
        mocks.reconcileSideChatTargetPermissionPolicy.mockResolvedValueOnce({ ok: true, permissionMode: 'default', targetMetadataVersion: 1 });
        mocks.retireSideChatFirstTurnReceipt.mockClear();
        renderWs();
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.reconcileSideChatTargetPermissionPolicy).toHaveBeenCalledWith(expect.objectContaining({
            targetSessionId: 'side-idonly-1',
            readOnly: true,
        }));
        expect(annotationDraftStore.getSnapshot('side-idonly-1').map(a => a.id)).toEqual([keepAnn.id]);
        expect(mocks.updateSessionDraft).toHaveBeenCalledWith(
            'side-idonly-1',
            expect.stringContaining('Existing child draft\\n\\nFollow-up note'),
        );
        expect(mocks.flushSessionDraftsStorage).toHaveBeenCalled();
        expect(mocks.retireSideChatFirstTurnReceipt).toHaveBeenCalledWith(`sidechat-first-turn:${draft2.launchRequestId}`);

        // 3. V2R3-P1-4: Legacy v1 draft with agent-only output OR partial page (hasMoreOlder=true) holds without replay
        let draft3!: ReturnType<ReturnType<typeof useSideChatWorkspaceStore.getState>['openNewDraft']>;
        act(() => {
            draft3 = useSideChatWorkspaceStore.getState().openNewDraft('parent-1', { agent: 'claude', title: 'Partial Legacy' });
            useSideChatWorkspaceStore.getState().updateDraft('parent-1', draft3.id, {
                pendingTargetSessionId: 'side-partial-1',
                pendingTargetAttached: true,
                firstTurnProtocolVersion: 1,
                draftText: 'Legacy turn',
            });
            useSideChatWorkspaceStore.getState().setActiveTab('parent-1', draft3.id);
        });
        mocks.ensureMessagesLoaded.mockResolvedValueOnce(undefined);
        mocks.sessionMessages['side-partial-1'] = {
            isLoaded: true,
            messages: [{ kind: 'agent-text', id: 'a1', text: 'Agent replied to older user turn', createdAt: 20 }],
        };
        mocks.stageSessionMessage.mockClear();
        renderWs();
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.stageSessionMessage).not.toHaveBeenCalled();
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs.some(t => t.id === draft3.id && t.kind === 'sidechat-draft')).toBe(true);

        // 4. V2R3-P1-10: materializing=true publishes synchronously BEFORE legacy Codex refreshSessions awaits
        let resolveRefresh!: () => void;
        mocks.refreshSessions.mockImplementationOnce(() => new Promise<void>(resolve => { resolveRefresh = resolve; }));
        let draft4!: ReturnType<ReturnType<typeof useSideChatWorkspaceStore.getState>['openNewDraft']>;
        act(() => {
            draft4 = useSideChatWorkspaceStore.getState().openNewDraft('parent-1', { agent: 'codex', title: 'Locked Refresh' });
            useSideChatWorkspaceStore.getState().updateDraft('parent-1', draft4.id, {
                spawnOutcomeUnknown: true,
                draftText: 'Initial locked text',
            });
            useSideChatWorkspaceStore.getState().setActiveTab('parent-1', draft4.id);
        });
        renderWs();
        act(() => { (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click(); });
        await act(async () => { await Promise.resolve(); });
        const midRefreshTab = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs.find(t => t.id === draft4.id);
        expect(midRefreshTab?.kind === 'sidechat-draft' && midRefreshTab.materializing).toBe(true);
        await act(async () => { resolveRefresh(); });
    });

    it('applies the unified bottom inset, horizontal padding, and narrow compact fallback in standalone SideChatWorkspace drafts', () => {
        const parent = makeParentSession();
        mocks.sessions['parent-1'] = parent;
        act(() => {
            useSideChatWorkspaceStore.getState().openNewDraft('parent-1', { agent: 'codex', title: 'Panel Draft' });
        });
        act(() => {
            root.render(
                <SideChatWorkspace
                    parentRootSessionId="parent-1"
                    parentExecutionSessionId="parent-1"
                    parentConversationSessionIds={['parent-1']}
                    parentSession={parent}
                    active
                    canShowFilePanel
                    composerBottomInset={6}
                    onOpenFiles={vi.fn()}
                    onOpenCapabilities={vi.fn()}
                    renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`} />}
                    onTransferAnnotationsToTarget={vi.fn(async () => true)}
                />,
            );
        });
        const shell = document.querySelector('[data-testid="sidechat-draft-composer-shell"]') as HTMLDivElement;
        const composer = document.querySelector('[data-testid="composer-input-panel"]') as HTMLDivElement;
        expect(shell.style.paddingBottom).toBe('14px');
        expect(composer.getAttribute('data-horizontal-padding')).toBe('12');
        // Unmeasured jsdom pane (0x0) safely keeps secondary-pane compact=true and uncaps height until a short pane (< 760) is measured
        expect(composer.getAttribute('data-compact')).toBe('true');
        expect(composer.getAttribute('data-max-input-height')).toBe('');
        expect(composer.getAttribute('data-max-context-height')).toBe('');
    });

    it('wires draft onAddImages/onPickImages per agent capability, sends pasted/picked images on materialize, preserves on stage failure, blocks incompatible agent attachments, cleans up on close, and transfers post-acceptance follow-ups', async () => {
        const {
            clearSessionAttachmentDraft,
            getSessionAttachmentDraft,
        } = await import('@/hooks/useSessionAttachmentDraft.web');
        const { StagedAttachmentSaveError } = await import('@/sync/messageStagingQueue');
        const parent = makeParentSession();
        mocks.sessions['parent-1'] = parent;
        const renderWs = () => act(() => root.render(
            <SideChatWorkspace
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={parent}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`embedded-${id}`}>embedded:{id}</div>}
                onTransferAnnotationsToTarget={vi.fn()}
            />,
        ));
        renderWs();

        // 1. Open draft (inherits parent flavor 'antigravity' -> capability 'image-only'): uses pickImages
        act(() => (document.querySelector('[data-testid=sidechat-launcher-new]') as HTMLButtonElement).click());
        const draft1 = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0];
        if (draft1.kind !== 'sidechat-draft') throw new Error('expected draft');
        let composer = document.querySelector('[data-testid="composer-input-panel"]') as HTMLDivElement;
        expect(composer.dataset.disableContextPicker).toBe('true');
        expect(composer.dataset.hasOnAddImages).toBe('true');
        expect(composer.dataset.hasOnPickImages).toBe('true');
        expect(composer.dataset.imageAttachmentsOnly).toBe('true');
        await act(async () => { await mocks.lastComposerProps.onPickImages(); });
        expect(mocks.pickImages).toHaveBeenCalledTimes(1);

        // Switch to Claude -> capability 'all' uses pickAttachment
        act(() => { (document.querySelector('[data-testid=session-composer-agent-claude]') as HTMLButtonElement).click(); });
        composer = document.querySelector('[data-testid="composer-input-panel"]') as HTMLDivElement;
        expect(composer.dataset.imageAttachmentsOnly).toBe('false');
        expect(composer.dataset.hasOnAddImages).toBe('true');
        expect(composer.dataset.hasOnPickImages).toBe('true');
        act(() => { mocks.lastComposerProps.onPickImages(); });
        expect(mocks.pickAttachment).toHaveBeenCalledTimes(1);

        // Attach a non-image file on Claude then switch back to Antigravity -> blocked before spawning
        const pdfFile = { id: 'pdf-1', uri: 'blob:pdf', width: 0, height: 0, size: 100, name: 'spec.pdf', mimeType: 'application/pdf', kind: 'file' as const };
        act(() => mocks.lastComposerProps.onAddImages([pdfFile]));
        act(() => (document.querySelector('[data-testid=session-composer-agent-antigravity]') as HTMLButtonElement).click());
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.modalAlert).toHaveBeenCalledTimes(1);
        expect(mocks.materializeSideChatSession).not.toHaveBeenCalled();

        // Remove PDF and attach an image-only payload (empty text), verify retry preserves image on StagedAttachmentSaveError
        const img1 = { id: 'img-1', uri: 'blob:img1', width: 100, height: 80, size: 2048, name: 'mockup.png', mimeType: 'image/png', kind: 'image' as const };
        act(() => {
            mocks.lastComposerProps.onRemoveImage('pdf-1');
            mocks.lastComposerProps.onAddImages([img1]);
        });
        expect(getSessionAttachmentDraft(draft1.draftKey)).toEqual([img1]);

        mocks.materializeSideChatSession.mockResolvedValueOnce({ type: 'success', sessionId: 'side-img-1' });
        mocks.stageSessionMessage
            .mockRejectedValueOnce(new StagedAttachmentSaveError('storage full'))
            .mockResolvedValueOnce(undefined);
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        // Failed staging must keep the image attached for retry
        expect(document.querySelector('[data-testid=sidechat-draft-view]')).not.toBeNull();
        expect(getSessionAttachmentDraft(draft1.draftKey)).toEqual([img1]);
        expect(mocks.stageSessionMessage).toHaveBeenNthCalledWith(
            1,
            'side-img-1',
            '',
            [img1],
            'queue',
            expect.objectContaining({ literalDraft: true }),
        );

        // Retry succeeds -> image is sent and cleared from draft store, tab promotes with image filename title
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(mocks.materializeSideChatSession).toHaveBeenCalledTimes(1);
        expect(mocks.stageSessionMessage).toHaveBeenNthCalledWith(
            2,
            'side-img-1',
            '',
            [img1],
            'queue',
            expect.objectContaining({ literalDraft: true }),
        );
        expect(getSessionAttachmentDraft(draft1.draftKey)).toEqual([]);
        expect(document.querySelector('[data-testid=embedded-side-img-1]')).not.toBeNull();
        const promotedTab = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs.find(t => t.kind === 'sidechat-session' && t.sessionId === 'side-img-1');
        expect(promotedTab?.title).toBe('mockup.png');

        // 2. Gemini draft disables attach triggers and blocks sending inherited images
        let geminiDraft!: ReturnType<ReturnType<typeof useSideChatWorkspaceStore.getState>['openNewDraft']>;
        act(() => {
            geminiDraft = useSideChatWorkspaceStore.getState().openNewDraft('parent-1', { agent: 'gemini', title: 'Gemini Draft' });
            useSideChatWorkspaceStore.getState().setActiveTab('parent-1', geminiDraft.id);
        });
        renderWs();
        composer = document.querySelector('[data-testid="composer-input-panel"]') as HTMLDivElement;
        expect(composer.dataset.hasOnPickImages).toBe('false');
        expect(composer.dataset.hasOnAddImages).toBe('false');

        // 3. Closing a draft tab clears its in-memory attachment draft
        let closeDraft!: ReturnType<ReturnType<typeof useSideChatWorkspaceStore.getState>['openNewDraft']>;
        act(() => {
            closeDraft = useSideChatWorkspaceStore.getState().openNewDraft('parent-1', { agent: 'claude', title: 'Close Me' });
            useSideChatWorkspaceStore.getState().setActiveTab('parent-1', closeDraft.id);
        });
        renderWs();
        const closeImg = { id: 'close-img', uri: 'blob:close', width: 20, height: 20, size: 64, name: 'temp.png', mimeType: 'image/png', kind: 'image' as const };
        act(() => mocks.lastComposerProps.onAddImages([closeImg]));
        expect(getSessionAttachmentDraft(closeDraft.draftKey)).toEqual([closeImg]);
        await act(async () => {
            (document.querySelector(`[data-testid="sidechat-tab-close-${closeDraft.id}"]`) as HTMLButtonElement).click();
        });
        expect(getSessionAttachmentDraft(closeDraft.draftKey)).toEqual([]);

        // 4. Post-acceptance recovery transfers any remaining follow-up attachments to the promoted live session
        const { hashSideChatSubmittedText } = await import('./sideChatDraftPersistence.shared');
        let recoverDraft!: ReturnType<ReturnType<typeof useSideChatWorkspaceStore.getState>['openNewDraft']>;
        act(() => {
            recoverDraft = useSideChatWorkspaceStore.getState().openNewDraft('parent-1', { agent: 'claude', title: 'Recover Img' });
            const receipt = {
                version: 2 as const,
                submissionId: `sidechat-first-turn:${recoverDraft.launchRequestId}`,
                targetSessionId: 'side-img-recovered',
                submittedTextDigest: hashSideChatSubmittedText('First turn'),
                submittedAnnotations: [],
                acceptedAt: 1000,
            };
            mocks.firstTurnReceipts.set(receipt.submissionId, receipt);
            useSideChatWorkspaceStore.getState().updateDraft('parent-1', recoverDraft.id, {
                pendingTargetSessionId: 'side-img-recovered',
                pendingTargetAttached: true,
                firstTurnAccepted: true,
                acceptedFirstTurn: receipt,
                draftText: 'First turn',
            });
            useSideChatWorkspaceStore.getState().setActiveTab('parent-1', recoverDraft.id);
        });
        renderWs();
        const followUpImg = { id: 'followup-img', uri: 'blob:followup', width: 40, height: 40, size: 128, name: 'followup.png', mimeType: 'image/png', kind: 'image' as const };
        act(() => mocks.lastComposerProps.onAddImages([followUpImg]));
        await act(async () => {
            (document.querySelector('[data-testid=message-composer-send-button]') as HTMLButtonElement).click();
        });
        expect(getSessionAttachmentDraft(recoverDraft.draftKey)).toEqual([]);
        expect(getSessionAttachmentDraft('side-img-recovered')).toEqual([followUpImg]);
        clearSessionAttachmentDraft('side-img-recovered');
    });
});
