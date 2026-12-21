import * as React from 'react';
import type { CodexModelCatalog } from '@slopus/happy-wire';
import { machineGetCodexModelCatalog } from '@/sync/ops';
import {
    readCodexModelCatalogCache,
    saveCodexModelCatalogCache,
    type CodexModelCatalogCacheScope,
} from '@/sync/codexModelCatalogPersistence';

export function useCodexModelCatalog(args: {
    machineId: string | null;
    directory: string | null;
    accountScopeKey?: string | null;
    expectedCodexAccountProfileId?: string | null;
    enabled: boolean;
    /** Read an account-scoped snapshot even when the machine is temporarily offline. */
    cacheEnabled?: boolean;
}) {
    const {
        machineId,
        directory,
        accountScopeKey = null,
        expectedCodexAccountProfileId,
        enabled,
        cacheEnabled = enabled,
    } = args;
    const expectedConstraint = expectedCodexAccountProfileId === undefined
        ? 'any'
        : ['pin', expectedCodexAccountProfileId];
    const scope = (enabled || cacheEnabled) && machineId && directory
        ? JSON.stringify([machineId, directory, accountScopeKey, expectedConstraint])
        : null;
    const cacheScope = React.useMemo<CodexModelCatalogCacheScope | null>(() => scope && machineId && directory
        ? {
            machineId,
            directory,
            accountScopeKey,
            expectedCodexAccountProfileId,
        }
        : null,
    [scope, machineId, directory, accountScopeKey, expectedCodexAccountProfileId]);
    const activeScope = React.useRef({ scope, epoch: 0 });
    if (activeScope.current.scope !== scope) activeScope.current = { scope, epoch: activeScope.current.epoch + 1 };
    const epoch = activeScope.current.epoch;
    const mounted = React.useRef(true);
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    const [state, setState] = React.useState<{ scope: string | null; catalog: CodexModelCatalog | null; loading: boolean; error: boolean; fresh: boolean }>({
        scope: null,
        catalog: null,
        loading: false,
        error: false,
        fresh: false,
    });
    const pending = React.useRef<{ scope: string; epoch: number; promise: Promise<void> } | null>(null);
    const refresh = React.useCallback((): Promise<void> => {
        if (!enabled || !scope || !machineId || !directory || !cacheScope) {
            return Promise.reject(new Error('Codex model catalog is unavailable'));
        }
        if (pending.current?.scope === scope && pending.current.epoch === epoch) return pending.current.promise;
        const current = () => mounted.current && activeScope.current.scope === scope && activeScope.current.epoch === epoch;
        const cached = readCodexModelCatalogCache(cacheScope);
        if (current()) {
            setState(previous => ({
                scope,
                catalog: previous.scope === scope ? previous.catalog : cached,
                loading: true,
                error: false,
                fresh: false,
            }));
        }
        const promise = machineGetCodexModelCatalog(machineId, directory, {
            ...(expectedCodexAccountProfileId !== undefined ? { expectedCodexAccountProfileId } : {}),
        }).then(catalog => {
            saveCodexModelCatalogCache(cacheScope, catalog);
            if (current()) setState({ scope, catalog, loading: false, error: false, fresh: true });
        }).catch(error => {
            if (current()) {
                setState(previous => ({
                    scope,
                    catalog: previous.scope === scope ? previous.catalog : cached,
                    loading: false,
                    error: true,
                    fresh: false,
                }));
            }
            throw error;
        }).finally(() => {
            if (pending.current?.promise === promise) pending.current = null;
        });
        pending.current = { scope, epoch, promise };
        return promise;
    }, [scope, epoch, machineId, directory, expectedCodexAccountProfileId, enabled, cacheScope]);
    React.useEffect(() => {
        if (scope && enabled) void refresh().catch(() => {});
    }, [scope, enabled, refresh]);
    const cachedCatalog = cacheScope ? readCodexModelCatalogCache(cacheScope) : null;
    const catalog = state.scope === scope && scope ? state.catalog : cachedCatalog;
    return {
        catalog,
        loading: state.scope === scope && Boolean(scope) && state.loading,
        error: state.scope === scope && state.error,
        fresh: state.scope === scope && state.fresh,
        refresh,
    };
}
