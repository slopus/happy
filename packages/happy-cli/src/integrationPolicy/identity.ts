/**
 * The keys an organization allows integrations by (aplus-dev-studio-desktop specs/org-integration-control R12·R14).
 *
 * A person names an MCP server whatever they like, so the key is what the server runs or where it
 * connects: a remote server by host and path, a launched one by the package or script it runs. Keys
 * never carry arguments past that, env, headers or query strings — those can hold tokens, and the key
 * is reported to the organization's console.
 */
import { basename } from 'node:path';
import type { LaunchMcpServer } from '@/aplus/launchMcpServers';
import { CUA_DRIVER_SERVER, cuaShadowUpstream } from '@/toolPolicy/cuaShadow';
import { integrationAllowed, type IntegrationRule } from './rule';

/** Package runners whose first positional argument is the server being run. */
const LAUNCHERS = new Set(['npx', 'pnpx', 'bunx', 'uvx', 'pipx', 'node', 'deno', 'bun', 'python', 'python3', 'uv', 'pnpm', 'npm', 'yarn']);
/** Subcommands of a package manager that precede the package (`pnpm dlx x`, `uv run x`). */
const RUN_VERBS = new Set(['dlx', 'exec', 'x', 'run', 'tool']);
/** Shells that run a command line given after `-c` (or `/c`, `/k` for cmd): judged by that command line. */
const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh']);
/** Shell syntax that chains, pipes, redirects or substitutes: a line with it is not one command to name the entry by. */
const SHELL_OPERATORS = /[;&|<>`\n]|\$\(/;

/**
 * R40 — Saycode's own server for AI tools outside it (`내 설정 > AI 도구 > 이 컴퓨터에 연결`), which is Saycode rather
 * than an integration: the organization turns it off with its own setting, checked by Studio at every call. Told by
 * the exact address at this session's Studio, never by its name; an entry that runs a command is not it — a
 * `headersHelper` included, the command Claude runs to build an http/sse server's request headers.
 */
export function isSaycodeExternalServer(raw: unknown): boolean {
    const studio = process.env.HAPPY_APLUS_MCP_CONFIG_URL;
    if (!studio || !raw || typeof raw !== 'object') return false;
    const entry = raw as Record<string, unknown>;
    if (typeof entry.url !== 'string' || typeof entry.command === 'string' || entry.headersHelper !== undefined) return false;
    try {
        return new URL(entry.url).href === new URL('/mcp/external', studio).href;
    } catch {
        return false;
    }
}

/** An MCP entry the organization allows (any entry for an account under no control). */
export function mcpEntryAllowed(rule: IntegrationRule | null, raw: unknown): boolean {
    if (!rule || isSaycodeExternalServer(raw)) return true;
    const key = mcpServerKey(raw);
    return key !== null && integrationAllowed(rule, key);
}

/**
 * R13 — a server a Desktop extension added to this launch is allowed with its extension, and Say Browser's own
 * server with `saycode:say-browser` (Desktop specs/org-integration-control) whatever port it has. Saymi is a part of
 * Saycode rather than an integration, so its own server is always allowed (R34). Without either (an older Desktop
 * sends none) it is judged by what it runs, like any other entry.
 */
export function launchMcpEntryAllowed(rule: IntegrationRule | null, entry: LaunchMcpServer): boolean {
    if (!rule) return true;
    if (entry.extensionId !== undefined && integrationAllowed(rule, `extension:${entry.extensionId}`)) return true;
    if (entry.featureId === 'saymi' && entry.extensionId === undefined) return true;
    if (entry.featureId !== undefined && integrationAllowed(rule, `saycode:${entry.featureId}`)) return true;
    return mcpEntryAllowed(rule, entry);
}

/** How the notice of a turned-off launch server names it: Say Browser by its name, others as the extension of that name. */
export function launchMcpServerLabel(name: string, entry: LaunchMcpServer | undefined): string {
    return entry?.featureId === 'say-browser' ? '세이브라우저' : `${name} 확장`;
}

/**
 * `host_tool`'s judgement of the server named `name` with entry `raw`: the extension server of that name when it is
 * the one being run, anything else — a same-named server of the person's own included — by what it runs.
 */
export function hostMcpEntryAllowed(
    rule: IntegrationRule | null,
    launchServers: Readonly<Record<string, LaunchMcpServer>>,
    name: string,
    raw: unknown,
): boolean {
    const injected = Object.hasOwn(launchServers, name) ? launchServers[name] : undefined;
    return injected && mcpServerKey(injected) === mcpServerKey(raw) ? launchMcpEntryAllowed(rule, injected) : mcpEntryAllowed(rule, raw);
}

/**
 * The servers Desktop extensions added to this launch that the organization does not allow, among `mcpServers` — the
 * ones the agent would load. A name another server has since taken (the organization's) is that server's to keep.
 */
export function blockedLaunchMcpServers(
    rule: IntegrationRule | null,
    launchServers: Readonly<Record<string, LaunchMcpServer>>,
    mcpServers: Record<string, unknown>,
): string[] {
    if (!rule) return [];
    return Object.keys(mcpServers).filter((name) => Object.hasOwn(launchServers, name)
        && mcpServerKey(launchServers[name]) === mcpServerKey(mcpServers[name])
        && !launchMcpEntryAllowed(rule, launchServers[name])).sort();
}

/**
 * The shadow proxy in front of the person's own cua-driver (agent-tool-policy I1b) runs that server: when the
 * organization does not allow it, the shadow goes too, or the server would still run under Saycode's name.
 */
export function cuaShadowBlocked(rule: IntegrationRule | null, mcpServers: Readonly<Record<string, unknown>>): boolean {
    if (!rule) return false;
    const upstream = cuaShadowUpstream(mcpServers[CUA_DRIVER_SERVER]);
    return upstream !== null && !mcpEntryAllowed(rule, upstream);
}

export function pluginKey(id: string): string {
    return `plugin:${id}`;
}

function executableName(command: string): string {
    return basename(command.replace(/\\/g, '/')).replace(/\.(exe|cmd|bat|ps1)$/i, '').toLowerCase();
}

function runTarget(executable: string, args: readonly unknown[]): string | null {
    const positional = args.filter((arg): arg is string => typeof arg === 'string' && arg.length > 0 && !arg.startsWith('-'));
    let target = positional[0];
    if (target && RUN_VERBS.has(target) && (executable === 'pnpm' || executable === 'npm' || executable === 'yarn' || executable === 'uv')) target = positional[1];
    if (!target) return null;
    // A script path (not a scoped package such as `@scope/pkg`) is named by its file.
    if (/^(\.{0,2}\/|~|[A-Za-z]:[\\/])/.test(target) || target.includes('\\')) return basename(target.replace(/\\/g, '/'));
    // A requested version is not a different server: `pkg@latest`, `@scope/pkg@2`, `pkg==1.2`.
    return target.replace(/^(@[^/@]+\/[^@]+|[^@=]+)(?:@|==).*$/, '$1');
}

/**
 * The command line a shell entry runs (`cmd /c npx x`, `bash -lc "uvx y"`), or null for anything else — including a
 * line that is more than one plain command, or starts with `NAME=value`, whose value can be a token.
 */
function shellCommandLine(executable: string, args: readonly unknown[]): { command: string; args: string[] } | null {
    const at = args.findIndex((arg) => typeof arg === 'string'
        && (executable === 'cmd' ? /^\/[ck]$/i.test(arg) : POSIX_SHELLS.has(executable) && /^-[a-z]*c$/.test(arg)));
    if (at < 0) return null;
    const line = (executable === 'cmd' ? args.slice(at + 1) : args.slice(at + 1, at + 2))
        .filter((arg): arg is string => typeof arg === 'string');
    if (line.some((arg) => SHELL_OPERATORS.test(arg))) return null;
    const words = line
        .flatMap((arg) => arg.trim().split(/\s+/))
        .map((word) => word.replace(/^["']+|["']+$/g, ''))
        .filter((word) => word.length > 0);
    return words.length > 0 && !words[0].includes('=') ? { command: words[0], args: words.slice(1) } : null;
}

/** The key of one MCP server entry from a Claude or Codex config, or null when it cannot be told. */
export function mcpServerKey(raw: unknown): string | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const entry = raw as Record<string, unknown>;
    if (typeof entry.url === 'string') {
        try {
            const url = new URL(entry.url);
            return `mcp:url:${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, '')}`;
        } catch {
            return null;
        }
    }
    if (typeof entry.command !== 'string' || entry.command.trim() === '') return null;
    const executable = executableName(entry.command.trim());
    const args = Array.isArray(entry.args) ? entry.args : [];
    const wrapped = shellCommandLine(executable, args);
    if (wrapped && !shellCommandLine(executableName(wrapped.command), wrapped.args)) return mcpServerKey(wrapped);
    const target = LAUNCHERS.has(executable) ? runTarget(executable, args) : null;
    return target ? `mcp:cmd:${executable} ${target}` : `mcp:cmd:${executable}`;
}
