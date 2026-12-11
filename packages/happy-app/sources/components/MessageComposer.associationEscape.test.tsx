// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Keep the real Web focus, Add menu, association actions and portal together.
// @ts-expect-error RN Web runtime is installed without a declarations package.
vi.mock('react-native', async () => import('react-native-web'));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null, Octicons: () => null }));
vi.mock('react-native-svg', () => ({ default: () => null, Path: () => null, Rect: () => null, Circle: () => null }));
vi.mock('react-native-unistyles', async () => {
    const { appThemes } = await import('@/themePacks'); const theme = appThemes.ginghamDark;
    return { useUnistyles: () => ({ theme }), StyleSheet: { hairlineWidth: 1, create: (factory: any) => typeof factory === 'function' ? factory(theme, {}) : factory } };
});
vi.mock('./MultiTextInput', async () => {
    const React = await import('react');
    return { MULTI_TEXT_INPUT_FONT_SIZE: 16, MULTI_TEXT_INPUT_LINE_HEIGHT: 22, MultiTextInput: React.forwardRef<any, any>((props, ref) => {
        const input = React.useRef<HTMLTextAreaElement>(null);
        React.useImperativeHandle(ref, () => ({ getText: () => input.current?.value ?? '', focus: () => input.current?.focus(), blur: () => input.current?.blur(), setTextAndSelection: vi.fn() }));
        return <textarea ref={input} defaultValue={props.defaultValue} data-testid="composer-draft" />;
    }) };
});
vi.mock('./ComposerContextHost', async () => import('./ComposerContextHost.web'));
vi.mock('./Shaker', async () => {
    const React = await import('react');
    return { Shaker: React.forwardRef<any, any>(({ children }, ref) => { React.useImperativeHandle(ref, () => ({ shake: vi.fn() })); return <>{children}</>; }) };
});
vi.mock('./AgentInputAttachmentStrip', () => ({ AgentInputAttachmentStrip: () => null }));
vi.mock('./DiscussionModeButton', () => ({ DiscussionModeButton: () => null }));
vi.mock('./SessionComposerModeSelector', () => ({ SessionComposerModeSelector: () => null }));
vi.mock('./LegacySessionComposerModeSelector', () => ({ SessionComposerModeSelector: () => null }));
vi.mock('./SessionComposerPermissionSelector', () => ({ SessionComposerPermissionSelector: () => null }));
vi.mock('./SessionComposerDirectorySelector', () => ({ SessionComposerDirectorySelector: () => null }));
vi.mock('./ComposerReferenceChips', () => ({ ComposerReferenceChips: () => null }));
vi.mock('./DesktopShortcutTooltip', () => ({ ComposerTooltip: () => null }));
vi.mock('./ComposerAgentAction', () => ({ ComposerAgentAction: () => null, getComposerAgentActionStyle: () => ({}) }));
vi.mock('./thinking/ThinkingMode', () => ({ ThinkingModeControl: () => null }));
vi.mock('./ComposerActionIcon', () => ({ ComposerActionIcon: () => null }));
vi.mock('./StatusDot', () => ({ StatusDot: () => null }));
vi.mock('./AgentInputAutocomplete', () => ({ AgentInputAutocomplete: () => null }));
vi.mock('./GitStatusBadge', () => ({ GitStatusBadge: () => null, useHasMeaningfulGitStatus: () => false }));
vi.mock('./haptics', () => ({ hapticsLight: vi.fn(), hapticsError: vi.fn() }));
vi.mock('./layout', () => ({ layout: { maxWidth: 800 } }));
vi.mock('./autocomplete/useActiveSuggestions', () => ({ useActiveSuggestions: () => [[], -1, vi.fn(), vi.fn()] }));
vi.mock('./codingAgents/CodingAgentIcon', () => ({ CodingAgentIcon: () => null }));
vi.mock('./plugins/pluginText', () => ({ resolvePluginText: () => '' }));
vi.mock('./autocomplete/contextItems', () => ({ contextPlugins: () => [], contextSessions: () => [], contextSites: () => [], filterContextItems: (items: any) => items }));
vi.mock('@/sync/storage', () => ({ useSetting: () => false, useSocketStatus: () => ({ status: 'connected' }), storage: (select: any) => select({ sessions: {}, sessionMessages: {}, machines: {} }) }));
vi.mock('@/hooks/usePlugins', () => ({ usePlugins: () => ({ plugins: [], loading: false, status: 'ready' }) }));
vi.mock('@/hooks/useComposerAbortConfirmation', () => ({ useComposerAbortConfirmation: () => ({ confirm: vi.fn(), handleEscape: vi.fn(), isArmed: false }) }));
vi.mock('@/hooks/useComposerSurface', () => ({ useComposerSurface: () => undefined }));
vi.mock('@/sync/suggestionFile', () => ({ searchFiles: async () => [] }));
vi.mock('@/utils/sessionUtils', () => ({ getSessionName: () => '' }));
vi.mock('@/utils/desktopNavigationLayout', () => ({ supportsDesktopComposerModeSelector: () => false }));
vi.mock('@/modal', () => ({ Modal: { alert: vi.fn() } }));
vi.mock('@/text', () => ({ getCurrentLanguage: () => 'zh-Hans', t: (key: string) => key }));
vi.mock('@/voice/volcengineDictationClient', () => ({ volcengineDictationClient: { start: vi.fn() } }));

import { MessageComposer } from './MessageComposer';
import { AssociationMenuSection } from './associations/AssociationMenuSection.web';
import { getKeyboardNavigationDirection } from '@/navigation/browserNavigation';

let root: Root, host: HTMLElement, globalEscape: (event: KeyboardEvent) => void;
beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    // Use the same direction classifier as the real window navigation listener.
    globalEscape = event => { if (getKeyboardNavigationDirection(event) === 'back') window.history.back(); };
    window.addEventListener('keydown', globalEscape);
});
afterEach(() => {
    act(() => root.unmount()); host.remove();
    window.removeEventListener('keydown', globalEscape); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const byId = (id: string) => {
    const element = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    if (!element) throw new Error(`Missing ${id}`);
    return element;
};
const film = { projectId: 'film-a', projectPath: '/films/a', title: 'Film A' };

it('keeps focus on + after an inline film removal unmounts its focused row, so Escape only closes the menu', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {}), removed = vi.fn(), send = vi.fn();
    function Harness() {
        const [films, setFilms] = React.useState([film]);
        return <MessageComposer mode="session" sessionId="s" initialValue="Keep this draft" placeholder="Message" onSend={send}
            associationMenuSection={<AssociationMenuSection goal={null} films={films} onAddGoal={vi.fn()} onEditGoal={vi.fn()} onRemoveGoal={vi.fn()}
                onAddFilm={vi.fn()} onEditFilm={vi.fn()} onRemoveFilm={id => { removed(id); setFilms([]); }} />} />;
    }
    await act(async () => root.render(<Harness />));
    const trigger = byId('composer-context-trigger'); await act(async () => trigger.focus());
    await act(async () => trigger.click());
    const remove = byId('association-remove-film-film-a'); await act(async () => remove.focus());
    expect(document.activeElement).toBe(remove);
    await act(async () => remove.click());
    expect(removed).toHaveBeenCalledExactlyOnceWith('film-a');
    expect(document.querySelector('[data-testid="association-remove-film-film-a"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.querySelector('[data-testid="composer-context-picker"]')).not.toBeNull();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    await act(async () => document.activeElement!.dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(true);
    expect(document.querySelector('[data-testid="composer-context-picker"]')).toBeNull();
    expect(back).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
    expect((byId('composer-draft') as HTMLTextAreaElement).value).toBe('Keep this draft');
});

it('leaves Escape owned by another overlay alone while the Add menu remains open', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {}), overlayEscape = vi.fn();
    await act(async () => root.render(<MessageComposer mode="session" sessionId="s" initialValue="" placeholder="Message" onSend={vi.fn()}
        associationMenuSection={<AssociationMenuSection goal={null} films={[]} onAddGoal={vi.fn()} onEditGoal={vi.fn()} onRemoveGoal={vi.fn()}
            onAddFilm={vi.fn()} onEditFilm={vi.fn()} onRemoveFilm={vi.fn()} />} />));
    await act(async () => byId('composer-context-trigger').click());
    const overlay = document.createElement('button'); document.body.append(overlay); await act(async () => overlay.focus());
    overlay.addEventListener('keydown', event => { overlayEscape(); event.preventDefault(); event.stopPropagation(); });
    await act(async () => overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(overlayEscape).toHaveBeenCalledOnce(); expect(back).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="composer-context-picker"]')).not.toBeNull();
    expect(document.activeElement).toBe(overlay); overlay.remove();
});
