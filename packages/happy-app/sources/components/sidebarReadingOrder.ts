import * as React from 'react';
import { Platform } from 'react-native';

type Row = { key: string; type: string; marginBottom?: number; showBorder?: boolean };
type Slot = { key: string; section: string };

function orderOf(rows: readonly Row[]): Slot[] {
    let group = '';
    let machine = '';
    return rows.map(({ key, type }) => {
        if (type === 'compact-header' && key.startsWith('machine-')) machine = key;
        if (type === 'compact-header' && key.startsWith('project-')) {
            group = key;
            return { key, section: machine };
        }
        if (type !== 'session' && type !== 'compact-session') group = key;
        return { key, section: group };
    });
}

// Only a permutation within the same sections may be postponed. Changes to
// membership, pinning, the chosen tab or a collapsed group take effect now.
export function keepReadingOrder<T extends Row>(previous: readonly T[], next: T[]): T[] {
    if (previous.length !== next.length || previous.every((item, i) => item.key === next[i].key)) return next;
    const order = orderOf(previous);
    const slots = orderOf(next);
    const indices = new Map(slots.map(({ key }, i) => [key, i]));
    if (indices.size !== next.length || new Set(order.map(slot => slot.key)).size !== order.length) return next;
    const result: T[] = [];
    for (const [i, slot] of order.entries()) {
        const index = indices.get(slot.key);
        if (index === undefined || slots[index].section !== slot.section) return next;
        const item = next[index];
        if (item.type === 'compact-session') {
            // Margins and separators belong to the slot, not the old occupant.
            const { marginBottom, showBorder } = previous[i];
            result.push({ ...item, marginBottom, showBorder });
        } else {
            result.push(item);
        }
    }
    return result;
}

export function useSidebarReadingOrder<T extends Row>(rows: T[], view: string, manualOrder?: unknown) {
    const [reading, setReading] = React.useState(false);
    const last = React.useRef<{ rows: T[]; view: string; manualOrder: unknown } | null>(null);
    const ordered = React.useMemo(() => {
        const previous = last.current;
        return Platform.OS !== 'web' && reading && previous?.view === view && previous.manualOrder === manualOrder
            ? keepReadingOrder(previous.rows, rows)
            : rows;
    }, [manualOrder, reading, rows, view]);
    React.useLayoutEffect(() => { last.current = { rows: ordered, view, manualOrder }; }, [ordered, view, manualOrder]);
    return { ordered, onReadingChange: Platform.OS === 'web' ? undefined : setReading };
}
