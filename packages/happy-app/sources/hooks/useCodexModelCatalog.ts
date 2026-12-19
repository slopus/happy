import * as React from 'react';
import type { CodexModelCatalog } from '@slopus/happy-wire';
import { machineGetCodexModelCatalog } from '@/sync/ops';

export function useCodexModelCatalog(args: {
    machineId: string | null;
    directory: string | null;
    accountScopeKey?: string | null;
    expectedCodexAccountProfileId?: string | null;
    enabled: boolean;
}) {
    const { machineId, directory, accountScopeKey = null, expectedCodexAccountProfileId, enabled } = args;
    const expectedConstraint = expectedCodexAccountProfileId === undefined
        ? 'any'
        : ['pin', expectedCodexAccountProfileId];
    const scope = enabled && machineId && directory
        ? JSON.stringify([machineId, directory, accountScopeKey, expectedConstraint])
        : null;
    const activeScope = React.useRef({ scope, epoch: 0 });
    if (activeScope.current.scope !== scope) activeScope.current = { scope, epoch: activeScope.current.epoch + 1 };
    const epoch = activeScope.current.epoch;
    const mounted = React.useRef(true);
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    const [state, setState] = React.useState<{ scope: string | null; catalog: CodexModelCatalog | null; loading: boolean; error: boolean }>({
        scope: null,
        catalog: null,
        loading: false,
        error: false,
    });
    const pending = React.useRef<{ scope: string; epoch: number; promise: Promise<void> } | null>(null);
    const refresh = React.useCallback((): Promise<void> => {
        if (!scope || !machineId || !directory) return Promise.reject(new Error('Codex model catalog is unavailable'));
        if (pending.current?.scope === scope && pending.current.epoch === epoch) return pending.current.promise;
        const current = () => mounted.current && activeScope.current.scope === scope && activeScope.current.epoch === epoch;
        if (current()) {
            setState(previous => ({
                scope,
                catalog: previous.scope === scope ? previous.catalog : null,
                loading: true,
                error: false,
            }));
        }
        const promise = machineGetCodexModelCatalog(machineId, directory, {
            ...(expectedCodexAccountProfileId !== undefined ? { expectedCodexAccountProfileId } : {}),
        }).then(catalog => {
            if (current()) setState({ scope, catalog, loading: false, error: false });
        }).catch(error => {
            if (current()) {
                setState(previous => ({
                    scope,
                    catalog: previous.scope === scope ? previous.catalog : null,
                    loading: false,
                    error: true,
                }));
            }
            throw error;
        }).finally(() => {
            if (pending.current?.promise === promise) pending.current = null;
        });
        pending.current = { scope, epoch, promise };
        return promise;
    }, [scope, epoch, machineId, directory, expectedCodexAccountProfileId]);
    React.useEffect(() => {
        if (scope) void refresh().catch(() => {});
    }, [scope, refresh]);
    return {
        catalog: state.scope === scope && scope ? state.catalog : null,
        loading: state.scope === scope && Boolean(scope) && state.loading,
        error: state.scope === scope && state.error,
        refresh,
    };
}
