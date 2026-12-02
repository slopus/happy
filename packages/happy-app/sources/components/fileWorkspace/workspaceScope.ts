import { getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { getServerUrl } from '@/sync/serverConfig';
export function fileWorkspaceScope(sessionId: string, root: string, machineId?: string, bindingScope?: string) {
    return JSON.stringify([getServerUrl(), getRuntimeAccountSelection()?.key ?? 'legacy', machineId ?? sessionId, root, bindingScope ?? sessionId]);
}
