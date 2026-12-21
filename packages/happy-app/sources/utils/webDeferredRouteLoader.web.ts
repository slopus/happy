import * as React from 'react';
import type { ExpoRouterRequireContext } from './webDeferredRoutes.web';

const EmptyDeferredRoute: React.ComponentType<any> = () => null;

type RouteLoadState =
    | { status: 'ready'; Component: React.ComponentType<any> }
    | { status: 'loading' }
    | { status: 'error'; error: unknown };

export interface DeferredRouteRegistry {
    load: () => Promise<ExpoRouterRequireContext>;
    getResolvedCtx: () => ExpoRouterRequireContext | null;
    getRouteModule: (key: string) => { default: React.ComponentType<any> };
}

/**
 * Synchronous-first registry for Web deferred Expo Router screens.
 *
 * When a deferred chunk has already finished preloading before a route mounts,
 * the wrapper resolves the real route component synchronously on Render #1
 * instead of entering `React.lazy` / `<React.Suspense>` (whose low-priority
 * `RetryLane` can be starved for many seconds by background store hydration).
 * When the chunk is still in flight, it shows `Fallback` and transitions via a
 * standard DefaultLane state update without remounting the resolved screen.
 */
export function createDeferredRouteRegistry(options: {
    importDeferredRoutesCtx: () => Promise<ExpoRouterRequireContext>;
    Fallback: React.ComponentType;
}): DeferredRouteRegistry {
    let deferredCtxPromise: Promise<ExpoRouterRequireContext> | null = null;
    let resolvedDeferredCtx: ExpoRouterRequireContext | null = null;
    const resolvedComponentCache = new Map<string, React.ComponentType<any>>();
    const wrappedRouteCache = new Map<string, { default: React.ComponentType<any> }>();

    const load = (): Promise<ExpoRouterRequireContext> => {
        if (resolvedDeferredCtx) {
            return Promise.resolve(resolvedDeferredCtx);
        }
        if (!deferredCtxPromise) {
            deferredCtxPromise = options
                .importDeferredRoutesCtx()
                .then((ctx) => {
                    resolvedDeferredCtx = ctx;
                    return ctx;
                })
                .catch((error) => {
                    deferredCtxPromise = null;
                    throw error;
                });
        }
        return deferredCtxPromise;
    };

    const resolveComponent = (
        key: string,
        deferredCtx: ExpoRouterRequireContext,
    ): React.ComponentType<any> => {
        let comp = resolvedComponentCache.get(key);
        if (!comp) {
            const mod = deferredCtx(key);
            comp = mod?.default ?? EmptyDeferredRoute;
            resolvedComponentCache.set(key, comp);
        }
        return comp;
    };

    const getRouteModule = (key: string): { default: React.ComponentType<any> } => {
        let cached = wrappedRouteCache.get(key);
        if (!cached) {
            const WrappedRoute: React.ComponentType<any> = (props) => {
                const [state, setState] = React.useState<RouteLoadState>(() => {
                    if (!resolvedDeferredCtx) {
                        return { status: 'loading' };
                    }
                    try {
                        return { status: 'ready', Component: resolveComponent(key, resolvedDeferredCtx) };
                    } catch (error) {
                        return { status: 'error', error };
                    }
                });

                React.useEffect(() => {
                    if (state.status !== 'loading') {
                        return;
                    }
                    let cancelled = false;
                    void load()
                        .then((deferredCtx) => resolveComponent(key, deferredCtx))
                        .then(
                            (Component) => {
                                if (!cancelled) {
                                    setState({ status: 'ready', Component });
                                }
                            },
                            (error) => {
                                if (!cancelled) {
                                    setState({ status: 'error', error });
                                }
                            },
                        );
                    return () => {
                        cancelled = true;
                    };
                }, [state.status]);

                if (state.status === 'error') {
                    throw state.error;
                }
                if (state.status === 'loading') {
                    return React.createElement(options.Fallback);
                }
                return React.createElement(state.Component, props);
            };
            WrappedRoute.displayName = `DeferredWebRoute(${key})`;
            cached = { default: WrappedRoute };
            wrappedRouteCache.set(key, cached);
        }
        return cached;
    };

    return {
        load,
        getResolvedCtx: () => resolvedDeferredCtx,
        getRouteModule,
    };
}
