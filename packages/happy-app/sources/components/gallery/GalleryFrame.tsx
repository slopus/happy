import * as React from 'react';
import { Pressable, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { useUnistyles } from 'react-native-unistyles';
import { openExternalUrl } from '@/utils/openExternalUrl';
import type { GalleryFrameProps } from './GalleryFrame.web';

function stripTrailingSlashes(value: string): string {
    return value.replace(/\/+$/, '');
}

export const GalleryFrame = React.memo(function GalleryFrame({
    url,
    origin,
    reloadKey,
    dismissOverlayVisible = false,
    onDismissOverlay,
    onLoadEnd,
    onError,
}: GalleryFrameProps) {
    const { theme } = useUnistyles();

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
                key={`${url}#${reloadKey}`}
                source={{ uri: url }}
                // Route all schemes through onShouldStartLoadWithRequest; a narrow originWhitelist
                // makes react-native-webview auto-call Linking.openURL on non-matching schemes.
                originWhitelist={['*']}
                setSupportMultipleWindows={false}
                javaScriptEnabled
                domStorageEnabled
                style={{ flex: 1, backgroundColor: theme.colors.surface }}
                onLoadEnd={onLoadEnd}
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
