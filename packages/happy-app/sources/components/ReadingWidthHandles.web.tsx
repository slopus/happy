import * as React from 'react';
import { useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import { MIN_READING_WIDTH, readingFrameWidth, readingWidthFromFrame } from '@/utils/desktopReadingLayout';
import type { ReadingWidthHandlesProps } from './ReadingWidthHandles';

type Edge = 'left' | 'right';

export function ReadingWidthHandles({ available, value, onPreview, onCommit }: ReadingWidthHandlesProps) {
    const { theme } = useUnistyles();
    const [hover, setHover] = React.useState<Edge | null>(null);
    const [focus, setFocus] = React.useState<Edge | null>(null);
    const [active, setActive] = React.useState<Edge | null>(null);
    const stopDrag = React.useRef<(() => void) | null>(null);
    const width = Math.min(available, value);
    const frame = readingFrameWidth(width, available);
    const label = t('desktopWorkspace.readingWidth');

    // Cancel an interrupted preview without overwriting a wider saved preference.
    React.useEffect(() => () => stopDrag.current?.(), [available]);
    if (available <= MIN_READING_WIDTH) return null;

    const begin = (event: React.PointerEvent<HTMLDivElement>, edge: Edge) => {
        if (event.button !== 0 || event.isPrimary === false || stopDrag.current) return;
        event.preventDefault();
        event.stopPropagation();
        const { pointerId, clientX, currentTarget } = event;
        const direction = edge === 'right' ? 1 : -1;
        const nextWidth = (x: number) => readingWidthFromFrame(frame + 2 * direction * (x - clientX), available);
        const move = (e: PointerEvent) => {
            if (e.pointerId === pointerId) onPreview(nextWidth(e.clientX));
        };
        const finish = (e?: Event) => {
            if (e && 'pointerId' in e && e.pointerId !== pointerId) return;
            stopDrag.current = null;
            window.removeEventListener('pointermove', move, true);
            window.removeEventListener('pointerup', finish, true);
            window.removeEventListener('pointercancel', finish, true);
            window.removeEventListener('blur', finish);
            currentTarget.removeEventListener('lostpointercapture', finish);
            if (currentTarget.hasPointerCapture?.(pointerId)) currentTarget.releasePointerCapture(pointerId);
            setActive(null);
            onPreview(null);
            if (e?.type === 'pointerup') {
                const next = nextWidth((e as PointerEvent).clientX);
                if (next !== width) onCommit(next);
            }
        };
        stopDrag.current = finish;
        setActive(edge);
        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', finish, true);
        window.addEventListener('pointercancel', finish, true);
        window.addEventListener('blur', finish);
        currentTarget.addEventListener('lostpointercapture', finish);
        try {
            currentTarget.setPointerCapture?.(pointerId);
        } catch {
            // Window listeners also handle hosts without pointer capture.
        }
    };

    return (['left', 'right'] as const).map(edge => {
        const highlighted = active === edge || focus === edge || hover === edge;
        return <div
            key={edge}
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={label}
            aria-valuemin={MIN_READING_WIDTH}
            aria-valuemax={available}
            aria-valuenow={width}
            aria-valuetext={`${width} px`}
            title={label}
            data-testid={`session-reading-resize-${edge}`}
            onPointerEnter={() => setHover(edge)}
            onPointerLeave={() => setHover(null)}
            onFocus={() => setFocus(edge)}
            onBlur={() => setFocus(null)}
            onPointerDown={event => begin(event, edge)}
            onKeyDown={event => {
                if (stopDrag.current) return;
                const step = edge === 'right' ? 16 : -16;
                let next: number;
                switch (event.key) {
                    case 'Home': next = MIN_READING_WIDTH; break;
                    case 'End': next = available; break;
                    case 'ArrowLeft': next = width - step; break;
                    case 'ArrowRight': next = width + step; break;
                    default: return;
                }
                event.preventDefault();
                event.stopPropagation();
                const clamped = Math.min(available, Math.max(MIN_READING_WIDTH, next));
                if (clamped !== width) onCommit(clamped);
            }}
            style={{
                position: 'absolute', top: 16, bottom: 16, zIndex: 10, width: 12,
                [edge]: Math.max(0, (available - frame) / 2 - 6),
                cursor: 'col-resize', touchAction: 'none', userSelect: 'none',
                display: 'flex', justifyContent: 'center', alignItems: 'center', outline: 'none',
            }}
        >
            <div aria-hidden="true" style={{
                width: 3, height: highlighted ? 48 : 32, borderRadius: 3,
                background: highlighted ? theme.colors.textLink : theme.colors.divider,
            }} />
        </div>;
    });
}
