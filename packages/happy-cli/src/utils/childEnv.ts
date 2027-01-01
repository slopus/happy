/**
 * The one list of environment variables a child process must never inherit
 * implicitly, and the one helper every child spawn builds its environment with.
 *
 * Each entry is a prefix, compared case-insensitively: environment names are
 * case-insensitive on Windows, so `happy_reconnect_session_id` reaches the
 * same reader there. Explicit values a spawn path writes after sanitizing
 * (resume, fork, the agent grant) are not affected; only inheritance is.
 *
 * Three kinds, by what the value names:
 *
 *  - `session-lineage`: an OTHER session this child would attach to, fork
 *    from or be attributed to. HAPPY_RECONNECT_* attaches a child to an
 *    EXISTING happy session and HAPPY_FORK* attaches provider-conversation
 *    lineage. They are only valid when the daemon sets them explicitly for one
 *    specific spawn (resumeSession / fork RPC). If they leak through
 *    `...process.env` — e.g. a resumed child auto-restarts the daemon on
 *    version mismatch, and the daemon inherits the child's env — every session
 *    the daemon spawns afterwards reconnects to the same happy session. That is
 *    the 2026-07-19 incident: chats from every project queued into one session
 *    and replayed each other's prompts. CODEX_THREAD_ID, which Codex sets in
 *    its own shells, names another session's thread in the same way.
 *  - `spawn-seed`: one-shot input to the runner of this spawn. 'HAPPY_INITIAL_'
 *    covers HAPPY_INITIAL_PROMPT(_LOCAL_ID) and the HAPPY_INITIAL_MODEL /
 *    HAPPY_INITIAL_EFFORT spawn seeds; HAPPY_SIDE_CHAT marks one side-chat
 *    spawn; HAPPY_AUTOMATION_* (run-once, resume
 *    prompt, browser continuation) is read by the runner before agent code runs;
 *    the browser task session secret (or why there is none) is read once by
 *    the runner's MCP server;
 *    HAPPY_APLUS_EXPECTED_* and HAPPY_APLUS_MCP_INITIAL_LIFECYCLE are the
 *    runner's connector config inputs. HAPPY_APLUS_MCP_CALLER_GRANT is the
 *    signed user/project grant connectors, lessons and scheduled tasks are
 *    called with: only the runner calls with it, so no child gets it — not
 *    even the agent CLI, whose start environment every same-user process can
 *    read (mcpCallerGrantPipe.ts).
 *  - `session-scope`: the current session's own identity, grants and policy.
 *    Its own children (the agent CLI, its tool shells, `happy agent`) need
 *    them; a process that starts or hosts another session must not carry them.
 *    APLUS_SESSION_* is the session's web URL/id for agent shell subprocesses
 *    (sessionUrlEnv.ts). SAYCODE_AGENT_* grants per-session orchestration
 *    scope; tracked sessions re-add their captured capability explicitly on
 *    resume. HAPPY_CHECKPOINT_* binds protected checkpoint state to one
 *    daemon-verified project/worktree. 'HAPPY_AI_AUTH_' covers
 *    HAPPY_AI_AUTH_SOURCE and HAPPY_AI_AUTH_CONNECTION_VERSION: which
 *    credential a session is actually spending is decided per spawn, never
 *    inherited — an un-scrubbed value would make every later session on the
 *    machine meter its tokens against somebody else's credential.
 *    The browser viewer key and the lesson owner marker belong to the same
 *    session. Left in a daemon a session child restarted, they would reach
 *    every spawn without an envelope.
 */
import { ORG_ENDPOINT_OWNED_ENV_KEYS } from '@/claude/utils/orgEndpointEnvKeys'
export type NonInheritableEnvKind = 'session-lineage' | 'spawn-seed' | 'session-scope'

export type NonInheritableEnvEntry = { readonly prefix: string; readonly kind: NonInheritableEnvKind }

export const NON_INHERITABLE_ENV: readonly NonInheritableEnvEntry[] = [
    { prefix: 'HAPPY_ORG_LLM_SUBAGENT_', kind: 'session-scope' },
    { prefix: 'HAPPY_RECONNECT_', kind: 'session-lineage' },
    // Covers both `HAPPY_FORK_*` (the native session or thread to resume and
    // backfill from) and `HAPPY_FORKED_FROM_*` (the lineage recorded in metadata).
    { prefix: 'HAPPY_FORK', kind: 'session-lineage' },
    { prefix: 'HAPPY_CREATED_BY', kind: 'session-lineage' },
    { prefix: 'HAPPY_DEFERRED_CONTINUATION_', kind: 'session-lineage' },
    // Codex puts its own thread id in its tool shells. A happy process (daemon, runner, `happy` command) that
    // sees one was started from another session's shell, so no child of it may carry that thread.
    { prefix: 'CODEX_THREAD_ID', kind: 'session-lineage' },
    { prefix: 'HAPPY_INITIAL_', kind: 'spawn-seed' },
    // upstream's daemon marks one side-chat spawn with it; inherited, every later session would be one too.
    { prefix: 'HAPPY_SIDE_CHAT', kind: 'spawn-seed' },
    { prefix: 'HAPPY_BROWSER_TASK_SESSION_SECRET', kind: 'spawn-seed' },
    { prefix: 'HAPPY_BROWSER_TASK_UNAVAILABLE_REASON', kind: 'spawn-seed' },
    // Run-once, resume prompt, browser continuation: read by the runner before agent code runs (lessonSessionHost).
    { prefix: 'HAPPY_WORKSPACE_CONTEXT_CONTROL_', kind: 'spawn-seed' },
    { prefix: 'HAPPY_RESIDENT_MODULE_HOST', kind: 'spawn-seed' },
    // Claude Code's root sandbox switch: only a launch the person chose sandbox for sets it (claudeCodeEnv); never inherited.
    { prefix: 'IS_SANDBOX', kind: 'spawn-seed' },
    { prefix: 'HAPPY_AUTOMATION_', kind: 'spawn-seed' },
    // Which project keys the request asked for (aplus-dev-studio specs/agent-harness-f1-cli-env-key-report): the runner
    // reads it to tell the agent where its keys are; the agent and other sessions have no use for it.
    { prefix: 'HAPPY_ENV_KEY_REPORT', kind: 'spawn-seed' },
    // This session lends its native screen (daemon/terminalAttachSpawn.ts); its launcher picks the Claude Code by it.
    { prefix: 'HAPPY_TERMINAL_ATTACH', kind: 'session-scope' },
    { prefix: 'HAPPY_SCOPE_REPORT_', kind: 'session-scope' },
    { prefix: 'HAPPY_WRITE_SCOPE_', kind: 'session-scope' },
    { prefix: 'HAPPY_ADDITIONAL_DIRECTORIES', kind: 'session-scope' },
    { prefix: 'HAPPY_APPROVED_WRITE_ROOTS', kind: 'session-scope' },
    { prefix: 'HAPPY_INPUT_EVIDENCE', kind: 'session-scope' },
    { prefix: 'HAPPY_CHECKPOINT_', kind: 'session-scope' },
    { prefix: 'HAPPY_AI_AUTH_', kind: 'session-scope' },
    // The organization agent plan's local proxy client key (aplus specs/org-agent-plan §6.3-2): Codex needs it,
    // a process that hosts another session must not carry it. The plan's spawn seeds are HAPPY_INITIAL_.
    { prefix: 'HAPPY_AGENT_PLAN_', kind: 'session-scope' },
    { prefix: 'APLUS_SESSION_', kind: 'session-scope' },
    { prefix: 'SAYCODE_AGENT_', kind: 'session-scope' },
    { prefix: 'HAPPY_DAEMON_AGENT_GRANT_', kind: 'session-scope' },
    // Per-session connector inputs the runner keeps in its own env
    // (fetchAplusMcpServers, refreshMcpCallerGrant). Not the whole HAPPY_APLUS_
    // prefix: HAPPY_APLUS_MCP_CONFIG_URL and HAPPY_APLUS_STUDIO_ORIGIN are
    // daemon configuration every session needs. injectMcpCallerGrant drops the
    // whole prefix from request env and re-adds these only from the envelope.
    // The grant (and its launch pipe's descriptor) stays in the runner.
    { prefix: 'HAPPY_APLUS_MCP_CALLER_GRANT', kind: 'spawn-seed' },
    { prefix: 'HAPPY_BROWSER_VIEWER_', kind: 'session-scope' },
    { prefix: 'HAPPY_APLUS_EXPECTED_', kind: 'spawn-seed' },
    { prefix: 'HAPPY_APLUS_MCP_INITIAL_LIFECYCLE', kind: 'spawn-seed' },
    // Which organization's last known good a runner falls back to (codexcli-org-requirements R16).
    { prefix: 'HAPPY_ORG_SCOPE_', kind: 'spawn-seed' },
    // Read by CML's native hook inside the agent, so it stays in-session.
    { prefix: 'CLAUDE_MEMORY_LESSON_OWNER', kind: 'session-scope' },
    // The session's own MCP server: the TCP bearer the runner keeps in its env
    // for Claude to expand, and the socket/token the stdio bridge reads. Anyone
    // holding them reaches that session's tools, bash_stream included.
    { prefix: 'SAYCODE_MCP_', kind: 'session-scope' },
    // The host's owner-contact socket: whoever reaches it signs as that session's source (T1c-b2 H2).
    // The launch capability descriptor is read once by that host; neither crosses a session boundary.
    { prefix: 'SAYCODE_OWNER_CONTACT_', kind: 'session-scope' },
    { prefix: 'HAPPY_OWNER_CONTACT_FD', kind: 'spawn-seed' },
    // A warm app session's launch capability descriptor, read once by its runner (agent-app-session-prewarm).
    { prefix: 'HAPPY_APP_WARM_LAUNCH_FD', kind: 'spawn-seed' },
]

/**
 * Where the child sits relative to the caller's session.
 *
 *  - `session` (default): the child starts or hosts sessions of its own, or
 *    belongs to none — the daemon and what it spawns, the channel host, a
 *    detached `happy` command, a terminal, a script. Every entry is dropped.
 *  - `in-session`: the child works inside the caller's session — the agent CLI
 *    a runner launches and the shells it runs. Only lineage and spawn seeds
 *    are dropped; the session's own scope stays.
 */
export type ChildEnvBoundary = 'session' | 'in-session'
export const RESIDENT_MODULE_HOST_ENV = 'HAPPY_RESIDENT_MODULE_HOST'

/**
 * Secret-free record of which managed setup-token generation a session was started on.
 * Daemon-written only: the HAPPY_AI_AUTH_ prefix is scrubbed from inherited and
 * requested environments, so neither can forge or carry it to another session.
 */
export const SETUP_TOKEN_BINDING_ENV = 'HAPPY_AI_AUTH_SETUP_TOKEN_BINDING'

/**
 * Secret-free record of which organization LLM endpoint target a session was started on
 * (aplus specs/org-llm-endpoints C5): `<bindingId>:<endpointId>:<targetId>:<generation>`.
 * Daemon-written only, scrubbed like the setup-token binding.
 */
export const ORG_ENDPOINT_BINDING_ENV = 'HAPPY_AI_AUTH_ORG_ENDPOINT_BINDING'

/** The personal relay binding is session-scoped, like the organization endpoint binding. */
export const PERSONAL_ENDPOINT_BINDING_ENV = 'HAPPY_AI_AUTH_PERSONAL_ENDPOINT_BINDING'
export const ORG_SUBAGENT_LAUNCH_ENV = 'HAPPY_ORG_LLM_SUBAGENT_LAUNCH_ID'
export const ORG_SUBAGENT_OPERATION_ENV = 'HAPPY_ORG_LLM_SUBAGENT_OPERATION_ID'

/**
 * `'1'` while the daemon's session-started report for an endpoint session has not reached Studio (r3). Kept in the
 * session's persisted record so a lost report is sent again before a resume; daemon-written only, scrubbed like the binding.
 */
export const ORG_ENDPOINT_UNREPORTED_ENV = 'HAPPY_AI_AUTH_ORG_ENDPOINT_UNREPORTED'

/**
 * What an endpoint session's environment owns besides the marker. A daemon restarted by that session
 * inherits all of it, and the next session would then talk to this endpoint with this endpoint's token.
 */
const ORG_ENDPOINT_OWNED_KEYS = new Set(ORG_ENDPOINT_OWNED_ENV_KEYS)

export function nonInheritableEnvEntry(key: string): NonInheritableEnvEntry | undefined {
    const name = key.toUpperCase()
    return NON_INHERITABLE_ENV.find((entry) => name.startsWith(entry.prefix))
}

function isDropped(key: string, boundary: ChildEnvBoundary): boolean {
    const entry = nonInheritableEnvEntry(key)
    return entry !== undefined && (boundary === 'session' || entry.kind !== 'session-scope')
}

/** Returns a copy of `env` without non-inheritable variables (and without undefined values). */
export function sanitizeChildEnv(
    env: NodeJS.ProcessEnv,
    options: { boundary?: ChildEnvBoundary } = {},
): Record<string, string> {
    const boundary = options.boundary ?? 'session'
    // A child can restart the daemon. Drop its bound bearer before losing
    // the marker, including malformed markers; unbound personal auth stays.
    // Inside the session the bound token is the one the agent must spend.
    const dropBoundBearer = boundary === 'session'
        && Object.keys(env).some((key) => key.toUpperCase() === SETUP_TOKEN_BINDING_ENV && env[key] !== undefined)
    const dropEndpointRouting = boundary === 'session'
        && Object.keys(env).some((key) => (key.toUpperCase() === ORG_ENDPOINT_BINDING_ENV || key.toUpperCase() === PERSONAL_ENDPOINT_BINDING_ENV) && env[key] !== undefined)
    const sanitized: Record<string, string> = {}
    for (const [key, value] of Object.entries(env)) {
        if (value === undefined || isDropped(key, boundary)) continue
        if (dropBoundBearer && key.toUpperCase() === 'CLAUDE_CODE_OAUTH_TOKEN') continue
        if (dropEndpointRouting && ORG_ENDPOINT_OWNED_KEYS.has(key.toUpperCase())) continue
        sanitized[key] = value
    }
    return sanitized
}

/**
 * Deletes, in place, every inherited variable naming another session.
 *
 * For a runner whose own environment is not one the daemon just built (a
 * reused managed runtime): it forgets the earlier launch's lineage before
 * reading its own. Spawn seeds stay — they are this run's own input.
 */
export function clearInheritedSessionLineage(env: NodeJS.ProcessEnv): void {
    for (const key of Object.keys(env)) {
        if (nonInheritableEnvEntry(key)?.kind === 'session-lineage') delete env[key]
    }
}
