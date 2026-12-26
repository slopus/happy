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
    galleryFallbackUrl: null as string | null,
    galleryUrlListeners: new Set<() => void>(),
    setGalleryUrl: vi.fn((next: string | null) => {
        mocks.galleryUrl = next;
        mocks.galleryUrlListeners.forEach((l) => l());
    }),
    setGalleryFallbackUrl: vi.fn((next: string | null) => {
        mocks.galleryFallbackUrl = next;
        mocks.galleryUrlListeners.forEach((l) => l());
    }),
    probeHealth: vi.fn(),
    probeNetworkStatus: vi.fn(),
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

vi.mock('react-native', () => {
    class MockAnimatedValue {
        value: number;
        constructor(v: number) { this.value = v; }
        setValue(v: number) { this.value = v; }
        stopAnimation() {}
    }
    return {
        View: 'View',
        Text: 'Text',
        TextInput: 'TextInput',
        ScrollView: 'ScrollView',
        KeyboardAvoidingView: 'KeyboardAvoidingView',
        ActivityIndicator: 'ActivityIndicator',
        Animated: {
            Value: MockAnimatedValue,
            View: 'Animated.View',
            timing: (val: MockAnimatedValue, cfg: { toValue: number }) => ({
                start: (cb?: (res: { finished: boolean }) => void) => {
                    val.setValue(cfg.toValue);
                    cb?.({ finished: true });
                },
                stop: () => {},
            }),
            sequence: () => ({ start: () => {}, stop: () => {} }),
            loop: () => ({ start: () => {}, stop: () => {} }),
        },
        AccessibilityInfo: {
            isReduceMotionEnabled: async () => false,
            addEventListener: () => ({ remove: () => {} }),
        },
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
    };
});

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
        useSettingMutable: (key: string) => {
            const value = ReactModule.useSyncExternalStore(
                (listener) => {
                    mocks.galleryUrlListeners.add(listener);
                    return () => { mocks.galleryUrlListeners.delete(listener); };
                },
                () => (key === 'galleryFallbackUrl' ? mocks.galleryFallbackUrl : mocks.galleryUrl),
            );
            return [
                value,
                key === 'galleryFallbackUrl' ? mocks.setGalleryFallbackUrl : mocks.setGalleryUrl,
            ];
        },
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
        probeGalleryNetworkStatus: (...args: any[]) => mocks.probeNetworkStatus(...args),
    };
});

import { GalleryWorkspace } from './GalleryWorkspace';

function flattenStyle(style: any): Record<string, any> {
    if (!style) return {};
    if (typeof style === 'function') {
        return flattenStyle(style({ pressed: false, hovered: false }));
    }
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
        mocks.galleryFallbackUrl = null;
        mocks.popoverDismissOpts = null;
        mocks.backHandlers = [];
        mocks.appStateCurrent = 'active';
        mocks.appStateListeners = [];
        vi.clearAllMocks();
        mocks.probeHealth.mockResolvedValue({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 420 });
        mocks.probeNetworkStatus.mockResolvedValue(null);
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
        const pillStyle = flattenStyle(findPressable(renderer, 'gallery-status-pill').props.style);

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
        vi.useFakeTimers();
        try {
            fakeDocument.setHasFocus(false);
            await act(async () => {
                resolveInitial?.({ ok: false, reason: 'unreachable' });
                await Promise.resolve();
            });
            // During 900ms SW cache grace window on Web, GalleryFrame remains mounted briefly
            expect(renderer.root.findByType('GalleryFrame')).toBeTruthy();
            act(() => { vi.advanceTimersByTime(1000); });
            expect(renderer.root.findByProps({ testID: 'gallery-offline-card' })).toBeTruthy();
        } finally {
            vi.useRealTimers();
        }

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

    it('mounts GalleryFrame immediately without blocking on /health, hides /k/<token> in topbar, and handles strict-origin cache telemetry + diagnostics popover', async () => {
        const { fakeWindow, fakeDocument } = createFakeDomEvents();
        vi.stubGlobal('window', fakeWindow);
        vi.stubGlobal('document', fakeDocument);

        let resolveHealth: ((v: any) => void) | null = null;
        mocks.probeHealth.mockImplementationOnce(() => new Promise((resolve) => { resolveHealth = resolve; }));
        mocks.probeNetworkStatus.mockResolvedValueOnce({
            via: 'cloudflare',
            cfColo: 'LAX',
            cloudflare: { active: true, colo: 'LAX', clientLoginRequired: false, authMode: 'token-cookie' },
            tailscale: {
                available: true,
                backendState: 'Running',
                selfOnline: true,
                selfRelay: 'hkg',
                accountLabel: 'owner',
                peers: [{ hostName: 'Laptop', os: 'macOS', online: true, active: true, connection: 'relay', relay: 'sfo' }],
            },
            cache: { assetCount: 353, thumbFiles: 353, thumbBytes: 9_800_000, webpCount: 353, webpBytes: 9_800_000, webpAvailable: true },
            rttMs: 650,
        });

        mocks.galleryUrl = 'https://gallery.example.com/k/super-secret-key-999';
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });

        // GalleryFrame mounts IMMEDIATELY before /health resolves!
        const frame = renderer.root.findByType('GalleryFrame');
        expect(frame.props.url).toBe('https://gallery.example.com/k/super-secret-key-999');

        // Topbar hides /k/<token> and shows only safeDisplayUrl
        expect(renderer.root.findByProps({ testID: 'gallery-topbar-url' }).props.children).toBe('gallery.example.com');

        // Wrong-origin postMessage is ignored
        act(() => {
            fakeWindow.dispatch('message', {
                origin: 'https://evil.example',
                data: { type: 'paws-gallery:status', renderMs: 5, source: 'cache', assetCount: 999 },
            });
        });
        expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children).toBe('gallery.statusProbing');

        // Valid-origin postMessage immediately flips pill to instant cache state
        const postMessageMock = vi.fn();
        frame.props.iframeRef.current = { contentWindow: { postMessage: postMessageMock } };
        act(() => {
            fakeWindow.dispatch('message', {
                origin: 'https://gallery.example.com',
                source: frame.props.iframeRef.current.contentWindow,
                data: {
                    type: 'paws-gallery:status',
                    renderMs: 23,
                    source: 'cache',
                    assetCount: 353,
                    cachedThumbs: 353,
                    totalThumbs: 353,
                    cachedBytes: 9_800_000,
                    warming: false,
                },
            });
        });
        expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children)
            .toBe('gallery.statusInstantCount:353');

        // Even if background /health fails offline, cached GalleryFrame stays open and pill shows offline-cache fallback
        await act(async () => {
            resolveHealth?.({ ok: false, reason: 'unreachable' });
            await Promise.resolve();
        });
        expect(renderer.root.findByType('GalleryFrame')).toBeTruthy();
        expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children)
            .toBe('gallery.statusOfflineCacheCount:353');

        // Clicking status pill opens visual diagnostics popover with cache, DERP peer warning, and strict-origin commands
        await act(async () => {
            findPressable(renderer, 'gallery-status-pill').props.onPress();
            await Promise.resolve();
        });
        expect(mocks.probeNetworkStatus).toHaveBeenCalledTimes(1);
        const diagPopover = renderer.root.findByProps({ testID: 'gallery-diag-popover' });
        expect(diagPopover).toBeTruthy();
        expect(renderer.root.findByProps({ testID: 'gallery-diag-render-ms' }).props.children).toBe('23 ms');
        expect(renderer.root.findByProps({ testID: 'gallery-diag-offline-cache-alert' })).toBeTruthy();

        act(() => findPressable(renderer, 'gallery-diag-sync-button').props.onPress());
        expect(postMessageMock).toHaveBeenCalledWith(
            { type: 'paws-gallery:command', command: 'sync-now' },
            'https://gallery.example.com',
        );

        // Escape dismisses diagnostics popover
        act(() => {
            fakeWindow.dispatch('keydown', {
                key: 'Escape',
                preventDefault: vi.fn(),
                stopPropagation: vi.fn(),
            });
        });
        expect(renderer.root.findAllByProps({ testID: 'gallery-diag-popover' })).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it('renders explicit 401 auth-required offline card and supports setup channel mode switching', async () => {
        mocks.galleryUrl = null;
        mocks.galleryFallbackUrl = null;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });

        // Setup mode cards switch placeholder between Cloudflare and Tailscale
        expect(renderer.root.findByProps({ testID: 'gallery-setup-url-input' }).props.placeholder)
            .toBe('gallery.setupModeCloudflarePlaceholder');
        act(() => findPressable(renderer, 'gallery-setup-mode-tailscale').props.onPress());
        expect(renderer.root.findByProps({ testID: 'gallery-setup-url-input' }).props.placeholder)
            .toBe('gallery.setupModeTailscalePlaceholder');

        // 401 auth-required on saved URL switches to explicit lock card hiding token path
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'auth-required', statusCode: 401 });
        await act(async () => {
            mocks.setGalleryUrl('https://gallery.example.com/k/expired-token');
            await Promise.resolve();
        });
        const offlineCard = renderer.root.findByProps({ testID: 'gallery-offline-card' });
        const text = collectText(offlineCard);
        expect(text).toContain('gallery.offlineAuthTitle');
        expect(text).toContain('gallery.example.com');
        expect(text.join(' ')).not.toContain('expired-token');
        expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children)
            .toBe('gallery.statusAuthRequired');

        // Force-embed clears stale 401 offlineReason so diagnostics no longer shows auth alert
        act(() => findPressable(renderer, 'gallery-offline-force-embed').props.onPress());
        expect(renderer.root.findByType('GalleryFrame')).toBeTruthy();
        await act(async () => {
            findPressable(renderer, 'gallery-status-pill').props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findAllByProps({ testID: 'gallery-diag-auth-alert' })).toHaveLength(0);

        act(() => renderer.unmount());
    });

    it('keeps GalleryFrame alive during Web offline SW grace window until liveStatus arrives, and rejects null-source messages + triggers onLoadEnd handshake', async () => {
        const { fakeWindow, fakeDocument } = createFakeDomEvents();
        vi.stubGlobal('window', fakeWindow);
        vi.stubGlobal('document', fakeDocument);
        vi.useFakeTimers();

        try {
            mocks.galleryUrl = 'https://gallery.example.com/k/secret-token';
            mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });

            let renderer: any;
            await act(async () => {
                renderer = TestRenderer.create(<GalleryWorkspace />);
                await Promise.resolve();
            });

            // Fast /health failure keeps GalleryFrame mounted during grace window so SW shell can boot
            const frame = renderer.root.findByType('GalleryFrame');
            const postMessageMock = vi.fn();
            const frameWin = { postMessage: postMessageMock };

            // Without iframeRef.current attached yet, forged message with null/other source is ignored
            act(() => {
                fakeWindow.dispatch('message', {
                    origin: 'https://gallery.example.com',
                    source: null,
                    data: { type: 'paws-gallery:status', renderMs: 12, source: 'cache', assetCount: 353 },
                });
            });
            expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children)
                .toBe('gallery.statusOffline');

            // Attach iframeRef and trigger onLoadEnd -> sends get-status handshake to exact origin
            frame.props.iframeRef.current = { contentWindow: frameWin };
            act(() => frame.props.onLoadEnd());
            expect(postMessageMock).toHaveBeenCalledWith(
                { type: 'paws-gallery:command', command: 'get-status' },
                'https://gallery.example.com',
            );

            // SW boots and replies within grace window -> stays mounted even after 1000ms elapses!
            act(() => {
                fakeWindow.dispatch('message', {
                    origin: 'https://gallery.example.com',
                    source: frameWin,
                    data: {
                        type: 'paws-gallery:status',
                        renderMs: 19,
                        source: 'cache',
                        assetCount: 353,
                        cachedThumbs: 353,
                        totalThumbs: 353,
                        cachedBytes: 9_800_000,
                        warming: false,
                    },
                });
            });
            act(() => { vi.advanceTimersByTime(1200); });
            expect(renderer.root.findByType('GalleryFrame')).toBeTruthy();
            expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children)
                .toBe('gallery.statusOfflineCacheCount:353');

            // authExpired postMessage immediately cancels any probe and lands on 401 card
            act(() => {
                fakeWindow.dispatch('message', {
                    origin: 'https://gallery.example.com',
                    source: frameWin,
                    data: { type: 'paws-gallery:status', authExpired: true },
                });
            });
            expect(renderer.root.findByProps({ testID: 'gallery-offline-card' })).toBeTruthy();
            expect(collectText(renderer.root.findByProps({ testID: 'gallery-offline-card' })))
                .toContain('gallery.offlineAuthTitle');

            act(() => renderer.unmount());
        } finally {
            vi.useRealTimers();
        }
    });

    it('cancels in-flight diagnostics on popover close/switch, handles Tailscale/Native diagnostics accurately, and maps Native 401 WebView error cleanly', async () => {
        mocks.platformOS = 'android';
        mocks.isTablet = false;
        mocks.windowWidth = 390;
        mocks.galleryUrl = 'https://sample-host.tail1234.ts.net:8453';

        let mainSignal: AbortSignal | undefined;
        let resolveMain: ((v: any) => void) | null = null;
        mocks.probeHealth.mockImplementationOnce((_u: string, opts?: { signal?: AbortSignal }) => {
            mainSignal = opts?.signal;
            return new Promise((resolve) => { resolveMain = resolve; });
        });

        let renderer: any;
        act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });

        // Native WebView HTTP 401 error cancels main probe and shows 401 auth card (NOT Tailscale WebView error)
        act(() => renderer.root.findByType('GalleryFrame').props.onError(401));
        expect(mainSignal?.aborted).toBe(true);
        const offlineText = collectText(renderer.root.findByProps({ testID: 'gallery-offline-card' }));
        expect(offlineText).toContain('gallery.offlineAuthTitle');
        expect(offlineText).toContain('gallery.offlineAuthDescription');
        expect(offlineText).not.toContain('gallery.webViewLoadError');
        await act(async () => {
            resolveMain?.({ ok: true, assetCount: 353 });
            await Promise.resolve();
        });
        expect(renderer.root.findByProps({ testID: 'gallery-offline-card' })).toBeTruthy();

        // Reload and connect; open diagnostics on Native -> idle Tailscale peer does NOT trigger DERP alert, and server WebP readiness is shown instead of 0% client bar
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, rttMs: 95 });
        let diagSignal: AbortSignal | undefined;
        let resolveDiag: ((v: any) => void) | null = null;
        mocks.probeNetworkStatus.mockImplementationOnce((_t: any, opts?: { signal?: AbortSignal }) => {
            diagSignal = opts?.signal;
            return new Promise((resolve) => { resolveDiag = resolve; });
        });
        await act(async () => {
            findPressable(renderer, 'gallery-offline-retry').props.onPress();
            await Promise.resolve();
        });

        act(() => findPressable(renderer, 'gallery-status-pill').props.onPress());
        expect(renderer.root.findByProps({ testID: 'gallery-diag-popover' })).toBeTruthy();
        expect(diagSignal?.aborted).toBe(false);
        expect(renderer.root.findByProps({ testID: 'gallery-diag-rtt-ms' }).props.children).toBe('95 ms');
        expect(findPressable(renderer, 'gallery-diag-retest-button').props.accessibilityState.busy).toBe(true);

        // Closing via Android BackHandler aborts in-flight diagnostics probe
        expect(mocks.backHandlers).toHaveLength(1);
        act(() => { mocks.backHandlers[0](); });
        expect(diagSignal?.aborted).toBe(true);
        expect(renderer.root.findAllByProps({ testID: 'gallery-diag-popover' })).toHaveLength(0);

        // Stale aborted diag result ignored
        await act(async () => {
            resolveDiag?.(null);
            await Promise.resolve();
        });

        // Reopen with real Tailscale snapshot (idle peer only -> zero DERP alert, Tailscale channel label shown)
        mocks.probeNetworkStatus.mockResolvedValueOnce({
            via: 'tailscale',
            cfColo: null,
            cloudflare: { active: false, colo: null, clientLoginRequired: false, authMode: 'token-cookie' },
            tailscale: {
                available: true,
                backendState: 'Running',
                selfOnline: true,
                selfRelay: 'hkg',
                accountLabel: 'owner',
                peers: [{ hostName: 'IdleLaptop', os: 'macOS', online: true, active: false, connection: 'idle', relay: 'sfo' }],
            },
            cache: { assetCount: 353, thumbFiles: 353, thumbBytes: 9_800_000, webpCount: 353, webpBytes: 9_800_000, webpAvailable: true },
            rttMs: 90,
        });
        await act(async () => {
            findPressable(renderer, 'gallery-status-pill').props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findAllByProps({ testID: 'gallery-diag-derp-alert' })).toHaveLength(0);
        const chanText = collectText(renderer.root.findByProps({ testID: 'gallery-diag-channels-section' })).join(' ');
        expect(chanText).toContain('gallery.diagDirectLabel');
        expect(chanText).not.toContain('gallery.diagCfLabel');
        const cacheText = collectText(renderer.root.findByProps({ testID: 'gallery-diag-cache-section' })).join(' ');
        expect(cacheText).toContain('gallery.diagServerWebpReady');

        // Mutual exclusion: clicking Channel / URL button closes diag popover and opens URL popover
        act(() => findPressable(renderer, 'gallery-diag-config-button').props.onPress());
        expect(renderer.root.findAllByProps({ testID: 'gallery-diag-popover' })).toHaveLength(0);
        expect(renderer.root.findByProps({ testID: 'gallery-url-popover' })).toBeTruthy();

        act(() => renderer.unmount());
    });

    it('renders theme-native GallerySkeleton until frame loads or failsafe expires, injects/cleans Web preconnect, and hides sidebar on narrow screens', async () => {
        const { fakeWindow, fakeDocument } = createFakeDomEvents();
        const appendedLinks: any[] = [];
        const removedLinks: any[] = [];
        const domWithHead = {
            ...fakeDocument,
            createElement: (tag: string) => ({
                tagName: tag.toUpperCase(),
                rel: '',
                href: '',
                crossOrigin: '',
                attrs: {} as Record<string, string>,
                setAttribute(k: string, v: string) { this.attrs[k] = v; },
                remove() { removedLinks.push(this); },
            }),
            head: {
                appendChild: (node: any) => { appendedLinks.push(node); },
            },
        };
        vi.stubGlobal('window', fakeWindow);
        vi.stubGlobal('document', domWithHead);
        vi.useFakeTimers();

        try {
            mocks.galleryUrl = 'https://gallery.example.com/k/secret-token';
            mocks.windowWidth = 1280;
            let renderer: any;
            act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });

            // Preconnect links injected for target origin (credentialed nav + CORS, never includes /k/<token>)
            expect(appendedLinks).toHaveLength(2);
            expect(appendedLinks[0].rel).toBe('preconnect');
            expect(appendedLinks[0].href).toBe('https://gallery.example.com');
            expect(appendedLinks[1].rel).toBe('preconnect');
            expect(appendedLinks[1].href).toBe('https://gallery.example.com');
            expect(appendedLinks[1].crossOrigin).toBe('anonymous');

            // Skeleton overlay mounts immediately with desktop sidebar and active ginghamDark surface token
            const overlay = renderer.root.findByProps({ testID: 'gallery-skeleton-overlay' });
            expect(flattenStyle(overlay.props.style).backgroundColor).toBe(appThemes.ginghamDark.colors.groupped.background);
            expect(renderer.root.findByProps({ testID: 'gallery-skeleton-sidebar' })).toBeTruthy();

            // Photo skin uses OPAQUE readingSolid (never translucent readingWide) so loading iframe never bleeds through
            mocks.desktopSkinId = 'dreamskin';
            act(() => { mocks.setTheme(appThemes.dreamskinDark); });
            expect(flattenStyle(renderer.root.findByProps({ testID: 'gallery-skeleton-overlay' }).props.style).backgroundColor)
                .toBe(appThemes.dreamskinDark.colors.desktopSkin.readingSolid);

            // Narrow measured container width hides sidebar cleanly via onLayout
            act(() => {
                renderer.root.findByProps({ testID: 'gallery-skeleton-overlay' }).props.onLayout({
                    nativeEvent: { layout: { width: 620 } },
                });
            });
            expect(renderer.root.findAllByProps({ testID: 'gallery-skeleton-sidebar' })).toHaveLength(0);

            // Live theme switch back to caramelLight updates skeleton colors immediately
            mocks.desktopSkinId = 'default';
            act(() => { mocks.setTheme(appThemes.caramelLight); });
            expect(flattenStyle(renderer.root.findByProps({ testID: 'gallery-skeleton-overlay' }).props.style).backgroundColor)
                .toBe(appThemes.caramelLight.colors.groupped.background);

            // Firing onLoadEnd immediately dismisses skeleton
            act(() => renderer.root.findByType('GalleryFrame').props.onLoadEnd());
            expect(renderer.root.findAllByProps({ testID: 'gallery-skeleton-overlay' })).toHaveLength(0);

            // Reload re-shows skeleton; 6s failsafe releases it cleanly even if iframe stalls
            act(() => findPressable(renderer, 'gallery-reload-button').props.onPress());
            expect(renderer.root.findByProps({ testID: 'gallery-skeleton-overlay' })).toBeTruthy();
            act(() => { vi.advanceTimersByTime(6100); });
            expect(renderer.root.findAllByProps({ testID: 'gallery-skeleton-overlay' })).toHaveLength(0);

            // Unmount cleans up preconnect links
            act(() => renderer.unmount());
            expect(removedLinks).toHaveLength(2);

            // Mobile narrow screen hides skeleton sidebar rail
            mocks.platformOS = 'android';
            mocks.windowWidth = 390;
            act(() => { renderer = TestRenderer.create(<GalleryWorkspace />); });
            expect(renderer.root.findByProps({ testID: 'gallery-skeleton-overlay' })).toBeTruthy();
            expect(renderer.root.findAllByProps({ testID: 'gallery-skeleton-sidebar' })).toHaveLength(0);
            act(() => renderer.unmount());
        } finally {
            vi.useRealTimers();
        }
    });

    it('syncs live Paws semantic theme & photo-skin glass tokens to GalleryFrame strictly by origin without redundant churn', async () => {
        const { fakeWindow, fakeDocument } = createFakeDomEvents();
        vi.stubGlobal('window', fakeWindow);
        vi.stubGlobal('document', fakeDocument);

        mocks.galleryUrl = 'https://gallery.example.com/k/secret-token';
        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });

        const frame = () => renderer.root.findByType('GalleryFrame');
        const postMessageMock = vi.fn();
        const frameWin = { postMessage: postMessageMock };
        frame().props.iframeRef.current = { contentWindow: frameWin };

        // Before frameReady (about:blank), theme changes must NOT poison lastSentThemeRef or post prematurely
        act(() => { mocks.setTheme({ ...appThemes.ginghamDark }); });
        expect(postMessageMock).not.toHaveBeenCalled();

        // First paws-gallery:status arriving BEFORE onLoadEnd immediately sends paws-gallery:theme strictly to origin
        act(() => {
            fakeWindow.dispatch('message', {
                origin: 'https://gallery.example.com',
                source: frameWin,
                data: { type: 'paws-gallery:status', renderMs: 3, source: 'cache', assetCount: 353, warming: false },
            });
        });
        expect(postMessageMock).toHaveBeenCalledTimes(1);
        expect(postMessageMock).toHaveBeenLastCalledWith(
            { type: 'paws-gallery:theme', theme: frame().props.hostTheme },
            'https://gallery.example.com',
        );
        postMessageMock.mockClear();

        // Initial non-photo ginghamDark theme keeps solid background and exact semantic tokens
        expect(frame().props.transparentBackground).toBe(false);
        expect(frame().props.hostTheme).toMatchObject({
            mode: 'dark',
            photoSkin: false,
            bg: appThemes.ginghamDark.colors.groupped.background,
            railBg: appThemes.ginghamDark.colors.header.background,
            surface: appThemes.ginghamDark.colors.surface,
            border: appThemes.ginghamDark.colors.divider,
            accent: appThemes.ginghamDark.colors.accent,
            accentContrast: appThemes.ginghamDark.colors.button.primary.tint,
        });

        // onLoadEnd force-posts paws-gallery:theme strictly to activeTarget.origin BEFORE get-status
        act(() => frame().props.onLoadEnd());
        expect(postMessageMock).toHaveBeenNthCalledWith(
            1,
            { type: 'paws-gallery:theme', theme: frame().props.hostTheme },
            'https://gallery.example.com',
        );
        expect(postMessageMock).toHaveBeenNthCalledWith(
            2,
            { type: 'paws-gallery:command', command: 'get-status' },
            'https://gallery.example.com',
        );

        // Repeated paws-gallery:status events with unchanged theme must NOT spam redundant theme messages
        postMessageMock.mockClear();
        for (let i = 0; i < 3; i++) {
            act(() => {
                fakeWindow.dispatch('message', {
                    origin: 'https://gallery.example.com',
                    source: frameWin,
                    data: { type: 'paws-gallery:status', renderMs: 5, source: 'cache', assetCount: 353, warming: i < 2 },
                });
            });
        }
        expect(postMessageMock).not.toHaveBeenCalled();

        // Live switch to caramelLight immediately posts updated light semantic theme
        act(() => { mocks.setTheme(appThemes.caramelLight); });
        expect(postMessageMock).toHaveBeenCalledTimes(1);
        expect(postMessageMock).toHaveBeenLastCalledWith(
            {
                type: 'paws-gallery:theme',
                theme: expect.objectContaining({
                    mode: 'light',
                    photoSkin: false,
                    bg: appThemes.caramelLight.colors.groupped.background,
                    accent: appThemes.caramelLight.colors.accent,
                    accentContrast: appThemes.caramelLight.colors.button.primary.tint,
                }),
            },
            'https://gallery.example.com',
        );

        // Live switch to dreamskinDark Photo Skin enables transparent iframe + glass topbar while keeping solid --bg for toasts/inputs
        postMessageMock.mockClear();
        mocks.desktopSkinId = 'dreamskin';
        mocks.reducedTransparency = false;
        act(() => { mocks.setTheme(appThemes.dreamskinDark); });
        const photoTopbarStyle = flattenStyle(renderer.root.findByProps({ testID: 'gallery-topbar' }).props.style);
        expect(photoTopbarStyle.backgroundColor).toBe(appThemes.dreamskinDark.colors.desktopSkin.sidebar);
        expect(photoTopbarStyle.borderBottomColor).toBe(appThemes.dreamskinDark.colors.desktopSkin.border);
        expect(frame().props.transparentBackground).toBe(true);
        expect(postMessageMock).toHaveBeenCalledTimes(1);
        expect(postMessageMock).toHaveBeenLastCalledWith(
            {
                type: 'paws-gallery:theme',
                theme: expect.objectContaining({
                    mode: 'dark',
                    photoSkin: true,
                    bg: appThemes.dreamskinDark.colors.desktopSkin.readingSolid,
                    railBg: appThemes.dreamskinDark.colors.desktopSkin.sidebar,
                    headerBg: appThemes.dreamskinDark.colors.desktopSkin.sidebar,
                    surface: appThemes.dreamskinDark.colors.desktopSkin.readingCompact,
                    border: appThemes.dreamskinDark.colors.desktopSkin.border,
                    accent: appThemes.dreamskinDark.colors.accent,
                }),
            },
            'https://gallery.example.com',
        );

        // Reduced transparency under Photo Skin disables transparent iframe & uses reducedSidebar
        postMessageMock.mockClear();
        mocks.reducedTransparency = true;
        act(() => { mocks.setTheme({ ...appThemes.dreamskinDark }); });
        const reducedTopbarStyle = flattenStyle(renderer.root.findByProps({ testID: 'gallery-topbar' }).props.style);
        expect(reducedTopbarStyle.backgroundColor).toBe(appThemes.dreamskinDark.colors.desktopSkin.reducedSidebar);
        expect(reducedTopbarStyle.borderBottomColor).toBe(appThemes.dreamskinDark.colors.divider);
        expect(frame().props.transparentBackground).toBe(false);
        expect(postMessageMock).toHaveBeenCalledTimes(1);
        expect(postMessageMock).toHaveBeenLastCalledWith(
            {
                type: 'paws-gallery:theme',
                theme: expect.objectContaining({
                    photoSkin: false,
                    bg: appThemes.dreamskinDark.colors.desktopSkin.readingSolid,
                    railBg: appThemes.dreamskinDark.colors.desktopSkin.reducedSidebar,
                    surface: appThemes.dreamskinDark.colors.surface,
                    border: appThemes.dreamskinDark.colors.divider,
                }),
            },
            'https://gallery.example.com',
        );

        act(() => renderer.unmount());
    });

    it('suppresses false DERP alerts & unrelated Tailscale peers on Cloudflare, shows DERP only on relayed Tailscale, and hides warm button at 100% cache', async () => {
        const { fakeWindow, fakeDocument } = createFakeDomEvents();
        vi.stubGlobal('window', fakeWindow);
        vi.stubGlobal('document', fakeDocument);

        mocks.galleryUrl = 'https://gallery.example.com/k/secret-token';
        mocks.galleryFallbackUrl = 'https://macmini.tail1234.ts.net:8453';
        mocks.probeHealth.mockResolvedValue({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 520 });
        mocks.probeNetworkStatus.mockResolvedValueOnce({
            via: 'cloudflare',
            cfColo: 'LAX',
            cloudflare: { active: true, colo: 'LAX', clientLoginRequired: false, authMode: 'token-cookie' },
            tailscale: {
                available: true,
                backendState: 'Running',
                selfOnline: true,
                selfRelay: 'hkg',
                accountLabel: 'owner',
                peers: [
                    { hostName: 'Jacky', os: 'macOS', online: true, active: true, connection: 'relay', relay: 'sfo' },
                    { hostName: 'aliyun-happy', os: 'linux', online: true, active: true, connection: 'direct', relay: null },
                ],
            },
            cache: { assetCount: 353, thumbFiles: 353, thumbBytes: 9_100_000, webpCount: 353, webpBytes: 9_100_000, webpAvailable: true },
            rttMs: 796,
        });

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });

        // Send 100% cached telemetry from iframe
        const frame = renderer.root.findByType('GalleryFrame');
        const frameWin = { postMessage: vi.fn() };
        frame.props.iframeRef.current = { contentWindow: frameWin };
        act(() => {
            fakeWindow.dispatch('message', {
                origin: 'https://gallery.example.com',
                source: frameWin,
                data: {
                    type: 'paws-gallery:status',
                    renderMs: 5,
                    source: 'cache',
                    assetCount: 353,
                    cachedThumbs: 353,
                    totalThumbs: 353,
                    cachedBytes: 9_100_000,
                    warming: false,
                },
            });
        });

        await act(async () => {
            findPressable(renderer, 'gallery-status-pill').props.onPress();
            await Promise.resolve();
        });

        // Cloudflare route must NOT show DERP alert or unrelated Tailscale peer list
        expect(renderer.root.findAllByProps({ testID: 'gallery-diag-derp-alert' })).toHaveLength(0);
        const diagText = collectText(renderer.root.findByProps({ testID: 'gallery-diag-popover' })).join(' ');
        expect(diagText).not.toContain('aliyun-happy');
        expect(diagText).not.toContain('Jacky');
        expect(diagText).not.toContain('LAX');

        // 100% cached hides the redundant warm button
        expect(renderer.root.findAllByProps({ testID: 'gallery-diag-warm-button' })).toHaveLength(0);

        // Partial cache reveals the warm button again
        act(() => {
            fakeWindow.dispatch('message', {
                origin: 'https://gallery.example.com',
                source: frameWin,
                data: {
                    type: 'paws-gallery:status',
                    renderMs: 5,
                    source: 'cache',
                    assetCount: 353,
                    cachedThumbs: 148,
                    totalThumbs: 353,
                    cachedBytes: 3_800_000,
                    warming: false,
                },
            });
        });
        expect(findPressable(renderer, 'gallery-diag-warm-button')).toBeTruthy();

        // Manually switching to Tailscale fallback triggers fresh diagnostics; relayed Tailscale DOES show DERP alert
        mocks.probeNetworkStatus.mockResolvedValueOnce({
            via: 'tailscale',
            cfColo: null,
            cloudflare: { active: false, colo: null, clientLoginRequired: false, authMode: 'none' },
            tailscale: {
                available: true,
                backendState: 'Running',
                selfOnline: true,
                selfRelay: 'hkg',
                accountLabel: 'owner',
                peers: [
                    { hostName: 'Jacky', os: 'macOS', online: true, active: true, connection: 'relay', relay: 'sfo' },
                ],
            },
            cache: { assetCount: 353, thumbFiles: 353, thumbBytes: 9_100_000, webpCount: 353, webpBytes: 9_100_000, webpAvailable: true },
            rttMs: 385,
        });
        await act(async () => {
            findPressable(renderer, 'gallery-diag-switch-fallback').props.onPress();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(renderer.root.findByType('GalleryFrame').props.url).toBe('https://macmini.tail1234.ts.net:8453');
        expect(renderer.root.findByProps({ testID: 'gallery-diag-derp-alert' })).toBeTruthy();
        expect(findPressable(renderer, 'gallery-diag-switch-primary')).toBeTruthy();

        act(() => renderer.unmount());
    });

    it('fails over automatically from unreachable primary to fallback, supports in-place retry primary, and preserves primary offline cache if both fail', async () => {
        mocks.galleryUrl = 'https://gallery.example.com/k/secret-token';
        mocks.galleryFallbackUrl = 'https://macmini.tail1234.ts.net:8453';

        // 1) Primary unreachable -> auto-probes fallback -> switches to auto-fallback without re-probing fallback twice
        mocks.probeHealth
            .mockResolvedValueOnce({ ok: false, reason: 'unreachable' })
            .mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 42 });

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(mocks.probeHealth).toHaveBeenCalledTimes(2);
        expect(mocks.probeHealth).toHaveBeenNthCalledWith(1, 'https://gallery.example.com/k/secret-token', expect.any(Object));
        expect(mocks.probeHealth).toHaveBeenNthCalledWith(2, 'https://macmini.tail1234.ts.net:8453', expect.any(Object));
        expect(renderer.root.findByType('GalleryFrame').props.url).toBe('https://macmini.tail1234.ts.net:8453');
        expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children)
            .toBe('gallery.statusFallbackCount:353');
        expect(renderer.root.findByProps({ testID: 'gallery-topbar-url' }).props.children)
            .toBe('macmini.tail1234.ts.net:8453');

        // Open diag popover -> shows fallback alert + Try Primary action
        await act(async () => {
            findPressable(renderer, 'gallery-status-pill').props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findByProps({ testID: 'gallery-diag-fallback-alert' })).toBeTruthy();

        // Try Primary while still unreachable -> stays on fallback without unmounting frame and shows footnote
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
        await act(async () => {
            findPressable(renderer, 'gallery-diag-retry-primary-button').props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findByType('GalleryFrame').props.url).toBe('https://macmini.tail1234.ts.net:8453');
        expect(collectText(renderer.root.findByProps({ testID: 'gallery-diag-fallback-alert' })))
            .toContain('gallery.diagPrimaryStillUnreachable');

        // Try Primary once recovered -> switches seamlessly back to primary without redundant probe
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 310 });
        const callsBeforeRecovery = mocks.probeHealth.mock.calls.length;
        await act(async () => {
            findPressable(renderer, 'gallery-diag-retry-primary-button').props.onPress();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(callsBeforeRecovery + 1);
        expect(renderer.root.findByType('GalleryFrame').props.url).toBe('https://gallery.example.com/k/secret-token');
        expect(renderer.root.findAllByProps({ testID: 'gallery-diag-fallback-alert' })).toHaveLength(0);

        act(() => renderer.unmount());

        // 2) Primary 401 auth-required must NOT silently fail over to fallback
        mocks.probeHealth.mockReset();
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'auth-required', statusCode: 401 });
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(1);
        expect(collectText(renderer.root.findByProps({ testID: 'gallery-offline-card' })))
            .toContain('gallery.offlineAuthTitle');
        act(() => renderer.unmount());

        // 3) Both primary and fallback unreachable -> stays on primary origin (preserving SW offline cache)
        mocks.probeHealth.mockReset();
        mocks.probeHealth
            .mockResolvedValueOnce({ ok: false, reason: 'unreachable' })
            .mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
        vi.useFakeTimers();
        try {
            await act(async () => {
                renderer = TestRenderer.create(<GalleryWorkspace />);
                await Promise.resolve();
                await Promise.resolve();
            });
            act(() => { vi.advanceTimersByTime(1000); });
            expect(renderer.root.findByProps({ testID: 'gallery-topbar-url' }).props.children)
                .toBe('gallery.example.com');
            expect(renderer.root.findByProps({ testID: 'gallery-offline-card' })).toBeTruthy();
            act(() => renderer.unmount());
        } finally {
            vi.useRealTimers();
        }
    });

    it('validates & saves primary + optional fallback URLs in popover, clears both, and provides switch-to-primary escape when manual fallback is offline', async () => {
        mocks.galleryUrl = 'https://gallery.example.com/k/secret-token';
        mocks.galleryFallbackUrl = null;
        mocks.probeHealth.mockResolvedValue({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 280 });

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });

        // Open URL popover
        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());

        // Duplicate fallback URL is rejected without probing
        mocks.probeHealth.mockClear();
        act(() => renderer.root.findByProps({ testID: 'gallery-popover-fallback-input' }).props.onChangeText('https://gallery.example.com/k/secret-token'));
        await act(async () => {
            findPressable(renderer, 'gallery-popover-save').props.onPress();
            await Promise.resolve();
        });
        expect(mocks.probeHealth).not.toHaveBeenCalled();
        expect(renderer.root.findByProps({ testID: 'gallery-popover-fallback-error' }).props.children)
            .toBe('gallery.errorFallbackDuplicate');

        // Insecure http:// remote fallback is rejected
        act(() => renderer.root.findByProps({ testID: 'gallery-popover-fallback-input' }).props.onChangeText('http://macmini.tail1234.ts.net:8453'));
        await act(async () => {
            findPressable(renderer, 'gallery-popover-save').props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findByProps({ testID: 'gallery-popover-fallback-error' }).props.children)
            .toBe('gallery.errorInsecure');

        // Valid Tailscale fallback saves alongside verified primary (without requiring fallback to be currently reachable)
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 260 });
        act(() => renderer.root.findByProps({ testID: 'gallery-popover-fallback-input' }).props.onChangeText('macmini.tail1234.ts.net:8453'));
        await act(async () => {
            findPressable(renderer, 'gallery-popover-save').props.onPress();
            await Promise.resolve();
        });
        expect(mocks.galleryUrl).toBe('https://gallery.example.com/k/secret-token');
        expect(mocks.galleryFallbackUrl).toBe('https://macmini.tail1234.ts.net:8453');

        // Manual switch to unreachable fallback shows offline card with "Switch to primary" escape button
        mocks.platformOS = 'android';
        mocks.probeHealth.mockResolvedValueOnce({ ok: false, reason: 'unreachable' });
        await act(async () => {
            findPressable(renderer, 'gallery-status-pill').props.onPress();
            await Promise.resolve();
        });
        await act(async () => {
            findPressable(renderer, 'gallery-diag-switch-fallback').props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findByProps({ testID: 'gallery-offline-card' })).toBeTruthy();
        const escapeBtn = findPressable(renderer, 'gallery-offline-switch-primary');
        expect(escapeBtn).toBeTruthy();

        // Clicking escape button switches straight back to primary and connects
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 250 });
        await act(async () => {
            escapeBtn.props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findByType('GalleryFrame').props.url).toBe('https://gallery.example.com/k/secret-token');

        // Clearing URLs clears both galleryUrl and galleryFallbackUrl
        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        act(() => findPressable(renderer, 'gallery-popover-clear').props.onPress());
        expect(mocks.galleryUrl).toBeNull();
        expect(mocks.galleryFallbackUrl).toBeNull();

        act(() => renderer.unmount());
    });

    it('guards P0/P1 failover races: Native WebView error does not abort failover, mid-failover fallback clear does not hang, fallback edit cancels save probe, fallback promotion avoids double-probe, and external clear dismisses diag backdrop', async () => {
        // 1) P0: Native WebView non-auth error while failover probe is in flight must NOT abort failover
        mocks.platformOS = 'android';
        mocks.galleryUrl = 'https://gallery.example.com/k/secret-token';
        mocks.galleryFallbackUrl = 'https://macmini.tail1234.ts.net:8453';
        let resolveFallback: ((v: any) => void) | null = null;
        mocks.probeHealth
            .mockResolvedValueOnce({ ok: false, reason: 'unreachable' })
            .mockImplementationOnce(() => new Promise((resolve) => { resolveFallback = resolve; }));

        let renderer: any;
        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });
        // Native WebView fails fast on primary -> ignored while failover probe is still active
        act(() => renderer.root.findByType('GalleryFrame').props.onError(502));
        await act(async () => {
            resolveFallback?.({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 45 });
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(renderer.root.findByType('GalleryFrame').props.url).toBe('https://macmini.tail1234.ts.net:8453');
        expect(renderer.root.findByProps({ testID: 'gallery-status-text' }).props.children)
            .toBe('gallery.statusFallbackCount:353');

        // 2) P1: External clear while diagPopover is open on Native removes native backdrop & BackHandler
        await act(async () => {
            findPressable(renderer, 'gallery-status-pill').props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findByProps({ testID: 'gallery-native-popover-backdrop' })).toBeTruthy();
        expect(mocks.backHandlers).toHaveLength(1);
        act(() => {
            mocks.setGalleryUrl(null);
            mocks.setGalleryFallbackUrl(null);
        });
        expect(renderer.root.findAllByProps({ testID: 'gallery-native-popover-backdrop' })).toHaveLength(0);
        expect(mocks.backHandlers).toHaveLength(0);
        act(() => renderer.unmount());

        // 3) P1: Clearing savedFallbackUrl while failover probe is in flight falls through to offline (never hangs in probing)
        mocks.platformOS = 'android';
        mocks.galleryUrl = 'https://gallery.example.com/k/secret-token';
        mocks.galleryFallbackUrl = 'https://macmini.tail1234.ts.net:8453';
        resolveFallback = null;
        mocks.probeHealth.mockReset();
        mocks.probeHealth
            .mockResolvedValueOnce({ ok: false, reason: 'unreachable' })
            .mockImplementationOnce(() => new Promise((resolve) => { resolveFallback = resolve; }));

        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });
        act(() => { mocks.setGalleryFallbackUrl(null); });
        await act(async () => {
            resolveFallback?.({ ok: true, assetCount: 353 });
            await Promise.resolve();
        });
        expect(renderer.root.findByProps({ testID: 'gallery-offline-card' })).toBeTruthy();
        act(() => renderer.unmount());

        // 4) P1 & P2: Editing fallback cancels in-flight primary probe; saving fallback-only preserves reloadKey; promoting active fallback avoids double-probe
        mocks.platformOS = 'web';
        mocks.galleryUrl = 'https://gallery.example.com/k/secret-token';
        mocks.galleryFallbackUrl = null;
        mocks.probeHealth.mockReset();
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 240 });

        await act(async () => {
            renderer = TestRenderer.create(<GalleryWorkspace />);
            await Promise.resolve();
        });
        const initialReloadKey = renderer.root.findByType('GalleryFrame').props.reloadKey;

        // Open popover, start save probe, then edit fallback mid-flight -> cancels stale probe
        let saveSignal: AbortSignal | undefined;
        let resolveSaveProbe: ((v: any) => void) | null = null;
        mocks.probeHealth.mockImplementationOnce((_u: string, opts?: { signal?: AbortSignal }) => {
            saveSignal = opts?.signal;
            return new Promise((resolve) => { resolveSaveProbe = resolve; });
        });
        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        act(() => renderer.root.findByProps({ testID: 'gallery-popover-fallback-input' }).props.onChangeText('https://old-fb.tail1234.ts.net:8453'));
        act(() => { findPressable(renderer, 'gallery-popover-save').props.onPress(); });
        expect(saveSignal?.aborted).toBe(false);
        act(() => renderer.root.findByProps({ testID: 'gallery-popover-fallback-input' }).props.onChangeText('https://new-fb.tail1234.ts.net:8453'));
        expect(saveSignal?.aborted).toBe(true);
        await act(async () => {
            resolveSaveProbe?.({ ok: true, assetCount: 353 });
            await Promise.resolve();
        });
        expect(mocks.galleryFallbackUrl).toBeNull();

        // Save new fallback cleanly -> preserves existing connected GalleryFrame without bumping reloadKey
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 220 });
        await act(async () => {
            findPressable(renderer, 'gallery-popover-save').props.onPress();
            await Promise.resolve();
        });
        expect(mocks.galleryFallbackUrl).toBe('https://new-fb.tail1234.ts.net:8453');
        expect(renderer.root.findByType('GalleryFrame').props.reloadKey).toBe(initialReloadKey);

        // Manually switch to fallback, then promote fallback URL to Primary -> consumes verifiedSaveRef with ZERO duplicate probe!
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 40 });
        await act(async () => {
            findPressable(renderer, 'gallery-status-pill').props.onPress();
            await Promise.resolve();
        });
        await act(async () => {
            findPressable(renderer, 'gallery-diag-switch-fallback').props.onPress();
            await Promise.resolve();
        });
        expect(renderer.root.findByType('GalleryFrame').props.url).toBe('https://new-fb.tail1234.ts.net:8453');

        mocks.probeHealth.mockClear();
        mocks.probeHealth.mockResolvedValueOnce({ ok: true, assetCount: 353, title: 'Paws Gallery', rttMs: 35 });
        act(() => findPressable(renderer, 'gallery-config-button').props.onPress());
        act(() => renderer.root.findByProps({ testID: 'gallery-popover-url-input' }).props.onChangeText('https://new-fb.tail1234.ts.net:8453'));
        act(() => renderer.root.findByProps({ testID: 'gallery-popover-fallback-input' }).props.onChangeText('https://gallery.example.com/k/secret-token'));
        await act(async () => {
            findPressable(renderer, 'gallery-popover-save').props.onPress();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(mocks.probeHealth).toHaveBeenCalledTimes(1);
        expect(mocks.galleryUrl).toBe('https://new-fb.tail1234.ts.net:8453');
        expect(mocks.galleryFallbackUrl).toBe('https://gallery.example.com/k/secret-token');

        act(() => renderer.unmount());
    });
});
