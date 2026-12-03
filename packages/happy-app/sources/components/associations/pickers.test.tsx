// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ account: 'account-a', catalog: vi.fn() }));
vi.mock('react-native', async () => {
    const React = await import('react');
    return {
        View: React.forwardRef<HTMLDivElement, any>(({ children, testID }, ref) => <div ref={ref} data-testid={testID}>{children}</div>),
        ScrollView: ({ children }: any) => <div>{children}</div>,
        Pressable: React.forwardRef<HTMLButtonElement, any>(({ children, testID, onPress, disabled, accessibilityLabel, accessibilityState }, ref) => <button ref={ref} data-testid={testID} onClick={onPress} disabled={disabled} aria-label={accessibilityLabel} aria-expanded={accessibilityState?.expanded}>{children}</button>),
        TextInput: ({ value, onChangeText, onSubmitEditing, editable, accessibilityLabel, placeholder, testID }: any) => <input data-testid={testID} aria-label={accessibilityLabel} placeholder={placeholder} disabled={editable === false} value={value}
            onInput={event => onChangeText(event.currentTarget.value)} onChange={() => {}} onKeyDown={event => { if (event.key === 'Enter') onSubmitEditing?.(); }} />,
        ActivityIndicator: () => <span role="progressbar" />,
    };
});
vi.mock('@/components/StyledText', () => ({ Text: ({ children, accessibilityRole }: any) => <span role={accessibilityRole}>{children}</span> }));
vi.mock('@/components/fileWorkspace/WorkspaceButton', () => ({ WorkspaceButton: ({ label, onPress, disabled, testID }: any) => <button data-testid={testID} onClick={onPress} disabled={disabled}>{label}</button> }));
vi.mock('@/components/DesktopDialogFrame', () => ({ DesktopDialogFrame: ({ children, visible, title, onClose, testID }: any) => visible ? <>
    <button data-testid="picker-backdrop" onClick={onClose}>Backdrop</button>
    <div role="dialog" aria-label={title} data-testid={testID}><button data-testid="picker-close" onClick={onClose}>Close</button>{children}</div>
    </> : null }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('react-native-unistyles', () => ({ useUnistyles: () => ({ theme: { colors: { text: 'text', textSecondary: 'secondary', surface: 'surface', surfacePressed: 'pressed', surfaceSelected: 'selected', divider: 'divider' } } }) }));
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => true }));
vi.mock('@/sync/projectLibrary', () => ({ projectLibraryOwner: () => mocks.account, subscribeProjectLibrary: () => () => {}, getProjectLibraryRevision: () => 0, readLibraryItems: () => [] }));
vi.mock('@/sync/sessionAssociations.web', () => ({ loadGoalAssociationCatalog: mocks.catalog }));
vi.mock('@/text', () => ({ getCurrentLanguage: () => 'zh-Hans' }));
import { GoalAssociationPicker } from './GoalAssociationPicker.web';
import { FilmAssociationPicker } from './FilmAssociationPicker.web';
import { AssociationPickerFrame } from './AssociationPickerFrame.web';
import { goalAssociationKey } from './model';
import type { GoalAssociationSelection } from './types';

const project: GoalAssociationSelection = { kind: 'project', projectPath: '/goals/a', featurePath: '/goals/a', title: 'Alpha', projectTitle: 'Alpha' };
const feature: GoalAssociationSelection = { ...project, kind: 'feature', featurePath: '/goals/a/features/b', title: 'Beta', featureTitle: 'Beta' };
const task: GoalAssociationSelection = { ...feature, kind: 'task', taskId: 'GFT-abcd1234', title: 'Gamma' };
const page = (items: GoalAssociationSelection[], nextCursor?: string) => ({ items, revision: 'revision-1', complete: !nextCursor, warnings: [], nextCursor });
describe('association picker interactions', () => {
    let container: HTMLDivElement, root: Root;
    const get = (id: string) => { const element = container.querySelector<HTMLElement>(`[data-testid='${id}']`); if (!element) throw new Error(`Missing ${id}`); return element; };
    const click = async (id: string) => { await act(async () => get(id).click()); };
    const type = async (id: string, value: string) => { await act(async () => { const input = get(id) as HTMLInputElement; input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }); };
    const render = async (node: React.ReactNode) => { await act(async () => root.render(node)); };
    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; vi.resetAllMocks(); mocks.account = 'account-a';
        container = document.createElement('div'); document.body.append(container); root = createRoot(container);
    });
    afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
    it('opens all projects, expands in place and confirms each independently selected scope once', async () => {
        const selected = vi.fn(), close = vi.fn();
        mocks.catalog.mockImplementation(async (_machine, input) => input.featurePath ? page([task]) : input.projectPath ? page([feature]) : page([project]));
        await render(<GoalAssociationPicker visible machineId="m" onSelect={selected} onClose={close} />);
        expect(mocks.catalog).toHaveBeenCalledExactlyOnceWith('m', { limit: 50 });
        expect(container.querySelectorAll('[role=dialog]')).toHaveLength(1);
        await click(`goal-association-expand-${goalAssociationKey(project)}`);
        expect(container.textContent).toContain('Alpha'); expect(container.textContent).toContain('Beta');
        await click(`goal-association-expand-${goalAssociationKey(feature)}`);
        await click(`goal-association-select-${goalAssociationKey(task)}`);
        expect(selected).not.toHaveBeenCalled();
        await click(`goal-association-select-${goalAssociationKey(feature)}`);
        await click('goal-association-confirm');
        expect(selected).toHaveBeenCalledExactlyOnceWith(feature); expect(close).toHaveBeenCalledOnce();
    });
    it('searches across unloaded levels and shows the full task ancestry', async () => {
        mocks.catalog.mockImplementation(async (_machine, input) => page(input.query ? [task] : [project]));
        await render(<GoalAssociationPicker visible machineId="m" onSelect={vi.fn()} onClose={vi.fn()} />);
        await type('goal-association-search', 'GFT-abcd1234'); await click('goal-association-run-search');
        expect(mocks.catalog).toHaveBeenLastCalledWith('m', { query: 'GFT-abcd1234', limit: 50 });
        expect(container.textContent).toContain('Alpha / Beta · GFT-abcd1234');
        expect(container.querySelector(`[data-testid='goal-association-expand-${goalAssociationKey(task)}']`)).toBeNull();
    });
    it('appends explicit pagination and preserves the selection after a failed save', async () => {
        const more = { ...project, projectPath: '/goals/z', featurePath: '/goals/z', title: 'Zulu', projectTitle: 'Zulu' };
        mocks.catalog.mockImplementation(async (_machine, input) => input.cursor ? page([more]) : page([project], 'next-page'));
        const selected = vi.fn().mockRejectedValue(new Error('保存失败'));
        await render(<GoalAssociationPicker visible machineId="m" onSelect={selected} onClose={vi.fn()} />);
        await click('goal-association-more-root');
        expect(container.textContent).toContain('Alpha'); expect(container.textContent).toContain('Zulu');
        await click(`goal-association-select-${goalAssociationKey(more)}`); await click('goal-association-confirm');
        expect(container.querySelector('[role=alert]')?.textContent).toBe('保存失败');
        expect((get('goal-association-confirm') as HTMLButtonElement).disabled).toBe(false);
        expect(container.querySelector('[role=dialog]')).not.toBeNull();
    });
    it('discards late catalog replies after switching the machine', async () => {
        let resolve!: (value: ReturnType<typeof page>) => void;
        mocks.catalog.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValueOnce(page([{ ...project, title: 'New machine' }]));
        await render(<GoalAssociationPicker visible machineId="old" onSelect={vi.fn()} onClose={vi.fn()} />);
        await render(<GoalAssociationPicker visible machineId="new" onSelect={vi.fn()} onClose={vi.fn()} />);
        await act(async () => resolve(page([project])));
        expect(container.textContent).toContain('New machine'); expect(container.textContent).not.toContain('Alpha');
    });
    it('shows a catalog error and allows an explicit retry', async () => {
        mocks.catalog.mockRejectedValueOnce(new Error('机器离线')).mockResolvedValueOnce(page([project]));
        await render(<GoalAssociationPicker visible machineId="m" onSelect={vi.fn()} onClose={vi.fn()} />);
        expect(container.querySelector('[role=alert]')?.textContent).toBe('机器离线');
        await click('goal-association-refresh'); expect(container.textContent).toContain('Alpha');
    });
    it('only inspects a film on final confirmation and blocks duplicate replacement targets', async () => {
        const first = { projectId: 'a', projectPath: '/films/a', title: 'Film A' }, second = { projectId: 'b', projectPath: '/films/b', title: 'Film B' };
        const inspect = vi.fn().mockResolvedValue(first), selected = vi.fn(), load = vi.fn().mockResolvedValue({ projects: [first, second] });
        await render(<FilmAssociationPicker visible machineId="m" links={[first, second]} editingProjectId="a" loadProjects={load} inspectProject={inspect} onSelect={selected} onClose={vi.fn()} />);
        expect(inspect).not.toHaveBeenCalled(); expect(selected).not.toHaveBeenCalled();
        expect((get('film-association-select-b') as HTMLButtonElement).disabled).toBe(true);
        await click('film-association-confirm');
        expect(inspect).toHaveBeenCalledExactlyOnceWith('/films/a'); expect(selected).toHaveBeenCalledExactlyOnceWith(first);
    });
    it('ignores a stale film validation after an account change', async () => {
        const film = { projectId: 'a', projectPath: '/films/a', title: 'Film A' };
        let resolve!: (value: typeof film) => void;
        const inspect = vi.fn().mockReturnValueOnce(new Promise(done => { resolve = done; })), selected = vi.fn(), load = vi.fn().mockResolvedValue({ projects: [film] });
        const node = () => <FilmAssociationPicker visible machineId="m" loadProjects={load} inspectProject={inspect} onSelect={selected} onClose={vi.fn()} />;
        await render(node()); await click('film-association-select-a');
        await click('film-association-confirm');
        mocks.account = 'account-b'; await render(node());
        await act(async () => resolve(film)); expect(selected).not.toHaveBeenCalled();
    });
    it('protects pending submission from Escape and backdrop, traps Tab and returns focus on dismissal', async () => {
        const close = vi.fn(), trigger = document.createElement('button'); document.body.append(trigger); trigger.focus();
        const node = (pending: boolean, visible = true) => <AssociationPickerFrame title="Picker" visible={visible} pending={pending} onClose={close} testID="test-frame"><button data-testid="last-control">Confirm</button></AssociationPickerFrame>;
        await render(node(false)); get('picker-close').focus();
        await act(async () => get('picker-close').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })));
        expect(document.activeElement).toBe(get('last-control'));
        await render(node(true)); get('last-control').focus();
        await act(async () => get('last-control').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        await click('picker-backdrop'); expect(close).not.toHaveBeenCalled();
        await render(node(false)); get('last-control').focus();
        await act(async () => get('last-control').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
        expect(close).toHaveBeenCalledOnce();
        await render(node(false, false)); expect(document.activeElement).toBe(trigger); trigger.remove();
    });
    it('lets Chinese IME consume Escape without dismissing through the Modal keyup handler', async () => {
        const close = vi.fn();
        await render(<AssociationPickerFrame title="Picker" visible pending={false} onClose={close} testID="test-frame"><input data-testid="ime-input" /></AssociationPickerFrame>);
        const input = get('ime-input'); input.focus();
        const modalKeyUp = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
        document.addEventListener('keyup', modalKeyUp);
        await act(async () => {
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }));
            input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', isComposing: false, bubbles: true }));
        });
        expect(close).not.toHaveBeenCalled(); expect(document.activeElement).toBe(input);
        document.removeEventListener('keyup', modalKeyUp);
    });
});
