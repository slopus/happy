import { describe, expect, it, vi } from 'vitest';
import * as React from 'react';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { keepReadingOrder, useSidebarReadingOrder } from './sidebarReadingOrder';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));

const header = (key: string) => ({ type: 'compact-header', key });
const row = (key: string, last = false, status = 'idle') => ({
    key, type: 'compact-session', session: { id: key, status },
    showBorder: !last, marginBottom: last ? 4 : 0,
});

describe('mobile reading order', () => {
    const previous = [header('project-a'), row('a'), row('b', true), header('project-c'), row('c', true)];
    it('keeps projects and rows in place with fresh content, actions and separators', () => {
        const freshHeader = header('project-a');
        const next = [header('project-c'), row('c', true), freshHeader, row('b', false, 'running'), row('a', true)];
        const pinned = keepReadingOrder(previous, next);
        expect(pinned.map(item => item.key)).toEqual(previous.map(item => item.key));
        expect(pinned[0]).toBe(freshHeader);
        expect(pinned[1]).toMatchObject({ showBorder: true, marginBottom: 0 });
        expect(pinned[2]).toMatchObject({ session: { status: 'running' }, showBorder: false, marginBottom: 4 });
        expect(next[3]).toMatchObject({ showBorder: true });
    });
    it('allows moved, removed, added, grouped and pinned rows to appear immediately', () => {
        for (const next of [
            previous.slice(0, 3), [...previous, row('d')],
            [header('project-a'), row('a'), header('project-c'), row('b'), row('c')],
            [header('pinned-header'), row('a'), row('b'), header('project-c'), row('c')],
            [header('project-a'), row('b'), row('b'), header('project-c'), row('c')],
        ]) expect(keepReadingOrder(previous, next)).toBe(next);
    });
    it('does not reuse an invalid ordering with duplicate keys', () => {
        const next = [row('a'), row('b')];
        expect(keepReadingOrder([row('a'), row('a')], next)).toBe(next);
    });
    it('retains list order only within the same list', () => {
        const section = { type: 'list', key: 'list-1' };
        const before = [section, { type: 'session', key: '1' }, { type: 'session', key: '2' }];
        expect(keepReadingOrder(before, [section, before[2], before[1]])).toEqual(before);
    });
    it('holds live activity while reading and applies changes at the top or on explicit reorder', () => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        const initial = [row('one'), row('two', true)];
        const active = [row('two', false, 'running'), row('one', true)];
        let list!: ReturnType<typeof useSidebarReadingOrder<(typeof initial)[number]>>;
        function Probe({ rows, order }: { rows: typeof initial; order: number }) {
            list = useSidebarReadingOrder(rows, 'projects', order);
            return null;
        }
        const render = (rows: typeof initial, order = 0) => React.createElement(Probe, { rows, order });
        let renderer: any;
        try {
            React.act(() => { renderer = TestRenderer.create(render(initial)); });
            React.act(() => list.onReadingChange?.(true));
            React.act(() => renderer.update(render(active)));
            expect(list.ordered.map(item => item.key)).toEqual(['one', 'two']);
            expect(list.ordered[1].session.status).toBe('running');
            React.act(() => list.onReadingChange?.(false));
            expect(list.ordered).toBe(active);
            React.act(() => list.onReadingChange?.(true));
            React.act(() => renderer.update(render(initial, 1)));
            expect(list.ordered).toBe(initial);
        } finally {
            React.act(() => renderer?.unmount());
            vi.unstubAllGlobals();
        }
    });
});
