/**
 * What a Codex thread turns off for an account under integration control
 * (aplus-dev-studio-desktop specs/org-integration-control R12d).
 *
 * The thread config deep-merges into the user's `config.toml`, so a server is turned off by an inert entry
 * of the same name — one that copies none of the user's command, arguments or credentials. Servers that
 * plugins and apps add are not tables in `config.toml` and cannot be told apart, so both features are off.
 */
import { isSaycodeExternalServer, mcpEntryAllowed, mcpServerKey } from './identity';
import type { IntegrationRule } from './rule';

export type CodexIntegrationOverrides = {
    mcpServers: Record<string, unknown>;
    blocked: string[];
    features: { plugins: false; apps: false };
};

function nativeEntries(native: unknown, sessionServers: Record<string, unknown>): Array<[string, unknown]> {
    const entries = native && typeof native === 'object' && !Array.isArray(native) ? Object.entries(native as Record<string, unknown>) : [];
    return entries.filter(([name]) => !Object.hasOwn(sessionServers, name)).sort(([a], [b]) => a.localeCompare(b));
}

/** R14 — the person's own `config.toml` servers, for the organization's report; Saycode's own is not one (R40). */
export function codexIntegrations(native: unknown, sessionServers: Record<string, unknown>): Array<{ kind: 'mcp'; name: string; key: string }> {
    return nativeEntries(native, sessionServers)
        .filter(([, value]) => !(value && typeof value === 'object' && (value as { enabled?: unknown }).enabled === false) && !isSaycodeExternalServer(value))
        .map(([name, value]) => ({ kind: 'mcp', name, key: mcpServerKey(value) ?? `mcp:unknown:${name}` }));
}

/** `native` is `config/read`'s `mcp_servers` (undefined when unreadable); servers this session supplies keep their name. */
export function codexIntegrationOverrides(
    rule: IntegrationRule | null,
    native: unknown,
    sessionServers: Record<string, unknown>,
): CodexIntegrationOverrides | null {
    if (!rule) return null;
    const mcpServers: Record<string, unknown> = {};
    for (const [name, value] of nativeEntries(native, sessionServers)) {
        if (mcpEntryAllowed(rule, value)) continue;
        const entry = value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
        mcpServers[name] = typeof entry.url === 'string'
            ? { url: 'http://127.0.0.1:9/disabled', enabled: false }
            : { command: process.execPath, args: ['-e', 'process.exit(0)'], enabled: false };
    }
    return { mcpServers, blocked: Object.keys(mcpServers), features: { plugins: false, apps: false } };
}
