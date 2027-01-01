import { describe, expect, it } from 'vitest'
import { ORG_ENDPOINT_OWNED_ENV_KEYS } from '../claude/utils/orgEndpointEnvKeys'
import { buildManagedSessionSpawnEnvironment, buildSpawnRequestEnvironment } from '../daemon/sessionEnv'
import { clearInheritedSessionLineage, PERSONAL_ENDPOINT_BINDING_ENV, NON_INHERITABLE_ENV, nonInheritableEnvEntry, sanitizeChildEnv } from './childEnv'

describe('sanitizeChildEnv', () => {
    it.each(['valid-record', ''])('removes a bound child token before forgetting its lineage (%s)', (binding) => {
        const child = { HAPPY_AI_AUTH_SETUP_TOKEN_BINDING: binding, CLAUDE_CODE_OAUTH_TOKEN: 'synthetic-bound',
            HAPPY_AI_AUTH_SOURCE: 'org-bundle', SAFE: 'kept' }
        const daemon = sanitizeChildEnv(child)
        // After scoped revoke, an unbound session has no managed environment overlay.
        const unrelated = buildManagedSessionSpawnEnvironment(daemon, {}, {})
        expect(unrelated).toEqual({ SAFE: 'kept' })
        expect(child.CLAUDE_CODE_OAUTH_TOKEN).toBe('synthetic-bound')
    })

    it.each([['normal', 'bound'], ['empty', ''], ['malformed', '{bad'], ['lowercase', 'bound']])(
        'drops personal relay routing at a session boundary (%s), keeping it inside the session', (label, binding) => {
            const key = label === 'lowercase' ? PERSONAL_ENDPOINT_BINDING_ENV.toLowerCase() : PERSONAL_ENDPOINT_BINDING_ENV
            const env = { [key]: binding, HAPPY_AI_AUTH_SOURCE: 'personal-endpoint', HAPPY_AI_AUTH_PERSONAL_ENDPOINT_LEASE: 'lease',
                ANTHROPIC_BASE_URL: 'http://127.0.0.1:1234/inference/lease', ANTHROPIC_AUTH_TOKEN: 'relay-secret',
                ANTHROPIC_MODEL: 'local-model', CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1', HTTPS_PROXY: 'https://corp.proxy', SAFE: 'kept' }
            expect(sanitizeChildEnv(env)).toEqual({ HTTPS_PROXY: 'https://corp.proxy', SAFE: 'kept' })
            expect(sanitizeChildEnv(env, { boundary: 'in-session' })).toEqual(env)
            expect(env.ANTHROPIC_AUTH_TOKEN).toBe('relay-secret')
        },
    )

    it('removes reconnect and fork lineage variables while keeping everything else', () => {
        // 2026-07-19 incident: a resumed child restarted the daemon, the daemon
        // inherited HAPPY_RECONNECT_* from that child, and every subsequently
        // spawned session reconnected to the same happy session instead of
        // creating its own — chats from every project queued into one session.
        const env = {
            PATH: '/usr/bin',
            HAPPY_HOME_DIR: '/Users/u/.happy_remote',
            HAPPY_RECONNECT_SESSION_ID: 'cmr-poisoned',
            HAPPY_RECONNECT_ENCRYPTION_KEY: 'key',
            HAPPY_RECONNECT_ENCRYPTION_VARIANT: 'legacy',
            HAPPY_RECONNECT_SEQ: '119',
            HAPPY_RECONNECT_METADATA_VERSION: '3',
            HAPPY_RECONNECT_AGENT_STATE_VERSION: '4',
            HAPPY_RECONNECT_SNAPSHOT: 'snapshot',
            HAPPY_FORKED_FROM_SESSION_ID: 'cmr-parent',
            HAPPY_FORKED_FROM_MESSAGE_ID: 'msg-1',
            HAPPY_FORK_CLAUDE_SESSION_ID: 'claude-1',
            HAPPY_FORK_CODEX_THREAD_ID: 'codex-1',
            HAPPY_CREATED_BY_ACCOUNT_ID: 'acct-stale',
            HAPPY_CREATED_BY_DISPLAY_NAME: 'Stale Name',
            // A scheduled run's child must not be recorded as a scheduled run too.
            HAPPY_CREATED_BY_SOURCE: 'schedule',
            HAPPY_INITIAL_PROMPT: 'stale automation prompt',
            HAPPY_INITIAL_MODEL: 'stale-model',
            HAPPY_INITIAL_EFFORT: 'stale-effort',
            HAPPY_AUTOMATION_RUN_ONCE: '1',
            APLUS_SESSION_URL: 'https://saycode.ai/session/parent-session',
            APLUS_SESSION_ID: 'parent-session',
            SAYCODE_AGENT_ENV: '1',
            SAYCODE_AGENT_ROOT: '/parent',
            HAPPY_CHECKPOINT_SPAWN_CONTEXT: '{"schemaVersion":1,"projectId":"stale","worktreeId":null,"checkpointRoot":"/stale"}',
        }
        const scrubbed = sanitizeChildEnv(env)
        expect(scrubbed).toEqual({
            PATH: '/usr/bin',
            HAPPY_HOME_DIR: '/Users/u/.happy_remote',
        })
        // input is not mutated — resumeSession re-adds its own explicit values
        expect(env.HAPPY_RECONNECT_SESSION_ID).toBe('cmr-poisoned')
    })

    it('removes an inherited applied AI auth source so it cannot be re-reported', () => {
        // The daemon can be restarted by a child and then inherits that child's
        // whole environment. An un-scrubbed HAPPY_AI_AUTH_SOURCE means every
        // later session on that machine meters its tokens against somebody
        // else's credential.
        const scrubbed = sanitizeChildEnv({
            PATH: '/usr/bin',
            HAPPY_AI_AUTH_SOURCE: 'personal-subscription',
            HAPPY_AI_AUTH_CONNECTION_VERSION: '7',
        })
        expect(scrubbed).toEqual({ PATH: '/usr/bin' })
    })

    // A daemon restarted from the shell of a screen lent to `scode` would start every later conversation as a terminal one.
    it('keeps the lent-screen marker inside the session and drops it at a session boundary', () => {
        const env = { PATH: '/usr/bin', HAPPY_TERMINAL_ATTACH: '1' }
        expect(sanitizeChildEnv(env)).toEqual({ PATH: '/usr/bin' })
        // The launcher inside the session picks the Claude Code of the screen by it.
        expect(sanitizeChildEnv(env, { boundary: 'in-session' })).toEqual(env)
    })

    it('keeps the MCP bearer inside the session, the connector grant in the runner, and drops both at a session boundary', () => {
        const env = {
            HAPPY_APLUS_MCP_CONFIG_URL: 'https://studio.example/api/me/mcp-config',
            HAPPY_APLUS_STUDIO_ORIGIN: 'https://studio.example',
            HAPPY_APLUS_MCP_CALLER_GRANT: 'grant',
            HAPPY_BROWSER_VIEWER_KEY: 'viewer',
            CLAUDE_MEMORY_LESSON_OWNER: 'host',
            SAYCODE_MCP_BEARER: 'session-mcp-bearer',
            SAYCODE_MCP_SOCKET: '/tmp/happy-mcp/s.sock',
            SAYCODE_MCP_TOKEN: 'session-mcp-token',
            HAPPY_APLUS_EXPECTED_CONNECTORS: '["gmail"]',
            HAPPY_APLUS_EXPECTED_MCP_SERVICES: '[]',
            HAPPY_APLUS_MCP_INITIAL_LIFECYCLE: 'spawn',
        }
        const daemonConfig = {
            HAPPY_APLUS_MCP_CONFIG_URL: 'https://studio.example/api/me/mcp-config',
            HAPPY_APLUS_STUDIO_ORIGIN: 'https://studio.example',
        }
        expect(sanitizeChildEnv(env)).toEqual(daemonConfig)
        // The agent's MCP tools and CML's native hook still read these; the runner's seeds stop.
        // The caller grant stays in the runner: the agent's start environment is readable by its uid.
        expect(sanitizeChildEnv(env, { boundary: 'in-session' })).toEqual({
            ...daemonConfig,
            HAPPY_BROWSER_VIEWER_KEY: 'viewer',
            CLAUDE_MEMORY_LESSON_OWNER: 'host',
            // Claude expands the bearer from its own env; the stdio bridge reads the socket and token.
            SAYCODE_MCP_BEARER: 'session-mcp-bearer',
            SAYCODE_MCP_SOCKET: '/tmp/happy-mcp/s.sock',
            SAYCODE_MCP_TOKEN: 'session-mcp-token',
        })
    })

    it('drops undefined values so the result is safe for spawn env', () => {
        const scrubbed = sanitizeChildEnv({ KEEP: 'x', GONE: undefined })
        expect(scrubbed).toEqual({ KEEP: 'x' })
    })

    it('covers every lineage prefix used by spawn/resume paths', () => {
        const prefixes = NON_INHERITABLE_ENV.map((entry) => entry.prefix)
        expect(prefixes).toContain('HAPPY_RECONNECT_')
        expect(prefixes).toContain('HAPPY_FORK')
        expect(prefixes).toContain('HAPPY_CREATED_BY')
        // HAPPY_INITIAL_ covers PROMPT(_LOCAL_ID) and the MODEL/EFFORT seeds.
        expect(prefixes).toContain('HAPPY_INITIAL_')
        expect(prefixes).toContain('HAPPY_AUTOMATION_')
        // APLUS_SESSION_* is rewritten after the child confirms its id, but the
        // daemon still scrubs stale lineage before process launch.
        expect(prefixes).toContain('APLUS_SESSION_')
        expect(prefixes).toContain('SAYCODE_AGENT_')
        expect(prefixes).toContain('HAPPY_CHECKPOINT_')
    })

    it('matches names case-insensitively, as Windows resolves them', () => {
        expect(sanitizeChildEnv({
            happy_reconnect_session_id: 'cmr-poisoned',
            Happy_Fork_Claude_Session_Id: 'claude-1',
            saycode_agent_root: '/parent',
            Path: 'C:\\Windows',
        })).toEqual({ Path: 'C:\\Windows' })
    })

    it('drops a lower-case bound bearer with its lower-case binding marker', () => {
        expect(sanitizeChildEnv({ happy_ai_auth_setup_token_binding: 'x', claude_code_oauth_token: 'bound', SAFE: '1' })).toEqual({ SAFE: '1' })
    })

    it('drops the per-session browser task secret at every boundary', () => {
        const env = { HAPPY_BROWSER_TASK_SESSION_SECRET: 'secret', PATH: '/usr/bin' }
        expect(sanitizeChildEnv(env)).toEqual({ PATH: '/usr/bin' })
        expect(sanitizeChildEnv(env, { boundary: 'in-session' })).toEqual({ PATH: '/usr/bin' })
    })

    it('drops the browser task unavailable reason at every boundary, like the secret it stands in for', () => {
        const env = { HAPPY_BROWSER_TASK_UNAVAILABLE_REASON: 'NATIVE_DEVICE_APPROVAL_REQUIRED', PATH: '/usr/bin' }
        expect(sanitizeChildEnv(env)).toEqual({ PATH: '/usr/bin' })
        expect(sanitizeChildEnv(env, { boundary: 'in-session' })).toEqual({ PATH: '/usr/bin' })
    })

    it('keeps what child runtimes need to run', () => {
        const required = {
            HOME: '/Users/u', PATH: '/usr/bin', SHELL: '/bin/zsh', TMPDIR: '/tmp/x', LANG: 'ko_KR.UTF-8',
            HAPPY_HOME_DIR: '/Users/u/.happy_remote', HAPPY_SERVER_URL: 'https://relay.example',
            HAPPY_WEBAPP_URL: 'https://saycode.ai', HAPPY_PROJECT_SANDBOX_CONFIG: '{}',
            CLAUDE_CONFIG_DIR: '/Users/u/.claude', CODEX_HOME: '/Users/u/.codex',
            ANTHROPIC_API_KEY: 'personal', HAPPY_BROWSER_TASK_RUNTIME_URL: 'http://127.0.0.1:1',
        }
        expect(sanitizeChildEnv(required)).toEqual(required)
        expect(sanitizeChildEnv(required, { boundary: 'in-session' })).toEqual(required)
    })

    it('inside a session keeps its own scope and drops lineage and spawn seeds', () => {
        const env = {
            PATH: '/usr/bin',
            HAPPY_RECONNECT_SESSION_ID: 'cmr-1', HAPPY_RECONNECT_ENCRYPTION_KEY: 'key',
            HAPPY_FORK_CODEX_THREAD_ID: 'codex-1', HAPPY_CREATED_BY_ACCOUNT_ID: 'acct',
            HAPPY_DEFERRED_CONTINUATION_CONTEXT_FILE: '/tmp/ctx', HAPPY_INITIAL_PROMPT: 'first prompt',
            HAPPY_AUTOMATION_RUN_ONCE: '1', HAPPY_AUTOMATION_RESUME_PROMPT: '1',
            APLUS_SESSION_ID: 'session-1', SAYCODE_AGENT_ENV: '1', SAYCODE_AGENT_ROOT: '/repo',
            HAPPY_AI_AUTH_SOURCE: 'org-bundle', HAPPY_AI_AUTH_SETUP_TOKEN_BINDING: 'binding',
            CLAUDE_CODE_OAUTH_TOKEN: 'bound', HAPPY_CHECKPOINT_SPAWN_CONTEXT: '{}', HAPPY_WRITE_SCOPE_SESSION: '1',
        }
        expect(sanitizeChildEnv(env, { boundary: 'in-session' })).toEqual({
            PATH: '/usr/bin',
            APLUS_SESSION_ID: 'session-1', SAYCODE_AGENT_ENV: '1', SAYCODE_AGENT_ROOT: '/repo',
            HAPPY_AI_AUTH_SOURCE: 'org-bundle', HAPPY_AI_AUTH_SETUP_TOKEN_BINDING: 'binding',
            // The bound token is the one this session's agent must spend.
            CLAUDE_CODE_OAUTH_TOKEN: 'bound', HAPPY_CHECKPOINT_SPAWN_CONTEXT: '{}', HAPPY_WRITE_SCOPE_SESSION: '1',
        })
    })

    it('classifies every entry by what its value names', () => {
        expect(nonInheritableEnvEntry('HAPPY_RECONNECT_SNAPSHOT')?.kind).toBe('session-lineage')
        expect(nonInheritableEnvEntry('HAPPY_INITIAL_MODEL')?.kind).toBe('spawn-seed')
        expect(nonInheritableEnvEntry('HAPPY_AUTOMATION_RUN_ONCE')?.kind).toBe('spawn-seed')
        expect(nonInheritableEnvEntry('SAYCODE_AGENT_DEPTH')?.kind).toBe('session-scope')
        expect(nonInheritableEnvEntry('HAPPY_HOME_DIR')).toBeUndefined()
    })

    it('keeps the owner contact address inside its session only, never its launch descriptor, and passes the switch [H2-R-05]', () => {
        const env = { SAYCODE_OWNER_CONTACT_SOCKET: '/parent/contact.sock', HAPPY_OWNER_CONTACT_FD: '4', HAPPY_OWNER_CONTACT_V1: '1', SAFE: 'kept' }
        expect(sanitizeChildEnv(env)).toEqual({ HAPPY_OWNER_CONTACT_V1: '1', SAFE: 'kept' })
        expect(sanitizeChildEnv(env, { boundary: 'in-session' })).toEqual({ SAYCODE_OWNER_CONTACT_SOCKET: '/parent/contact.sock', HAPPY_OWNER_CONTACT_V1: '1', SAFE: 'kept' })
        expect(nonInheritableEnvEntry('SAYCODE_OWNER_CONTACT_SOCKET')?.kind).toBe('session-scope')
        expect(nonInheritableEnvEntry('HAPPY_OWNER_CONTACT_FD')?.kind).toBe('spawn-seed')
    })

    it('stays linear on a huge environment with long, prefix-like names', () => {
        const env: Record<string, string> = {}
        for (let index = 0; index < 20_000; index += 1) {
            env[`HAPPY_${'X'.repeat(512)}_${index}`] = 'v'.repeat(256)
            env[`HAPPY_RECONNECT_${index}`] = 'poison'
        }
        const started = performance.now()
        const sanitized = sanitizeChildEnv(env)
        const elapsed = performance.now() - started
        expect(Object.keys(sanitized)).toHaveLength(20_000)
        // ~40k keys × 14 prefixes; a quadratic or regex-backtracking matcher is orders of magnitude slower.
        expect(elapsed).toBeLessThan(2_000)
    })
})

describe('clearInheritedSessionLineage', () => {
    it('forgets another session in place and keeps this run\'s own seeds and scope', () => {
        const env: NodeJS.ProcessEnv = {
            PATH: '/usr/bin', HAPPY_RECONNECT_SESSION_ID: 'cmr-1', happy_forked_from_session_id: 'parent',
            HAPPY_CREATED_BY_ACCOUNT_ID: 'acct', HAPPY_DEFERRED_CONTINUATION_CONTEXT_FILE: '/tmp/ctx',
            HAPPY_INITIAL_PROMPT: 'this run', APLUS_SESSION_ID: 'self',
        }
        clearInheritedSessionLineage(env)
        expect(env).toEqual({ PATH: '/usr/bin', HAPPY_INITIAL_PROMPT: 'this run', APLUS_SESSION_ID: 'self' })
    })
})

describe('organization agent plan seeds (aplus specs/org-agent-plan §6.3-2)', () => {
    it('drop the descriptor and grant secret before the agent CLI and its shells', () => {
        const env = {
            PATH: '/usr/bin',
            HAPPY_INITIAL_AGENT_PLAN_DESCRIPTOR: '{"version":1}',
            HAPPY_INITIAL_AGENT_PLAN_SECRET: 'grant-secret',
            HAPPY_AI_AUTH_SOURCE: 'unknown',
        }
        const inSession = sanitizeChildEnv(env, { boundary: 'in-session' })
        expect(inSession).toEqual({ PATH: '/usr/bin', HAPPY_AI_AUTH_SOURCE: 'unknown' })
        expect(Object.values(inSession)).not.toContain('grant-secret')
        expect(sanitizeChildEnv(env)).toEqual({ PATH: '/usr/bin' })
        expect(nonInheritableEnvEntry('HAPPY_INITIAL_AGENT_PLAN_SECRET')?.kind).toBe('spawn-seed')
    })

    it('are neither inherited from the daemon nor accepted from the spawn request environment', () => {
        const inherited = buildManagedSessionSpawnEnvironment(
            { PATH: '/usr/bin', HAPPY_INITIAL_AGENT_PLAN_SECRET: 'inherited-from-a-restarted-daemon' },
            {},
            {},
        )
        expect(inherited).not.toHaveProperty('HAPPY_INITIAL_AGENT_PLAN_SECRET')
        const requested = buildSpawnRequestEnvironment({}, {
            HAPPY_INITIAL_AGENT_PLAN_DESCRIPTOR: '{"version":1}',
            HAPPY_INITIAL_AGENT_PLAN_SECRET: 'caller-made-up',
        })
        expect(requested).toEqual({})
    })
})

describe('organization agent plan proxy key', () => {
    it('reaches the agent CLI but not a process that hosts another session', () => {
        const env = { PATH: '/usr/bin', HAPPY_AGENT_PLAN_PROXY_KEY: 'loopback-only' }
        expect(sanitizeChildEnv(env, { boundary: 'in-session' })).toEqual(env)
        expect(sanitizeChildEnv(env)).toEqual({ PATH: '/usr/bin' })
    })
})


it('never inherits a private workspace control identity into another session or a native tool child', () => {
    const env = { HAPPY_WORKSPACE_CONTEXT_CONTROL_V1: 'owned-root', SAFE: 'kept' }
    expect(sanitizeChildEnv(env)).toEqual({ SAFE: 'kept' })
    expect(sanitizeChildEnv(env, { boundary: 'in-session' })).toEqual({ SAFE: 'kept' })
    expect(env.HAPPY_WORKSPACE_CONTEXT_CONTROL_V1).toBe('owned-root')
})

describe('upstream session-scoped keys (specs/cli-plugin-dir-and-env-scrub R5-b)', () => {
    // upstream daemon/sessionEnvironment.ts scrubs these by exact name; here each one sits under a prefix entry.
    const foreign = {
        PATH: '/usr/bin',
        HAPPY_FORK_CODEX_THREAD_ID: 'thread-of-a-fork-spawn',
        HAPPY_SIDE_CHAT: '1',
        CODEX_THREAD_ID: 'thread-of-the-codex-shell-that-started-the-daemon',
    }

    it('reach neither a process that hosts a session nor the agent CLI and its shells', () => {
        expect(sanitizeChildEnv(foreign)).toEqual({ PATH: '/usr/bin' })
        expect(sanitizeChildEnv(foreign, { boundary: 'in-session' })).toEqual({ PATH: '/usr/bin' })
        expect(sanitizeChildEnv({ codex_thread_id: 't', Happy_Side_Chat: '1', PATH: '/usr/bin' })).toEqual({ PATH: '/usr/bin' })
    })

    it('are classified by what the value names', () => {
        // Already covered before this change, by the HAPPY_FORK prefix.
        expect(nonInheritableEnvEntry('HAPPY_FORK_CODEX_THREAD_ID')).toEqual({ prefix: 'HAPPY_FORK', kind: 'session-lineage' })
        // Codex sets it in its own tool shells: seen by a happy process, it always names another session's thread.
        expect(nonInheritableEnvEntry('CODEX_THREAD_ID')?.kind).toBe('session-lineage')
        // upstream's daemon sets it for one side-chat spawn; the runner reads it once.
        expect(nonInheritableEnvEntry('HAPPY_SIDE_CHAT')?.kind).toBe('spawn-seed')
    })

    it('are forgotten by a reused runtime, except the side-chat seed of this run', () => {
        const env: NodeJS.ProcessEnv = { ...foreign }
        clearInheritedSessionLineage(env)
        expect(env).toEqual({ PATH: '/usr/bin', HAPPY_SIDE_CHAT: '1' })
    })

    it('leave the fork thread a spawn sets explicitly in place (R5-c)', () => {
        // daemon/run.ts writes HAPPY_FORK_CODEX_THREAD_ID into the spawn's explicit env; codex/runCodex.ts reads it.
        const spawned = buildManagedSessionSpawnEnvironment(foreign, { HAPPY_FORK_CODEX_THREAD_ID: 'thread-to-fork' }, {})
        expect(spawned).toEqual({ PATH: '/usr/bin', HAPPY_FORK_CODEX_THREAD_ID: 'thread-to-fork' })
    })

    it('are not accepted from a spawn request environment', () => {
        expect(buildSpawnRequestEnvironment({}, { HAPPY_SIDE_CHAT: '1', CODEX_THREAD_ID: 'made-up' })).not.toHaveProperty('HAPPY_SIDE_CHAT')
        expect(buildSpawnRequestEnvironment({}, { HAPPY_SIDE_CHAT: '1', CODEX_THREAD_ID: 'made-up' })).not.toHaveProperty('CODEX_THREAD_ID')
    })
})

describe('organization LLM endpoint session environment (aplus specs/org-llm-endpoints r2)', () => {
    const endpointSession = (): NodeJS.ProcessEnv => {
        const env: NodeJS.ProcessEnv = { PATH: '/usr/bin', HAPPY_AI_AUTH_ORG_ENDPOINT_BINDING: 'b:e:t:1', HAPPY_AI_AUTH_SOURCE: 'org-endpoint' }
        for (const key of ORG_ENDPOINT_OWNED_ENV_KEYS) env[key] = ''
        env.ANTHROPIC_AUTH_TOKEN = 'endpoint-token'
        return env
    }

    it('hands a daemon restarted by an endpoint session none of the keys that session owns, blank ones included', () => {
        expect(sanitizeChildEnv(endpointSession())).toEqual({ PATH: '/usr/bin' })
    })

    it('keeps them inside the session, where the agent needs them', () => {
        const kept = sanitizeChildEnv(endpointSession(), { boundary: 'in-session' })
        for (const key of ORG_ENDPOINT_OWNED_ENV_KEYS) expect(kept).toHaveProperty(key)
    })

    it('leaves the same keys alone when no endpoint binding is present', () => {
        const env = { ANTHROPIC_API_KEY: 'personal-key', ANTHROPIC_PROFILE: 'work' }
        expect(sanitizeChildEnv(env)).toEqual(env)
    })
})

// aplus-dev-studio specs/root-daemon-claude-mode — only a root sandbox launch sets it on Claude Code; a daemon restarted from such a
// session, or any other child, must not carry it into later launches.
describe('IS_SANDBOX', () => {
    it('is never inherited, at any boundary', () => {
        for (const boundary of ['session', 'in-session'] as const) {
            expect(sanitizeChildEnv({ IS_SANDBOX: '1', PATH: '/bin' }, { boundary })).toEqual({ PATH: '/bin' });
        }
    });
});
