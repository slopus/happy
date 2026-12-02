import { createHash } from 'node:crypto';
import type { MotionMachineSession } from '@/modules/motionWorkbench/machineHost';

type Retained = {
    encryption?: { encryptionKey: Uint8Array; encryptionVariant: 'legacy' | 'dataKey' };
    happySessionMetadataFromLocalWebhook?: { machineId?: string; path?: string };
};

/** Resolve a retained session without trusting a browser-supplied workspace. */
export function createMotionSessionResolver(options: {
    machineId: string;
    serverUrl: string;
    retained(id: string): Retained | undefined;
    read(id: string): Promise<{ id: string; metadata: MotionMachineSession['metadata']; agentState?: MotionMachineSession['agentState'] }>;
}): ((id: string) => Promise<MotionMachineSession>) & { currentAuthority(id: string): string | undefined } {
    const authority = (id: string) => {
        const retained = options.retained(id);
        if (!retained?.encryption || !retained.encryption.encryptionKey.length) throw new Error('This conversation is not retained by this machine.');
        return createHash('sha256').update(JSON.stringify([
            options.serverUrl, options.machineId, retained.encryption.encryptionVariant,
            retained.happySessionMetadataFromLocalWebhook?.machineId,
            retained.happySessionMetadataFromLocalWebhook?.path,
        ])).update(retained.encryption.encryptionKey).digest('hex');
    };
    const resolve = async (id: string): Promise<MotionMachineSession> => {
        const before = authority(id);
        const snapshot = await options.read(id);
        if (authority(id) !== before) throw new Error('The retained conversation owner changed while authorizing the project.');
        if (snapshot.id !== id || snapshot.metadata.machineId !== options.machineId) throw new Error('The conversation does not belong to this machine.');
        const retainedPath = options.retained(id)?.happySessionMetadataFromLocalWebhook?.path;
        if (!retainedPath || snapshot.metadata.path !== retainedPath) throw new Error('The conversation workspace changed. Reopen its project.');
        return { ...snapshot, authority: before };
    };
    return Object.assign(resolve, { currentAuthority: (id: string) => {
        try { return authority(id); } catch { return undefined; }
    } });
}
