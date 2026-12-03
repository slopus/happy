import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';
import { WorkGroupViewport } from './WorkGroupViewport.web';
import { WorkGroupViewport as NativeWorkGroupViewport } from './WorkGroupViewport';
import { TranscriptReadingContext } from './transcriptReading';

const dimensions = vi.hoisted(() => ({ height: 800 }));
vi.mock('react-native', () => ({ View: 'View', useWindowDimensions: () => dimensions }));

describe('Web work-group viewport', () => {
    let frames: FrameRequestCallback[];
    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        dimensions.height = 800;
        frames = [];
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
        vi.stubGlobal('cancelAnimationFrame', vi.fn());
    });
    afterEach(() => { vi.unstubAllGlobals(); delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT; });
    const items = Array.from({ length: 300 }, (_, index) => `row-${index}`);
    const renderItem = (item: string) => React.createElement('Row', { id: item });
    const render = (data = items) => <WorkGroupViewport testID="viewport" items={data} getKey={item => item}
        renderItem={renderItem} accessibilityLabel="Tools" />;
    const viewport = (renderer: any) => renderer.root.findAllByType('View').find((row: any) => row.props.testID === 'viewport');

    it('mounts only an overscanned window, caps its height, and identifies the independent keyboard scroll owner', () => {
        let renderer: any;
        act(() => { renderer = TestRenderer.create(render()); });
        const viewport = () => renderer.root.findByType('View');
        expect(renderer.root.findAllByType('Row').length).toBeLessThan(24);
        expect(viewport().props.style).toContainEqual(expect.objectContaining({ height: 288 }));
        expect(viewport().props).toMatchObject({ tabIndex: 0, role: 'region', 'aria-label': 'Tools', dataSet: { transcriptInnerScroll: 'true' } });
        dimensions.height = 300;
        act(() => renderer.update(render()));
        expect(viewport().props.style).toContainEqual(expect.objectContaining({ height: 150 }));
        act(() => renderer.unmount());
    });

    it('renders later tools when scrolled and retains the clicked tool identity', () => {
        const open = vi.fn();
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<WorkGroupViewport testID="viewport" items={items} getKey={item => item}
            renderItem={item => React.createElement('Tool', { id: item, onPress: () => open(item) })} accessibilityLabel="Tools" />); });
        act(() => viewport(renderer).props.onScroll({ currentTarget: { scrollTop: 2800 } }));
        expect(renderer.root.findAllByType('Tool').some((row: any) => row.props.id === 'row-0')).toBe(false);
        act(() => renderer.root.findByProps({ id: 'row-100' }).props.onPress());
        expect(open).toHaveBeenCalledWith('row-100');
        expect(renderer.root.findAllByType('Tool').length).toBeLessThan(24);
        act(() => renderer.unmount());
    });

    it('lets short non-overflowing groups chain scrolling to the main transcript', () => {
        let renderer: any;
        act(() => { renderer = TestRenderer.create(render(['only-tool'])); });
        expect(viewport(renderer).props.dataSet?.transcriptInnerScroll).toBeUndefined();
        expect(viewport(renderer).props.style).toContainEqual(expect.objectContaining({ overscrollBehavior: 'auto' }));
        act(() => renderer.unmount());
    });

    it('does not treat the synchronous scroll event from a restore reveal as user navigation', () => {
        const userScroll = vi.fn();
        let onScroll: ((event: any) => void) | undefined;
        let offset = 0;
        const node = { get scrollTop() { return offset; }, set scrollTop(value: number) {
            offset = value;
            onScroll?.({ currentTarget: node });
        } };
        const reading = { register: () => () => {}, layout() {}, viewportUserScroll: userScroll,
            viewportOwner: { key: 'programmatic-reveal-owner', wireId: (id: string) => `wire-${id.split('-').at(-1)}` },
            registerViewport: (reveal: (state: any) => boolean) => {
                reveal({ version: 1, anchorId: 'wire-200', anchorSeq: 200, offset: 0, expandedGroupIds: [], followLatest: false });
                return () => {};
            } };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<TranscriptReadingContext.Provider value={reading}>
            <WorkGroupViewport testID="viewport" items={items} getKey={item => item} getReadingMessageIds={item => [item]}
                renderItem={renderItem} accessibilityLabel="Tools" />
        </TranscriptReadingContext.Provider>, { createNodeMock: (element: any) => {
            if (element.props.testID !== 'viewport') return null;
            onScroll = element.props.onScroll;
            return node;
        } }); });
        expect(node.scrollTop).toBe(5600);
        expect(renderer.root.findByProps({ id: 'row-200' })).toBeDefined();
        expect(userScroll).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('keeps the same inner reading anchor when older tools are prepended', () => {
        const node = { scrollTop: 0 };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(render(), { createNodeMock: (element: any) => element.props.testID === 'viewport' ? node : null }); });
        node.scrollTop = 2807;
        act(() => viewport(renderer).props.onScroll({ currentTarget: node }));
        act(() => renderer.update(render([...Array.from({ length: 10 }, (_, index) => `older-${index}`), ...items])));
        expect(node.scrollTop).toBe(3087);
        expect(renderer.root.findByProps({ id: 'row-100' })).toBeDefined();
        act(() => renderer.unmount());
    });

    it('reconciles variable-height rows without shifting the inner reading anchor', () => {
        const node = { scrollTop: 0 };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(render(), { createNodeMock: (element: any) => element.props.testID === 'viewport' ? node : null }); });
        node.scrollTop = 100;
        act(() => viewport(renderer).props.onScroll({ currentTarget: node }));
        const before = renderer.root.findByProps({ id: 'row-1' }).parent;
        act(() => before.props.onLayout({ nativeEvent: { layout: { height: 56 } } }));
        act(() => frames.splice(0).forEach(callback => callback(0)));
        expect(node.scrollTop).toBe(128);
        act(() => renderer.unmount());
    });

    it('clamps an old offset when its rows disappear and leaves short lists fully reachable', () => {
        const node = { scrollTop: 0 };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(render(), { createNodeMock: (element: any) => element.props.testID === 'viewport' ? node : null }); });
        node.scrollTop = 8000;
        act(() => viewport(renderer).props.onScroll({ currentTarget: node }));
        act(() => renderer.update(render(['short-1', 'short-2'])));
        expect(node.scrollTop).toBe(0);
        expect(renderer.root.findAllByType('Row').map((row: any) => row.props.id)).toEqual(['short-1', 'short-2']);
        act(() => renderer.unmount());
    });

    it('keeps native group rendering unchanged', () => {
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<NativeWorkGroupViewport items={items} getKey={item => item}
            renderItem={renderItem} accessibilityLabel="Tools" />); });
        expect(renderer.root.findAllByType('Row')).toHaveLength(300);
        act(() => renderer.unmount());
    });

    it('restores only number geometry across recycling and isolates another session owner', () => {
        const withOwner = (owner: string) => <WorkGroupViewport testID="viewport" stateKeys={[owner]} measurementScope={owner} items={items}
            getKey={item => item} renderItem={renderItem} accessibilityLabel="Tools" />;
        let renderer: any;
        let node = { scrollTop: 0 };
        const options = { createNodeMock: (element: any) => element.props.testID === 'viewport' ? node : null };
        act(() => { renderer = TestRenderer.create(withOwner('session-a:work'), options); });
        node.scrollTop = 2807;
        act(() => viewport(renderer).props.onScroll({ currentTarget: node }));
        act(() => renderer.unmount());
        node = { scrollTop: 0 };
        act(() => { renderer = TestRenderer.create(withOwner('session-a:work'), options); });
        expect(node.scrollTop).toBe(2807);
        act(() => renderer.update(withOwner('session-b:work')));
        expect(node.scrollTop).toBe(0);
        act(() => renderer.unmount());
        node = { scrollTop: 0 };
        act(() => { renderer = TestRenderer.create(withOwner('session-b:work'), options); });
        expect(node.scrollTop).toBe(0);
        act(() => renderer.unmount());
    });
});
