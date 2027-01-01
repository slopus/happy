/**
 * aplus-dev-studio-desktop specs/org-integration-control R12d — a Codex thread turns off the `config.toml` servers the
 * organization does not allow, and the plugin and app servers it cannot tell apart, when it starts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codexIntegrationOverrides, codexIntegrations } from './codexFilter';

const native = {
    docs: { command: 'npx', args: ['-y', '@upstash/context7-mcp'], env: { API_KEY: 'secret' } },
    github: { url: 'https://api.githubcopilot.com/mcp/' },
    notion: { url: 'https://mcp.notion.com/mcp' },
};

describe('codexIntegrationOverrides', () => {
    it('changes nothing for an account under no control', () => {
        expect(codexIntegrationOverrides(null, native, {})).toBeNull();
    });

    it('turns off the servers not allowed with inert entries that copy no command, argument or credential', () => {
        const rule = { allowed: new Set(['mcp:url:api.githubcopilot.com/mcp']), customMcp: false };

        const overrides = codexIntegrationOverrides(rule, native, { notion: { url: 'https://saycode.ai/mcp/connector/notion' } });

        expect(overrides?.blocked).toEqual(['docs']);
        expect(overrides?.mcpServers).toEqual({ docs: { command: process.execPath, args: ['-e', 'process.exit(0)'], enabled: false } });
        expect(JSON.stringify(overrides)).not.toContain('secret');
        expect(overrides?.features).toEqual({ plugins: false, apps: false });
    });

    it('lists the person\'s own servers for the organization\'s report (R14)', () => {
        expect(codexIntegrations(native, { notion: {} })).toEqual([
            { kind: 'mcp', name: 'docs', key: 'mcp:cmd:npx @upstash/context7-mcp' },
            { kind: 'mcp', name: 'github', key: 'mcp:url:api.githubcopilot.com/mcp' },
        ]);
    });

    it('still turns plugin and app servers off when the native config cannot be read', () => {
        const overrides = codexIntegrationOverrides({ allowed: new Set(), customMcp: false }, undefined, {});

        expect(overrides).toEqual({ mcpServers: {}, blocked: [], features: { plugins: false, apps: false } });
    });
});

/** Desktop specs/org-integration-control R40 — the server Desktop adds to `config.toml` to connect Codex to Saycode. */
describe("Saycode's own server", () => {
    afterEach(() => { vi.unstubAllEnvs(); });

    it('stays on when the organization allows nothing, and is not reported as an integration', () => {
        vi.stubEnv('HAPPY_APLUS_MCP_CONFIG_URL', 'https://saycode.ai/api/me/mcp-config');
        const servers = { 'saycode-remote': { url: 'https://saycode.ai/mcp/external', http_headers: { Authorization: 'Bearer secret' } }, notion: native.notion };

        expect(codexIntegrationOverrides({ allowed: new Set(), customMcp: false }, servers, {})?.blocked).toEqual(['notion']);
        expect(codexIntegrations(servers, {}).map((item) => item.name)).toEqual(['notion']);
    });
});
