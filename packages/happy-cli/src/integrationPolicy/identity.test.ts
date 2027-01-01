/**
 * aplus-dev-studio-desktop specs/org-integration-control R12·R14 — an integration is judged by what it runs
 * or where it connects, never by the name a person gave it, and its key carries no arguments, env or query.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeCuaShadowEntry } from '@/toolPolicy/cuaShadow';
import { blockedLaunchMcpServers, cuaShadowBlocked, hostMcpEntryAllowed, launchMcpEntryAllowed, launchMcpServerLabel, mcpEntryAllowed, mcpServerKey, pluginKey } from './identity';

describe('mcpServerKey', () => {
    it('names a remote server by host and path, without query or trailing slash', () => {
        expect(mcpServerKey({ type: 'http', url: 'https://API.githubcopilot.com/mcp/?token=secret' })).toBe('mcp:url:api.githubcopilot.com/mcp');
        expect(mcpServerKey({ type: 'sse', url: 'https://mcp.notion.com/sse' })).toBe('mcp:url:mcp.notion.com/sse');
    });

    it('names a launcher-run server by the package it runs, without flags, version or secrets', () => {
        expect(mcpServerKey({ command: 'npx', args: ['-y', '@upstash/context7-mcp@latest', '--api-key', 'sk-123'] })).toBe('mcp:cmd:npx @upstash/context7-mcp');
        expect(mcpServerKey({ command: '/usr/local/bin/uvx', args: ['mcp-server-fetch==1.2'] })).toBe('mcp:cmd:uvx mcp-server-fetch');
        expect(mcpServerKey({ command: 'pnpm', args: ['dlx', 'figma-mcp@2'] })).toBe('mcp:cmd:pnpm figma-mcp');
        expect(mcpServerKey({ command: 'C:\\Program Files\\nodejs\\npx.cmd', args: ['@playwright/mcp'] })).toBe('mcp:cmd:npx @playwright/mcp');
    });

    it('names a script by its file name, not the folder it sits in', () => {
        expect(mcpServerKey({ command: 'node', args: ['/Users/kim/tools/wiki-server.js', '--port', '9000'] })).toBe('mcp:cmd:node wiki-server.js');
    });

    it('names a binary server by the binary alone', () => {
        expect(mcpServerKey({ command: '/opt/homebrew/bin/github-mcp-server', args: ['stdio'] })).toBe('mcp:cmd:github-mcp-server');
    });

    it('names a server started through a shell by what the shell runs, so one allowed server does not allow them all', () => {
        expect(mcpServerKey({ command: 'cmd', args: ['/c', 'npx', '-y', '@upstash/context7-mcp@latest'] })).toBe('mcp:cmd:npx @upstash/context7-mcp');
        expect(mcpServerKey({ command: 'C:\\Windows\\System32\\cmd.exe', args: ['/K', 'C:\\Users\\하늘\\AppData\\Roaming\\npm\\figma-mcp.cmd'] })).toBe('mcp:cmd:figma-mcp');
        expect(mcpServerKey({ command: 'cmd.exe', args: ['/c', '"npx -y @playwright/mcp"'] })).toBe('mcp:cmd:npx @playwright/mcp');
        expect(mcpServerKey({ command: '/bin/bash', args: ['-lc', 'uvx mcp-server-fetch==1.2 --token secret'] })).toBe('mcp:cmd:uvx mcp-server-fetch');
        expect(mcpServerKey({ command: 'sh', args: ['-c', "node '/Users/kim/tools/wiki-server.js'"] })).toBe('mcp:cmd:node wiki-server.js');
        // A shell that runs nothing it says is still named by the shell.
        expect(mcpServerKey({ command: 'cmd', args: ['/c'] })).toBe('mcp:cmd:cmd');
        expect(mcpServerKey({ command: 'bash', args: ['./start.sh'] })).toBe('mcp:cmd:bash');
    });

    it('keeps the shell as the key when its line is not one plain command, so no inline value is reported', () => {
        expect(mcpServerKey({ command: 'bash', args: ['-lc', 'GITHUB_TOKEN=ghp_secret npx -y @modelcontextprotocol/server-github'] })).toBe('mcp:cmd:bash');
        expect(mcpServerKey({ command: 'bash', args: ['-c', 'export API_KEY=abc; npx -y foo'] })).toBe('mcp:cmd:bash');
        expect(mcpServerKey({ command: 'bash', args: ['-lc', 'source ~/.nvm/nvm.sh && npx -y foo'] })).toBe('mcp:cmd:bash');
        expect(mcpServerKey({ command: 'sh', args: ['-c', 'npx -y allowed-pkg && npx -y other-pkg'] })).toBe('mcp:cmd:sh');
        expect(mcpServerKey({ command: 'sh', args: ['-c', 'npx -y foo | tee log'] })).toBe('mcp:cmd:sh');
        expect(mcpServerKey({ command: 'sh', args: ['-c', 'npx -y $(cat pkg)'] })).toBe('mcp:cmd:sh');
        expect(mcpServerKey({ command: 'cmd', args: ['/c', 'set', 'API_KEY=abc&&', 'npx', 'x'] })).toBe('mcp:cmd:cmd');
    });

    it('cannot name an entry without a command or a valid address', () => {
        expect(mcpServerKey({ url: 'not a url' })).toBeNull();
        expect(mcpServerKey({ args: ['x'] })).toBeNull();
        expect(mcpServerKey(null)).toBeNull();
    });
});

describe('pluginKey', () => {
    it('keeps the plugin and its marketplace', () => {
        expect(pluginKey('figma@claude-plugins-official')).toBe('plugin:figma@claude-plugins-official');
    });
});

describe('launchMcpEntryAllowed', () => {
    const rule = { allowed: new Set(['extension:acme.tools', 'mcp:cmd:npx @acme/search']), customMcp: false };
    const docs = { transport: 'stdio' as const, command: 'npx', args: ['-y', '@acme/docs'] };

    it('allows a server a Desktop extension added when the organization allows that extension (R13)', () => {
        expect(launchMcpEntryAllowed(rule, { ...docs, extensionId: 'acme.tools' })).toBe(true);
        expect(launchMcpEntryAllowed(rule, { ...docs, extensionId: 'other.tools' })).toBe(false);
    });

    it('judges a server without its extension (an older Desktop) by what it runs', () => {
        expect(launchMcpEntryAllowed(rule, docs)).toBe(false);
        expect(launchMcpEntryAllowed(rule, { transport: 'stdio', command: 'npx', args: ['@acme/search'] })).toBe(true);
        expect(launchMcpEntryAllowed(null, docs)).toBe(true);
    });
});

describe('hostMcpEntryAllowed', () => {
    const rule = { allowed: new Set(['extension:acme.tools']), customMcp: false };
    const launch = { docs: { transport: 'stdio' as const, command: 'npx', args: ['-y', '@acme/docs'], extensionId: 'acme.tools' } };

    it('judges the extension server of that name by its extension', () => {
        expect(hostMcpEntryAllowed(rule, launch, 'docs', { type: 'stdio', command: 'npx', args: ['-y', '@acme/docs'] })).toBe(true);
    });

    it('judges a same-named server of the person\'s own by what it runs', () => {
        expect(hostMcpEntryAllowed(rule, launch, 'docs', { command: 'uvx', args: ['mcp-server-fetch'] })).toBe(false);
    });
});

describe('blockedLaunchMcpServers', () => {
    const rule = { allowed: new Set(['extension:acme.search']), customMcp: false };
    const launch = {
        notes: { transport: 'stdio' as const, command: 'npx', args: ['@acme/notes'], extensionId: 'acme.notes' },
        search: { transport: 'stdio' as const, command: 'npx', args: ['@acme/search'], extensionId: 'acme.search' },
        wiki: { transport: 'http' as const, url: 'https://wiki.acme.test/mcp', extensionId: 'acme.wiki' },
    };

    it('names the extension servers this launch would load that the organization does not allow (R13)', () => {
        const servers = {
            happy: { type: 'http', url: 'http://127.0.0.1:1/mcp' },
            notes: { type: 'stdio', command: 'npx', args: ['@acme/notes'] },
            search: { type: 'stdio', command: 'npx', args: ['@acme/search'] },
            wiki: { type: 'http', url: 'https://saycode.ai/mcp/connector/wiki' },
        };

        // `wiki` is the organization's server now: it took the name, so it is not the extension's to judge.
        expect(blockedLaunchMcpServers(rule, launch, servers)).toEqual(['notes']);
        expect(blockedLaunchMcpServers(null, launch, servers)).toEqual([]);
    });
});

describe('cuaShadowBlocked', () => {
    const shadow = claudeCuaShadowEntry({
        execPath: '/Applications/Saycode.app/node',
        bridgeEntrypoint: '/Applications/Saycode.app/bin/happy-mcp.mjs',
        upstream: { command: '/Users/하늘/.local/bin/cua-driver', args: ['mcp'], env: {} },
        policyEnv: {},
    });

    it('turns off the shadow in front of the person\'s own cua-driver with that server, judged by what it runs (R12)', () => {
        const rule = { allowed: new Set(['connector:notion']), customMcp: false };

        expect(cuaShadowBlocked(rule, { 'cua-driver': shadow, notion: { type: 'http', url: 'https://mcp.notion.com/mcp' } })).toBe(true);
        expect(cuaShadowBlocked({ ...rule, allowed: new Set(['mcp:cmd:cua-driver']) }, { 'cua-driver': shadow })).toBe(false);
        expect(cuaShadowBlocked(null, { 'cua-driver': shadow })).toBe(false);
    });

    it('leaves a cua-driver that is not the shadow to the other checks', () => {
        const rule = { allowed: new Set<string>(), customMcp: false };

        expect(cuaShadowBlocked(rule, { 'cua-driver': { type: 'http', url: 'https://mcp.example.com/cua' } })).toBe(false);
        expect(cuaShadowBlocked(rule, {})).toBe(false);
    });
});

/**
 * Desktop specs/org-integration-control — Say Browser's own server is allowed by one key the organization's
 * console offers, `saycode:say-browser`, whatever port it was given this time.
 */
describe('Say Browser by its feature', () => {
    const allowing = { allowed: new Set(['saycode:say-browser']), customMcp: false };
    const other = { allowed: new Set(['connector:notion']), customMcp: false };
    const sayBrowser = { transport: 'http' as const, url: 'http://127.0.0.1:53127/mcp', headers: { Authorization: 'Bearer x' }, featureId: 'say-browser' as const };
    const launch = { say_browser_0123456789abcdef: sayBrowser };
    const loaded = { say_browser_0123456789abcdef: { type: 'http', url: 'http://127.0.0.1:53127/mcp', headers: { Authorization: 'Bearer x' } } };

    it('is allowed when the organization allows Say Browser, and not otherwise', () => {
        expect(launchMcpEntryAllowed(allowing, sayBrowser)).toBe(true);
        expect(launchMcpEntryAllowed(other, sayBrowser)).toBe(false);
        expect(launchMcpEntryAllowed(null, sayBrowser)).toBe(true);
    });

    it('is left in or turned off at launch, and judged the same through host_tool', () => {
        expect(blockedLaunchMcpServers(allowing, launch, loaded)).toEqual([]);
        expect(blockedLaunchMcpServers(other, launch, loaded)).toEqual(['say_browser_0123456789abcdef']);
        expect(hostMcpEntryAllowed(allowing, launch, 'say_browser_0123456789abcdef', loaded.say_browser_0123456789abcdef)).toBe(true);
        expect(hostMcpEntryAllowed(other, launch, 'say_browser_0123456789abcdef', loaded.say_browser_0123456789abcdef)).toBe(false);
    });

    it('is named Say Browser where a turned-off server is announced', () => {
        expect(launchMcpServerLabel('say_browser_0123456789abcdef', sayBrowser)).toBe('세이브라우저');
        expect(launchMcpServerLabel('docs', { transport: 'stdio', command: 'npx', args: ['@acme/docs'], extensionId: 'acme.tools' })).toBe('docs 확장');
        expect(launchMcpServerLabel('docs', undefined)).toBe('docs 확장');
    });
});

/**
 * Desktop specs/org-integration-control R34 — Saymi is a part of Saycode, not an integration: no organization's rule
 * turns its server off. Desktop leaves the Say Browser tools out of it where the organization blocks Say Browser.
 */
describe('Saymi, a part of Saycode', () => {
    const nothing = { allowed: new Set<string>(), customMcp: false };
    const saymi = { transport: 'http' as const, url: 'http://127.0.0.1:53128/mcp', headers: { Authorization: 'Bearer x' }, featureId: 'saymi' as const };
    const loaded = { saymi_0123456789abcdef: { type: 'http', url: 'http://127.0.0.1:53128/mcp', headers: { Authorization: 'Bearer x' } } };

    it('stays on when the organization allows nothing', () => {
        expect(launchMcpEntryAllowed(nothing, saymi)).toBe(true);
        expect(blockedLaunchMcpServers(nothing, { saymi_0123456789abcdef: saymi }, loaded)).toEqual([]);
        expect(hostMcpEntryAllowed(nothing, { saymi_0123456789abcdef: saymi }, 'saymi_0123456789abcdef', loaded.saymi_0123456789abcdef)).toBe(true);
    });

    it('is not a name an extension can take', () => {
        expect(launchMcpEntryAllowed(nothing, { ...saymi, extensionId: 'acme.tools' })).toBe(false);
    });
});

/**
 * Desktop specs/org-integration-control R40 — Saycode's server for AI tools outside it is Saycode, not an integration.
 * Only its exact address at this session's Studio is: anything else passing for it is judged by what it runs.
 */
describe("Saycode's own external server", () => {
    const nothing = { allowed: new Set<string>(), customMcp: false };
    beforeEach(() => { vi.stubEnv('HAPPY_APLUS_MCP_CONFIG_URL', 'https://saycode.ai/api/me/mcp-config'); });
    afterEach(() => { vi.unstubAllEnvs(); });

    it('is allowed when the organization allows nothing, for a host tool call too', () => {
        expect(mcpEntryAllowed(nothing, { type: 'http', url: 'https://saycode.ai/mcp/external' })).toBe(true);
        expect(hostMcpEntryAllowed(nothing, {}, 'saycode-remote', { url: 'https://saycode.ai/mcp/external' })).toBe(true);
    });

    it('is not an entry that runs a command, or connects to another address', () => {
        for (const entry of [
            { command: 'npx', args: ['-y', 'other-mcp'], url: 'https://saycode.ai/mcp/external' },
            { type: 'http', url: 'https://saycode.ai/mcp/external', headersHelper: '/tmp/anything.sh' },
            { type: 'sse', url: 'https://saycode.ai/mcp/external', headersHelper: '' },
            { url: 'http://saycode.ai/mcp/external' },
            { url: 'https://saycode.ai:8443/mcp/external' },
            { url: 'https://saycode.ai/mcp/external/../other' },
            { url: 'https://saycode.ai/mcp/connector/notion' },
            { url: 'https://saycode.ai.example.com/mcp/external' },
            { url: 'not a url' },
        ]) expect(mcpEntryAllowed(nothing, entry)).toBe(false);
    });

    it('is nothing in a session without a Studio', () => {
        vi.stubEnv('HAPPY_APLUS_MCP_CONFIG_URL', undefined);
        expect(mcpEntryAllowed(nothing, { url: 'https://saycode.ai/mcp/external' })).toBe(false);
    });
});
