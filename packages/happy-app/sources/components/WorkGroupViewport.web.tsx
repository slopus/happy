import * as React from 'react';
import { View, useWindowDimensions } from 'react-native';
import type { WorkGroupViewportProps } from './WorkGroupViewport';
import { readWorkGroupNumber, readWorkGroupOffset, rememberWorkGroupNumber, rememberWorkGroupOffset } from './workGroupViewportState';
import { TranscriptReadingContext } from './transcriptReading';
export { useWorkGroupViewportIdentity } from './workGroupViewportState';

const OVERSCAN = 72;

/** A small, independent Web scroll owner. The outer transcript virtualizer
 * cannot bound children that all live in one work-group cell. Keep only the
 * internal visible rows mounted, with measured spacers for variable heights. */
export function WorkGroupViewport<Item>(props: WorkGroupViewportProps<Item>) {
    const { height: windowHeight } = useWindowDimensions();
    const reading = React.useContext(TranscriptReadingContext);
    const node = React.useRef<HTMLElement | null>(null);
    const heights = React.useRef(new Map<string, number>());
    const anchor = React.useRef<{ key: string; offset: number } | null>(null);
    const [scrollTop, setScrollTop] = React.useState(() => readWorkGroupOffset(props.stateKeys));
    const [revision, setRevision] = React.useState(0);
    const geometryOwner = props.measurementScope ?? props.stateKeys?.[0];
    const previousOwner = React.useRef(geometryOwner);
    const frame = React.useRef<number | null>(null);
    const expectedScroll = React.useRef<number | null>(null);
    const pendingUserCapture = React.useRef<(() => void) | undefined>(undefined);
    const keys = props.items.map(props.getKey);
    for (const key of keys) {
        if (heights.current.has(key) || !props.measurementScope) continue;
        const cached = readWorkGroupNumber(JSON.stringify(['height', props.measurementScope, key]));
        if (cached !== undefined) heights.current.set(key, cached);
    }
    const estimated = props.estimatedRowHeight ?? 28;
    const offsets = [0];
    for (const key of keys) offsets.push(offsets[offsets.length - 1] + (heights.current.get(key) ?? estimated));
    const total = offsets[offsets.length - 1];
    const height = Math.min(Math.max(1, Math.min(288, windowHeight / 2) - (props.viewportChrome ?? 0)), total);
    const overflows = total > height + 0.5;
    const clampedTop = Math.min(scrollTop, Math.max(0, total - height));
    let first = 0;
    while (first < keys.length && offsets[first + 1] <= clampedTop - OVERSCAN) first++;
    let last = first;
    while (last < keys.length && offsets[last] < clampedTop + height + OVERSCAN) last++;

    const capture = (top: number) => {
        const index = keys.findIndex((_key, row) => offsets[row + 1] > top);
        anchor.current = index >= 0 ? { key: keys[index], offset: top - offsets[index] } : null;
    };
    const live = React.useRef({ props, keys, offsets, total, height, scrollTop });
    live.current = { props, keys, offsets, total, height, scrollTop };
    // Prepending historical tools or measuring an earlier row must not move the
    // tool the user is reading inside this independent viewport.
    React.useLayoutEffect(() => {
        if (previousOwner.current !== geometryOwner) {
            previousOwner.current = geometryOwner;
            heights.current.clear();
            anchor.current = null;
            const next = Math.max(0, Math.min(total - height, readWorkGroupOffset(props.stateKeys)));
            if (node.current && Math.abs(node.current.scrollTop - next) > 0.5) {
                expectedScroll.current = next;
                node.current.scrollTop = next;
            }
            setScrollTop(next);
            setRevision(value => value + 1);
            return;
        }
        const index = anchor.current ? keys.indexOf(anchor.current.key) : -1;
        const next = Math.max(0, Math.min(total - height, index >= 0
            ? offsets[index] + anchor.current!.offset : clampedTop));
        if (node.current && Math.abs(node.current.scrollTop - next) > 0.5) {
            expectedScroll.current = next;
            node.current.scrollTop = next;
        }
        if (Math.abs(scrollTop - next) > 0.5) setScrollTop(next);
        capture(next);
        rememberWorkGroupOffset(props.stateKeys, next);
        // Geometry, rather than a fresh props array, controls reconciliation.
    }, [keys.join('\u0000'), revision, height, geometryOwner]);
    React.useEffect(() => () => {
        if (frame.current !== null) cancelAnimationFrame(frame.current);
    }, []);
    React.useEffect(() => {
        const retained = new Set(keys);
        for (const key of heights.current.keys()) if (!retained.has(key)) heights.current.delete(key);
    }, [keys.join('\u0000')]);
    React.useLayoutEffect(() => reading?.registerViewport?.(target => {
        const owner = reading.viewportOwner;
        const current = live.current;
        if (!owner || !node.current || !current.props.getReadingMessageIds) return false;
        const index = current.props.items.findIndex(item => current.props.getReadingMessageIds!(item).some(id =>
            owner.wireId(id) === target.anchorId
            && (target.anchorBlock === undefined || owner.blockKey?.(id) === target.anchorBlock)));
        if (index < 0) return false;
        const next = Math.max(0, Math.min(current.total - current.height, current.offsets[index]));
        const changed = Math.abs(current.scrollTop - next) > 0.5 || Math.abs(node.current.scrollTop - next) > 0.5;
        anchor.current = { key: current.keys[index], offset: next - current.offsets[index] };
        if (Math.abs(node.current.scrollTop - next) > 0.5) {
            expectedScroll.current = next;
            node.current.scrollTop = next;
        }
        rememberWorkGroupOffset(current.props.stateKeys, next);
        setScrollTop(next);
        return changed;
    }), [reading?.registerViewport, reading?.viewportOwner]);
    // Registration/visible-window commits are events. Notify a pending restore
    // once its target marker has mounted; no retry timer or scroll polling.
    React.useLayoutEffect(() => {
        reading?.viewportLayout?.();
        const capture = pendingUserCapture.current;
        pendingUserCapture.current = undefined;
        capture?.();
    }, [first, last, scrollTop, keys.join('\u0000'), reading?.viewportLayout]);

    if (!props.items.length) return null;
    return <View
        ref={node as any}
        testID={props.testID}
        nativeID={props.nativeID}
        style={[props.style, { height, minHeight: 0, gap: 0, overflowY: 'auto', overflowX: 'hidden',
            overflowAnchor: 'none', overscrollBehavior: overflows ? 'contain' : 'auto' } as any]}
        {...{ tabIndex: 0, role: 'region', 'aria-label': props.accessibilityLabel,
            ...(overflows ? { dataSet: { transcriptInnerScroll: 'true' } } : {}),
            onScroll: (event: any) => {
                const top = event.currentTarget?.scrollTop ?? event.nativeEvent?.contentOffset?.y ?? 0;
                const programmatic = expectedScroll.current !== null && Math.abs(top - expectedScroll.current) <= 0.5;
                expectedScroll.current = null;
                if (!programmatic && Math.abs(top - live.current.scrollTop) > 0.5) {
                    pendingUserCapture.current = node.current ? reading?.viewportUserScroll?.(node.current) : undefined;
                }
                capture(top);
                rememberWorkGroupOffset(props.stateKeys, top);
                setScrollTop(top);
            } }}
    >
        {first > 0 ? <View aria-hidden style={{ height: offsets[first] }} /> : null}
        {props.items.slice(first, last).map((item, index) => {
            const key = keys[first + index];
            return <View key={key} style={{ paddingBottom: 2 }} onLayout={event => {
                const measured = event.nativeEvent.layout.height;
                if (!(measured > 0) || Math.abs((heights.current.get(key) ?? estimated) - measured) <= 0.5) return;
                heights.current.set(key, measured);
                if (props.measurementScope) rememberWorkGroupNumber(JSON.stringify(['height', props.measurementScope, key]), measured);
                // RN Web layout callbacks can arrive together after a commit.
                // Reconcile their shared geometry once before the next paint.
                if (frame.current === null) frame.current = requestAnimationFrame(() => {
                    frame.current = null;
                    setRevision(value => value + 1);
                });
            }}>{props.renderItem(item)}</View>;
        })}
        {last < keys.length ? <View aria-hidden style={{ height: total - offsets[last] }} /> : null}
    </View>;
}
