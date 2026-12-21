import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations.
import TestRenderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { ExpoRouterRequireContext } from './webDeferredRoutes.web';
import { createDeferredRouteRegistry } from './webDeferredRouteLoader.web';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createMockCtx(routes: Record<string, { default?: React.ComponentType<any> }>): ExpoRouterRequireContext {
    const fn = ((id: string) => {
        if (!(id in routes)) {
            throw new Error(`Unknown route: ${id}`);
        }
        return routes[id];
    }) as ExpoRouterRequireContext;
    fn.keys = () => Object.keys(routes);
    fn.resolve = (id: string) => id;
    fn.id = 'mock-deferred-ctx';
    return fn;
}

class TestErrorBoundary extends React.Component<
    { children?: React.ReactNode; onError: (error: unknown) => void },
    { hasError: boolean }
> {
    state = { hasError: false };
    static getDerivedStateFromError() {
        return { hasError: true };
    }
    componentDidCatch(error: unknown) {
        this.props.onError(error);
    }
    render() {
        return this.state.hasError ? React.createElement('error-fallback') : this.props.children;
    }
}

describe('createDeferredRouteRegistry', () => {
    it('renders the real route synchronously on Render #1 without Fallback when preloaded before mount', async () => {
        const fallbackRender = vi.fn();
        const Fallback = () => {
            fallbackRender();
            return React.createElement('deferred-fallback');
        };
        const ProjectsScreen = React.memo((props: { label?: string }) =>
            React.createElement('projects-screen', { label: props.label ?? 'default' }),
        );
        const ctx = createMockCtx({ './(app)/projects.tsx': { default: ProjectsScreen } });
        const registry = createDeferredRouteRegistry({
            importDeferredRoutesCtx: () => Promise.resolve(ctx),
            Fallback,
        });

        await registry.load();
        expect(registry.getResolvedCtx()).toBe(ctx);

        const Route = registry.getRouteModule('./(app)/projects.tsx').default;
        let tree!: ReturnType<typeof TestRenderer.create>;
        act(() => {
            tree = TestRenderer.create(React.createElement(Route, { label: 'instant' }));
        });

        // Must never flash Fallback or suspend into a React.lazy RetryLane
        expect(fallbackRender).not.toHaveBeenCalled();
        expect(tree.root.findAllByType('deferred-fallback' as any)).toHaveLength(0);
        const mounted = tree.root.findByType('projects-screen' as any);
        expect(mounted.props.label).toBe('instant');
        act(() => tree.unmount());
    });

    it('renders Fallback while chunk is in flight and transitions cleanly without remounting Target', async () => {
        let resolveChunk!: (ctx: ExpoRouterRequireContext) => void;
        const chunkPromise = new Promise<ExpoRouterRequireContext>((resolve) => {
            resolveChunk = resolve;
        });
        const mountCount = vi.fn();
        const unmountCount = vi.fn();
        const Screen = (props: { count: number }) => {
            React.useEffect(() => {
                mountCount();
                return () => { unmountCount(); };
            }, []);
            return React.createElement('live-screen', { count: props.count });
        };
        const Fallback = () => React.createElement('deferred-fallback');
        const registry = createDeferredRouteRegistry({
            importDeferredRoutesCtx: () => chunkPromise,
            Fallback,
        });

        const Route = registry.getRouteModule('./(app)/projects.tsx').default;
        let tree!: ReturnType<typeof TestRenderer.create>;
        act(() => {
            tree = TestRenderer.create(React.createElement(Route, { count: 1 }));
        });
        expect(tree.root.findAllByType('deferred-fallback' as any)).toHaveLength(1);
        expect(mountCount).not.toHaveBeenCalled();

        await act(async () => {
            resolveChunk(createMockCtx({ './(app)/projects.tsx': { default: Screen } }));
            await Promise.resolve();
        });
        expect(tree.root.findAllByType('deferred-fallback' as any)).toHaveLength(0);
        expect(tree.root.findByType('live-screen' as any).props.count).toBe(1);
        expect(mountCount).toHaveBeenCalledTimes(1);

        // Subsequent prop updates must never remount the resolved screen
        act(() => {
            tree.update(React.createElement(Route, { count: 2 }));
        });
        expect(tree.root.findByType('live-screen' as any).props.count).toBe(2);
        expect(mountCount).toHaveBeenCalledTimes(1);
        expect(unmountCount).not.toHaveBeenCalled();
        act(() => tree.unmount());
        expect(unmountCount).toHaveBeenCalledTimes(1);
    });

    it('surfaces chunk load errors to an ErrorBoundary and clears the failed promise so retry succeeds', async () => {
        const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const onError = vi.fn();
        let attempt = 0;
        const Screen = () => React.createElement('recovered-screen');
        const ctx = createMockCtx({ './(app)/projects.tsx': { default: Screen } });
        const registry = createDeferredRouteRegistry({
            importDeferredRoutesCtx: () => {
                attempt += 1;
                if (attempt === 1) return Promise.reject(new Error('chunk-load-failed'));
                return Promise.resolve(ctx);
            },
            Fallback: () => React.createElement('deferred-fallback'),
        });

        try {
            const Route = registry.getRouteModule('./(app)/projects.tsx').default;
            let tree!: ReturnType<typeof TestRenderer.create>;
            await act(async () => {
                tree = TestRenderer.create(
                    React.createElement(TestErrorBoundary, { onError }, React.createElement(Route)),
                );
                await Promise.resolve();
            });
            expect(onError).toHaveBeenCalledTimes(1);
            expect(tree.root.findAllByType('error-fallback' as any)).toHaveLength(1);
            act(() => tree.unmount());

            // Retry after failure must re-import and succeed
            await act(async () => {
                tree = TestRenderer.create(
                    React.createElement(TestErrorBoundary, { onError }, React.createElement(Route)),
                );
                await Promise.resolve();
            });
            expect(tree.root.findAllByType('recovered-screen' as any)).toHaveLength(1);
            expect(attempt).toBe(2);
            act(() => tree.unmount());
        } finally {
            consoleErrorSpy.mockRestore();
        }
    });
});
