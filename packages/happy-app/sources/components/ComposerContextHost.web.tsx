import * as React from 'react';
import { createPortal } from 'react-dom';
import type { ComposerContextHostProps } from './ComposerContextHost';

/** Follow the actual input panel, including attachment growth, before paint. */
export function ComposerContextHost({ children, anchorRef }: ComposerContextHostProps) {
    const overlayRef = React.useRef<HTMLDivElement>(null);
    const scheduleRef = React.useRef<() => void>(() => {});
    React.useLayoutEffect(() => {
        const anchor = anchorRef.current as unknown as HTMLElement | null;
        const overlay = overlayRef.current;
        if (!anchor || !overlay) return;
        let frameId: number | null = null;
        let lastLeft = '';
        let lastBottom = '';
        let lastWidth = '';
        let lastMaxHeight = '';
        const update = () => {
            frameId = null;
            const rect = anchor.getBoundingClientRect();
            const viewport = window.visualViewport;
            const top = viewport?.offsetTop ?? 0;
            const left = viewport?.offsetLeft ?? 0;
            const width = viewport?.width ?? window.innerWidth;
            const nextLeft = `${Math.max(left, Math.min(rect.left, left + width - Math.min(rect.width, width)))}px`;
            const nextBottom = `${window.innerHeight - rect.top}px`;
            const nextWidth = `${Math.min(rect.width, width)}px`;
            const nextMaxHeight = `${Math.max(80, Math.min(400, rect.top - top))}px`;
            if (
                overlay.style.visibility === 'visible'
                && lastLeft === nextLeft
                && lastBottom === nextBottom
                && lastWidth === nextWidth
                && lastMaxHeight === nextMaxHeight
            ) {
                return;
            }
            lastLeft = nextLeft;
            lastBottom = nextBottom;
            lastWidth = nextWidth;
            lastMaxHeight = nextMaxHeight;
            Object.assign(overlay.style, {
                visibility: 'visible',
                left: nextLeft,
                bottom: nextBottom,
                width: nextWidth,
                maxHeight: nextMaxHeight,
            });
        };
        const schedule = () => {
            if (frameId !== null) return;
            if (typeof requestAnimationFrame === 'function') {
                frameId = requestAnimationFrame(update);
            } else {
                update();
            }
        };
        const handleScroll = (event: Event) => {
            const target = event.target;
            if (target && target !== window && target !== document && target instanceof Node && !target.contains(anchor)) {
                return;
            }
            schedule();
        };
        scheduleRef.current = schedule;
        // Size changes cover textarea wrapping and attachment thumbnails. Style
        // mutations on ancestors cover layout transitions that only move it.
        const resize = new ResizeObserver(schedule);
        const mutation = new MutationObserver(schedule);
        let node: HTMLElement | null = anchor;
        for (let depth = 0; node && node !== document.body && depth < 6; depth++, node = node.parentElement) {
            resize.observe(node);
            mutation.observe(node, { attributes: true, attributeFilter: ['style', 'class'] });
        }
        window.addEventListener('resize', schedule);
        window.addEventListener('scroll', handleScroll, { capture: true, passive: true });
        window.visualViewport?.addEventListener('resize', schedule);
        window.visualViewport?.addEventListener('scroll', schedule);
        update();
        return () => {
            if (frameId !== null && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(frameId);
                frameId = null;
            }
            scheduleRef.current = () => {};
            resize.disconnect(); mutation.disconnect();
            window.removeEventListener('resize', schedule);
            window.removeEventListener('scroll', handleScroll, true);
            window.visualViewport?.removeEventListener('resize', schedule);
            window.visualViewport?.removeEventListener('scroll', schedule);
        };
    }, [anchorRef]);
    const mountedRef = React.useRef(false);
    React.useLayoutEffect(() => {
        if (!mountedRef.current) {
            mountedRef.current = true;
            return;
        }
        scheduleRef.current();
    }, [children]);
    return typeof document === 'undefined' ? null : createPortal(
        <div ref={overlayRef} style={{ position: 'fixed', zIndex: 100000, display: 'flex', flexDirection: 'column', visibility: 'hidden' }}>{children}</div>, document.body,
    );
}
