import * as React from 'react';
import { ANTIGRAVITY_MODEL_CATALOG_MAX_AGE_MS, type AntigravityModelCatalog } from '@slopus/happy-wire';
import { machineGetAntigravityModelCatalog } from '@/sync/ops';
import { getFirstSubmissionScope, subscribeFirstSubmissionScope } from '@/sync/firstSubmissionScope';

type Snapshot = { catalog: AntigravityModelCatalog };
// Account identities are replaced synchronously at logout/server change. Nothing is persisted.
const accountSnapshots = new WeakMap<object, Map<string, Snapshot>>();
const accountInFlight = new WeakMap<object, Map<string, Promise<AntigravityModelCatalog>>>();
const fresh = (catalog: AntigravityModelCatalog) => Date.now() - catalog.observedAt < ANTIGRAVITY_MODEL_CATALOG_MAX_AGE_MS;

function fetchDeduplicatedCatalog(
    account: object | null,
    machineId: string,
    directory: string,
    options?: { refresh?: boolean; expectedObservedAt?: number },
): Promise<AntigravityModelCatalog> {
    if (!account) {
        return options
            ? machineGetAntigravityModelCatalog(machineId, directory, options)
            : machineGetAntigravityModelCatalog(machineId, directory);
    }
    let inflight = accountInFlight.get(account);
    if (!inflight) {
        inflight = new Map();
        accountInFlight.set(account, inflight);
    }
    const key = JSON.stringify([machineId, directory, Boolean(options?.refresh), options?.expectedObservedAt ?? null]);
    const existing = inflight.get(key);
    if (existing) return existing;
    const promise = (options
        ? machineGetAntigravityModelCatalog(machineId, directory, options)
        : machineGetAntigravityModelCatalog(machineId, directory)
    ).finally(() => {
        if (inflight?.get(key) === promise) inflight.delete(key);
    });
    inflight.set(key, promise);
    return promise;
}

/** Startup/selection and user actions trigger reads; no recurring refresh timer. */
export function useAntigravityModelCatalog(args: {
    machineId: string | null;
    directory: string | null;
    enabled: boolean;
}) {
    const { machineId, directory, enabled } = args;
    const account = React.useSyncExternalStore(subscribeFirstSubmissionScope, getFirstSubmissionScope, getFirstSubmissionScope);
    const snapshots = React.useMemo(() => {
        if (!account) return new Map<string, Snapshot>();
        let cache = accountSnapshots.get(account);
        if (!cache) { cache = new Map(); accountSnapshots.set(account, cache); }
        return cache;
    }, [account]);
    const scope = React.useMemo(
        () => enabled && machineId && directory ? { machineId, directory, account } : null,
        [enabled, machineId, directory, account],
    );
    const active = React.useRef(scope);
    active.current = scope;
    const mounted = React.useRef(true);
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    const [state, setState] = React.useState<{
        scope: typeof scope; catalog: AntigravityModelCatalog | null; loading: boolean; error: boolean; verified: boolean;
    }>({ scope: null, catalog: null, loading: false, error: false, verified: false });
    const pending = React.useRef<{ scope: NonNullable<typeof scope>; promise: Promise<void> } | null>(null);
    const read = React.useCallback((force: boolean): Promise<void> => {
        if (!scope) return Promise.reject(new Error('Antigravity model catalog is unavailable'));
        if (pending.current?.scope === scope) return pending.current.promise;
        const cached = snapshots.get(scope.machineId);
        const current = () => mounted.current && active.current === scope && getFirstSubmissionScope() === scope.account;
        // The daemon cheaply validates native account/config identity even when the browser's snapshot is fresh.
        setState({ scope, catalog: cached?.catalog ?? null, loading: !cached, error: false, verified: false });
        const publish = (catalog: AntigravityModelCatalog) => {
            if (!current()) return;
            snapshots.set(scope.machineId, { catalog });
            setState({ scope, catalog, loading: false, error: false, verified: (catalog.directory ?? scope.directory) === scope.directory });
        };
        // Directory provenance identifies daemons that support explicit/conditional refresh.
        // Older daemons already perform native discovery for the legacy request.
        const waitForRefresh = force && cached?.catalog.directory !== undefined;
        const promise = (waitForRefresh
            ? fetchDeduplicatedCatalog(scope.account, scope.machineId, scope.directory, { refresh: true })
            : fetchDeduplicatedCatalog(scope.account, scope.machineId, scope.directory))
            .then(async catalog => {
                publish(catalog);
                // One refresh command returns its outcome. Never repeatedly query progress.
                if (!waitForRefresh && current() && catalog.directory !== undefined && (force || !fresh(catalog) || catalog.directory !== scope.directory)) {
                    publish(await fetchDeduplicatedCatalog(scope.account, scope.machineId, scope.directory, {
                        refresh: true, ...(!force ? { expectedObservedAt: catalog.observedAt } : {}),
                    }));
                }
            })
            .catch(error => {
                if (current()) setState(previous => ({ scope, catalog: previous.scope === scope ? previous.catalog : null, loading: false, error: true, verified: previous.scope === scope && previous.verified }));
                throw error;
            })
            .finally(() => { if (pending.current?.promise === promise) pending.current = null; });
        pending.current = { scope, promise };
        return promise;
    }, [scope, snapshots]);
    const refresh = React.useCallback(() => read(true), [read]);
    const ensureFresh = React.useCallback(() => read(false), [read]);
    const previousScope = React.useRef(scope);
    React.useEffect(() => {
        const previous = previousScope.current;
        previousScope.current = scope;
        if (!scope) return;
        const discover = () => { void ensureFresh().catch(() => { /* Exposed for explicit retry. */ }); };
        if (previous && previous.machineId === scope.machineId && previous.account === scope.account && previous.directory !== scope.directory) {
            const timer = setTimeout(discover, 200); // Debounce one directory edit, never a refresh loop.
            return () => clearTimeout(timer);
        }
        discover();
    }, [scope, ensureFresh]);
    const cached = scope ? snapshots.get(scope.machineId) : undefined;
    const catalog = scope ? (state.scope === scope ? state.catalog : cached?.catalog ?? null) : null;
    return {
        catalog,
        verified: !!scope && state.scope === scope && state.verified,
        loading: !!scope && !catalog && (state.scope !== scope || state.loading),
        error: !!scope && state.scope === scope && state.error,
        refresh,
        ensureFresh,
    };
}
