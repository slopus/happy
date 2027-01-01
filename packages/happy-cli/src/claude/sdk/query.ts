import { isPinnedModelSource } from '@/utils/managedEndpointSource'
/**
 * Query wrapper around official @anthropic-ai/claude-agent-sdk
 * Maps internal QueryOptions to official SDK Options
 */

import { query as sdkQuery, type Options, type Query } from '@anthropic-ai/claude-agent-sdk'
import { accessSync, constants, realpathSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { QueryOptions, QueryPrompt, SDKMessage } from './types'
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { ensureLocalProxyBypass } from '../utils/proxyBypass'
import { bindWindowsSessionObserver, windowsSessionForwarder } from '../utils/generateHookSettings'
import { logger } from '@/ui/logger'
import { resolveHappyEntrypoint } from './happyEntrypoint'
import { queryWithPinnedCredential, queryWithPinnedEndpoint } from './credentialPin'
import { foldModelToOrgEndpoint } from '../utils/orgEndpointModel'
import { orgEndpointRoutingSettingsEnv } from '../utils/orgEndpointEnvKeys'
import { sanitizeChildEnv } from '@/utils/childEnv'
import { RECALL_OWNER_ENV } from '@/memory/recallOwnerMarker'
import { LESSON_OWNER_ENV } from '@/memory/lessonOwnerMarker'

const isolatedMemoryEnvironment = Object.freeze({
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', [RECALL_OWNER_ENV]: 'host', [LESSON_OWNER_ENV]: 'host',
})

/**
 * Wraps the official SDK query() with our QueryOptions adapter
 */
export function query(params: { prompt: QueryPrompt; options?: QueryOptions }): Query {
    const opts = params.options
    const endpointRouting = orgEndpointRoutingSettingsEnv(process.env)
    const hooks: NonNullable<Options['hooks']> = {}
    const settings = resolveSettings(opts, endpointRouting, hooks)
    const postToolUseContext = opts?.postToolUseContext
    if (postToolUseContext) {
        // A failed call's error is a tool result Claude reads too: the same line goes after it.
        const contextFor = (event: 'PostToolUse' | 'PostToolUseFailure', result: unknown) => {
            let additionalContext: string | undefined
            try {
                additionalContext = postToolUseContext(result)
            } catch (error) {
                logger.debug(`[query] ${event} context failed`, error)
            }
            if (!additionalContext) return {}
            logger.debug(`[query] ${event} context added (${additionalContext.length} chars)`)
            return { hookSpecificOutput: { hookEventName: event, additionalContext } }
        }
        hooks.PostToolUse = [{ hooks: [async input => input.hook_event_name === 'PostToolUse' ? contextFor('PostToolUse', input.tool_response) : {}] }]
        hooks.PostToolUseFailure = [{ hooks: [async input => input.hook_event_name === 'PostToolUseFailure' ? contextFor('PostToolUseFailure', input.error) : {}] }]
    }

    // A resumed SDK session can otherwise replay its first system prompt even after a change or reset.
    const refreshPrompt = Boolean(opts?.resume || opts?.continue)
    let systemPrompt: Options['systemPrompt'] = undefined
    if (opts?.customSystemPrompt) {
        systemPrompt = refreshPrompt ? { type: 'custom', prompt: opts.customSystemPrompt, snapshot: false } : opts.customSystemPrompt
    } else if (opts?.appendSystemPrompt || refreshPrompt) {
        systemPrompt = {
            type: 'preset',
            preset: 'claude_code',
            append: opts?.appendSystemPrompt,
            ...(refreshPrompt ? { snapshot: false } : {})
        }
    }

    // Map QueryOptions -> official Options
    const sdkOptions: Options = {
        pathToClaudeCodeExecutable: resolveExplicitClaudeExecutable(),
        cwd: opts?.cwd,
        additionalDirectories: opts?.additionalDirectories,
        resume: opts?.resume,
        continue: opts?.continue,
        model: opts?.model,
        fallbackModel: opts?.fallbackModel,
        outputFormat: opts?.outputFormat,
        maxTurns: opts?.maxTurns,
        promptSuggestions: opts?.promptSuggestions,
        permissionMode: opts?.permissionMode,
        allowedTools: opts?.allowedTools,
        disallowedTools: opts?.disallowedTools,
        tools: opts?.tools,
        mcpServers: opts?.mcpServers as Options['mcpServers'],
        plugins: opts?.plugins,
        systemPrompt,
        settings,
        ...(Object.keys(hooks).length > 0 ? { hooks } : {}),
        strictMcpConfig: opts?.isolatedAutomationContext ? true : opts?.strictMcpConfig,
        sessionId: undefined,
        effort: opts?.effort,
        agents: opts?.agents,
        settingSources: opts?.isolatedAutomationContext ? [] : opts?.settingSources,
        skills: opts?.skills,
        sandbox: opts?.sandbox,
        spawnClaudeCodeProcess: opts?.spawnClaudeCodeProcess,
        persistSession: opts?.persistSession,
        // Token-level partials (`stream_event`) let the app render text as it
        // is produced instead of after a whole content block completes.
        includePartialMessages: true,
    }

    // Map abort signal -> AbortController
    if (opts?.abort) {
        const controller = new AbortController()
        opts.abort.addEventListener('abort', () => controller.abort(), { once: true })
        sdkOptions.abortController = controller
    }

    // Build env: tag the spawned Claude with an entrypoint that is NOT in
    // Claude Code's `--resume` picker filter set ({sdk-cli, sdk-ts, sdk-py}),
    // so sessions Happy starts/continues remain visible to a plain
    // `claude --resume` picker. The agent SDK would otherwise default to
    // CLAUDE_CODE_ENTRYPOINT="sdk-ts" and the picker would hide every Happy
    // session. See slopus/happy#1202.
    // The agent works inside this session: lineage and spawn seeds stop here.
    const env: Record<string, string> = sanitizeChildEnv(process.env, { boundary: 'in-session' })
    env.CLAUDE_CODE_ENTRYPOINT = resolveHappyEntrypoint(process.env.CLAUDE_CODE_ENTRYPOINT)
    if (opts?.isolatedAutomationContext) Object.assign(env, isolatedMemoryEnvironment)
    if (opts?.emitSessionStateEvents) env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS = '1'
    if (opts?.claudeCodeEnv) Object.assign(env, opts.claudeCodeEnv)
    if (opts?.mcpServers && Object.keys(opts.mcpServers).length > 0) {
        ensureLocalProxyBypass(env)
    }
    if (['platform-plan', 'platform-plan-pending'].includes(env.HAPPY_AI_AUTH_SOURCE ?? '')) {
        sdkOptions.disallowedTools = [...new Set([...(sdkOptions.disallowedTools ?? []), 'WebSearch'])]
        sdkOptions.effort = 'medium'
    }
    sdkOptions.env = env
    // An endpoint serves its own model names only; this is the last place every query — the title job's and the
    // sub-agents' included — passes, so a Claude ID some caller kept cannot reach it.
    sdkOptions.model = foldModelToOrgEndpoint(sdkOptions.model, env)
    // No fallback in an endpoint session: it has no second model, and the SDK refuses a fallback equal to the main model
    // (which folding produces whenever the endpoint maps no tiers) by not creating the query at all.
    if (isPinnedModelSource(env)) sdkOptions.fallbackModel = undefined
    // Outside an endpoint the two can still meet: a stored fallback migrates onto the same successor as the main model
    // (claude-fable-5-1 → claude-fable-5-2). Run without a fallback rather than have the SDK refuse the query.
    if (sdkOptions.fallbackModel && sdkOptions.fallbackModel === sdkOptions.model) sdkOptions.fallbackModel = undefined

    // Map canCallTool -> canUseTool
    if (opts?.canCallTool) {
        const callback = opts.canCallTool
        sdkOptions.canUseTool = async (toolName, input, options) => {
            return callback(toolName, input, options)
        }
    }

    if (opts?.personalClaudeAuth) return queryWithPinnedCredential(sdkQuery, {
        prompt: params.prompt as string | AsyncIterable<SDKUserMessage>, options: sdkOptions,
    }, opts.personalClaudeAuth.oauthToken)

    // The daemon already selected this session's organization OAuth token. Pin it after
    // filesystem settings load too: settings.env can otherwise replace the spawn's token.
    // API-key/gateway and ordinary personal sessions keep their existing authentication.
    if (env.HAPPY_AI_AUTH_SOURCE === 'org-bundle' && env.CLAUDE_CODE_OAUTH_TOKEN) {
        // Opt-in comparison with the isolated account probe. A quicker initialize reply
        // does not imply an earlier system/init. Leave existing child settings untouched.
        if (process.platform === 'win32' && !sdkOptions.pathToClaudeCodeExecutable
            && process.env.HAPPY_WINDOWS_CLAUDE_TRAFFIC_TEST === '1'
            && !Object.keys(env).some(key => key.toUpperCase() === 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC')) {
            env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
            logger.debug('[timing] claude SDK trial CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1')
        }
        return queryWithPinnedCredential(sdkQuery, {
            prompt: params.prompt as string | AsyncIterable<SDKUserMessage>, options: sdkOptions,
        }, env.CLAUDE_CODE_OAUTH_TOKEN, 'organization')
    }

    // An organization LLM endpoint's address, token and models would otherwise be replaced by the same keys in a
    // user or project settings file. No fallback: a session whose environment the pin cannot read does not start.
    if (isPinnedModelSource(env)) return queryWithPinnedEndpoint(sdkQuery, {
        prompt: params.prompt as string | AsyncIterable<SDKUserMessage>, options: sdkOptions,
    }, env)

    return sdkQuery({
        prompt: params.prompt as string | AsyncIterable<SDKUserMessage>,
        options: sdkOptions,
    })
}

function resolveSettings(opts: QueryOptions | undefined, endpointRouting: Record<string, string> | undefined, hooks: NonNullable<Options['hooks']>): string | undefined {
    // An exit observer also supplies spawnClaudeCodeProcess. A sandbox has no Happy settings path.
    const forwarder = !opts?.isolatedAutomationContext ? windowsSessionForwarder(opts?.settingsPath) : undefined
    const denyRules = opts?.permissionsDeny ?? []
    // A name Saycode supplies in `mcpServers` keeps its server: only the user's own entry of that name is denied.
    const deniedServers = [...new Set([...findEmptySyncedPluginServers(), ...(opts?.deniedMcpServers ?? [])])].filter(name => !opts?.mcpServers?.[name])
    // SDK 는 settings 파일 경로와 sandbox 옵션의 동시 사용을 거부한다. 우리 규칙을
    // 경로로 넘기면 CLI 가 그 파일만 읽고 여기서 더한 것은 사라지므로, 합쳐야 할
    // 것이 하나라도 있으면 인라인한다.
    const usePath = !opts?.isolatedAutomationContext && !opts?.disabledPlugins?.length && !endpointRouting && deniedServers.length === 0 && (!opts?.settingsPath || (!opts.sandbox && denyRules.length === 0))
    if (usePath && !forwarder) return opts?.settingsPath
    const rawSettings = opts?.settingsPath ? readFileSync(opts.settingsPath, 'utf8') : '{}'
    let parsedSettings: unknown
    try {
        parsedSettings = JSON.parse(rawSettings)
    } catch (error) {
        throw new Error('Claude hook settings must contain valid JSON before sandbox merge', { cause: error })
    }
    if (!parsedSettings || typeof parsedSettings !== 'object' || Array.isArray(parsedSettings)) {
        throw new Error('Claude hook settings must be a JSON object before sandbox merge')
    }
    const commands = (parsedSettings as { hooks?: Record<string, unknown> }).hooks
    if (opts && forwarder && commands && JSON.stringify(commands.SessionStart) === forwarder.entry) {
        delete commands.SessionStart
        const notify = bindWindowsSessionObserver(opts, forwarder.notify)
        hooks.SessionStart = [{ hooks: [async input => {
            if (input.hook_event_name === 'SessionStart' && typeof input.session_id === 'string') notify(input.session_id, input)
            return {}
        }] }]
    } else if (usePath) return opts?.settingsPath
    if (opts?.isolatedAutomationContext) {
        const settings = parsedSettings as Record<string, unknown>
        const settingsEnv = settings.env ?? {}
        if (typeof settingsEnv !== 'object' || Array.isArray(settingsEnv)) throw new Error('Claude hook environment must be a JSON object')
        settings.autoMemoryEnabled = false
        settings.env = { ...settingsEnv, ...isolatedMemoryEnvironment }
    }
    if (opts?.disabledPlugins?.length) {
        // The flag settings outrank user and project ones, so these stay off whatever else enables them.
        const settings = parsedSettings as { enabledPlugins?: Record<string, unknown> }
        settings.enabledPlugins = {
            ...(settings.enabledPlugins ?? {}),
            ...Object.fromEntries(opts.disabledPlugins.map(id => [id, false])),
        }
    }
    if (endpointRouting) {
        // The routing is the daemon's: it wins over whatever env the hook settings file carried for the same keys.
        const settings = parsedSettings as Record<string, unknown>
        const settingsEnv = settings.env ?? {}
        if (typeof settingsEnv !== 'object' || Array.isArray(settingsEnv)) throw new Error('Claude hook environment must be a JSON object')
        settings.env = { ...settingsEnv, ...endpointRouting }
    }
    if (deniedServers.length > 0) {
        const settings = parsedSettings as { deniedMcpServers?: { serverName?: string }[] }
        const existing = settings.deniedMcpServers ?? []
        settings.deniedMcpServers = [
            ...existing,
            ...deniedServers.filter(name => !existing.some(rule => rule.serverName === name))
                .map(serverName => ({ serverName })),
        ]
    }
    if (denyRules.length === 0) return JSON.stringify(parsedSettings)

    const settings = parsedSettings as { permissions?: { deny?: unknown } }
    const existingDeny = Array.isArray(settings.permissions?.deny)
        ? (settings.permissions?.deny as string[])
        : []
    return JSON.stringify({
        ...settings,
        permissions: {
            ...(settings.permissions ?? {}),
            deny: [...new Set([...existingDeny, ...denyRules])],
        },
    })
}

// Synced plugins are loaded by Claude itself, outside options.mcpServers. Apply
// session-only exclusions; editing the sync cache or persisting disable flags
// would keep a subsequently configured connector disabled.
function findEmptySyncedPluginServers(): string[] {
    const root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'plugins', 'synced')
    const empty = new Set<string>()
    const configured = new Set<string>()
    const customPlugins = new Set<string>()
    const directories = (path: string): string[] => {
        try {
            return readdirSync(path, { withFileTypes: true })
                .filter(entry => entry.isDirectory()).map(entry => join(path, entry.name))
        } catch {
            return []
        }
    }
    for (const account of directories(root)) {
        for (const plugin of directories(account)) {
            try {
                const manifest = JSON.parse(readFileSync(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8'))
                if (typeof manifest.name !== 'string' || !manifest.name) continue
                // Custom paths/inline definitions can override the default file.
                if (manifest.mcpServers !== undefined) {
                    customPlugins.add(manifest.name)
                    continue
                }
                const config = JSON.parse(readFileSync(join(plugin, '.mcp.json'), 'utf8'))
                for (const [name, server] of Object.entries(config.mcpServers ?? config)) {
                    if (!server || typeof server !== 'object') continue
                    const entry = server as { type?: string; url?: unknown }
                    const serverName = `plugin:${manifest.name}:${name}`
                    if ((entry.type === 'http' || entry.type === 'sse') && typeof entry.url === 'string' && entry.url.trim() === '') {
                        empty.add(serverName)
                    } else {
                        configured.add(serverName)
                    }
                }
            } catch {
                // Missing, malformed, or concurrently refreshed files remain the
                // SDK's responsibility; never infer "unconfigured" from a read error.
            }
        }
    }
    // Multiple accounts can cache the same plugin. A usable definition in any
    // account must not be blocked by a stale blank copy in another account.
    return [...empty].filter(name => !configured.has(name)
        && ![...customPlugins].some(plugin => name.startsWith(`plugin:${plugin}:`)))
}

// Keep SDK's bundled default. An explicit override must never silently select
// another install, and validation must not execute a probe outside the sandbox.
export function resolveExplicitClaudeExecutable(): string | undefined {
    const configured = process.env.HAPPY_CLAUDE_PATH
    if (configured === undefined) return undefined
    if (!configured || configured.includes('\0') || !isAbsolute(configured)) {
        throw new Error('HAPPY_CLAUDE_PATH must be an absolute Claude Code executable path')
    }
    try {
        const executable = realpathSync(configured)
        if (!statSync(executable).isFile()) throw new Error('not a file')
        const javascript = /\.[cm]?js$/.test(executable)
        accessSync(executable, constants.R_OK | (javascript ? 0 : constants.X_OK))
        return executable
    } catch {
        throw new Error('HAPPY_CLAUDE_PATH must point to a readable CLI entrypoint or executable file')
    }
}
