import { z } from 'zod';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { getServerUrl } from '@/sync/serverConfig';
import { storage } from '@/sync/storage';
import { motionWorkbenchRequest } from '@/sync/motionWorkbench.web';
import { createStudioClient } from './studioClient.web';
import { studioStartups } from './studioStartupStore.web';

export const resourceOwnerOf = (sessionId: string) => {
    const account = getRuntimeAccountSelection(), metadata = storage.getState().sessions[sessionId]?.metadata;
    return account && metadata?.machineId && metadata.path ? {
        serverUrl: getServerUrl(), accountKey: account.key, accountScope: account.scope, accountGeneration: account.generation,
        machineId: metadata.machineId, sessionRoot: metadata.path,
    } : undefined;
};
const storagePrefixOf = (sessionId: string) => 'paws.motion.' + JSON.stringify([getServerUrl(), getRuntimeAccountSelection()?.key ?? 'legacy', sessionId]) + ':';
export const motionStudioStorageKey = (sessionId: string, projectPath: string) => storagePrefixOf(sessionId) + projectPath;
const startupKeyOf = (resourceOwner: string | undefined, sessionId: string, projectPath: string) => JSON.stringify([resourceOwner, sessionId, projectPath]);

/** Both a visible editor and an authorized background preparation attach to this one transfer. */
export function attachMotionProjectStartup(sessionId: string, projectPath: string) {
    const scope = resourceOwnerOf(sessionId), resourceOwner = JSON.stringify(scope);
    const ownerCurrent = () => accountRuntimeCurrent() && JSON.stringify(resourceOwnerOf(sessionId)) === resourceOwner;
    const storagePrefix = storagePrefixOf(sessionId), storageKey = motionStudioStorageKey(sessionId, projectPath);
    return studioStartups.attach(startupKeyOf(resourceOwner, sessionId, projectPath), {
        isCurrent: ownerCurrent,
        create: active => createStudioClient(sessionId, active, motionWorkbenchRequest, { cacheScope: scope && { ...scope, isCurrent: ownerCurrent } }),
        open: async next => {
            const stale = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).filter((key): key is string => !!key && key.startsWith(storagePrefix));
            for (const key of stale) {
                const otherKey = startupKeyOf(resourceOwner, sessionId, key.slice(storagePrefix.length));
                if (key !== storageKey && studioStartups.has(otherKey)) continue;
                const old = sessionStorage.getItem(key);
                if (old && z.string().uuid().safeParse(old).success) await motionWorkbenchRequest(sessionId, 'motionWorkbenchClose', { bindingId: old });
                if (!ownerCurrent()) throw new Error('Motion project owner changed');
                if (sessionStorage.getItem(key) === old) sessionStorage.removeItem(key);
            }
            sessionStorage.setItem(storageKey, next.getBindingId());
            return next.open(projectPath);
        },
        onClosed: next => {
            try { if (sessionStorage.getItem(storageKey) === next.getBindingId()) sessionStorage.removeItem(storageKey); } catch { /* Leave unsuccessful cleanup for the next explicit open. */ }
        },
    });
}

/** Continue resource preparation even if registration finishes after the user switches away. */
export async function warmMotionProject(sessionId: string, projectPath: string): Promise<void> {
    const lease = attachMotionProjectStartup(sessionId, projectPath);
    lease.detach();
    await lease.result;
}
