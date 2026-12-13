// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    settings: {
        voiceDictationEnabled: true,
        voiceDictationMode: 'toggle',
        voiceDictationShortcut: 'Mod+E',
        voiceAssistantLanguage: 'zh-CN',
        voiceVolcengineVersion: 'v3-key',
        voiceVolcengineApiKey: 'test-key',
        voiceVolcengineAppId: null,
        voiceVolcengineAccessToken: null,
        voiceVolcengineResourceId: 'volc.seedasr.sauc.duration',
        voiceVolcengineCustomEndpoint: null,
    } as Record<string, any>,
    captureStops: [] as Array<ReturnType<typeof vi.fn>>,
    socketSessions: [] as Array<{
        finish: ReturnType<typeof vi.fn>;
        cancel: ReturnType<typeof vi.fn>;
        emit: (event: any) => void;
    }>,
    startCalls: 0,
}));

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (opts: Record<string, unknown>) => opts.web ?? opts.default },
    View: 'div',
}));
vi.mock('@/components/DesktopSettingsModalContext', () => ({
    useOptionalDesktopSettingsModal: () => null,
}));
vi.mock('@/components/haptics', () => ({
    hapticsLight: vi.fn(),
    hapticsError: vi.fn(),
}));
vi.mock('@/modal', () => ({
    Modal: { alert: vi.fn() },
}));
vi.mock('@/sync/storage', () => ({
    useSetting: (key: string) => mocks.settings[key],
}));
vi.mock('@/text', () => ({
    getCurrentLanguage: () => 'zh-Hans',
}));
vi.mock('./pcmAudioCapture', () => ({
    startPcmAudioCapture: vi.fn(async () => {
        mocks.startCalls += 1;
        const stop = vi.fn(async () => {});
        mocks.captureStops.push(stop);
        return { stop };
    }),
}));
vi.mock('./volcengineDictationClient', () => ({
    volcengineDictationClient: {
        start: vi.fn(async (_config: unknown, onEvent: (event: any) => void) => {
            const session = {
                sendAudio: vi.fn(),
                finish: vi.fn(),
                cancel: vi.fn(),
                emit: onEvent,
            };
            mocks.socketSessions.push(session);
            onEvent({ type: 'ready' });
            return session;
        }),
    },
}));

import {
    useComposerVoiceDictation,
    useDictatingSplitTabIds,
    type ComposerVoiceDictationController,
} from './useComposerVoiceDictation';

function PaneHarness({
    paneId,
    tabId,
    paneVisible = true,
    onController,
}: {
    paneId: string;
    tabId?: string;
    paneVisible?: boolean;
    onController: (ctrl: ComposerVoiceDictationController) => void;
}) {
    const contentRef = React.useRef<HTMLDivElement | null>(null);
    const inputRef = React.useRef<any>({
        getText: () => '',
        setTextAndSelection: vi.fn(),
        focus: vi.fn(),
        blur: vi.fn(),
    });
    const controller = useComposerVoiceDictation({
        inputRef,
        composerContentRef: contentRef as any,
        selection: { start: 0, end: 0 },
        paneVisible,
    });
    onController(controller);
    React.useLayoutEffect(() => {
        if (contentRef.current) {
            contentRef.current.getClientRects = () => (
                paneVisible ? [new DOMRect(0, 0, 300, 80)] : []
            ) as any;
        }
    }, [paneVisible]);
    return (
        <div
            data-testid={`body-${paneId}`}
            data-split-stage="root-1"
            data-split-pane={paneId}
            data-split-tab={tabId}
            style={{ display: paneVisible ? 'block' : 'none' }}
        >
            <div ref={contentRef} data-testid={`composer-${paneId}`}>
                <textarea data-testid={`input-${paneId}`} />
            </div>
        </div>
    );
}

let root: Root;
let mount: HTMLDivElement;

beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    mount = document.createElement('div');
    document.body.append(mount);
    root = createRoot(mount);
    mocks.captureStops = [];
    mocks.socketSessions = [];
    mocks.startCalls = 0;
});

afterEach(() => {
    act(() => root.unmount());
    mount.remove();
});

describe('useComposerVoiceDictation Orca split-pane routing & visibility lifecycle', () => {
    it('stops & finalizes dictation on pane visibility loss and keeps exclusive shortcut ownership until finalized (V3R1-P1-3)', async () => {
        const controllers: Record<string, ComposerVoiceDictationController> = {};
        const renderTree = (mainVisible: boolean) => (
            <div>
                <PaneHarness paneId="pane-main" paneVisible={mainVisible} onController={c => { controllers.main = c; }} />
                <PaneHarness paneId="pane-side" paneVisible onController={c => { controllers.side = c; }} />
            </div>
        );

        act(() => root.render(renderTree(true)));

        // Start toggle dictation in Main
        await act(async () => {
            await controllers.main.start();
        });
        expect(controllers.main.status).toBe('listening');
        expect(mocks.startCalls).toBe(1);

        // Hide Main (simulating switching Main's leaf to another tab): must call stop/finalize immediately!
        await act(async () => {
            root.render(renderTree(false));
        });
        expect(controllers.main.status).toBe('finishing');
        expect(mocks.captureStops[0]).toHaveBeenCalledTimes(1);
        expect(mocks.socketSessions[0].finish).toHaveBeenCalledTimes(1);

        // While Main is still finalizing, pressing the global shortcut MUST NOT start dictation in pane-side!
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true, cancelable: true }));
        });
        expect(controllers.side.status).toBe('idle');
        expect(mocks.startCalls).toBe(1);

        // Once Main finishes finalizing ('done'), pane-side can start normally via shortcut
        await act(async () => {
            mocks.socketSessions[0].emit({ type: 'done' });
        });
        expect(controllers.main.status).toBe('idle');
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true, cancelable: true }));
        });
        expect(controllers.side.status).toBe('listening');
        expect(mocks.startCalls).toBe(2);
    });

    it('routes voice shortcut to a pane after clicking its sibling Orca tab header via logical stage+pane ID (V3R1-P1-4)', async () => {
        const controllers: Record<string, ComposerVoiceDictationController> = {};
        act(() => root.render(
            <div>
                <div data-testid="header-main" data-split-stage="root-1" data-split-pane="pane-main">
                    <button type="button" data-testid="tab-main">Main</button>
                </div>
                <div data-testid="header-side" data-split-stage="root-1" data-split-pane="pane-side">
                    <button type="button" data-testid="tab-side">Side B</button>
                </div>
                <PaneHarness paneId="pane-main" onController={c => { controllers.main = c; }} />
                <PaneHarness paneId="pane-side" onController={c => { controllers.side = c; }} />
            </div>,
        ));

        // Interact with composer A (Main)
        const mainInput = document.querySelector('[data-testid=input-pane-main]') as HTMLTextAreaElement;
        act(() => {
            mainInput.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        });

        // Click already-active sibling header of pane B (Side), then invoke shortcut
        const sideTab = document.querySelector('[data-testid=tab-side]') as HTMLButtonElement;
        act(() => {
            sideTab.dispatchEvent(new Event('pointerdown', { bubbles: true }));
            sideTab.focus();
        });
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true, cancelable: true }));
        });
        expect(controllers.side.status).toBe('listening');
        expect(controllers.main.status).toBe('idle');

        // Stop Side, then click Main's sibling Orca tab header -> shortcut routes back to externally rendered Main!
        await act(async () => {
            controllers.side.cancel();
        });
        const mainTab = document.querySelector('[data-testid=tab-main]') as HTMLButtonElement;
        act(() => {
            mainTab.dispatchEvent(new Event('pointerdown', { bubbles: true }));
            mainTab.focus();
        });
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true, cancelable: true }));
        });
        expect(controllers.main.status).toBe('listening');
        expect(controllers.side.status).toBe('idle');
    });

    it('tracks dictating split tab IDs through finishing so sibling tab switches keep ASR owner mounted until finalization completes (V3R2-P1-3)', async () => {
        const controllers: Record<string, ComposerVoiceDictationController> = {};
        let observedTabs: ReadonlySet<string> = new Set();
        function Observer({ activeTab }: { activeTab: 'tab-1' | 'tab-2' }) {
            observedTabs = useDictatingSplitTabIds('root-1');
            const keepTab1 = activeTab === 'tab-1' || observedTabs.has('tab-1');
            return (
                <div>
                    {keepTab1 && (
                        <PaneHarness
                            paneId="pane-side"
                            tabId="tab-1"
                            paneVisible={activeTab === 'tab-1'}
                            onController={c => { controllers.tab1 = c; }}
                        />
                    )}
                    {activeTab === 'tab-2' && (
                        <PaneHarness
                            paneId="pane-side"
                            tabId="tab-2"
                            paneVisible
                            onController={c => { controllers.tab2 = c; }}
                        />
                    )}
                </div>
            );
        }

        act(() => root.render(<Observer activeTab="tab-1" />));
        await act(async () => {
            await controllers.tab1.start();
        });
        expect(observedTabs.has('tab-1')).toBe(true);

        // Switch to sibling tab-2: tab-1 stays mounted hidden, calls finish() (NOT cancel()), and releases only after 'done'!
        await act(async () => {
            root.render(<Observer activeTab="tab-2" />);
        });
        expect(observedTabs.has('tab-1')).toBe(true);
        expect(controllers.tab1.status).toBe('finishing');
        expect(mocks.socketSessions[0].finish).toHaveBeenCalledTimes(1);
        expect(mocks.socketSessions[0].cancel).not.toHaveBeenCalled();

        await act(async () => {
            mocks.socketSessions[0].emit({ type: 'done' });
        });
        expect(observedTabs.has('tab-1')).toBe(false);
    });

    it('suppresses late focus on hidden composer, rejects shortcut in composer-less split panes, and fences late ASR against independent draft replacements (V3R3-P1-3, V3R3-P1-4, V3R3-P1-5)', async () => {
        let draftText = 'initial';
        const focusSpy = vi.fn();
        const setTextSpy = vi.fn((text: string) => { draftText = text; });
        const controllers: Record<string, ComposerVoiceDictationController> = {};

        function StatefulPaneHarness({ paneId, paneVisible }: { paneId: string; paneVisible: boolean }) {
            const contentRef = React.useRef<HTMLDivElement | null>(null);
            const inputRef = React.useRef<any>({
                getText: () => draftText,
                setTextAndSelection: setTextSpy,
                focus: focusSpy,
                blur: vi.fn(),
            });
            const controller = useComposerVoiceDictation({
                inputRef,
                composerContentRef: contentRef as any,
                selection: { start: draftText.length, end: draftText.length },
                paneVisible,
            });
            controllers[paneId] = controller;
            React.useLayoutEffect(() => {
                if (contentRef.current) {
                    contentRef.current.getClientRects = () => (
                        paneVisible ? [new DOMRect(0, 0, 300, 80)] : []
                    ) as any;
                }
            }, [paneVisible]);
            return (
                <div data-split-stage="root-1" data-split-pane={paneId} style={{ display: paneVisible ? 'block' : 'none' }}>
                    <div ref={contentRef}><textarea data-testid={`ta-${paneId}`} /></div>
                </div>
            );
        }

        const renderTree = (mainVisible: boolean) => (
            <div>
                <StatefulPaneHarness paneId="pane-main" paneVisible={mainVisible} />
                <PaneHarness paneId="pane-side" paneVisible onController={c => { controllers.side = c; }} />
                <div data-split-stage="root-1" data-split-pane="pane-files">
                    <input data-testid="files-filter-input" />
                </div>
            </div>
        );

        act(() => root.render(renderTree(true)));

        // 1. V3R3-P1-4: Focus Files filter inside a composer-less split pane -> shortcut MUST NOT start pane-main or pane-side
        const filesFilter = document.querySelector('[data-testid=files-filter-input]') as HTMLInputElement;
        act(() => { filesFilter.focus(); });
        await act(async () => {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true, cancelable: true }));
        });
        expect(controllers['pane-main'].status).toBe('idle');
        expect(controllers.side.status).toBe('idle');
        expect(mocks.startCalls).toBe(0);

        // 2. V3R3-P1-3 + V3R3-P1-5: Start Main dictation, cover Main with a diff (paneVisible=false),
        //    independently replace draft text (Quick Prompt insert) before ASR finishes, then emit final + done!
        await act(async () => {
            await controllers['pane-main'].start();
        });
        expect(controllers['pane-main'].status).toBe('listening');

        await act(async () => {
            root.render(renderTree(false));
        });
        expect(controllers['pane-main'].status).toBe('finishing');

        // Independent replacement arrives while ASR is finalizing
        draftText = 'Quick Prompt Replacement';
        focusSpy.mockClear();
        setTextSpy.mockClear();

        await act(async () => {
            mocks.socketSessions[0].emit({ type: 'final', text: 'stale voice text' });
            mocks.socketSessions[0].emit({ type: 'done' });
        });
        // Late transcript MUST NOT overwrite the Quick Prompt replacement (V3R3-P1-5)
        expect(draftText).toBe('Quick Prompt Replacement');
        expect(setTextSpy).not.toHaveBeenCalled();
        // Late completion while obscured MUST NOT steal focus back into hidden Main input (V3R3-P1-3)
        expect(focusSpy).not.toHaveBeenCalled();
    });
});
