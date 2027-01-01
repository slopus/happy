import type { AplusMcpServersMap } from './fetchAplusMcpServers'

export type McpServersMap<T = unknown> = Record<string, T>

export type StdioMcpServerEntry = {
    command: string
    args?: string[]
    env?: Record<string, string>
    /** Codex only: how long a call may take. A tool policy `ask` waits up to 30 minutes for a person. */
    tool_timeout_sec?: number
}

export function mergeAplusMcpServers(
    baseMcpServers: McpServersMap,
    aplusMcpServers: AplusMcpServersMap,
): McpServersMap {
    return {
        ...baseMcpServers,
        ...aplusMcpServers,
    }
}

const SAYCODE_INSTRUCTIONS_HEADER = 'X-Aplus-Saycode-Instructions'

/**
 * Saycode specs/development-guidance-opt-out R3 — the common server writes the pre-work routing and the skill catalog itself,
 * so a conversation with development guidance off has to ask it to leave those out. A Studio from before the value ignores it.
 */
export function withDevelopmentGuidance<T extends McpServersMap>(servers: T, enabled: boolean): T {
    const common = servers['aplus-common'] as { headers?: Record<string, string> } | undefined
    if (!common || (enabled && !common.headers?.[SAYCODE_INSTRUCTIONS_HEADER])) return servers
    const { [SAYCODE_INSTRUCTIONS_HEADER]: _previous, ...headers } = common.headers ?? {}
    return {
        ...servers,
        'aplus-common': { ...common, headers: enabled ? headers : { ...headers, [SAYCODE_INSTRUCTIONS_HEADER]: 'no-development' } },
    }
}

export function bridgeAplusMcpServers(
    aplusMcpServers: AplusMcpServersMap,
    opts: {
        bridgeCommand: string
        nodeExecPath?: string
        /** Tool policy (agent-tool-policy I1b): the bridge then asks the session before every call. */
        toolPolicy?: { env: (serverName: string) => Record<string, string>; toolTimeoutSec: number }
    },
): McpServersMap<StdioMcpServerEntry> {
    const result: McpServersMap<StdioMcpServerEntry> = {}
    for (const [name, config] of Object.entries(aplusMcpServers)) {
        const args = opts.nodeExecPath
            ? ['--no-warnings', '--no-deprecation', opts.bridgeCommand, '--url', config.url]
            : ['--url', config.url]
        const env = {
            ...(config.headers ? { HAPPY_HTTP_MCP_HEADERS: JSON.stringify(config.headers) } : {}),
            ...(opts.toolPolicy ? opts.toolPolicy.env(name) : {}),
        }
        result[name] = {
            command: opts.nodeExecPath ?? opts.bridgeCommand,
            args,
            env: Object.keys(env).length > 0 ? env : undefined,
            ...(opts.toolPolicy ? { tool_timeout_sec: opts.toolPolicy.toolTimeoutSec } : {}),
        }
    }
    return result
}

export function mergeMcpServers<TEntry>(
    baseMcpServers: McpServersMap<TEntry>,
    extraMcpServers: McpServersMap<TEntry>,
): McpServersMap<TEntry> {
    return {
        ...baseMcpServers,
        ...extraMcpServers,
    }
}
