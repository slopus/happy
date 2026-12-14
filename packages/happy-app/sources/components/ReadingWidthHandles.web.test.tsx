// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadingWidthHandles } from './ReadingWidthHandles.web';
import { readingFrameWidth } from '@/utils/desktopReadingLayout';

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (values: Record<string, unknown>) => values.web ?? values.default },
}));
vi.mock('@/text', () => ({ t: () => '正文宽度' }));
vi.mock('react-native-unistyles', async () => {
    const { appThemes } = await import('@/themePacks');
    return { useUnistyles: () => ({ theme: appThemes.ginghamDark }) };
});

describe('reading frame edges', () => {
    let root: Root;
    let host: HTMLElement;
    const preview = vi.fn();
    const commit = vi.fn();
    const render = (available = 2000, value = 960) => act(() => root.render(
        <ReadingWidthHandles available={available} value={value} onPreview={preview} onCommit={commit} />,
    ));
    const edge = (side: string) => host.querySelector<HTMLElement>(`[data-testid="session-reading-resize-${side}"]`)!;
    const pointer = (target: EventTarget, type: string, clientX: number, pointerId = 1) => {
        const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        act(() => { target.dispatchEvent(event); });
    };

    beforeEach(() => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
        vi.clearAllMocks();
    });
    afterEach(() => {
        act(() => root.unmount());
        host.remove();
    });

    it.each([['left', -1], ['right', 1]] as const)('tracks the %s edge through the old cap and saves once on release', (side, direction) => {
        render();
        const handle = edge(side);
        const start = 1000 + direction * 605;
        expect(parseFloat(handle.style[side])).toBe(389);
        pointer(handle, 'pointerdown', start);
        pointer(window, 'pointermove', 0, 2);
        expect(preview).not.toHaveBeenCalled();
        pointer(window, 'pointermove', start + direction * 200);
        expect(preview).toHaveBeenLastCalledWith(1360);
        render(2000, 1360);
        expect(parseFloat(handle.style[side])).toBe(189);
        pointer(window, 'pointermove', 1000 + direction * 900);
        expect(preview).toHaveBeenLastCalledWith(1600);
        expect(readingFrameWidth(1600, 2000)).toBe(1800);
        expect(commit).not.toHaveBeenCalled();
        pointer(window, 'pointerup', 1000 + direction * 1200);
        expect(commit).toHaveBeenCalledExactlyOnceWith(2000);
        expect(preview).toHaveBeenLastCalledWith(null);
    });

    it('clamps to the minimum, cancels interrupted drags and never persists transient container constraints', () => {
        render(1100, 1900);
        expect(edge('left').getAttribute('aria-valuenow')).toBe('1100');
        pointer(edge('left'), 'pointerdown', 5);
        pointer(window, 'pointerup', 5);
        expect(commit).not.toHaveBeenCalled();
        pointer(edge('left'), 'pointerdown', 5);
        pointer(window, 'pointermove', 300);
        expect(preview).toHaveBeenLastCalledWith(800);
        pointer(window, 'pointercancel', 300);
        expect(preview).toHaveBeenLastCalledWith(null);
        pointer(edge('right'), 'pointerdown', 1095);
        pointer(window, 'pointermove', 1085);
        render(760);
        expect(preview).toHaveBeenLastCalledWith(null);
        expect(host.children).toHaveLength(0);
        pointer(window, 'pointerup', 800);
        expect(commit).not.toHaveBeenCalled();
    });

    it('adjusts from either edge by keyboard, including Home and End', () => {
        render();
        for (const [side, key, expected] of [['left', 'ArrowLeft', 976], ['right', 'ArrowLeft', 944],
            ['left', 'Home', 800], ['right', 'End', 2000]] as const) {
            act(() => { edge(side).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key })); });
            expect(commit).toHaveBeenLastCalledWith(expected);
        }
    });
});
