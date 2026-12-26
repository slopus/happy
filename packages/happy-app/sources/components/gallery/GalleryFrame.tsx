import * as React from 'react';
import { Pressable, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { useUnistyles } from 'react-native-unistyles';
import { openExternalUrl } from '@/utils/openExternalUrl';
import type { GalleryFrameProps, GalleryHostTheme } from './GalleryFrame.web';
export type { GalleryFrameProps, GalleryHostTheme } from './GalleryFrame.web';

function stripTrailingSlashes(value: string): string {
    return value.replace(/\/+$/, '');
}

function buildNativeThemeInjection(hostTheme?: GalleryHostTheme): string | undefined {
    if (!hostTheme) return undefined;
    const serialized = JSON.stringify(hostTheme)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
    return `(function(){try{var t=${serialized};window.__pawsGalleryPendingTheme=t;if(typeof window.__pawsGalleryApplyTheme==='function'){window.__pawsGalleryApplyTheme(t);}}catch(_){}})();true;`;
}

export const GalleryFrame = React.memo(function GalleryFrame({
    url,
    origin,
    reloadKey,
    hostTheme,
    dismissOverlayVisible = false,
    onDismissOverlay,
    onLoadEnd,
    onError,
}: GalleryFrameProps) {
    const { theme } = useUnistyles();
    const webViewRef = React.useRef<any>(null);
    const themeScript = React.useMemo(() => buildNativeThemeInjection(hostTheme), [hostTheme]);
    const prevThemeScriptRef = React.useRef<string | undefined>(themeScript);

    React.useEffect(() => {
        if (prevThemeScriptRef.current === themeScript) return;
        prevThemeScriptRef.current = themeScript;
        if (themeScript) {
            webViewRef.current?.injectJavaScript?.(themeScript);
        }
    }, [themeScript]);

    return (
        <View
            style={{
                flex: 1,
                minHeight: 0,
                position: 'relative',
                backgroundColor: theme.colors.surface,
            }}
            testID="gallery-frame-container"
        >
            <WebView
                ref={webViewRef}
                key={`${url}#${reloadKey}`}
                source={{ uri: url }}
                // Route all schemes through onShouldStartLoadWithRequest; a narrow originWhitelist
                // makes react-native-webview auto-call Linking.openURL on non-matching schemes.
                originWhitelist={['*']}
                setSupportMultipleWindows={false}
                javaScriptEnabled
                domStorageEnabled
                injectedJavaScriptBeforeContentLoaded={themeScript}
                style={{ flex: 1, backgroundColor: theme.colors.surface }}
                onLoadEnd={() => {
                    if (themeScript) {
                        webViewRef.current?.injectJavaScript?.(themeScript);
                    }
                    onLoadEnd?.();
                }}
                onError={() => onError?.()}
                onHttpError={(event) => {
                    const failingUrl = event?.nativeEvent?.url;
                    if (!failingUrl) return;
                    if (stripTrailingSlashes(failingUrl) === stripTrailingSlashes(url)) {
                        onError?.(event?.nativeEvent?.statusCode);
                    }
                }}
                onShouldStartLoadWithRequest={(request) => {
                    try {
                        if (request.url === 'about:blank') return true;
                        const parsed = new URL(request.url);
                        if (parsed.origin === origin) return true;
                        if (
                            request.isTopFrame !== false
                            && (parsed.protocol === 'https:' || parsed.protocol === 'http:')
                        ) {
                            void openExternalUrl(request.url).catch(() => {});
                        }
                        return false;
                    } catch {
                        return false;
                    }
                }}
                testID="gallery-webview"
            />
            {dismissOverlayVisible && onDismissOverlay ? (
                <Pressable
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    onPress={onDismissOverlay}
                    style={{
                        position: 'absolute',
                        top: 0,
                        right: 0,
                        bottom: 0,
                        left: 0,
                        zIndex: 10,
                    }}
                    testID="gallery-webview-dismiss-scrim"
                />
            ) : null}
        </View>
    );
});
