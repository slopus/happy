import * as React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import type { ExpoRouterRequireContext } from './webDeferredRoutes.web';
import { createDeferredRouteRegistry } from './webDeferredRouteLoader.web';

const coreRoutesCtx: ExpoRouterRequireContext = (require as unknown as {
    context: (dir: string, recursive: boolean, filter: RegExp, mode: 'sync') => ExpoRouterRequireContext;
}).context(
    '../app',
    true,
    /^\.\/(?:(?:.+\/)?_layout|\(app\)\/index|\(app\)\/new\/index)\.[tj]sx?$/,
    'sync',
);

const coreKeys = coreRoutesCtx.keys();
const coreKeySet = new Set(coreKeys);

function parseDeferredRouteKeys(raw: string | undefined): string[] {
    if (!raw) {
        return [];
    }
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
            return [];
        }
        return parsed.filter((key): key is string => typeof key === 'string' && !coreKeySet.has(key));
    } catch {
        return [];
    }
}

const deferredKeys = parseDeferredRouteKeys(process.env.EXPO_PUBLIC_PAWS_WEB_DEFERRED_ROUTE_KEYS);
const allKeys = Array.from(new Set([...coreKeys, ...deferredKeys]));

export function shouldPreloadDeferredRoutes(pathname: string | undefined): boolean {
    if (!pathname) return false;
    const normalized = pathname.replace(/\/+$/, '') || '/';
    return normalized !== '/' && normalized !== '/new';
}

function DeferredRouteFallback() {
    const { theme } = useUnistyles();
    return React.createElement(
        View,
        {
            style: {
                flex: 1,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: 'transparent',
            },
        },
        React.createElement(ActivityIndicator, {
            size: 'small',
            color: theme?.colors?.textSecondary ?? '#888888',
        }),
    );
}

const deferredRegistry = createDeferredRouteRegistry({
    importDeferredRoutesCtx: () => import('./webDeferredRoutes.web').then((mod) => mod.deferredRoutesCtx),
    Fallback: DeferredRouteFallback,
});

function loadDeferredRoutesCtx(): Promise<ExpoRouterRequireContext> {
    return deferredRegistry.load();
}

if (typeof window !== 'undefined' && shouldPreloadDeferredRoutes(window.location?.pathname)) {
    void loadDeferredRoutesCtx().catch(() => undefined);
}

function getDeferredRouteModule(key: string): { default: React.ComponentType<any> } {
    return deferredRegistry.getRouteModule(key);
}

function webRouterContext(id: string): { default?: React.ComponentType<any>; [key: string]: unknown } {
    if (coreKeySet.has(id)) {
        return coreRoutesCtx(id);
    }
    return getDeferredRouteModule(id);
}

webRouterContext.keys = () => allKeys;
webRouterContext.resolve = (id: string) => (coreKeySet.has(id) ? coreRoutesCtx.resolve(id) : id);
webRouterContext.id = 'paws-web-router-ctx';

export const ctx: ExpoRouterRequireContext = webRouterContext;
