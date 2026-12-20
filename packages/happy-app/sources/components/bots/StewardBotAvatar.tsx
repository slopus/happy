import * as React from 'react';
import { Image, View, type ImageSourcePropType } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import type { StewardBotMascot as StewardBotAvatarKind } from '@slopus/happy-wire';
import { getMascotImage, getStewardMascotImage, type MascotId } from '@/components/mascots';

export const STEWARD_BOT_SELECTABLE_AVATARS: readonly StewardBotAvatarKind[] = [
    'steward',
    'reviewer',
    'designer',
    'creator',
    'ops',
    'radar',
    'secretary',
    'bug',
] as const;

function resolveBotAvatarSource(avatar?: StewardBotAvatarKind): ImageSourcePropType {
    const mascotMap: Partial<Record<StewardBotAvatarKind, MascotId>> = {
        reviewer: 'scientist',
        designer: 'florist',
        creator: 'barista',
        ops: 'astro',
        radar: 'explorer',
        secretary: 'ninja',
        bug: 'hoodie',
        release: 'astro',
        project: 'explorer',
        cleanup: 'ninja',
    };
    const mapped = avatar ? mascotMap[avatar] : undefined;
    return mapped ? getMascotImage(mapped) : getStewardMascotImage();
}

export interface StewardBotAvatarProps {
    avatar?: StewardBotAvatarKind;
    size?: number;
    testID?: string;
}

/**
 * Orca-inspired Bot mascot avatar built on Paws' native 3D marmot character set.
 * Uses pure theme surface tokens so light, dark, and ginghamDark frames remain crisp.
 */
export const StewardBotAvatar = React.memo(function StewardBotAvatar({
    avatar = 'steward',
    size = 36,
    testID,
}: StewardBotAvatarProps) {
    const { theme } = useUnistyles();
    const radius = Math.round(size * 0.28);
    const innerSize = Math.round(size * 0.88);

    return (
        <View
            testID={testID}
            style={{
                width: size,
                height: size,
                borderRadius: radius,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: theme.colors.divider,
                backgroundColor: theme.colors.surfaceHigh,
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                flexShrink: 0,
            }}
        >
            <Image
                source={resolveBotAvatarSource(avatar)}
                style={{ width: innerSize, height: innerSize }}
                resizeMode="contain"
                accessibilityIgnoresInvertColors
            />
        </View>
    );
});
