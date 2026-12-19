// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ComposerContextHost } from './ComposerContextHost.web';
import { ComposerTooltipHost } from './ComposerTooltipHost.web';

vi.mock('react-native', () => ({
    View: React.forwardRef<HTMLDivElement, any>((props, ref) => <div ref={ref} {...props} />),
}));

const makeRect = (top: number, left = 40, width = 600, height = 80) => ({
    top,
    bottom: top + height,
    left,
    right: left + width,
    width,
    height,
    x: left,
    y: top,
    toJSON() {},
});

describe('Composer overlay hosts rAF coalescing and scroll filtering', () => {
    let root: Root;
    let host: HTMLDivElement;
    let frames: Array<FrameRequestCallback>;
    let cancelSpy: ReturnType<typeof vi.fn>;
    const flush = () => act(() => {
        const pending = frames.splice(0);
        pending.forEach(cb => cb(16));
    });

    beforeEach(() => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        frames = [];
        let nextId = 1;
        cancelSpy = vi.fn();
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
            frames.push(cb);
            return nextId++;
        });
        vi.stubGlobal('cancelAnimationFrame', cancelSpy);
        vi.stubGlobal('ResizeObserver', class {
            observe() {}
            disconnect() {}
        });
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
    });

    afterEach(() => {
        act(() => root.unmount());
        host.remove();
        vi.unstubAllGlobals();
    });

    it('coalesces ancestor scroll bursts in ComposerContextHost and ignores unrelated scroll containers', () => {
        const ancestor = document.createElement('div');
        const anchor = document.createElement('div');
        const siblingScroll = document.createElement('div');
        ancestor.appendChild(anchor);
        document.body.append(ancestor, siblingScroll);

        let anchorTop = 500;
        const rectSpy = vi.fn(() => makeRect(anchorTop));
        anchor.getBoundingClientRect = rectSpy;
        const anchorRef = { current: anchor } as any;
        const child = <div data-testid="ctx-panel">Context</div>;

        try {
            const onClose = vi.fn();
            act(() => root.render(<ComposerContextHost anchorRef={anchorRef} fromButton={false} onClose={onClose}>{child}</ComposerContextHost>));
            // Initial mount measures synchronously once so the overlay is positioned before paint.
            expect(rectSpy).toHaveBeenCalledTimes(1);
            expect(frames).toHaveLength(0);

            // Re-rendering with the exact same children must not trigger a synchronous reflow.
            act(() => root.render(<ComposerContextHost anchorRef={anchorRef} fromButton={false} onClose={onClose}>{child}</ComposerContextHost>));
            expect(rectSpy).toHaveBeenCalledTimes(1);
            expect(frames).toHaveLength(0);

            // Scrolling an unrelated sibling container (e.g. transcript list) must not measure or schedule rAF.
            siblingScroll.dispatchEvent(new Event('scroll'));
            siblingScroll.dispatchEvent(new Event('scroll'));
            expect(rectSpy).toHaveBeenCalledTimes(1);
            expect(frames).toHaveLength(0);

            // Burst scroll events on an ancestor coalesce into a single rAF measurement.
            anchorTop = 460;
            ancestor.dispatchEvent(new Event('scroll'));
            ancestor.dispatchEvent(new Event('scroll'));
            ancestor.dispatchEvent(new Event('scroll'));
            expect(rectSpy).toHaveBeenCalledTimes(1);
            expect(frames).toHaveLength(1);

            flush();
            expect(rectSpy).toHaveBeenCalledTimes(2);
            const portal = document.body.querySelector('[data-testid="ctx-panel"]')?.parentElement as HTMLElement;
            expect(portal.style.bottom).toBe(`${window.innerHeight - 460}px`);
        } finally {
            ancestor.remove();
            siblingScroll.remove();
        }
    });

    it('coalesces window scroll bursts in ComposerTooltipHost and ignores unrelated scroll containers', () => {
        const siblingScroll = document.createElement('div');
        document.body.appendChild(siblingScroll);
        const rectSpy = vi.fn(() => makeRect(300, 100, 32, 32));
        const originalGetRect = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = rectSpy as any;

        try {
            act(() => root.render(
                <ComposerTooltipHost visible={true}>
                    <div data-testid="tooltip-body">Tooltip</div>
                </ComposerTooltipHost>,
            ));
            const callsAfterMount = rectSpy.mock.calls.length;
            expect(callsAfterMount).toBeGreaterThanOrEqual(1);
            expect(frames).toHaveLength(0);

            // Scrolling an unrelated sibling container does not schedule rAF.
            siblingScroll.dispatchEvent(new Event('scroll'));
            expect(frames).toHaveLength(0);
            expect(rectSpy).toHaveBeenCalledTimes(callsAfterMount);

            // Burst window scroll events coalesce into a single rAF measurement.
            window.dispatchEvent(new Event('scroll'));
            window.dispatchEvent(new Event('scroll'));
            window.dispatchEvent(new Event('scroll'));
            expect(rectSpy).toHaveBeenCalledTimes(callsAfterMount);
            expect(frames).toHaveLength(1);

            flush();
            expect(rectSpy.mock.calls.length).toBeGreaterThan(callsAfterMount);
        } finally {
            Element.prototype.getBoundingClientRect = originalGetRect;
            siblingScroll.remove();
        }
    });
});
