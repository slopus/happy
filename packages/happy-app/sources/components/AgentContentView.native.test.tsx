import * as React from 'react';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';
import { AgentContentView } from './AgentContentView';

vi.mock('react-native', () => ({ View: 'View' }));
vi.mock('react-native-gesture-handler', () => ({ ScrollView: 'ScrollView' }));
vi.mock('react-native-keyboard-controller', () => ({ useKeyboardState: () => ({ isVisible: false, height: 0 }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 16 }) }));
vi.mock('@/utils/responsive', () => ({ useHeaderHeight: () => 56 }));

afterEach(() => { delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT; });

it('uses flexGrow: 1 (not flex: 1) on native placeholder ScrollView so tall empty states scroll without top/bottom clipping', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer: any;
    await act(async () => {
        renderer = TestRenderer.create(
            <AgentContentView input={<div />} content={<div />} placeholder={<div />} />,
        );
    });
    const scroll = renderer.root.findByProps({ testID: 'agent-placeholder-scroll' });
    expect(scroll.props.contentContainerStyle).toMatchObject({
        alignItems: 'center',
        justifyContent: 'center',
        flexGrow: 1,
    });
    expect(scroll.props.contentContainerStyle.flex).toBeUndefined();
    act(() => renderer.unmount());
});
