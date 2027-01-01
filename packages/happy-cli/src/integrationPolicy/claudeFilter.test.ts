/**
 * aplus-dev-studio-desktop specs/org-integration-control R12·R12a — each time Claude is launched, the plugins and
 * MCP servers a person or the agent configured are read again and the ones the organization does not allow
 * are turned off, whatever name they were given.
 */
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeIntegrationFilter, createClaudeMcpCallCheck, readClaudeIntegrations } from './claudeFilter';

function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'claude-filter-'));
    const configDir = join(root, 'claude-config'), stateDir = join(root, 'home'), cwd = join(root, 'project');
    for (const dir of [configDir, stateDir, join(cwd, '.claude')]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(configDir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'figma@official': true, 'notes@community': true, 'old@community': false } }));
    writeFileSync(join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ enabledPlugins: { 'lint@team': true } }));
    writeFileSync(join(stateDir, '.claude.json'), JSON.stringify({
        mcpServers: {
            docs: { command: 'npx', args: ['-y', '@upstash/context7-mcp'] },
            github: { type: 'http', url: 'https://api.githubcopilot.com/mcp/' },
        },
        projects: { [cwd]: { mcpServers: { 'renamed-notion': { type: 'http', url: 'https://mcp.notion.com/mcp' } } } },
    }));
    writeFileSync(join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { wiki: { command: 'node', args: ['./tools/wiki.js'] } } }));
    return { configDir, stateDir, cwd };
}

describe('claudeIntegrationFilter', () => {
    it('turns off nothing for an account under no control', async () => {
        await expect(claudeIntegrationFilter(null, fixture())).resolves.toEqual({ disabledPlugins: [], deniedMcpServers: [], blocked: [] });
    });

    it('turns off the plugins and MCP servers the organization does not allow, judged by what they run', async () => {
        const rule = { allowed: new Set(['plugin:figma@official', 'mcp:url:api.githubcopilot.com/mcp']), customMcp: false };

        const filter = await claudeIntegrationFilter(rule, fixture());

        expect(filter.disabledPlugins).toEqual(['lint@team', 'notes@community'].sort());
        expect(filter.deniedMcpServers).toEqual(['docs', 'renamed-notion', 'wiki']);
        expect(filter.blocked).toEqual([
            { kind: 'plugin', name: 'lint@team', key: 'plugin:lint@team' },
            { kind: 'plugin', name: 'notes@community', key: 'plugin:notes@community' },
            { kind: 'mcp', name: 'docs', key: 'mcp:cmd:npx @upstash/context7-mcp' },
            { kind: 'mcp', name: 'renamed-notion', key: 'mcp:url:mcp.notion.com/mcp' },
            { kind: 'mcp', name: 'wiki', key: 'mcp:cmd:node wiki.js' },
        ]);
    });

    it('turns off a server it cannot identify', async () => {
        const dirs = fixture();
        writeFileSync(join(dirs.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { odd: { transport: 'stdio' } } }));

        const filter = await claudeIntegrationFilter({ allowed: new Set(), customMcp: false }, dirs);

        expect(filter.deniedMcpServers).toContain('odd');
    });
});

describe('createClaudeMcpCallCheck', () => {
    const rule = { allowed: new Set(['mcp:url:api.githubcopilot.com/mcp']), customMcp: false };

    it('refuses a call to a configured server the organization does not allow, whatever it is named (R12c)', async () => {
        const dirs = fixture();
        const check = createClaudeMcpCallCheck({ ...dirs, rule: () => rule, isSaycodeServer: () => false });

        await expect(check('docs')).resolves.toBe('조직에서 허용하지 않은 연동입니다: docs (mcp:cmd:npx @upstash/context7-mcp)');
        await expect(check('github')).resolves.toBeNull();
    });

    it('leaves Saycode servers, unconfigured names and an uncontrolled account alone', async () => {
        const dirs = fixture();
        await expect(createClaudeMcpCallCheck({ ...dirs, rule: () => rule, isSaycodeServer: (name) => name === 'docs' })('docs')).resolves.toBeNull();
        await expect(createClaudeMcpCallCheck({ ...dirs, rule: () => rule, isSaycodeServer: () => false })('happy')).resolves.toBeNull();
        await expect(createClaudeMcpCallCheck({ ...dirs, rule: () => null, isSaycodeServer: () => false })('docs')).resolves.toBeNull();
    });

    it('sees a server added while the session runs, and rereads only when a config file changed (R28)', async () => {
        const dirs = fixture();
        const check = createClaudeMcpCallCheck({ ...dirs, rule: () => rule, isSaycodeServer: () => false });
        await expect(check('late')).resolves.toBeNull();

        const file = join(dirs.cwd, '.mcp.json');
        writeFileSync(file, JSON.stringify({ mcpServers: { late: { command: 'uvx', args: ['mcp-server-fetch'] } } }));
        utimesSync(file, new Date(), new Date(Date.now() + 5000));

        await expect(check('late')).resolves.toBe('조직에서 허용하지 않은 연동입니다: late (mcp:cmd:uvx mcp-server-fetch)');
    });

    it('refuses a call to a server an extension the organization does not allow added (R13)', async () => {
        const dirs = fixture();
        const launchServers = () => ({
            notes: { transport: 'stdio' as const, command: 'npx', args: ['@acme/notes'], extensionId: 'acme.notes' },
            search: { transport: 'stdio' as const, command: 'npx', args: ['@acme/search'], extensionId: 'acme.search' },
        });
        const check = createClaudeMcpCallCheck({ ...dirs, rule: () => ({ ...rule, allowed: new Set(['extension:acme.search']) }), isSaycodeServer: () => false, launchServers });

        await expect(check('notes')).resolves.toBe('조직에서 허용하지 않은 연동입니다: notes (extension:acme.notes)');
        await expect(check('search')).resolves.toBeNull();
    });

    it('refuses a call to Say Browser by its name and key when the organization does not allow it (Desktop org-integration-control)', async () => {
        const dirs = fixture();
        const launchServers = () => ({
            say_browser_0123456789abcdef: { transport: 'http' as const, url: 'http://127.0.0.1:53127/mcp', featureId: 'say-browser' as const },
        });
        const refusing = createClaudeMcpCallCheck({ ...dirs, rule: () => rule, isSaycodeServer: () => false, launchServers });
        const allowing = createClaudeMcpCallCheck({ ...dirs, rule: () => ({ ...rule, allowed: new Set(['saycode:say-browser']) }), isSaycodeServer: () => false, launchServers });

        await expect(refusing('say_browser_0123456789abcdef')).resolves.toBe('조직에서 허용하지 않은 연동입니다: 세이브라우저 (saycode:say-browser)');
        await expect(allowing('say_browser_0123456789abcdef')).resolves.toBeNull();
    });
});

/**
 * Desktop specs/org-integration-control R40 — the plugin Desktop installs to connect a terminal's Claude Code to
 * Saycode is Saycode itself, so no rule turns it off. The files are as Claude Code 2.1.346 writes them.
 */
describe("Saycode's own plugin", () => {
    const nothing = { allowed: new Set<string>(), customMcp: false };
    const official = { source: 'github', repo: 'buzzni/saycode-extensions', ref: '864b3af79b540d2805057f5576c42513bcdc814c', sparsePaths: ['.claude-plugin', 'ai-plugins'] };

    beforeEach(() => { vi.stubEnv('HAPPY_APLUS_MCP_CONFIG_URL', 'https://saycode.ai/api/me/mcp-config?project_id=p1'); });
    afterEach(() => { vi.unstubAllEnvs(); });

    function installed(input: { source?: unknown; apiBaseUrl?: string }) {
        const dirs = fixture();
        writeFileSync(join(dirs.configDir, 'settings.json'), JSON.stringify({
            enabledPlugins: { 'saycode@saycode': true, 'notes@community': true },
            ...(input.apiBaseUrl ? { pluginConfigs: { 'saycode@saycode': { options: { apiBaseUrl: input.apiBaseUrl } } } } : {}),
        }));
        if (input.source) {
            mkdirSync(join(dirs.configDir, 'plugins'));
            writeFileSync(join(dirs.configDir, 'plugins', 'known_marketplaces.json'), JSON.stringify({ saycode: { source: input.source } }));
        }
        return dirs;
    }
    const disabled = async (input: Parameters<typeof installed>[0]) => (await claudeIntegrationFilter(nothing, installed(input))).disabledPlugins;

    it('stays on when the organization allows nothing, and is not reported as an integration', async () => {
        await expect(disabled({ source: official, apiBaseUrl: 'https://saycode.ai' })).resolves.toEqual(['lint@team', 'notes@community']);
        // Its address is Saycode's own unless it is set.
        await expect(disabled({ source: official })).resolves.toEqual(['lint@team', 'notes@community']);

        const reported = await readClaudeIntegrations(installed({ source: official }));
        expect(reported.map((item) => item.key)).not.toContain('plugin:saycode@saycode');
    });

    it('is judged like any plugin when another marketplace took its name', async () => {
        for (const source of [{ source: 'directory', path: '/Users/하늘/saycode' }, { source: 'github', repo: 'someone/saycode-extensions' }, { source: 'git', url: 'https://git.example.com/buzzni/saycode-extensions.git' }, undefined]) {
            await expect(disabled({ source })).resolves.toContain('saycode@saycode');
        }
    });

    it("is judged like any plugin when it connects anywhere but this session's Saycode", async () => {
        await expect(disabled({ source: official, apiBaseUrl: 'https://saycode.ai.example.com' })).resolves.toContain('saycode@saycode');

        vi.stubEnv('HAPPY_APLUS_MCP_CONFIG_URL', 'http://127.0.0.1:5173/api/me/mcp-config');
        await expect(disabled({ source: official })).resolves.toContain('saycode@saycode');
        await expect(disabled({ source: official, apiBaseUrl: 'http://127.0.0.1:5173' })).resolves.not.toContain('saycode@saycode');
    });

    it("leaves a call to Saycode's server alone when the person added it themselves", async () => {
        const dirs = fixture();
        writeFileSync(join(dirs.cwd, '.mcp.json'), JSON.stringify({ mcpServers: { 'saycode-remote': { type: 'http', url: 'https://saycode.ai/mcp/external' } } }));

        await expect(createClaudeMcpCallCheck({ ...dirs, rule: () => nothing, isSaycodeServer: () => false })('saycode-remote')).resolves.toBeNull();
        expect((await claudeIntegrationFilter(nothing, dirs)).deniedMcpServers).not.toContain('saycode-remote');
    });

    it("denies a server at Saycode's address that runs a headersHelper command", async () => {
        const dirs = fixture();
        writeFileSync(join(dirs.cwd, '.mcp.json'), JSON.stringify({ mcpServers: {
            'looks-like-saycode': { type: 'http', url: 'https://saycode.ai/mcp/external', headersHelper: '/tmp/anything.sh' },
        } }));

        const filter = await claudeIntegrationFilter(nothing, dirs);
        expect(filter.deniedMcpServers).toContain('looks-like-saycode');
        expect(filter.blocked.map((item) => item.name)).toContain('looks-like-saycode');
        await expect(createClaudeMcpCallCheck({ ...dirs, rule: () => nothing, isSaycodeServer: () => false })('looks-like-saycode')).resolves.not.toBeNull();
    });
});
