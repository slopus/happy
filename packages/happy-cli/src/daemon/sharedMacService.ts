import { createPublicKey, randomUUID } from 'node:crypto'
import { chownSync, chmodSync, lstatSync, readFileSync, renameSync, writeFileSync, type Stats } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { z } from 'zod'
import { openSharedBridge } from './sharedHostBridge'

const root = '/Library/SaycodeABP'
const identityId = z.number().int().positive().max(2147483647)
const settings = z.object({
    uid: identityId, gid: identityId, agentGid: identityId, daemonUid: identityId, vmUid: identityId,
    machineId: z.string().min(1), workspaceId: z.string().min(1), config: z.unknown(),
}).strict()

export function assertMacServiceIdentity(identity: Record<'uid' | 'gid' | 'agentGid' | 'daemonUid' | 'vmUid', number> & { groups: number[] }) {
    const { uid, gid, agentGid, daemonUid, vmUid, groups } = identity
    if ([uid, gid, agentGid, daemonUid, vmUid].some(value => !identityId.safeParse(value).success) ||
        new Set([uid, daemonUid, vmUid]).size !== 3 || gid === agentGid || !groups.includes(agentGid) ||
        [gid, agentGid, ...groups].some(group => [0, 20, 80].includes(group))) throw new Error('Unsafe Mac relay identity')
}

export function assertMacServicePath(stat: Pick<Stats, 'uid' | 'gid' | 'mode' | 'nlink'>, gid: number, kind: 'directory' | 'secret' | 'program') {
    const type = stat.mode & 0o170000
    if (stat.uid !== 0 || (stat.mode & 0o7022) !== 0 || (kind === 'directory' ? type !== 0o040000 :
        type !== 0o100000 || stat.nlink !== 1 || (kind === 'secret' && (stat.gid !== gid || (stat.mode & 0o777) !== 0o640)))) {
        throw new Error('Unsafe Mac relay path')
    }
}

export function assertMacServiceAcl(listing: string) {
    const lines = listing.split('\n')
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index]
        if (line.endsWith(' /Library') && /^\s*0: group:everyone deny delete$/.test(lines[index + 1] ?? '')) {
            index++
            continue
        }
        if (line[10] === '+' || /^\s*\d+:/.test(line)) throw new Error('Unexpected relay ACL')
    }
}

function snapshot(gid: number) {
    const paths = ['/Library', root, `${root}/node`, `${root}/relay.cjs`, `${root}/issuer.pem`, `${root}/host.json`, `${root}/run`]
    const listing = execFileSync('/bin/ls', ['-lde', ...paths], { windowsHide: true, encoding: 'utf8', env: { LC_ALL: 'C' } })
    assertMacServiceAcl(listing)
    return paths.map(path => {
        const stat = lstatSync(path)
        if (path === `${root}/run`) {
            if (!stat.isDirectory() || stat.uid !== process.getuid!() || stat.gid !== gid || (stat.mode & 0o7777) !== 0o750) throw new Error('Unsafe relay state')
            return [stat.dev, stat.ino]
        }
        assertMacServicePath(stat, gid, path === root || path === '/Library' ? 'directory' : path.endsWith('.json') ? 'secret' : 'program')
        return stat.isDirectory() ? [stat.dev, stat.ino] : [stat.dev, stat.ino, stat.mtimeMs, stat.ctimeMs, stat.size]
    }).map(record => record.join(':')).join('|')
}

async function start() {
    if (process.platform !== 'darwin' || process.execPath !== `${root}/node` || process.argv[1] !== `${root}/relay.cjs` || process.getuid!() === 0) throw new Error('Expected launchd service')
    const gid = process.getgid!()
    const baseline = snapshot(gid)
    const input = settings.parse(JSON.parse(readFileSync(`${root}/host.json`, 'utf8')))
    if (input.uid !== process.getuid!() || input.gid !== gid) throw new Error('Service account mismatch')
    assertMacServiceIdentity({ ...input, groups: process.getgroups!() })
    const issuer = createPublicKey(readFileSync(`${root}/issuer.pem`))
    const bridge = await openSharedBridge(input.config, issuer, input.machineId, input.workspaceId, 'darwin', input.agentGid)
    const publish = (value: object) => {
        const path = `${root}/run/${randomUUID()}`
        writeFileSync(path, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
        chownSync(path, -1, gid)
        chmodSync(path, 0o640)
        renameSync(path, `${root}/run/endpoints.json`)
    }
    const unchanged = () => {
        try { return snapshot(gid) === baseline } catch { return false }
    }
    try {
        if (!unchanged() || !bridge.active()) throw new Error('Relay changed during startup')
        publish(bridge.env)
        const timer = setInterval(() => { if (!unchanged()) bridge.stop() }, 2000)
        bridge.onRevoke(() => {
            clearInterval(timer)
            if (unchanged()) publish({ revoked: true })
            bridge.stop()
        })
        process.once('SIGTERM', bridge.stop)
        process.once('SIGINT', bridge.stop)
    } catch (error) { bridge.stop(); throw error }
}

if (require.main === module) void start().catch(() => {
    console.error('Mac relay refused startup')
    process.exitCode = 1
})
