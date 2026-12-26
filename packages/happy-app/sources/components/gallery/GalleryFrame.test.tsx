import * as React from 'react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not ship TypeScript declarations.
import TestRenderer from 'react-test-renderer';
import { appThemes } from '@/themePacks';

const mocks = vi.hoisted(() => ({
    openExternalUrl: vi.fn(async (_url: string) => undefined),
    injectJavaScript: vi.fn((_script: string) => undefined),
}));

vi.mock('react-native', () => ({
    View: 'View',
    Pressable: 'Pressable',
    Platform: {
        OS: 'web',
        select: (obj: Record<string, any>) => obj.web ?? obj.default,
    },
}));
vi.mock('react-native-webview', async () => {
    const ReactModule = await import('react');
    const MockWebView = ReactModule.forwardRef((props: any, ref: any) => {
        ReactModule.useImperativeHandle(ref, () => ({
            injectJavaScript: (script: string) => mocks.injectJavaScript(script),
        }));
        return ReactModule.createElement('WebView', props);
    });
    return {
        WebView: MockWebView,
    };
});
vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({ theme: appThemes.ginghamDark }),
}));
vi.mock('@/utils/openExternalUrl', () => ({
    openExternalUrl: (url: string) => mocks.openExternalUrl(url),
}));

import { GalleryFrame as WebGalleryFrame } from './GalleryFrame.web';
import { GalleryFrame as NativeGalleryFrame } from './GalleryFrame';

describe('GalleryFrame (Web & Native)', () => {
    it('renders sandboxed cross-origin iframe with write-only clipboard permission, no-referrer, and dismiss scrim on Web', () => {
        const onDismiss = vi.fn();
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <WebGalleryFrame
                    dismissOverlayVisible
                    onDismissOverlay={onDismiss}
                    origin="https://sample-host.tail1234.ts.net:8453"
                    reloadKey={1}
                    title="Paws Gallery"
                    url="https://sample-host.tail1234.ts.net:8453"
                />,
            );
        });

        const iframe = renderer.root.findByProps({ 'data-testid': 'gallery-iframe' });
        expect(iframe.props.src).toBe('https://sample-host.tail1234.ts.net:8453');
        expect(iframe.props.allow).toBe('clipboard-write; local-network-access');
        expect(iframe.props.allow).not.toContain('clipboard-read');
        expect(iframe.props.sandbox).toContain('allow-scripts');
        expect(iframe.props.sandbox).not.toContain('allow-top-navigation');
        expect(iframe.props.referrerPolicy).toBe('no-referrer');
        expect(iframe.props.style.backgroundColor).toBe(appThemes.ginghamDark.colors.surface);

        const scrim = renderer.root.findByProps({ testID: 'gallery-iframe-dismiss-scrim' });
        act(() => scrim.props.onPress());
        expect(onDismiss).toHaveBeenCalledTimes(1);

        act(() => renderer.unmount());
    });

    it('routes all Native WebView schemes through onShouldStartLoadWithRequest, blocks non-HTTP & subframe schemes, and filters subresource HTTP errors', () => {
        mocks.openExternalUrl.mockClear();
        const onError = vi.fn();
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(
                <NativeGalleryFrame
                    onError={onError}
                    origin="https://sample-host.tail1234.ts.net:8453"
                    reloadKey={0}
                    title="Paws Gallery"
                    url="https://sample-host.tail1234.ts.net:8453"
                />,
            );
        });

        const webview = renderer.root.findByProps({ testID: 'gallery-webview' });
        // Must use wildcard originWhitelist so react-native-webview never auto-launches Linking.openURL bypassing our guard
        expect(webview.props.originWhitelist).toEqual(['*']);
        expect(webview.props.setSupportMultipleWindows).toBe(false);
        expect(webview.props.style.backgroundColor).toBe(appThemes.ginghamDark.colors.surface);

        // Same-origin allowed
        expect(webview.props.onShouldStartLoadWithRequest({ url: 'https://sample-host.tail1234.ts.net:8453/assets/a.png', isTopFrame: true })).toBe(true);
        // Top-frame external HTTPS opens via openExternalUrl and blocks WebView navigation
        expect(webview.props.onShouldStartLoadWithRequest({ url: 'https://example.com/other', isTopFrame: true })).toBe(false);
        expect(mocks.openExternalUrl).toHaveBeenCalledExactlyOnceWith('https://example.com/other');

        // Subframe external navigation must NOT open external URL
        mocks.openExternalUrl.mockClear();
        expect(webview.props.onShouldStartLoadWithRequest({ url: 'https://example.com/frame', isTopFrame: false })).toBe(false);
        expect(mocks.openExternalUrl).not.toHaveBeenCalled();

        // Arbitrary URI schemes must be blocked without invoking openExternalUrl
        for (const badUrl of ['paws://secret', 'tel:+123456', 'intent://scan', 'javascript:alert(1)']) {
            expect(webview.props.onShouldStartLoadWithRequest({ url: badUrl, isTopFrame: true })).toBe(false);
        }
        expect(mocks.openExternalUrl).not.toHaveBeenCalled();

        // Subresource 404 (e.g. /favicon.ico) must NOT trigger onError; main-document HTTP error MUST trigger onError
        webview.props.onHttpError({ nativeEvent: { url: 'https://sample-host.tail1234.ts.net:8453/favicon.ico', statusCode: 404 } });
        expect(onError).not.toHaveBeenCalled();
        webview.props.onHttpError({ nativeEvent: { url: 'https://sample-host.tail1234.ts.net:8453/', statusCode: 502 } });
        expect(onError).toHaveBeenCalledWith(502);
        webview.props.onHttpError({ nativeEvent: { url: 'https://sample-host.tail1234.ts.net:8453/', statusCode: 401 } });
        expect(onError).toHaveBeenLastCalledWith(401);

        act(() => renderer.unmount());
    });

    it('supports transparent photo-skin iframe background on Web and race-free live theme injection on Native WebView', () => {
        mocks.injectJavaScript.mockClear();
        const darkTheme = {
            mode: 'dark' as const,
            photoSkin: true,
            bg: appThemes.dreamskinDark.colors.desktopSkin.readingSolid,
            railBg: appThemes.dreamskinDark.colors.desktopSkin.sidebar,
            headerBg: appThemes.dreamskinDark.colors.desktopSkin.sidebar,
            surface: appThemes.dreamskinDark.colors.desktopSkin.readingCompact,
            surface2: appThemes.dreamskinDark.colors.surfaceHigh,
            border: appThemes.dreamskinDark.colors.desktopSkin.border,
            text: appThemes.dreamskinDark.colors.text,
            textMuted: appThemes.dreamskinDark.colors.textSecondary,
            textLow: appThemes.dreamskinDark.colors.textSecondary,
            accent: appThemes.dreamskinDark.colors.accent,
            accentContrast: appThemes.dreamskinDark.colors.button.primary.tint,
            accentSoft: appThemes.dreamskinDark.colors.accent,
            coreAccent: appThemes.dreamskinDark.colors.markdown.alerts.warning.title,
            coreSoft: appThemes.dreamskinDark.colors.markdown.alerts.warning.title,
            danger: appThemes.dreamskinDark.colors.textDestructive,
            checkerA: appThemes.dreamskinDark.colors.surfaceHigh,
            checkerB: appThemes.dreamskinDark.colors.surfaceHighest,
        };

        let webRenderer: any;
        act(() => {
            webRenderer = TestRenderer.create(
                <WebGalleryFrame
                    hostTheme={darkTheme}
                    origin="https://sample-host.tail1234.ts.net:8453"
                    reloadKey={0}
                    title="Paws Gallery"
                    transparentBackground
                    url="https://sample-host.tail1234.ts.net:8453"
                />,
            );
        });
        const container = webRenderer.root.findByProps({ testID: 'gallery-frame-container' });
        const iframe = webRenderer.root.findByProps({ 'data-testid': 'gallery-iframe' });
        expect(container.props.style.backgroundColor).toBe('transparent');
        expect(iframe.props.style.backgroundColor).toBe('transparent');
        expect(iframe.props.allowTransparency).toBeUndefined();
        act(() => webRenderer.unmount());

        const onLoadEnd = vi.fn();
        let nativeRenderer: any;
        act(() => {
            nativeRenderer = TestRenderer.create(
                <NativeGalleryFrame
                    hostTheme={{ ...darkTheme, bg: '</script>' }}
                    onLoadEnd={onLoadEnd}
                    origin="https://sample-host.tail1234.ts.net:8453"
                    reloadKey={0}
                    title="Paws Gallery"
                    url="https://sample-host.tail1234.ts.net:8453"
                />,
            );
        });

        const webview = nativeRenderer.root.findByProps({ testID: 'gallery-webview' });
        expect(webview.props.injectedJavaScriptBeforeContentLoaded).toContain('window.__pawsGalleryPendingTheme=t');
        expect(webview.props.injectedJavaScriptBeforeContentLoaded).toContain('window.__pawsGalleryApplyTheme(t)');
        expect(webview.props.injectedJavaScriptBeforeContentLoaded).not.toContain('</script>');
        expect(webview.props.injectedJavaScriptBeforeContentLoaded).toContain('\\u003c/script\\u003e');
        expect(mocks.injectJavaScript).not.toHaveBeenCalled();

        // onLoadEnd re-injects active theme and forwards callback
        act(() => webview.props.onLoadEnd());
        expect(mocks.injectJavaScript).toHaveBeenCalledTimes(1);
        expect(onLoadEnd).toHaveBeenCalledTimes(1);

        // Live theme update injects updated theme immediately
        const lightTheme = {
            ...darkTheme,
            mode: 'light' as const,
            photoSkin: false,
            accent: appThemes.caramelLight.colors.accent,
        };
        act(() => {
            nativeRenderer.update(
                <NativeGalleryFrame
                    hostTheme={lightTheme}
                    onLoadEnd={onLoadEnd}
                    origin="https://sample-host.tail1234.ts.net:8453"
                    reloadKey={0}
                    title="Paws Gallery"
                    url="https://sample-host.tail1234.ts.net:8453"
                />,
            );
        });
        expect(mocks.injectJavaScript).toHaveBeenCalledTimes(2);
        expect(mocks.injectJavaScript.mock.calls[1][0]).toContain(appThemes.caramelLight.colors.accent);
        act(() => nativeRenderer.unmount());
    });
});
