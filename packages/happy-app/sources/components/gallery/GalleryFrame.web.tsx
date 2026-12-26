import * as React from 'react';
import { Pressable, View } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';

export interface GalleryFrameProps {
    url: string;
    origin: string;
    title: string;
    reloadKey: number;
    iframeRef?: React.RefObject<any>;
    dismissOverlayVisible?: boolean;
    dismissScrimRef?: React.RefObject<any>;
    onDismissOverlay?: () => void;
    onLoadEnd?: () => void;
    onError?: (statusCode?: number) => void;
}

const IFRAME_SANDBOX = [
    'allow-scripts',
    'allow-same-origin',
    'allow-forms',
    'allow-downloads',
    'allow-popups',
    'allow-popups-to-escape-sandbox',
    'allow-modals',
].join(' ');

export const GalleryFrame = React.memo(function GalleryFrame({
    url,
    title,
    reloadKey,
    iframeRef,
    dismissOverlayVisible = false,
    dismissScrimRef,
    onDismissOverlay,
    onLoadEnd,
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
            <View
                style={{
                    flex: 1,
                    minHeight: 0,
                    pointerEvents: dismissOverlayVisible ? 'none' : 'auto',
                }}
            >
                {React.createElement('iframe', {
                    ref: iframeRef,
                    key: `${url}#${reloadKey}`,
                    src: url,
                    title,
                    allow: 'clipboard-write; local-network-access',
                    sandbox: IFRAME_SANDBOX,
                    referrerPolicy: 'no-referrer',
                    onLoad: onLoadEnd,
                    'data-testid': 'gallery-iframe',
                    style: {
                        display: 'block',
                        width: '100%',
                        height: '100%',
                        border: 0,
                        backgroundColor: theme.colors.surface,
                    },
                })}
            </View>
            {dismissOverlayVisible && onDismissOverlay ? (
                <Pressable
                    ref={dismissScrimRef}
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
                    testID="gallery-iframe-dismiss-scrim"
                />
            ) : null}
        </View>
    );
});
