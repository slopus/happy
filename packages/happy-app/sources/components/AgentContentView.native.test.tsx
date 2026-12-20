import * as React from 'react';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';
import { AgentContentView } from './AgentContentView';

vi.mock('react-native', () => ({ View: 'View' }));
vi.mock('react-native-gesture-handler', () => ({ ScrollView: 'ScrollView' }));
vi.mock('react-native-keyboard-controller', () => ({ useKeyboardState: () => ({ isVisible: false, height: 0 }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 44, bottom: 16 }) }));

afterEach(() => { delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT; });

it('anchors native placeholder ScrollView at top: 0 (no double header offset) and centers via flex spacers without clipping', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    let renderer: any;
    await act(async () => {
        renderer = TestRenderer.create(
            <AgentContentView input={<div />} content={<div />} placeholder={<div data-probe="empty" />} />,
        );
    });
    const scroll = renderer.root.findByProps({ testID: 'agent-placeholder-scroll' });
    const flatScrollStyle = Array.isArray(scroll.props.style)
        ? Object.assign({}, ...scroll.props.style)
        : scroll.props.style;
    expect(flatScrollStyle.top).toBe(0);
    expect(scroll.props.contentContainerStyle).toMatchObject({
        alignItems: 'center',
        flexGrow: 1,
    });
    expect(scroll.props.contentContainerStyle.flex).toBeUndefined();
    expect(scroll.props.contentContainerStyle.justifyContent).toBeUndefined();
    act(() => renderer.unmount());
});
