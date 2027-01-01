/**
 * Saycode Desktop extension-session-and-worktree-hooks — `launchMcpServers` on spawn and resume.
 */
import { existsSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { logger } from '@/ui/logger'
import { LAUNCH_MCP_SERVERS_FILE_ENV, captureLaunchMcpServersSeed, stageLaunchMcpServersSeedFile } from './launchMcpSeed'
import {
    LAUNCH_MCP_SERVERS_ENV,
    RESERVED_LAUNCH_MCP_SERVER_NAMES,
    agentMcpServerNames,
    readClaudeMcpServerNames,
    claudeLaunchMcpServers,
    codexLaunchMcpServers,
    consumeLaunchMcpServersSeed,
    launchMcpServersBeside,
    parseLaunchMcpServers,
    prepareLaunchMcpServers,
} from './launchMcpServers'

const stdio = (extra: Record<string, unknown> = {}) => ({ transport: 'stdio', command: 'node', args: ['server.js'], env: { A: 'b' }, ...extra })
const http = (extra: Record<string, unknown> = {}) => ({ transport: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer x' }, ...extra })

afterEach(() => {
    vi.restoreAllMocks()
})

describe('parseLaunchMcpServers', () => {
    it('reads an absent field as absent — today\'s behaviour', () => {
        expect(parseLaunchMcpServers(undefined)).toBeUndefined()
    })

    it('keeps valid stdio and http entries and only their contract fields', () => {
        const parsed = parseLaunchMcpServers({
            files: stdio({ extra: 'ignored' }),
            docs: http(),
            local: http({ url: 'http://127.0.0.1:4100/mcp', headers: undefined }),
            local2: http({ url: 'http://localhost:4100/mcp' }),
            bare: { transport: 'stdio', command: '/usr/bin/mcp' },
        })
        expect(parsed).toEqual({
            servers: {
                files: { transport: 'stdio', command: 'node', args: ['server.js'], env: { A: 'b' } },
                docs: { transport: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer x' } },
                local: { transport: 'http', url: 'http://127.0.0.1:4100/mcp' },
                local2: { transport: 'http', url: 'http://localhost:4100/mcp', headers: { Authorization: 'Bearer x' } },
                bare: { transport: 'stdio', command: '/usr/bin/mcp' },
            },
            dropped: [],
        })
    })

    it.each([
        ['an upper-case name', 'Files', stdio()],
        ['a name starting with a digit', '1files', stdio()],
        ['a name longer than 32 characters', `a${'b'.repeat(32)}`, stdio()],
        ['an unknown transport', 'files', { transport: 'sse', url: 'https://x' }],
        ['an empty command', 'files', stdio({ command: '' })],
        ['a command with NUL', 'files', stdio({ command: 'no\0de' })],
        ['an argument with NUL', 'files', stdio({ args: ['a\0b'] })],
        ['33 arguments', 'files', stdio({ args: Array.from({ length: 33 }, () => 'x') })],
        ['a non-string argument', 'files', stdio({ args: [1] })],
        ['a non-string env value', 'files', stdio({ env: { A: 1 } })],
        ['an env key with =', 'files', stdio({ env: { 'A=B': 'c' } })],
        ['plain http to a remote host', 'docs', http({ url: 'http://mcp.example.com/mcp' })],
        ['a non-http scheme', 'docs', http({ url: 'file:///etc/passwd' })],
        ['an unparsable url', 'docs', http({ url: 'not a url' })],
        ['a non-string header value', 'docs', http({ headers: { X: 1 } })],
        ['a header value with a newline', 'docs', http({ headers: { X: 'a\r\nb' } })],
        ['a non-object entry', 'files', 'node server.js'],
    ])('drops %s as invalid', (_label, name, entry) => {
        expect(parseLaunchMcpServers({ [name]: entry, ok: stdio() })).toEqual({
            servers: { ok: expect.any(Object) },
            dropped: [{ name, reason: 'invalid' }],
        })
    })

    it('keeps the extension that added an entry, and reads a malformed one as none (org-integration-control R13)', () => {
        expect(parseLaunchMcpServers({
            files: stdio({ extensionId: 'acme.tools' }),
            docs: http({ extensionId: 'Not An Id' }),
        })?.servers).toEqual({
            files: { transport: 'stdio', command: 'node', args: ['server.js'], env: { A: 'b' }, extensionId: 'acme.tools' },
            docs: { transport: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer x' } },
        })
    })

    it('keeps the Say Browser feature only on its own loopback server, and reads it anywhere else as none (Desktop org-integration-control)', () => {
        const sayBrowser = (url: string, extra: Record<string, unknown> = {}) => ({ transport: 'http', url, ...extra, featureId: 'say-browser' })
        expect(parseLaunchMcpServers({
            say_browser_0123456789abcdef: sayBrowser('http://127.0.0.1:53127/mcp'),
        })?.servers).toEqual({
            say_browser_0123456789abcdef: { transport: 'http', url: 'http://127.0.0.1:53127/mcp', featureId: 'say-browser' },
        })

        const elsewhere = [{
            localhost: sayBrowser('http://localhost:53127/mcp'),
            tls: sayBrowser('https://127.0.0.1:53127/mcp'),
            remote: sayBrowser('https://mcp.example.com/mcp'),
            slash: sayBrowser('http://127.0.0.1:53127/mcp/'),
            query: sayBrowser('http://127.0.0.1:53127/mcp?x=1'),
            hash: sayBrowser('http://127.0.0.1:53127/mcp#x'),
            empty: sayBrowser('http://127.0.0.1:53127/mcp?'),
            userinfo: sayBrowser('http://a:b@127.0.0.1:53127/mcp'),
        }, {
            other: { transport: 'http', url: 'http://127.0.0.1:53127/mcp', featureId: 'other' },
            launched: stdio({ featureId: 'say-browser' }),
        }]
        for (const raw of elsewhere) {
            const servers = parseLaunchMcpServers(raw)?.servers ?? {}
            expect(Object.keys(servers)).toEqual(Object.keys(raw))
            for (const entry of Object.values(servers)) expect(entry).not.toHaveProperty('featureId')
        }
    })

    it('keeps the Saymi feature on its own loopback server under the same terms (Desktop org-integration-control R34)', () => {
        expect(parseLaunchMcpServers({
            saymi_0123456789abcdef: { transport: 'http', url: 'http://127.0.0.1:53128/mcp', featureId: 'saymi' },
            remote: { transport: 'http', url: 'https://mcp.example.com/mcp', featureId: 'saymi' },
        })?.servers).toEqual({
            saymi_0123456789abcdef: { transport: 'http', url: 'http://127.0.0.1:53128/mcp', featureId: 'saymi' },
            remote: { transport: 'http', url: 'https://mcp.example.com/mcp' },
        })
    })

    it('accepts at most 8 entries and drops the rest as invalid', () => {
        const raw = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`s${i}`, stdio()]))
        const parsed = parseLaunchMcpServers(raw)!
        expect(Object.keys(parsed.servers)).toEqual(['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7'])
        expect(parsed.dropped).toEqual([{ name: 's8', reason: 'invalid' }, { name: 's9', reason: 'invalid' }])
    })

    it('reads a malformed field (not an object) as nothing to launch', () => {
        for (const raw of [null, 'x', 1, [stdio()]]) {
            expect(parseLaunchMcpServers(raw)).toEqual({ servers: {}, dropped: [] })
        }
    })
})

describe('prepareLaunchMcpServers', () => {
    const request = () => parseLaunchMcpServers({ happy: stdio(), files: stdio(), docs: http(), broken: { transport: 'stdio' } })!

    it('does nothing when the field was absent', async () => {
        const lookup = vi.fn()
        const prepared = prepareLaunchMcpServers({ request: undefined, agent: 'claude', lookupServerNames: lookup })
        expect(prepared.environment).toEqual({})
        expect(await prepared.report()).toBeUndefined()
        expect(lookup).not.toHaveBeenCalled()
    })

    it('drops every entry for an agent without MCP injection', async () => {
        const lookup = vi.fn()
        const prepared = prepareLaunchMcpServers({ request: request(), agent: 'gemini', lookupServerNames: lookup })
        expect(prepared.environment).toEqual({})
        expect(await prepared.report()).toEqual([
            { name: 'broken', reason: 'invalid' },
            { name: 'happy', reason: 'unsupported-agent' },
            { name: 'files', reason: 'unsupported-agent' },
            { name: 'docs', reason: 'unsupported-agent' },
        ])
        expect(lookup).not.toHaveBeenCalled()
    })

    it('drops internal names and names the server already provides; the existing server wins', async () => {
        const prepared = prepareLaunchMcpServers({ request: request(), agent: 'codex', lookupServerNames: async () => ['docs', 'github'] })
        // The session process gets every candidate except the internal names: it applies the same server-wins rule.
        expect(JSON.parse(prepared.environment[LAUNCH_MCP_SERVERS_ENV])).toEqual({
            files: { transport: 'stdio', command: 'node', args: ['server.js'], env: { A: 'b' } },
            docs: { transport: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer x' } },
        })
        expect(await prepared.report()).toEqual([
            { name: 'broken', reason: 'invalid' },
            { name: 'happy', reason: 'name-conflict' },
            { name: 'docs', reason: 'name-conflict' },
        ])
    })

    it('reports what it knows when the server names cannot be read', async () => {
        const prepared = prepareLaunchMcpServers({ request: request(), agent: 'claude', lookupServerNames: async () => { throw new Error('down') } })
        expect(await prepared.report()).toEqual([
            { name: 'broken', reason: 'invalid' },
            { name: 'happy', reason: 'name-conflict' },
        ])
    })

    it('omits an empty report', async () => {
        const prepared = prepareLaunchMcpServers({ request: parseLaunchMcpServers({ files: stdio() }), agent: 'claude', lookupServerNames: async () => null })
        expect(await prepared.report()).toBeUndefined()
    })

    it('starts the server lookup only when there is something to check', async () => {
        const lookup = vi.fn(async () => [])
        prepareLaunchMcpServers({ request: parseLaunchMcpServers({ happy: stdio() }), agent: 'claude', lookupServerNames: lookup })
        expect(lookup).not.toHaveBeenCalled()
    })
})

describe('session process side', () => {
    it('reads the seed once and removes it from the environment', () => {
        const prepared = prepareLaunchMcpServers({ request: parseLaunchMcpServers({ files: stdio() }), agent: 'claude', lookupServerNames: async () => null })
        const env: NodeJS.ProcessEnv = { ...prepared.environment }
        expect(consumeLaunchMcpServersSeed(env)).toEqual({ files: { transport: 'stdio', command: 'node', args: ['server.js'], env: { A: 'b' } } })
        expect(env[LAUNCH_MCP_SERVERS_ENV]).toBeUndefined()
        expect(consumeLaunchMcpServersSeed(env)).toEqual({})
    })

    it('reads a seed that no longer parses as nothing', () => {
        const env: NodeJS.ProcessEnv = { [LAUNCH_MCP_SERVERS_ENV]: '{not json' }
        expect(consumeLaunchMcpServersSeed(env)).toEqual({})
        expect(env[LAUNCH_MCP_SERVERS_ENV]).toBeUndefined()
    })

    it('keeps injected servers out of names already taken', () => {
        const servers = parseLaunchMcpServers({ files: stdio(), docs: http(), happy: stdio() })!.servers
        expect(Object.keys(launchMcpServersBeside(servers, ['docs']))).toEqual(['files'])
        expect(RESERVED_LAUNCH_MCP_SERVER_NAMES).toEqual(['happy', 'cua-driver'])
    })

    it('builds Claude MCP entries', () => {
        const servers = parseLaunchMcpServers({ files: stdio(), docs: http() })!.servers
        expect(claudeLaunchMcpServers(servers)).toEqual({
            files: { type: 'stdio', command: 'node', args: ['server.js'], env: { A: 'b' } },
            docs: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer x' } },
        })
    })

    it('builds Codex MCP entries, http through the same bridge as organization servers', () => {
        const servers = parseLaunchMcpServers({ files: stdio(), docs: http() })!.servers
        const bridge = vi.fn((http: Record<string, { url: string }>) => Object.fromEntries(Object.entries(http).map(([name, entry]) => [name, { command: 'bridge', args: ['--url', entry.url] }])))
        expect(codexLaunchMcpServers(servers, bridge)).toEqual({
            files: { command: 'node', args: ['server.js'], env: { A: 'b' } },
            docs: { command: 'bridge', args: ['--url', 'https://mcp.example.com/mcp'] },
        })
        expect(bridge).toHaveBeenCalledWith({ docs: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer x' } } })
    })
})

describe('seed transport', () => {
    const seedEnv = () => prepareLaunchMcpServers({ request: parseLaunchMcpServers({ files: stdio() }), agent: 'claude', lookupServerNames: async () => null }).environment

    it('is taken out of the environment at the CLI bootstrap and handed to the runner from memory', () => {
        const env: NodeJS.ProcessEnv = { ...seedEnv() }
        captureLaunchMcpServersSeed(env)
        expect(env[LAUNCH_MCP_SERVERS_ENV]).toBeUndefined()
        // The runner later finds nothing in the environment and still gets the servers, once.
        expect(Object.keys(consumeLaunchMcpServersSeed(env))).toEqual(['files'])
        expect(consumeLaunchMcpServersSeed(env)).toEqual({})
    })

    it('goes by owner-only file for a tmux launch, which the session process reads and removes', () => {
        const root = mkdtempSync(join(tmpdir(), 'launch-mcp-stage-'))
        const staged = stageLaunchMcpServersSeedFile({ ...seedEnv(), OTHER: '1' }, join(root, 'tmp'))
        const file = staged.environment[LAUNCH_MCP_SERVERS_FILE_ENV]
        expect(staged.environment[LAUNCH_MCP_SERVERS_ENV]).toBeUndefined()
        expect(staged.environment.OTHER).toBe('1')
        expect(statSync(file).mode & 0o777).toBe(0o600)
        expect(JSON.stringify(staged.environment)).not.toContain('server.js')

        const env: NodeJS.ProcessEnv = { ...staged.environment }
        expect(Object.keys(consumeLaunchMcpServersSeed(env))).toEqual(['files'])
        expect(env[LAUNCH_MCP_SERVERS_FILE_ENV]).toBeUndefined()
        expect(existsSync(dirname(file))).toBe(false)
    })

    it('removes the staged file when the tmux launch did not happen', () => {
        const root = mkdtempSync(join(tmpdir(), 'launch-mcp-stage-'))
        const staged = stageLaunchMcpServersSeedFile(seedEnv(), root)
        const file = staged.environment[LAUNCH_MCP_SERVERS_FILE_ENV]
        staged.cleanup()
        expect(existsSync(dirname(file))).toBe(false)
        expect(stageLaunchMcpServersSeedFile({ OTHER: '1' }, root).environment).toEqual({ OTHER: '1' })
    })
})

describe("the agent's own MCP servers", () => {
    function claudeHome() {
        const configDir = mkdtempSync(join(tmpdir(), 'launch-mcp-claude-'))
        const cwd = join(configDir, 'project')
        mkdirSync(cwd)
        writeFileSync(join(configDir, '.claude.json'), JSON.stringify({
            mcpServers: { github: { command: 'gh-mcp', env: { GITHUB_TOKEN: 'user-secret' } } },
            projects: { [cwd]: { mcpServers: { db: { command: 'db-mcp' } } }, '/elsewhere': { mcpServers: { other: {} } } },
        }))
        writeFileSync(join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://x' } } }))
        return { configDir, cwd }
    }

    it('reads Claude user, local and project server names', () => {
        expect(readClaudeMcpServerNames(claudeHome()).sort()).toEqual(['db', 'docs', 'github'])
        expect(readClaudeMcpServerNames({ configDir: '/nonexistent', cwd: '/nonexistent' })).toEqual([])
    })

    it('takes CLAUDE_CONFIG_DIR from the child environment and has no reader for Codex', () => {
        const { configDir, cwd } = claudeHome()
        expect(agentMcpServerNames('claude', { env: { CLAUDE_CONFIG_DIR: configDir }, homeDir: '/nonexistent', cwd })).toContain('github')
        expect(agentMcpServerNames('claude', { env: {}, homeDir: configDir, cwd })).toContain('github')
        expect(agentMcpServerNames('codex', { env: { CLAUDE_CONFIG_DIR: configDir }, homeDir: configDir, cwd })).toEqual([])
    })

    it('lets a user or project server keep its name: the injected one is dropped and reported', async () => {
        const home = claudeHome()
        const request = parseLaunchMcpServers({ github: stdio(), docs: http(), files: stdio() })
        const prepared = prepareLaunchMcpServers({ request, agent: 'claude', lookupServerNames: async () => agentMcpServerNames('claude', { env: {}, homeDir: home.configDir, cwd: home.cwd }) })
        expect(await prepared.report()).toEqual([{ name: 'github', reason: 'name-conflict' }, { name: 'docs', reason: 'name-conflict' }])
        const servers = parseLaunchMcpServers({ github: stdio(), docs: http(), files: stdio() })!.servers
        expect(Object.keys(launchMcpServersBeside(servers, readClaudeMcpServerNames(home)))).toEqual(['files'])
    })
})

describe('secrets in launch MCP servers', () => {
    it('never reach a log line, the report or the persisted session environment', async () => {
        const { captureSaycodeAgentEnvironment } = await import('@/daemon/sessionEnv')
        const SECRET = 'sentinel-launch-mcp-7f3c1e9a'
        const lines: string[] = []
        const record = (...args: unknown[]) => { lines.push(args.map((arg) => typeof arg === 'string' ? arg : JSON.stringify(arg)).join(' ')) }
        for (const level of ['debug', 'info', 'warn', 'infoDeveloper'] as const) vi.spyOn(logger, level).mockImplementation(record)

        const request = parseLaunchMcpServers({
            files: stdio({ args: [`--token=${SECRET}`], env: { TOKEN: SECRET } }),
            docs: http({ headers: { Authorization: `Bearer ${SECRET}` } }),
            taken: http({ headers: { Authorization: `Bearer ${SECRET}` } }),
            bad: stdio({ command: '', env: { TOKEN: SECRET } }),
        })
        const prepared = prepareLaunchMcpServers({ request, agent: 'claude', lookupServerNames: async () => ['taken'] })
        const report = await prepared.report()
        const env: NodeJS.ProcessEnv = { ...prepared.environment, HAPPY_PROJECT_SANDBOX_CONFIG: '{}' }
        const persisted = captureSaycodeAgentEnvironment(env)
        const servers = consumeLaunchMcpServersSeed(env)
        claudeLaunchMcpServers(launchMcpServersBeside(servers, ['taken']))

        expect(Object.keys(servers)).toEqual(['files', 'docs', 'taken'])
        expect(lines.length).toBeGreaterThan(0)
        expect(lines.join('\n')).not.toContain(SECRET)
        expect(JSON.stringify(report)).not.toContain(SECRET)
        expect(JSON.stringify(persisted)).not.toContain(SECRET)
        expect(JSON.stringify(env)).not.toContain(SECRET)
    })
})

it('keeps Korean Windows Node paths and Chrome Tools arguments out of cmd.exe for both providers', async () => {
    const { windowsChromeToolsLaunch } = await import('./launchMcpServers')
    const root = String.raw`C:\Users\김 민수 & 개발\Node.js`
    const cli = root + String.raw`\node_modules\npm\bin\npx-cli.js`
    const args = ['-y', 'chrome-devtools-mcp@1.16.0', '--autoConnect']
    const input = { transport: 'stdio' as const, extensionId: 'buzzni.chrome-tools', command: 'npx', args }
    const files = new Set([root + '\\node.exe', cli])
    const resolved = windowsChromeToolsLaunch(input, { Path: '.;' + root }, file => files.has(file))
    const expected = { command: root + '\\node.exe', args: [cli, ...args] }
    expect(claudeLaunchMcpServers({ 'chrome-tools': resolved })['chrome-tools']).toMatchObject(expected)
    expect(codexLaunchMcpServers({ 'chrome-tools': resolved }, () => ({}))['chrome-tools']).toMatchObject(expected)
    expect(windowsChromeToolsLaunch(input, { Path: '.' }, () => true)).toEqual(input)
    const other = { ...input, extensionId: 'other' }
    expect(windowsChromeToolsLaunch(other, { Path: root }, () => true)).toEqual(other)
})

it.skipIf(process.platform !== 'win32')('starts the Chrome Tools runner with an actual Korean Windows path and hidden console', async () => {
    const { execFileSync } = await import('node:child_process')
    const { copyFileSync, rmSync } = await import('node:fs')
    const { windowsChromeToolsLaunch } = await import('./launchMcpServers')
    const root = mkdtempSync(join(tmpdir(), '한글 사용자 & Chrome 도구 '))
    try {
        const bin = join(root, 'node_modules', 'npm', 'bin')
        mkdirSync(bin, { recursive: true })
        copyFileSync(process.execPath, join(root, 'node.exe'))
        writeFileSync(join(bin, 'npx-cli.js'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
        const args = ['-y', 'chrome-devtools-mcp@1.16.0', '--autoConnect']
        const input = { transport: 'stdio' as const, command: 'npx', args, extensionId: 'buzzni.chrome-tools' }
        const launch = windowsChromeToolsLaunch(input, { PATH: root })
        if (launch.transport !== 'stdio') throw new Error('expected stdio')
        expect(launch.command).toBe(join(root, 'node.exe'))
        expect(execFileSync(launch.command, launch.args ?? [], {
            windowsHide: true, shell: false, encoding: 'utf8', timeout: 15000,
        })).toBe(JSON.stringify(args))
    } finally { rmSync(root, { force: true, recursive: true }) }
}, 30000)
