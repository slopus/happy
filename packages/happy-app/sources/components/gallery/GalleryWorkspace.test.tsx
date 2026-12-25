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
    galleryUrlListeners: new Set<() => void>(),
    setGalleryUrl: vi.fn((next: string | null) => {
        mocks.galleryUrl = next;
        mocks.galleryUrlListeners.forEach((l) => l());
    }),
    probeHealth: vi.fn(),
    popoverDismissOpts: null as null | { enabled: boolean; isInside: (target: Node) => boolean; onDismiss: () => void },
    openExternalUrl: vi.fn(async (_url: string) => undefined),
    linkingOpenURL: vi.fn(async (_url: string) => undefined),
    backHandlers: [] as Array<() => boolean>,
    appStateCurrent: 'active' as 'active' | 'background' | 'inactive',
    appStateListeners: [] as Array<(state: 'active' | 'background' | 'inactive') => void>,
    emitAppState(next: 'active' | 'background' | 'inactive') {
        mocks.appStateCurrent = next;
        for (const cb of [...mocks.appStateListeners]) cb(next);
    },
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
    Linking: {
        openURL: (url: string) => mocks.linkingOpenURL(url),
    },
    AppState: {
        get currentState() { return mocks.appStateCurrent; },
        addEventListener: (_event: string, cb: (state: 'active' | 'background' | 'inactive') => void) => {
            mocks.appStateListeners.push(cb);
            return {
                remove: () => {
                    const idx = mocks.appStateListeners.indexOf(cb);
                    if (idx !== -1) mocks.appStateListeners.splice(idx, 1);
                },
            };
        },
    },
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
vi.mock('@/sync/storage', async () => {
    const ReactModule = await import('react');
    return {
        useSettingMutable: () => [
            ReactModule.useSyncExternalStore(
                (listener) => {
                    mocks.galleryUrlListeners.add(listener);
                    return () => { mocks.galleryUrlListeners.delete(listener); };
                },
                () => mocks.galleryUrl,
            ),
            mocks.setGalleryUrl,
        ],
        useLocalSetting: (key: string) => (key === 'desktopSkinId' ? mocks.desktopSkinId : undefined),
    };
});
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

function findView(renderer: any, testID: string) {
    return renderer.root.find((node: any) => node.type === 'View' && node.props.testID === testID);
}

function collectText(node: any): string[] {
    if (!node) return [];
    if (typeof node === 'string' || typeof node === 'number') return [String(node)];
    if (Array.isArray(node)) return node.flatMap(collectText);
    if (node.children) return node.children.flatMap(collectText);
    return [];
}

function createFakeDomEvents() {
    const winListeners = new Map<string, Set<(event: any) => void>>();
    const docListeners = new Map<string, Set<(event: any) => void>>();
    let visibilityState: 'visible' | 'hidden' = 'visible';
    let docHasFocus = true;
    let hasModal = false;
    let activeTag = 'BODY';

    const fakeWindow = {
        addEventListener: (type: string, fn: (event: any) => void) => {
            if (!winListeners.has(type)) winListeners.set(type, new Set());
            winListeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: (event: any) => void) => {
            winListeners.get(type)?.delete(fn);
        },
        dispatch: (type: string, event: any = {}) => {
            for (const fn of [...(winListeners.get(type) ?? [])]) fn(event);
        },
    };

    const fakeDocument = {
        addEventListener: (type: string, fn: (event: any) => void) => {
            if (!docListeners.has(type)) docListeners.set(type, new Set());
            docListeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: (event: any) => void) => {
            docListeners.get(type)?.delete(fn);
        },
        dispatch: (type: string, event: any = {}) => {
            for (const fn of [...(docListeners.get(type) ?? [])]) fn(event);
        },
        querySelectorAll: () => (hasModal ? [{ getAttribute: () => 'true' }] : []),
        hasFocus: () => docHasFocus,
        get activeElement() { return { tagName: activeTag }; },
        get visibilityState() { return visibilityState; },
        setVisibility(next: 'visible' | 'hidden') {
            visibilityState = next;
            fakeDocument.dispatch('visibilitychange');
        },
        setHasFocus(next: boolean) { docHasFocus = next; },
        setHasModal(next: boolean) { hasModal = next; },
        setActiveTag(next: string) { activeTag = next; },
    };

    return { fakeWindow, fakeDocument, winListeners, docListeners };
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
        mocks.appStateCurrent = 'active';
        mocks.appStateListeners = [];
        vi.clearAllMocks();
        mocks.probeHealth.mockResolvedValue({ ok: true, assetCount: 353, title: 'Paws Gallery' });
        mocks.linkingOpenURL.mockResolvedValue(undefined);
    });

    afterEach(() => {
        mocks.themeListeners.clear();
        mocks.focusListeners.clear();
        mocks.galleryUrlListeners.clear();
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

    it('probes setup URL before saving: connects with zero double-probe on success, stays inline with warning + save-anyway on failure', async () => {
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });

        const input = () => renderer.root.findByProps({ testID: 'gallery-setup-url-input' });

        // Synchronous format validation blocks insecure HTTP without probing
        act(() => input().props.onChangeText('http://sample-host.tail1234.ts.net:8453'));
        await act(async () => {
            findPressable(renderer, 'gallery-setup-save').props.onPress();
            await Promise.resolve();
        });
        expect(mocks.probeHealth).not.toHaveBeenCalled();
        expect(mocks.setGalleryUrl).not.toHaveBeenCalled();
        expect(renderer.root.findByProps({ testID: 'gallery-setup-url-error' }).props.children).toBe('gallery.errorInsecure');

        // Unreachable *.ts.net keeps user on setup form without saving, shows Tailscale semantic warning + Save anyway
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
        act(() => input().props.onChangeText('sample-host.tail1234.ts.net:8453/'));
        await act(async () => {
            findPressable(renderer, 'gallery-setup-save').props.onPress();
            await Promise.resolve();
        });

        expect(mocks.probeHealth).toHaveBeenCalledTimes(1);
        expect(mocks.setGalleryUrl).not.toHaveBeenCalled();
        const warningBox = findView(renderer, 'gallery-setup-probe-warning');
        expect(flattenStyle(warningBox.props.style).backgroundColor)
            .toBe(appThemes.ginghamDark.colors.box.warning.background);
        const warningTitleNode = warningBox.find((n: any) => n.type === 'Text' && n.props.children === 'gallery.probeFailTailscaleTitle');
        expect(flattenStyle(warningTitleNode.props.style).color)
            .toBe(appThemes.ginghamDark.colors.markdown.alerts.warning.title);
        expect(findPressable(renderer, 'gallery-setup-save-anyway')).toBeTruthy();

        // Live theme switch updates warning box semantic tokens & AA title contrast in caramelLight
        act(() => { mocks.setTheme(appThemes.caramelLight); });
        const lightWarningBox = findView(renderer, 'gallery-setup-probe-warning');
        expect(flattenStyle(lightWarningBox.props.style).backgroundColor)
            .toBe(appThemes.caramelLight.colors.box.warning.background);
        const lightTitleNode = lightWarningBox.find((n: any) => n.type === 'Text' && n.props.children === 'gallery.probeFailTailscaleTitle');
        expect(flattenStyle(lightTitleNode.props.style).color)
            .toBe(appThemes.caramelLight.colors.markdown.alerts.warning.title);
        act(() => { mocks.setTheme(appThemes.ginghamDark); });

        // Editing input clears warning box
        act(() => input().props.onChangeText('sample-host.tail1234.ts.net:8453'));
        expect(renderer.root.findAllByProps({ testID: 'gallery-setup-probe-warning' })).toHaveLength(0);

        // Same-tick double submit only fires one probe AND loading primary button keeps ginghamDark accent (no caramel disabled leak)
        let resolveRetry: ((v: any) => void) | null = null;
        mocks.probeHealth.mockImplementationOnce(() => new Promise((resolve) => { resolveRetry = resolve; }));
        act(() => {
            findPressable(renderer, 'gallery-setup-save').props.onPress();
            findPressable(renderer, 'gallery-setup-save').props.onPress();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(2);
        expect(flattenStyle(findPressable(renderer, 'gallery-setup-save').props.style).backgroundColor)
            .toBe(appThemes.ginghamDark.colors.button.primary.background);

        await act(async () => {
            resolveRetry?.({ ok: true, assetCount: 353, title: 'Paws Gallery' });
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(2);
        expect(mocks.setGalleryUrl).toHaveBeenCalledExactlyOnceWith('https://sample-host.tail1234.ts.net:8453');
        expect(renderer.root.findByType('GalleryFrame').props.url).toBe('https://sample-host.tail1234.ts.net:8453');
        expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children)
            .toBe('gallery.statusConnectedCount:353');

        act(() => renderer.unmount());
    });

    it('allows Save URL anyway after failed pre-save probe and lands immediately on Tailscale offline card without re-probing', async () => {
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });

        act(() => renderer.root.findByProps({ testID: 'gallery-setup-url-input' }).props.onChangeText('https://sample-host.tail1234.ts.net:8453'));
        await act(async () => {
            findPressable(renderer, 'gallery-setup-save').props.onPress();
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(1);
        expect(mocks.setGalleryUrl).not.toHaveBeenCalled();

        await act(async () => {
            findPressable(renderer, 'gallery-setup-save-anyway').props.onPress();
            await Promise.resolve();
        });

        expect(mocks.setGalleryUrl).toHaveBeenCalledWith('https://sample-host.tail1234.ts.net:8453');
        expect(mocks.probeHealth).toHaveBeenCalledTimes(1);
        expect(renderer.root.findByProps({ testID: 'gallery-offline-card' })).toBeTruthy();
        expect(renderer.root.findByProps({ testID: 'gallery-tailscale-checklist' })).toBeTruthy();

        act(() => renderer.unmount());
    });

    it('probes health in popover before overwriting saved URL, cancels in-flight probe on close, and supports Save anyway', async () => {
        mocks.galleryUrl = 'https://sample-host.tail1234.ts.net:8453';
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(1);

        // Open popover and test an unreachable URL
        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        act(() => renderer.root.findByProps({ testID: 'gallery-popover-url-input' }).props.onChangeText('https://other-host.tail1234.ts.net:8453'));

        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'http-error' });
        await act(async () => {
            findPressable(renderer, 'gallery-popover-save').props.onPress();
            await Promise.resolve();
        });

        expect(mocks.setGalleryUrl).not.toHaveBeenCalled();
        expect(renderer.root.findByProps({ testID: 'gallery-url-popover' })).toBeTruthy();
        const popWarn = renderer.root.findByProps({ testID: 'gallery-popover-probe-warning' });
        expect(collectText(popWarn)).toContain('gallery.probeFailHttpTitle');
        expect(findPressable(renderer, 'gallery-popover-cancel')).toBeTruthy();

        // Start a slow probe, then close popover -> probe signal aborts and stale resolution does NOT save
        let resolveSlow: ((v: any) => void) | null = null;
        let capturedSignal: AbortSignal | undefined;
        mocks.probeHealth.mockImplementationOnce((_url: string, opts?: { signal?: AbortSignal }) => {
            capturedSignal = opts?.signal;
            return new Promise((resolve) => { resolveSlow = resolve; });
        });
        act(() => { findPressable(renderer, 'gallery-popover-save').props.onPress(); });
        expect(capturedSignal?.aborted).toBe(false);

        act(() => findPressable(renderer, 'gallery-popover-cancel').props.onPress());
        expect(capturedSignal?.aborted).toBe(true);
        await act(async () => {
            resolveSlow?.({ ok: true, assetCount: 99 });
            await Promise.resolve();
        });
        expect(mocks.setGalleryUrl).not.toHaveBeenCalled();

        // Reopen, fail probe once, and click Save anyway
        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        act(() => renderer.root.findByProps({ testID: 'gallery-popover-url-input' }).props.onChangeText('https://other-host.tail1234.ts.net:8453'));
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
        await act(async () => {
            findPressable(renderer, 'gallery-popover-save').props.onPress();
            await Promise.resolve();
        });
        await act(async () => {
            findPressable(renderer, 'gallery-popover-save-anyway').props.onPress();
            await Promise.resolve();
        });
        expect(mocks.setGalleryUrl).toHaveBeenCalledWith('https://other-host.tail1234.ts.net:8453');
        expect(renderer.root.findAllByProps({ testID: 'gallery-url-popover' })).toHaveLength(0);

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

    it('shows Tailscale offline guidance on Native with Open Tailscale launcher + graceful unavailable fallback, and neutral copy for non-Tailscale hosts', async () => {
        mocks.platformOS = 'android';
        mocks.isTablet = false;
        mocks.windowWidth = 390;
        mocks.galleryUrl = 'https://sample-host.tail1234.ts.net:8453';
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });

        expect(renderer.root.findByProps({ testID: 'gallery-offline-card' })).toBeTruthy();
        expect(renderer.root.findByProps({ testID: 'gallery-tailscale-checklist' })).toBeTruthy();
        expect(renderer.root.findByProps({ testID: 'gallery-auto-resume-hint' }).props.children)
            .toBe('gallery.autoResumeHintMobile');
        expect(renderer.root.findByProps({ testID: 'gallery-offline-secondary-links' })).toBeTruthy();

        // Click Open Tailscale on Android -> tries tailscale://navigate first
        await act(async () => {
            findPressable(renderer, 'gallery-open-tailscale').props.onPress();
            await Promise.resolve();
        });
        expect(mocks.linkingOpenURL).toHaveBeenCalledWith('tailscale://navigate');
        expect(renderer.root.findAllByProps({ testID: 'gallery-tailscale-launch-notice' })).toHaveLength(0);

        // If tailscale://navigate fails on Android, falls back to tailscale://
        mocks.linkingOpenURL.mockClear();
        mocks.linkingOpenURL.mockRejectedValueOnce(new Error('No Activity')).mockResolvedValueOnce(undefined);
        await act(async () => {
            findPressable(renderer, 'gallery-open-tailscale').props.onPress();
            await Promise.resolve();
        });
        expect(mocks.linkingOpenURL).toHaveBeenNthCalledWith(1, 'tailscale://navigate');
        expect(mocks.linkingOpenURL).toHaveBeenNthCalledWith(2, 'tailscale://');
        expect(renderer.root.findAllByProps({ testID: 'gallery-tailscale-launch-notice' })).toHaveLength(0);

        // When both schemes reject (Tailscale app not installed) -> shows graceful inline warning instead of throwing
        mocks.linkingOpenURL.mockRejectedValueOnce(new Error('No Activity')).mockRejectedValueOnce(new Error('No Activity'));
        await act(async () => {
            findPressable(renderer, 'gallery-open-tailscale').props.onPress();
            await Promise.resolve();
        });
        expect(collectText(renderer.root.findByProps({ testID: 'gallery-tailscale-launch-notice' })))
            .toContain('gallery.openTailscaleUnavailable');

        // Force-embed fallback still works from secondary links
        act(() => findPressable(renderer, 'gallery-offline-force-embed').props.onPress());
        expect(renderer.root.findByType('GalleryFrame').props.url).toBe('https://sample-host.tail1234.ts.net:8453');
        expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children).toBe('gallery.statusForced');
        act(() => renderer.unmount());

        // Non-Tailscale host must NOT show Tailscale checklist or Open Tailscale button
        mocks.galleryUrl = 'https://gallery.example.com:8453';
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });
        expect(renderer.root.findAllByProps({ testID: 'gallery-tailscale-checklist' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'gallery-open-tailscale' })).toHaveLength(0);
        expect(collectText(renderer.root.findByProps({ testID: 'gallery-offline-card' })))
            .toContain('gallery.offlineTitle');

        act(() => renderer.unmount());
    });

    it('auto-reconnects on Native AppState foreground resume ONLY when offline, focused, popover closed, and outside cooldown', async () => {
        mocks.platformOS = 'android';
        mocks.isTablet = false;
        mocks.windowWidth = 390;
        mocks.galleryUrl = 'https://sample-host.tail1234.ts.net:8453';
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });

        let now = 10_000;
        vi.spyOn(Date, 'now').mockImplementation(() => now);

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(1);
        expect(mocks.appStateListeners).toHaveLength(1);

        // Open popover -> AppState listener detaches so editing URL is never interrupted
        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        expect(mocks.appStateListeners).toHaveLength(0);
        act(() => findPressable(renderer, 'gallery-popover-cancel').props.onPress());
        expect(mocks.appStateListeners).toHaveLength(1);

        // Switch to background then back to active -> auto-probes once and fails
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
        await act(async () => {
            mocks.emitAppState('background');
            mocks.emitAppState('active');
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(2);

        // Immediate bounce within 2s cooldown is ignored
        now += 500;
        await act(async () => {
            mocks.emitAppState('background');
            mocks.emitAppState('active');
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(2);

        // After cooldown expires -> returning from Tailscale auto-reconnects to GalleryFrame!
        now += 3_000;
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery' });
        await act(async () => {
            mocks.emitAppState('background');
            mocks.emitAppState('active');
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(3);
        expect(renderer.root.findByType('GalleryFrame')).toBeTruthy();
        // Once connected, AppState listener unsubscribes completely
        expect(mocks.appStateListeners).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it('auto-reconnects on Web tab return, macOS menu-bar window focus return, and online event while offline', async () => {
        const { fakeWindow, fakeDocument, winListeners, docListeners } = createFakeDomEvents();
        vi.stubGlobal('window', fakeWindow);
        vi.stubGlobal('document', fakeDocument);

        let now = 20_000;
        vi.spyOn(Date, 'now').mockImplementation(() => now);

        mocks.galleryUrl = 'https://sample-host.tail1234.ts.net:8453';
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(1);

        // 1) Tab hidden -> visible auto-probes
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
        await act(async () => {
            fakeDocument.setVisibility('hidden');
            fakeDocument.setVisibility('visible');
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(2);

        // 2) macOS menu bar Tailscale toggle (window blur -> focus) auto-probes after cooldown
        now += 3_000;
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
        await act(async () => {
            fakeWindow.dispatch('blur');
            fakeWindow.dispatch('focus');
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(3);

        // 3) Network online event auto-reconnects to GalleryFrame and cleans up listeners
        now += 3_000;
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery' });
        await act(async () => {
            fakeWindow.dispatch('online');
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(4);
        expect(renderer.root.findByType('GalleryFrame')).toBeTruthy();
        expect(docListeners.get('visibilitychange')?.size ?? 0).toBe(0);
        expect(winListeners.get('online')?.size ?? 0).toBe(0);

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
        const { fakeWindow, fakeDocument } = createFakeDomEvents();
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

        // IME composing, repeat, or already defaultPrevented Escape must NOT close popover
        act(() => {
            fakeWindow.dispatch('keydown', { key: 'Escape', isComposing: true, keyCode: 229, preventDefault: vi.fn(), stopPropagation: vi.fn() });
            fakeWindow.dispatch('keydown', { key: 'Escape', isComposing: false, repeat: true, preventDefault: vi.fn(), stopPropagation: vi.fn() });
            fakeWindow.dispatch('keydown', { key: 'Escape', isComposing: false, defaultPrevented: true, preventDefault: vi.fn(), stopPropagation: vi.fn() });
        });
        expect(renderer.root.findByProps({ testID: 'gallery-url-popover' })).toBeTruthy();

        // Higher modal open above /gallery -> Escape must NOT be hijacked by background popover
        fakeDocument.setHasModal(true);
        const modalPrevent = vi.fn();
        act(() => {
            fakeWindow.dispatch('keydown', { key: 'Escape', isComposing: false, preventDefault: modalPrevent, stopPropagation: vi.fn() });
        });
        expect(modalPrevent).not.toHaveBeenCalled();
        expect(renderer.root.findByProps({ testID: 'gallery-url-popover' })).toBeTruthy();

        // Modal closes -> Escape closes popover cleanly
        fakeDocument.setHasModal(false);
        const preventDefault = vi.fn();
        const stopPropagation = vi.fn();
        const stopImmediatePropagation = vi.fn();
        act(() => {
            fakeWindow.dispatch('keydown', { key: 'Escape', isComposing: false, preventDefault, stopPropagation, stopImmediatePropagation });
        });
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(stopPropagation).toHaveBeenCalledTimes(1);
        expect(stopImmediatePropagation).toHaveBeenCalledTimes(1);
        expect(renderer.root.findAllByProps({ testID: 'gallery-url-popover' })).toHaveLength(0);

        // Window blur with activeElement=IFRAME dismisses popover
        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        expect(renderer.root.findByProps({ testID: 'gallery-url-popover' })).toBeTruthy();
        fakeDocument.setActiveTag('IFRAME');
        act(() => { fakeWindow.dispatch('blur'); });
        expect(renderer.root.findAllByProps({ testID: 'gallery-url-popover' })).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it('cancels stale setup probe when popover saves another URL, and cancels in-flight main probe on same-URL popover verify', async () => {
        // 1) Stale setup probe must be aborted when popover saves URL B
        let resolveSetupProbe: ((v: any) => void) | null = null;
        let setupSignal: AbortSignal | undefined;
        mocks.probeHealth.mockImplementationOnce((_url: string, opts?: { signal?: AbortSignal }) => {
            setupSignal = opts?.signal;
            return new Promise((resolve) => { resolveSetupProbe = resolve; });
        });

        let renderer: any;
        act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });
        act(() => renderer.root.findByProps({ testID: 'gallery-setup-url-input' }).props.onChangeText('https://stale-a.tail1234.ts.net:8453'));
        act(() => { findPressable(renderer, 'gallery-setup-save').props.onPress(); });
        expect(setupSignal?.aborted).toBe(false);

        // User opens popover and saves URL B instead
        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        act(() => renderer.root.findByProps({ testID: 'gallery-popover-url-input' }).props.onChangeText('https://fresh-b.tail1234.ts.net:8453'));
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 12, title: 'Fresh' });
        await act(async () => {
            findPressable(renderer, 'gallery-popover-save').props.onPress();
            await Promise.resolve();
        });
        expect(setupSignal?.aborted).toBe(true);
        expect(mocks.galleryUrl).toBe('https://fresh-b.tail1234.ts.net:8453');

        // Stale setup probe resolves later -> must NOT overwrite fresh-b
        await act(async () => {
            resolveSetupProbe?.({ ok: true, assetCount: 999, title: 'Stale' });
            await Promise.resolve();
        });
        expect(mocks.galleryUrl).toBe('https://fresh-b.tail1234.ts.net:8453');
        act(() => renderer.unmount());

        // 2) Same-URL popover verify aborts in-flight main probe so late timeout cannot kick user back offline
        mocks.galleryUrl = 'https://same-host.tail1234.ts.net:8453';
        let resolveMainProbe: ((v: any) => void) | null = null;
        let mainSignal: AbortSignal | undefined;
        mocks.probeHealth.mockImplementationOnce((_url: string, opts?: { signal?: AbortSignal }) => {
            mainSignal = opts?.signal;
            return new Promise((resolve) => { resolveMainProbe = resolve; });
        });

        act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });
        expect(mainSignal?.aborted).toBe(false);

        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery' });
        await act(async () => {
            findPressable(renderer, 'gallery-popover-save').props.onPress();
            await Promise.resolve();
        });
        expect(mainSignal?.aborted).toBe(true);
        expect(renderer.root.findByType('GalleryFrame')).toBeTruthy();

        // Delayed failure from aborted main probe must NOT flip phase back to offline
        await act(async () => {
            resolveMainProbe?.({ ok: false, reason: 'unreachable' });
            await Promise.resolve();
        });
        expect(renderer.root.findByType('GalleryFrame')).toBeTruthy();
        act(() => renderer.unmount());
    });

    it('triggers Web auto-reconnect when browser lost focus during probing before entering offline state', async () => {
        const { fakeWindow, fakeDocument } = createFakeDomEvents();
        vi.stubGlobal('window', fakeWindow);
        vi.stubGlobal('document', fakeDocument);

        let now = 30_000;
        vi.spyOn(Date, 'now').mockImplementation(() => now);

        mocks.galleryUrl = 'https://sample-host.tail1234.ts.net:8453';
        let resolveInitial: ((v: any) => void) | null = null;
        mocks.probeHealth.mockImplementationOnce(() => new Promise((resolve) => { resolveInitial = resolve; }));

        let renderer: any;
        act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });

        // User already clicked macOS menu bar while initial probe is still running
        fakeDocument.setHasFocus(false);
        await act(async () => {
            resolveInitial?.({ ok: false, reason: 'unreachable' });
            await Promise.resolve();
        });
        expect(renderer.root.findByProps({ testID: 'gallery-offline-card' })).toBeTruthy();

        // User returns focus to Chrome after turning on Tailscale -> auto-reconnects immediately!
        fakeDocument.setHasFocus(true);
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery' });
        await act(async () => {
            fakeWindow.dispatch('focus');
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(2);
        expect(renderer.root.findByType('GalleryFrame')).toBeTruthy();
        act(() => renderer.unmount());
    });
});
