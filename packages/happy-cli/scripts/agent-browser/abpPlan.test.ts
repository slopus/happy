import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseRuntimeConfig } from '../../src/browserRuntime/runtimeConfig'
import { sharedProfileId } from '../../src/browserRuntime/tenancy'
import { parseOptionFlags } from './abp-plan.mjs'
import {
    DEFAULT_RUNTIME_PORT, PATHS, browserCreateArgs, chromiumSeccompProfile, daemonEnv, egressRules, egressRulesFile, fenceRule, firewallRules,
    agentCredentials, firewallRulesFile, happySettings, mergeInstallOptions, profileVolumeName, profileVolumeLabels, networkCreateArgs, permissionTable, runtimeConfig, runtimeCreateArgs, stackLayout, sudoersDropIn,
    systemdUnits, tmpfilesConf,
} from './lib/abpPlan.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pem = (type: 'ed25519' | 'rsa' = 'ed25519') => (type === 'rsa'
    ? generateKeyPairSync('rsa', { modulusLength: 1024 })
    : generateKeyPairSync('ed25519')).publicKey.export({ type: 'spki', format: 'pem' }).toString()
const SITES = [{ origin: 'https://shop.example', actions: [{ match: { role: 'button', name: 'Buy' }, risk: 'requires-approval' }] }]
const base = () => mergeInstallOptions(undefined, {
    machineId: 'machine-1', workspaceId: 'ws-1',
    profiles: [{ profileId: 'main', principalId: 'user-1' }],
    issuers: [{ kid: 'k1', publicKeyPem: pem() }],
    sites: SITES,
})

describe('install options', () => {
    it('defaults the Runtime API to loopback port 38700 and keeps identity from flags', () => {
        const options = base()
        expect(options).toMatchObject({ schemaVersion: 2, machineId: 'machine-1', workspaceId: 'ws-1', runtimePort: DEFAULT_RUNTIME_PORT, maxAgentWindows: 4, retentionDays: 7, agentProfileId: 'main', happyPrefix: '/opt/abp/happy' })
        expect(DEFAULT_RUNTIME_PORT).toBe(38700)
    })

    it('reuses the saved options on a re-run and overrides only what the flags give', () => {
        const saved = base()
        const merged = mergeInstallOptions(saved, { profiles: [{ profileId: 'main', principalId: 'user-2' }] })
        expect(merged.machineId).toBe('machine-1')
        expect(merged.profiles).toEqual([{ profileId: 'main', principalId: 'user-2', assignmentId: expect.stringMatching(/^[0-9a-f]{32}$/) }])
        expect(merged.trustedIssuers).toEqual(saved.trustedIssuers)
    })

    it('accepts "*" as the explicit all-sites policy, next to exact sites', () => {
        const options = mergeInstallOptions(undefined, {
            machineId: 'machine-1', workspaceId: 'ws-1', profiles: [{ profileId: 'main', principalId: 'user-1' }],
            issuers: [{ kid: 'k1', publicKeyPem: pem() }], sites: [{ origin: '*' }, ...SITES],
        })
        expect(options.sites.map((site: { origin: string }) => site.origin)).toEqual(['*', 'https://shop.example'])
        const config = runtimeConfig(options, { sessionGid: 990, daemonTokenSha256: 'a'.repeat(64) })
        expect(parseRuntimeConfig(config).sites.map((site) => site.origin)).toEqual(['*', 'https://shop.example'])
    })

    it('refuses what the Runtime or the stack could not use', () => {
        const bad: Array<[string, Record<string, unknown>]> = [
            ['no profile', { profiles: [] }],
            ['docker-unsafe profile id', { profiles: [{ profileId: '../x', principalId: 'u' }] }],
            ['duplicate profile', { profiles: [{ profileId: 'a', principalId: 'u' }, { profileId: 'a', principalId: 'v' }] }],
            ['no issuer', { issuers: [] }],
            ['non-Ed25519 issuer', { issuers: [{ kid: 'k', publicKeyPem: pem('rsa') }] }],
            ['site with a path', { sites: [{ origin: 'https://shop.example/path' }] }],
            ['wildcard inside a site origin', { sites: [{ origin: 'https://*.shop.example' }] }],
            ['port 0', { runtimePort: 0 }],
            ['agent profile not configured', { agentProfileId: 'other' }],
            ['non-origin viewer origin', { viewerOrigins: ['tunnel.example'] }],
            ['egress domain wildcard', { egressDomains: ['*.anthropic.com'] }],
            ['relative Happy prefix', { happyPrefix: 'opt/happy' }],
            ['Happy prefix under a writable tree', { happyPrefix: '/tmp/happy' }],
            ['Happy prefix in a private home', { happyPrefix: '/home/agent/happy' }],
            // The installer replaces the whole prefix: it must be a directory of its own.
            ['shared prefix /usr/local', { happyPrefix: '/usr/local' }],
            ['shared prefix /opt', { happyPrefix: '/opt' }],
            ['shared prefix /usr', { happyPrefix: '/usr' }],
            ['Happy prefix with a trailing slash', { happyPrefix: '/opt/abp/happy/' }],
            ['Happy prefix with a doubled slash', { happyPrefix: '/opt//happy' }],
            ['public browser subnet pool', { browserSubnetPool: '8.8.0.0/20' }],
            ['browser subnet pool not a /20', { browserSubnetPool: '10.249.0.0/16' }],
            ['deny CIDR not a network', { denyCidrs: ['10.0.0.1/33'] }],
            // ipset hash:net refuses prefix 0, so abp-firewall apply-egress would fail on every start.
            ['deny CIDR of everything', { denyCidrs: ['0.0.0.0/0'] }],
            ['browser DNS not an IPv4 address', { browserDns: ['dns.example'] }],
            ['more than 16 profiles', { profiles: Array.from({ length: 17 }, (_, i) => ({ profileId: `p${i}`, principalId: 'u' })) }],
        ]
        for (const [name, override] of bad) {
            expect(() => mergeInstallOptions(base(), override), name).toThrow()
        }
        expect(() => mergeInstallOptions(undefined, { workspaceId: 'w', profiles: [{ profileId: 'a', principalId: 'u' }], issuers: [{ kid: 'k', publicKeyPem: pem() }] }), 'missing machineId').toThrow(/machineId/)
    })

    it('installs a shared machine with no profile yet (users get theirs on first use or by add-profile), and fixes the mode', () => {
        const shared = mergeInstallOptions(undefined, { tenancyMode: 'shared', machineId: 'machine-1', workspaceId: 'ws-1', issuers: [{ kid: 'k1', publicKeyPem: pem() }] })
        expect(shared).toMatchObject({ tenancyMode: 'shared', profiles: [] })
        expect(shared).not.toHaveProperty('agentProfileId')
        expect(base().tenancyMode).toBe('dedicated')
        // Profiles of a shared machine come from abp-stack add-profile, never from --profile.
        expect(() => mergeInstallOptions(shared, { profiles: [{ profileId: 'main', principalId: 'u' }] })).toThrow(/add-profile/)
        const withUsers = { ...shared, profiles: ['user-1', 'user-2'].map((principalId, index) => ({ profileId: sharedProfileId(principalId), principalId, assignmentId: String(index).repeat(32), networkSlot: index })) }
        expect(mergeInstallOptions(withUsers, {}).profiles).toHaveLength(2)
        expect(() => mergeInstallOptions({ ...shared, profiles: [{ profileId: 'main', principalId: 'user-1', assignmentId: '0'.repeat(32), networkSlot: 0 }] }, {})).toThrow(/profileId/)
        // Each profile keeps its own network slot 0-7.
        expect(() => mergeInstallOptions({ ...withUsers, profiles: withUsers.profiles.map((profile) => ({ ...profile, networkSlot: 3 })) }, {})).toThrow(/networkSlot/)
        expect(() => mergeInstallOptions({ ...withUsers, profiles: [{ ...withUsers.profiles[0], networkSlot: 8 }] }, {})).toThrow(/networkSlot/)
        const nine = Array.from({ length: 9 }, (_, index) => ({ profileId: sharedProfileId(`user-${index}`), principalId: `user-${index}`, assignmentId: String(index).repeat(32), networkSlot: index }))
        expect(() => mergeInstallOptions({ ...shared, profiles: nine }, {})).toThrow(/at most 8/)
        expect(() => mergeInstallOptions(base(), { tenancyMode: 'shared' })).toThrow(/tenancyMode/)
        expect(() => mergeInstallOptions(shared, { tenancyMode: 'dedicated' })).toThrow(/tenancyMode/)
        expect(() => mergeInstallOptions(undefined, { tenancyMode: 'other', machineId: 'm', workspaceId: 'w', issuers: [{ kid: 'k1', publicKeyPem: pem() }] })).toThrow(/tenancyMode/)
    })

    it('keeps dedicated page opt-out across upgrades and excludes x11vnc in page mode', () => {
        const IMAGE_B = 'sha256:' + '2'.repeat(64)
        const install = mergeInstallOptions(base(), parseOptionFlags(['--dedicated-page-view', 'true']))
        const plan = stackLayout(install)
        expect(browserCreateArgs(plan, plan.browsers[0], IMAGE_B)).toContain('--env=ABP_DISABLE_VNC=1')
        const held = mergeInstallOptions(install, parseOptionFlags(['--dedicated-page-view', 'false']))
        const restored = mergeInstallOptions(JSON.parse(JSON.stringify(held)), {})
        const legacy = stackLayout(restored)
        expect(browserCreateArgs(legacy, legacy.browsers[0], IMAGE_B)).not.toContain('--env=ABP_DISABLE_VNC=1')
        expect(runtimeConfig(restored, { sessionGid: 1, daemonTokenSha256: 'b'.repeat(64) })).not.toHaveProperty('dedicatedPageView')
    })

    it('keeps the shared page rollout switch across installation and runtime config regeneration', () => {
        const install = mergeInstallOptions(undefined, { tenancyMode: 'shared', machineId: 'machine-1', workspaceId: 'ws-1', issuers: [{ kid: 'k1', publicKeyPem: pem() }] })
        const secrets = { sessionGid: 1, daemonTokenSha256: 'b'.repeat(64) }
        expect(parseRuntimeConfig(runtimeConfig(install, secrets), 'linux').sharedPageView).toBe(true)
        const held = mergeInstallOptions(install, parseOptionFlags(['--shared-page-view', 'false']))
        const restored = mergeInstallOptions(JSON.parse(JSON.stringify(held)), {})
        expect(runtimeConfig(restored, secrets).sharedPageView).toBe(false)
        expect(parseRuntimeConfig(runtimeConfig(restored, secrets), 'linux').sharedPageView).toBe(false)
        expect(runtimeConfig(mergeInstallOptions(restored, parseOptionFlags(['--shared-page-view', 'true'])), secrets).sharedPageView).toBe(true)
        expect(runtimeConfig(base(), secrets)).not.toHaveProperty('sharedPageView')
        expect(() => mergeInstallOptions(base(), { sharedPageView: true })).toThrow(/sharedPageView/)
        expect(() => mergeInstallOptions(install, { sharedPageView: 'false' })).toThrow(/sharedPageView/)
        expect(() => parseOptionFlags(['--shared-page-view', 'off'])).toThrow(/--shared-page-view/)
    })

    it('writes tenancyMode to runtime.json for a shared machine only (a pre-contract-3 image refuses it)', () => {
        const shared = mergeInstallOptions(undefined, { tenancyMode: 'shared', machineId: 'machine-1', workspaceId: 'ws-1', issuers: [{ kid: 'k1', publicKeyPem: pem() }] })
        const config = runtimeConfig(shared, { sessionGid: 1, daemonTokenSha256: 'b'.repeat(64) })
        expect(config.tenancyMode).toBe('shared')
        expect(parseRuntimeConfig(config).tenancyMode).toBe('shared')
        expect(runtimeConfig(base(), { sessionGid: 1, daemonTokenSha256: 'b'.repeat(64) })).not.toHaveProperty('tenancyMode')
    })

    it('allows exactly one profile named main in release 1 (the Desktop requests profile main)', () => {
        expect(() => mergeInstallOptions(base(), { profiles: [{ profileId: 'ops', principalId: 'u' }] })).toThrow(/exactly one profile named main/)
        expect(() => mergeInstallOptions(base(), { profiles: [{ profileId: 'main', principalId: 'u1' }, { profileId: 'ops', principalId: 'u2' }] })).toThrow(/exactly one profile named main/)
        expect(mergeInstallOptions(base(), { profiles: [{ profileId: 'main', principalId: 'u9' }] }).profiles).toEqual([{ profileId: 'main', principalId: 'u9', assignmentId: expect.stringMatching(/^[0-9a-f]{32}$/) }])
    })

    it('refuses a private key given as the issuer key and never echoes it', () => {
        const privatePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
        let message = ''
        try { mergeInstallOptions(base(), { issuers: [{ kid: 'k', publicKeyPem: privatePem }] }) } catch (error) { message = (error as Error).message }
        expect(message).toMatch(/public key/)
        expect(message).not.toContain(privatePem.split('\n')[1])
    })

    it('stores only the canonical SPKI PEM of an issuer key', () => {
        const canonical = pem()
        const messy = `${canonical.replace(/\n/g, '\r\n')}\r\n\r\n`
        const options = mergeInstallOptions(base(), { issuers: [{ kid: 'k', publicKeyPem: messy }] })
        expect(options.trustedIssuers[0].publicKeyPem).toBe(canonical)
    })

    it('never quotes key material in an error', () => {
        const secretish = '-----BEGIN PUBLIC KEY-----\nnot-a-key-SENTINEL\n-----END PUBLIC KEY-----\n'
        expect(() => mergeInstallOptions(base(), { issuers: [{ kid: 'k', publicKeyPem: secretish }] })).toThrow(/^(?![\s\S]*SENTINEL)/)
    })

    it('accepts browser-only mode with the existing daemon user', () => {
        const options = mergeInstallOptions(undefined, {
            hostMode: 'browser-only', daemonUser: 'walter', machineId: 'machine-1', workspaceId: 'ws-1',
            profiles: [{ profileId: 'main', principalId: 'user-1' }], issuers: [{ kid: 'k1', publicKeyPem: pem() }], sites: SITES,
        })
        expect(options).toMatchObject({ hostMode: 'browser-only', daemonUser: 'walter' })
        expect(() => mergeInstallOptions({ ...options, hostMode: 'dedicated-host' }, { hostMode: 'browser-only', daemonUser: 'walter' })).toThrow(/fixed at install/)
        expect(() => mergeInstallOptions(undefined, { hostMode: 'browser-only', machineId: 'm', workspaceId: 'w', profiles: [{ profileId: 'main', principalId: 'u' }], issuers: [{ kid: 'k', publicKeyPem: pem() }] })).toThrow(/daemonUser/)
        expect(() => mergeInstallOptions(undefined, { hostMode: 'other', machineId: 'm', workspaceId: 'w', profiles: [{ profileId: 'main', principalId: 'u' }], issuers: [{ kid: 'k', publicKeyPem: pem() }] })).toThrow(/hostMode/)
    })
})

describe('Happy server of the agent', () => {
    it('keeps the default server when --server-url is not given', () => {
        expect(base().serverUrl).toBeUndefined()
        expect(happySettings({ machineId: 'm' }, base())).toBeUndefined()
    })

    it('saves --server-url and writes it as serverUrl and webappUrl, keeping the other settings', () => {
        const options = mergeInstallOptions(base(), { serverUrl: 'https://dev-studio.example' })
        expect(options.serverUrl).toBe('https://dev-studio.example')
        expect(mergeInstallOptions(options, {}).serverUrl).toBe('https://dev-studio.example')
        expect(happySettings({ schemaVersion: 2, onboardingCompleted: true }, options)).toEqual({
            schemaVersion: 2, onboardingCompleted: true, serverUrl: 'https://dev-studio.example', webappUrl: 'https://dev-studio.example',
        })
        expect(happySettings(undefined, options)).toEqual({ serverUrl: 'https://dev-studio.example', webappUrl: 'https://dev-studio.example' })
    })

    it('refuses a server URL that is not an https origin (http only for localhost)', () => {
        for (const serverUrl of ['dev-studio.example', 'https://dev-studio.example/path', 'http://dev-studio.example', 'ftp://dev-studio.example']) {
            expect(() => mergeInstallOptions(base(), { serverUrl }), serverUrl).toThrow(/serverUrl/)
        }
        expect(mergeInstallOptions(base(), { serverUrl: 'http://localhost:3005' }).serverUrl).toBe('http://localhost:3005')
    })

    it('refuses to move a machine registered with another server', () => {
        const options = mergeInstallOptions(base(), { serverUrl: 'https://dev-studio.example' })
        expect(() => happySettings({ serverUrl: 'https://prod-studio.example', machineId: 'm' }, options)).toThrow(/happy auth logout/)
        expect(happySettings({ serverUrl: 'https://dev-studio.example', machineId: 'm' }, options)).toMatchObject({ machineId: 'm' })
        // `happy auth login` without a server URL registers with Happy's default and writes no serverUrl.
        expect(() => happySettings({ machineId: 'm' }, options)).toThrow(/registered with https:\/\/saycode\.ai/)
        expect(happySettings({ machineId: 'm' }, mergeInstallOptions(base(), { serverUrl: 'https://saycode.ai' }))).toMatchObject({ machineId: 'm' })
        // Not registered yet: switching is safe.
        expect(happySettings({ serverUrl: 'https://prod-studio.example' }, options)).toMatchObject({ serverUrl: 'https://dev-studio.example' })
    })
})

describe('runtime.json', () => {
    it('is a valid production Runtime config (S2 schema) with loopback-only port, token hash and broker group', () => {
        const config = runtimeConfig(base(), { sessionGid: 990, daemonTokenSha256: 'a'.repeat(64) })
        expect(config).toMatchObject({
            authMode: 'production', machineId: 'machine-1', workspaceId: 'ws-1', runtimeHost: '0.0.0.0', runtimePort: 38700,
            brokerSocketPath: '/run/abp/broker.sock', adminSocketPath: '/run/abp/admin.sock', brokerSocketGid: 990, daemonTokenSha256: 'a'.repeat(64),
            profiles: [{ profileId: 'main', principalId: 'user-1' }],
        })
        // Endpoints come from ABP_PROFILES (the stack), so the file carries identity only.
        expect(Object.keys(config.profiles[0]).sort()).toEqual(['assignmentId', 'principalId', 'profileId'])
        expect(() => parseRuntimeConfig(config)).not.toThrow()
    })

    it('adds viewer origins only when configured (field belongs to the viewer stream)', () => {
        expect(runtimeConfig(base(), { sessionGid: 1, daemonTokenSha256: 'b'.repeat(64) })).not.toHaveProperty('viewerOrigins')
        const withViewer = mergeInstallOptions(base(), { viewerOrigins: ['https://tunnel.example'] })
        expect(runtimeConfig(withViewer, { sessionGid: 1, daemonTokenSha256: 'b'.repeat(64) }).viewerOrigins).toEqual(['https://tunnel.example'])
    })

    it('lets the Studio of --server-url hand the console its capability (web entry)', () => {
        // Without --server-url the agent's Happy uses its built-in server, so that Studio may open the console.
        expect(runtimeConfig(base(), { sessionGid: 1, daemonTokenSha256: 'b'.repeat(64) }).consoleHostOrigins).toEqual(['https://saycode.ai'])
        const withServer = mergeInstallOptions(base(), { serverUrl: 'https://dev-studio.example' })
        const config = runtimeConfig(withServer, { sessionGid: 1, daemonTokenSha256: 'b'.repeat(64) })
        expect(config.consoleHostOrigins).toEqual(['https://dev-studio.example'])
        expect(() => parseRuntimeConfig(config)).not.toThrow()
    })

    it('refuses a missing or malformed daemon token hash', () => {
        expect(() => runtimeConfig(base(), { sessionGid: 1, daemonTokenSha256: 'xyz' })).toThrow()
    })
})

describe('permissions', () => {
    const table = permissionTable()
    const entry = (path: string) => table.find((row: { path: string }) => row.path === path)

    it('matches the installed layout the Runtime, broker and sandbox preflight expect', () => {
        expect(entry('/etc/abp/runtime.json')).toMatchObject({ owner: 'root', group: 'root', mode: '0600' })
        expect(entry('/etc/abp/egress.rules4')).toMatchObject({ owner: 'root', group: 'root', mode: '0644' })
        expect(entry('/var/lib/abp/happy-package.sha256')).toMatchObject({ owner: 'root', group: 'root', mode: '0600' })
        expect(entry('/etc/abp')).toMatchObject({ owner: 'root', group: 'root', mode: '0700' })
        expect(entry('/run/abp')).toMatchObject({ owner: 'root', group: 'abp-session', mode: '0750' })
        expect(entry('/run/abp-mcp')).toMatchObject({ owner: 'agent', group: 'agent-sbx', mode: '0710' })
        expect(entry('/var/lib/abp')).toMatchObject({ owner: 'root', group: 'abp-session', mode: '0710' })
        expect(entry('/var/lib/abp/daemon-token')).toMatchObject({ owner: 'agent', group: 'agent', mode: '0400' })
        expect(entry('/home/agent')).toMatchObject({ owner: 'agent', mode: '0700' })
        expect(entry('/home/agent-sbx')).toMatchObject({ owner: 'agent-sbx', mode: '0700' })
        expect(entry('/work')).toMatchObject({ owner: 'agent', group: 'abp-work', mode: '2770' })
        expect(entry('/usr/local/libexec/abp/claude-sbx-launch')).toMatchObject({ owner: 'root', group: 'root', mode: '0755' })
        expect(entry('/usr/local/libexec/abp/abp-firewall-read')).toMatchObject({ owner: 'root', group: 'abp-session', mode: '4750' })
        expect(entry('/etc/aplus/sandbox-policy.json')).toMatchObject({ owner: 'root', mode: '0644' })
        expect(entry('/etc/sudoers.d/abp-agent-sbx')).toMatchObject({ owner: 'root', group: 'root', mode: '0440' })
    })

    it('gives each secret to exactly the one identity that reads it, never world or agent-sbx', () => {
        const secrets = table.filter((row: { secret?: boolean }) => row.secret)
        expect(secrets.map((row: { path: string }) => row.path).sort()).toEqual([
            '/var/lib/abp/daemon-token', '/var/lib/abp/secrets/browser/vnc-password', '/var/lib/abp/secrets/runtime/vnc-password',
        ])
        for (const row of secrets) {
            expect(Number.parseInt(row.mode, 8) & 0o007, row.path).toBe(0)
            expect([row.owner, row.group]).not.toContain('agent-sbx')
        }
        expect(entry('/var/lib/abp/secrets/runtime/vnc-password')).toMatchObject({ owner: 'abp-runtime', group: 'root', mode: '0440' })
        expect(entry('/var/lib/abp/secrets/browser/vnc-password')).toMatchObject({ owner: 'abp-browser', mode: '0400' })
    })

    it('uses the existing daemon user as the browser-only broker and token identity', () => {
        const options = mergeInstallOptions(undefined, {
            hostMode: 'browser-only', daemonUser: 'walter', machineId: 'machine-1', workspaceId: 'ws-1',
            profiles: [{ profileId: 'main', principalId: 'user-1' }], issuers: [{ kid: 'k1', publicKeyPem: pem() }], sites: SITES,
        })
        const browserTable = permissionTable(options)
        expect(browserTable.find((row: { path: string }) => row.path === PATHS.etc)).toMatchObject({ owner: 'root', group: 'root', mode: '0711' })
        expect(browserTable.find((row: { path: string }) => row.path === PATHS.daemonToken)).toMatchObject({ owner: 'walter', group: 'walter', mode: '0400' })
        expect(browserTable.find((row: { path: string }) => row.path === PATHS.run)).toMatchObject({ group: 'walter' })
        expect(browserTable.some((row: { path: string }) => row.path === '/etc/aplus/sandbox-policy.json')).toBe(false)
        expect(browserTable.some((row: { path: string }) => row.path === '/run/abp-mcp')).toBe(false)
        expect(browserTable.some((row: { path: string }) => row.path === '/work')).toBe(false)
    })

    it('uses the resolved primary group when it differs from the daemon username', () => {
        const options = mergeInstallOptions(undefined, {
            hostMode: 'browser-only', daemonUser: 'walter', daemonGroup: 'staff', machineId: 'machine-1', workspaceId: 'ws-1',
            profiles: [{ profileId: 'main', principalId: 'user-1' }], issuers: [{ kid: 'k1', publicKeyPem: pem() }], sites: SITES,
        })
        expect(permissionTable(options).find((row: { path: string }) => row.path === PATHS.daemonToken)).toMatchObject({ owner: 'walter', group: 'staff' })
        expect(permissionTable(options).find((row: { path: string }) => row.path === PATHS.run)).toMatchObject({ group: 'staff' })
    })
})

describe('firewall owner rules', () => {
    it('lets agent-sbx reach only the loopback proxy and abp-proxy only public 443, in S1 preflight order', () => {
        const v4 = firewallRules(4, 1001, 1002)
        expect(v4[0]).toBe('-A OUTPUT -d 127.0.0.1/32 -p tcp -m owner --uid-owner 1001 -m tcp --dport 3128 -j ACCEPT')
        expect(v4[1]).toBe('-A OUTPUT -m owner --uid-owner 1001 -j REJECT')
        expect(v4).toContain('-A OUTPUT -d 10.0.0.0/8 -m owner --uid-owner 1002 -j REJECT')
        expect(v4.at(-2)).toBe('-A OUTPUT -p tcp -m owner --uid-owner 1002 -m tcp --dport 443 -j ACCEPT')
        expect(v4.at(-1)).toBe('-A OUTPUT -m owner --uid-owner 1002 -j REJECT')
        const v6 = firewallRules(6, 1001, 1002)
        expect(v6[0]).toBe('-A OUTPUT -m owner --uid-owner 1001 -j REJECT')
        expect(v6.at(-2)).toBe('-A OUTPUT -d 2000::/3 -p tcp -m owner --uid-owner 1002 -m tcp --dport 443 -j ACCEPT')
    })

    // Drift guard: once the sandbox stream (S1) is merged, the installed rules must equal what its preflight compares.
    const s1 = join(here, '../../src/sandbox/sandboxPreflight.ts')
    it.skipIf(!existsSync(s1))('equals the sandbox preflight rules exactly', async () => {
        const module = await import(/* @vite-ignore */ s1) as { firewallRules: (family: 4 | 6, sbx: number, proxy: number) => string[] }
        for (const family of [4, 6] as const) expect(firewallRules(family, 2001, 2002)).toEqual(module.firewallRules(family, 2001, 2002))
    })
})

describe('system files', () => {
    it('sudoers allows agent exactly the fixed launcher as agent-sbx with a reset environment', () => {
        expect(sudoersDropIn()).toBe([
            '# Managed by abp-install. agent may start only the fixed Claude sandbox launcher as agent-sbx.',
            'Defaults:agent env_reset,!use_pty',
            'agent ALL=(agent-sbx) NOPASSWD: /usr/local/libexec/abp/claude-sbx-launch 0',
            '',
        ].join('\n'))
    })

    it('recreates the socket directories at boot with their installed modes', () => {
        expect(tmpfilesConf()).toContain('d /run/abp 0750 root abp-session -')
        expect(tmpfilesConf()).toContain('d /run/abp-mcp 0710 agent agent-sbx -')
    })

    it('orders firewall before proxy, stack and daemon, and supervises the stack and daemon', () => {
        const units = systemdUnits({ happyPrefix: '/opt/abp/happy' })
        expect(Object.keys(units).sort()).toEqual(['abp-egress-proxy.service', 'abp-egress.service', 'abp-firewall.service', 'abp-happy-daemon.service', 'abp-stack.service'])
        expect(units['abp-profile-prune.timer']).toBeUndefined()
        expect(units['abp-firewall.service']).toMatch(/Type=oneshot[\s\S]*RemainAfterExit=yes/)
        expect(units['abp-firewall.service']).toMatch(/Before=.*abp-egress-proxy\.service.*abp-stack\.service.*abp-happy-daemon\.service/)
        expect(units['abp-stack.service']).toMatch(/Restart=always/)
        expect(units['abp-stack.service']).toMatch(/Requires=docker\.service abp-firewall\.service abp-egress\.service/)
        // -F: node itself holds the lock and receives SIGTERM, so it can fence, drain and stop the containers.
        expect(units['abp-stack.service']).toContain('ExecStart=/usr/bin/flock -n -F /run/abp-stack.lock /usr/local/sbin/abp-stack run')
        expect(units['abp-egress.service']).toMatch(/After=docker\.service/)
        expect(units['abp-egress.service']).toMatch(/PartOf=docker\.service/)
        expect(units['abp-egress.service']).toMatch(/Before=abp-stack\.service/)
        expect(units['abp-egress.service']).toContain('ExecStart=/usr/local/libexec/abp/abp-firewall apply-egress')
        const daemon = units['abp-happy-daemon.service']
        expect(daemon).toContain('User=agent')
        expect(daemon).toContain('ExecStart=/opt/abp/happy/bin/happy daemon start-sync')
        expect(daemon).toContain('ExecStop=/opt/abp/happy/bin/happy daemon stop')
        expect(daemon).toContain('EnvironmentFile=/etc/abp/happy-daemon.env')
        expect(daemon).toMatch(/Requires=abp-firewall\.service/)
        // Sessions outlive a daemon restart (key rotation, upgrade) as they do outside systemd.
        expect(daemon).toContain('KillMode=process')
        // sudo must work for the sandbox launcher.
        expect(daemon).not.toContain('NoNewPrivileges=yes')
        const proxy = units['abp-egress-proxy.service']
        expect(proxy).toContain('User=abp-proxy')
        expect(proxy).toContain('ExecStart=/usr/bin/node /opt/abp/happy/lib/node_modules/@buzzni/happy-cli/dist/sandbox/egressProxyMain.mjs')
        expect(proxy).toContain('NoNewPrivileges=yes')
    })

    it('points the daemon at the broker socket, token file and loopback Runtime without any secret', () => {
        const env = daemonEnv(base())
        expect(env).toContain('HAPPY_BROWSER_TASK_RUNTIME_URL=http://127.0.0.1:38700')
        expect(env).toContain('HAPPY_BROWSER_TASK_BROKER_SOCKET=/run/abp/broker.sock')
        expect(env).toContain('HAPPY_BROWSER_TASK_DAEMON_TOKEN_FILE=/var/lib/abp/daemon-token')
        expect(env).toContain('HAPPY_BROWSER_TASK_PROFILE_ID=main')
        expect(env).not.toMatch(/SECRET|GRANT_FILE|TOKEN=/)
    })

    it('roots the daemon\'s machine file RPCs at the agent workspace link, the path the server uses', () => {
        // Studio and the Desktop address projects and chats as /home/agent/workspace/... (a link to
        // /work/agent-workspace). Rooted at the home, a project-scoped read refused the link below the root;
        // rooted at /work, every RPC on a link path was refused. The link itself as the root admits both checks.
        expect(daemonEnv(base()).split('\n')).toContain(`HAPPY_WORKSPACE_ROOT=${PATHS.agentWorkspaceLink}`)
        expect(PATHS.agentWorkspaceLink).toBe('/home/agent/workspace')
    })

    it("points the daemon at its server's Aplus MCP config, which automation runs and connectors need", () => {
        // Without it, every server automation run failed before spawning (GRANT_EXCHANGE_FAILED).
        expect(daemonEnv({ ...base(), serverUrl: 'https://dev-studio.example' }).split('\n'))
            .toContain('HAPPY_APLUS_MCP_CONFIG_URL=https://dev-studio.example/api/me/mcp-config')
        expect(daemonEnv(base()).split('\n')).toContain('HAPPY_APLUS_MCP_CONFIG_URL=https://saycode.ai/api/me/mcp-config')
    })

    it('gives every daemon session an enabled sandbox config bounded to /work (mandatory machine)', () => {
        const line = daemonEnv(base()).split('\n').find((entry: string) => entry.startsWith('HAPPY_PROJECT_SANDBOX_CONFIG='))!
        const value = line.slice('HAPPY_PROJECT_SANDBOX_CONFIG='.length)
        expect(value.startsWith("'") && value.endsWith("'")).toBe(true)
        expect(JSON.parse(value.slice(1, -1))).toMatchObject({ enabled: true, workspaceRoot: '/work', sessionIsolation: 'workspace', extraWritePaths: [] })
    })

    it('generates a browser-only environment and stack without the dedicated daemon or sandbox policy', () => {
        const options = mergeInstallOptions(undefined, {
            hostMode: 'browser-only', daemonUser: 'walter', machineId: 'machine-1', workspaceId: 'ws-1',
            profiles: [{ profileId: 'main', principalId: 'user-1' }], issuers: [{ kid: 'k1', publicKeyPem: pem() }], sites: SITES,
        })
        const env = daemonEnv(options).split('\n').filter(Boolean)
        expect(env).toEqual(expect.arrayContaining([
            'HAPPY_BROWSER_TASK_RUNTIME_URL=http://127.0.0.1:38700',
            'HAPPY_BROWSER_TASK_BROKER_SOCKET=/run/abp/broker.sock',
            'HAPPY_BROWSER_TASK_DAEMON_TOKEN_FILE=/var/lib/abp/daemon-token',
            'HAPPY_BROWSER_TASK_TENANCY=dedicated',
            'HAPPY_BROWSER_TASK_PROFILE_ID=main',
            'HAPPY_BROWSER_TASK_HOST_MODE=browser-only',
        ]))
        expect(env.some((line) => line.startsWith('HAPPY_PROJECT_SANDBOX_CONFIG'))).toBe(false)
        const units = systemdUnits({ hostMode: 'browser-only', install: options })
        expect(Object.keys(units).sort()).toEqual(['abp-egress.service', 'abp-firewall.service', 'abp-stack.service'])
        expect(units['abp-firewall.service']).toContain('Before=network-pre.target abp-stack.service')
    })

    it('uses only the ABP-FENCE jump for browser-only owner firewall files', () => {
        expect(firewallRulesFile(4, 1001, 1002, { hostMode: 'browser-only' })).toBe('-A OUTPUT -j ABP-FENCE\n')
        expect(firewallRulesFile(6, 1001, 1002, { hostMode: 'browser-only' })).toBe('# abp: no-ipv6-owner-rules\n')
        expect(tmpfilesConf({ hostMode: 'browser-only', daemonUser: 'walter' })).not.toContain('/run/abp-mcp')
    })
})

describe('shared machine networks', () => {
    const shared = (profiles: Array<[string, number]>, extra: Record<string, unknown> = {}) => ({
        ...mergeInstallOptions(undefined, { tenancyMode: 'shared', machineId: 'machine-1', workspaceId: 'ws-1', issuers: [{ kid: 'k1', publicKeyPem: pem() }], sites: SITES, browserDns: ['10.0.0.2'] }),
        profiles: profiles.map(([principalId, networkSlot]) => ({ profileId: sharedProfileId(principalId), principalId, assignmentId: String(networkSlot).repeat(32), networkSlot })),
        ...extra,
    })

    it('puts the Runtime on a network of its own and each profile on the /24 of its slot, so removing one moves no other', () => {
        const layout = stackLayout(shared([['user-1', 2], ['user-2', 0]]))
        expect(layout.runtime).toMatchObject({ network: 'abp-runtime-net', ip: '10.249.255.2' })
        expect(layout.runtimeNetwork).toEqual({ network: 'abp-runtime-net', subnet: '10.249.255.0/24', gateway: '10.249.255.1', bridge: 'br-abp-rt' })
        const [one, two] = layout.browsers
        expect(one).toMatchObject({ profileId: sharedProfileId('user-1'), network: 'abp-net-s2', bridge: 'br-abp-s2', subnet: '10.249.242.0/24', browserIp: '10.249.242.2', runtimeIp: '10.249.242.3',
            container: `abp-browser-${sharedProfileId('user-1')}`, volume: profileVolumeName(sharedProfileId('user-1'), 'user-1') })
        expect(two).toMatchObject({ network: 'abp-net-s0', subnet: '10.249.240.0/24' })
        expect(layout.runtime.attach).toEqual([{ network: 'abp-net-s2', ip: '10.249.242.3' }, { network: 'abp-net-s0', ip: '10.249.240.3' }])
        expect(stackLayout(shared([['user-2', 0]])).browsers[0]).toEqual(two)
        expect(runtimeCreateArgs(layout, 'sha256:' + 'a'.repeat(64))).toEqual(expect.arrayContaining(['--network=abp-runtime-net', '--ip=10.249.255.2']))
    })

    it('runs with no profile at all', () => {
        const layout = stackLayout(shared([]))
        expect(layout.browsers).toEqual([])
        expect(layout.runtime.attach).toEqual([])
    })

    it('writes egress rules for all 8 slots at install, so adding or removing a profile leaves the firewall as it is', () => {
        const none = shared([])
        const two = shared([['user-1', 2], ['user-2', 0]])
        expect(egressRules(stackLayout(two), two)).toEqual(egressRules(stackLayout(none), none))
        const chain = egressRules(stackLayout(none), none)[4].chains['ABP-EGRESS']
        for (let slot = 0; slot < 8; slot++) {
            expect(chain).toContain(`-s 10.249.${240 + slot}.3/32 -d 10.249.${240 + slot}.2/32 -j RETURN`)
            expect(chain).toContain(`-s 10.249.${240 + slot}.2/32 -j RETURN`)
        }
        // Nothing lets the Runtime's own network out: the chain ends in REJECT.
        expect(chain.some((rule: string) => rule.includes('10.249.255.'))).toBe(false)
        expect(chain.at(-1)).toBe('-j REJECT')
    })

    it('tells the daemon it runs on a shared machine, with no fixed profile (sessions use their user\'s)', () => {
        const env = daemonEnv(shared([['user-1', 0]])).split('\n')
        expect(env).toContain('HAPPY_BROWSER_TASK_TENANCY=shared')
        expect(env.some((line: string) => line.startsWith('HAPPY_BROWSER_TASK_PROFILE_ID='))).toBe(false)
        expect(daemonEnv(base()).split('\n')).toContain('HAPPY_BROWSER_TASK_TENANCY=dedicated')
    })

    it("carries removed users' tombstones into runtime.json", () => {
        const install = shared([['user-1', 0]], { profileTombstones: [{ principalId: 'user-2', removedAtMs: 5 }] })
        const config = runtimeConfig(install, { sessionGid: 1, daemonTokenSha256: 'b'.repeat(64) })
        expect(config.profileTombstones).toEqual([{ principalId: 'user-2', removedAtMs: 5 }])
        expect(parseRuntimeConfig(config).profileTombstones.get('user-2' as never)).toBe(5)
        expect(config.profiles).toEqual([{ profileId: sharedProfileId('user-1'), principalId: 'user-1', assignmentId: '0'.repeat(32) }])
    })
})

describe('browser networks and egress firewall', () => {
    it('lets a test-only allow list through before the private deny, and nothing else', () => {
        const plain = egressRules(stackLayout(mergeInstallOptions(base(), {})), mergeInstallOptions(base(), {}))[4].chains['ABP-EGRESS']
        expect(plain.some((rule: string) => rule.includes('-d 10.20.30.40/32 -j RETURN'))).toBe(false)
        const withTest = mergeInstallOptions(base(), { testAllowCidrs: ['10.20.30.40/32'] })
        const chain = egressRules(stackLayout(withTest), withTest)[4].chains['ABP-EGRESS']
        const allow = chain.findIndex((rule: string) => rule.endsWith('-d 10.20.30.40/32 -j RETURN'))
        const deny = chain.findIndex((rule: string) => rule.includes('--match-set abp-deny4 dst -j REJECT'))
        expect(allow).toBeGreaterThanOrEqual(0)
        expect(allow).toBeLessThan(deny)
        // The fixture's replies to the browser come back through the same bridge chain.
        const browser = stackLayout(withTest).browsers[0].browserIp
        expect(chain).toContain(`-s 10.20.30.40/32 -d ${browser}/32 -m conntrack --ctstate ESTABLISHED --ctdir REPLY -j RETURN`)
        expect(() => mergeInstallOptions(base(), { testAllowCidrs: ['0.0.0.0/0'] })).toThrow(/testAllowCidrs/)
    })

    // The generators support several profiles; the installer allows only main in release 1, so build the options directly.
    const install = {
        ...mergeInstallOptions(base(), { denyCidrs: ['203.0.114.0/24'], browserDns: ['10.0.0.2'] }),
        profiles: [{ profileId: 'main', principalId: 'u1' }, { profileId: 'ops', principalId: 'u2' }],
    }
    const layout = stackLayout(install)

    it('gives every profile a fixed bridge name and fixed addresses from the pool', () => {
        expect(layout.browsers.map((b: any) => [b.bridge, b.subnet, b.gateway, b.browserIp, b.runtimeIp])).toEqual([
            [expect.stringMatching(/^br-abp-[0-9a-f]{8}$/), '10.249.240.0/24', '10.249.240.1', '10.249.240.2', '10.249.240.3'],
            [expect.stringMatching(/^br-abp-[0-9a-f]{8}$/), '10.249.241.0/24', '10.249.241.1', '10.249.241.2', '10.249.241.3'],
        ])
        expect(layout.browsers[0].bridge).toHaveLength(15)
        expect(stackLayout(install).browsers[0].bridge).toBe(layout.browsers[0].bridge)
        expect(networkCreateArgs(layout.browsers[0])).toEqual(['network', 'create', '--driver=bridge', '--label=ai.saycode.abp=stack',
            '--subnet=10.249.240.0/24', '--gateway=10.249.240.1', `--opt=com.docker.network.bridge.name=${layout.browsers[0].bridge}`, 'abp-net-main'])
        const image = 'sha256:' + '2'.repeat(64)
        expect(browserCreateArgs(layout, layout.browsers[1], image)).toContain('--ip=10.249.241.2')
        expect(runtimeCreateArgs(layout, 'sha256:' + '1'.repeat(64))).toContain('--ip=10.249.240.3')
        expect(layout.runtime.attach).toEqual([{ network: 'abp-net-ops', ip: '10.249.241.3' }])
    })

    it('denies browsers private, special, metadata and deployment ranges but lets the Runtime reach them and DNS through', () => {
        const rules = egressRules(layout, install)
        const deny = rules[4].sets['abp-deny4']
        for (const cidr of ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '100.64.0.0/10', '127.0.0.0/8', '224.0.0.0/3', '203.0.114.0/24']) expect(deny).toContain(cidr)
        expect(rules[4].jumps).toEqual([['DOCKER-USER', '-i br-abp+ -j ABP-EGRESS'], ['INPUT', '-i br-abp+ -j ABP-INPUT']])
        const chain = rules[4].chains['ABP-EGRESS']
        const at = (rule: string) => chain.indexOf(rule)
        const main = layout.browsers[0]
        expect(at(`-s ${main.runtimeIp}/32 -d ${main.browserIp}/32 -j RETURN`)).toBeGreaterThanOrEqual(0)
        const reply = at(`-s ${main.browserIp}/32 -d ${main.runtimeIp}/32 -m conntrack --ctstate ESTABLISHED --ctdir REPLY -j RETURN`)
        const dns = at(`-s ${main.browserIp}/32 -d 10.0.0.2/32 -p udp -m udp --dport 53 -j RETURN`)
        const denied = at(`-s ${main.browserIp}/32 -m set --match-set abp-deny4 dst -j REJECT`)
        const allowed = at(`-s ${main.browserIp}/32 -j RETURN`)
        expect(reply).toBeGreaterThanOrEqual(0)
        expect(dns).toBeGreaterThan(reply)
        expect(chain).toContain(`-s ${main.browserIp}/32 -d 10.0.0.2/32 -p tcp -m tcp --dport 53 -j RETURN`)
        expect(denied).toBeGreaterThan(dns)
        expect(allowed).toBeGreaterThan(denied)
        // The Runtime, and anything else on a browser bridge, may not leave it.
        expect(chain.at(-1)).toBe('-j REJECT')
        expect(chain).not.toContain(`-s ${main.runtimeIp}/32 -j RETURN`)
        expect(rules[4].chains['ABP-INPUT']).toEqual(['-m conntrack --ctstate RELATED,ESTABLISHED -j RETURN', '-j REJECT'])
    })

    it('writes a /32 deny entry as the bare host, the form ipset save reports (check-egress compares them)', () => {
        const hosts = stackLayout({ ...install, denyCidrs: ['203.0.114.7/32'] })
        const deny = egressRules(hosts, { ...install, denyCidrs: ['203.0.114.7/32'] })[4].sets['abp-deny4']
        expect(deny).toContain('203.0.114.7')
        expect(deny).not.toContain('203.0.114.7/32')
    })

    it('rejects all IPv6 from browser bridges (they have no IPv6 addresses to use)', () => {
        const rules = egressRules(layout, install)
        expect(rules[6].jumps).toEqual([['FORWARD', '-i br-abp+ -j ABP-EGRESS'], ['INPUT', '-i br-abp+ -j ABP-INPUT']])
        expect(rules[6].chains).toEqual({ 'ABP-EGRESS': ['-j REJECT'], 'ABP-INPUT': ['-j REJECT'] })
    })

    it('writes line files abp-firewall applies (sets, chains, jumps)', () => {
        const text = egressRulesFile(egressRules(layout, install)[4])
        expect(text).toMatch(/^set abp-deny4 10\.0\.0\.0\/8$/m)
        expect(text).toMatch(/^chain ABP-EGRESS -j REJECT$/m)
        expect(text).toMatch(/^jump DOCKER-USER -i br-abp\+ -j ABP-EGRESS$/m)
    })

    it('adds the admission fence jump right after the S1 owner rules, and a fence rule for the Runtime port', () => {
        const lines = firewallRulesFile(4, 1001, 1002).trim().split('\n')
        expect(lines.slice(0, -1)).toEqual(firewallRules(4, 1001, 1002))
        expect(lines.at(-1)).toBe('-A OUTPUT -j ABP-FENCE')
        expect(fenceRule(38700)).toEqual(['-p', 'tcp', '-m', 'tcp', '--dport', '38700', '-j', 'REJECT', '--reject-with', 'tcp-reset'])
    })
})

describe('Chromium seccomp profile', () => {
    const baseProfile = JSON.parse(readFileSync(join(here, 'seccomp/moby-default.json'), 'utf8'))

    it('is Docker\'s default profile plus only the namespace calls the Chromium sandbox needs, with mount/UTS/IPC/cgroup namespaces still denied', () => {
        const profile = chromiumSeccompProfile(baseProfile)
        expect(profile.defaultAction).toBe(baseProfile.defaultAction)
        expect(profile.syscalls.slice(0, baseProfile.syscalls.length)).toEqual(baseProfile.syscalls)
        const added = profile.syscalls.slice(baseProfile.syscalls.length)
        // CLONE_NEWNS | CLONE_NEWCGROUP | CLONE_NEWUTS | CLONE_NEWIPC must be clear; USER/PID/NET may be set.
        const forbidden = 0x00020000 | 0x02000000 | 0x04000000 | 0x08000000
        expect(added).toEqual([
            { names: ['chroot'], action: 'SCMP_ACT_ALLOW', comment: expect.any(String) },
            { names: ['clone'], action: 'SCMP_ACT_ALLOW', args: [{ index: 0, value: forbidden, valueTwo: 0, op: 'SCMP_CMP_MASKED_EQ' }], excludes: { arches: ['s390', 's390x'] }, comment: expect.any(String) },
            { names: ['clone'], action: 'SCMP_ACT_ALLOW', args: [{ index: 1, value: forbidden, valueTwo: 0, op: 'SCMP_CMP_MASKED_EQ' }], includes: { arches: ['s390', 's390x'] }, comment: expect.any(String) },
            { names: ['unshare'], action: 'SCMP_ACT_ALLOW', args: [{ index: 0, value: forbidden, valueTwo: 0, op: 'SCMP_CMP_MASKED_EQ' }], comment: expect.any(String) },
        ])
        expect(JSON.stringify(added)).not.toContain('setns')
    })

    it('refuses a base that is not a default-deny profile', () => {
        expect(() => chromiumSeccompProfile({ ...baseProfile, defaultAction: 'SCMP_ACT_ALLOW' })).toThrow()
    })
})

describe('stack containers', () => {
    const layout = stackLayout({ ...base(), profiles: [{ profileId: 'main', principalId: 'u1' }, { profileId: 'ops', principalId: 'u2' }] })
    const IMAGE_R = 'sha256:' + '1'.repeat(64)
    const IMAGE_B = 'sha256:' + '2'.repeat(64)

    it('gives each profile its own network shared only with the Runtime', () => {
        expect(layout.networks).toEqual(['abp-net-main', 'abp-net-ops'])
        const main = browserCreateArgs(layout, layout.browsers[0], IMAGE_B)
        expect(main).toContain('--network=abp-net-main')
        expect(main.join(' ')).not.toContain('abp-net-ops')
        expect(layout.runtime.network).toBe('abp-net-main')
    })

    it('publishes only the Runtime API on 127.0.0.1:38700 and runs it with the S2 production privileges', () => {
        const args = runtimeCreateArgs(layout, IMAGE_R)
        expect(args.filter((arg: string) => arg.startsWith('--publish'))).toEqual(['--publish=127.0.0.1:38700:38700'])
        for (const flag of ['--user=0:0', '--cap-drop=ALL', '--cap-add=SETUID', '--cap-add=SETGID', '--security-opt=no-new-privileges', '--read-only', '--restart=no']) expect(args).toContain(flag)
        expect(args).toContain('--mount=type=bind,source=/etc/abp/runtime.json,target=/etc/abp/runtime.json,readonly')
        expect(args).toContain('--mount=type=bind,source=/run/abp,target=/run/abp')
        expect(args).toContain('--mount=type=volume,source=abp-state,target=/var/lib/abp')
        expect(args).toContain('--env=ABP_VNC_PASSWORD_FILE=/run/secrets/abp/vnc-password')
        const profiles = JSON.parse(args.find((arg: string) => arg.startsWith('--env=ABP_PROFILES='))!.slice('--env=ABP_PROFILES='.length))
        expect(profiles).toEqual([
            { profileId: 'main', cdpHttpUrl: 'http://browser-main:9223', instanceUrl: 'http://browser-main:9224/instance', vncAddress: 'browser-main:5900' },
            { profileId: 'ops', cdpHttpUrl: 'http://browser-ops:9223', instanceUrl: 'http://browser-ops:9224/instance', vncAddress: 'browser-ops:5900' },
        ])
        expect(args.at(-1)).toBe(IMAGE_R)
    })

    it('runs browsers unpublished, sandboxed by Chromium under the shipped seccomp profile, with the profile volume kept', () => {
        const args = browserCreateArgs(layout, layout.browsers[1], IMAGE_B)
        expect(args.some((arg: string) => arg.startsWith('--publish') || arg === '-p')).toBe(false)
        for (const flag of ['--cap-drop=ALL', '--security-opt=no-new-privileges', `--security-opt=seccomp=${PATHS.seccompProfile}`, '--read-only', '--user=10871:10871']) expect(args).toContain(flag)
        expect(args).toContain(`--mount=type=volume,source=${profileVolumeName('ops', layout.browsers[1].principalId)},target=/home/browser/profile`)
        expect(args).toContain('--network-alias=browser-ops')
        expect(args).toContain('--env=ABP_CDP_HOST=browser-ops:9223')
        expect(args.join(' ')).not.toMatch(/no-sandbox|seccomp=unconfined|--privileged|ABP_VNC_PASSWORD=/)
        expect(args.at(-1)).toBe(IMAGE_B)
    })

    it('refuses an image reference that is not a content digest', () => {
        expect(() => runtimeCreateArgs(layout, 'abp-runtime:latest')).toThrow()
        expect(() => browserCreateArgs(layout, layout.browsers[0], 'abp-browser:latest')).toThrow()
    })
})

describe('per-user profile volumes', () => {
    it('names the volume after the profile and a hash of its owner, never the owner itself', () => {
        const name = profileVolumeName('main', 'user-1')
        expect(name).toMatch(/^abp-profile-main-[0-9a-f]{16}$/)
        expect(name).not.toContain('user-1')
        expect(profileVolumeName('main', 'user-1')).toBe(name)
        expect(profileVolumeName('main', 'user-2')).not.toBe(name)
    })

    it('labels a profile volume so pruning can tell it from the journal', () => {
        expect(profileVolumeLabels('main', 'user-1')).toEqual([
            'ai.saycode.abp=stack', 'ai.saycode.abp.role=profile', 'ai.saycode.abp.profile=main',
            `ai.saycode.abp.principal=${profileVolumeName('main', 'user-1').slice('abp-profile-main-'.length)}`,
        ])
    })

    it("mounts only the current owner's volume", () => {
        const install = mergeInstallOptions(undefined, { machineId: 'm', workspaceId: 'w', profiles: [{ profileId: 'main', principalId: 'user-9' }],
            issuers: [{ kid: 'k1', publicKeyPem: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString() }] })
        const plan = stackLayout(install)
        expect(plan.browsers[0].volume).toBe(profileVolumeName('main', 'user-9'))
        expect(plan.volumes).toEqual(['abp-state', profileVolumeName('main', 'user-9')])
    })

    it('removes all legacy automatic profile-retention settings', () => {
        const base = { machineId: 'm', workspaceId: 'w', profiles: [{ profileId: 'main', principalId: 'u' }],
            issuers: [{ kid: 'k1', publicKeyPem: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString() }] }
        expect(mergeInstallOptions(undefined, base).profileRetentionDays).toBeUndefined()
        expect(mergeInstallOptions(undefined, { ...base, profileRetentionDays: 0 }).profileRetentionDays).toBeUndefined()
        expect(mergeInstallOptions(undefined, { ...base, profileRetentionDays: -1 }).profileRetentionDays).toBeUndefined()
    })
})


describe('assignment config upgrade', () => {
    it('migrates schema 1 once and preserves the generation across installer reruns', () => {
        const old = { ...base(), schemaVersion: 1, profiles: [{ profileId: 'main', principalId: 'user-1' }] }
        const upgraded = mergeInstallOptions(old, {})
        expect(upgraded.schemaVersion).toBe(2)
        expect(upgraded.profiles[0].assignmentId).toMatch(/^[0-9a-f]{32}$/)
        expect(mergeInstallOptions(upgraded, { profiles: old.profiles }).profiles).toEqual(upgraded.profiles)
        expect(mergeInstallOptions(upgraded, { profiles: [{ profileId: 'main', principalId: 'user-2' }] }).profiles[0].assignmentId).not.toBe(upgraded.profiles[0].assignmentId)
    })
})

// Saydo specs/agent-browser-one-click-install I4/I6: the Studio install script hands abp-install one settings file and the
// agent's Happy credentials, so the install finishes in one pass without an interactive login.
describe('unattended install inputs', () => {
    const tmp = () => mkdtempSync(join(tmpdir(), 'abp-unattended-'))

    it('reads the install options from one --config file, in the shape install.json keeps', () => {
        const dir = tmp()
        const config = { serverUrl: 'https://dev-studio.example', tenancyMode: 'shared', sharedPageView: false, workspaceId: 'ws-1', machineId: 'auto',
            profiles: [{ profileId: 'main', principalId: 'user-1' }], issuers: [{ kid: 'k1', publicKeyPem: pem() }], sites: SITES }
        writeFileSync(join(dir, 'config.json'), JSON.stringify(config))
        expect(parseOptionFlags(['--config', join(dir, 'config.json')])).toEqual(config)
        // A flag after the file wins over the file.
        expect(parseOptionFlags(['--config', join(dir, 'config.json'), '--workspace-id', 'ws-2']).workspaceId).toBe('ws-2')
    })

    it('refuses an unknown or test-only key in --config rather than ignoring it', () => {
        const dir = tmp()
        writeFileSync(join(dir, 'typo.json'), JSON.stringify({ serverURL: 'https://x.example' }))
        expect(() => parseOptionFlags(['--config', join(dir, 'typo.json')])).toThrow(/--config: unknown key serverURL/)
        writeFileSync(join(dir, 'test.json'), JSON.stringify({ testAllowCidrs: ['10.0.0.0/24'] }))
        expect(() => parseOptionFlags(['--config', join(dir, 'test.json')])).toThrow(/--config: unknown key testAllowCidrs/)
        writeFileSync(join(dir, 'array.json'), '[]')
        expect(() => parseOptionFlags(['--config', join(dir, 'array.json')])).toThrow(/--config/)
    })

    it('accepts the machine registration claim response as agent credentials', () => {
        const secret = Buffer.alloc(32, 7).toString('base64')
        expect(agentCredentials({ token: 'tok', secret, machineId: 'machine-9', serverUrl: 'https://dev-studio.example' }))
            .toEqual({ accessKey: { token: 'tok', secret }, machineId: 'machine-9' })
        for (const bad of [{}, { token: 'tok' }, { token: 'tok', secret: 'not base64!' }, { token: '', secret }, { token: 'tok', secret, machineId: 3 }]) {
            expect(() => agentCredentials(bad), JSON.stringify(bad)).toThrow(/agent credentials/)
        }
    })

    it('registers the agent with the credential machine id, refusing to replace another registration', () => {
        const options = mergeInstallOptions(base(), { serverUrl: 'https://dev-studio.example' })
        const credentials = { accessKey: { token: 't', secret: 's' }, machineId: 'machine-9' }
        expect(happySettings(undefined, options, credentials)).toEqual({ serverUrl: 'https://dev-studio.example', webappUrl: 'https://dev-studio.example', machineId: 'machine-9' })
        expect(happySettings({ serverUrl: 'https://dev-studio.example', machineId: 'machine-9' }, options, credentials)).toMatchObject({ machineId: 'machine-9' })
        expect(() => happySettings({ serverUrl: 'https://dev-studio.example', machineId: 'other' }, options, credentials)).toThrow(/already registered as other/)
    })
})
