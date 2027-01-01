/**
 * `scode` ↔ Saycode Desktop local broker client (Saycode Desktop specs/terminal-native-agent T8).
 *
 * scode holds no credential and decides nothing: it asks the running Desktop to start the conversation on its own
 * new-conversation path, and the Desktop answers with the session to attach to. The Desktop owns the protocol
 * (`src/domain/terminalBrokerProtocol.ts` there); `__fixtures__/terminal-broker-v1.json` is its shared copy.
 *
 * The Desktop records its socket in `<userData>/terminal-broker/endpoint.json`. When that file is missing or its
 * socket refuses, the Desktop is not running: scode launches it once and waits for its broker.
 *
 * On a PC whose own Desktop did not install scode (`happy scode` over ssh or VS Code Remote on a work PC), this PC's
 * daemon asks instead: the person's Desktop on another computer approves and starts the conversation here (Saycode
 * Desktop specs/terminal-remote-work-pc). The answer has the same shape as the local broker's.
 */
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { connect, type Socket } from 'node:net'
import { join } from 'node:path'
import { z } from 'zod'

export const SCODE_PROTOCOL_VERSION = 1
const DEFAULT_DESKTOP_WAIT_MS = 60_000
const DEFAULT_POLL_MS = 500
const MAX_EVENT_LINE_BYTES = 16 * 1024
const absolutePath = z.string().max(4096).refine(path => /^(?:\/|[A-Za-z]:[\\/])/.test(path) && !/[\u0000-\u001f\u007f]/.test(path))

export type ScodeAgent = 'claude' | 'codex'
/** `prompt` is an optional first message. */
export type ScodeTarget = { kind: 'open'; agent: ScodeAgent; prompt?: string } | { kind: 'resume'; sessionId: string }
export type ScodeProgress = 'launching' | 'waiting-window' | 'waiting-approval' | 'starting' | 'waiting-desktop'

export const scodeRefusalReasonSchema = z.enum([
    'protocol-version', 'malformed', 'not-signed-in', 'no-work-pc', 'work-pc-offline', 'folder-not-allowed',
    'denied', 'approval-timeout', 'agent-unavailable', 'cli-install-failed', 'session-not-found', 'session-not-attachable', 'session-busy', 'start-failed',
])
export type ScodeRefusalReason = z.output<typeof scodeRefusalReasonSchema>
const eventSchema = z.discriminatedUnion('type', [
    z.object({ v: z.literal(1), type: z.literal('progress'), stage: z.enum(['waiting-window', 'waiting-approval', 'starting']) }),
    z.object({ v: z.literal(1), type: z.literal('ready'), sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), agent: z.enum(['claude', 'codex']), happyHomeDir: absolutePath, cliPath: absolutePath.optional() }),
    z.object({ v: z.literal(1), type: z.literal('refused'), reason: scodeRefusalReasonSchema }),
])
export type ScodeEvent = z.output<typeof eventSchema>

export type ScodeOutcome =
    | { kind: 'ready'; sessionId: string; agent: ScodeAgent; happyHomeDir: string; cliPath?: string }
    | { kind: 'refused'; reason: ScodeRefusalReason }
    /** The Desktop never opened its broker, or closed the connection without an answer. */
    | { kind: 'desktop-unavailable' }
    /** scode was not started through the command the Desktop installed. */
    | { kind: 'not-installed' }
    /** Through this PC's daemon: no Desktop of this PC's person is open. */
    | { kind: 'no-desktop' }
    /** Through this PC's daemon: the daemon is not running, or runs a Happy CLI without the route. */
    | { kind: 'daemon-unavailable' }
    | { kind: 'daemon-outdated' }
    /** Through this PC's daemon: no Desktop can read this machine's requests (no data key, managed runtime). */
    | { kind: 'relay-unavailable' }
    | { kind: 'cancelled' }

export interface BrokerClientDeps {
    env: NodeJS.ProcessEnv
    platform: NodeJS.Platform | string
    launchDesktop(execPath: string, platform: NodeJS.Platform | string): void
    onProgress(stage: ScodeProgress): void
    desktopWaitMs?: number
    pollMs?: number
    /** Asks this PC's daemon whether it is there at all; the same failure shape as `daemonRequest`. */
    pingDaemon(signal: AbortSignal): Promise<unknown>
    /** `POST /scode/desktop-request` on this PC's daemon; the daemon's JSON answer, or its `{ error, status, code }`. */
    daemonRequest?(body: object, signal: AbortSignal): Promise<unknown>
    /** The folder as the Desktop's folder check reads it (`inspectExternalMcpFolder` there), taken on this PC. */
    inspectFolder?(path: string): Promise<ScodeFolderInspection>
}

export interface ScodeFolderInspection {
    realPath: string | null
    homeDirs: string[]
    repository: { toplevel: string; commonDir: string } | null
}

const daemonAnswerSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('ready'), sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), agent: z.enum(['claude', 'codex']), happyHomeDir: absolutePath }),
    z.object({ kind: z.literal('refused'), reason: scodeRefusalReasonSchema }),
    z.object({ kind: z.literal('no-desktop') }),
    z.object({ kind: z.literal('cancelled') }),
])

/** What came of a request through the daemon, from its answer or the control client's failure shape. */
export function readDaemonAnswer(reply: unknown): ScodeOutcome {
    if (!reply || typeof reply !== 'object') return { kind: 'desktop-unavailable' }
    const failure = reply as { error?: unknown; status?: unknown; code?: unknown }
    if (typeof failure.error === 'string') {
        if (/^(No daemon running|Daemon is not running)/.test(failure.error)) return { kind: 'daemon-unavailable' }
        if (failure.status === 404) return { kind: 'daemon-outdated' }
        if (failure.code === 'SCODE_RELAY_UNAVAILABLE') return { kind: 'relay-unavailable' }
        return { kind: 'desktop-unavailable' }
    }
    const parsed = daemonAnswerSchema.safeParse(reply)
    if (!parsed.success) return { kind: 'refused', reason: 'protocol-version' }
    const answer = parsed.data
    return answer.kind === 'ready'
        ? { kind: 'ready', sessionId: answer.sessionId, agent: answer.agent, happyHomeDir: answer.happyHomeDir }
        : answer
}

async function requestThroughDaemon(request: ScodeRequest, deps: BrokerClientDeps & Required<Pick<BrokerClientDeps, 'daemonRequest'>>, signal: AbortSignal): Promise<ScodeOutcome> {
    // Before "waiting for your approval": with the daemon off (a reboot) no Desktop is ever asked.
    if (readDaemonAnswer(await deps.pingDaemon(signal)).kind === 'daemon-unavailable') return { kind: 'daemon-unavailable' }
    const inspection = request.type === 'open' && deps.inspectFolder ? await deps.inspectFolder(request.cwd) : null
    if (signal.aborted) return { kind: 'cancelled' }
    deps.onProgress('waiting-desktop')
    const reply = await deps.daemonRequest({ request, ...(inspection ? { inspection } : {}) }, signal).catch(() => null)
    return signal.aborted ? { kind: 'cancelled' } : readDaemonAnswer(reply)
}

export type ScodeRequest = ReturnType<typeof buildScodeRequest>

export function buildScodeRequest(target: ScodeTarget, context: { cwd: string; termProgram: string | undefined }) {
    // Shown in the Desktop approval dialog only; anything that is not short printable text is left out.
    const program = context.termProgram && /^[\x20-\x7e]{1,64}$/.test(context.termProgram) ? context.termProgram : null
    const terminal = { program }
    return target.kind === 'open'
        ? { v: SCODE_PROTOCOL_VERSION, type: 'open' as const, agent: target.agent, cwd: context.cwd, ...(target.prompt ? { prompt: target.prompt } : {}), terminal }
        : { v: SCODE_PROTOCOL_VERSION, type: 'resume' as const, sessionId: target.sessionId, terminal }
}

/** The event, or `protocol-version` for anything this version cannot read (another version, or not an event at all). */
export function parseScodeEvent(line: string): ScodeEvent | 'protocol-version' {
    try {
        const parsed = eventSchema.safeParse(JSON.parse(line))
        return parsed.success ? parsed.data : 'protocol-version'
    } catch {
        return 'protocol-version'
    }
}

/** The broker socket of a running Desktop, or null when it is not running (no endpoint, or nothing listening). */
async function connectToDesktop(userDataDir: string, platform: string): Promise<Socket | null> {
    const endpoint = await readFile(join(userDataDir, 'terminal-broker', 'endpoint.json'), 'utf8')
        .then((text) => JSON.parse(text) as { v?: unknown; socketPath?: unknown }).catch(() => null)
    if (endpoint?.v !== SCODE_PROTOCOL_VERSION || typeof endpoint.socketPath !== 'string') return null
    const socketPath = endpoint.socketPath
    if (platform === 'win32' && !/^\\\\\.\\pipe\\saycode-terminal-broker-[a-f0-9]{64}$/.test(socketPath)) return null
    return new Promise((resolve) => {
        const socket = connect(socketPath)
        socket.once('connect', () => { socket.removeAllListeners('error'); resolve(socket) })
        socket.once('error', () => resolve(null))
    })
}

function exchange(socket: Socket, request: object, deps: BrokerClientDeps, signal: AbortSignal): Promise<ScodeOutcome> {
    return new Promise((resolve) => {
        let buffer = ''
        let settled = false
        const finish = (outcome: ScodeOutcome) => {
            if (settled) return
            settled = true
            signal.removeEventListener('abort', cancel)
            socket.destroy()
            resolve(outcome)
        }
        const cancel = () => finish({ kind: 'cancelled' })
        signal.addEventListener('abort', cancel, { once: true })
        socket.setEncoding('utf8')
        socket.on('error', () => finish({ kind: 'desktop-unavailable' }))
        socket.on('close', () => finish({ kind: 'desktop-unavailable' }))
        socket.on('data', (chunk: string) => {
            buffer += chunk
            if (Buffer.byteLength(buffer, 'utf8') > MAX_EVENT_LINE_BYTES && !buffer.includes('\n')) { finish({ kind: 'refused', reason: 'protocol-version' }); return }
            let index: number
            while (!settled && (index = buffer.indexOf('\n')) >= 0) {
                const event = parseScodeEvent(buffer.slice(0, index))
                buffer = buffer.slice(index + 1)
                if (event === 'protocol-version') finish({ kind: 'refused', reason: 'protocol-version' })
                else if (event.type === 'progress') deps.onProgress(event.stage)
                else if (event.type === 'refused') finish({ kind: 'refused', reason: event.reason })
                else finish({ kind: 'ready', sessionId: event.sessionId, agent: event.agent, happyHomeDir: event.happyHomeDir, ...(event.cliPath ? { cliPath: event.cliPath } : {}) })
            }
        })
        if (signal.aborted) { cancel(); return }
        socket.write(`${JSON.stringify(request)}\n`)
    })
}

export async function requestFromDesktop(request: ScodeRequest, deps: BrokerClientDeps, signal: AbortSignal): Promise<ScodeOutcome> {
    const userDataDir = deps.env.SAYCODE_DESKTOP_USER_DATA
    if (!userDataDir) return deps.daemonRequest ? requestThroughDaemon(request, { ...deps, daemonRequest: deps.daemonRequest }, signal) : { kind: 'not-installed' }
    let socket = await connectToDesktop(userDataDir, deps.platform)
    if (!socket) {
        const execPath = deps.env.SAYCODE_DESKTOP_EXEC
        if (!execPath) return { kind: 'not-installed' }
        deps.onProgress('launching')
        deps.launchDesktop(execPath, deps.platform)
        const deadline = Date.now() + (deps.desktopWaitMs ?? DEFAULT_DESKTOP_WAIT_MS)
        while (!socket && Date.now() < deadline) {
            if (signal.aborted) return { kind: 'cancelled' }
            await new Promise((resolve) => setTimeout(resolve, deps.pollMs ?? DEFAULT_POLL_MS))
            socket = await connectToDesktop(userDataDir, deps.platform)
        }
        if (!socket) return { kind: 'desktop-unavailable' }
    }
    return exchange(socket, request, deps, signal)
}

/** Opens the Desktop without taking focus from the terminal (macOS), or starts its executable (Linux). */
export function launchDesktop(execPath: string, platform: NodeJS.Platform | string): void {
    const bundle = platform === 'darwin' ? /^(.*?\.app)(?:\/|$)/.exec(execPath)?.[1] : undefined
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const child = bundle
        ? spawn('open', ['-g', '-a', bundle], { detached: true, stdio: 'ignore', env })
        : spawn(execPath, [], { detached: true, stdio: 'ignore', env })
    child.on('error', () => {})
    child.unref()
}
