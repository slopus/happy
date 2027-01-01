/**
 * The `terminalAttach` spawn option (Saycode Desktop specs/terminal-native-agent): the Desktop starts a session for
 * `scode`, and the runner lends its native screen. Accepted on the legacy spawn RPC only: the Desktop's owned-creation
 * schema does not carry it, so such a start takes the legacy path. A resume takes it for `scode resume`.
 */
export const TERMINAL_ATTACH_ENV = 'HAPPY_TERMINAL_ATTACH'

/** Daemon state: `resume-happy-session` takes `terminalAttach` too. A property of the running code. */
export const TERMINAL_ATTACH_RESUME_CAPABILITY = 1 as const

const LENT_SCREEN_WAIT_MS = 20_000
const LENT_SCREEN_POLL_MS = 100

/**
 * What a `scode resume` finds of the screen this conversation lent before. A runner publishes its attach record once the
 * screen opens and removes it when the screen closes, some seconds before it exits — and `scode` prints the resume
 * command right then. So a runner without a record is waited for, either way. A resume the app has under way lends no
 * screen, so its answer is not this request's: it is waited for too, also when it began meanwhile.
 */
export async function settleLentScreen(input: {
    /** A resume of this conversation that has not answered yet. */
    underway(): Promise<unknown> | undefined
    /** A live runner started to lend its screen has this conversation. */
    lending(): boolean
    /** Its attach record is there. */
    published(): boolean
    waitMs?: number
    pollMs?: number
}): Promise<'lent' | 'ended' | 'unsettled'> {
    const deadline = Date.now() + (input.waitMs ?? LENT_SCREEN_WAIT_MS)
    for (;;) {
        const lending = input.lending()
        if (lending && input.published()) return 'lent'
        const resume = input.underway()
        if (resume) {
            await resume.catch(() => undefined)
            continue
        }
        if (!lending) return 'ended'
        if (Date.now() >= deadline) return 'unsettled'
        await new Promise((resolve) => setTimeout(resolve, input.pollMs ?? LENT_SCREEN_POLL_MS))
    }
}

export function assertTerminalAttachSpawn(input: { terminalAttach?: unknown; agent?: unknown; exitAfterFirstTurn?: unknown }): void {
    if (input.terminalAttach === undefined) return
    if (typeof input.terminalAttach !== 'boolean') throw new Error('Terminal attach must be a boolean')
    if (!input.terminalAttach) return
    const agent = input.agent ?? 'claude'
    if (agent !== 'codex' && agent !== 'claude') throw new Error('Terminal attach is only supported for Claude and Codex')
    if (input.exitAfterFirstTurn) throw new Error('A run-once session has no terminal to attach')
}
