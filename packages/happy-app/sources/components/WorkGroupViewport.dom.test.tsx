// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { WorkGroupViewport } from './WorkGroupViewport.web';

vi.mock('react-native', async () => await vi.importActual('react-native-web'));

it('uses the real RN Web scroll event and preserves a later tool action in a bounded DOM window', async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 800 });
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1200 });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const open = vi.fn();
    try {
        await act(async () => root.render(<WorkGroupViewport items={Array.from({ length: 300 }, (_, index) => index)}
            getKey={item => String(item)} accessibilityLabel="Tools" renderItem={item =>
                <button onClick={() => open(item)} data-tool={item}>Tool {item}</button>} />));
        const viewport = host.querySelector<HTMLElement>('[data-transcript-inner-scroll]')!;
        expect(viewport.getAttribute('tabindex')).toBe('0');
        expect(viewport.getAttribute('role')).toBe('region');
        expect(host.querySelectorAll('button').length).toBeLessThan(24);
        viewport.scrollTop = 2800;
        await act(async () => viewport.dispatchEvent(new Event('scroll')));
        expect(host.querySelector('[data-tool="0"]')).toBeNull();
        const tool = host.querySelector<HTMLButtonElement>('[data-tool="100"]')!;
        expect(tool).not.toBeNull();
        await act(async () => tool.click());
        expect(open).toHaveBeenCalledWith(100);
        expect(host.querySelectorAll('button').length).toBeLessThan(24);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
    }
});
