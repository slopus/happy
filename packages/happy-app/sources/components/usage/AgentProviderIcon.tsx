import * as React from 'react';
import { Image, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { AgentUsageProviderId } from './agentUsageModel';

function loadProviderIcon(provider: AgentUsageProviderId): ReturnType<typeof require> | null {
    try {
        if (provider === 'codex') return require('@/assets/images/icon-gpt.png');
        if (provider === 'antigravity') return require('@/assets/images/icon-antigravity.png');
        return require('@/assets/images/icon-claude.png');
    } catch {
        return null;
    }
}

const FALLBACK_GLYPH: Record<AgentUsageProviderId, keyof typeof Ionicons.glyphMap> = {
    codex: 'terminal-outline',
    antigravity: 'planet-outline',
    claude: 'sparkles-outline',
};

export const AgentProviderIcon = React.memo(function AgentProviderIcon({
    provider,
    size = 22,
    framed = true,
}: {
    provider: AgentUsageProviderId;
    size?: number;
    framed?: boolean;
}) {
    const { theme } = useUnistyles();
    const imageSize = framed ? Math.max(12, size - 8) : size;
    const tint = provider === 'codex' ? theme.colors.text : undefined;
    const source = React.useMemo(() => loadProviderIcon(provider), [provider]);

    const iconElement = source ? (
        <Image
            source={source}
            style={[
                { width: imageSize, height: imageSize },
                tint ? { tintColor: tint } : undefined,
            ]}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
        />
    ) : (
        <Ionicons
            name={FALLBACK_GLYPH[provider]}
            size={imageSize}
            color={theme.colors.text}
        />
    );

    if (!framed) {
        return iconElement;
    }

    return (
        <View
            style={[
                styles.frame,
                {
                    width: size,
                    height: size,
                    borderRadius: Math.round(size * 0.34),
                },
            ]}
        >
            {iconElement}
        </View>
    );
});

const styles = StyleSheet.create((theme) => ({
    frame: {
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        flexShrink: 0,
    },
}));
