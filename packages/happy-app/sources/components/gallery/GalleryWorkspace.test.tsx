import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not ship TypeScript declarations.
import TestRenderer from 'react-test-renderer';
import { appThemes } from '@/themePacks';
import { multiplyColorOpacity } from '@/utils/colorOpacity';

const mocks = vi.hoisted(() => ({
    theme: null as any,
    themeListeners: new Set<() => void>(),
    setTheme(next: any) {
        mocks.theme = next;
        mocks.themeListeners.forEach((l) => l());
    },
    isFocused: true,
    focusListeners: new Set<() => void>(),
    setFocused(next: boolean) {
        mocks.isFocused = next;
        mocks.focusListeners.forEach((l) => l());
    },
    desktopSkinId: 'default',
    reducedTransparency: false,
    platformOS: 'web' as 'web' | 'ios' | 'android',
    isTablet: true,
    windowWidth: 1280,
    galleryUrl: null as string | null,
    setGalleryUrl: vi.fn((next: string | null) => {
        mocks.galleryUrl = next;
    }),
    probeHealth: vi.fn(),
    popoverDismissOpts: null as null | { enabled: boolean; isInside: (target: Node) => boolean; onDismiss: () => void },
    openExternalUrl: vi.fn(async (_url: string) => undefined),
    backHandlers: [] as Array<() => boolean>,
}));

vi.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    TextInput: 'TextInput',
    ScrollView: 'ScrollView',
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    ActivityIndicator: 'ActivityIndicator',
    Pressable: React.forwardRef((props: any, ref: any) => {
        const resolvedStyle = typeof props.style === 'function' ? props.style({ pressed: false }) : props.style;
        const resolvedChildren = typeof props.children === 'function' ? props.children({ pressed: false }) : props.children;
        return React.createElement('Pressable', { ...props, ref, style: resolvedStyle }, resolvedChildren);
    }),
    Platform: {
        get OS() { return mocks.platformOS; },
        select: (obj: Record<string, any>) => obj[mocks.platformOS] ?? obj.default,
    },
    useWindowDimensions: () => ({ width: mocks.windowWidth, height: 800 }),
    BackHandler: {
        addEventListener: (_event: string, cb: () => boolean) => {
            mocks.backHandlers.push(cb);
            return {
                remove: () => {
                    const idx = mocks.backHandlers.indexOf(cb);
                    if (idx !== -1) mocks.backHandlers.splice(idx, 1);
                },
            };
        },
    },
}));

vi.mock('@react-navigation/native', async () => {
    const ReactModule = await import('react');
    return {
        useIsFocused: () => ReactModule.useSyncExternalStore(
            (listener) => {
                mocks.focusListeners.add(listener);
                return () => { mocks.focusListeners.delete(listener); };
            },
            () => mocks.isFocused,
        ),
    };
});
vi.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 20, left: 0 }),
}));

vi.mock('react-native-unistyles', async () => {
    const ReactModule = await import('react');
    return {
        useUnistyles: () => ({
            theme: ReactModule.useSyncExternalStore(
                (listener) => {
                    mocks.themeListeners.add(listener);
                    return () => { mocks.themeListeners.delete(listener); };
                },
                () => mocks.theme,
            ),
        }),
        StyleSheet: {
            hairlineWidth: 1,
            create: (factory: (theme: any) => any) => factory(appThemes.ginghamDark),
        },
    };
});

vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('@/constants/Typography', () => ({
    Typography: {
        default: () => ({}),
        mono: () => ({}),
    },
}));
vi.mock('@/text', () => ({
    t: (key: string, params?: Record<string, unknown>) => (
        params && 'count' in params ? `${key}:${params.count}` : key
    ),
}));
vi.mock('@/utils/responsive', () => ({
    useIsTablet: () => mocks.isTablet,
}));
vi.mock('@/utils/openExternalUrl', () => ({
    openExternalUrl: (url: string) => mocks.openExternalUrl(url),
}));
vi.mock('@/hooks/useReducedTransparency', () => ({
    useReducedTransparency: () => mocks.reducedTransparency,
}));
vi.mock('@/sync/storage', () => ({
    useSettingMutable: () => [mocks.galleryUrl, mocks.setGalleryUrl],
    useLocalSetting: (key: string) => (key === 'desktopSkinId' ? mocks.desktopSkinId : undefined),
}));
vi.mock('@/hooks/useWebPopoverDismiss', () => ({
    useWebPopoverDismiss: (opts: any) => {
        mocks.popoverDismissOpts = opts;
    },
}));
vi.mock('./GalleryFrame', () => ({
    GalleryFrame: (props: any) => React.createElement('GalleryFrame', props),
}));
vi.mock('./galleryUrl', async () => {
    const actual = await vi.importActual<typeof import('./galleryUrl')>('./galleryUrl');
    return {
        ...actual,
        probeGalleryHealth: (...args: any[]) => mocks.probeHealth(...args),
    };
});

import { GalleryWorkspace } from './GalleryWorkspace';

function flattenStyle(style: any): Record<string, any> {
    if (!style) return {};
    if (Array.isArray(style)) {
        return Object.assign({}, ...style.flat(Infinity).filter(Boolean).map(flattenStyle));
    }
    return typeof style === 'object' ? style : {};
}

function findPressable(renderer: any, testID: string) {
    return renderer.root.find((node: any) => node.type === 'Pressable' && node.props.testID === testID);
}

describe('GalleryWorkspace', () => {
    beforeEach(() => {
        mocks.theme = appThemes.ginghamDark;
        mocks.isFocused = true;
        mocks.desktopSkinId = 'default';
        mocks.reducedTransparency = false;
        mocks.platformOS = 'web';
        mocks.isTablet = true;
        mocks.windowWidth = 1280;
        mocks.galleryUrl = null;
        mocks.popoverDismissOpts = null;
        mocks.backHandlers = [];
        vi.clearAllMocks();
        mocks.probeHealth.mockResolvedValue({ ok: true, assetCount: 353, title: 'Paws Gallery' });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('renders setup card using non-default ginghamDark semantic tokens, reacts to live theme switch, and respects photo skins', () => {
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });

        const rootStyle = flattenStyle(renderer.root.findByProps({ testID: 'gallery-workspace' }).props.style);
        const topbarStyle = flattenStyle(renderer.root.findByProps({ testID: 'gallery-topbar' }).props.style);
        const cardStyle = flattenStyle(renderer.root.findByProps({ testID: 'gallery-setup-card' }).props.style);
        const inputStyle = flattenStyle(renderer.root.findByProps({ testID: 'gallery-setup-url-input' }).props.style);
        const saveBtnStyle = flattenStyle(findPressable(renderer, 'gallery-setup-save').props.style);
        const pillStyle = flattenStyle(renderer.root.findByProps({ testID: 'gallery-status-pill' }).props.style);

        expect(rootStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.groupped.background);
        expect(topbarStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.header.background);
        expect(topbarStyle.borderBottomColor).toBe(appThemes.ginghamDark.colors.divider);
        expect(cardStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.surface);
        expect(inputStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.input.background);
        expect(inputStyle.color).toBe(appThemes.ginghamDark.colors.input.text);
        expect(saveBtnStyle.backgroundColor).toBe(appThemes.ginghamDark.colors.button.primary.background);
        expect(pillStyle.backgroundColor).toBe(
            multiplyColorOpacity(appThemes.ginghamDark.colors.status.disconnected, 0.16),
        );

        // Live theme switch from ginghamDark to caramelLight without remounting
        act(() => { mocks.setTheme(appThemes.caramelLight); });
        expect(flattenStyle(renderer.root.findByProps({ testID: 'gallery-topbar' }).props.style).backgroundColor)
            .toBe(appThemes.caramelLight.colors.header.background);
        expect(flattenStyle(renderer.root.findByProps({ testID: 'gallery-setup-card' }).props.style).backgroundColor)
            .toBe(appThemes.caramelLight.colors.surface);
        expect(flattenStyle(findPressable(renderer, 'gallery-setup-save').props.style).backgroundColor)
            .toBe(appThemes.caramelLight.colors.button.primary.background);

        // Live photo skin switch uses desktopSkin.readingWide
        mocks.desktopSkinId = 'dreamskin';
        act(() => { mocks.setTheme(appThemes.dreamskinDark); });
        expect(flattenStyle(renderer.root.findByProps({ testID: 'gallery-workspace' }).props.style).backgroundColor)
            .toBe(appThemes.dreamskinDark.colors.desktopSkin.readingWide);

        act(() => renderer.unmount());
    });

    it('validates setup URL input and saves normalized URL to synced account settings', () => {
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });

        const input = renderer.root.findByProps({ testID: 'gallery-setup-url-input' });
        act(() => input.props.onChangeText('http://sample-host.tail1234.ts.net:8453'));
        act(() => findPressable(renderer, 'gallery-setup-save').props.onPress());
        expect(mocks.setGalleryUrl).not.toHaveBeenCalled();
        expect(renderer.root.findByProps({ testID: 'gallery-setup-url-error' }).props.children).toBe('gallery.errorInsecure');

        act(() => input.props.onChangeText('sample-host.tail1234.ts.net:8453/'));
        act(() => findPressable(renderer, 'gallery-setup-save').props.onPress());
        expect(mocks.setGalleryUrl).toHaveBeenCalledExactlyOnceWith('https://sample-host.tail1234.ts.net:8453');

        act(() => renderer.unmount());
    });

    it('probes health under configured base path and mounts GalleryFrame on success', async () => {
        mocks.galleryUrl = 'https://sample-host.tail1234.ts.net:8453/sub';
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });

        expect(mocks.probeHealth).toHaveBeenCalledWith(
            'https://sample-host.tail1234.ts.net:8453/sub',
            expect.objectContaining({ isWeb: true }),
        );
        const frame = renderer.root.findByType('GalleryFrame');
        expect(frame.props.url).toBe('https://sample-host.tail1234.ts.net:8453/sub');
        expect(frame.props.origin).toBe('https://sample-host.tail1234.ts.net:8453');
        expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children)
            .toBe('gallery.statusConnectedCount:353');

        act(() => renderer.unmount());
    });

    it('shows offline recovery card when health probe fails and allows force-embed fallback', async () => {
        mocks.galleryUrl = 'https://sample-host.tail1234.ts.net:8453';
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });

        expect(renderer.root.findByProps({ testID: 'gallery-offline-card' })).toBeTruthy();
        expect(renderer.root.findAllByType('GalleryFrame')).toHaveLength(0);

        act(() => findPressable(renderer, 'gallery-offline-force-embed').props.onPress());
        expect(renderer.root.findByType('GalleryFrame').props.url).toBe('https://sample-host.tail1234.ts.net:8453');
        expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children).toBe('gallery.statusForced');

        act(() => renderer.unmount());
    });

    it('preserves dirty draft across incidental outside-click dismiss, resets on Cancel, and exposes Web dialog ARIA', async () => {
        mocks.galleryUrl = 'https://sample-host.tail1234.ts.net:8453';
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });

        const configBtn = () => findPressable(renderer, 'gallery-config-button');
        expect(configBtn().props.accessibilityState.expanded).toBe(false);

        // Open popover
        act(() => configBtn().props.onPress());
        const popover = renderer.root.findByProps({ testID: 'gallery-url-popover' });
        expect(popover.props.role).toBe('dialog');
        expect(popover.props['aria-modal']).toBe(false);
        expect(flattenStyle(configBtn().props.style).backgroundColor)
            .toBe(appThemes.ginghamDark.colors.surfaceSelected);
        expect(mocks.popoverDismissOpts?.enabled).toBe(true);
        expect(renderer.root.findByType('GalleryFrame').props.dismissOverlayVisible).toBe(true);

        // Edit draft without saving, then dismiss via iframe scrim -> draft is preserved on reopen
        act(() => renderer.root.findByProps({ testID: 'gallery-popover-url-input' }).props.onChangeText('https://draft.ts.net:8453'));
        act(() => renderer.root.findByType('GalleryFrame').props.onDismissOverlay());
        expect(renderer.root.findAllByProps({ testID: 'gallery-url-popover' })).toHaveLength(0);

        act(() => configBtn().props.onPress());
        expect(renderer.root.findByProps({ testID: 'gallery-popover-url-input' }).props.value).toBe('https://draft.ts.net:8453');

        // Explicit Cancel discards draft and closes popover
        act(() => findPressable(renderer, 'gallery-popover-cancel').props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'gallery-url-popover' })).toHaveLength(0);
        act(() => configBtn().props.onPress());
        expect(renderer.root.findByProps({ testID: 'gallery-popover-url-input' }).props.value).toBe('https://sample-host.tail1234.ts.net:8453');

        // Clear URL resets setting to null
        act(() => findPressable(renderer, 'gallery-popover-clear').props.onPress());
        expect(mocks.setGalleryUrl).toHaveBeenCalledWith(null);

        act(() => renderer.unmount());
    });

    it('closes URL popover on Android hardware back, applies safe area bottom padding, and cleans up on blur', async () => {
        mocks.platformOS = 'android';
        mocks.isTablet = false;
        mocks.windowWidth = 390;
        mocks.galleryUrl = 'https://sample-host.tail1234.ts.net:8453';

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });

        expect(flattenStyle(renderer.root.findByProps({ testID: 'gallery-workspace' }).props.style).paddingBottom).toBe(20);

        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        expect(renderer.root.findByProps({ testID: 'gallery-url-popover' })).toBeTruthy();
        expect(renderer.root.findByProps({ testID: 'gallery-native-popover-backdrop' })).toBeTruthy();
        expect(mocks.backHandlers).toHaveLength(1);

        let handled = false;
        act(() => { handled = mocks.backHandlers[0](); });
        expect(handled).toBe(true);
        expect(renderer.root.findAllByProps({ testID: 'gallery-url-popover' })).toHaveLength(0);

        // Route blur cleans up open popover and unregisters BackHandler
        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        expect(mocks.backHandlers).toHaveLength(1);
        act(() => { mocks.setFocused(false); });
        expect(renderer.root.findAllByProps({ testID: 'gallery-url-popover' })).toHaveLength(0);
        expect(mocks.backHandlers).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it('closes URL popover on Escape on Web, ignores IME/higher modal Escape, and dismisses when focus enters iframe', async () => {
        const listeners = new Map<string, Set<(event: any) => void>>();
        const fakeWindow = {
            addEventListener: (type: string, fn: (event: any) => void) => {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type)!.add(fn);
            },
            removeEventListener: (type: string, fn: (event: any) => void) => {
                listeners.get(type)?.delete(fn);
            },
        };
        let hasModal = false;
        let activeTag = 'BODY';
        const fakeDocument = {
            querySelectorAll: () => (hasModal ? [{ getAttribute: () => 'true' }] : []),
            get activeElement() { return { tagName: activeTag }; },
        };
        vi.stubGlobal('window', fakeWindow);
        vi.stubGlobal('document', fakeDocument);

        mocks.galleryUrl = 'https://sample-host.tail1234.ts.net:8453';
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });

        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        expect(renderer.root.findByProps({ testID: 'gallery-url-popover' })).toBeTruthy();

        // IME composing Escape must NOT close popover
        act(() => {
            for (const fn of listeners.get('keydown') ?? []) {
                fn({ key: 'Escape', isComposing: true, keyCode: 229, preventDefault: vi.fn(), stopPropagation: vi.fn() });
            }
        });
        expect(renderer.root.findByProps({ testID: 'gallery-url-popover' })).toBeTruthy();

        // Higher modal open above /gallery -> Escape must NOT be hijacked by background popover
        hasModal = true;
        const modalPrevent = vi.fn();
        act(() => {
            for (const fn of listeners.get('keydown') ?? []) {
                fn({ key: 'Escape', isComposing: false, preventDefault: modalPrevent, stopPropagation: vi.fn() });
            }
        });
        expect(modalPrevent).not.toHaveBeenCalled();
        expect(renderer.root.findByProps({ testID: 'gallery-url-popover' })).toBeTruthy();

        // Modal closes -> Escape closes popover cleanly
        hasModal = false;
        const preventDefault = vi.fn();
        const stopPropagation = vi.fn();
        const stopImmediatePropagation = vi.fn();
        act(() => {
            for (const fn of listeners.get('keydown') ?? []) {
                fn({ key: 'Escape', isComposing: false, preventDefault, stopPropagation, stopImmediatePropagation });
            }
        });
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(stopPropagation).toHaveBeenCalledTimes(1);
        expect(stopImmediatePropagation).toHaveBeenCalledTimes(1);
        expect(renderer.root.findAllByProps({ testID: 'gallery-url-popover' })).toHaveLength(0);

        // Window blur with activeElement=IFRAME dismisses popover
        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        expect(renderer.root.findByProps({ testID: 'gallery-url-popover' })).toBeTruthy();
        activeTag = 'IFRAME';
        act(() => {
            for (const fn of listeners.get('blur') ?? []) fn({});
        });
        expect(renderer.root.findAllByProps({ testID: 'gallery-url-popover' })).toHaveLength(0);

        act(() => renderer.unmount());
    });
});
