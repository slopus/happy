import * as React from 'react';
import { View } from 'react-native';

/**
 * Dashed rounded-square icon representing the "No project" scratch workspace,
 * built from plain React Native Views so it renders consistently across Web,
 * iOS, and Android using the caller's semantic theme color token.
 */
export const NoProjectIcon = React.memo(function NoProjectIcon({
    color,
    size = 16,
}: {
    color: string;
    size?: number;
}) {
    const inset = Math.max(1, Math.round(size * 0.1));
    const boxSize = Math.max(8, size - inset * 2);
    return (
        <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
                width: size,
                height: size,
                alignItems: 'center',
                justifyContent: 'center',
            }}
        >
            <View
                style={{
                    width: boxSize,
                    height: boxSize,
                    borderRadius: Math.max(2, Math.round(boxSize * 0.25)),
                    borderWidth: 1.5,
                    borderStyle: 'dashed',
                    borderColor: color,
                }}
            />
        </View>
    );
});
