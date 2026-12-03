import * as React from 'react';
import { act } from 'react';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
// @ts-expect-error no local renderer declarations
import TestRenderer from 'react-test-renderer';
import { createAnchoredWebVirtualizedList } from './anchoredWebVirtualizedList';
import { WebTranscriptScrollCoordinator } from './webTranscriptScrollCoordinator';

const require = createRequire(import.meta.url);
// Same explicit Web export as production (bypasses Unistyles' RN wrapper).
const VendorList = require('react-native-web/dist/cjs/exports/VirtualizedList');
const List = createAnchoredWebVirtualizedList(VendorList);
let transformedEntry: string;
// Babel/plugin cold loading is suite setup, not part of a 5s behavior test.
beforeAll(() => {
    const babel = require('@babel/core');
    const filename = fileURLToPath(new URL('./TranscriptList.web.tsx', import.meta.url));
    transformedEntry = babel.transformFileSync(filename, { cwd: process.cwd(),
        caller: { name: 'metro', platform: 'web', supportsStaticESM: false } }).code;
}, 30000);
const props = (data: number[]) => ({ data, getItem: (rows: number[], index: number) => rows[index],
    getItemCount: (rows: number[]) => rows.length, keyExtractor: (row: number) => `wire-${row}`,
    getItemLayout: (_: unknown, index: number) => ({ index, offset: index * 100, length: 100 }),
    initialNumToRender: 10, windowSize: 5, maxToRenderPerBatch: 10,
});
afterEach(() => { vi.restoreAllMocks(); });

it('scrolls to the measured Web bottom after rich rows and footer outgrow item estimates', async () => {
    let list: any; let renderer: any;
    await act(async () => { renderer = TestRenderer.create(<List {...props([1, 2, 3])}
        ref={(value: any) => { list = value; }} renderItem={() => <span />} />); });
    const node = { scrollHeight: 5000, clientHeight: 600, scrollTop: 0, addEventListener() {}, removeEventListener() {} };
    const scrollTo = vi.fn();
    list._scrollRef = { getScrollableNode: () => node, scrollTo };
    list.scrollToEnd({ animated: false });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 4400, animated: false });
    node.scrollHeight = 5600;
    list.scrollToEnd({ animated: false });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 5000, animated: false });
    node.scrollTop = 5000;
    scrollTo.mockClear();
    list.scrollToEnd({ animated: false });
    expect(scrollTo).not.toHaveBeenCalled();
    node.scrollHeight = 300;
    list.scrollToEnd({ animated: true });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: true });
    act(() => renderer.unmount());
});

it.each(['hidden', 'inverted', 'invalid'] as const)('preserves the vendor fallback when measured geometry is %s', async mode => {
    const fallback = vi.spyOn(VendorList.prototype, 'scrollToEnd').mockImplementation(() => {});
    let list: any; let renderer: any;
    await act(async () => { renderer = TestRenderer.create(<List {...props([1, 2, 3])}
        inverted={mode === 'inverted'} ref={(value: any) => { list = value; }} renderItem={() => <span />} />); });
    const node = { scrollHeight: mode === 'invalid' ? NaN : 5000,
        clientHeight: mode === 'hidden' ? 0 : 600, addEventListener() {}, removeEventListener() {} };
    const scrollTo = vi.fn();
    list._scrollRef = { getScrollableNode: () => node, scrollTo };
    list.scrollToEnd({ animated: true });
    expect(fallback).toHaveBeenCalledExactlyOnceWith({ animated: true });
    expect(scrollTo).not.toHaveBeenCalled();
    act(() => renderer.unmount());
});

it.each([false, true])('positions a latest entry at the measured bottom in its first vendor size event (hidden initially: %s)', async hidden => {
    let list: any; let renderer: any;
    const node = { scrollHeight: 5000, clientHeight: hidden ? 0 : 600,
        addEventListener() {}, removeEventListener() {} };
    const scrollTo = vi.fn(); const contentSize = vi.fn();
    const coordinator = new WebTranscriptScrollCoordinator(() => list);
    const ownedEnd = vi.spyOn(coordinator.driver, 'scrollToEnd');
    await act(async () => { renderer = TestRenderer.create(<List {...props(Array.from({ length: 100 }, (_, index) => index))}
        initialScrollIndex={90} initialScrollToEnd scrollCoordinator={coordinator} onContentSizeChange={contentSize}
        ref={(value: any) => { list = value; }} renderItem={({ item }: { item: number }) => <span data-row={item} />} />); });
    list._scrollRef = { getScrollableNode: () => node, scrollTo };
    const estimatedSeek = vi.spyOn(list, 'scrollToIndex');
    try {
        act(() => list._onContentSizeChange(800, 5000));
        expect(contentSize).toHaveBeenCalledWith(800, 5000);
        expect(estimatedSeek).not.toHaveBeenCalled();
        if (hidden) {
            expect(scrollTo).not.toHaveBeenCalled();
            node.clientHeight = 600;
            act(() => list._onLayout({ nativeEvent: { layout: { width: 800, height: 600 } } }));
        }
        expect(ownedEnd).toHaveBeenCalledExactlyOnceWith({ animated: false });
        expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 4400, animated: false });
        expect(coordinator.interaction).toBe('programmaticJump');
        expect(renderer.root.findAllByType('span').length).toBeLessThanOrEqual(10);
        act(() => list._onContentSizeChange(800, 5600));
        expect(ownedEnd).toHaveBeenCalledOnce();
    } finally { act(() => renderer.unmount()); coordinator.dispose(); }
});

it.each(['restore', 'inverted', 'user-input'] as const)('does not apply an initial latest alignment for %s', async mode => {
    let list: any; let renderer: any;
    const coordinator = new WebTranscriptScrollCoordinator(() => list);
    const scrollTo = vi.fn();
    const node = { scrollHeight: 5000, clientHeight: 600, addEventListener() {}, removeEventListener() {} };
    await act(async () => { renderer = TestRenderer.create(<List {...props(Array.from({ length: 100 }, (_, index) => index))}
        initialScrollIndex={90} initialScrollToEnd={mode !== 'restore'} inverted={mode === 'inverted'}
        scrollCoordinator={coordinator} ref={(value: any) => { list = value; }} renderItem={() => <span />} />); });
    list._scrollRef = { getScrollableNode: () => node, scrollTo };
    const estimatedSeek = vi.spyOn(list, 'scrollToIndex').mockImplementation(() => {});
    try {
        if (mode === 'user-input') coordinator.userIntent('older');
        act(() => list._onContentSizeChange(800, 5000));
        expect(scrollTo).not.toHaveBeenCalled();
        if (mode === 'user-input') expect(estimatedSeek).not.toHaveBeenCalled();
        else expect(estimatedSeek).toHaveBeenCalledExactlyOnceWith({ animated: false, index: 90 });
    } finally { act(() => renderer.unmount()); coordinator.dispose(); }
});

it('mounts only the initial tail batch using the real vendor render mask', async () => {
    let list: any; let renderer: any;
    await act(async () => { renderer = TestRenderer.create(<List {...props(Array.from({ length: 100 }, (_, index) => index))}
        initialScrollIndex={90} ref={(value: any) => { list = value; }}
        renderItem={({ item }: { item: number }) => <span data-row={item} />} />); });
    expect(list.state.cellsAroundViewport).toEqual({ first: 90, last: 99 });
    expect(renderer.root.findAllByType('span').map((row: any) => row.props['data-row']))
        .toEqual(Array.from({ length: 10 }, (_, index) => 90 + index));
    act(() => renderer.unmount());
});

it.each(['input', 'replacement', 'disconnect'])('retains a growing group’s visible Skill through delayed geometry, then yields on %s', async cancel => {
    let list: any; let renderer: any; let skillTop = 8;
    const skill = { isConnected: true, getBoundingClientRect: () => ({ top: skillTop, bottom: skillTop + 24 }) };
    const group = { isConnected: true, getAttribute: () => 'wire-1',
        getBoundingClientRect: () => ({ top: -600, bottom: 2400 }), querySelectorAll: () => [skill] };
    const node = { scrollTop: 700, getBoundingClientRect: () => ({ top: 0, bottom: 600 }),
        querySelectorAll: () => [group], addEventListener() {}, removeEventListener() {} };
    const write = vi.fn(({ offset }: { offset: number }) => { skillTop -= offset - node.scrollTop; node.scrollTop = offset; });
    const coordinator = new WebTranscriptScrollCoordinator(() => ({ scrollToOffset: write, scrollToIndex() {}, scrollToEnd() {} }));
    const before = [1]; let after = [0, 1];
    const Row = ({ phase }: { phase: number }) => {
        React.useLayoutEffect(() => { if (phase === 1) skillTop += 1120; }, [phase]);
        return <span />;
    };
    const render = (phase: number) => <List {...props(phase ? after : before)}
        ref={(value: any) => { list = value; }} scrollCoordinator={coordinator}
        renderItem={({ item }: { item: number }) => item === 1 ? <Row phase={phase} /> : <span />} />;
    await act(async () => { renderer = TestRenderer.create(render(0)); });
    list._scrollRef = { getScrollableNode: () => node, scrollTo: vi.fn() };
    try {
        coordinator.userIntent('older'); const id = coordinator.beginHistory('page', 'older')!;
        await act(async () => renderer.update(render(1)));
        expect(skillTop).toBe(8);
        expect(write).toHaveBeenCalledExactlyOnceWith({ offset: 1820, animated: false });
        coordinator.finishHistory(id);
        // ResizeObserver/layout measurement arrives after the data commit.
        skillTop += 147;
        await act(async () => renderer.update(render(2)));
        expect(skillTop).toBe(8);
        expect(write).toHaveBeenLastCalledWith({ offset: 1967, animated: false });
        if (cancel === 'input') coordinator.userIntent('older');
        if (cancel === 'replacement') after = [...after];
        if (cancel === 'disconnect') skill.isConnected = false;
        skillTop += 40;
        await act(async () => renderer.update(render(3)));
        expect(skillTop).toBe(48);
        expect(write).toHaveBeenCalledTimes(2);
    } finally { act(() => renderer.unmount()); coordinator.dispose(); }
});

it('ignores an overscanned activity clipped by an inner work-group viewport', async () => {
    let list: any; let renderer: any;
    const inner = { matches: () => true, parentElement: null, getBoundingClientRect: () => ({ top: 100, bottom: 388 }) };
    const hidden = { isConnected: true, parentElement: inner, getBoundingClientRect: () => ({ top: 50, bottom: 74 }) };
    const visible = { isConnected: true, parentElement: inner, getBoundingClientRect: () => ({ top: 120, bottom: 144 }) };
    const group = { isConnected: true, getAttribute: () => 'wire-1', getBoundingClientRect: () => ({ top: 0, bottom: 500 }),
        querySelectorAll: () => [hidden, visible] };
    const node = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0, bottom: 600 }), querySelectorAll: () => [group],
        addEventListener() {}, removeEventListener() {} };
    const coordinator = new WebTranscriptScrollCoordinator(() => null);
    await act(async () => { renderer = TestRenderer.create(<List {...props([1])} scrollCoordinator={coordinator}
        ref={(value: any) => { list = value; }} renderItem={() => <span />} />); });
    list._scrollRef = { getScrollableNode: () => node };
    try {
        coordinator.userIntent('older'); coordinator.beginHistory('page', 'older');
        const snapshot = list.getSnapshotBeforeUpdate({ ...list.props, data: [0, 1] });
        expect(snapshot.node).toBe(visible);
        expect(snapshot.offset).toBe(120);
    } finally { act(() => renderer.unmount()); coordinator.dispose(); }
});

it('coordinated commits measure only a history transaction and never apply an estimated fallback', async () => {
    let list: any; let renderer: any; let rowTop = 100;
    const measure = vi.fn(() => ({ top: rowTop, bottom: rowTop + 100 }));
    const anchor = { isConnected: true, getAttribute: () => 'wire-1', getBoundingClientRect: measure };
    const node = { scrollTop: 100, getBoundingClientRect: () => ({ top: 0, bottom: 600 }),
        querySelectorAll: () => [anchor], addEventListener() {}, removeEventListener() {} };
    const write = vi.fn(({ offset }: { offset: number }) => { rowTop -= offset - node.scrollTop; node.scrollTop = offset; });
    const coordinator = new WebTranscriptScrollCoordinator(() => ({ scrollToOffset: write, scrollToIndex() {}, scrollToEnd() {} }));
    const Row = ({ phase }: { phase: number }) => {
        React.useLayoutEffect(() => { if (phase === 1) rowTop += 40; }, [phase]);
        return <img />;
    };
    const render = (phase: number) => <List {...props(phase ? [0, 1] : [1])}
        ref={(value: any) => { list = value; }} scrollCoordinator={coordinator}
        renderItem={({ item }: { item: number }) => item === 1 ? <Row phase={phase} /> : <span />} />;
    await act(async () => { renderer = TestRenderer.create(render(0)); });
    list._scrollRef = { getScrollableNode: () => node, scrollTo: vi.fn() };
    try {
        await act(async () => renderer.update(render(0)));
        expect(measure).not.toHaveBeenCalled();
        coordinator.userIntent('older');
        const id = coordinator.beginHistory('page', 'older')!;
        await act(async () => renderer.update(render(1)));
        expect(write).toHaveBeenCalledExactlyOnceWith({ offset: 140, animated: false });
        expect(rowTop).toBe(100);
        measure.mockClear();
        await act(async () => renderer.update(render(2)));
        expect(measure).not.toHaveBeenCalled();
        expect(write).toHaveBeenCalledTimes(1);
        coordinator.finishHistory(id);
        coordinator.userIntent('older'); coordinator.beginHistory('page-2', 'older');
        anchor.isConnected = false;
        await act(async () => renderer.update(render(3)));
        expect(write).toHaveBeenCalledTimes(1);
    } finally { act(() => renderer.unmount()); coordinator.dispose(); }
});

it('keeps a visible loaded image mounted through prepend and corrects offset before paint with bounded cells', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const unmount = vi.fn();
    const Row = ({ id }: { id: number }) => {
        React.useEffect(() => () => { unmount(id); }, [id]);
        return <img data-row={id} src={`image-${id}`} />;
    };
    let list: any; let renderer: any;
    const offsetChanged = vi.fn();
    const render = (data: number[], growth = 0) => <List {...props(data)} ref={(value: any) => { list = value; }}
        onAnchorOffsetChange={offsetChanged}
        getItemLayout={(_: unknown, index: number) => ({ index, offset: index * 100 + (data[index] >= 544 ? growth : 0),
            length: 100 + (data[index] === 543 ? growth : 0) })}
        renderItem={({ item }: { item: number }) => <Row id={item} />} />;
    await act(async () => { renderer = TestRenderer.create(render(Array.from({ length: 67 }, (_, i) => 534 + i))); });
    const node = { scrollTop: 1000, addEventListener() {}, removeEventListener() {} };
    const scrollTo = vi.fn(({ y }: { y: number }) => { node.scrollTop = y; });
    list._scrollRef = { scrollTo, getScrollableNode: () => node };
    list._scrollMetrics = { ...list._scrollMetrics, offset: 1000, visibleLength: 600, contentLength: 6700 };
    // Use the real vendor mask/state and render cells, not a mocked FlatList.
    await act(async () => { list.setState({ cellsAroundViewport: { first: 8, last: 18 },
        renderMask: VendorList._createRenderMask(list.props, { first: 8, last: 18 }) }); });
    const image = renderer.root.findByProps({ 'data-row': 544 });
    unmount.mockClear(); scrollTo.mockClear();
    await act(async () => { renderer.update(render(Array.from({ length: 366 }, (_, i) => 235 + i))); });
    try {
        expect(unmount.mock.calls.flat()).not.toContain(544);
        expect(renderer.root.findByProps({ 'data-row': 544 })).toBe(image);
        expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 30900, animated: false }));
        expect(offsetChanged).toHaveBeenLastCalledWith(30900);
        // A late image/layout measurement above the visible anchor must not
        // wait for asynchronous reading-marker correction to converge.
        scrollTo.mockClear();
        await act(async () => { renderer.update(render(Array.from({ length: 366 }, (_, i) => 235 + i), 147)); });
        expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 31047, animated: false }));
        expect(unmount.mock.calls.flat()).not.toContain(544);
        expect(renderer.root.findByProps({ 'data-row': 544 })).toBe(image);
        expect(renderer.root.findAllByType('img').length).toBeLessThan(80);
    } finally { act(() => renderer.unmount()); }
});

it('rejects unsupported virtualizer internals instead of rendering the entire history', () => {
    expect(() => createAnchoredWebVirtualizedList(class {})).toThrow('Unsupported Web transcript virtualizer');
});

it.each([false, true])('uses committed DOM displacement instead of estimated prefix or duplicate browser anchoring (browser: %s)', async browserAnchored => {
    let list: any; let renderer: any; let rowTop = 100;
    const anchor = { isConnected: true, getBoundingClientRect: () => ({ top: rowTop, bottom: rowTop + 100 }) };
    const node = { scrollTop: 100, getBoundingClientRect: () => ({ top: 0, bottom: 600 }),
        querySelectorAll: () => [anchor], addEventListener() {}, removeEventListener() {} };
    const Row = ({ phase }: { phase: number }) => {
        React.useLayoutEffect(() => {
            if (phase === 1) { rowTop = browserAnchored ? 100 : 140; if (browserAnchored) node.scrollTop = 140; }
        }, [phase]);
        return <img data-transcript-key="anchor" />;
    };
    const render = (phase: number) => <List {...props(phase ? [0, 1] : [1])} ref={(value: any) => { list = value; }}
        getItemLayout={(_: unknown, index: number) => ({ index, offset: index * (phase === 2 ? 190 : 200), length: 200 })}
        renderItem={({ item }: { item: number }) => item === 1 ? <Row phase={phase} /> : <span />} />;
    await act(async () => { renderer = TestRenderer.create(render(0)); });
    list._scrollMetrics = { ...list._scrollMetrics, offset: 100, visibleLength: 600, contentLength: 1000 };
    list._scrollRef = { getScrollableNode: () => node, scrollTo: ({ y }: { y: number }) => {
        rowTop -= y - node.scrollTop; node.scrollTop = y;
    } };
    try {
        await act(async () => { renderer.update(render(1)); });
        expect(node.scrollTop).toBe(140);
        expect(rowTop).toBe(100);
        // Measured prefix estimates change while actual DOM stays unchanged.
        await act(async () => { renderer.update(render(2)); });
        expect(node.scrollTop).toBe(140);
        expect(rowTop).toBe(100);
    } finally { act(() => renderer.unmount()); }
});

it.each([[196, true, false], [891, true, false], [196, false, false], [36, true, true]] as const)('anchors visible media or falls back to a group (%spx, media visible: %s)', async (growth, mediaVisible, sliver) => {
    let list: any; let renderer: any; const initialMediaTop = sliver ? 2 : mediaVisible ? 60 : 700; let mediaTop = initialMediaTop; let summaryTop = sliver ? -148 : 0;
    const summary = { isConnected: true, getAttribute: () => 'summary',
        getBoundingClientRect: () => ({ top: summaryTop, bottom: summaryTop + (sliver ? 150 : 36) }) };
    const media = { isConnected: true, getAttribute: () => 'video',
        getBoundingClientRect: () => ({ top: mediaTop, bottom: mediaTop + 441 }) };
    const node = { scrollTop: 100, getBoundingClientRect: () => ({ top: 0, bottom: 600 }),
        querySelectorAll: () => [summary, media], addEventListener() {}, removeEventListener() {} };
    const Row = ({ phase }: { phase: number }) => {
        React.useLayoutEffect(() => { if (phase === 1) mediaTop += growth; }, [phase]);
        return <video />;
    };
    const data = (phase: number) => [
        { id: 'summary', type: sliver ? 'image-group' : 'agent-work-group' },
        ...(phase ? [{ id: 'older', type: 'message' }] : []),
        { id: 'video', type: 'message' },
    ];
    const render = (phase: number) => <List {...props([])} data={data(phase)}
        keyExtractor={(row: any) => row.id} ref={(value: any) => { list = value; }}
        renderItem={({ item }: any) => item.id === 'video' ? <Row phase={phase} /> : <span />} />;
    await act(async () => { renderer = TestRenderer.create(render(0)); });
    list._scrollMetrics = { ...list._scrollMetrics, offset: 100, visibleLength: 600, contentLength: 1000 };
    list._scrollRef = { getScrollableNode: () => node, scrollTo: ({ y }: { y: number }) => {
        const delta = y - node.scrollTop; mediaTop -= delta; summaryTop -= delta; node.scrollTop = y;
    } };
    try {
        await act(async () => renderer.update(render(1)));
        expect(mediaTop).toBe(mediaVisible ? initialMediaTop : initialMediaTop + growth);
        expect(node.scrollTop).toBe(mediaVisible ? 100 + growth : 100);
    } finally { act(() => renderer.unmount()); }
});

it('initializes the actual Web entry after the app Babel/Unistyles transform', () => {
    const module = { exports: {} as any };
    const runtimeRequire = (id: string) => {
        if (id === './anchoredWebVirtualizedList') return { createAnchoredWebVirtualizedList };
        if (id === 'react-native-web/dist/exports/VirtualizedList') return VendorList;
        // Model the exact boundary that failed in Metro: Unistyles emits a
        // functional wrapper, not the class whose private statics are required.
        if (id.includes('unistyles') && id.includes('VirtualizedList')) return { VirtualizedList: () => null };
        return require(id);
    };
    new Function('require', 'module', 'exports', transformedEntry)(runtimeRequire, module, module.exports);
    expect(module.exports.TranscriptList.render({ data: [], getItemLayout: () => ({ index: 0, offset: 0, length: 100 }) }, null).type.name)
        .toBe('AnchoredWebVirtualizedList');
});
