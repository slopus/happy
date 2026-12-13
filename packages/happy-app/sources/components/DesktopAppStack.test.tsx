import * as React from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error narrow renderer harness
import TestRenderer from 'react-test-renderer';
const mocks = vi.hoisted(() => ({ state: {} as any, dispatch: vi.fn(), back: vi.fn(), descriptors: null as Record<string, any> | null, windowWidth: 1440 }));
vi.mock('react-native', () => ({ Image: 'Image', Modal: 'Modal', Platform: { OS: 'web' }, Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View', useWindowDimensions: () => ({ width: mocks.windowWidth }) }));
vi.mock('@react-navigation/native', () => ({
    createNavigatorFactory: (component: any) => () => ({ Navigator: component }),
    useNavigationBuilder: () => ({ state: mocks.state, descriptors: mocks.descriptors ?? Object.fromEntries(mocks.state.routes.map((route: any) => [route.key, { route, render: () => null, options: { headerTitle: route.name, headerRight: () => 'action' } }])), navigation: { dispatch: mocks.dispatch, goBack: mocks.back }, describe: vi.fn(), NavigationContent: React.Fragment }),
}));
vi.mock('@react-navigation/native-stack', () => ({ NativeStackView: ({ state, descriptors }: any) => React.createElement(
    'NativeStackView', { state, descriptors }, descriptors[state.routes[state.index].key]?.render(),
) }));
vi.mock('expo-router', () => ({ withLayoutContext: (component: any) => component }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('@/hooks/useDesktopWorkspaceLayout', () => ({ DesktopWorkspaceLayoutIsolation: ({ children }: any) => children }));
vi.mock('@/text', () => ({ t: (key: string) => key, getCurrentLanguage: () => 'en' }));
vi.mock('@/constants/Typography', () => ({ Typography: { default: () => ({}) } }));
vi.mock('react-native-unistyles', () => {
    const theme = { colors: { surface: 'surface', surfacePressed: 'pressed', divider: 'divider', shadow: { color: 'shadow' }, modal: { backdrop: 'rgba(0,0,0,.66)' }, header: { tint: 'tint', background: 'header' } } };
    return { StyleSheet: { create: (f: any) => f(theme), absoluteFill: {}, hairlineWidth: 1 }, useUnistyles: () => ({ theme }) };
});
import { DesktopStackNavigator, focusDesktopModalInitialTarget } from './DesktopAppStack';
import { navigateDesktopModalBack } from '@/navigation/desktopModalNavigation';
import { registerRoleFlowNavigation } from '@/navigation/roleFlowNavigation';
import { ToolDetailContentSizeContext } from './tools/ToolDetailLayout';
let renderer: any;
afterEach(() => {
    act(() => renderer?.unmount());
    mocks.descriptors = null;
    mocks.windowWidth = 1440;
    mocks.back.mockReset();
    mocks.dispatch.mockReset();
});

describe('desktop app stack presentation', () => {
    it('renders one copy of each plain rail page without changing history or the modal background', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const routes = [
            { key: 'home1', name: 'index' },
            { key: 'taskDetail', name: 'scheduled-tasks', params: { taskId: 'example' } },
            { key: 'tasks1', name: 'scheduled-tasks' },
            { key: 'home2', name: 'index', params: {} },
            { key: 'tasks2', name: 'scheduled-tasks' },
            { key: 'settings', name: 'settings/index' },
        ];
        mocks.state = { key: 'app', routes, index: 5, desktopModalBaseKey: 'tasks2' };
        act(() => { renderer = TestRenderer.create(<DesktopStackNavigator children={null} />); });
        const background = () => renderer.root.findAllByType('NativeStackView')[0].props.state;
        expect(background().routes.map((r: any) => r.key)).toEqual(['taskDetail', 'home2', 'tasks2']);
        expect(background().routes[background().index]).toBe(routes[4]);
        expect(mocks.state.routes).toHaveLength(6);

        // Browser Back can still restore the original route and its parameters.
        mocks.state = { key: 'app', routes: routes.slice(0, 3), index: 2 };
        act(() => renderer.update(<DesktopStackNavigator children={null} />));
        expect(background()).toBe(mocks.state);
        expect(background().routes[background().index].key).toBe('tasks1');
    });

    it('leaves the narrow Web stack intact and preserves parameterized project screens on desktop', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const routes = [
            { key: 'catalog1', name: 'projects' },
            { key: 'detail', name: 'projects', params: { project: '/example' } },
            { key: 'home', name: 'index' },
            { key: 'catalog2', name: 'projects' },
        ];
        mocks.state = { key: 'app', routes, index: 3 };
        mocks.windowWidth = 390;
        act(() => { renderer = TestRenderer.create(<DesktopStackNavigator children={null} />); });
        expect(renderer.root.findByType('NativeStackView').props.state).toBe(mocks.state);
        mocks.windowWidth = 1440;
        act(() => renderer.update(<DesktopStackNavigator children={null} />));
        expect(renderer.root.findByType('NativeStackView').props.state.routes).toEqual(routes.slice(1));
    });

    it('uses a bounded tool dialog and leaves the status to the detail body', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        mocks.state = { key: 'app', index: 1, routes: [
            { key: 'background', name: 'session/[id]', params: { id: 'original' } },
            { key: 'detail', name: 'session/[id]/message/[messageId]' },
        ], desktopModalBaseKey: 'background' };
        act(() => { renderer = TestRenderer.create(<DesktopStackNavigator children={null} />); });
        const panel = renderer.root.findByProps({ testID: 'desktop-modal-panel' });
        expect(panel.props.style[1]).toMatchObject({ maxWidth: 800, maxHeight: 640 });
        expect(JSON.stringify(renderer.toJSON())).not.toContain('action');
    });

    it('fits short tool content, caps long output, and ignores inactive detail measurements', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        mocks.state = { key: 'app', index: 1, routes: [
            { key: 'background', name: 'session/[id]', params: { id: 'original' } },
            { key: 'detail', name: 'session/[id]/message/[messageId]' },
        ], desktopModalBaseKey: 'background' };
        function ToolBody() {
            const report = React.useContext(ToolDetailContentSizeContext);
            return React.createElement('ToolBody', { report });
        }
        mocks.descriptors = Object.fromEntries(mocks.state.routes.map((route: any) => [route.key, {
            route, options: {}, render: () => route.key === 'detail' ? <ToolBody /> : null,
        }]));
        act(() => { renderer = TestRenderer.create(<DesktopStackNavigator children={null} />); });
        const report = renderer.root.findByType('ToolBody').props.report;
        act(() => report(210));
        expect(renderer.root.findByProps({ testID: 'desktop-modal-panel' }).props.style[2]).toEqual({ maxHeight: 268 });
        act(() => report(3200));
        expect(renderer.root.findByProps({ testID: 'desktop-modal-panel' }).props.style[2]).toEqual({ maxHeight: 640 });
        mocks.state = { ...mocks.state, routes: [...mocks.state.routes, { key: 'another', name: 'settings/index' }], index: 2 };
        mocks.descriptors = { ...mocks.descriptors!, another: { route: mocks.state.routes[2], options: {}, render: () => null } };
        act(() => renderer.update(<DesktopStackNavigator children={null} />));
        act(() => report(100));
        expect(renderer.root.findByProps({ testID: 'desktop-modal-panel' }).props.style[2]).toBe(false);
    });
    it('preserves focus already placed inside modal content before applying the close-button fallback', () => {
        const focus = vi.fn();
        const activeElement = {} as HTMLElement;
        const panel = {
            contains: vi.fn(() => true),
            querySelector: vi.fn(() => ({ focus })),
        } as unknown as HTMLElement;

        focusDesktopModalInitialTarget(panel, activeElement);

        expect(panel.contains).toHaveBeenCalledWith(activeElement);
        expect(panel.querySelector).not.toHaveBeenCalled();
        expect(focus).not.toHaveBeenCalled();
    });

    it('focuses the modal close button when content has not claimed focus', () => {
        const focus = vi.fn();
        const activeElement = {} as HTMLElement;
        const panel = {
            contains: vi.fn(() => false),
            querySelector: vi.fn(() => ({ focus })),
        } as unknown as HTMLElement;

        focusDesktopModalInitialTarget(panel, activeElement);

        expect(panel.querySelector).toHaveBeenCalledWith('[data-testid="desktop-modal-close"]');
        expect(focus).toHaveBeenCalledOnce();
    });

    it('renders only background outside and only descendants inside, including during close animation', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const background = { key: 'background', name: 'session/[id]', params: { id: 'original' } };
        mocks.state = { key: 'app', index: 2, routes: [background, { key: 'settings', name: 'settings/index' }, { key: 'profile', name: 'settings/profile' }], preloadedRoutes: [{ key: 'preload', name: 'dev/index' }], desktopModalBaseKey: 'background' };
        act(() => { renderer = TestRenderer.create(<DesktopStackNavigator children={null} />); });
        const stacks = renderer.root.findAllByType('NativeStackView');
        expect(stacks).toHaveLength(2);
        expect(stacks[0].props.state.routes).toEqual([background]);
        expect(stacks[1].props.state.routes.map((r: any) => r.key)).toEqual(['settings', 'profile']);
        expect(stacks[0].props.state.preloadedRoutes).toEqual([]);
        expect(stacks[1].props.state.preloadedRoutes).toEqual([]);
        expect(renderer.root.findByProps({ testID: 'desktop-modal-back' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'desktop-modal-backdrop' }).props.style[1]).toEqual({ backgroundColor: 'rgba(0,0,0,.66)' });
        expect(navigateDesktopModalBack(false)).toBe(true);
        expect(mocks.back).toHaveBeenCalled();
        act(() => renderer.root.findByProps({ testID: 'desktop-modal-close' }).props.onPress());
        expect(mocks.dispatch).toHaveBeenCalledWith({ type: 'CLOSE_DESKTOP_MODAL', target: 'app' });
        mocks.state = { ...mocks.state, routes: [background], index: 0, desktopModalBaseKey: undefined };
        act(() => renderer.update(<DesktopStackNavigator children={null} />));
        expect(renderer.root.findAllByType('NativeStackView')).toHaveLength(1);
        expect(navigateDesktopModalBack(false)).toBe(false);
    });

    it('renders the Device Environment title and content within Settings before returning to the background', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const background = { key: 'background', name: 'session/[id]', params: { id: 'original' } };
        const settings = { key: 'settings', name: 'settings/index' };
        const environment = { key: 'environment', name: 'settings/device-environment' };
        mocks.state = { key: 'app', index: 2, routes: [background, settings, environment], preloadedRoutes: [], desktopModalBaseKey: 'background' };
        mocks.descriptors = {
            background: { route: background, render: () => React.createElement('Text', null, 'Workspace content'), options: { headerTitle: 'Workspace' } },
            settings: { route: settings, render: () => React.createElement('Text', null, 'Settings content'), options: { headerTitle: 'Settings' } },
            environment: { route: environment, render: () => React.createElement('Text', null, 'Device Environment content'), options: { headerTitle: 'Device Environment' } },
        };

        act(() => { renderer = TestRenderer.create(<DesktopStackNavigator children={null} />); });
        expect(renderer.root.findAllByType('Text').map((node: any) => node.children.join(''))).toContain('Device Environment');
        expect(renderer.root.findAllByType('Text').map((node: any) => node.children.join(''))).toContain('Device Environment content');

        mocks.state = { ...mocks.state, index: 1, routes: [background, settings] };
        act(() => renderer.update(<DesktopStackNavigator children={null} />));
        expect(renderer.root.findAllByType('Text').map((node: any) => node.children.join(''))).toContain('Settings');
        expect(renderer.root.findAllByType('Text').map((node: any) => node.children.join(''))).toContain('Settings content');

        mocks.state = { ...mocks.state, index: 0, routes: [background], desktopModalBaseKey: undefined };
        act(() => renderer.update(<DesktopStackNavigator children={null} />));
        expect(renderer.root.findByType('Modal').props.visible).toBe(false);
        expect(renderer.root.findAllByType('Text').map((node: any) => node.children.join(''))).toContain('Workspace content');
    });

    it('renders T3-style left-right split layout for settings routes and switches sections via modal-scoped RESET', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const background = { key: 'background', name: 'session/[id]', params: { id: 'original' } };
        mocks.state = {
            key: 'app',
            index: 1,
            routes: [background, { key: 'settings', name: 'settings/index' }],
            preloadedRoutes: [],
            desktopModalBaseKey: 'background',
        };
        act(() => { renderer = TestRenderer.create(<DesktopStackNavigator children={null} />); });

        expect(renderer.root.findByProps({ testID: 'desktop-settings-split' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'desktop-settings-sidebar' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'desktop-settings-breadcrumb' })).toBeDefined();

        const panel = renderer.root.findByProps({ testID: 'desktop-modal-panel' });
        expect(panel.props.style[3]).toMatchObject({ maxWidth: 1120, maxHeight: 860, borderRadius: 16 });

        act(() => renderer.root.findByProps({ testID: 'desktop-settings-nav-language' }).props.onPress());
        expect(mocks.dispatch).toHaveBeenCalledWith({
            type: 'RESET',
            payload: { index: 0, routes: [{ name: 'settings/language' }] },
            target: 'app',
        });

        mocks.dispatch.mockClear();
        act(() => renderer.root.findByProps({ testID: 'desktop-settings-nav-machines' }).props.onPress());
        expect(mocks.dispatch).toHaveBeenCalledWith({
            type: 'RESET',
            payload: { index: 0, routes: [{ name: 'settings/index', params: { section: 'machines' } }] },
            target: 'app',
        });
    });

    it('keeps the settings sidebar visible on delegation-roles without duplicating its header', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const background = { key: 'background', name: 'session/[id]', params: { id: 'original' } };
        mocks.state = {
            key: 'app',
            index: 1,
            routes: [background, { key: 'roles', name: 'settings/delegation-roles' }],
            preloadedRoutes: [],
            desktopModalBaseKey: 'background',
        };
        act(() => { renderer = TestRenderer.create(<DesktopStackNavigator children={null} />); });

        expect(renderer.root.findByProps({ testID: 'desktop-settings-sidebar' })).toBeDefined();
        expect(renderer.root.findAllByProps({ testID: 'desktop-settings-breadcrumb' })).toHaveLength(0);
    });

    it('does not render the settings sidebar for non-settings desktop modals', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const background = { key: 'background', name: 'session/[id]', params: { id: 'original' } };
        mocks.state = {
            key: 'app',
            index: 1,
            routes: [background, { key: 'files', name: 'session/[id]/files', params: { id: 'original' } }],
            preloadedRoutes: [],
            desktopModalBaseKey: 'background',
        };
        act(() => { renderer = TestRenderer.create(<DesktopStackNavigator children={null} />); });

        expect(renderer.root.findAllByProps({ testID: 'desktop-settings-split' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'desktop-settings-sidebar' })).toHaveLength(0);
    });

    it('collapses the settings sidebar to compact icon rail below the 880px breakpoint', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        mocks.windowWidth = 820;
        const background = { key: 'background', name: 'session/[id]', params: { id: 'original' } };
        mocks.state = {
            key: 'app',
            index: 1,
            routes: [background, { key: 'settings', name: 'settings/appearance' }],
            preloadedRoutes: [],
            desktopModalBaseKey: 'background',
        };
        act(() => { renderer = TestRenderer.create(<DesktopStackNavigator children={null} />); });

        expect(renderer.root.findByProps({ testID: 'desktop-settings-compact-search' })).toBeDefined();
        const sidebar = renderer.root.findByProps({ testID: 'desktop-settings-sidebar' });
        expect(sidebar.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ width: 56 })]));

        // Resizing below 800px while the settings modal is already open preserves the compact split layout instead of trapping the user.
        mocks.windowWidth = 640;
        act(() => renderer.update(<DesktopStackNavigator children={null} />));
        expect(renderer.root.findByProps({ testID: 'desktop-settings-split' })).toBeDefined();
        expect(renderer.root.findByProps({ testID: 'desktop-settings-compact-search' })).toBeDefined();
    });

    it('honors DelegationRoleManager unsaved-draft close guard on sidebar switch and returns to settings on list back', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        const background = { key: 'background', name: 'session/[id]', params: { id: 'original' } };
        mocks.state = {
            key: 'app',
            index: 1,
            routes: [background, { key: 'roles', name: 'settings/delegation-roles' }],
            preloadedRoutes: [],
            desktopModalBaseKey: 'background',
        };
        act(() => { renderer = TestRenderer.create(<DesktopStackNavigator children={null} />); });

        const closeGuard = vi.fn();
        const unregister = registerRoleFlowNavigation({ owner: {}, back: vi.fn(), close: closeGuard });
        try {
            act(() => renderer.root.findByProps({ testID: 'desktop-settings-nav-language' }).props.onPress());
            expect(closeGuard).toHaveBeenCalledOnce();
            expect(mocks.dispatch).not.toHaveBeenCalled();
        } finally {
            unregister();
        }

        // On list view (no active role-flow back override), clicking Back returns to settings/index instead of closing the modal.
        expect(navigateDesktopModalBack(false)).toBe(true);
        expect(mocks.dispatch).toHaveBeenCalledWith({
            type: 'RESET',
            payload: { index: 0, routes: [{ name: 'settings/index' }] },
            target: 'app',
        });
    });
});

it('keeps exactly one Bots workspace when routes are removed and re-created', () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const mounted = vi.fn(), disposed = vi.fn();
    function Workspace() { React.useEffect(() => { mounted(); return disposed; }, []); return null; }
    const home = { key: 'home', name: 'index' };
    const update = (routes: any[]) => {
        mocks.state = { key: 'app', index: routes.length - 1, routes, preloadedRoutes: [] };
        mocks.descriptors = Object.fromEntries(routes.map(route => [route.key, { route, options: {}, render: () => route.name === 'bots' ? <Workspace /> : null }]));
        act(() => {
            if (renderer) renderer.update(<DesktopStackNavigator children={null} />);
            else renderer = TestRenderer.create(<DesktopStackNavigator children={null} />);
        });
    };
    renderer = null;
    update([home, { key: 'bots-first', name: 'bots' }]);
    expect(mounted).toHaveBeenCalledTimes(1);
    update([home]);
    expect(renderer.root.findByProps({ testID: 'persistent-bots-workspace' }).props.style[1].display).toBe('none');
    update([home, { key: 'bots-first', name: 'bots' }, { key: 'home2', name: 'index' }, { key: 'bots-second', name: 'bots' }]);
    expect(renderer.root.findByType('NativeStackView').props.state.routes.map((r: any) => r.key)).toEqual(['home2', 'bots-second']);
    expect(renderer.root.findByProps({ testID: 'persistent-bots-workspace' }).props.style[1].display).toBe('flex');
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(disposed).not.toHaveBeenCalled();
});
