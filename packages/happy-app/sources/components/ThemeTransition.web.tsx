import * as React from 'react';
import { View } from 'react-native';

// Web skips the native screenshot crossfade, so avoid pulling in react-native-view-shot / html2canvas.
export async function runThemeTransition(apply: () => void) {
    apply();
}

export const ThemeCaptureRoot = React.memo(function ThemeCaptureRoot({ children }: { children: React.ReactNode }) {
    return <View style={{ flex: 1 }}>{children}</View>;
});
