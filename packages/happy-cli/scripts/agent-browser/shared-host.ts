import { createPublicKey } from 'node:crypto'
import { openSharedBridge } from '../../src/daemon/sharedHostBridge'

if (!process.send || !process.connected) throw new Error('Verification supervisor required')
process.once('message', async (message: { config: unknown; issuer: string; machineId: string; workspaceId: string; agentGid?: number }) => {
    const service = await openSharedBridge(message.config, createPublicKey(message.issuer), message.machineId, message.workspaceId, process.platform, message.agentGid)
    if (!process.connected) return service.stop()
    process.once('disconnect', service.stop)
    process.once('SIGTERM', service.stop)
    service.onRevoke(() => { if (process.connected) process.send!({ revoked: true }) })
    process.send!(service.env)
})
