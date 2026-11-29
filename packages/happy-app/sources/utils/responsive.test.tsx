import * as React from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';
import { useHeaderHeight, useIsLandscape } from './responsive';

const dimensions = vi.hoisted(() => ({
    platform: 'android',
    window: { width: 390, height: 844 },
    screen: { width: 390, height: 844 },
}));
vi.mock('react-native', () => ({
    Platform: { get OS() { return dimensions.platform; } },
    Dimensions: { get: () => dimensions.screen },
    useWindowDimensions: () => dimensions.window,
}));
vi.mock('./platform', () => ({ isRunningOnMac: () => false }));

function Probe() {
    const landscape = useIsLandscape();
    const headerHeight = useHeaderHeight();
    return React.createElement('result', { landscape, headerHeight });
}

describe('native orientation', () => {
    beforeEach(() => {
        dimensions.platform = 'android';
        dimensions.screen = { width: 390, height: 844 };
        dimensions.window = { width: 390, height: 844 };
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    });

    it('keeps portrait navigation when the keyboard makes the window short, then follows rotation', () => {
        dimensions.window = { width: 390, height: 280 };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<Probe />); });
        expect(renderer.root.findByType('result').props).toMatchObject({ landscape: false, headerHeight: 56 });
        dimensions.screen = { width: 844, height: 390 };
        dimensions.window = { width: 844, height: 330 };
        act(() => renderer.update(<Probe />));
        expect(renderer.root.findByType('result').props).toMatchObject({ landscape: true, headerHeight: 48 });
        dimensions.screen = { width: 390, height: 844 };
        dimensions.window = { width: 390, height: 844 };
        act(() => renderer.update(<Probe />));
        expect(renderer.root.findByType('result').props.landscape).toBe(false);
        act(() => renderer.unmount());
    });

    it('uses the actual viewport on Web and in a tall native multi-window', () => {
        dimensions.platform = 'web';
        dimensions.window = { width: 900, height: 400 };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<Probe />); });
        expect(renderer.root.findByType('result').props.landscape).toBe(true);
        dimensions.platform = 'android';
        dimensions.screen = { width: 844, height: 390 };
        dimensions.window = { width: 320, height: 390 };
        act(() => renderer.update(<Probe />));
        expect(renderer.root.findByType('result').props.landscape).toBe(false);
        act(() => renderer.unmount());
    });
});
