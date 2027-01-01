/**
 * Where a session publishes the endpoint its native terminal screen attaches to (Saycode Desktop
 * specs/terminal-native-agent). `scode` reads `$HAPPY_HOME_DIR/terminal-attach/<session id>.json`; the socket lives in
 * an owner-only directory — under the Happy home when the path fits `sun_path`, else under the temp folder.
 */
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import { ensurePrivateDirectory } from '@/daemon/terminalWorker/record'
import { ownerOnlyDirectoryProblem } from '@/daemon/terminalWorker/socketPath'

const SOCKET_PATH_BYTE_BUDGET: Partial<Record<NodeJS.Platform, number>> = { darwin: 103, linux: 107 }

export function terminalAttachDirectory(happyHomeDir: string): string {
    return join(happyHomeDir, 'terminal-attach')
}

/** The id can come from a request: one that is not a plain name would point outside the directory. */
export function terminalAttachRecordPath(happyHomeDir: string, sessionId: string): string {
    if (!sessionId || /[\\/]/.test(sessionId)) throw new Error('Invalid session id')
    return join(terminalAttachDirectory(happyHomeDir), `${sessionId}.json`)
}

/** Atomic and owner-only: a reader sees the previous record or this one. */
export function writeTerminalAttachRecord(happyHomeDir: string, sessionId: string, record: object): string {
    ensurePrivateDirectory(terminalAttachDirectory(happyHomeDir))
    const path = terminalAttachRecordPath(happyHomeDir, sessionId)
    const temporary = `${path}.${process.pid}.tmp`
    const raw = process.platform === 'win32'
        ? JSON.stringify({ dpapi: windowsProtect('Protect', Buffer.from(JSON.stringify({ ...record, sessionId })).toString('base64')) })
        : JSON.stringify(record)
    writeFileSync(temporary, raw, { mode: 0o600 })
    renameSync(temporary, path)
    return path
}

function windowsProtect(method: 'Protect' | 'Unprotect', input: string): string {
    const root = process.env.SystemRoot
    if (!root) throw new Error('Windows system directory is unavailable')
    const script = [
        '$ErrorActionPreference = "Stop"',
        'Add-Type -AssemblyName System.Security',
        '$data = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
        `$result = [Security.Cryptography.ProtectedData]::${method}($data, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)`,
        '[Console]::Write([Convert]::ToBase64String($result))',
    ].join('\n')
    try {
        return execFileSync(join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
            ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
            { input, encoding: 'utf8', windowsHide: true, timeout: 10_000, maxBuffer: 32_768, stdio: ['pipe', 'pipe', 'ignore'] }).trim()
    } catch {
        throw new Error('Could not protect the Windows terminal attach record')
    }
}

export function decodeTerminalAttachRecord(raw: string, sessionId: string): Record<string, unknown> | null {
    try {
        const stored = JSON.parse(raw)
        if (process.platform !== 'win32') return stored
        if (typeof stored?.dpapi !== 'string' || !/^[A-Za-z0-9+/=]{1,16384}$/.test(stored.dpapi)) return null
        const record = JSON.parse(Buffer.from(windowsProtect('Unprotect', stored.dpapi), 'base64').toString('utf8'))
        if (record?.sessionId !== sessionId || !Number.isSafeInteger(record.pid) || record.pid < 1) return null
        process.kill(record.pid, 0)
        return record
    } catch {
        return null
    }
}

export type TerminalAttachTransport = { socketPath: string } | { url: string; token: string }

export function readTerminalAttachTransport(record: Record<string, unknown>, path = ''): TerminalAttachTransport | null {
    if (typeof record.socketPath === 'string' && record.socketPath.startsWith('/')) return { socketPath: record.socketPath }
    const { port, token } = record
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535 || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null
    return { url: `ws://127.0.0.1:${port}${path}`, token }
}

export async function startTerminalAttachEndpoint(input: {
    happyHomeDir: string; sessionId: string; prefix: string; path: '/rpc' | '/pty'; record: object; connect(socket: WebSocket): void
}) {
    const windows = process.platform === 'win32'
    const socketPath = windows ? null : resolveTerminalAttachSocketPath(input.happyHomeDir, input.sessionId, input.prefix)
    const token = windows ? randomBytes(32).toString('hex') : null
    // Codex 0.172 accepts a WS host and port only, and upgrades at / on TCP.
    const requestPath = windows && input.path === '/rpc' ? '/' : input.path
    const expectedAuth = Buffer.from(`Bearer ${token}`)
    const http = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, (_request, response) => { response.statusCode = 404; response.end() })
    const sockets = new WebSocketServer({ server: http, path: requestPath, verifyClient: ({ req }, callback) => {
        const auth = Buffer.from(req.headers.authorization ?? '')
        const allowed = !windows || (auth.length === expectedAuth.length && timingSafeEqual(auth, expectedAuth))
        callback(allowed, 401)
    } })
    sockets.on('connection', input.connect)
    let recordPath: string | undefined
    const close = async () => {
        if (recordPath) rmSync(recordPath, { force: true })
        await new Promise<void>((resolve) => sockets.close(() => http.close(() => resolve())))
        if (socketPath) rmSync(socketPath, { force: true })
    }
    try {
        if (socketPath) rmSync(socketPath, { force: true })
        await new Promise<void>((resolve, reject) => {
            http.once('error', reject)
            const ready = () => { http.off('error', reject); resolve() }
            if (socketPath) http.listen(socketPath, ready)
            else http.listen(0, '127.0.0.1', ready)
        })
        if (socketPath) chmodSync(socketPath, 0o600)
        const address = http.address()
        const port = address && typeof address === 'object' ? address.port : null
        const endpoint = socketPath ? { socketPath } : { port, token }
        recordPath = writeTerminalAttachRecord(input.happyHomeDir, input.sessionId, { ...input.record, ...endpoint })
        return { socketPath: socketPath ?? `ws://127.0.0.1:${port}${requestPath}`, recordPath, close, clients: sockets.clients }
    } catch (error) {
        await close()
        throw error
    }
}

export function resolveTerminalAttachSocketPath(happyHomeDir: string, sessionId: string, prefix: string): string {
    ensurePrivateDirectory(terminalAttachDirectory(happyHomeDir))
    const budget = SOCKET_PATH_BYTE_BUDGET[process.platform] ?? 103
    const name = `${prefix}-${createHash('sha256').update(`${happyHomeDir}\0${sessionId}`).digest('hex').slice(0, 16)}.sock`
    const home = join(terminalAttachDirectory(happyHomeDir), name)
    if (Buffer.byteLength(home, 'utf8') <= budget) return home
    const uid = process.getuid?.() ?? 0
    for (const root of [tmpdir(), '/tmp']) {
        const directory = join(root, `happy-${uid}`)
        const path = join(directory, name)
        if (Buffer.byteLength(path, 'utf8') > budget) continue
        try { mkdirSync(directory, { mode: 0o700 }) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
        if (!ownerOnlyDirectoryProblem(directory, uid)) return path
    }
    throw new Error('No owner-only directory fits a terminal attach socket path')
}
