import * as React from 'react';
import { getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { useAllMachines, useMachine, useSocketStatus } from '@/sync/storage';
import { getProjectLibraryRevision, libraryItemAvailable, projectLibraryOwner, readLibraryItems, subscribeProjectLibrary } from '@/sync/projectLibrary';
import { getProjectPreviewMachineId, loadGoalProjects } from '@/sync/projectGoals';
import { projectCacheKey, projectCatalogSchema } from '@/sync/projectWorkspaceCache';
import { useCachedProjectResource } from '@/components/goalBoard/useProjectData';
import { selectProjectMachine } from '@/components/goalBoard/projectMachine';
import { projectFavoriteShortcuts } from '@/utils/projectFavoriteShortcuts';
import { isMachineOnline } from '@/utils/machineUtils';
import { useNewSessionDraft } from './useNewSessionDraft';

/** Follow the project workspace's machine selection; refresh only on real connection/catalog events. */
export function useProjectFavoriteShortcuts(routeMachine?: string) {
    const machines = useAllMachines({ includeOffline: true });
    const draftMachine = useNewSessionDraft(state => state.selectedMachineId);
    const previewMachine = getProjectPreviewMachineId();
    const machineId = selectProjectMachine(machines, routeMachine, draftMachine, previewMachine)?.id
        ?? previewMachine ?? routeMachine ?? draftMachine ?? '';
    const owner = projectLibraryOwner();
    const revision = React.useSyncExternalStore(subscribeProjectLibrary, getProjectLibraryRevision, getProjectLibraryRevision);
    const items = React.useMemo(() => readLibraryItems(machineId), [machineId, owner, revision]);
    const hasFavorites = items.some(item => item.kind !== 'file' && item.favorite && libraryItemAvailable(item, items));
    const machine = useMachine(machineId);
    const socket = useSocketStatus();
    const archiveRevision = (machine?.daemonState as { goalProjectRevision?: string } | null)?.goalProjectRevision;
    const generation = getRuntimeAccountSelection()?.generation;
    const read = React.useCallback(() => loadGoalProjects(machineId, archiveRevision), [machineId, archiveRevision, generation]);
    const catalog = useCachedProjectResource(projectCacheKey('catalog', machineId), projectCatalogSchema, read,
        hasFavorites && !!machine && isMachineOnline(machine) && socket.status === 'connected', archiveRevision);
    const favoriteKeys = React.useMemo(
        () => items
            .filter(item => item.kind !== 'file' && item.favorite && libraryItemAvailable(item, items))
            .map(item => `${item.kind}:${item.projectPath}`)
            .sort()
            .join('|'),
        [items],
    );
    const online = !!machine && isMachineOnline(machine) && socket.status === 'connected';
    const [syncedKeys, setSyncedKeys] = React.useState<{ owner: string; machineId: string; keys: string }>({
        owner,
        machineId,
        keys: favoriteKeys,
    });
    const keysMatchCurrent = syncedKeys.owner === owner && syncedKeys.machineId === machineId && syncedKeys.keys === favoriteKeys;
    const refreshCatalog = catalog.refresh;
    React.useEffect(() => {
        if (syncedKeys.owner !== owner || syncedKeys.machineId !== machineId) {
            setSyncedKeys({ owner, machineId, keys: favoriteKeys });
            return;
        }
        if (syncedKeys.keys === favoriteKeys) return;
        if (!hasFavorites || !online) {
            setSyncedKeys({ owner, machineId, keys: favoriteKeys });
            return;
        }
        let cancelled = false;
        void Promise.resolve(refreshCatalog?.()).finally(() => {
            if (!cancelled) {
                setSyncedKeys({ owner, machineId, keys: favoriteKeys });
            }
        });
        return () => { cancelled = true; };
    }, [owner, machineId, favoriteKeys, syncedKeys.owner, syncedKeys.machineId, syncedKeys.keys, hasFavorites, online, refreshCatalog]);

    const pruneMissing = catalog.fresh && !catalog.loading && keysMatchCurrent;
    const shortcuts = React.useMemo(
        () => projectFavoriteShortcuts(items, catalog.value ?? [], { pruneMissing }),
        [items, catalog.value, pruneMissing],
    );
    return { machineId, owner, shortcuts };
}
