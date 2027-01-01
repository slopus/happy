import os from 'os'
import { execFileWithin } from '@/utils/execFileWithin'

export function hasNetworkConnectivity(): boolean {
    const interfaces = os.networkInterfaces()
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name] || []) {
            if (!iface.internal && iface.family === 'IPv4') return true
        }
    }
    return false
}

export async function isLidClosed(): Promise<boolean> {
    if (process.platform !== 'darwin') return false
    try {
        const output = await execFileWithin('ioreg', ['-r', '-k', 'AppleClamshellState', '-d', '4'], { timeoutMs: 5000 })
        return output.includes('"AppleClamshellState" = Yes')
    } catch {
        return false
    }
}

export async function hasExternalDisplay(): Promise<boolean> {
    if (process.platform !== 'darwin') return false
    try {
        const output = await execFileWithin('system_profiler', ['SPDisplaysDataType', '-json'], { timeoutMs: 10000 })
        const data = JSON.parse(output)
        const gpus: any[] = data.SPDisplaysDataType || []
        for (const gpu of gpus) {
            const displays: any[] = gpu.spdisplays_ndrvs || []
            for (const display of displays) {
                const isBuiltIn =
                    display.spdisplays_builtin === 'spdisplays_yes' ||
                    display.spdisplays_connection_type === 'spdisplays_internal'
                if (!isBuiltIn) return true
            }
        }
        return false
    } catch {
        return false
    }
}

export async function shouldReconnect(): Promise<boolean> {
    if (!hasNetworkConnectivity()) return false
    if (await isLidClosed() && !await hasExternalDisplay()) return false
    return true
}
