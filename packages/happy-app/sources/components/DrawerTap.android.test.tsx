import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DrawerMotionContext } from 'react-native-drawer-layout';
import { DrawerTap } from './DrawerTap.android';

const gesture = vi.hoisted(() => ({
    hitSlop: vi.fn().mockReturnThis(),
    maxDistance: vi.fn().mockReturnThis(),
    onEnd: vi.fn().mockReturnThis(),
}));
vi.mock('react-native-drawer-layout', async () => {
    const { createContext } = await import('react');
    return { DrawerMotionContext: createContext(undefined) };
});
vi.mock('react-native-gesture-handler', () => ({
    Gesture: { Tap: () => gesture },
    GestureDetector: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
}));

describe('Android drawer buttons', () => {
    const button = <DrawerTap hitSlop={12}><button>Menu</button></DrawerTap>;
    it('leaves the original control alone outside a sliding drawer', () => {
        expect(renderToStaticMarkup(button)).toBe('<button>Menu</button>');
    });
    it('only starts the drawer animation when the tap succeeds', () => {
        const motion = vi.fn();
        renderToStaticMarkup(<DrawerMotionContext.Provider value={motion}>{button}</DrawerMotionContext.Provider>);
        const end = gesture.onEnd.mock.calls.at(-1)![0];
        end({}, false);
        expect(motion).not.toHaveBeenCalled();
        end({}, true);
        expect(motion.mock.calls).toEqual([[true]]);
    });
});
