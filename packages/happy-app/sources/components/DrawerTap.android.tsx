import * as React from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { DrawerMotionContext } from 'react-native-drawer-layout';
import type { DrawerTapProps } from './DrawerTap';

// Drive the navigator's own spring from the UI thread on a successful tap.
// The original Pressable remains the accessibility, keyboard and no-drawer
// path. Opening is idempotent. A cancelled touch or swipe must never open it.
export function DrawerTap({ children, hitSlop }: DrawerTapProps) {
    const motion = React.useContext(DrawerMotionContext);
    const tap = React.useMemo(() => Gesture.Tap()
        .hitSlop(hitSlop)
        .maxDistance(12)
        .onEnd((_event, success) => {
            'worklet';
            if (success && motion) motion(true);
        }), [hitSlop, motion]);
    if (!motion) return children;
    return <GestureDetector gesture={tap}>{children}</GestureDetector>;
}
