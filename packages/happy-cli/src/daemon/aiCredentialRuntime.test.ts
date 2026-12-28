import { mkdtemp, readFile as readTestFile, rm as removeTestDirectory, writeFile as writeTestFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import type { spawn } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { delimiter, join } from 'node:path'
import { homedir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AiCredentialRuntimeError,
  CLAUDE_SWAP_VERSION,
  claudeSwapPython,
  CODEX_OWNER_MANAGED_REFRESH_TOKEN,
  createAiCredentialRuntime,
  runAiCredentialCommand,
  selectLeastRemainingCodexAccounts,
  syncDirectoryForDurability,
  timeAiCredentialCommand,
  type AiCredentialCommandResult,
  type AiCredentialRuntimeDependencies,
} from './aiCredentialRuntime'
import { swapRosterPath } from './setupTokenRoster'
import { withUvToolBinOnPath } from './uvToolBin'
import { applyAppliedAiAuthSourceEnv, buildManagedSessionSpawnEnvironment, buildSpawnRequestEnvironment, captureSaycodeAgentEnvironment, readOrgEndpointResumeSelection, verifyAiAuthSelection } from './sessionEnv'
import { createSetupTokenAssignmentRecipient, sealJsonToRecipient } from './setupTokenAssignmentWire'

describe('timeAiCredentialCommand', () => {
  it('logs each helper duration with word-shaped subcommands only', async () => {
    const lines: string[] = []
    let clock = 1_000
    const run = timeAiCredentialCommand(async () => { clock += 2_400; return 'done' }, () => clock, line => lines.push(line))

    await expect(run('cswap', ['import', 'C:\\Users\\me\\AppData\\Local\\Temp\\slot.json', '--force'])).resolves.toBe('done')
    await run('cswap', ['switch', '3', '--force', '--json'])

    expect(lines).toEqual([
      '[timing] ai-credential-command cswap import ok 2400ms',
      '[timing] ai-credential-command cswap switch ok 2400ms',
    ])
  })

  it('still logs the duration when the helper fails', async () => {
    const lines: string[] = []
    const run = timeAiCredentialCommand(async () => { throw new Error('boom') }, () => 5, line => lines.push(line))

    await expect(run('cswap', ['list', '--json'])).rejects.toThrow('boom')
    expect(lines).toEqual(['[timing] ai-credential-command cswap list --json failed 0ms'])
  })
})

describe('syncDirectoryForDurability', () => {
  it('skips directory fsync on Windows, where it fails with EPERM and would refuse every setup-token spawn', async () => {
    // A missing path proves nothing is opened: opening it would reject with ENOENT.
    await expect(syncDirectoryForDurability(join(tmpdir(), 'happy-missing-dir-fsync-probe'), 'win32')).resolves.toBeUndefined()
  })
  it('syncs a real directory on the current platform', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'happy-dir-fsync-'))
    try { await expect(syncDirectoryForDurability(directory)).resolves.toBeUndefined() }
    finally { await removeTestDirectory(directory, { recursive: true, force: true }) }
  })
})

const configuredClaudeList = JSON.stringify({
  schemaVersion: 1,
  activeAccountNumber: 1,
  accounts: [{ number: 1, email: 'owner@example.com', active: true }],
})

function claudeOauthPayload(
  accounts: Array<{ email: string; organizationUuid?: string; organizationName?: string }>,
): string {
  return JSON.stringify({
    version: 1,
    encrypted: false,
    activeAccountNumber: 1,
    accounts: accounts.map((account, index) => ({
      number: index + 1,
      email: account.email,
      organizationUuid: account.organizationUuid ?? '',
      organizationName: account.organizationName ?? '',
      credentials: { claudeAiOauth: { accessToken: `oauth-${index + 1}` } },
      config: { oauthAccount: { emailAddress: account.email } },
    })),
  })
}

function codexMultiAuthBundle() {
  return {
    version: 1,
    kind: 'codex-multi-auth',
    packageVersion: '2.16.0',
    accounts: {
      version: 3,
      activeIndex: 0,
      accounts: [
        { accountId: 'account-a', email: 'alpha@example.com', refreshToken: 'refresh-a', accessToken: 'access-a', addedAt: 1, lastUsed: 1 },
        { accountId: 'account-b', email: 'beta@example.com', refreshToken: 'refresh-b', accessToken: 'access-b', addedAt: 2, lastUsed: 2 },
        { accountId: 'account-c', email: 'gamma@example.com', refreshToken: 'refresh-c', accessToken: 'access-c', addedAt: 3, lastUsed: 3 },
      ],
    },
    settings: { version: 1, pluginConfig: {} },
  }
}

function setup(
  overrides: Partial<AiCredentialRuntimeDependencies> & { now?: () => number } = {},
) {
  const calls: Array<{ command: string; args: string[] }> = []
  const files = new Map<string, string>()
  files.set('/global/node_modules/codex-multi-auth/package.json', JSON.stringify({ version: '2.16.0' }))
  const execFile = vi.fn(async (
    command: string,
    args: string[],
    _options?: {
      maxOutputBytes?: number
      timeoutMs?: number
      acceptNonZeroExit?: boolean
      environment?: NodeJS.ProcessEnv
    },
  ): Promise<AiCredentialCommandResult> => {
    calls.push({ command, args })
    if (command === 'cswap' && args[0] === 'export') {
      return { stdout: '{"version":1,"encrypted":false,"accounts":[{}]}', stderr: '' }
    }
    if (command === 'cswap' && args[0] === '--version') {
      return { stdout: 'claude-swap 0.27.0b1', stderr: '' }
    }
    if (command === 'cswap' && args[0] === 'list') {
      return {
        stdout: configuredClaudeList,
        stderr: '',
      }
    }
    if (command === 'codex-multi-auth' && args[0] === '--version') {
      return { stdout: '2.16.0\n', stderr: '' }
    }
    if (command === 'claude' && args[0] === '--print') {
      return { stdout: JSON.stringify({ result: 'CLAUDE_AUTH_OK' }), stderr: '' }
    }
    if (command === 'npm' && args[0] === 'root') {
      return { stdout: '/global/node_modules\n', stderr: '' }
    }
    return { stdout: '', stderr: '' }
  })
  const supervisor = {
    enable: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    status: vi.fn(() => ({ state: 'running' as const, lastErrorKind: null })),
  }
  const writeFile = vi.fn(async (path: string, content: string) => { files.set(path, content) })
  const runtime = createAiCredentialRuntime({
    homeDir: '/home/operator',
    now: () => 0,
    env: {},
    execFile,
    readFile: vi.fn(async (path: string) => files.get(path) ?? Promise.reject(Object.assign(new Error('missing'), { code: 'ENOENT' }))),
    writeFile,
    readdir: vi.fn(async () => []),
    mkdir: vi.fn(async () => undefined),
    rename: vi.fn(async (from: string, to: string) => {
      const value = files.get(from)
      if (value === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      files.set(to, value)
      files.delete(from)
    }),
    chmod: vi.fn(async () => undefined),
    rm: vi.fn(async (path: string, options?: { recursive?: boolean }) => {
      for (const filePath of files.keys()) {
        if (filePath === path || (options?.recursive && filePath.startsWith(`${path}/`))) {
          files.delete(filePath)
        }
      }
    }),
    makeTempDir: vi.fn(async () => '/tmp/happy-ai-credential-fixed'),
    lockCredentialFile: (_path, work) => work(),
    supervisor,
    ...overrides,
  })
  return { runtime, calls, files, supervisor, writeFile, execFile }
}

describe('AI credential machine runtime', () => {
  it('captures a newer live Codex login instead of the stale pool credential, without running a provider request', async () => {
    const token = (exp: number) => `header.${Buffer.from(JSON.stringify({ sub: 'same-user', exp })).toString('base64url')}.signature`
    const current = codexMultiAuthBundle()
    current.accounts.accounts[0]!.accessToken = token(1)
    Object.assign(current.accounts, { activeIndex: 2, pinnedAccountIndex: 1, activeIndexByFamily: { codex: 2 } })
    Object.assign(current.accounts.accounts[0]!, { enabled: false, currentWorkspaceIndex: 2 })
    const live = { tokens: { account_id: 'account-a', access_token: token(9999999999), refresh_token: 'new-login-refresh', id_token: token(9999999999) } }
    const configured = setup()
    const poolPath = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
    const authPath = '/home/operator/.codex/auth.json'
    configured.files.set(poolPath, JSON.stringify(current.accounts))
    configured.files.set(authPath, JSON.stringify(live))

    const captured = JSON.parse((await configured.runtime.capture({ provider: 'codex' })).payload)

    expect(captured.accounts.accounts[0]).toMatchObject({ accountId: 'account-a', accessToken: live.tokens.access_token, refreshToken: 'new-login-refresh' })
    expect(captured.accounts.accounts.slice(1)).toEqual(current.accounts.accounts.slice(1))
    expect(captured.accounts).toMatchObject({ activeIndex: 2, pinnedAccountIndex: 1, activeIndexByFamily: { codex: 2 } })
    expect(captured.accounts.accounts[0]).toMatchObject({ enabled: false, currentWorkspaceIndex: 2 })
    expect(configured.files.get(poolPath)).toBe(JSON.stringify(current.accounts))
    expect(configured.files.get(authPath)).toBe(JSON.stringify(live))
    expect(configured.calls.some(call => call.command === 'codex')).toBe(false)
    expect(captured.recoveryAuth).toBeUndefined()
  })

  it.each([
    { name: 'a newer pool login', storedExp: 9999999999, liveExp: 9999999998, accountId: 'account-a', subject: 'same-user' },
    { name: 'an equally fresh pool login', storedExp: 9999999999, liveExp: 9999999999, accountId: 'account-a', subject: 'same-user' },
    { name: 'an expired live login', storedExp: 1, liveExp: 2, accountId: 'account-a', subject: 'same-user' },
    { name: 'another workspace of the same user', storedExp: 1, liveExp: 9999999999, accountId: 'other-workspace', subject: 'same-user' },
    { name: 'another user on the same workspace', storedExp: 1, liveExp: 9999999999, accountId: 'account-a', subject: 'other-user' },
  ])('preserves the Codex capture for $name', async ({ storedExp, liveExp, accountId, subject }) => {
    const token = (sub: string, exp: number) => `header.${Buffer.from(JSON.stringify({ sub, exp })).toString('base64url')}.signature`
    const current = codexMultiAuthBundle()
    current.accounts.accounts[0]!.accessToken = token('same-user', storedExp)
    const configured = setup({ now: () => 10000 })
    configured.files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(current.accounts))
    configured.files.set('/home/operator/.codex/auth.json', JSON.stringify({ tokens: { account_id: accountId, access_token: token(subject, liveExp), refresh_token: 'different-refresh' } }))

    expect(JSON.parse((await configured.runtime.capture({ provider: 'codex' })).payload)).toEqual(current)
    expect(configured.writeFile).not.toHaveBeenCalled()
  })

  it.each(['auth.json', 'multi-auth/openai-codex-accounts.json'])('refuses a newer live Codex snapshot when %s changes during capture', async changedFile => {
    const token = (exp: number) => `header.${Buffer.from(JSON.stringify({ sub: 'same-user', exp })).toString('base64url')}.signature`
    const current = codexMultiAuthBundle()
    current.accounts.accounts[0]!.accessToken = token(1)
    let reads = 0
    const configured = setup({ readFile: vi.fn(async path => {
      const raw = configured.files.get(path)
      if (path === `/home/operator/.codex/${changedFile}` && ++reads === 2) return `${raw} `
      if (raw === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      return raw
    }) })
    configured.files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(current.accounts))
    configured.files.set('/home/operator/.codex/auth.json', JSON.stringify({ tokens: { account_id: 'account-a', access_token: token(9999999999), refresh_token: 'new-login-refresh' } }))

    await expect(configured.runtime.capture({ provider: 'codex' })).rejects.toMatchObject({ kind: 'AI_CREDENTIAL_LOST_RACE' })
    expect(configured.writeFile).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'truncated', raw: '{"tokens":{"account_id":"acc' },
    { name: 'non-object', raw: 'null' },
    { name: 'unreadable', error: 'EACCES' },
  ])('keeps the Codex pool capture when the live auth.json is $name', async ({ raw, error }) => {
    const current = codexMultiAuthBundle()
    const authPath = '/home/operator/.codex/auth.json'
    const warn = vi.fn()
    const configured = setup({ warn, readFile: vi.fn(async path => {
      if (path === authPath && error) throw Object.assign(new Error('/private/path fixture-secret'), { code: error })
      const value = configured.files.get(path)
      if (value === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      return value
    }) })
    configured.files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(current.accounts))
    if (raw !== undefined) configured.files.set(authPath, raw)

    expect(JSON.parse((await configured.runtime.capture({ provider: 'codex' })).payload)).toEqual(current)
    expect(configured.writeFile).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('could not read auth.json'))
    expect(warn.mock.calls.flat().join(' ')).not.toContain('fixture-secret')
  })

  it('keeps every Codex refresh token on the owner machine when capturing a refresh-owner bundle', async () => {
    const current = codexMultiAuthBundle()
    const configured = setup()
    configured.files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(current.accounts))

    const { payload } = await configured.runtime.capture({ provider: 'codex', refreshOwner: true })

    const captured = JSON.parse(payload)
    expect(captured.accounts.accounts.map((account: { refreshToken: string }) => account.refreshToken))
      .toEqual([CODEX_OWNER_MANAGED_REFRESH_TOKEN, CODEX_OWNER_MANAGED_REFRESH_TOKEN, CODEX_OWNER_MANAGED_REFRESH_TOKEN])
    expect(captured.accounts.accounts.map((account: { accessToken: string }) => account.accessToken)).toEqual(['access-a', 'access-b', 'access-c'])
    for (const secret of ['refresh-a', 'refresh-b', 'refresh-c']) expect(payload).not.toContain(secret)
    expect(configured.files.get('/home/operator/.codex/multi-auth/openai-codex-accounts.json')).toBe(JSON.stringify(current.accounts))
  })

  describe('owner refresh of a refresh-owner Codex bundle', () => {
    const DAY = 86_400_000
    const NOW = 1_800_000_000_000
    const jwt = (expMs: number) => `header.${Buffer.from(JSON.stringify({ sub: 'user', exp: Math.floor(expMs / 1000) })).toString('base64url')}.signature`
    const poolPath = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
    const livePath = '/home/operator/.codex/auth.json'
    const tempHome = '/tmp/happy-ai-credential-fixed'

    function owner({ rotates = true, failsAfterRotating = false }: { rotates?: boolean; failsAfterRotating?: boolean } = {}) {
      const configured = setup({ now: () => NOW })
      const pool = codexMultiAuthBundle().accounts
      Object.assign(pool.accounts[0]!, { accessToken: jwt(NOW + DAY), expiresAt: NOW + DAY })
      Object.assign(pool.accounts[1]!, { accessToken: jwt(NOW + 9 * DAY), expiresAt: NOW + 9 * DAY })
      Object.assign(pool.accounts[2]!, { accessToken: jwt(NOW + DAY), expiresAt: NOW + DAY, refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN })
      configured.files.set(poolPath, JSON.stringify(pool))
      const homes: string[] = []
      const original = configured.execFile.getMockImplementation()!
      configured.execFile.mockImplementation(async (command, args, options) => {
        if (command === process.execPath && args[0] === '-e') {
          const home = options!.environment!.CODEX_HOME!
          homes.push(home)
          const auth = JSON.parse(configured.files.get(`${home}/auth.json`)!)
          if (rotates) {
            auth.tokens = { ...auth.tokens, refresh_token: `rotated-${auth.tokens.account_id}`, access_token: jwt(NOW + 10 * DAY) }
            configured.files.set(`${home}/auth.json`, JSON.stringify(auth))
          }
          if (failsAfterRotating) throw new AiCredentialRuntimeError('COMMAND_TIMEOUT')
          return { stdout: '', stderr: '' }
        }
        return original(command, args, options)
      })
      return { ...configured, pool, homes }
    }

    it('rotates only an expiring owned account through Codex in a temporary home and keeps the refresh token on this machine', async () => {
      const { runtime, files, homes } = owner()

      const result = await runtime.refreshCodexOwner({ provider: 'codex', thresholdMs: 3 * DAY })

      expect(homes).toEqual([tempHome])
      const pool = JSON.parse(files.get(poolPath)!)
      expect(pool.accounts[0]).toMatchObject({ accountId: 'account-a', refreshToken: 'rotated-account-a', accessToken: jwt(NOW + 10 * DAY), expiresAt: Math.floor((NOW + 10 * DAY) / 1000) * 1000 })
      expect(pool.accounts[1].refreshToken).toBe('refresh-b')
      expect(result).toMatchObject({ provider: 'codex', refreshedAccountIds: ['account-a'], failedAccounts: [] })
      const delivered = JSON.parse(result.payload)
      expect(delivered.accounts.accounts[0]).toMatchObject({ accessToken: jwt(NOW + 10 * DAY), refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN })
      expect(result.payload).not.toContain('rotated-account-a')
      expect([...files.keys()].some(path => path.startsWith(`${tempHome}/`))).toBe(false)
    })

    it('rotates the active account in the live Codex home so running sessions read the new login', async () => {
      const { runtime, files, homes, pool } = owner()
      files.set(livePath, JSON.stringify({ auth_mode: 'chatgpt', tokens: { account_id: 'account-a', access_token: pool.accounts[0]!.accessToken, refresh_token: 'refresh-a', id_token: 'id' } }))

      await runtime.refreshCodexOwner({ provider: 'codex', thresholdMs: 3 * DAY })

      expect(homes).toEqual(['/home/operator/.codex'])
      expect(JSON.parse(files.get(livePath)!).tokens.refresh_token).toBe('rotated-account-a')
      expect(JSON.parse(files.get(poolPath)!).accounts[0].refreshToken).toBe('rotated-account-a')
    })

    it.each([
      { name: 'another account', accountId: 'account-b', sub: 'user' },
      { name: 'another user of the same workspace', accountId: 'account-a', sub: 'other-user' },
    ])('does not store the login of $name when the live Codex home switches during the refresh', async ({ accountId, sub }) => {
      const { runtime, files, pool, execFile } = owner()
      const other = `header.${Buffer.from(JSON.stringify({ sub, exp: Math.floor((NOW + 10 * DAY) / 1000) })).toString('base64url')}.signature`
      files.set(livePath, JSON.stringify({ auth_mode: 'chatgpt', tokens: { account_id: 'account-a', access_token: pool.accounts[0]!.accessToken, refresh_token: 'refresh-a', id_token: 'id' } }))
      const driver = execFile.getMockImplementation()!
      execFile.mockImplementation(async (command, args, options) => {
        if (command === process.execPath && args[0] === '-e') {
          files.set(livePath, JSON.stringify({ auth_mode: 'chatgpt', tokens: { account_id: accountId, access_token: other, refresh_token: 'other-login', id_token: 'id' } }))
          return { stdout: '', stderr: '' }
        }
        return driver(command, args, options)
      })

      const result = await runtime.refreshCodexOwner({ provider: 'codex', thresholdMs: 3 * DAY })

      expect(JSON.parse(files.get(poolPath)!).accounts[0]).toMatchObject({ accountId: 'account-a', refreshToken: 'refresh-a', accessToken: pool.accounts[0]!.accessToken })
      expect(result).toMatchObject({ refreshedAccountIds: [], failedAccounts: [{ accountId: 'account-a', errorKind: 'CODEX_OWNER_REFRESH_RACED' }] })
    })

    it('keeps a login Codex already rotated even when the driver then fails', async () => {
      const { runtime, files } = owner({ failsAfterRotating: true })

      const result = await runtime.refreshCodexOwner({ provider: 'codex', thresholdMs: 3 * DAY })

      expect(JSON.parse(files.get(poolPath)!).accounts[0].refreshToken).toBe('rotated-account-a')
      expect(result).toMatchObject({ refreshedAccountIds: ['account-a'], failedAccounts: [] })
    })

    it('reports the driver failure when the login did not rotate', async () => {
      const { runtime, files } = owner({ rotates: false, failsAfterRotating: true })
      const before = files.get(poolPath)

      const result = await runtime.refreshCodexOwner({ provider: 'codex', thresholdMs: 3 * DAY })

      expect(result).toMatchObject({ refreshedAccountIds: [], failedAccounts: [{ accountId: 'account-a', errorKind: 'COMMAND_TIMEOUT' }] })
      expect(files.get(poolPath)).toBe(before)
    })

    it('reports an answered refresh that did not rotate the login and leaves the pool unchanged', async () => {
      const { runtime, files } = owner({ rotates: false })
      const before = files.get(poolPath)

      const result = await runtime.refreshCodexOwner({ provider: 'codex', thresholdMs: 3 * DAY })

      expect(result).toMatchObject({ refreshedAccountIds: [], failedAccounts: [{ accountId: 'account-a', errorKind: 'CODEX_OWNER_REFRESH_NOT_ROTATED' }] })
      expect(files.get(poolPath)).toBe(before)
    })

    it('first adopts a newer live login into the pool so a later switch cannot restore the stale copy', async () => {
      const { runtime, files, homes } = owner()
      files.set(livePath, JSON.stringify({ auth_mode: 'chatgpt', tokens: { account_id: 'account-a', access_token: jwt(NOW + 9 * DAY), refresh_token: 'live-newer', id_token: 'id' } }))

      const result = await runtime.refreshCodexOwner({ provider: 'codex', thresholdMs: 3 * DAY })

      expect(homes).toEqual([])
      expect(JSON.parse(files.get(poolPath)!).accounts[0]).toMatchObject({ refreshToken: 'live-newer', accessToken: jwt(NOW + 9 * DAY) })
      expect(result.refreshedAccountIds).toEqual([])
    })
  })

  it('advertises refresh-owner Codex capture', async () => {
    expect(await setup().runtime.capabilities('m')).toMatchObject({ codexRefreshOwnerVersion: 1 })
  })

  it('captures the working live Codex login into a recovery snapshot without changing the source files', async () => {
    const current = codexMultiAuthBundle()
    const token = (sub: string) => `header.${Buffer.from(JSON.stringify({ sub, exp: 9999999999 })).toString('base64url')}.signature`
    current.accounts.accounts[0]!.accessToken = token('same-user')
    const live = { tokens: { account_id: 'workspace-live', access_token: token('same-user'), refresh_token: 'latest-refresh', id_token: token('same-user') }, last_refresh: '2026-10-12T00:00:00Z' }
    const configured = setup({ execFile: vi.fn(async (command, args) => {
      if (command === 'codex') return { stdout: '{"type":"item.completed","item":{"type":"agent_message","text":"SHARED_AI_OK"}}\n{"type":"turn.completed"}', stderr: '', exitCode: 0 }
      return { stdout: command === 'npm' ? '/global/node_modules' : '2.16.0', stderr: '' }
    }) })
    configured.files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(current.accounts))
    configured.files.set('/home/operator/.codex/auth.json', JSON.stringify(live))
    const result = await configured.runtime.capture({ provider: 'codex', codexRecovery: true })
    const captured = JSON.parse(result.payload)
    expect(captured.accounts.accounts[0]).toMatchObject({ accountId: 'workspace-live', refreshToken: 'latest-refresh' })
    expect(captured.recoveryAuth.tokens).toEqual(live.tokens)
    expect(configured.files.get('/home/operator/.codex/auth.json')).toBe(JSON.stringify(live))
    expect(configured.files.get('/home/operator/.codex/multi-auth/openai-codex-accounts.json')).toBe(JSON.stringify(current.accounts))
  })

  it('repairs Codex pool, live auth and rotation settings before verifying through Happy, preserving unrelated accounts', async () => {
    const source = codexMultiAuthBundle()
    const recoveryAuth = { tokens: { account_id: 'account-a', access_token: 'latest-access', refresh_token: 'latest-refresh', id_token: 'id-token' } }
    source.accounts.accounts[0] = { ...source.accounts.accounts[0]!, accessToken: 'latest-access', refreshToken: 'latest-refresh' }
    const probeCodex = vi.fn(async () => ({ ok: true as const, model: 'gpt-6.1-sol' as const, attempts: 1 }))
    const configured = setup({ probeCodex })
    const local = codexMultiAuthBundle().accounts
    local.accounts.push({ accountId: 'personal', email: 'personal@example.com', accessToken: 'personal-access', refreshToken: 'personal-refresh', addedAt: 1, lastUsed: 1 })
    configured.files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(local))
    const result = await configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...source, recoveryAuth }) })
    expect(result).toMatchObject({ provider: 'codex', configured: true, verification: { accounts: [{ account: 1, ok: true, model: 'gpt-6.1-sol' }] }, runtime: { transport: 'happy-app-server', attempts: 1 } })
    expect(JSON.parse(configured.files.get('/home/operator/.codex/auth.json')!).tokens).toEqual(recoveryAuth.tokens)
    const pool = JSON.parse(configured.files.get('/home/operator/.codex/multi-auth/openai-codex-accounts.json')!)
    expect(pool.accounts[pool.activeIndex]).toMatchObject({ accessToken: 'latest-access', refreshToken: 'latest-refresh' })
    expect(pool.accounts.find((account: { accountId: string }) => account.accountId === 'personal')).toEqual(local.accounts[3])
    expect(JSON.parse(configured.files.get('/home/operator/.codex/multi-auth/settings.json')!).pluginConfig.codexRuntimeRotationProxy).toBe(true)
    expect(probeCodex).toHaveBeenCalledOnce()
  })

  it('recovers an initialization timeout only after an isolated SQLite Happy response, preserving original databases', async () => {
    const source = codexMultiAuthBundle()
    const recoveryAuth = { tokens: { account_id: 'account-a', access_token: 'access-a', refresh_token: 'refresh-a', id_token: 'id-a' } }
    const probeCodex = vi.fn().mockResolvedValueOnce({ ok: false, errorKind: 'CODEX_INITIALIZE_TIMEOUT', attempts: 2 })
      .mockResolvedValueOnce({ ok: true, model: 'gpt-6.1-sol', attempts: 1 })
    const configured = setup({ probeCodex })
    configured.files.set('/home/operator/.codex/state_5.sqlite', 'original database')
    const result = await configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...source, recoveryAuth }) })
    expect(result).toMatchObject({ configured: true, runtime: { stateRecovered: true } })
    expect(probeCodex).toHaveBeenNthCalledWith(2, expect.any(String), undefined,
      { CODEX_SQLITE_HOME: '/home/operator/.codex/happy-runtime-state/1' })
    expect(JSON.parse(configured.files.get('/home/operator/.codex/happy-runtime-state/current.json')!)).toEqual({ version: 1, generation: 1 })
    expect(configured.files.get('/home/operator/.codex/state_5.sqlite')).toBe('original database')
  })

  it('returns an authentication failure rather than configured success when the Happy response fails', async () => {
    const source = codexMultiAuthBundle()
    const recoveryAuth = { tokens: { account_id: 'account-a', access_token: 'access-a', refresh_token: 'refresh-a', id_token: 'id-a' } }
    const probeCodex = vi.fn(async () => ({ ok: false as const, errorKind: 'CODEX_AUTHENTICATION_FAILED', attempts: 1 }))
    const configured = setup({ probeCodex })
    const result = await configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...source, recoveryAuth }) })
    expect(result.configured).toBe(false)
    expect(result.verification.accounts[0]).toMatchObject({ ok: false, errorKind: 'CODEX_AUTHENTICATION_FAILED' })
    expect(JSON.stringify(result)).not.toContain('access-a')
    expect(JSON.stringify(result)).not.toContain('refresh-a')
    expect(probeCodex).toHaveBeenCalledOnce()
    expect(configured.files.has('/home/operator/.codex/happy-runtime-state/current.json')).toBe(false)
  })

  it.each([false, true])('does not commit isolated state without a verified response or over explicit SQLite configuration (%s)', async explicit => {
    const source = codexMultiAuthBundle()
    const recoveryAuth = { tokens: { account_id: 'account-a', access_token: 'access-a', refresh_token: 'refresh-a', id_token: 'id-a' } }
    const probeCodex = vi.fn().mockResolvedValue({ ok: false, errorKind: 'CODEX_INITIALIZE_TIMEOUT', attempts: 2 })
    const configured = setup({ probeCodex, env: explicit ? { CODEX_SQLITE_HOME: '/explicit/state' } : {} })
    const result = await configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...source, recoveryAuth }) })
    expect(result).toMatchObject({ configured: false, runtime: { stateRecovered: false } })
    expect(probeCodex).toHaveBeenCalledTimes(explicit ? 1 : 2)
    expect(configured.files.has('/home/operator/.codex/happy-runtime-state/current.json')).toBe(false)
  })

  it('does not retain recovered state when the active login changes during the isolated response', async () => {
    const source = codexMultiAuthBundle()
    const recoveryAuth = { tokens: { account_id: 'account-a', access_token: 'access-a', refresh_token: 'refresh-a', id_token: 'id-a' } }
    const probeCodex = vi.fn().mockResolvedValueOnce({ ok: false, errorKind: 'CODEX_INITIALIZE_TIMEOUT', attempts: 2 })
      .mockImplementationOnce(async () => {
        configured.files.set('/home/operator/.codex/auth.json', JSON.stringify({ tokens: { account_id: 'changed' } }))
        return { ok: true, model: 'gpt-6.1-sol', attempts: 1 }
      })
    const configured = setup({ probeCodex })
    configured.files.set('/home/operator/.codex/happy-runtime-state/1/test.sqlite', 'probe state')
    await expect(configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...source, recoveryAuth }) }))
      .rejects.toMatchObject({ kind: 'ACTIVE_ACCOUNT_CHANGED' })
    expect(configured.files.has('/home/operator/.codex/happy-runtime-state/current.json')).toBe(false)
    expect(configured.files.has('/home/operator/.codex/happy-runtime-state/1/test.sqlite')).toBe(false)
  })

  it('does not accept a Happy response after another login replaced the selected authentication', async () => {
    const source = codexMultiAuthBundle()
    const recoveryAuth = { tokens: { account_id: 'account-a', access_token: 'access-a', refresh_token: 'refresh-a', id_token: 'id-a' } }
    const configured = setup({ probeCodex: vi.fn(async () => {
      configured.files.set('/home/operator/.codex/auth.json', JSON.stringify({ tokens: { account_id: 'another-user', access_token: 'another-token' } }))
      return { ok: true as const, model: 'gpt-6.1-sol' as const, attempts: 1 }
    }) })
    await expect(configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...source, recoveryAuth }) }))
      .rejects.toMatchObject({ kind: 'ACTIVE_ACCOUNT_CHANGED' })
    expect(JSON.parse(configured.files.get('/home/operator/.codex/auth.json')!).tokens.account_id).toBe('another-user')
  })

  it('restores existing files and does not launch a probe when a Codex recovery write fails', async () => {
    const source = codexMultiAuthBundle()
    const recoveryAuth = { tokens: { account_id: 'account-a', access_token: 'access-a', refresh_token: 'refresh-a', id_token: 'id-a' } }
    const probeCodex = vi.fn()
    const configured = setup({ probeCodex })
    const paths = ['/home/operator/.codex/multi-auth/openai-codex-accounts.json', '/home/operator/.codex/multi-auth/settings.json', '/home/operator/.codex/auth.json']
    const contents = [JSON.stringify(source.accounts), JSON.stringify(source.settings), JSON.stringify({ tokens: { account_id: 'personal', access_token: 'personal' } })]
    paths.forEach((path, index) => configured.files.set(path, contents[index]!))
    const original = configured.writeFile.getMockImplementation()!
    configured.writeFile.mockImplementation(async (path, content) => {
      if (path === `${paths[2]}.happy-tmp`) throw new Error('disk write failure with private details')
      return original(path, content)
    })
    await expect(configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...source, recoveryAuth }) }))
      .rejects.toMatchObject({ kind: 'CODEX_MULTI_AUTH_APPLY_FAILED' })
    paths.forEach((path, index) => expect(configured.files.get(path)).toBe(contents[index]))
    expect(probeCodex).not.toHaveBeenCalled()
  })

  it('updates family indexes to the source active account while preserving personal accounts and settings', async () => {
    const source = codexMultiAuthBundle()
    source.accounts.activeIndex = 1
    const recoveryAuth = { tokens: { account_id: 'account-b', access_token: 'access-b', refresh_token: 'refresh-b', id_token: 'id-b' } }
    const configured = setup({ probeCodex: vi.fn(async () => ({ ok: true as const, model: 'gpt-6.1-sol' as const, attempts: 1 })) })
    configured.files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify({ ...source.accounts, activeIndex: 0, pinnedAccountIndex: 0, activeIndexByFamily: { codex: 0, gpt: 2 } }))
    configured.files.set('/home/operator/.codex/multi-auth/settings.json', JSON.stringify({ version: 1, pluginConfig: { userPreference: 'preserve' } }))
    await configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...source, recoveryAuth }) })
    const pool = JSON.parse(configured.files.get('/home/operator/.codex/multi-auth/openai-codex-accounts.json')!)
    expect(pool.activeIndex).toBe(1)
    expect(pool.activeIndexByFamily).toEqual({ codex: 1, gpt: 1 })
    expect(pool.pinnedAccountIndex).toBeUndefined()
    expect(JSON.parse(configured.files.get('/home/operator/.codex/multi-auth/settings.json')!).pluginConfig.userPreference).toBe('preserve')
  })

  it('rejects a mismatched recovery auth before any target file is changed', async () => {
    const configured = setup({ probeCodex: vi.fn() })
    await expect(configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...codexMultiAuthBundle(),
      recoveryAuth: { tokens: { account_id: 'account-a', access_token: 'wrong-access', refresh_token: 'refresh-a', id_token: 'id-a' } } }) }))
      .rejects.toMatchObject({ kind: 'CODEX_ACTIVE_CREDENTIAL_MISMATCH' })
    expect(configured.writeFile).not.toHaveBeenCalled()
  })

  it('replaces the same users stale workspace slot instead of leaving a second broken rotation candidate', async () => {
    const source = codexMultiAuthBundle()
    const token = `header.${Buffer.from(JSON.stringify({ sub: 'same-user' })).toString('base64url')}.signature`
    source.accounts.accounts[0] = { ...source.accounts.accounts[0]!, accountId: 'working-workspace', accessToken: token }
    const recoveryAuth = { tokens: { account_id: 'working-workspace', access_token: token, refresh_token: 'refresh-a', id_token: 'id-a' } }
    const configured = setup({ probeCodex: vi.fn(async () => ({ ok: true as const, model: 'gpt-6.1-sol' as const, attempts: 1 })) })
    const old = codexMultiAuthBundle().accounts
    old.accounts[0] = { ...old.accounts[0]!, accountId: 'old-workspace', accessToken: token }
    configured.files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(old))
    await configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...source, recoveryAuth }) })
    const pool = JSON.parse(configured.files.get('/home/operator/.codex/multi-auth/openai-codex-accounts.json')!)
    expect(pool.accounts).toHaveLength(3)
    expect(pool.activeIndex).toBe(0)
    expect(pool.accounts[0].accountId).toBe('working-workspace')
    expect(pool.accounts.some((account: { accountId: string }) => account.accountId === 'old-workspace')).toBe(false)
  })
  it.each([
    ['ok', 'usage-readable', 1, 1],
    ['relogin_required', 'relogin-required', 0, 2],
    [undefined, 'unknown', 0, 1],
  ] as const)('returns active status and per-account relogin counts for %s without changing credentials', async (usageStatus, activeAccountStatus, usableAccountCount, reloginRequiredAccountCount) => {
    const { runtime, execFile, calls, supervisor } = setup()
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => command === 'cswap' && args[0] === 'list'
      ? { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: 1, accounts: [
        { number: 1, email: 'shared@example.com', usageStatus },
        { number: 2, email: 'dead@example.com', usageStatus: 'relogin_required' },
      ] }), stderr: '' } : original(command, args, options))
    const result = await runtime.apply({ provider: 'claude', applyMode: 'merge', payload: claudeOauthPayload([{ email: 'shared@example.com' }, { email: 'dead@example.com' }]) })
    expect(result).toMatchObject({ activeAccountStatus, usableAccountCount, reloginRequiredAccountCount, accountCount: 2 })
    expect(await runtime.status({ provider: 'claude' })).toMatchObject({ activeAccountStatus, usableAccountCount, reloginRequiredAccountCount })
    expect(calls.some(call => call.command === 'cswap' && ['import', 'switch', 'remove', 'config'].includes(call.args[0]!))).toBe(false)
    expect(supervisor.enable).not.toHaveBeenCalled()
    expect(supervisor.stop).not.toHaveBeenCalled()
  })

  it.each([null, 1] as const)('does not claim disabled or unselected active credentials are usable (active=%s)', async activeAccountNumber => {
    const { runtime, execFile } = setup()
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => command === 'cswap' && args[0] === 'list'
      ? { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber, accounts: [
        { number: 1, email: 'disabled@example.com', usageStatus: 'ok', disabled: true },
        { number: 2, email: 'ready@example.com', usageStatus: 'ok' },
      ] }), stderr: '' } : original(command, args, options))
    expect(await runtime.status({ provider: 'claude' })).toMatchObject({ activeAccountStatus: activeAccountNumber === null ? 'not-selected' : 'disabled', usableAccountCount: 1, reloginRequiredAccountCount: 0 })
  })

  it.each(['claude', 'codex'] as const)('verifies only the active %s account without changing selection', async (provider) => {
    const { runtime, execFile, files, supervisor } = setup()
    const original = execFile.getMockImplementation()!
    const pool = codexMultiAuthBundle().accounts
    pool.activeIndex = 1
    files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(pool))
    const payload = claudeOauthPayload([{ email: 'inactive@example.com' }, { email: 'active@example.com' }])
    let probes = 0
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'cswap' && args[0] === 'list') return { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: 2,
        accounts: [{ number: 1, email: 'inactive@example.com' }, { number: 2, email: 'active@example.com', active: true }] }), stderr: '' }
      if (command === 'cswap' && args[0] === 'export') return { stdout: payload, stderr: '' }
      if (command === provider) {
        probes += 1
        const home = options?.environment?.HOME
        if (provider === 'claude') {
          expect(JSON.parse(files.get(`${home}/.claude/.credentials.json`)!).claudeAiOauth.accessToken).toBe('oauth-2')
          return { stdout: JSON.stringify({ type: 'result', is_error: false, result: 'SHARED_AI_OK' }), stderr: '', exitCode: 0 }
        }
        expect(JSON.parse(files.get(`${home}/.codex/auth.json`)!).tokens.account_id).toBe('account-b')
        return { stdout: JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'SHARED_AI_OK' } }) + '\n' + JSON.stringify({ type: 'turn.completed' }), stderr: '', exitCode: 0 }
      }
      return original(command, args, options)
    })
    const result = await runtime.verify({ provider, scope: 'active' } as never)
    expect(result).toMatchObject({ scope: 'active', activeAccountNumber: 2, accounts: [{ account: 1, ok: true }] })
    expect(probes).toBe(1)
    expect(execFile.mock.calls.some(([, args]) => ['import', 'switch', 'remove'].includes(args[0]!))).toBe(false)
    expect(supervisor.stop).not.toHaveBeenCalled()
    expect(supervisor.enable).not.toHaveBeenCalled()
  })

  it.each([null, 1])('does not report active verification success when selection is missing or changes to %s', async (after) => {
    const { runtime, execFile } = setup()
    const original = execFile.getMockImplementation()!
    let lists = 0
    let probes = 0
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'cswap' && args[0] === 'list') {
        lists += 1
        return { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: after === null ? null : lists === 1 ? 2 : after,
          accounts: [{ number: 1, email: 'inactive@example.com' }, { number: 2, email: 'active@example.com' }] }), stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'export') return { stdout: claudeOauthPayload([{ email: 'inactive@example.com' }, { email: 'active@example.com' }]), stderr: '' }
      if (command === 'claude') { probes += 1; return { stdout: JSON.stringify({ type: 'result', is_error: false, result: 'SHARED_AI_OK' }), stderr: '', exitCode: 0 } }
      return original(command, args, options)
    })
    await expect(runtime.verify({ provider: 'claude', scope: 'active' })).rejects.toMatchObject({
      kind: after === null ? 'ACTIVE_ACCOUNT_NOT_SELECTED' : 'ACTIVE_ACCOUNT_CHANGED',
    })
    expect(probes).toBe(after === null ? 0 : 1)
  })

  it.each([[7, false], [9, false], [7, true]] as const)('repairs matching shared or personal credentials while preserving selected slot %i and enabled rotation %s', async (active, rotating) => {
    const { runtime, files, calls, execFile, supervisor } = setup()
    supervisor.status.mockReturnValue({ state: rotating ? 'running' : 'stopped' as never, lastErrorKind: null })
    supervisor.stop.mockImplementation(async () => { supervisor.status.mockReturnValue({ state: 'stopped' as never, lastErrorKind: null }) })
    supervisor.enable.mockImplementation(async () => { supervisor.status.mockReturnValue({ state: 'running', lastErrorKind: null }) })
    const accounts = [
      { number: 7, email: 'shared@example.com', organizationUuid: 'shared-org', usageStatus: 'relogin_required' },
      { number: 9, email: 'personal@example.com', organizationUuid: 'private-org', usageStatus: 'ok' },
      { number: 10, email: 'disabled@example.com', organizationUuid: '', usageStatus: 'relogin_required', disabled: true },
    ]
    const payload = claudeOauthPayload([
      { email: 'shared@example.com', organizationUuid: 'shared-org' },
      { email: 'disabled@example.com' },
    ])
    let imported = false
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'cswap' && args[0] === 'list') return { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: active, accounts }), stderr: '' }
      if (command === 'claude') return { stdout: JSON.stringify({ type: 'result', is_error: false, result: 'SHARED_AI_OK' }), stderr: '', exitCode: 0 }
      if (command === 'cswap' && args[0] === 'export') return { stdout: payload, stderr: '' }
      if (command === 'cswap' && args[0] === 'import') {
        const envelope = JSON.parse(files.get(args[1]!)!)
        expect(envelope.accounts.map((a: { email: string }) => a.email)).toEqual(['shared@example.com'])
        expect(args).toContain('--force')
        accounts[0]!.usageStatus = 'ok'
        imported = true
        calls.push({ command, args })
        return { stdout: '', stderr: '' }
      }
      return original(command, args, options)
    })
    const result = await runtime.apply({ provider: 'claude', applyMode: 'repair', payload,
      provenance: { companyId: 'company-1', bundleId: 'bundle-1', bundleVersion: 2 } } as never)
    expect(imported).toBe(true)
    expect(result).toMatchObject({ applyMode: 'repair', verification: { accounts: [
      { account: 1, ok: true, model: 'haiku' }, { account: 2, ok: false, errorKind: 'ACCOUNT_DISABLED' },
    ] } })
    expect(accounts[1]).toMatchObject({ number: 9, usageStatus: 'ok' })
    expect(accounts[2]).toMatchObject({ number: 10, disabled: true })
    expect(calls.filter(c => c.args[0] === 'switch')).toEqual(active === 7
      ? [{ command: 'cswap', args: ['switch', '7', '--force', '--json'] }] : [])
    expect(supervisor.stop).toHaveBeenCalledTimes(rotating ? 1 : 0)
    expect(supervisor.enable).toHaveBeenCalledTimes(rotating ? 1 : 0)
    expect(result).toMatchObject({ rotation: { state: rotating ? 'running' : 'stopped' } })
    const provenance = JSON.parse(files.get('/home/operator/.happy/ai-credential-provenance.json')!)
    expect(provenance.claude.identities).toEqual([['shared@example.com', 'shared-org', '']])
  })

  it('does not repair the same email under a different organization', async () => {
    const { runtime, execFile } = setup()
    await expect(runtime.apply({ provider: 'claude', applyMode: 'repair',
      payload: claudeOauthPayload([{ email: 'owner@example.com', organizationUuid: 'another-org' }]),
      provenance: { companyId: 'company-1', bundleId: 'bundle-1', bundleVersion: 2 },
    })).rejects.toMatchObject({ kind: 'CLAUDE_APPLY_RELOGIN_REQUIRED' })
    expect(execFile.mock.calls.some(([command, args]) => command === 'claude' || args[0] === 'import' || args[0] === 'switch')).toBe(false)
  })

  it.each(['repair', 'merge'] as const)('rejects %s success if the imported credential fails its installed request and restores rotation', async applyMode => {
    const { runtime, execFile, supervisor, files } = setup()
    const payload = claudeOauthPayload([{ email: 'owner@example.com' }, { email: 'new@example.com' }])
    const original = execFile.getMockImplementation()!
    let requests = 0
    let imported = false
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'cswap' && args[0] === 'list') return { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: 1,
        accounts: [{ number: 1, email: 'owner@example.com', usageStatus: 'relogin_required' }] }), stderr: '' }
      if (command === 'claude') {
        requests += 1
        const isolated = JSON.parse(files.get(`${options?.environment?.HOME}/.claude/.credentials.json`)!)
        if (isolated.claudeAiOauth.accessToken === 'local-token') {
          requests -= 1
          return { stdout: '', stderr: '401 authentication_error', exitCode: 1 }
        }
        expect(isolated.claudeAiOauth.accessToken).toBe('oauth-1')
        expect(isolated.claudeAiOauth.refreshToken).toBeUndefined()
        return requests === 1 ? { stdout: JSON.stringify({ type: 'result', is_error: false, result: 'SHARED_AI_OK' }), stderr: '', exitCode: 0 }
          : { stdout: '', stderr: '401 authentication_error', exitCode: 1 }
      }
      if (command === 'cswap' && args[0] === 'export') return { stdout: imported ? payload : payload.replace('oauth-1', 'local-token'), stderr: '' }
      if (command === 'cswap' && args[0] === 'import') imported = true
      return original(command, args, options)
    })
    await expect(runtime.apply({ provider: 'claude', applyMode, payload,
      provenance: { companyId: 'company-1', bundleId: 'bundle-1', bundleVersion: 2 },
    })).rejects.toMatchObject({ kind: 'CLAUDE_APPLY_VERIFICATION_FAILED' })
    expect(requests).toBe(2)
    const imports = execFile.mock.calls.filter(([command, args]) => command === 'cswap' && args[0] === 'import')
    expect(imports).toHaveLength(1)
    expect(imports[0]![1]).toContain('--force')
    expect(supervisor.stop).toHaveBeenCalledTimes(1)
    expect(supervisor.enable).toHaveBeenCalledTimes(1)
    expect(JSON.parse(files.get('/home/operator/.happy/ai-credential-provenance.json')!).claude).toEqual({ state: 'applying', generation: 1 })
  })

  it.each(['healthy', 'disabled', 'selected', 'slot'] as const)('skips automatic repair and adds new identities if destination becomes %s during verification', async change => {
    const { runtime, execFile, supervisor, files } = setup()
    const original = execFile.getMockImplementation()!
    let probed = false
    let added = false
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'cswap' && args[0] === 'list') return { stdout: JSON.stringify({ schemaVersion: 1,
        activeAccountNumber: probed && change === 'selected' ? 2 : probed && change === 'slot' ? 3 : 1, accounts: [
          { number: probed && change === 'slot' ? 3 : 1, email: 'owner@example.com', usageStatus: probed && change === 'healthy' ? 'ok' : 'relogin_required', disabled: probed && change === 'disabled' },
          { number: 2, email: 'personal@example.com', usageStatus: 'ok' },
          ...(added ? [{ number: 4, email: 'new@example.com', usageStatus: 'ok' }] : []),
        ] }), stderr: '' }
      if (command === 'cswap' && args[0] === 'export') return { stdout: claudeOauthPayload([{ email: 'owner@example.com' }]).replace('oauth-1', 'local-token'), stderr: '' }
      if (command === 'claude') {
        const token = JSON.parse(files.get(`${options?.environment?.HOME}/.claude/.credentials.json`)!).claudeAiOauth.accessToken
        if (token === 'local-token') return { stdout: '', stderr: '401 authentication_error', exitCode: 1 }
        probed = true
        return { stdout: JSON.stringify({ type: 'result', is_error: false, result: 'SHARED_AI_OK' }), stderr: '', exitCode: 0 }
      }
      if (command === 'cswap' && args[0] === 'import') {
        expect(args).not.toContain('--force')
        expect(JSON.parse(files.get(args[1]!)!).accounts.map((a: { email: string }) => a.email)).toEqual(['new@example.com'])
        added = true
      }
      return original(command, args, options)
    })
    const result = await runtime.apply({ provider: 'claude', applyMode: 'merge', payload: claudeOauthPayload([{ email: 'owner@example.com' }, { email: 'new@example.com' }]),
      provenance: { companyId: 'company-1', bundleId: 'bundle-1', bundleVersion: 2 } })
    expect(result).toMatchObject({ repairedAccountCount: 0, credentialRepairFailedAccountCount: 1, accountCount: 3 })
    expect(probed).toBe(true)
    expect(added).toBe(true)
    expect(execFile.mock.calls.some(([, args]) => args.includes('--force') || args[0] === 'switch')).toBe(false)
    expect(JSON.parse(files.get('/home/operator/.happy/ai-credential-provenance.json')!).claude.identities).toEqual([['new@example.com', '', '']])
    expect(supervisor.stop).toHaveBeenCalledTimes(1)
    expect(supervisor.enable).toHaveBeenCalledTimes(1)
  })

  it('excludes disabled dead credentials from relogin counts on status and merge', async () => {
    const { runtime, execFile } = setup()
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => command === 'cswap' && args[0] === 'list'
      ? { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: 1, accounts: [
        { number: 1, email: 'owner@example.com', usageStatus: 'ok' },
        { number: 2, email: 'disabled@example.com', usageStatus: 'relogin_required', disabled: true },
      ] }), stderr: '' } : original(command, args, options))
    expect(await runtime.status({ provider: 'claude' })).toMatchObject({ reloginRequiredAccountCount: 0 })
    expect(await runtime.apply({ provider: 'claude', applyMode: 'merge', payload: claudeOauthPayload([{ email: 'disabled@example.com' }]) }))
      .toMatchObject({ reloginRequiredAccountCount: 0, credentialRepairFailedAccountCount: 0 })
    expect(execFile.mock.calls.some(([command, args]) => command === 'claude' || args[0] === 'import')).toBe(false)
  })

  it.each([
    ['429 rate limit private-provider-text', 'RATE_LIMITED'],
    ['401 authentication_error private-provider-text', 'AUTHENTICATION_FAILED'],
  ])('records a redacted repair rejection reason for %s without importing', async (stderr, errorKind) => {
    const warn = vi.fn()
    const { runtime, execFile } = setup({ warn })
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => command === 'claude'
      ? { stdout: '', stderr, exitCode: 1 }
      : original(command, args, options))
    await expect(runtime.apply({ provider: 'claude', applyMode: 'repair',
      payload: claudeOauthPayload([{ email: 'owner@example.com' }]),
      provenance: { companyId: 'company-1', bundleId: 'bundle-1', bundleVersion: 2 },
    })).rejects.toMatchObject({ kind: 'CLAUDE_APPLY_RELOGIN_REQUIRED' })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(errorKind))
    const diagnostic = warn.mock.calls.flat().join(' ')
    expect(diagnostic).not.toContain('owner@example.com')
    expect(diagnostic).not.toContain('oauth-1')
    expect(diagnostic).not.toContain('private-provider-text')
    expect(execFile.mock.calls.some(([, args]) => args[0] === 'import' || args[0] === 'switch')).toBe(false)
  })

  it('does not import rejected repair credentials or claim a newer bundle was applied', async () => {
    const { runtime, files, execFile } = setup()
    const prior = JSON.stringify({ version: 1, claude: { state: 'applied', generation: 1,
      companyId: 'company-1', bundleId: 'bundle-1', bundleVersion: 1, identities: [['shared@example.com', '', '']] } })
    files.set('/home/operator/.happy/ai-credential-apply-generations.json', JSON.stringify({ version: 1, generations: { claude: 1 } }))
    files.set('/home/operator/.happy/ai-credential-provenance.json', prior)
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => command === 'claude'
      ? { stdout: '', stderr: '401 authentication_error', exitCode: 1 }
      : command === 'cswap' && args[0] === 'list'
        ? { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: 1, accounts: [{ number: 1, email: 'shared@example.com', usageStatus: 'relogin_required' }] }), stderr: '' }
        : original(command, args, options))
    await expect(runtime.apply({ provider: 'claude', applyMode: 'repair',
      payload: claudeOauthPayload([{ email: 'shared@example.com' }]),
      provenance: { companyId: 'company-1', bundleId: 'bundle-1', bundleVersion: 2 } } as never)).rejects.toMatchObject({ kind: 'CLAUDE_APPLY_RELOGIN_REQUIRED' })
    expect(execFile.mock.calls.some(([, args]) => args[0] === 'import' || args[0] === 'switch')).toBe(false)
    expect(files.get('/home/operator/.happy/ai-credential-provenance.json')).toBe(prior)
  })

  it('verifies only requested local Claude identities without importing, switching or restarting rotation', async () => {
    const { runtime, execFile, supervisor, calls } = setup()
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => command === 'cswap' && args[0] === 'export'
      ? { stdout: claudeOauthPayload([{ email: 'shared@example.com' }]), stderr: '' }
      : command === 'claude' ? { stdout: JSON.stringify({ type: 'result', is_error: false, result: 'SHARED_AI_OK' }), stderr: '', exitCode: 0 }
      : original(command, args, options))
    const result = await runtime.verify({ provider: 'claude', accounts: [{ email: 'shared@example.com' }] })
    expect(result.accounts).toEqual([{ account: 1, ok: true, model: 'haiku' }])
    expect(supervisor.enable).not.toHaveBeenCalled()
    expect(supervisor.stop).not.toHaveBeenCalled()
    expect(calls.some(call => call.args[0] === 'import' || call.args[0] === 'switch')).toBe(false)
  })

  it('adds Claude accounts, retains personal active/disabled slots and attributes only new shared identities', async () => {
    const { runtime, files, calls, execFile, supervisor } = setup()
    let accounts: Array<Record<string, unknown>> = [
      { number: 7, email: 'personal@example.com', organizationUuid: '', active: true, usageStatus: 'ok' },
      { number: 9, email: 'disabled@example.com', organizationUuid: '', disabled: true, usageStatus: 'relogin_required' },
    ]
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'cswap' && args[0] === 'list') return { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: 7, accounts }), stderr: '' }
      if (command === 'cswap' && args[0] === 'import') {
        calls.push({ command, args })
        const payload = JSON.parse(files.get(args[1]!)!)
        expect(payload.accounts.map((account: { email: string }) => account.email)).toEqual(['shared@example.com'])
        accounts = [...accounts, { number: 10, email: 'shared@example.com', organizationUuid: '', usageStatus: 'ok' }]
        return { stdout: '', stderr: '' }
      }
      return original(command, args, options)
    })
    const input = { provider: 'claude' as const, applyMode: 'merge' as const,
      payload: claudeOauthPayload([{ email: 'shared@example.com' }, { email: 'disabled@example.com' }]),
      provenance: { companyId: 'company-1', bundleId: 'bundle-1', bundleVersion: 1 } }
    await runtime.apply(input)
    await runtime.apply(input)
    expect(accounts).toHaveLength(3)
    expect(accounts[1]).toMatchObject({ number: 9, disabled: true })
    expect(calls.filter(call => call.command === 'cswap' && call.args[0] === 'import')).toHaveLength(1)
    expect(calls.some(call => call.command === 'cswap' && ['remove', 'switch', 'config'].includes(call.args[0]!))).toBe(false)
    expect(supervisor.stop).not.toHaveBeenCalled()
    expect(supervisor.enable).not.toHaveBeenCalled()
    const provenance = JSON.parse(files.get('/home/operator/.happy/ai-credential-provenance.json')!)
    expect(provenance.claude.identities).toEqual([['shared@example.com', '', '']])
  })

  it.each([
    ['ok', 'ok', 7, false, false],
    ['auth', 'ok', 7, true, false],
    ['auth', 'ok', 9, true, false],
    ['network', 'ok', 7, false, false],
    ['quota', 'ok', 7, false, false],
    ['timeout', 'ok', 7, false, false],
    ['auth', 'auth', 7, false, false],
    ['auth', 'network', 7, false, false],
    ['auth', 'ok', null, true, false],
    ['changed', 'ok', 7, false, false],
    ['auth', 'ok', 7, true, true],
    ['auth', 'auth', 7, false, true],
  ] as const)('merge keeps or refreshes duplicate credentials for local %s / shared %s with active %i, refreshed %s and new account %s', async (localResult, sharedResult, active, refreshed, withNew) => {
    const { runtime, files, calls, execFile, supervisor } = setup()
    const incoming = JSON.parse(claudeOauthPayload([{ email: 'shared@example.com', organizationUuid: 'company-org' }, ...(withNew ? [{ email: 'new@example.com', organizationUuid: 'company-org' }] : [])]))
    let stored = { ...incoming.accounts[0], number: 7, credentials: { claudeAiOauth: { accessToken: 'local-token' } } }
    const accounts = [
      { number: 7, email: 'shared@example.com', organizationUuid: 'company-org', usageStatus: 'ok' },
      { number: 9, email: 'personal@example.com', organizationUuid: 'private-org', usageStatus: 'ok' },
    ]
    // Source metadata must not disable an enabled local slot or prevent its repair.
    incoming.accounts[0].disabled = true
    const probes: string[] = []
    let activeNumber: number | null = active
    let exports = 0
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'cswap' && args[0] === 'list') return { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: activeNumber, accounts }), stderr: '' }
      if (command === 'cswap' && args[0] === 'export') {
        exports += 1
        if (localResult === 'changed' && exports > 1) stored = { ...stored, credentials: { claudeAiOauth: { accessToken: 'rotated-local' } } }
        return { stdout: JSON.stringify({ version: 1, encrypted: false, accounts: [stored] }), stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'switch') activeNumber = Number(args[1])
      if (command === 'claude') {
        const token = JSON.parse(files.get(`${options?.environment?.HOME}/.claude/.credentials.json`)!).claudeAiOauth.accessToken
        probes.push(token)
        const result = token === 'local-token' ? localResult : sharedResult
        if (result === 'timeout') throw Object.assign(new Error('timeout'), { kind: 'COMMAND_TIMED_OUT' })
        return result === 'ok'
          ? { stdout: JSON.stringify({ type: 'result', is_error: false, result: 'SHARED_AI_OK' }), stderr: '', exitCode: 0 }
          : { stdout: '', stderr: result === 'auth' || result === 'changed' ? 'authentication_error 401' : result === 'quota' ? 'rate_limit 429' : 'network error ECONNRESET', exitCode: 1 }
      }
      if (command === 'cswap' && args[0] === 'import') {
        calls.push({ command, args })
        const imported = JSON.parse(files.get(args[1]!)!).accounts
        expect(imported).toHaveLength(1)
        if (imported[0].email === 'new@example.com') {
          expect(args).not.toContain('--force')
          expect(imported[0].credentials.claudeAiOauth.accessToken).toBe('oauth-2')
          accounts.push({ number: 10, email: 'new@example.com', organizationUuid: 'company-org', usageStatus: 'ok' })
          return { stdout: '', stderr: '' }
        }
        expect(imported[0].credentials.claudeAiOauth.accessToken).toBe('oauth-1')
        expect(args).toContain('--force')
        stored = { ...imported[0], number: 7 }
        return { stdout: '', stderr: '' }
      }
      return original(command, args, options)
    })
    const result = await runtime.apply({ provider: 'claude', applyMode: 'merge', payload: JSON.stringify(incoming),
      provenance: { companyId: 'company-1', bundleId: 'bundle-1', bundleVersion: 2 } })
    expect(result).toMatchObject({
      repairedAccountCount: refreshed ? 1 : 0,
      credentialRepairFailedAccountCount: !refreshed && (localResult === 'auth' || localResult === 'changed') ? 1 : 0,
    })
    expect(probes).toEqual(localResult === 'auth' || localResult === 'changed'
      ? refreshed ? ['local-token', 'oauth-1', 'oauth-1'] : ['local-token', 'oauth-1']
      : ['local-token'])
    expect(stored.credentials.claudeAiOauth.accessToken).toBe(localResult === 'changed' ? 'rotated-local' : refreshed ? 'oauth-1' : 'local-token')
    expect(calls.filter(call => call.command === 'cswap' && call.args[0] === 'import')).toHaveLength((refreshed ? 1 : 0) + (withNew ? 1 : 0))
    expect(calls.filter(call => call.command === 'cswap' && call.args[0] === 'switch')).toEqual(refreshed && (active === 7 || active === null)
      ? [{ command: 'cswap', args: ['switch', '7', '--force', '--json'] }] : [])
    if (refreshed) expect(stored.disabled).not.toBe(true)
    expect(accounts[1]).toMatchObject({ number: 9, organizationUuid: 'private-org', usageStatus: 'ok' })
    expect(activeNumber).toBe(active ?? 7)
    expect(supervisor.stop).toHaveBeenCalledTimes(refreshed ? 1 : 0)
    expect(supervisor.enable).toHaveBeenCalledTimes(refreshed ? 1 : 0)
    if (refreshed) expect(JSON.parse(files.get('/home/operator/.happy/ai-credential-provenance.json')!).claude.identities).toContainEqual(['shared@example.com', 'company-org', ''])
    if (withNew) expect(JSON.parse(files.get('/home/operator/.happy/ai-credential-provenance.json')!).claude.identities).toContainEqual(['new@example.com', 'company-org', ''])
  })

  function freshMachineAdding(added: Array<Record<string, unknown>>) {
    const setupResult = setup()
    const state: { active: number | null; accounts: Array<Record<string, unknown>> } = { active: null, accounts: [] }
    const original = setupResult.execFile.getMockImplementation()!
    setupResult.execFile.mockImplementation(async (command, args, options) => {
      if (command === 'cswap' && args[0] === 'list') return { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: state.active, accounts: state.accounts }), stderr: '' }
      if (command === 'cswap' && args[0] === 'import') state.accounts = added
      if (command === 'cswap' && args[0] === 'switch') state.active = Number(args[1])
      return original(command, args, options)
    })
    const input = { provider: 'claude' as const, applyMode: 'merge' as const,
      payload: claudeOauthPayload(added.map(account => ({ email: String(account.email) }))),
      provenance: { companyId: 'company-1', bundleId: 'bundle-1', bundleVersion: 2 } }
    return { ...setupResult, state, input }
  }

  it('activates a usable shared Claude account on a machine that had none, instead of reporting success without one', async () => {
    // A fresh Windows PC (2026-10-02): seven shared accounts were added, none became active, so Claude Code stayed
    // signed out ("사용 가능한 agent가 없습니다") while the deploy reported configured: true.
    const { runtime, calls, supervisor, state, input } = freshMachineAdding([
      { number: 1, email: 'expired@example.com', organizationUuid: '', usageStatus: 'relogin_required' },
      { number: 2, email: 'shared@example.com', organizationUuid: '', usageStatus: 'ok' },
    ])
    expect(await runtime.apply(input)).toMatchObject({ configured: true })
    expect(state.active).toBe(2)
    expect(calls.filter(call => call.command === 'cswap' && call.args[0] === 'switch').map(call => call.args.slice(0, 2))).toEqual([['switch', '2']])
    expect(supervisor.enable).not.toHaveBeenCalled()
  })

  it('fails an additive Claude apply that leaves a machine without an active account because every account needs re-login', async () => {
    const { runtime, calls, files, state, input } = freshMachineAdding([
      { number: 1, email: 'expired@example.com', organizationUuid: '', usageStatus: 'relogin_required' },
    ])
    await expect(runtime.apply(input)).rejects.toMatchObject({ kind: 'CLAUDE_APPLY_RELOGIN_REQUIRED' })
    expect(state.active).toBeNull()
    expect(calls.some(call => call.command === 'cswap' && call.args[0] === 'switch')).toBe(false)
    // The imported slots stay on the machine, so they stay attributed to the organization (a later merge sees them as existing).
    expect(JSON.parse(files.get('/home/operator/.happy/ai-credential-provenance.json')!).claude.identities).toEqual([['expired@example.com', '', '']])
  })

  it('keeps the imported shared Claude slots attributed when the switch to one of them does not take', async () => {
    const { runtime, execFile, files, state, input } = freshMachineAdding([
      { number: 2, email: 'shared@example.com', organizationUuid: '', usageStatus: 'ok' },
    ])
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => command === 'cswap' && args[0] === 'switch'
      ? { stdout: '', stderr: '' } // the switch reports nothing and leaves no active account
      : original(command, args, options))
    await expect(runtime.apply(input)).rejects.toMatchObject({ kind: 'CLAUDE_APPLY_VERIFICATION_FAILED' })
    expect(state.active).toBeNull()
    expect(JSON.parse(files.get('/home/operator/.happy/ai-credential-provenance.json')!).claude.identities).toEqual([['shared@example.com', '', '']])
  })

  it('rolls back both Codex files if an additive write fails without touching live auth', async () => {
    const { runtime, files, writeFile } = setup()
    const path = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
    const settings = '/home/operator/.codex/multi-auth/settings.json'
    const existing = JSON.stringify(codexMultiAuthBundle().accounts)
    files.set(path, existing)
    files.set(settings, 'original-settings')
    files.set('/home/operator/.codex/auth.json', JSON.stringify({ tokens: { account_id: 'account-a', access_token: 'live-access', refresh_token: 'live-refresh' } }))
    // Invalid prior state is rejected before any writes, rather than reset.
    await expect(runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()), applyMode: 'merge' })).rejects.toThrow()
    expect(files.get(path)).toBe(existing)
    const validSettings = JSON.stringify({ version: 1, pluginConfig: {} })
    files.set(settings, validSettings)
    const originalWrite = writeFile.getMockImplementation()!
    writeFile.mockImplementation(async (target, content) => {
      if (target === `${settings}.happy-tmp`) throw new Error('disk full')
      await originalWrite(target, content)
    })
    await expect(runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()), applyMode: 'merge' })).rejects.toThrow('CODEX_MULTI_AUTH_APPLY_FAILED')
    expect(files.get(path)).toBe(existing)
    expect(files.get(settings)).toBe(validSettings)
    expect(files.get('/home/operator/.codex/auth.json')).toBe(JSON.stringify({ tokens: { account_id: 'account-a', access_token: 'live-access', refresh_token: 'live-refresh' } }))
  })

  it('merges shared Codex accounts without changing personal credentials, indexes, pin or settings', async () => {
    const { runtime, files, calls } = setup()
    const root = '/home/operator/.codex/multi-auth'
    const personal = { ...codexMultiAuthBundle().accounts.accounts[0], accountId: 'personal', email: 'me@example.com', enabled: false }
    const existing = { version: 3, accounts: [personal], activeIndex: 0, pinnedAccountIndex: 0, activeIndexByFamily: { codex: 0 } }
    const settings = { version: 1, pluginConfig: { custom: true } }
    files.set(`${root}/openai-codex-accounts.json`, JSON.stringify(existing))
    files.set(`${root}/settings.json`, JSON.stringify(settings))
    files.set('/home/operator/.codex/auth.json', JSON.stringify({ tokens: { account_id: personal.accountId, access_token: 'personal-access', refresh_token: personal.refreshToken } }))
    const input = { provider: 'codex' as const, payload: JSON.stringify(codexMultiAuthBundle()), applyMode: 'merge' as const }
    await runtime.apply(input)
    await runtime.apply(input)
    const pool = JSON.parse(files.get(`${root}/openai-codex-accounts.json`)!)
    expect(pool.accounts).toHaveLength(4)
    expect(pool.accounts[0]).toEqual(personal)
    expect(pool).toMatchObject({ activeIndex: 0, pinnedAccountIndex: 0, activeIndexByFamily: { codex: 0 } })
    expect(JSON.parse(files.get(`${root}/settings.json`)!)).toEqual(settings)
    expect(files.get('/home/operator/.codex/auth.json')).toBe(JSON.stringify({ tokens: { account_id: personal.accountId, access_token: 'personal-access', refresh_token: personal.refreshToken } }))
    expect(calls.some(call => call.command === 'codex-multi-auth' && ['forecast', 'check', 'switch'].includes(call.args[0]!))).toBe(false)
  })

  it('replaces a copied Codex refresh token with the owner-managed placeholder and keeps other accounts', async () => {
    const { runtime, files } = setup()
    const path = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
    const local = codexMultiAuthBundle().accounts
    Object.assign(local.accounts[0]!, { accessToken: 'copied-access', refreshToken: 'copied-owner-refresh', expiresAt: 100 })
    files.set(path, JSON.stringify(local))
    const incoming = codexMultiAuthBundle()
    incoming.accounts.accounts = [Object.assign({ ...incoming.accounts.accounts[0]! }, { accessToken: 'owner-access', refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN, expiresAt: 200 })]

    await runtime.apply({ provider: 'codex', payload: JSON.stringify(incoming), applyMode: 'merge' })

    const pool = JSON.parse(files.get(path)!)
    expect(pool.accounts[0]).toMatchObject({ accountId: 'account-a', accessToken: 'owner-access', refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN, expiresAt: 200 })
    expect(pool.accounts.slice(1)).toEqual(local.accounts.slice(1))
    expect(files.get(path)).not.toContain('copied-owner-refresh')
  })

  it('keeps the owner machine refresh token when its own bundle is delivered back to it', async () => {
    const { runtime, files } = setup()
    const path = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
    const local = codexMultiAuthBundle().accounts
    Object.assign(local.accounts[0]!, { accessToken: 'owner-access', refreshToken: 'owner-refresh', expiresAt: 200 })
    files.set(path, JSON.stringify(local))
    const incoming = codexMultiAuthBundle()
    incoming.accounts.accounts = [Object.assign({ ...incoming.accounts.accounts[0]! }, { accessToken: 'owner-access', refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN, expiresAt: 200 })]

    await runtime.apply({ provider: 'codex', payload: JSON.stringify(incoming), applyMode: 'merge' })

    expect(JSON.parse(files.get(path)!).accounts[0]).toMatchObject({ refreshToken: 'owner-refresh', expiresAt: 200 })
  })

  it('never rolls an owner-managed Codex account back to an older delivery', async () => {
    const { runtime, files } = setup()
    const path = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
    const local = codexMultiAuthBundle().accounts
    Object.assign(local.accounts[0]!, { accessToken: 'newer-owner-access', refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN, expiresAt: 300 })
    files.set(path, JSON.stringify(local))
    const incoming = codexMultiAuthBundle()
    incoming.accounts.accounts = [Object.assign({ ...incoming.accounts.accounts[0]! }, { accessToken: 'older-owner-access', refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN, expiresAt: 200 })]

    await runtime.apply({ provider: 'codex', payload: JSON.stringify(incoming), applyMode: 'merge' })

    expect(JSON.parse(files.get(path)!).accounts[0]).toMatchObject({ accessToken: 'newer-owner-access', expiresAt: 300 })
  })

  it('writes a newer owner-managed access token into the live Codex login of the active account', async () => {
    const { runtime, files, calls, execFile } = setup()
    const path = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
    const livePath = '/home/operator/.codex/auth.json'
    const local = codexMultiAuthBundle().accounts
    Object.assign(local.accounts[0]!, { accessToken: 'old-owner-access', refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN, expiresAt: 100 })
    files.set(path, JSON.stringify(local))
    files.set(livePath, JSON.stringify({ tokens: { account_id: 'account-a', access_token: 'old-owner-access', refresh_token: CODEX_OWNER_MANAGED_REFRESH_TOKEN } }))
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'codex-multi-auth' && args[0] === 'switch') {
        const pool = JSON.parse(files.get(path)!); const active = pool.accounts[Number(args[1]) - 1]
        files.set(livePath, JSON.stringify({ tokens: { account_id: active.accountId, access_token: active.accessToken, refresh_token: active.refreshToken } }))
      }
      return original(command, args, options)
    })
    const incoming = codexMultiAuthBundle()
    incoming.accounts.accounts = [Object.assign({ ...incoming.accounts.accounts[0]! }, { accessToken: 'new-owner-access', refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN, expiresAt: 200 })]

    await runtime.apply({ provider: 'codex', payload: JSON.stringify(incoming), applyMode: 'merge' })

    expect(calls).toContainEqual({ command: 'codex-multi-auth', args: ['switch', '1'] })
    expect(JSON.parse(files.get(livePath)!).tokens).toMatchObject({ account_id: 'account-a', access_token: 'new-owner-access', refresh_token: CODEX_OWNER_MANAGED_REFRESH_TOKEN })
  })

  it('preserves existing Codex tokens when the same identity is sent again', async () => {
    const { runtime, files } = setup()
    const bundle = codexMultiAuthBundle()
    bundle.accounts.accounts[0]!.refreshToken = 'newer-personal-token'
    const path = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
    files.set(path, JSON.stringify(bundle.accounts))
    await runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()), applyMode: 'merge' })
    expect(JSON.parse(files.get(path)!).accounts[0].refreshToken).toBe('newer-personal-token')
  })

  it.each(['auth', 'ok', 'network', 'invalid-shared'])('refreshes Codex duplicate only for proven auth failure with valid shared credentials: %s', async (kind) => {
    const { runtime, files, execFile } = setup()
    const bundle = codexMultiAuthBundle()
    const root = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
    const local = structuredClone(bundle.accounts)
    local.accounts[0]!.accessToken = 'local-token'
    local.accounts[0]!.refreshToken = 'local-refresh'
    Object.assign(local, { pinnedAccountIndex: 0 })
    files.set(root, JSON.stringify(local))
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'codex' && args[0] === 'exec') {
        const auth = JSON.parse(files.get(`${options?.environment?.HOME}/.codex/auth.json`)!)
        const bad = auth.tokens.access_token === 'local-token' ? kind !== 'ok' : kind === 'invalid-shared'
        if (bad) return { exitCode: 1, stdout: '', stderr: kind === 'network' ? 'network error' : '401 unauthorized' }
        return { exitCode: 0, stderr: '', stdout: JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'SHARED_AI_OK' } }) + '\n' + JSON.stringify({ type: 'turn.completed' }) }
      }
      return original(command, args, options)
    })
    await runtime.apply({ provider: 'codex', payload: JSON.stringify(bundle), applyMode: 'merge' })
    const result = JSON.parse(files.get(root)!)
    expect(result.accounts[0].refreshToken).toBe(kind === 'auth' ? 'refresh-a' : 'local-refresh')
    expect(result).toMatchObject({ activeIndex: 0, pinnedAccountIndex: 0 })
  })

  it('rejects an invalid explicit active account before changing any pool', async () => {
    const { runtime, files, execFile } = setup()
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => command === 'codex' && args[0] === 'exec'
      ? { exitCode: 1, stdout: '', stderr: '401 unauthorized' } : original(command, args, options))
    await expect(runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()), applyMode: 'merge', activeAccountIndex: 1 } as never)).rejects.toThrow('AI_CREDENTIAL_ACTIVE_INVALID')
    expect(files.has('/home/operator/.codex/multi-auth/openai-codex-accounts.json')).toBe(false)
  })

  it('explicitly activates the selected installed Codex identity using its local index', async () => {
    const { runtime, calls, execFile, files } = setup()
    const bundle = codexMultiAuthBundle()
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'codex' && args[0] === 'exec') return { exitCode: 0, stderr: '', stdout: JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'SHARED_AI_OK' } }) + '\n' + JSON.stringify({ type: 'turn.completed' }) }
      if (command === 'codex-multi-auth' && args[0] === 'switch') {
        const path = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
        const pool = JSON.parse(files.get(path)!); pool.activeIndex = Number(args[1]) - 1; files.set(path, JSON.stringify(pool));
        const active = pool.accounts[pool.activeIndex]; files.set('/home/operator/.codex/auth.json', JSON.stringify({ tokens: { account_id: active.accountId, access_token: active.accessToken, refresh_token: active.refreshToken } }))
      }
      return original(command, args, options)
    })
    const result = await runtime.apply({ provider: 'codex', payload: JSON.stringify(bundle), applyMode: 'merge', activeAccountIndex: 1 } as never)
    expect(result).toMatchObject({ activeAccountIndex: 1 })
    expect(calls).toContainEqual({ command: 'codex-multi-auth', args: ['switch', '2'] })
  })

  it('explicitly activates the selected shared Claude account without losing a personal slot', async () => {
    const { runtime, execFile, files } = setup()
    let active = 7
    const accounts = [
      { number: 7, email: 'personal@example.com', usageStatus: 'ok', organizationUuid: '' },
      { number: 9, email: 'shared@example.com', usageStatus: 'ok', organizationUuid: '' },
    ]
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'cswap' && args[0] === 'list') return { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: active, accounts }), stderr: '' }
      if (command === 'cswap' && args[0] === 'export') return { stdout: claudeOauthPayload(accounts), stderr: '' }
      if (command === 'cswap' && args[0] === 'switch') active = Number(args[1])
      if (command === 'claude' && args[0] === '--print') return { exitCode: 0, stderr: '', stdout: JSON.stringify({ type: 'result', is_error: false, result: 'SHARED_AI_OK' }) }
      return original(command, args, options)
    })
    await runtime.apply({ provider: 'claude', payload: claudeOauthPayload([{ email: 'shared@example.com' }]), applyMode: 'merge', activeAccountIndex: 0 })
    expect(active).toBe(9)
    expect(accounts[0]).toMatchObject({ number: 7, email: 'personal@example.com' })
    expect(files.has('/home/operator/.happy/ai-credential-apply-generations.json')).toBe(true)
  })

  it('rejects a Codex switch that changes the pool but fails to synchronize live auth', async () => {
    const { runtime, files, execFile } = setup()
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'codex' && args[0] === 'exec') return { exitCode: 0, stderr: '', stdout: JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'SHARED_AI_OK' } }) + '\n' + JSON.stringify({ type: 'turn.completed' }) }
      if (command === 'codex-multi-auth' && args[0] === 'switch') {
        const path = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
        const pool = JSON.parse(files.get(path)!); pool.activeIndex = Number(args[1]) - 1; files.set(path, JSON.stringify(pool))
      }
      return original(command, args, options)
    })
    await expect(runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()), applyMode: 'merge', activeAccountIndex: 1 })).rejects.toThrow('AI_CREDENTIAL_ACTIVE_INVALID')
    expect(JSON.parse(files.get('/home/operator/.codex/multi-auth/openai-codex-accounts.json')!).activeIndex).toBe(0)
  })

  it('registers an unpooled personal Codex login before adding shared accounts without switching', async () => {
    const { runtime, files, calls } = setup()
    const token = `header.${Buffer.from(JSON.stringify({ email: 'personal@example.com', exp: 9999999999 })).toString('base64url')}.signature`
    const live = JSON.stringify({ tokens: { account_id: 'personal-id', access_token: token, refresh_token: 'personal-refresh' } })
    files.set('/home/operator/.codex/auth.json', live)
    await runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()), applyMode: 'merge' })
    const pool = JSON.parse(files.get('/home/operator/.codex/multi-auth/openai-codex-accounts.json')!)
    expect(pool.accounts).toHaveLength(4)
    expect(pool.accounts[pool.activeIndex]).toMatchObject({ accountId: 'personal-id', refreshToken: 'personal-refresh' })
    expect(files.get('/home/operator/.codex/auth.json')).toBe(live)
    expect(calls.some(call => call.command === 'codex-multi-auth' && call.args[0] === 'switch')).toBe(false)
  })

  it('keeps unreadable personal Codex credentials and aborts before adding shared accounts', async () => {
    const { runtime, files } = setup()
    files.set('/home/operator/.codex/auth.json', 'unreadable-personal-login')
    await expect(runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()), applyMode: 'merge' })).rejects.toThrow()
    expect(files.get('/home/operator/.codex/auth.json')).toBe('unreadable-personal-login')
    expect(files.has('/home/operator/.codex/multi-auth/openai-codex-accounts.json')).toBe(false)
  })

  it.each(['win32', 'darwin', 'linux'] as const)('captures a live unregistered Claude identity before import and retains it as active (%s)', async platform => {
    const { runtime, execFile, files, calls } = setup({ platform })
    files.set('/home/operator/.claude.json', JSON.stringify({ oauthAccount: { emailAddress: 'personal@example.com' } }))
    files.set('/home/operator/.claude/.credentials.json', JSON.stringify({ claudeAiOauth: { accessToken: 'test-personal-token' } }))
    let registered = false, imported = false
    const original = execFile.getMockImplementation()!
    execFile.mockImplementation(async (command, args, options) => {
      if (command === 'cswap' && args[0] === 'add') registered = true
      if (command === 'cswap' && args[0] === 'import') imported = true
      if (command === 'cswap' && args[0] === 'list') return { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: registered ? 7 : null, accounts: [
        ...(registered ? [{ number: 7, email: 'personal@example.com', usageStatus: 'ok' }] : []),
        ...(imported ? [{ number: 8, email: 'shared@example.com', usageStatus: 'ok' }] : []),
      ] }), stderr: '' }
      return original(command, args, options)
    })
    await runtime.apply({ provider: 'claude', payload: claudeOauthPayload([{ email: 'shared@example.com' }]), applyMode: 'merge' })
    expect(registered).toBe(true)
    expect(calls.some(call => call.command === 'cswap' && call.args[0] === 'switch')).toBe(false)
  })

  it('creates a shared Codex pool when no personal login exists without enabling imported automatic rotation settings', async () => {
    const { runtime, files } = setup()
    const payload = codexMultiAuthBundle()
    payload.settings.pluginConfig = { codexRuntimeRotationProxy: true }
    const result = await runtime.apply({ provider: 'codex', payload: JSON.stringify(payload), applyMode: 'merge' })
    expect(result).toMatchObject({ configured: true, applyMode: 'merge', accountCount: 3 })
    expect(JSON.parse(files.get('/home/operator/.codex/multi-auth/settings.json')!)).toEqual({ version: 1, pluginConfig: {} })
  })

  it('rejects merge into a trial lease before changing any credentials', async () => {
    const { runtime, files } = setup()
    await expect(runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()), applyMode: 'merge', trialLease: { leaseId: 'trial', contentHash: 'a'.repeat(64), bundleVersion: 1 } })).rejects.toThrow('AI_CREDENTIAL_MERGE_UNSUPPORTED')
    expect(files.has('/home/operator/.codex/multi-auth/openai-codex-accounts.json')).toBe(false)
  })


  const trialLease = {
    leaseId: 'lease-claude-1',
    contentHash: 'a'.repeat(64),
    bundleVersion: 1,
  }

  const zaiPayload = JSON.stringify({
    version: 1,
    kind: 'zai-anthropic',
    apiKey: 'zai-secret-key',
  })

  it('stores a Z.AI fallback with mode 0600 and exposes it only to Claude sessions', async () => {
    const { runtime, files, supervisor, writeFile } = setup()
    const zaiLease = { ...trialLease, leaseId: 'lease-zai-1' }

    await expect(runtime.apply({ provider: 'zai', payload: zaiPayload, trialLease: zaiLease }))
      .resolves.toEqual({
        provider: 'zai', configured: true, accountCount: 1, applyGeneration: 1,
      })

    expect(supervisor.stop).toHaveBeenCalledTimes(1)
    expect(writeFile).toHaveBeenCalledWith(
      '/home/operator/.happy/zai-claude-env.json.happy-tmp',
      expect.any(String),
      { mode: 0o600 },
    )
    expect(JSON.parse(files.get('/home/operator/.happy/zai-claude-env.json')!)).toEqual({
      ANTHROPIC_AUTH_TOKEN: 'zai-secret-key',
      ANTHROPIC_BASE_URL: 'https://api.z.ai/api/anthropic',
      API_TIMEOUT_MS: '3000000',
      ANTHROPIC_MODEL: 'glm-5.3-flash',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'glm-5.3',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'glm-4.7',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'glm-4.7',
    })
    expect(files.get('/home/operator/.happy/trial-ai-credential-leases.json'))
      .not.toContain('zai-secret-key')
    await expect(runtime.sessionEnvironment('claude')).resolves.toEqual({
      ANTHROPIC_AUTH_TOKEN: 'zai-secret-key',
      ANTHROPIC_BASE_URL: 'https://api.z.ai/api/anthropic',
      API_TIMEOUT_MS: '3000000',
      ANTHROPIC_MODEL: 'glm-5.3-flash',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'glm-5.3',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'glm-4.7',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'glm-4.7',
    })
    await expect(runtime.sessionEnvironment('codex')).resolves.toEqual({})
  })

  it('removes stale managed Claude credentials before enabling a Z.AI fallback', async () => {
    const { runtime, files, execFile } = setup()
    files.set('/home/operator/.claude/.credentials.json', 'stale-oauth-secret')
    files.set('/home/operator/.claude-swap/accounts/1.json', 'stale-profile-secret')
    files.set('/home/operator/.config/claude-swap/config.json', 'stale-profile-secret')

    await runtime.apply({
      provider: 'zai',
      payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })

    expect(files.has('/home/operator/.claude/.credentials.json')).toBe(false)
    expect(files.has('/home/operator/.claude-swap/accounts/1.json')).toBe(false)
    expect(files.has('/home/operator/.config/claude-swap/config.json')).toBe(false)
  })

  it('removes a stale managed Z.AI secret before enabling native Claude', async () => {
    const { runtime, files } = setup()
    files.set('/home/operator/.happy/zai-claude-env.json', JSON.stringify({
      ANTHROPIC_AUTH_TOKEN: 'stale-zai-secret',
    }))

    await runtime.apply({ provider: 'claude', payload: '{}', trialLease })

    expect(files.has('/home/operator/.happy/zai-claude-env.json')).toBe(false)
  })

  it('validates, reports, and purges a matching Z.AI fallback lease', async () => {
    const { runtime, files, execFile } = setup()
    const zaiLease = { ...trialLease, leaseId: 'lease-zai-1' }

    await runtime.apply({ provider: 'zai', payload: zaiPayload, trialLease: zaiLease })
    await expect(runtime.status({ provider: 'zai' })).resolves.toEqual({
      provider: 'zai', configured: true, accountCount: 1,
    })
    expect(execFile).toHaveBeenCalledWith(
      'claude',
      [
        '--print',
        '--no-session-persistence',
        '--safe-mode',
        '--output-format',
        'json',
        '--model',
        'sonnet',
        'Reply with exactly: CLAUDE_AUTH_OK',
        '--tools',
        '',
      ],
      expect.objectContaining({
        acceptNonZeroExit: true,
        environment: expect.objectContaining({
          ANTHROPIC_AUTH_TOKEN: 'zai-secret-key',
          ANTHROPIC_BASE_URL: 'https://api.z.ai/api/anthropic',
        }),
      }),
    )
    await expect(runtime.purge({ provider: 'zai', leaseId: zaiLease.leaseId }))
      .resolves.toEqual({ provider: 'zai', purged: true, alreadyPurged: false })
    expect(files.has('/home/operator/.happy/zai-claude-env.json')).toBe(false)
    await expect(runtime.sessionEnvironment('claude')).resolves.toEqual({})
  })

  it('isolates the Z.AI probe from inherited native Claude credentials and model overrides', async () => {
    const { runtime, execFile } = setup({
      env: {
        SAFE_INHERITED_VALUE: 'kept',
        ANTHROPIC_API_KEY: 'stale-api-key',
        CLAUDE_CODE_OAUTH_TOKEN: 'stale-oauth-token',
        ANTHROPIC_MODEL: 'claude-opus-5',
        ANTHROPIC_SMALL_FAST_MODEL: 'claude-haiku-4-5',
      },
    })

    await runtime.apply({
      provider: 'zai',
      payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })
    await runtime.status({ provider: 'zai' })

    const probeEnvironment = execFile.mock.calls.find(([command]) => command === 'claude')?.[2]
      ?.environment
    expect(probeEnvironment).toEqual(expect.objectContaining({
      SAFE_INHERITED_VALUE: 'kept',
      ANTHROPIC_AUTH_TOKEN: 'zai-secret-key',
      ANTHROPIC_BASE_URL: 'https://api.z.ai/api/anthropic',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'glm-5.3',
      // 상속된 claude-opus-5 를 지우는 데서 그치지 않고 z.ai 가 실제로 서빙하는
      // 기본 모델로 덮어쓴다. 이 변수가 "아무것도 고르지 않았을 때" 의 최종
      // 기준점이라, 개별 코드 경로를 일일이 패치하지 않아도 기본값이 하나로 모인다.
      ANTHROPIC_MODEL: 'glm-5.3-flash',
    }))
    expect(probeEnvironment).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(probeEnvironment).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN')
    expect(probeEnvironment).not.toHaveProperty('ANTHROPIC_SMALL_FAST_MODEL')
  })

  it('reports a missing or corrupt managed Z.AI environment as unconfigured', async () => {
    const { runtime, files } = setup()
    const zaiLease = { ...trialLease, leaseId: 'lease-zai-1' }

    await runtime.apply({ provider: 'zai', payload: zaiPayload, trialLease: zaiLease })
    files.delete('/home/operator/.happy/zai-claude-env.json')
    await expect(runtime.status({ provider: 'zai' })).resolves.toEqual({
      provider: 'zai', configured: false, accountCount: 0,
    })

    files.set('/home/operator/.happy/zai-claude-env.json', '{"unexpected":true}')
    await expect(runtime.status({ provider: 'zai' })).resolves.toEqual({
      provider: 'zai', configured: false, accountCount: 0,
    })
  })

  // ANTHROPIC_MODEL 은 머신이 이미 돌고 있는 상태에서 추가된 키다. 디스크의 파일은
  // 다음 apply 때까지 예전 6키 형태로 남아 있으므로, 그 사이 이 CLI 가 배포되면
  // 기존 파일을 계속 읽을 수 있어야 한다 — 거부하면 재적용 전까지 z.ai 자격이
  // 통째로 무효가 된다. 반대로 모르는 키가 하나라도 끼면 여전히 거부해야 한다.
  it('still accepts the pre-ANTHROPIC_MODEL environment written by an older CLI', async () => {
    const { runtime, files } = setup()
    const legacyEnvironment = {
      ANTHROPIC_AUTH_TOKEN: 'zai-secret-key',
      ANTHROPIC_BASE_URL: 'https://api.z.ai/api/anthropic',
      API_TIMEOUT_MS: '3000000',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'glm-5.3',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'glm-4.7',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'glm-4.7',
    }

    await runtime.apply({
      provider: 'zai',
      payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })
    files.set(
      '/home/operator/.happy/zai-claude-env.json',
      JSON.stringify(legacyEnvironment),
    )

    await expect(runtime.sessionEnvironment('claude')).resolves.toEqual(legacyEnvironment)

    // 닫힌 키 집합은 그대로 — 임의 env 주입은 조용히 무시되는 게 아니라 거부된다.
    files.set(
      '/home/operator/.happy/zai-claude-env.json',
      JSON.stringify({ ...legacyEnvironment, SOMETHING_ELSE: 'injected' }),
    )
    await expect(runtime.sessionEnvironment('claude')).rejects.toThrow(/ZAI_ENV_INVALID/)
  })

  it('reports a Z.AI key as unconfigured when the live Claude probe is not exact', async () => {
    const { runtime } = setup({
      execFile: vi.fn(async () => ({
        stdout: JSON.stringify({ result: 'not authenticated' }),
        stderr: '',
      })),
    })

    await runtime.apply({
      provider: 'zai',
      payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })

    await expect(runtime.status({ provider: 'zai' })).resolves.toEqual({
      provider: 'zai', configured: false, accountCount: 0,
    })
  })

  it('does not accept exact Z.AI probe text from a failed Claude process', async () => {
    const { runtime } = setup({
      execFile: vi.fn(async () => ({
        stdout: JSON.stringify({ result: 'CLAUDE_AUTH_OK' }),
        stderr: '401 Unauthorized: invalid API key',
        exitCode: 1,
      })),
    })

    await runtime.apply({
      provider: 'zai',
      payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })

    await expect(runtime.status({ provider: 'zai' })).resolves.toMatchObject({
      provider: 'zai', configured: false,
    })
  })

  it('does not quarantine a Z.AI key for a transient live probe failure', async () => {
    const { runtime } = setup({
      execFile: vi.fn(async () => ({
        stdout: '',
        stderr: '429 Too Many Requests',
        exitCode: 1,
      })),
    })

    await runtime.apply({
      provider: 'zai',
      payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })

    await expect(runtime.status({ provider: 'zai' })).rejects.toMatchObject({
      kind: 'ZAI_PROBE_FAILED',
      // 운영자가 데몬 로그만 보고 원인을 알 수 있게 종료 코드와 stderr 마지막 줄을 싣는다.
      probe: { exitCode: 1, stderrTail: '429 Too Many Requests' },
    })
  })

  it('does not treat unrelated stdout text as a rejected Z.AI credential', async () => {
    const { runtime } = setup({
      execFile: vi.fn(async () => ({
        stdout: 'plugin diagnostic: invalid key mapping',
        stderr: 'plugin initialization failed',
        exitCode: 1,
      })),
    })

    await runtime.apply({
      provider: 'zai',
      payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })

    await expect(runtime.status({ provider: 'zai' })).rejects.toMatchObject({
      kind: 'ZAI_PROBE_FAILED',
    })
  })

  it('does not treat an unrelated invalid-key stderr line as a rejected Z.AI credential', async () => {
    const { runtime } = setup({
      execFile: vi.fn(async () => ({
        stdout: '',
        stderr: 'plugin initialization failed: invalid key mapping',
        exitCode: 1,
      })),
    })

    await runtime.apply({
      provider: 'zai',
      payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })

    await expect(runtime.status({ provider: 'zai' })).rejects.toMatchObject({
      kind: 'ZAI_PROBE_FAILED',
    })
  })

  it('still recognizes an explicit invalid API key Z.AI error', async () => {
    const { runtime } = setup({
      execFile: vi.fn(async () => ({
        stdout: '',
        stderr: 'Invalid API key',
        exitCode: 1,
      })),
    })

    await runtime.apply({
      provider: 'zai',
      payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })

    await expect(runtime.status({ provider: 'zai' })).resolves.toEqual({
      provider: 'zai', configured: false, accountCount: 0,
    })
  })

  it('removes the secret temporary file when Z.AI environment installation fails', async () => {
    let filesRef!: Map<string, string>
    const prepared = setup({
      rename: vi.fn(async (from: string, to: string) => {
        if (to.endsWith('/zai-claude-env.json')) throw new Error('rename failed')
        const value = filesRef.get(from)
        if (value === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
        filesRef.set(to, value)
        filesRef.delete(from)
      }),
    })
    filesRef = prepared.files

    await expect(prepared.runtime.apply({
      provider: 'zai',
      payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })).rejects.toMatchObject({ kind: 'ZAI_APPLY_FAILED' })

    expect(prepared.files.has('/home/operator/.happy/zai-claude-env.json.happy-tmp')).toBe(false)
    expect(prepared.files.has('/home/operator/.happy/trial-ai-credential-leases.json')).toBe(false)
  })

  it('does not orphan an installed Z.AI secret on a redundant post-rename chmod', async () => {
    const prepared = setup({
      chmod: vi.fn(async (path: string) => {
        if (path.endsWith('/zai-claude-env.json')) throw new Error('chmod failed')
      }),
    })

    await expect(prepared.runtime.apply({
      provider: 'zai',
      payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })).resolves.toMatchObject({ provider: 'zai', configured: true })

    expect(prepared.files.has('/home/operator/.happy/zai-claude-env.json')).toBe(true)
    expect(prepared.files.has('/home/operator/.happy/trial-ai-credential-leases.json')).toBe(true)
  })

  it('rejects malformed Z.AI payloads and native/Z.AI lease overlap', async () => {
    const { runtime } = setup()
    await expect(runtime.apply({
      provider: 'zai', payload: '{"version":1,"kind":"zai-anthropic","apiKey":""}',
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })).rejects.toMatchObject({ kind: 'ZAI_PAYLOAD_INVALID' })

    await runtime.apply({ provider: 'claude', payload: '{}', trialLease })
    await expect(runtime.apply({
      provider: 'zai', payload: zaiPayload,
      trialLease: { ...trialLease, leaseId: 'lease-zai-1' },
    })).rejects.toMatchObject({ kind: 'TRIAL_LEASE_CONFLICT' })
  })

  it('writes only a non-secret trial ownership marker after a successful apply', async () => {
    const { runtime, files } = setup()

    await runtime.apply({ provider: 'claude', payload: '{"oauth":"trial-secret"}', trialLease })

    const marker = files.get('/home/operator/.happy/trial-ai-credential-leases.json')
    expect(JSON.parse(marker!)).toEqual({
      version: 1,
      leases: {
        claude: { ...trialLease },
      },
    })
    expect(marker).not.toContain('trial-secret')
  })

  it('clears a prior trial marker only after a non-trial replacement succeeds', async () => {
    const { runtime, files } = setup()
    files.set('/home/operator/.happy/trial-ai-credential-leases.json', JSON.stringify({
      version: 1,
      leases: { claude: { ...trialLease } },
    }))

    await runtime.apply({ provider: 'claude', payload: '{}' })

    expect(files.has('/home/operator/.happy/trial-ai-credential-leases.json')).toBe(false)
  })

  it('refuses to replace a marker owned by a different active lease', async () => {
    const { runtime, files, calls } = setup()
    files.set('/home/operator/.happy/trial-ai-credential-leases.json', JSON.stringify({
      version: 1,
      leases: { claude: { ...trialLease, leaseId: 'other-lease' } },
    }))

    await expect(runtime.apply({
      provider: 'claude', payload: '{"oauth":"must-not-apply"}', trialLease,
    })).rejects.toMatchObject({ kind: 'TRIAL_LEASE_CONFLICT' })
    expect(calls.some(({ command, args }) => command === 'cswap' && args[0] === 'import')).toBe(false)
    expect(files.get('/home/operator/.happy/trial-ai-credential-leases.json'))
      .toContain('other-lease')
  })

  it('purges only a matching Claude trial lease and is idempotent', async () => {
    const { runtime, files, supervisor } = setup()
    await runtime.apply({ provider: 'claude', payload: '{}', trialLease })
    files.set('/home/operator/.claude/.credentials.json', 'claude-secret')
    files.set('/home/operator/.claude-swap/accounts/1.json', 'profile-secret')
    files.set('/home/operator/.config/claude-swap/config.json', 'profile-secret')

    await expect(runtime.purge({ provider: 'claude', leaseId: trialLease.leaseId }))
      .resolves.toEqual({ provider: 'claude', purged: true, alreadyPurged: false })
    expect(supervisor.stop).toHaveBeenCalledTimes(1)
    expect(files.has('/home/operator/.claude/.credentials.json')).toBe(false)
    expect(files.has('/home/operator/.claude-swap/accounts/1.json')).toBe(false)
    expect(files.has('/home/operator/.config/claude-swap/config.json')).toBe(false)
    expect(files.has('/home/operator/.happy/trial-ai-credential-leases.json')).toBe(false)

    await expect(runtime.purge({ provider: 'claude', leaseId: trialLease.leaseId }))
      .resolves.toEqual({ provider: 'claude', purged: true, alreadyPurged: true })
    expect(supervisor.stop).toHaveBeenCalledTimes(1)
  })

  it('does not purge credentials when the expected lease id differs', async () => {
    const { runtime, files, supervisor } = setup()
    await runtime.apply({ provider: 'claude', payload: '{}', trialLease })
    files.set('/home/operator/.claude/.credentials.json', 'keep-this-secret')

    await expect(runtime.purge({ provider: 'claude', leaseId: 'stale-lease' }))
      .rejects.toMatchObject({ kind: 'TRIAL_LEASE_MISMATCH' })
    expect(files.get('/home/operator/.claude/.credentials.json')).toBe('keep-this-secret')
    expect(supervisor.stop).not.toHaveBeenCalled()
  })

  it('keeps the marker fail-closed when purge only partially removes files', async () => {
    let files!: Map<string, string>
    const configured = setup({
      rm: vi.fn(async (path: string, options?: { recursive?: boolean }) => {
        if (path === '/home/operator/.claude-swap') throw new Error('secret-path permission denied')
        for (const filePath of files.keys()) {
          if (filePath === path || (options?.recursive && filePath.startsWith(`${path}/`))) {
            files.delete(filePath)
          }
        }
      }),
    })
    files = configured.files
    await configured.runtime.apply({ provider: 'claude', payload: '{}', trialLease })
    files.set('/home/operator/.claude/.credentials.json', 'removed-first')
    files.set('/home/operator/.claude-swap/accounts/1.json', 'still-present')

    const error = await configured.runtime.purge({
      provider: 'claude', leaseId: trialLease.leaseId,
    }).catch((caught) => caught)
    expect(error).toMatchObject({ kind: 'TRIAL_PURGE_FAILED' })
    expect(error.message).not.toContain('secret-path')
    expect(files.has('/home/operator/.happy/trial-ai-credential-leases.json')).toBe(true)
    expect(files.get('/home/operator/.claude-swap/accounts/1.json')).toBe('still-present')
  })

  it('purges managed Codex auth and multi-auth files for the matching lease', async () => {
    const { runtime, files } = setup()
    const codexLease = { ...trialLease, leaseId: 'lease-codex-1' }
    await runtime.apply({
      provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()), trialLease: codexLease,
    })
    files.set('/home/operator/.codex/auth.json', 'legacy-secret')

    await expect(runtime.purge({ provider: 'codex', leaseId: codexLease.leaseId }))
      .resolves.toMatchObject({ provider: 'codex', purged: true })
    expect(files.has('/home/operator/.codex/auth.json')).toBe(false)
    expect(files.has('/home/operator/.codex/multi-auth/openai-codex-accounts.json')).toBe(false)
    expect(files.has('/home/operator/.happy/trial-ai-credential-leases.json')).toBe(false)
  })

  it('orders ready Codex accounts by the least remaining quota instead of storage order', () => {
    const accounts = [
      { accountId: 'account-a', enabled: true },
      { accountId: 'account-b', enabled: true },
      { accountId: 'account-c', enabled: true },
    ]
    const quotaCache = {
      version: 1,
      byAccountId: {
        'account-a': { updatedAt: 3, status: 200, model: 'gpt-5.5', primary: { usedPercent: 40 }, secondary: { usedPercent: 20 } },
        'account-b': { updatedAt: 3, status: 200, model: 'gpt-5.5', primary: { usedPercent: 90 }, secondary: { usedPercent: 70 } },
        'account-c': { updatedAt: 3, status: 200, model: 'gpt-5.5', primary: { usedPercent: 60 }, secondary: { usedPercent: 30 } },
      },
      byEmail: {},
    }

    expect(selectLeastRemainingCodexAccounts(accounts, quotaCache, 5)).toEqual({
      orderedIndexes: [1, 2, 0],
      activeIndex: 0,
      quotaKnown: true,
      hasReadyAccount: true,
    })
  })

  it('distinguishes known exhausted Codex quota from unknown quota', () => {
    expect(selectLeastRemainingCodexAccounts([
      { accountId: 'account-a', enabled: true },
      { accountId: 'account-b', enabled: true },
    ], {
      byAccountId: {
        'account-a': { primary: { usedPercent: 95 }, secondary: { usedPercent: 50 } },
        'account-b': { primary: { usedPercent: 100 }, secondary: { usedPercent: 100 } },
      },
    }, 5)).toMatchObject({
      quotaKnown: true,
      hasReadyAccount: false,
    })
  })

  it('treats a missing quota window as unknown and normalizes email cache keys', () => {
    const accounts = [
      { email: ' First@Example.com ', enabled: true },
      { email: 'second@example.com', enabled: true },
    ]

    expect(selectLeastRemainingCodexAccounts(accounts, {
      byEmail: {
        'first@example.com': {
          primary: { usedPercent: 80 },
          secondary: { usedPercent: 40 },
        },
        'second@example.com': { primary: { usedPercent: 90 } },
      },
    }, 5)).toMatchObject({
      orderedIndexes: [0, 1],
      quotaKnown: false,
      hasReadyAccount: true,
    })
  })

  it('does not use an ambiguous email quota cache entry', () => {
    expect(selectLeastRemainingCodexAccounts([
      { accountId: 'account-a', email: 'shared@example.com' },
      { email: 'shared@example.com' },
    ], {
      byAccountId: {
        'account-a': { primary: { usedPercent: 50 }, secondary: { usedPercent: 40 } },
      },
      byEmail: {
        'shared@example.com': { primary: { usedPercent: 90 }, secondary: { usedPercent: 80 } },
      },
    }, 5)).toMatchObject({
      orderedIndexes: [0, 1],
      quotaKnown: false,
      hasReadyAccount: true,
    })
  })

  it('prepends the managed uv tool bin without mutating the daemon environment', () => {
    const environment = { PATH: '/usr/bin', UV_TOOL_BIN_DIR: '/managed/bin' }

    expect(withUvToolBinOnPath(environment, '/home/operator')).toEqual({
      PATH: ['/managed/bin', '/usr/bin'].join(delimiter),
      UV_TOOL_BIN_DIR: '/managed/bin',
    })
    expect(environment.PATH).toBe('/usr/bin')

    expect(withUvToolBinOnPath({ PATH: '/usr/bin' }, '/home/operator').PATH)
      .toBe([join('/home/operator', '.local', 'bin'), '/usr/bin'].join(delimiter))
    expect(withUvToolBinOnPath({
      PATH: '/usr/bin',
      XDG_BIN_HOME: '/xdg/bin',
      XDG_DATA_HOME: '/ignored/data',
    }, '/home/operator').PATH).toBe(['/xdg/bin', '/usr/bin'].join(delimiter))
    expect(withUvToolBinOnPath({
      PATH: '/usr/bin',
      XDG_DATA_HOME: '/xdg/data',
    }, '/home/operator').PATH).toBe([
      join('/xdg/data', '..', 'bin'),
      '/usr/bin',
    ].join(delimiter))

    expect(withUvToolBinOnPath({
      PATH: ['/usr/local/bin', '/managed/bin', '/usr/bin', '/managed/bin'].join(delimiter),
      UV_TOOL_BIN_DIR: '/managed/bin',
    }, '/home/operator').PATH).toBe([
      '/managed/bin',
      '/usr/local/bin',
      '/usr/bin',
    ].join(delimiter))
  })

  it('exports Claude credentials with fixed argv and a payload size cap', async () => {
    const { runtime, calls } = setup()

    await expect(runtime.capture({ provider: 'claude' })).resolves.toEqual({
      provider: 'claude',
      payload: '{"version":1,"encrypted":false,"accounts":[{}]}',
    })
    expect(calls).toEqual([{ command: 'cswap', args: ['export', '-'] }])

    const oversized = 'x'.repeat(1024 * 1024 + 1)
    const { runtime: capped } = setup({
      execFile: vi.fn(async () => ({ stdout: oversized, stderr: '' })),
    })
    await expect(capped.capture({ provider: 'claude' })).rejects.toMatchObject({
      kind: 'PAYLOAD_TOO_LARGE',
    })
  })

  it('does not fall back to legacy Codex auth outside the managed multi-auth pool', async () => {
    const { runtime, files } = setup({ env: { CODEX_HOME: '/fixed/codex' } })
    files.set('/fixed/codex/auth.json', '{"OPENAI_API_KEY":"secret"}')

    await expect(runtime.capture({ provider: 'codex' })).rejects.toMatchObject({
      kind: 'CODEX_FILE_STORE_REQUIRED',
    })
    await expect(runtime.capture({ provider: '../etc/passwd' as never })).rejects.toThrow(/provider/i)
  })

  it.each(['2.16.0', '2.17.0'])('captures a Codex %s account pool with default settings when settings.json is absent without writing source files', async (packageVersion) => {
    const execFile = vi.fn(async (command: string, args: string[]) => ({
      stdout: command === 'npm' ? '/global/node_modules\n' : `${packageVersion}\n`, stderr: '',
    }))
    const warn = vi.fn()
    const { runtime, files } = setup({ env: { CODEX_HOME: '/fixed/codex' }, execFile, warn })
    const bundle = codexMultiAuthBundle()
    bundle.packageVersion = packageVersion
    files.set('/global/node_modules/codex-multi-auth/package.json', JSON.stringify({ version: packageVersion }))
    files.set('/fixed/codex/multi-auth/openai-codex-accounts.json', JSON.stringify(bundle.accounts))
    files.set('/fixed/codex/auth.json', '{"OPENAI_API_KEY":"unrelated-secret"}')
    const beforeCapture = new Map(files)

    const captured = await runtime.capture({ provider: 'codex' })

    expect(JSON.parse(captured.payload)).toEqual(bundle)
    expect(captured.provider).toBe('codex')
    expect(files).toEqual(beforeCapture)
    expect(execFile.mock.calls.some(([command, args]) => command === 'npm' && args[0] === 'install')).toBe(false)
    expect(warn).not.toHaveBeenCalled()
  })

  it('captures the fixed Codex multi-auth account pool and settings as one versioned bundle', async () => {
    const { runtime, files } = setup({ env: { CODEX_HOME: '/fixed/codex' } })
    const bundle = codexMultiAuthBundle()
    files.set('/fixed/codex/multi-auth/openai-codex-accounts.json', JSON.stringify(bundle.accounts))
    files.set('/fixed/codex/multi-auth/settings.json', JSON.stringify(bundle.settings))

    const captured = await runtime.capture({ provider: 'codex' })

    expect(captured.provider).toBe('codex')
    expect(JSON.parse(captured.payload)).toEqual(bundle)
  })

  it.each(['openai-codex-accounts.json', 'settings.json'])('fails closed on malformed Codex %s without leaking its contents', async (fileName) => {
    const warn = vi.fn()
    const { runtime, files } = setup({ warn })
    const bundle = codexMultiAuthBundle()
    files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(bundle.accounts))
    files.set('/home/operator/.codex/multi-auth/settings.json', JSON.stringify(bundle.settings))
    files.set(`/home/operator/.codex/multi-auth/${fileName}`, '{"token":"fixture-secret",')
    const beforeCapture = new Map(files)

    await expect(runtime.capture({ provider: 'codex' })).rejects.toMatchObject({
      kind: 'CODEX_CAPTURE_FAILED', message: 'AI credential operation failed (CODEX_CAPTURE_FAILED)',
    })
    expect(files).toEqual(beforeCapture)
    expect(warn).toHaveBeenCalledExactlyOnceWith(`Codex credential capture could not read ${fileName} (INVALID_JSON)`)
  })

  it.each([
    ['openai-codex-accounts.json', 'EACCES'],
    ['openai-codex-accounts.json', 'EIO'],
    ['settings.json', 'EACCES'],
    ['settings.json', 'EPERM'],
    ['settings.json', 'EIO'],
  ])('fails closed on %s read error %s instead of using default settings', async (fileName, code) => {
    const readFile = vi.fn(async (filePath: string) => {
      if (filePath === join('/home/operator', '.codex', 'multi-auth', fileName)) {
        throw Object.assign(new Error('/private/path fixture-secret'), { code })
      }
      if (filePath.endsWith('package.json')) return JSON.stringify({ version: '2.16.0' })
      return JSON.stringify(codexMultiAuthBundle().accounts)
    })
    const warn = vi.fn()
    const { runtime } = setup({ readFile, warn })

    await expect(runtime.capture({ provider: 'codex' })).rejects.toMatchObject({
      kind: 'CODEX_CAPTURE_FAILED', message: 'AI credential operation failed (CODEX_CAPTURE_FAILED)',
    })
    expect(readFile).toHaveBeenCalledWith(join('/home/operator', '.codex', 'multi-auth', fileName))
    expect(warn).toHaveBeenCalledExactlyOnceWith(`Codex credential capture could not read ${fileName} (${code})`)
  })

  it('redacts unexpected filesystem codes in Codex capture diagnostics', async () => {
    const warn = vi.fn()
    const readFile = vi.fn(async (filePath: string) => {
      if (filePath.endsWith('settings.json')) {
        throw Object.assign(new Error('/private/path fixture-secret'), { code: 'fixture-secret' })
      }
      if (filePath.endsWith('package.json')) return JSON.stringify({ version: '2.16.0' })
      return JSON.stringify(codexMultiAuthBundle().accounts)
    })
    const { runtime } = setup({ readFile, warn })

    await expect(runtime.capture({ provider: 'codex' })).rejects.toMatchObject({ kind: 'CODEX_CAPTURE_FAILED' })
    expect(warn).toHaveBeenCalledExactlyOnceWith('Codex credential capture could not read settings.json (READ_FAILED)')
  })

  it('preserves the Codex capture failure when the diagnostic callback throws', async () => {
    const warn = vi.fn(() => { throw new AiCredentialRuntimeError('DIAGNOSTIC_CALLBACK_FAILED') })
    const { runtime, files } = setup({ warn })
    files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', '{"token":"fixture-secret",')

    await expect(runtime.capture({ provider: 'codex' })).rejects.toMatchObject({
      kind: 'CODEX_CAPTURE_FAILED', message: 'AI credential operation failed (CODEX_CAPTURE_FAILED)',
    })
    expect(warn).toHaveBeenCalledExactlyOnceWith('Codex credential capture could not read openai-codex-accounts.json (INVALID_JSON)')
  })

  it.each(['2.16.0', '2.17.0', '2.19.0'])('captures and reapplies the actual supported runtime %s without installing', async (version) => {
    const execFile = vi.fn(async (command: string, args: string[]) => ({
      stdout: command === 'codex-multi-auth' && args[0] === '--version' ? version
        : command === 'npm' && args[0] === 'root' ? '/global/node_modules' : '',
      stderr: '',
    }))
    const { runtime, files } = setup({ execFile })
    files.set('/global/node_modules/codex-multi-auth/package.json', JSON.stringify({ version }))
    const bundle = codexMultiAuthBundle()
    files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(bundle.accounts))
    files.set('/home/operator/.codex/multi-auth/settings.json', JSON.stringify(bundle.settings))
    const captured = await runtime.capture({ provider: 'codex' })
    expect(JSON.parse(captured.payload)).toEqual({ ...bundle, packageVersion: version })
    await expect(runtime.apply(captured)).resolves.toMatchObject({ configured: true, accountCount: 3 })
    expect(execFile.mock.calls.some(([command, args]) => command === 'npm' && args[0] === 'install')).toBe(false)
  })

  it.each(['2.16.0', '2.18.0'])('rejects capture when CLI 2.17.0 disagrees with global package %s', async (version) => {
    const { runtime, files } = setup({ execFile: vi.fn(async (command: string) => ({
      stdout: command === 'npm' ? '/global/node_modules' : '2.17.0', stderr: '',
    })) })
    files.set('/global/node_modules/codex-multi-auth/package.json', JSON.stringify({ version }))
    await expect(runtime.capture({ provider: 'codex' })).rejects.toMatchObject({ kind: 'CODEX_MULTI_AUTH_VERSION_MISMATCH', message: expect.stringContaining(`installed=2.17.0 global=${version} supported=>=2.16.0`) })
  })

  it('rejects Codex capture when the installed multi-auth package is not the pinned version', async () => {
    const { runtime, files } = setup({
      execFile: vi.fn(async (command: string, args: string[]) => {
        if (command === 'codex-multi-auth' && args[0] === '--version') {
          return { stdout: '2.8.4\n', stderr: '' }
        }
        return { stdout: '', stderr: '' }
      }),
    })
    const bundle = codexMultiAuthBundle()
    files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(bundle.accounts))
    files.set('/home/operator/.codex/multi-auth/settings.json', JSON.stringify(bundle.settings))

    await expect(runtime.capture({ provider: 'codex' })).rejects.toMatchObject({
      kind: 'CODEX_MULTI_AUTH_VERSION_MISMATCH',
    })
  })

  it('pins Codex multi-auth 2.16.0 and applies least-remaining 5% rotation settings', async () => {
    let files!: Map<string, string>
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'codex-multi-auth' && args[0] === '--version') {
        return { stdout: '2.16.0\n', stderr: '' }
      }
      if (command === 'npm' && args[0] === 'root') {
        return { stdout: '/global/node_modules\n', stderr: '' }
      }
      if (command === 'codex-multi-auth' && args[0] === 'forecast') {
        files.set('/home/operator/.codex/multi-auth/quota-cache.json', JSON.stringify({
          version: 1,
          byAccountId: {
            'account-a': { updatedAt: 3, status: 200, model: 'gpt-5.5', primary: { usedPercent: 40 }, secondary: { usedPercent: 20 } },
            'account-b': { updatedAt: 3, status: 200, model: 'gpt-5.5', primary: { usedPercent: 90 }, secondary: { usedPercent: 70 } },
            'account-c': { updatedAt: 3, status: 200, model: 'gpt-5.5', primary: { usedPercent: 60 }, secondary: { usedPercent: 30 } },
          },
          byEmail: {},
        }))
        return { stdout: '{"command":"forecast"}', stderr: '' }
      }
      if (command === 'codex-multi-auth' && args[0] === 'check') {
        return { stdout: '', stderr: '' }
      }
      return { stdout: '', stderr: '' }
    })
    const configured = setup({ execFile })
    files = configured.files

    await expect(configured.runtime.apply({
      provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()),
    })).resolves.toMatchObject({
      provider: 'codex',
      configured: true,
      accountCount: 3,
      rotation: {
        state: 'running',
        strategy: 'sequential',
        threshold5h: 5,
        threshold7d: 5,
      },
    })

    const storedAccounts = JSON.parse(files.get('/home/operator/.codex/multi-auth/openai-codex-accounts.json')!)
    expect(storedAccounts.accounts.map((account: { accountId: string }) => account.accountId))
      .toEqual(['account-b', 'account-c', 'account-a'])
    expect(storedAccounts.activeIndex).toBe(0)
    const storedSettings = JSON.parse(files.get('/home/operator/.codex/multi-auth/settings.json')!)
    expect(storedSettings.pluginConfig).toMatchObject({
      codexRuntimeRotationProxy: true,
      schedulingStrategy: 'sequential',
      preemptiveQuotaEnabled: true,
      preemptiveQuotaRemainingPercent5h: 5,
      preemptiveQuotaRemainingPercent7d: 5,
      routingMutex: 'enabled',
    })
    expect(execFile).toHaveBeenCalledWith('codex-multi-auth', ['forecast', '--live', '--json'], expect.anything())
    expect(JSON.stringify(execFile.mock.calls)).not.toContain('refresh-a')
  })

  it.each(['2.15.0', '2.17.0', '2.19.0'])('applies a compatible bundle from %s on runtime 2.16.0', async (packageVersion) => {
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'codex-multi-auth' && args[0] === '--version') {
        return { stdout: '2.16.0\n', stderr: '' }
      }
      if (command === 'npm' && args[0] === 'root') {
        return { stdout: '/global/node_modules\n', stderr: '' }
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime } = setup({ execFile })

    await expect(runtime.apply({
      provider: 'codex',
      payload: JSON.stringify({ ...codexMultiAuthBundle(), packageVersion }),
    })).resolves.toMatchObject({ provider: 'codex', configured: true, accountCount: 3 })
  })

  it('rejects a Codex bundle captured by a codex-multi-auth version it cannot read', async () => {
    const { runtime } = setup()

    await expect(runtime.apply({
      provider: 'codex',
      payload: JSON.stringify({ ...codexMultiAuthBundle(), packageVersion: '2.8.5' }),
    })).rejects.toMatchObject({ kind: 'CODEX_MULTI_AUTH_PAYLOAD_INVALID' })
  })

  it('preserves OAuth tokens refreshed by the live quota forecast when sorting accounts', async () => {
    let files!: Map<string, string>
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'codex-multi-auth' && args[0] === '--version') {
        return { stdout: '2.16.0\n', stderr: '' }
      }
      if (command === 'npm' && args[0] === 'root') {
        return { stdout: '/global/node_modules\n', stderr: '' }
      }
      if (command === 'codex-multi-auth' && args[0] === 'forecast') {
        const path = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
        const accounts = JSON.parse(files.get(path)!)
        accounts.accounts[0] = {
          ...accounts.accounts[0],
          refreshToken: 'rotated-refresh-a',
          accessToken: 'rotated-access-a',
        }
        files.set(path, JSON.stringify(accounts))
        files.set('/home/operator/.codex/multi-auth/quota-cache.json', JSON.stringify({
          version: 1,
          byAccountId: {
            'account-a': { updatedAt: 3, status: 200, model: 'gpt-5.5', primary: { usedPercent: 90 }, secondary: { usedPercent: 80 } },
            'account-b': { updatedAt: 3, status: 200, model: 'gpt-5.5', primary: { usedPercent: 50 }, secondary: { usedPercent: 40 } },
            'account-c': { updatedAt: 3, status: 200, model: 'gpt-5.5', primary: { usedPercent: 30 }, secondary: { usedPercent: 20 } },
          },
          byEmail: {},
        }))
      }
      return { stdout: '', stderr: '' }
    })
    const configured = setup({ execFile })
    files = configured.files

    await configured.runtime.apply({
      provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()),
    })

    const stored = JSON.parse(files.get('/home/operator/.codex/multi-auth/openai-codex-accounts.json')!)
    expect(stored.accounts[0]).toMatchObject({
      accountId: 'account-a',
      refreshToken: 'rotated-refresh-a',
      accessToken: 'rotated-access-a',
    })
  })

  it('fails closed when the pinned Codex multi-auth version is still unavailable after install', async () => {
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'codex-multi-auth' && args[0] === '--version') {
        return { stdout: '2.8.4\n', stderr: '' }
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime } = setup({ execFile })

    await expect(runtime.apply({
      provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()),
    })).rejects.toMatchObject({ kind: 'CODEX_MULTI_AUTH_VERSION_MISMATCH' })
    expect(execFile).toHaveBeenCalledWith('npm', [
      'install', '--global', 'codex-multi-auth@2.16.0',
    ], expect.anything())
  })

  it('installs the pinned npm-global package when PATH exposes an unrelated exact-version CLI', async () => {
    let files!: Map<string, string>
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'codex-multi-auth' && args[0] === '--version') {
        return { stdout: '2.16.0\n', stderr: '' }
      }
      if (command === 'npm' && args[0] === 'root') {
        return { stdout: '/alternate/global/node_modules\n', stderr: '' }
      }
      if (command === 'npm' && args[0] === 'install') {
        files.set('/alternate/global/node_modules/codex-multi-auth/package.json', JSON.stringify({
          version: '2.16.0',
        }))
      }
      return { stdout: '', stderr: '' }
    })
    const configured = setup({ execFile })
    files = configured.files

    await configured.runtime.apply({
      provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()),
    })

    expect(execFile).toHaveBeenCalledWith('npm', [
      'install', '--global', 'codex-multi-auth@2.16.0',
    ], expect.anything())
  })

  // 2026-11-03 Mac: npm's global bin was not on PATH, so every install missed the 2.25.0 CLI found first and apply never converged.
  it('runs codex-multi-auth from npm\'s global bin, so the pinned install reaches the CLI it checks', async () => {
    let files!: Map<string, string>
    const cliOnPath = (environment?: NodeJS.ProcessEnv) => environment?.PATH?.split(':')[0] === '/global/bin' && files.has('/global/lib/node_modules/codex-multi-auth/package.json') ? '2.16.0' : '2.25.0'
    const execFile = vi.fn(async (command: string, args: string[], options?: { environment?: NodeJS.ProcessEnv }) => {
      if (command === 'codex-multi-auth' && args[0] === '--version') return { stdout: `${cliOnPath(options?.environment)}\n`, stderr: '' }
      if (command === 'npm' && args[0] === 'root') return { stdout: '/global/lib/node_modules\n', stderr: '' }
      if (command === 'npm' && args[0] === 'install') files.set('/global/lib/node_modules/codex-multi-auth/package.json', JSON.stringify({ version: '2.16.0' }))
      return { stdout: '', stderr: '' }
    })
    const configured = setup({ execFile, env: { PATH: '/tools/bin:/usr/bin' } })
    files = configured.files
    files.delete('/global/node_modules/codex-multi-auth/package.json')

    await expect(configured.runtime.apply({
      provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()),
    })).resolves.toMatchObject({ configured: true })
    const cliCalls = execFile.mock.calls.filter(([command]) => command === 'codex-multi-auth')
    expect(cliCalls.length).toBeGreaterThan(0)
    for (const [, , options] of cliCalls) expect(options?.environment?.PATH).toBe('/global/bin:/tools/bin:/usr/bin')
  })

  it('refreshes npm global root between captures on the same runtime', async () => {
    let npmRoot = '/old/lib/node_modules'
    const execFile = vi.fn(async (command: string, args: string[], options?: { environment?: NodeJS.ProcessEnv }) => {
      if (command === 'npm' && args[0] === 'root') return { stdout: npmRoot, stderr: '' }
      if (command === 'codex-multi-auth' && args[0] === '--version') {
        return { stdout: options?.environment?.PATH?.split(':')[0] === '/old/bin' ? '2.16.0' : '2.19.0', stderr: '' }
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime, files } = setup({ execFile, platform: 'linux', env: { PATH: '/new/bin:/old/bin:/usr/bin' } })
    files.set('/old/lib/node_modules/codex-multi-auth/package.json', JSON.stringify({ version: '2.16.0' }))
    files.set('/new/lib/node_modules/codex-multi-auth/package.json', JSON.stringify({ version: '2.19.0' }))
    files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(codexMultiAuthBundle().accounts))

    expect(JSON.parse((await runtime.capture({ provider: 'codex' })).payload).packageVersion).toBe('2.16.0')
    npmRoot = '/new/lib/node_modules'
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(JSON.parse((await runtime.capture({ provider: 'codex' })).payload).packageVersion).toBe('2.19.0')
    }
  })

  it('refreshes npm global root after installing codex-multi-auth', async () => {
    let npmRoot = '/old/lib/node_modules'
    let files!: Map<string, string>
    const execFile = vi.fn(async (command: string, args: string[], options?: { environment?: NodeJS.ProcessEnv }) => {
      if (command === 'npm' && args[0] === 'root') return { stdout: npmRoot, stderr: '' }
      if (command === 'npm' && args[0] === 'install') {
        npmRoot = '/new/lib/node_modules'
        files.set('/new/lib/node_modules/codex-multi-auth/package.json', JSON.stringify({ version: '2.16.0' }))
      }
      if (command === 'codex-multi-auth' && args[0] === '--version') {
        return { stdout: options?.environment?.PATH?.split(':')[0] === '/old/bin' ? '2.8.4' : '2.16.0', stderr: '' }
      }
      return { stdout: '', stderr: '' }
    })
    const configured = setup({ execFile, platform: 'linux', env: { PATH: '/new/bin:/old/bin:/usr/bin' } })
    files = configured.files
    files.set('/old/lib/node_modules/codex-multi-auth/package.json', JSON.stringify({ version: '2.8.4' }))

    await expect(configured.runtime.apply({
      provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()),
    })).resolves.toMatchObject({ configured: true })
    expect(execFile).toHaveBeenCalledWith('npm', ['install', '--global', 'codex-multi-auth@2.16.0'], expect.anything())
    const cliCalls = execFile.mock.calls.filter(([command]) => command === 'codex-multi-auth')
    expect(cliCalls[0]?.[2]?.environment?.PATH?.split(':')[0]).toBe('/old/bin')
    for (const [, , options] of cliCalls.slice(1)) expect(options?.environment?.PATH?.split(':')[0]).toBe('/new/bin')
  })

  it('uses one npm global root for CLI and package metadata inspection', async () => {
    let npmRoot = '/old/lib/node_modules'
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'npm' && args[0] === 'root') return { stdout: npmRoot, stderr: '' }
      if (command === 'codex-multi-auth' && args[0] === '--version') {
        npmRoot = '/new/lib/node_modules'
        return { stdout: '2.16.0', stderr: '' }
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime, files } = setup({ execFile, platform: 'linux' })
    files.set('/old/lib/node_modules/codex-multi-auth/package.json', JSON.stringify({ version: '2.16.0' }))
    files.set('/new/lib/node_modules/codex-multi-auth/package.json', JSON.stringify({ version: '2.19.0' }))
    files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(codexMultiAuthBundle().accounts))

    expect(JSON.parse((await runtime.capture({ provider: 'codex' })).payload).packageVersion).toBe('2.16.0')
  })

  it('preserves untouched Codex multi-auth files when a later backup fails', async () => {
    let files!: Map<string, string>
    let failedSettingsBackup = false
    const configured = setup({
      rename: vi.fn(async (from: string, to: string) => {
        if (to.endsWith('settings.json.happy-backup') && !failedSettingsBackup) {
          failedSettingsBackup = true
          throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
        }
        const value = files.get(from)
        if (value === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
        files.set(to, value)
        files.delete(from)
      }),
    })
    files = configured.files
    const oldAccounts = JSON.stringify(codexMultiAuthBundle().accounts)
    const oldSettings = JSON.stringify({ version: 1, pluginConfig: { schedulingStrategy: 'round-robin' } })
    files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', oldAccounts)
    files.set('/home/operator/.codex/multi-auth/settings.json', oldSettings)

    await expect(configured.runtime.apply({
      provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()),
    })).rejects.toMatchObject({ kind: 'CODEX_MULTI_AUTH_APPLY_FAILED' })
    expect(files.get('/home/operator/.codex/multi-auth/openai-codex-accounts.json')).toBe(oldAccounts)
    expect(files.get('/home/operator/.codex/multi-auth/settings.json')).toBe(oldSettings)
  })

  it('installs, configures, and imports Claude credentials without putting the secret in argv', async () => {
    const { runtime, calls, files, supervisor } = setup()
    const payload = '{"token":"never-in-argv"}'

    await expect(runtime.apply({ provider: 'claude', payload })).resolves.toMatchObject({
      provider: 'claude',
      configured: true,
      rotation: { state: 'running' },
    })

    expect(calls.map(({ command, args }) => [command, args])).toEqual([
      ['cswap', ['--version']],
      ['cswap', ['config', 'set', 'autoswitch.threshold', '95']],
      ['cswap', ['config', 'set', 'autoswitch.strategy', 'consume-first']],
      ['cswap', ['import', '/tmp/happy-ai-credential-fixed/claude-swap.json', '--force']],
      ['cswap', ['list', '--json']],
    ])
    expect(JSON.stringify(calls.map(({ command, args }) => ({ command, args })))).not.toContain('never-in-argv')
    expect(files.has('/tmp/happy-ai-credential-fixed/claude-swap.json')).toBe(false)
    expect(supervisor.enable).toHaveBeenCalledOnce()
  })

  it.each(['relogin_required', 'ok', 'no_credentials'])(
    'activates imported credentials even when the existing live slot reports %s',
    async (previousUsageStatus) => {
      let activated = false
      const execFile = vi.fn(async (command: string, args: string[]) => {
        if (command === 'cswap' && args[0] === '--version') {
          return { stdout: 'cswap 0.27.0b1', stderr: '' }
        }
        if (command === 'cswap' && args[0] === 'switch') {
          // Import resolves by identity, so exported slot 1 is local slot 7.
          if (args[1] === '7' && args.includes('--force')) activated = true
        }
        if (command === 'cswap' && args[0] === 'list') {
          return {
            stdout: JSON.stringify({
              schemaVersion: 1,
              activeAccountNumber: 7,
              accounts: [{
                number: 7, email: 'owner@example.com', organizationUuid: 'org-a',
                usageStatus: activated ? 'ok' : previousUsageStatus,
              }],
            }),
            stderr: '',
          }
        }
        return { stdout: '', stderr: '' }
      })
      const { runtime, supervisor, files } = setup({ execFile })

      await expect(runtime.apply({
        provider: 'claude',
        payload: claudeOauthPayload([{ email: 'owner@example.com', organizationUuid: 'org-a' }]),
      })).resolves.toMatchObject({ provider: 'claude', configured: true })

      expect(activated).toBe(true)
      expect(execFile).toHaveBeenCalledWith(
        'cswap', ['switch', '7', '--force', '--json'], expect.anything(),
      )
      const switchIndex = execFile.mock.calls.findIndex(([, args]) => args[0] === 'switch')
      expect(execFile.mock.calls.slice(switchIndex + 1).some(([, args]) => args[0] === 'list')).toBe(true)
      expect(supervisor.enable).toHaveBeenCalledOnce()
      expect(files.has('/tmp/happy-ai-credential-fixed/claude-swap.json')).toBe(false)
    },
  )

  it.each(['relogin_required', 'wrong_slot', 'command_failure', 'foreign_identity', 'extra_account'])(
    'does not report an imported active credential as applied after %s',
    async (failure) => {
      let activationAttempted = false
      const execFile = vi.fn(async (command: string, args: string[]) => {
        if (command === 'cswap' && args[0] === '--version') {
          return { stdout: 'cswap 0.27.0b1', stderr: '' }
        }
        if (command === 'cswap' && args[0] === 'switch') {
          activationAttempted = true
          if (failure === 'command_failure') throw new Error('secret-command-output')
        }
        if (command === 'cswap' && args[0] === 'list') {
          return {
            stdout: JSON.stringify({
              schemaVersion: 1,
              activeAccountNumber: activationAttempted && failure === 'wrong_slot' ? null : 1,
              accounts: [{
                number: 1, email: 'owner@example.com',
                organizationUuid: activationAttempted && failure === 'foreign_identity' ? 'foreign-org' : '',
                usageStatus: activationAttempted && failure === 'relogin_required' ? failure : 'ok',
              }, ...(activationAttempted && failure === 'extra_account'
                ? [{ number: 2, email: 'foreign@example.com', organizationUuid: '', usageStatus: 'ok' }]
                : [])],
            }),
            stderr: '',
          }
        }
        return { stdout: '', stderr: '' }
      })
      const { runtime, supervisor, files } = setup({ execFile })

      await expect(runtime.apply({
        provider: 'claude', payload: claudeOauthPayload([{ email: 'owner@example.com' }]),
      })).rejects.toMatchObject({
        kind: failure === 'command_failure'
          ? 'CLAUDE_APPLY_FAILED'
          : failure === 'relogin_required'
            ? 'CLAUDE_APPLY_RELOGIN_REQUIRED'
            : 'CLAUDE_APPLY_VERIFICATION_FAILED',
        message: expect.not.stringContaining('secret-command-output'),
      })

      expect(activationAttempted).toBe(true)
      expect(supervisor.enable).not.toHaveBeenCalled()
      expect(files.has('/tmp/happy-ai-credential-fixed/claude-swap.json')).toBe(false)
    },
  )

  it('activates a replacement API key even when the same local account is already active', async () => {
    const { runtime, execFile, supervisor } = setup()
    const payload = JSON.parse(claudeOauthPayload([{ email: 'owner@example.com' }]))
    payload.accounts[0].credentials = `sk-ant-api${'a'.repeat(20)}`
    execFile.mockImplementation(async (_command, args) => ({
      stdout: args[0] === 'list'
        ? JSON.stringify({
          schemaVersion: 1,
          activeAccountNumber: 1,
          accounts: [{ number: 1, email: 'owner@example.com', usageStatus: 'api_key' }],
        })
        : '',
      stderr: '',
    }))

    await expect(runtime.apply({ provider: 'claude', payload: JSON.stringify(payload) }))
      .resolves.toMatchObject({ provider: 'claude', configured: true, credentialKind: 'api_key' })

    expect(execFile).toHaveBeenCalledWith(
      'cswap', ['switch', '1', '--force', '--json'], expect.anything(),
    )
    expect(supervisor.enable).not.toHaveBeenCalled()
  })

  it('activates a usable Claude account when import leaves no active account', async () => {
    let switched = false
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'cswap' && args[0] === '--version') {
          return { stdout: 'cswap 0.27.0b1', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'list') {
        return {
          stdout: JSON.stringify({
            schemaVersion: 1,
            activeAccountNumber: switched ? 2 : null,
            accounts: [
              {
                number: 1,
                email: 'expired@example.com',
                disabled: false,
                usageStatus: 'relogin_required',
              },
              {
                number: 2,
                email: 'ready@example.com',
                disabled: false,
                usageStatus: 'ok',
              },
            ],
          }),
          stderr: '',
        }
      }
      if (command === 'cswap' && args[0] === 'switch') switched = true
      return { stdout: '', stderr: '' }
    })
    const { runtime, supervisor } = setup({ execFile })

    await expect(runtime.apply({ provider: 'claude', payload: '{}' }))
      .resolves.toMatchObject({ provider: 'claude', configured: true })

    expect(execFile).toHaveBeenCalledWith(
      'cswap', ['switch', '2', '--force', '--json'], expect.anything(),
    )
    expect(execFile.mock.calls.filter(([, args]) => args[0] === 'list')).toHaveLength(2)
    expect(supervisor.enable).toHaveBeenCalledOnce()
  })

  it('replaces an unusable active Claude account with a usable account', async () => {
    let activeAccountNumber = 1
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'cswap' && args[0] === '--version') {
          return { stdout: 'cswap 0.27.0b1', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'list') {
        return {
          stdout: JSON.stringify({
            schemaVersion: 1,
            activeAccountNumber,
            accounts: [
              {
                number: 1,
                email: 'expired@example.com',
                disabled: false,
                usageStatus: 'relogin_required',
              },
              {
                number: 2,
                email: 'ready@example.com',
                disabled: false,
                usageStatus: 'ok',
              },
            ],
          }),
          stderr: '',
        }
      }
      if (command === 'cswap' && args[0] === 'switch') activeAccountNumber = Number(args[1])
      return { stdout: '', stderr: '' }
    })
    const { runtime, supervisor } = setup({ execFile })

    await expect(runtime.apply({ provider: 'claude', payload: '{}' }))
      .resolves.toMatchObject({ provider: 'claude', configured: true })

    expect(execFile).toHaveBeenCalledWith(
      'cswap', ['switch', '2', '--force', '--json'], expect.anything(),
    )
    expect(supervisor.enable).toHaveBeenCalledOnce()
  })

  it('removes prior OAuth accounts and verifies only the imported bundle', async () => {
    let activeAccountNumber: number | null = 1
    let accounts = [
      { number: 1, email: 'old-company@example.com', organizationUuid: 'old-org', usageStatus: 'ok' },
      { number: 2, email: 'new-company@example.com', organizationUuid: 'new-org', usageStatus: 'ok' },
    ]
    const execFile = vi.fn(async (
      command: string,
      args: string[],
      options?: { input?: string },
    ) => {
      if (command === 'cswap' && args[0] === '--version') {
          return { stdout: 'cswap 0.27.0b1', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'list') {
        return {
          stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber, accounts }),
          stderr: '',
        }
      }
      if (command === 'cswap' && args[0] === 'remove' && options?.input === 'y\n') {
        const removed = Number(args[1])
        accounts = accounts.filter((account) => account.number !== removed)
        if (activeAccountNumber === removed) activeAccountNumber = null
      }
      if (command === 'cswap' && args[0] === 'switch') activeAccountNumber = Number(args[1])
      return { stdout: '', stderr: '' }
    })
    const { runtime, supervisor } = setup({ execFile })

    await expect(runtime.apply({
      provider: 'claude',
      payload: claudeOauthPayload([{
        email: 'new-company@example.com', organizationUuid: 'new-org',
      }]),
    })).resolves.toMatchObject({ provider: 'claude', configured: true })

    expect(execFile).toHaveBeenCalledWith(
      'cswap', ['remove', '1'], expect.objectContaining({ input: 'y\n' }),
    )
    expect(execFile).toHaveBeenCalledWith(
      'cswap', ['switch', '2', '--force', '--json'], expect.anything(),
    )
    expect(accounts).toEqual([
      { number: 2, email: 'new-company@example.com', organizationUuid: 'new-org', usageStatus: 'ok' },
    ])
    const importCallOrder = execFile.mock.invocationCallOrder[
      execFile.mock.calls.findIndex(([, args]) => args[0] === 'import')
    ]
    expect(supervisor.stop.mock.invocationCallOrder[0]).toBeLessThan(importCallOrder)
    expect(supervisor.stop).toHaveBeenCalledBefore(supervisor.enable)
  })

  it('does not accept a usable prior OAuth account for an unusable imported bundle', async () => {
    let activeAccountNumber: number | null = 1
    let accounts = [
      { number: 1, email: 'old-company@example.com', organizationUuid: 'old-org', usageStatus: 'ok' },
      { number: 2, email: 'new-company@example.com', organizationUuid: 'new-org', usageStatus: 'relogin_required' },
    ]
    const execFile = vi.fn(async (
      command: string,
      args: string[],
      options?: { input?: string },
    ) => {
      if (command === 'cswap' && args[0] === '--version') {
          return { stdout: 'cswap 0.27.0b1', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'list') {
        return {
          stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber, accounts }),
          stderr: '',
        }
      }
      if (command === 'cswap' && args[0] === 'remove' && options?.input === 'y\n') {
        const removed = Number(args[1])
        accounts = accounts.filter((account) => account.number !== removed)
        if (activeAccountNumber === removed) activeAccountNumber = null
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime, supervisor } = setup({ execFile })

    await expect(runtime.apply({
      provider: 'claude',
      payload: claudeOauthPayload([{
        email: 'new-company@example.com', organizationUuid: 'new-org',
      }]),
    })).rejects.toMatchObject({ kind: 'CLAUDE_APPLY_RELOGIN_REQUIRED' })

    expect(accounts).toEqual([
      { number: 2, email: 'new-company@example.com', organizationUuid: 'new-org', usageStatus: 'relogin_required' },
    ])
    expect(supervisor.enable).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'every imported account requires login',
      statuses: [{ usageStatus: 'relogin_required' }, { usageStatus: 'relogin_required' }],
      kind: 'CLAUDE_APPLY_RELOGIN_REQUIRED',
    },
    {
      name: 'the only enabled imported account requires login',
      statuses: [{ usageStatus: 'relogin_required' }, { usageStatus: 'ok', disabled: true }],
      kind: 'CLAUDE_APPLY_RELOGIN_REQUIRED',
    },
    {
      name: 'only some imported accounts require login',
      statuses: [{ usageStatus: 'relogin_required' }, { usageStatus: 'rate_limited' }],
      kind: 'CLAUDE_APPLY_VERIFICATION_FAILED',
    },
    {
      name: 'every imported account is disabled',
      statuses: [
        { usageStatus: 'relogin_required', disabled: true },
        { usageStatus: 'relogin_required', disabled: true },
      ],
      kind: 'CLAUDE_APPLY_VERIFICATION_FAILED',
    },
  ])('reports $kind when $name', async ({ statuses, kind }) => {
    const accounts = statuses.map((status, index) => ({
      number: index + 1,
      email: `account-${index + 1}@example.com`,
      organizationUuid: 'org-a',
      ...status,
    }))
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'cswap' && args[0] === '--version') {
          return { stdout: 'cswap 0.27.0b1', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'list') {
        return {
          stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: null, accounts }),
          stderr: '',
        }
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime, supervisor } = setup({ execFile })

    await expect(runtime.apply({
      provider: 'claude',
      payload: claudeOauthPayload(accounts.map(({ email }) => ({ email, organizationUuid: 'org-a' }))),
    })).rejects.toMatchObject({ kind })

    expect(supervisor.enable).not.toHaveBeenCalled()
  })

  it('reports relogin required when the imported account expires after switching to it', async () => {
    let switched = false
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'cswap' && args[0] === '--version') {
          return { stdout: 'cswap 0.27.0b1', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'switch') switched = true
      if (command === 'cswap' && args[0] === 'list') {
        return {
          stdout: JSON.stringify({
            schemaVersion: 1,
            activeAccountNumber: switched ? 1 : null,
            accounts: [{
              number: 1, email: 'owner@example.com', organizationUuid: 'org-a',
              usageStatus: switched ? 'relogin_required' : 'ok',
            }],
          }),
          stderr: '',
        }
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime, supervisor } = setup({ execFile })

    await expect(runtime.apply({
      provider: 'claude',
      payload: claudeOauthPayload([{ email: 'owner@example.com', organizationUuid: 'org-a' }]),
    })).rejects.toMatchObject({ kind: 'CLAUDE_APPLY_RELOGIN_REQUIRED' })

    expect(execFile).toHaveBeenCalledWith(
      'cswap', ['switch', '1', '--force', '--json'], expect.anything(),
    )
    expect(supervisor.enable).not.toHaveBeenCalled()
  })

  it('activates an imported Claude API key, removes prior accounts, and stops OAuth rotation', async () => {
    let activeAccountNumber: number | null = 1
    let accounts = [
      { number: 1, email: 'oauth@example.com', usageStatus: 'ok' },
      { number: 2, email: 'api-key-1@token.local', usageStatus: 'api_key' },
    ]
    const execFile = vi.fn(async (
      command: string,
      args: string[],
      options?: { input?: string },
    ) => {
      if (command === 'cswap' && args[0] === '--version') {
          return { stdout: 'cswap 0.27.0b1', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'list') {
        return {
          stdout: JSON.stringify({
            schemaVersion: 1,
            activeAccountNumber,
            accounts,
          }),
          stderr: '',
        }
      }
      if (command === 'cswap' && args[0] === 'switch') activeAccountNumber = Number(args[1])
      if (command === 'cswap' && args[0] === 'remove' && options?.input === 'y\n') {
        const removed = Number(args[1])
        accounts = accounts.filter((account) => account.number !== removed)
        if (activeAccountNumber === removed) activeAccountNumber = null
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime, supervisor } = setup({ execFile })
    const payload = JSON.stringify({
      version: 1,
      encrypted: false,
      activeAccountNumber: 1,
      accounts: [{
        number: 1,
        email: 'api-key-1@token.local',
        credentials: `sk-ant-api${'a'.repeat(20)}`,
        config: { oauthAccount: { emailAddress: 'api-key-1@token.local' } },
      }],
    })

    await expect(runtime.apply({ provider: 'claude', payload })).resolves.toMatchObject({
      provider: 'claude', configured: true, credentialKind: 'api_key',
    })

    expect(execFile).toHaveBeenCalledWith(
      'cswap', ['switch', '2', '--force', '--json'], expect.anything(),
    )
    expect(execFile).toHaveBeenCalledWith(
      'cswap', ['remove', '1'], expect.objectContaining({ input: 'y\n' }),
    )
    expect(execFile.mock.calls.filter(([, args]) => args[0] === 'list')).toHaveLength(3)
    expect(supervisor.stop).toHaveBeenCalledOnce()
    expect(supervisor.enable).not.toHaveBeenCalled()
  })

  it('rejects imported Claude credentials when every account requires login', async () => {
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'cswap' && args[0] === '--version') {
        return { stdout: 'cswap 0.27.0b1', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'list') {
        return {
          stdout: JSON.stringify({
            schemaVersion: 1,
            activeAccountNumber: null,
            accounts: [{
              number: 1,
              email: 'expired@example.com',
              disabled: false,
              usageStatus: 'relogin_required',
            }],
          }),
          stderr: '',
        }
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime, supervisor } = setup({ execFile })

    await expect(runtime.apply({ provider: 'claude', payload: '{}' }))
      .rejects.toMatchObject({ kind: 'CLAUDE_APPLY_VERIFICATION_FAILED' })

    expect(execFile.mock.calls.some(([, args]) => args[0] === 'switch')).toBe(false)
    expect(supervisor.enable).not.toHaveBeenCalled()
  })

  // aplus-dev-studio#6800: the offline enterprise bundle is the only source of claude-swap on a customer PC.
  it('uses the bundled claude-swap and never reaches for uv', async () => {
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'uv') throw new AiCredentialRuntimeError('COMMAND_NOT_AVAILABLE')
      if (command === 'cswap' && args[0] === '--version') return { stdout: 'cswap 0.27.0b4', stderr: '' }
      if (command === 'cswap' && args[0] === 'list') return { stdout: configuredClaudeList, stderr: '' }
      return { stdout: '', stderr: '' }
    })
    const { runtime } = setup({ execFile, claudeSwapBundled: () => true })

    await runtime.apply({ provider: 'claude', payload: '{}' })

    expect(execFile.mock.calls.some(([command]) => command === 'uv')).toBe(false)
  })

  it('reports a bundled claude-swap that does not answer instead of installing one', async () => {
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'cswap' && args[0] === '--version') throw new AiCredentialRuntimeError('COMMAND_FAILED')
      if (command === 'cswap' && args[0] === 'list') return { stdout: configuredClaudeList, stderr: '' }
      return { stdout: '', stderr: '' }
    })
    const { runtime } = setup({ execFile, claudeSwapBundled: () => true })

    await expect(runtime.apply({ provider: 'claude', payload: '{}' })).rejects.toMatchObject({ kind: 'CLAUDE_SWAP_BUNDLE_UNAVAILABLE' })
    expect(execFile.mock.calls.some(([command]) => command === 'uv')).toBe(false)
  })

  // The bundle ships Python 3.13; `-P` needs 3.11 or later, which macOS's /usr/bin/python3 (3.9) is not.
  const modernPython = ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3'].find((candidate) => {
    try { return execFileSync(candidate, ['-P', '-c', 'print(1)'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === '1' } catch { return false }
  })
  it.skipIf(!modernPython)('runs cswap through the bundled Python for callers outside the daemon routing', async () => {
    const bundle = await mkdtemp(join(tmpdir(), 'claude-swap-bundle-'))
    const { mkdir: makeDir, symlink } = await import('node:fs/promises')
    await makeDir(join(bundle, 'python', 'bin'), { recursive: true })
    await symlink(modernPython!, join(bundle, 'python', 'bin', 'python3'))
    await makeDir(join(bundle, 'site-packages', 'claude_swap'), { recursive: true })
    await writeTestFile(join(bundle, 'site-packages', 'claude_swap', '__init__.py'), '')
    await writeTestFile(join(bundle, 'site-packages', 'claude_swap', '__main__.py'), 'import os, sys\nprint("cswap 0.27.0b4", os.environ.get("PYTHONNOUSERSITE"), " ".join(sys.argv[1:]))\n')
    await writeTestFile(join(bundle, 'runtime.json'), JSON.stringify({ version: '0.27.0b4', python: 'python/bin/python3', sitePackages: 'site-packages' }))
    const previous = process.env.HAPPY_CLAUDE_SWAP_RUNTIME
    process.env.HAPPY_CLAUDE_SWAP_RUNTIME = join(bundle, 'runtime.json')
    try {
      claudeSwapPython.forget()
      const result = await runAiCredentialCommand('cswap', ['bundle-routing-probe', 'x'], { timeoutMs: 30_000 })
      expect(result.stdout.trim()).toBe('cswap 0.27.0b4 1 bundle-routing-probe x')
    } finally {
      if (previous === undefined) delete process.env.HAPPY_CLAUDE_SWAP_RUNTIME
      else process.env.HAPPY_CLAUDE_SWAP_RUNTIME = previous
      claudeSwapPython.forget()
      await removeTestDirectory(bundle, { recursive: true, force: true })
    }
  })

  it('pins the same claude-swap version the enterprise bundle ships', async () => {
    const pins = JSON.parse(await readTestFile(join(__dirname, '..', '..', 'scripts', 'enterprise-claude-swap.json'), 'utf8'))
    expect(pins.claudeSwap.version).toBe(CLAUDE_SWAP_VERSION)
    expect(pins.claudeSwap.wheels.some((wheel: { url: string }) => wheel.url.endsWith(`/saycode_claude_swap-${CLAUDE_SWAP_VERSION}-py3-none-any.whl`))).toBe(true)
  })

  it('installs the managed claude-swap version when the current version differs', async () => {
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'cswap' && args[0] === '--version') {
        return { stdout: 'claude-swap 0.24.0', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'list') {
        return { stdout: configuredClaudeList, stderr: '' }
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime } = setup({ execFile })

    await runtime.apply({ provider: 'claude', payload: '{}' })

    expect(execFile).toHaveBeenCalledWith('uv', [
      'tool', 'install', 'saycode-claude-swap==0.27.0b4', '--python', '>=3.12', '--force',
    ], expect.anything())
  })

  it('installs claude-swap with a physical uv Python when Windows refuses the version link', async () => {
    const root = 'C:/Users/saycode test/AppData/Roaming/uv/python'
    const physical = join(root, 'cpython-3.12.13-windows-x86_64-none', 'python.exe')
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'uv' && args[0] === 'python' && args[1] === 'find') {
        throw new AiCredentialRuntimeError('COMMAND_FAILED')
      }
      if (command === 'uv' && args[0] === 'python' && args[1] === 'dir') {
        return { stdout: `${root}\r\n`, stderr: '' }
      }
      if (command === physical && args[0] === '--version') {
        return { stdout: 'Python 3.12.13', stderr: '' }
      }
      if (command === 'cswap' && args[0] === '--version') {
        return { stdout: 'cswap 0.24.0', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'list') {
        return { stdout: configuredClaudeList, stderr: '' }
      }
      if (args[0] === '--version' && command !== 'uv') throw new AiCredentialRuntimeError('COMMAND_NOT_AVAILABLE')
      return { stdout: '', stderr: '' }
    })
    const readdir = vi.fn(async (path: string) => (path === root
      ? ['.lock', 'cpython-3.12-windows-x86_64-none', 'cpython-3.12.13-windows-x86_64-none']
      : []))
    const { runtime } = setup({ execFile, readdir })

    await runtime.apply({ provider: 'claude', payload: '{}' })

    expect(execFile).toHaveBeenCalledWith('uv', [
      'tool', 'install', 'saycode-claude-swap==0.27.0b4', '--python', physical, '--force',
    ], expect.anything())
  })

  it.each(['cswap 0.27.0b1', 'cswap 0.28.0', 'claude-swap 0.27.0'])('keeps installed %s instead of downgrading to the pin', async version => {
    const base = setup().execFile
    const execFile = vi.fn(async (command: string, args: string[], options?: object) => (
      command === 'cswap' && args[0] === '--version' ? { stdout: version, stderr: '' } : base(command, args, options)))
    const { runtime } = setup({ execFile })
    await runtime.apply({ provider: 'claude', payload: '{}' })
    expect(execFile.mock.calls.some(([command, args]) => command === 'uv' && args[0] === 'tool')).toBe(false)
  })

  it('keeps the uv Python failure when no physical Python 3.12+ installation runs', async () => {
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'uv' && args[0] === 'python' && args[1] === 'find') {
        throw new AiCredentialRuntimeError('COMMAND_FAILED')
      }
      if (command === 'uv' && args[0] === 'python' && args[1] === 'dir') {
        return { stdout: '/uv/python\n', stderr: '' }
      }
      if (args[0] === '--version' && command !== 'uv') throw new AiCredentialRuntimeError('COMMAND_FAILED')
      return { stdout: '', stderr: '' }
    })
    const readdir = vi.fn(async () => ['cpython-3.11.9-windows-x86_64-none', 'cpython-3.12.13-windows-x86_64-none'])
    const { runtime } = setup({ execFile, readdir })

    await expect(runtime.apply({ provider: 'claude', payload: '{}' }))
      .rejects.toMatchObject({ kind: 'COMMAND_FAILED' })
    expect(execFile).not.toHaveBeenCalledWith('uv', expect.arrayContaining(['tool', 'install']), expect.anything())
    expect(execFile).not.toHaveBeenCalledWith(join('/uv/python', 'cpython-3.11.9-windows-x86_64-none', 'python.exe'), expect.anything())
  })

  it('does not accept a version string that merely contains the managed version', async () => {
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'cswap' && args[0] === '--version') {
        return { stdout: 'claude-swap 0.27.0b0', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'list') {
        return { stdout: configuredClaudeList, stderr: '' }
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime } = setup({ execFile })

    await runtime.apply({ provider: 'claude', payload: '{}' })

    expect(execFile).toHaveBeenCalledWith('uv', [
      'tool', 'install', 'saycode-claude-swap==0.27.0b4', '--python', '>=3.12', '--force',
    ], expect.anything())
  })

  it('atomically applies Codex auth with mode 0600 and reports only login status', async () => {
    const chmod = vi.fn(async () => undefined)
    const { runtime, files, calls } = setup({ chmod })
    files.set('/home/operator/.codex/auth.json', '{"OPENAI_API_KEY":"old"}')

    await expect(runtime.apply({
      provider: 'codex', payload: '{"OPENAI_API_KEY":"new-secret"}',
    })).resolves.toEqual({
      provider: 'codex', configured: true, status: 'authenticated', applyGeneration: 1,
    })

    expect(files.get('/home/operator/.codex/auth.json')).toBe('{"OPENAI_API_KEY":"new-secret"}')
    expect(files.has('/home/operator/.codex/auth.json.happy-backup')).toBe(false)
    expect(chmod).toHaveBeenCalledWith('/home/operator/.codex/auth.json', 0o600)
    expect(calls.at(-1)).toEqual({ command: 'codex', args: ['login', 'status'] })
    expect(JSON.stringify(calls)).not.toContain('new-secret')
  })

  it('preserves the existing Codex auth when the backup cannot be created', async () => {
    let files!: Map<string, string>
    const rename = vi.fn(async (from: string, to: string) => {
      if (from.endsWith('ai-credential-apply-generations.json.happy-tmp')) {
        files.set(to, files.get(from)!)
        files.delete(from)
        return
      }
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
    })
    const configured = setup({ rename })
    files = configured.files
    const { runtime } = configured
    files.set('/home/operator/.codex/auth.json', '{"OPENAI_API_KEY":"old"}')

    await expect(runtime.apply({
      provider: 'codex', payload: '{"OPENAI_API_KEY":"new-secret"}',
    })).rejects.toMatchObject({
      kind: 'CODEX_BACKUP_FAILED',
      message: 'AI credential operation failed (CODEX_BACKUP_FAILED) [applyGeneration=1]',
    })
    expect(files.get('/home/operator/.codex/auth.json')).toBe('{"OPENAI_API_KEY":"old"}')
  })

  it('restores the existing Codex auth when successful-apply backup cleanup fails', async () => {
    let files!: Map<string, string>
    const configured = setup({
      rm: vi.fn(async (path: string) => {
        if (path.endsWith('auth.json.happy-backup')) throw new Error('permission denied')
        files.delete(path)
      }),
    })
    files = configured.files
    files.set('/home/operator/.codex/auth.json', '{"OPENAI_API_KEY":"old"}')

    await expect(configured.runtime.apply({
      provider: 'codex', payload: '{"OPENAI_API_KEY":"new-secret"}',
    })).rejects.toMatchObject({ kind: 'CODEX_BACKUP_CLEANUP_FAILED' })
    expect(files.get('/home/operator/.codex/auth.json')).toBe('{"OPENAI_API_KEY":"old"}')
    expect(files.has('/home/operator/.codex/auth.json.happy-backup')).toBe(false)
  })

  it('removes a stale Codex backup after applying without a current auth file', async () => {
    const { runtime, files } = setup()
    files.set('/home/operator/.codex/auth.json.happy-backup', '{"OPENAI_API_KEY":"stale"}')

    await expect(runtime.apply({
      provider: 'codex', payload: '{"OPENAI_API_KEY":"new-secret"}',
    })).resolves.toEqual({
      provider: 'codex', configured: true, status: 'authenticated', applyGeneration: 1,
    })
    expect(files.get('/home/operator/.codex/auth.json')).toBe('{"OPENAI_API_KEY":"new-secret"}')
    expect(files.has('/home/operator/.codex/auth.json.happy-backup')).toBe(false)
  })

  it('restores a stale Codex backup when its cleanup fails', async () => {
    let files!: Map<string, string>
    const configured = setup({
      rm: vi.fn(async (path: string) => {
        if (path.endsWith('auth.json.happy-backup')) throw new Error('permission denied')
        files.delete(path)
      }),
    })
    files = configured.files
    files.set('/home/operator/.codex/auth.json.happy-backup', '{"OPENAI_API_KEY":"stale"}')

    await expect(configured.runtime.apply({
      provider: 'codex', payload: '{"OPENAI_API_KEY":"new-secret"}',
    })).rejects.toMatchObject({ kind: 'CODEX_BACKUP_CLEANUP_FAILED' })
    expect(files.get('/home/operator/.codex/auth.json')).toBe('{"OPENAI_API_KEY":"stale"}')
    expect(files.has('/home/operator/.codex/auth.json.happy-backup')).toBe(false)
  })

  it('restores the existing Codex auth when backup permission tightening fails', async () => {
    const chmod = vi.fn(async (path: string) => {
      if (path.endsWith('auth.json.happy-backup')) throw new Error('permission denied')
    })
    const { runtime, files } = setup({ chmod })
    files.set('/home/operator/.codex/auth.json', '{"OPENAI_API_KEY":"old"}')

    await expect(runtime.apply({
      provider: 'codex', payload: '{"OPENAI_API_KEY":"new-secret"}',
    })).rejects.toMatchObject({ kind: 'CODEX_BACKUP_FAILED' })
    expect(files.get('/home/operator/.codex/auth.json')).toBe('{"OPENAI_API_KEY":"old"}')
    expect(files.has('/home/operator/.codex/auth.json.happy-backup')).toBe(false)
  })

  it('serializes concurrent applies so credential file replacements cannot overlap', async () => {
    let releaseFirst!: () => void
    const firstStatusBlocked = new Promise<void>((resolve) => { releaseFirst = resolve })
    let statusCalls = 0
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'codex' && args[0] === 'login') {
        statusCalls += 1
        if (statusCalls === 1) await firstStatusBlocked
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime, files } = setup({ execFile })
    files.set('/home/operator/.codex/auth.json', '{"OPENAI_API_KEY":"old"}')

    const first = runtime.apply({ provider: 'codex', payload: '{"OPENAI_API_KEY":"one"}' })
    await vi.waitFor(() => expect(statusCalls).toBe(1))
    const second = runtime.apply({ provider: 'codex', payload: '{"OPENAI_API_KEY":"two"}' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(statusCalls).toBe(1)

    releaseFirst()
    const [firstResult, secondResult] = await Promise.all([first, second])
    expect(statusCalls).toBe(2)
    expect(files.get('/home/operator/.codex/auth.json')).toBe('{"OPENAI_API_KEY":"two"}')
    expect(firstResult).toMatchObject({ applyGeneration: 1 })
    expect(secondResult).toMatchObject({ applyGeneration: 2 })
    expect(JSON.parse(files.get('/home/operator/.happy/ai-credential-apply-generations.json')!))
      .toEqual({ version: 1, generations: { codex: 2 } })
  })

  it('advances a restored apply counter to the current clock epoch', async () => {
    const now = 1_700_000_000_000
    const { runtime, files } = setup({ now: () => now })
    files.set('/home/operator/.happy/ai-credential-apply-generations.json', JSON.stringify({
      version: 1,
      generations: { codex: 7 },
    }))

    await expect(runtime.apply({
      provider: 'codex', payload: '{"OPENAI_API_KEY":"new-secret"}',
    })).resolves.toMatchObject({ applyGeneration: now * 1000 })
    expect(JSON.parse(files.get('/home/operator/.happy/ai-credential-apply-generations.json')!))
      .toEqual({ version: 1, generations: { codex: now * 1000 } })
  })

  it('serializes capture behind an in-progress credential replacement', async () => {
    let releaseWrite!: () => void
    const writeBlocked = new Promise<void>((resolve) => { releaseWrite = resolve })
    let tempWriteStarted = false
    let files!: Map<string, string>
    const configured = setup({
      writeFile: vi.fn(async (path: string, content: string) => {
        if (path.endsWith('openai-codex-accounts.json.happy-tmp')) {
          tempWriteStarted = true
          await writeBlocked
        }
        files.set(path, content)
      }),
    })
    files = configured.files

    const apply = configured.runtime.apply({
      provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()),
    })
    await vi.waitFor(() => expect(tempWriteStarted).toBe(true))
    let captureSettled = false
    const capture = configured.runtime.capture({ provider: 'codex' })
      .finally(() => { captureSettled = true })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(captureSettled).toBe(false)

    releaseWrite()
    await apply
    const captured = await capture
    expect(captured.provider).toBe('codex')
    expect(JSON.parse(captured.payload)).toMatchObject({
      kind: 'codex-multi-auth',
      packageVersion: '2.16.0',
      accounts: { version: 3 },
      settings: { pluginConfig: { schedulingStrategy: 'sequential' } },
    })
  })

  it('orders rotation changes after an in-progress Claude apply', async () => {
    let releaseList!: () => void
    const listBlocked = new Promise<void>((resolve) => { releaseList = resolve })
    const events: string[] = []
    const supervisor = {
      enable: vi.fn(async () => { events.push('enable') }),
      stop: vi.fn(async () => { events.push('stop') }),
      status: vi.fn(() => ({ state: 'running' as const, lastErrorKind: null })),
    }
    const execFile = vi.fn(async (command: string, args: string[]) => {
      if (command === 'cswap' && args[0] === '--version') {
        return { stdout: 'claude-swap 0.27.0b1', stderr: '' }
      }
      if (command === 'cswap' && args[0] === 'list') {
        events.push('verify')
        await listBlocked
        return { stdout: configuredClaudeList, stderr: '' }
      }
      return { stdout: '', stderr: '' }
    })
    const { runtime } = setup({ execFile, supervisor })

    const apply = runtime.apply({ provider: 'claude', payload: '{}' })
    await vi.waitFor(() => expect(events).toEqual(['verify']))
    const stop = runtime.rotation({ action: 'stop' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(events).toEqual(['verify'])

    releaseList()
    await Promise.all([apply, stop])
    expect(events).toEqual(['verify', 'enable', 'stop'])
  })

  it('restores Codex auth and reports rollback failure when temporary cleanup fails', async () => {
    let files!: Map<string, string>
    const configured = setup({
      execFile: vi.fn(async (command: string) => {
        if (command === 'codex') throw new Error('not authenticated')
        return { stdout: '', stderr: '' }
      }),
      rm: vi.fn(async (path: string) => {
        if (path.endsWith('.auth.json.happy-tmp')) throw new Error('cleanup failed')
        files.delete(path)
      }),
    })
    files = configured.files
    files.set('/home/operator/.codex/auth.json', '{"OPENAI_API_KEY":"old"}')

    await expect(configured.runtime.apply({
      provider: 'codex', payload: '{"OPENAI_API_KEY":"new"}',
    })).rejects.toMatchObject({ kind: 'CODEX_APPLY_ROLLBACK_FAILED' })
    expect(files.get('/home/operator/.codex/auth.json')).toBe('{"OPENAI_API_KEY":"old"}')
  })

  it('reports rollback failure when a rejected Codex auth cannot be removed', async () => {
    let files!: Map<string, string>
    const configured = setup({
      execFile: vi.fn(async (command: string) => {
        if (command === 'codex') throw new Error('not authenticated')
        return { stdout: '', stderr: '' }
      }),
      rm: vi.fn(async (path: string) => {
        if (path.endsWith('/auth.json')) throw new Error('permission denied')
        files.delete(path)
      }),
    })
    files = configured.files

    await expect(configured.runtime.apply({
      provider: 'codex', payload: '{"OPENAI_API_KEY":"rejected"}',
    })).rejects.toMatchObject({ kind: 'CODEX_APPLY_ROLLBACK_FAILED' })
    expect(files.get('/home/operator/.codex/auth.json')).toBe('{"OPENAI_API_KEY":"rejected"}')
  })

  it('preserves a concrete Codex command error after restoring the previous auth', async () => {
    const { runtime, files } = setup({
      execFile: vi.fn(async (command: string) => {
        if (command === 'codex') throw new AiCredentialRuntimeError('COMMAND_NOT_AVAILABLE')
        return { stdout: '', stderr: '' }
      }),
    })
    files.set('/home/operator/.codex/auth.json', '{"OPENAI_API_KEY":"old"}')

    await expect(runtime.apply({
      provider: 'codex', payload: '{"OPENAI_API_KEY":"new"}',
    })).rejects.toMatchObject({ kind: 'COMMAND_NOT_AVAILABLE' })
    expect(files.get('/home/operator/.codex/auth.json')).toBe('{"OPENAI_API_KEY":"old"}')
  })

  it('redacts Claude account status instead of returning command output', async () => {
    const { runtime } = setup()

    await expect(runtime.status({ provider: 'claude' })).resolves.toEqual({
      provider: 'claude',
      configured: true,
      accountCount: 1, activeAccountStatus: 'unknown', usableAccountCount: 0, reloginRequiredAccountCount: 0,
      credentialKind: 'oauth',
      activeAccount: 'o***@example.com',
      rotation: { state: 'running', lastErrorKind: null },
    })
  })

  it('reports an active Claude API key as rotation-not-applicable', async () => {
    const { runtime, supervisor } = setup({
      execFile: vi.fn(async () => ({
        stdout: JSON.stringify({
          schemaVersion: 1,
          activeAccountNumber: 2,
          accounts: [{
            number: 2,
            email: 'api-key-aabbcc@token.local',
            usageStatus: 'api_key',
          }],
        }),
        stderr: '',
      })),
    })

    await expect(runtime.status({ provider: 'claude' })).resolves.toEqual({
      provider: 'claude',
      configured: true,
      accountCount: 1, activeAccountStatus: 'api-key', usableAccountCount: 1, reloginRequiredAccountCount: 0,
      credentialKind: 'api_key',
      activeAccount: 'a***@token.local',
      rotation: { state: 'not-applicable', lastErrorKind: null },
    })
    await expect(runtime.rotation({ action: 'start' })).resolves.toMatchObject({
      credentialKind: 'api_key',
      rotation: { state: 'not-applicable' },
    })
    expect(supervisor.enable).not.toHaveBeenCalled()
    expect(supervisor.stop).toHaveBeenCalledOnce()
  })

  it('reports managed Codex routing with the least-remaining active account masked', async () => {
    const { runtime, files } = setup({
      codexProxyStatus: vi.fn(() => ({ activeRoutes: 1 })),
      execFile: vi.fn(async (command: string, args: string[]) => {
        if (command === 'codex-multi-auth' && args[0] === '--version') {
          return { stdout: '2.16.0\n', stderr: '' }
        }
        if (command === 'npm' && args[0] === 'root') {
          return { stdout: '/global/node_modules\n', stderr: '' }
        }
        return { stdout: '', stderr: '' }
      }),
    })
    const bundle = codexMultiAuthBundle()
    bundle.accounts.accounts = [
      bundle.accounts.accounts[1]!,
      bundle.accounts.accounts[2]!,
      bundle.accounts.accounts[0]!,
    ]
    files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(bundle.accounts))
    files.set('/home/operator/.codex/multi-auth/settings.json', JSON.stringify({
      version: 1,
      pluginConfig: {
        codexRuntimeRotationProxy: true,
        schedulingStrategy: 'sequential',
        preemptiveQuotaEnabled: true,
        preemptiveQuotaRemainingPercent5h: 5,
        preemptiveQuotaRemainingPercent7d: 5,
        routingMutex: 'enabled',
        sessionAffinity: false,
        pidOffsetEnabled: false,
      },
    }))
    files.set('/home/operator/.codex/multi-auth/quota-cache.json', JSON.stringify({
      version: 1,
      byAccountId: {
        'account-a': { primary: { usedPercent: 40 }, secondary: { usedPercent: 20 } },
        'account-b': { primary: { usedPercent: 90 }, secondary: { usedPercent: 70 } },
        'account-c': { primary: { usedPercent: 60 }, secondary: { usedPercent: 30 } },
      },
    }))

    await expect(runtime.status({ provider: 'codex' })).resolves.toEqual({
      provider: 'codex',
      configured: true,
      accountCount: 3,
      activeAccount: 'b***@example.com',
      rotation: {
        state: 'running',
        lastErrorKind: null,
        strategy: 'sequential',
        threshold5h: 5,
        threshold7d: 5,
      },
    })
  })

  it('does not report direct Codex execution as routed rotation', async () => {
    const configured = setup({ codexProxyStatus: vi.fn(() => ({ activeRoutes: 0 })) })
    const bundle = codexMultiAuthBundle()
    configured.files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(bundle.accounts))
    configured.files.set('/home/operator/.codex/multi-auth/settings.json', JSON.stringify({
      version: 1,
      pluginConfig: {
        codexRuntimeRotationProxy: true,
        schedulingStrategy: 'sequential',
        preemptiveQuotaEnabled: true,
        preemptiveQuotaRemainingPercent5h: 5,
        preemptiveQuotaRemainingPercent7d: 5,
        routingMutex: 'enabled',
        sessionAffinity: false,
        pidOffsetEnabled: false,
      },
    }))
    configured.files.set('/home/operator/.codex/multi-auth/quota-cache.json', JSON.stringify({
      version: 1,
      byAccountId: Object.fromEntries(bundle.accounts.accounts.map((account) => [
        account.accountId,
        { primary: { usedPercent: 50 }, secondary: { usedPercent: 40 } },
      ])),
    }))

    await expect(configured.runtime.status({ provider: 'codex' })).resolves.toMatchObject({
      rotation: { state: 'not-routed' },
    })
  })

  it('reports unknown Codex quota without guessing a rotation account', async () => {
    const configured = setup({ codexProxyStatus: vi.fn(() => ({ activeRoutes: 1 })) })
    const bundle = codexMultiAuthBundle()
    configured.files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(bundle.accounts))
    configured.files.set('/home/operator/.codex/multi-auth/settings.json', JSON.stringify({
      version: 1,
      pluginConfig: {
        codexRuntimeRotationProxy: true,
        schedulingStrategy: 'sequential',
        preemptiveQuotaEnabled: true,
        preemptiveQuotaRemainingPercent5h: 5,
        preemptiveQuotaRemainingPercent7d: 5,
        routingMutex: 'enabled',
        sessionAffinity: false,
        pidOffsetEnabled: false,
      },
    }))

    await expect(configured.runtime.status({ provider: 'codex' })).resolves.toMatchObject({
      accountCount: 3,
      rotation: { state: 'quota-unknown' },
    })
  })

  it('rejects Codex status when the npm-global runtime package is missing', async () => {
    const configured = setup()
    configured.files.delete('/global/node_modules/codex-multi-auth/package.json')
    const bundle = codexMultiAuthBundle()
    configured.files.set('/home/operator/.codex/multi-auth/openai-codex-accounts.json', JSON.stringify(bundle.accounts))
    configured.files.set('/home/operator/.codex/multi-auth/settings.json', JSON.stringify(bundle.settings))

    await expect(configured.runtime.status({ provider: 'codex' })).rejects.toMatchObject({
      kind: 'CODEX_MULTI_AUTH_VERSION_MISMATCH',
    })
  })

  it('reports an empty Claude account list as not configured', async () => {
    const { runtime } = setup({
      execFile: vi.fn(async () => ({
        stdout: '{"schemaVersion":1,"activeAccountNumber":null,"accounts":[]}',
        stderr: '',
      })),
    })

    await expect(runtime.status({ provider: 'claude' })).resolves.toMatchObject({
      provider: 'claude',
      configured: false,
      activeAccount: null,
    })
  })

  it('bootstraps claude-swap before starting rotation directly', async () => {
    const { runtime, calls, supervisor } = setup()

    await runtime.rotation({ action: 'start' })

    expect(calls.map(({ command, args }) => [command, args])).toEqual([
      ['cswap', ['--version']],
      ['cswap', ['config', 'set', 'autoswitch.threshold', '95']],
      ['cswap', ['config', 'set', 'autoswitch.strategy', 'consume-first']],
      ['cswap', ['list', '--json']],
    ])
    expect(supervisor.enable).toHaveBeenCalledOnce()
  })

  it('redacts unexpected dependency errors at the RPC boundary', async () => {
    const { runtime } = setup({
      makeTempDir: vi.fn(async () => { throw new Error('token=secret-value') }),
    })

    const error = await runtime.apply({ provider: 'claude', payload: '{}' }).catch((caught) => caught)
    expect(error).toMatchObject({ kind: 'CLAUDE_APPLY_FAILED' })
    expect(String(error)).not.toContain('secret-value')
  })

  it('rejects malformed Claude list output instead of reporting configured', async () => {
    const { runtime } = setup({
      execFile: vi.fn(async () => ({ stdout: '{"schemaVersion":1,"error":{"message":"secret"}}', stderr: '' })),
    })

    await expect(runtime.status({ provider: 'claude' })).rejects.toMatchObject({
      kind: 'CLAUDE_STATUS_INVALID',
    })
  })

  it('rejects malformed Claude account identity fields', async () => {
    const { runtime } = setup({
      execFile: vi.fn(async () => ({
        stdout: JSON.stringify({
          schemaVersion: 1,
          activeAccountNumber: 1,
          accounts: [{ number: 1, email: 'owner@example.com', organizationUuid: 42 }],
        }),
        stderr: '',
      })),
    })

    await expect(runtime.status({ provider: 'claude' })).rejects.toMatchObject({
      kind: 'CLAUDE_STATUS_INVALID',
    })
  })

  it('rejects duplicate Claude account slot numbers', async () => {
    const { runtime } = setup({
      execFile: vi.fn(async () => ({
        stdout: JSON.stringify({
          schemaVersion: 1,
          activeAccountNumber: 1,
          accounts: [
            { number: 1, email: 'first@example.com', organizationUuid: 'first-org' },
            { number: 1, email: 'second@example.com', organizationUuid: 'second-org' },
          ],
        }),
        stderr: '',
      })),
    })

    await expect(runtime.status({ provider: 'claude' })).rejects.toMatchObject({
      kind: 'CLAUDE_STATUS_INVALID',
    })
  })

  it('rejects non-positive Claude account slot numbers', async () => {
    const { runtime } = setup({
      execFile: vi.fn(async () => ({
        stdout: JSON.stringify({
          schemaVersion: 1,
          activeAccountNumber: null,
          accounts: [{ number: 0, email: 'owner@example.com', organizationUuid: 'org' }],
        }),
        stderr: '',
      })),
    })

    await expect(runtime.status({ provider: 'claude' })).rejects.toMatchObject({
      kind: 'CLAUDE_STATUS_INVALID',
    })
  })

  it('rejects Claude account slot numbers outside the safe integer range', async () => {
    const unsafeSlot = Number.MAX_SAFE_INTEGER + 1
    const { runtime } = setup({
      execFile: vi.fn(async () => ({
        stdout: JSON.stringify({
          schemaVersion: 1,
          activeAccountNumber: unsafeSlot,
          accounts: [{
            number: unsafeSlot,
            email: 'owner@example.com',
            organizationUuid: 'org',
          }],
        }),
        stderr: '',
      })),
    })

    await expect(runtime.status({ provider: 'claude' })).rejects.toMatchObject({
      kind: 'CLAUDE_STATUS_INVALID',
    })
  })

  it('applies Claude credentials when uv is installed outside the daemon PATH', async () => {
    const baseline = setup()
    const environment = { Path: join(homedir(), 'system-bin'), UV_TOOL_BIN_DIR: '/separate-tools' }
    const spawnCommand = vi.fn((_command, _args, options) => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(),
      })
      queueMicrotask(() => {
        if (!options.env?.Path?.split(delimiter).includes(join(homedir(), '.local', 'bin'))) {
          child.emit('error', Object.assign(new Error('uv not found'), { code: 'ENOENT' }))
        } else {
          child.emit('close', 0)
        }
      })
      return child
    }) as unknown as typeof spawn
    const { runtime, supervisor } = setup({
      execFile: (command, args, options) => command === 'uv'
        ? runAiCredentialCommand(command, args, { ...options, environment }, spawnCommand)
        : baseline.execFile(command, args, options),
    })

    await expect(runtime.apply({ provider: 'claude', payload: '{"token":"never-in-argv"}' }))
      .resolves.toMatchObject({ provider: 'claude', configured: true })
    expect(supervisor.enable).toHaveBeenCalledOnce()
    expect(environment.Path).toBe(join(homedir(), 'system-bin'))
  })

  it.each([
    ['uv', {}, join(homedir(), '.local', 'bin')],
    ['uv', { UV_INSTALL_DIR: '/uv-bin', UV_TOOL_BIN_DIR: '/tool-bin' }, '/uv-bin'],
    ['uv', { XDG_BIN_HOME: '/xdg-bin', UV_TOOL_BIN_DIR: '/tool-bin' }, '/xdg-bin'],
    ['cswap', { UV_INSTALL_DIR: '/uv-bin', UV_TOOL_BIN_DIR: '/tool-bin' }, '/tool-bin'],
  ] as const)('resolves %s using its own installation directory (%j)', async (command, overrides, binDir) => {
    const environment = { Path: ['/system-bin', binDir].join(delimiter), ...overrides }
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(),
    })
    const spawnCommand = vi.fn(() => child) as unknown as typeof spawn
    const result = runAiCredentialCommand(command, ['--version'], { environment }, spawnCommand)
    child.emit('close', 0)
    await result

    expect(spawnCommand).toHaveBeenCalledWith(command, ['--version'], expect.objectContaining({
      env: { ...environment, Path: [binDir, '/system-bin'].join(delimiter) },
      windowsHide: true,
    }))
    expect(environment.Path).toBe(['/system-bin', binDir].join(delimiter))
  })

  it.each([
    ['ENOENT', 'COMMAND_NOT_AVAILABLE'],
    ['EACCES', 'COMMAND_FAILED'],
    ['EPERM', 'COMMAND_FAILED'],
    ['EINVAL', 'COMMAND_FAILED'],
  ])('reports %s from credential command startup as %s without leaking output', async (code, kind) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(),
    })
    const spawnCommand = vi.fn(() => child) as unknown as typeof spawn
    const result = runAiCredentialCommand('uv', ['--version'], {}, spawnCommand)
    child.stderr.emit('data', Buffer.from('secret-from-stderr'))
    child.emit('error', Object.assign(new Error('secret-from-error'), { code }))

    await expect(result).rejects.toMatchObject({ kind, message: `AI credential operation failed (${kind})` })
    expect(child.kill).toHaveBeenCalledWith('SIGKILL')
  })

  describe('on Windows, where a command that has exited still has a pid', () => {
    // A missing command runs as `cmd.exe /c cswap`: cross-spawn reports ENOENT only after that shell has exited with 1.
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    beforeEach(() => { Object.defineProperty(process, 'platform', { ...platform, value: 'win32' }) })
    afterEach(() => { Object.defineProperty(process, 'platform', platform) })
    const exitedCommand = (onStart: (child: EventEmitter) => void = () => {}) => ((command: string) => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(), pid: 4321, exitCode: 1, signalCode: null,
      })
      queueMicrotask(() => { if (command === 'taskkill') child.emit('close', 128); else onStart(child) })
      return child
    }) as unknown as typeof spawn

    it('tells Desktop that a cswap which is not installed is missing', async () => {
      const spawnCommand = exitedCommand(child => child.emit('error', Object.assign(new Error('spawn cswap ENOENT'), { code: 'ENOENT' })))
      const { runtime } = setup({ execFile: (command, args, options) => runAiCredentialCommand(command, args, options, spawnCommand) })

      await expect(runtime.capabilities()).resolves.toMatchObject({
        newSessionProfileBinding: false, newSessionProfileBindingReason: 'TOKEN_RUNTIME_MISSING',
      })
    })

    it('still reports an unconfirmed stop when a timed-out command may have left children running', async () => {
      await expect(runAiCredentialCommand('cswap', ['list'], { timeoutMs: 5 }, exitedCommand()))
        .rejects.toMatchObject({ kind: 'COMMAND_TREE_TERMINATION_FAILED' })
    })
  })

  it('terminates commands that exceed their timeout without returning process output', async () => {
    await expect(runAiCredentialCommand(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      { timeoutMs: 20 },
    )).rejects.toMatchObject({ kind: 'COMMAND_TIMED_OUT' })
  })

  it.skipIf(process.platform === 'win32')('terminates the native child of a one-shot CLI wrapper on timeout', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'one-shot-tree-test-'))
    const pidFile = join(directory, 'child.pid')
    let descendant = 0
    try {
      const script = `const {spawn}=require('node:child_process'); const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'}); require('node:fs').writeFileSync(process.argv[1],String(c.pid)); setInterval(()=>{},1000)`
      await expect(runAiCredentialCommand(process.execPath, ['-e', script, pidFile], { timeoutMs: 500, terminateProcessTree: true })).rejects.toMatchObject({ kind: 'COMMAND_TIMED_OUT' })
      descendant = Number(await readTestFile(pidFile, 'utf8'))
      await vi.waitFor(() => expect(() => process.kill(descendant, 0)).toThrow(), { timeout: 3000 })
    } finally {
      if (descendant > 0) { try { process.kill(descendant, 'SIGKILL') } catch {} }
      await removeTestDirectory(directory, { recursive: true, force: true })
    }
  })

  it('waits for command stdio to close before returning captured output', async () => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
    })
    const spawnCommand = vi.fn(() => child) as unknown as typeof spawn

    const result = runAiCredentialCommand('cswap', ['export', '-'], {}, spawnCommand)
    expect(spawnCommand).toHaveBeenCalledWith('cswap', ['export', '-'], {
      env: expect.any(Object),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    child.emit('exit', 0)
    child.stdout.emit('data', Buffer.from('{"complete":true}'))
    child.emit('close', 0)

    await expect(result).resolves.toEqual({ stdout: '{"complete":true}', stderr: '' })
  })

  it('pipes fixed confirmation input to interactive credential commands', async () => {
    const stdin = Object.assign(new EventEmitter(), { end: vi.fn() })
    const child = Object.assign(new EventEmitter(), {
      stdin,
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
    })
    const spawnCommand = vi.fn(() => child) as unknown as typeof spawn

    const result = runAiCredentialCommand('cswap', ['remove', '1'], {
      input: 'y\n',
    }, spawnCommand)

    expect(spawnCommand).toHaveBeenCalledWith('cswap', ['remove', '1'], {
      env: expect.any(Object),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    expect(stdin.end).toHaveBeenCalledWith('y\n')
    child.emit('close', 0)
    await expect(result).resolves.toEqual({ stdout: '', stderr: '' })
  })

  it('caps stdout and stderr independently so diagnostics do not consume the payload budget', async () => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
    })
    const spawnCommand = vi.fn(() => child) as unknown as typeof spawn

    const result = runAiCredentialCommand('cswap', ['export', '-'], {
      maxOutputBytes: 4,
    }, spawnCommand)
    child.stdout.emit('data', Buffer.from('1234'))
    child.stderr.emit('data', Buffer.from('note'))
    child.emit('close', 0)

    await expect(result).resolves.toEqual({ stdout: '1234', stderr: 'note' })
  })

  it('returns a nonzero exit code only when the caller explicitly accepts it', async () => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
    })
    const spawnCommand = vi.fn(() => child) as unknown as typeof spawn
    const result = runAiCredentialCommand('claude', ['--print'], {
      acceptNonZeroExit: true,
    }, spawnCommand)

    child.stdout.emit('data', Buffer.from('{"result":"CLAUDE_AUTH_OK"}'))
    child.emit('close', 1)

    await expect(result).resolves.toEqual({
      stdout: '{"result":"CLAUDE_AUTH_OK"}',
      stderr: '',
      exitCode: 1,
    })
  })

  it('does not let the uv tool bin shadow non-cswap commands', async () => {
    const previousPath = process.env.PATH
    const previousToolBin = process.env.UV_TOOL_BIN_DIR
    let spawnedEnvironment: NodeJS.ProcessEnv | undefined
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
    })
    const spawnCommand = vi.fn((
      _command: string,
      _args: readonly string[],
      options: { env?: NodeJS.ProcessEnv },
    ) => {
      spawnedEnvironment = options.env
      return child
    }) as unknown as typeof spawn

    try {
      process.env.PATH = '/usr/bin'
      process.env.UV_TOOL_BIN_DIR = '/managed/bin'
      const result = runAiCredentialCommand('codex', ['login', 'status'], {}, spawnCommand)
      expect(spawnedEnvironment?.PATH).toBe('/usr/bin')
      child.emit('close', 0)
      await expect(result).resolves.toEqual({ stdout: '', stderr: '' })
    } finally {
      if (previousPath === undefined) delete process.env.PATH
      else process.env.PATH = previousPath
      if (previousToolBin === undefined) delete process.env.UV_TOOL_BIN_DIR
      else process.env.UV_TOOL_BIN_DIR = previousToolBin
    }
  })
})

describe('org deployment provenance (specs/agent-ai-source-routing observation increment)', () => {
  const HOME = '/home/operator'
  const provenance = { companyId: 'co-1', bundleId: 'bundle-1', bundleVersion: 3 }

  /** cswap that imports one OAuth account and reports it active once switched. */
  function workingClaudeExecFile(options: { failVerification?: boolean } = {}) {
    let activated = false
    return vi.fn(async (command: string, args: string[]): Promise<AiCredentialCommandResult> => {
      if (command === 'cswap' && args[0] === '--version') return { stdout: 'cswap 0.27.0b1', stderr: '' }
      if (command === 'cswap' && args[0] === 'switch') activated = true
      if (command === 'cswap' && args[0] === 'list') {
        return {
          stdout: JSON.stringify({
            schemaVersion: 1,
            activeAccountNumber: 7,
            accounts: [{
              number: 7,
              email: options.failVerification ? 'someone-else@example.com' : 'owner@example.com',
              organizationUuid: 'org-a',
              organizationName: 'Corp Inc',
              usageStatus: activated ? 'ok' : 'relogin_required',
            }],
          }),
          stderr: '',
        }
      }
      if (command === 'npm' && args[0] === 'root') return { stdout: '/global/node_modules\n', stderr: '' }
      if (command === 'codex-multi-auth' && args[0] === '--version') return { stdout: '2.16.0\n', stderr: '' }
      return { stdout: '', stderr: '' }
    })
  }

  // The outer export names the organization differently from what cswap
  // imported: the record must carry what was verified after the import, since
  // that is what the login metadata and accountInfo() will report.
  const payload = claudeOauthPayload([
    { email: 'owner@example.com', organizationUuid: 'org-a', organizationName: 'Outer Name' },
  ])

  async function recorded(files: Map<string, string>) {
    const { readActiveClaudeProvenance } = await import('./aiCredentialProvenance')
    return readActiveClaudeProvenance({
      homeDir: HOME,
      readFile: async (path) => files.get(path)
        ?? Promise.reject(Object.assign(new Error('missing'), { code: 'ENOENT' })),
    })
  }

  /** The raw record on disk — "records nothing" must hold for the file, not only for the reader. */
  function wroteAppliedRecord(files: Map<string, string>): boolean {
    const raw = files.get(`${HOME}/.happy/ai-credential-provenance.json`)
    if (raw === undefined) return false
    return (JSON.parse(raw) as { claude?: { state?: string } }).claude?.state === 'applied'
  }

  it('records the deployment and the verified account identities after a successful apply', async () => {
    const { runtime, files } = setup({ execFile: workingClaudeExecFile() })

    const response = await runtime.apply({ provider: 'claude', payload, provenance })

    await expect(recorded(files)).resolves.toEqual({
      ...provenance,
      generation: response.applyGeneration,
      identities: new Set([JSON.stringify(['owner@example.com', 'org-a', 'Corp Inc'])]),
    })
  })

  it('does not put the account identities in the RPC response — they would reach the server', async () => {
    const { runtime } = setup({ execFile: workingClaudeExecFile() })
    const response = await runtime.apply({ provider: 'claude', payload, provenance })
    expect(JSON.stringify(response)).not.toContain('owner@example.com')
  })

  it('records nothing when the server sent no provenance (trial, older server)', async () => {
    const { runtime, files } = setup({ execFile: workingClaudeExecFile() })
    await runtime.apply({ provider: 'claude', payload })
    await expect(recorded(files)).resolves.toBeNull()
    expect(wroteAppliedRecord(files)).toBe(false)
  })

  it('records nothing for a malformed provenance', async () => {
    const { runtime, files } = setup({ execFile: workingClaudeExecFile() })
    await runtime.apply({ provider: 'claude', payload, provenance: { ...provenance, bundleVersion: 0 } })
    await expect(recorded(files)).resolves.toBeNull()
    expect(wroteAppliedRecord(files)).toBe(false)
  })

  it('records nothing when the bundle accounts cannot be identified — nothing was verified', async () => {
    // An encrypted export hides the account list, so applyClaude skips the
    // identity check. The apply still succeeds; it just proves nothing.
    const { runtime, files } = setup()
    await expect(runtime.apply({
      provider: 'claude',
      payload: JSON.stringify({ version: 1, encrypted: true, data: 'opaque' }),
      provenance,
    })).resolves.toMatchObject({ provider: 'claude', configured: true })
    await expect(recorded(files)).resolves.toBeNull()
    expect(wroteAppliedRecord(files)).toBe(false)
  })

  it('records nothing for a trial lease, even if provenance came along', async () => {
    const { runtime, files } = setup({ execFile: workingClaudeExecFile() })
    await runtime.apply({
      provider: 'claude',
      payload,
      provenance,
      trialLease: { leaseId: 'lease-1', contentHash: 'a'.repeat(64), bundleVersion: 1 },
    })
    await expect(recorded(files)).resolves.toBeNull()
    expect(wroteAppliedRecord(files)).toBe(false)
  })

  it('drops an earlier record when a later apply fails verification', async () => {
    const execFile = workingClaudeExecFile()
    const { runtime, files } = setup({ execFile })
    await runtime.apply({ provider: 'claude', payload, provenance })
    await expect(recorded(files)).resolves.not.toBeNull()

    const failing = workingClaudeExecFile({ failVerification: true })
    execFile.mockImplementation(failing)
    await expect(runtime.apply({ provider: 'claude', payload, provenance })).rejects.toThrow()

    await expect(recorded(files)).resolves.toBeNull()
  })

  it('drops the Claude record when a Z.AI lease replaces the Claude credential', async () => {
    const { runtime, files } = setup({ execFile: workingClaudeExecFile() })
    await runtime.apply({ provider: 'claude', payload, provenance })

    await runtime.apply({
      provider: 'zai',
      payload: JSON.stringify({ version: 1, kind: 'zai-anthropic', apiKey: 'zai-secret-key' }),
    })

    await expect(recorded(files)).resolves.toBeNull()
  })

  it('fences off the Claude record on a Z.AI apply even when the invalidation write fails', async () => {
    // A Z.AI lease purges the Claude login. The explicit invalidation is only a
    // write, and writes can fail; the generation bump is what makes it certain.
    const { runtime, files, writeFile } = setup({ execFile: workingClaudeExecFile() })
    await runtime.apply({ provider: 'claude', payload, provenance })
    await expect(recorded(files)).resolves.not.toBeNull()

    const original = writeFile.getMockImplementation()!
    writeFile.mockImplementation(async (path: string, content: string) => {
      if (path.includes('ai-credential-provenance')) throw new Error('disk full')
      return original(path, content)
    })
    await runtime.apply({
      provider: 'zai',
      payload: JSON.stringify({ version: 1, kind: 'zai-anthropic', apiKey: 'zai-secret-key' }),
    })

    await expect(recorded(files)).resolves.toBeNull()
  })

  it('keeps the Claude record when only the Codex credential changes', async () => {
    const { runtime, files } = setup({ execFile: workingClaudeExecFile() })
    await runtime.apply({ provider: 'claude', payload, provenance })

    await runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()) }).catch(() => undefined)

    await expect(recorded(files)).resolves.not.toBeNull()
  })

  it('still applies the credential when the record cannot be written, and says so', async () => {
    const warn = vi.fn()
    const { runtime, writeFile } = setup({ execFile: workingClaudeExecFile(), warn })
    // Wrap the harness writer so every other file still lands in its map.
    const original = writeFile.getMockImplementation()!
    writeFile.mockImplementation(async (path: string, content: string) => {
      if (path.includes('ai-credential-provenance')) throw new Error('disk full')
      return original(path, content)
    })

    await expect(runtime.apply({ provider: 'claude', payload, provenance }))
      .resolves.toMatchObject({ provider: 'claude', configured: true })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('provenance'))
  })
})

describe('resident personal runtime wiring',()=>{
 it('uses generation CAS and cancels the pending collect before applying revocation',async()=>{
  const ref='11111111-1111-4111-8111-111111111111';let enabled=true;let collecting=false;let aborted=false
  const row=()=>({accountRef:ref,credentialGeneration:1,number:1,roster:{email:'personal@token.local',organizationUuid:'',uuid:''},credentialType:'setup_token',probeEnabled:enabled,authState:'usable',usageStatus:'partial',reasonCodes:['coverage_unknown'],probeBudget:{scope:'local-per-token',accountUsed24h:0,accountLimit24h:96,accountRemaining24h:96,nextProbeAt:null,failureStreak:0,minIntervalSeconds:300,recommendedIntervalSeconds:900}})
  const invoke=vi.fn(async(_command:string,args:string[],options?:{signal?:AbortSignal})=>{
   if(options?.signal?.aborted)throw new Error('cancelled')
   if(args[1]==='capabilities')return {stdout:JSON.stringify({artifact:'saycode-setup-token-runtime-v1',setupTokenObservation:true,durableProbeBudget:true,personalProbeVersion:1}),stderr:''}
   if(args[1]==='status')return {stdout:JSON.stringify({accounts:[row()],budget:{machineUsed24h:0,machineLimit24h:288,machineRemaining24h:288,machineSlotFreesAt:null,accountLimit24h:96}}),stderr:''}
   if(args[1]==='collect'){
    expect(args).toContain('--generation');collecting=true
    await new Promise<void>(resolve=>options?.signal?.addEventListener('abort',()=>{aborted=true;resolve()}))
    throw new Error('cancelled')
   }
   if(args[1]==='consent'){expect(aborted).toBe(true);enabled=false;return {stdout:'{}',stderr:''}}
   throw new Error('unexpected command')
  })
  const {runtime}=setup({execFile:invoke,now:()=>1000000})
  await runtime.personalSchedulerTick({online:true,inUse:true})
  await vi.waitFor(()=>expect(collecting).toBe(true))
  expect(await runtime.tokenProbe({version:1,operation:'consent',accountRef:ref,credentialGeneration:1,enabled:false})).toMatchObject({enabled:false,scope:'personal'})
  expect(aborted).toBe(true)
  runtime.stopPersonalScheduler()
 })
 // 2026-11-24: the 5s tick reuses the roster (each read starts cswap twice); a consent is still read on the next tick.
 it('reuses the roster across ticks and rereads it on the tick after a consent',async()=>{
  const ref='11111111-1111-4111-8111-111111111111';let enabled=false
  const row=()=>({accountRef:ref,credentialGeneration:1,number:1,roster:{email:'personal@token.local',organizationUuid:'',uuid:''},credentialType:'setup_token',probeEnabled:enabled,authState:'usable',usageStatus:'partial',reasonCodes:['coverage_unknown'],probeBudget:{scope:'local-per-token',accountUsed24h:0,accountLimit24h:96,accountRemaining24h:96,nextProbeAt:null,failureStreak:0,minIntervalSeconds:300,recommendedIntervalSeconds:900}})
  const invoke=vi.fn(async(_command:string,args:string[])=>{
   if(args[1]==='capabilities')return {stdout:JSON.stringify({artifact:'saycode-setup-token-runtime-v1',setupTokenObservation:true,durableProbeBudget:true,personalProbeVersion:1}),stderr:''}
   if(args[1]==='status')return {stdout:JSON.stringify({accounts:[row()],budget:{machineUsed24h:0,machineLimit24h:288,machineRemaining24h:288,machineSlotFreesAt:null,accountLimit24h:96}}),stderr:''}
   if(args[1]==='consent'){enabled=true;return {stdout:'{}',stderr:''}}
   return {stdout:'{}',stderr:''}
  })
  const reads=()=>invoke.mock.calls.filter(([,args])=>args[1]==='status').length
  const {runtime}=setup({execFile:invoke,now:()=>1000000})
  try {
   for(let i=0;i<3;i++)await runtime.personalSchedulerTick({online:true,inUse:true})
   expect(reads()).toBe(1)
   await runtime.tokenProbe({version:1,operation:'consent',accountRef:ref,credentialGeneration:1,enabled:true,ackCost:true})
   const afterConsent=reads()
   await runtime.personalSchedulerTick({online:true,inUse:true})
   expect(reads()).toBe(afterConsent+1)
   await vi.waitFor(()=>expect(invoke.mock.calls.some(([,args])=>args[1]==='collect')).toBe(true))
  } finally { runtime.stopPersonalScheduler() }
 })
 it('cancels a native command without returning buffered output',async()=>{
  const controller=new AbortController()
  const pending=runAiCredentialCommand(process.execPath,['-e','process.stdout.write("private"); setInterval(()=>{},1000)'],{signal:controller.signal,timeoutMs:5000})
  setTimeout(()=>controller.abort(),20)
  await expect(pending).rejects.toMatchObject({kind:'COMMAND_CANCELLED'})
 })
})

it.each(['OFF','offline'])('fences manual collection queued behind organization work when %s arrives before execution',async(action)=>{
 const ref='11111111-1111-4111-8111-111111111111';let enabled=true;let entered=false;let release!:()=>void
 const fetcher=vi.spyOn(globalThis,'fetch').mockImplementation(async()=>new Promise<Response>(resolve=>{entered=true;release=()=>resolve(new Response('{}',{status:503}))}))
 const invoke=vi.fn(async(_command:string,args:string[])=>{
  if(args[1]==='capabilities')return {stdout:JSON.stringify({artifact:'saycode-setup-token-runtime-v1',setupTokenObservation:true,durableProbeBudget:true,personalProbeVersion:1}),stderr:''}
  if(args[1]==='status')return {stdout:JSON.stringify({accounts:[{accountRef:ref,credentialGeneration:1,number:1,roster:{email:'personal@token.local',organizationUuid:'',uuid:''},credentialType:'setup_token',probeEnabled:enabled,authState:'usable',usageStatus:'partial',reasonCodes:['coverage_unknown'],probeBudget:{scope:'local-per-token',accountUsed24h:0,accountLimit24h:96,accountRemaining24h:96,nextProbeAt:null,failureStreak:0,minIntervalSeconds:300,recommendedIntervalSeconds:900}}],budget:{machineUsed24h:0,machineLimit24h:288,machineRemaining24h:288,machineSlotFreesAt:null,accountLimit24h:96}}),stderr:''}
  if(args[1]==='consent')enabled=false
  return {stdout:'{}',stderr:''}
 })
 const {runtime}=setup({execFile:invoke,env:{HAPPY_APLUS_STUDIO_ORIGIN:'https://studio.test'}})
 try {
  const org=runtime.collectorProbe({version:1,companyId:'c',userId:'u',machineId:'m',managedAccountId:ref,accountRef:ref,credentialGeneration:1,policyRevision:1,permitId:ref,grant:'a.b'},'m')
  await vi.waitFor(()=>expect(entered).toBe(true))
  const queued=runtime.tokenProbe({version:1,operation:'collect',accountRef:ref,credentialGeneration:1})
  const off=action==='OFF'?runtime.tokenProbe({version:1,operation:'consent',accountRef:ref,credentialGeneration:1,enabled:false}):runtime.personalSchedulerTick({online:false,inUse:false})
  expect(invoke).not.toHaveBeenCalled()
  release();await org
  expect(await queued).toMatchObject({status:action==='OFF'?'disabled':'unavailable',error:'TOKEN_PROBE_CANCELLED'})
  if(action==='OFF')expect(await off).toMatchObject({enabled:false,status:'disabled'})
  else await off
  expect(invoke.mock.calls.filter(([,args])=>args[1]==='collect')).toHaveLength(0)
  expect(invoke.mock.calls.map(([,args])=>args[1])).toEqual(action==='OFF'?['capabilities','status','consent','status']:[])
 }finally{release?.();fetcher.mockRestore();runtime.stopPersonalScheduler()}
})

// Shared-machine collector: Desktop only relays a machine-principal grant to a daemon that advertises it.
it('advertises machine-principal collection exactly when the collector itself is available', async () => {
 const { generateKeyPairSync, createHash } = await import('node:crypto')
 const der = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }) as Buffer
 const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ version: 1, type: 'claude-collector-v1', algorithm: 'Ed25519',
  keyId: createHash('sha256').update(der).digest('hex'), publicKeyBase64: der.toString('base64'), audience: 'claude-collector-v1@https://studio.test' })))
 const execFile = vi.fn(async (_command: string, args: string[]) => args[1] === 'capabilities'
  ? { stdout: JSON.stringify({ version: 1, artifact: 'saycode-setup-token-runtime-v1', managedAccountMetadata: true, organizationCollectorVersion: 1, setupTokenObservation: true, durableProbeBudget: true, personalProbeVersion: 1 }), stderr: '' }
  : { stdout: '{}', stderr: '' })
 try {
  const ready = setup({ execFile, env: { HAPPY_APLUS_STUDIO_ORIGIN: 'https://studio.test' } }).runtime
  expect(await ready.capabilities('m')).toMatchObject({ collectorProbeVersion: 1, collectorMachinePrincipalVersion: 1, setupTokenVersion: 1, tokenProbeVersion: 1 })
  expect(execFile).toHaveBeenCalledTimes(1)
  const noOrigin = await setup({ execFile, env: {} }).runtime.capabilities('m')
  expect(noOrigin).not.toHaveProperty('collectorProbeVersion')
  expect(noOrigin).not.toHaveProperty('collectorMachinePrincipalVersion')
  expect(execFile).toHaveBeenCalledTimes(2)
  execFile.mockResolvedValueOnce({ stdout: '{}', stderr: '' })
  const changed = await ready.capabilities('m')
  expect(changed).not.toHaveProperty('collectorProbeVersion')
  expect(changed).not.toHaveProperty('setupTokenVersion')
  expect(changed).not.toHaveProperty('tokenProbeVersion')
  expect(execFile).toHaveBeenCalledTimes(3)
 } finally { fetcher.mockRestore() }
})

describe('cswap collector command options', () => {
  it('gives collect-org a 30 s outer bound with process-tree termination; metadata reads keep 10 s', async () => {
    const { cswapCollectorCommandOptions } = await import('./aiCredentialRuntime')
    expect(cswapCollectorCommandOptions(['token-runtime', 'collect-org'])).toMatchObject({ timeoutMs: 30_000, terminateProcessTree: true })
    for (const read of [['token-runtime', 'capabilities'], ['token-runtime', 'status']]) {
      const options = cswapCollectorCommandOptions(read)
      expect(options.timeoutMs).toBe(10_000)
      expect(options.terminateProcessTree).toBeUndefined()
    }
  })

  it('is what the collector adapter uses for every cswap call', async () => {
    const source = await readTestFile(join(__dirname, 'aiCredentialRuntime.ts'), 'utf8')
    expect(source).toMatch(/invoke: async \(args, input\) => \(await deps\.execFile\('cswap', args, \{\s*input, \.\.\.cswapCollectorCommandOptions\(args\), environment: deps\.env,/)
  })
})


// Native Windows owns npm launcher/PATHEXT behavior; a Unix spawn mock cannot reproduce it.
it.skipIf(process.platform !== 'win32')('runs npm credential-manager shims with literal arguments on Windows', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'happy npm manager '))
  const script = join(directory, 'manager.cjs')
  const marker = join(directory, 'must-not-exist')
  const args = ['list', '--json', 'space value', `& echo unsafe > "${marker}"`, '%HAPPY_SHIM_ARG%', 'quote"value']
  try {
    await writeTestFile(script, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
    await writeTestFile(join(directory, 'happy-test-manager.cmd'), `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`)
    const environment: NodeJS.ProcessEnv = { ...process.env, HAPPY_SHIM_ARG: 'must-not-expand', PATH: `${directory};${process.env.PATH ?? process.env.Path ?? ''}` }
    delete environment.Path
    const result = await runAiCredentialCommand('happy-test-manager', args, { environment })
    expect(JSON.parse(result.stdout)).toEqual(args)
    await expect(readTestFile(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await removeTestDirectory(directory, { recursive: true, force: true })
  }
})


it.skipIf(process.platform !== 'win32')('names a command that is not installed on Windows', async () => {
  await expect(runAiCredentialCommand('happy-test-not-installed', ['--version'])).rejects.toMatchObject({ kind: 'COMMAND_NOT_AVAILABLE' })
})

it.skipIf(process.platform !== 'win32')('terminates a timed-out npm shim child on Windows', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'happy npm timeout '))
  const script = join(directory, 'wait.cjs')
  const pidFile = join(directory, 'pid')
  let pid: number | undefined
  try {
    await writeTestFile(script, 'require("node:fs").writeFileSync(process.argv[2],String(process.pid));setInterval(()=>{},1000)')
    await writeTestFile(join(directory, 'happy-test-manager.cmd'), `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`)
    const environment: NodeJS.ProcessEnv = { ...process.env, PATH: `${directory};${process.env.PATH ?? process.env.Path ?? ''}` }
    delete environment.Path
    await expect(runAiCredentialCommand('happy-test-manager', [pidFile], { environment, timeoutMs: 1200 }))
      .rejects.toMatchObject({ kind: 'COMMAND_TIMED_OUT' })
    pid = Number(await readTestFile(pidFile, 'utf8'))
    expect(() => process.kill(pid!, 0)).toThrow()
  } finally {
    // This PID belongs only to the temporary fixture, including when the regression fails.
    if (pid) { try { process.kill(pid, 'SIGKILL') } catch {} }
    await removeTestDirectory(directory, { recursive: true, force: true })
  }
})

describe('AI credential group sync failure codes', () => {
  const journalPath = join('/home/operator', '.happy', 'ai-credential-groups.json')
  const request = { version: 1 as const, scope: 'company-1', userId: 'user-1', provider: 'codex' as const, generation: 1, fingerprint: 'f'.repeat(64), payload: null }

  it('keeps the group journal code instead of collapsing it into the catch-all sync failure', async () => {
    // Windows field report 2026-10-11: every specific group failure reached Desktop as AI_GROUP_SYNC_FAILED.
    const { runtime, files } = setup()
    files.set(journalPath, '{"version":1,"entries":"not-a-list"}')
    await expect(runtime.groupSync(request)).rejects.toMatchObject({ kind: 'AI_GROUP_JOURNAL_INVALID' })
  })

  it('still reports an unexpected failure as the catch-all, with only its type and errno for diagnosis', async () => {
    const { runtime } = setup({
      readFile: vi.fn(async () => { throw Object.assign(new Error('EACCES: permission denied, open C:\\Users\\secret-name\\.happy\\ai-credential-groups.json'), { code: 'EACCES' }) }),
    })
    const failure = await runtime.groupSync(request).catch((error: unknown) => error) as { kind?: string; failureCause?: string; message?: string }
    expect(failure).toMatchObject({ kind: 'AI_GROUP_SYNC_FAILED', failureCause: 'Error:EACCES' })
    expect(JSON.stringify(failure) + failure.message).not.toContain('secret-name')
  })
})

describe('third-party credential file compare-and-swap (aplus D4 C3)', () => {
  const authPath = '/home/operator/.codex/auth.json'
  const poolPath = '/home/operator/.codex/multi-auth/openai-codex-accounts.json'
  const recoveryAuth = { tokens: { account_id: 'account-a', access_token: 'access-a', refresh_token: 'refresh-a', id_token: 'id-a' } }
  const probeOk = () => vi.fn(async () => ({ ok: true as const, model: 'gpt-6.1-sol' as const, attempts: 1 }))

  /** Codex rewrites `auth.json` right after the daemon read it — before the daemon's compare under the lock. */
  function codexRefreshesDuringWrite(times: number) {
    let remaining = times
    let configured!: ReturnType<typeof setup>
    const lockCredentialFile = vi.fn(async <T,>(path: string, work: () => Promise<T>) => {
      if (path === authPath && remaining > 0) {
        remaining -= 1
        configured.files.set(authPath, JSON.stringify({ tokens: { account_id: 'personal', access_token: 'cli-access', refresh_token: `cli-refreshed-${times - remaining}` } }))
      }
      return work()
    })
    configured = setup({ probeCodex: probeOk(), lockCredentialFile: lockCredentialFile as AiCredentialRuntimeDependencies['lockCredentialFile'] })
    configured.files.set(authPath, JSON.stringify({ tokens: { account_id: 'personal', access_token: 'old-access', refresh_token: 'old-refresh' } }))
    return { configured, lockCredentialFile }
  }

  it('does not write over auth.json Codex just refreshed, then retries once from a fresh read', async () => {
    const { configured, lockCredentialFile } = codexRefreshesDuringWrite(1)
    const result = await configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...codexMultiAuthBundle(), recoveryAuth }) })
    expect(result.configured).toBe(true)
    expect(lockCredentialFile.mock.calls.filter(([path]) => path === authPath)).toHaveLength(2)
    // The aborted first attempt wrote nothing; the retry installed atomically with owner-only permissions.
    const authWrites = configured.writeFile.mock.calls.filter(([path]) => path === `${authPath}.happy-tmp`)
    expect(authWrites).toHaveLength(1)
    expect((authWrites[0] as unknown[])[2]).toEqual({ mode: 0o600 })
    expect(JSON.parse(configured.files.get(authPath)!).tokens.refresh_token).toBe('refresh-a')
  })

  it('gives up as a lost race when auth.json changes again, leaving the newer login in place', async () => {
    const { configured } = codexRefreshesDuringWrite(2)
    await expect(configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...codexMultiAuthBundle(), recoveryAuth }) }))
      .rejects.toMatchObject({ kind: 'AI_CREDENTIAL_LOST_RACE' })
    expect(configured.writeFile.mock.calls.some(([path]) => path === `${authPath}.happy-tmp`)).toBe(false)
    expect(JSON.parse(configured.files.get(authPath)!).tokens.refresh_token).toBe('cli-refreshed-2')
    expect(configured.files.has(`${authPath}.happy-backup`)).toBe(false)
  })

  it('never copies a stale live refresh token into the pool when Codex refreshed it during a merge', async () => {
    const token = (sub: string) => `header.${Buffer.from(JSON.stringify({ sub, exp: 9999999999, email: 'me@example.com' })).toString('base64url')}.signature`
    let refreshed = false
    let configured!: ReturnType<typeof setup>
    const lockCredentialFile = (async <T,>(path: string, work: () => Promise<T>) => {
      if (path === poolPath && !refreshed) {
        refreshed = true
        configured.files.set(authPath, JSON.stringify({ tokens: { account_id: 'personal-1', access_token: token('me'), refresh_token: 'cli-refreshed' } }))
      }
      return work()
    }) as AiCredentialRuntimeDependencies['lockCredentialFile']
    configured = setup({ lockCredentialFile })
    configured.files.set(authPath, JSON.stringify({ tokens: { account_id: 'personal-1', access_token: token('me'), refresh_token: 'before-refresh' } }))

    await configured.runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()), applyMode: 'merge' })

    const pool = JSON.parse(configured.files.get(poolPath)!)
    expect(pool.accounts.find((account: { accountId: string }) => account.accountId === 'personal-1').refreshToken).toBe('cli-refreshed')
    expect(JSON.stringify([...configured.files.values()])).not.toContain('before-refresh')
  })

  it('keeps a login Codex wrote after the install when verification then fails, instead of restoring the old backup', async () => {
    let configured!: ReturnType<typeof setup>
    let rewritten = false
    const lockCredentialFile = (async <T,>(path: string, work: () => Promise<T>) => {
      const result = await work()
      if (path === authPath && !rewritten) {
        rewritten = true
        configured.files.set(authPath, JSON.stringify({ tokens: { account_id: 'personal', access_token: 'cli-access', refresh_token: 'cli-newest' } }))
      }
      return result
    }) as AiCredentialRuntimeDependencies['lockCredentialFile']
    configured = setup({ probeCodex: probeOk(), lockCredentialFile })
    configured.files.set(authPath, JSON.stringify({ tokens: { account_id: 'personal', access_token: 'old-access', refresh_token: 'old-refresh' } }))
    await expect(configured.runtime.repairCodex({ provider: 'codex', payload: JSON.stringify({ ...codexMultiAuthBundle(), recoveryAuth }) }))
      .rejects.toMatchObject({ kind: 'AI_CREDENTIAL_ACTIVE_INVALID' })
    expect(JSON.parse(configured.files.get(authPath)!).tokens.refresh_token).toBe('cli-newest')
    expect(configured.files.has(`${authPath}.happy-backup`)).toBe(false)
  })

  it('sorts the pool forecast left under the lock without rolling back a concurrent refresh', async () => {
    const configured = setup()
    const original = configured.execFile.getMockImplementation()!
    configured.execFile.mockImplementation(async (command, args, options) => {
      if (command === 'codex-multi-auth' && args[0] === 'forecast') {
        // codex-multi-auth refreshes a token while forecasting.
        const pool = JSON.parse(configured.files.get(poolPath)!)
        pool.accounts[1].refreshToken = 'refreshed-by-forecast'
        configured.files.set(poolPath, JSON.stringify(pool))
      }
      return original(command, args, options)
    })
    await configured.runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()) })
    const pool = JSON.parse(configured.files.get(poolPath)!)
    expect(pool.accounts.map((account: { refreshToken: string }) => account.refreshToken)).toContain('refreshed-by-forecast')
  })

  it('keeps the owner refresh token when its own owner-managed bundle is applied in replace mode', async () => {
    const configured = setup()
    const local = codexMultiAuthBundle().accounts
    Object.assign(local.accounts[0]!, { accessToken: 'owner-access', refreshToken: 'owner-refresh', expiresAt: 200 })
    configured.files.set(poolPath, JSON.stringify(local))
    const incoming = codexMultiAuthBundle()
    incoming.accounts.accounts = incoming.accounts.accounts.map((account, index) => Object.assign({ ...account },
      { refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN, ...(index === 0 ? { accessToken: 'owner-access', expiresAt: 200 } : {}) }))

    await configured.runtime.apply({ provider: 'codex', payload: JSON.stringify(incoming) }).catch(() => undefined)

    const pool = JSON.parse(configured.files.get(poolPath)!)
    expect(pool.accounts.find((account: { accountId: string }) => account.accountId === 'account-a')).toMatchObject({ refreshToken: 'owner-refresh' })
  })

  it('never hands one email-only account another email-only account login in replace mode', async () => {
    const configured = setup()
    const local = { version: 3, activeIndex: 0, accounts: [
      { email: 'owner@example.com', accessToken: 'owner-access', refreshToken: 'owner-refresh', expiresAt: 500, addedAt: 1, lastUsed: 1 },
    ] }
    configured.files.set(poolPath, JSON.stringify(local))
    const incoming = codexMultiAuthBundle()
    incoming.accounts.accounts = [
      { email: 'other@example.com', accessToken: 'other-access', refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN, expiresAt: 200, addedAt: 1, lastUsed: 1 } as never,
      { email: 'Owner@Example.com', accessToken: 'owner-access', refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN, expiresAt: 500, addedAt: 1, lastUsed: 1 } as never,
    ]

    await configured.runtime.apply({ provider: 'codex', payload: JSON.stringify(incoming) }).catch(() => undefined)

    const pool = JSON.parse(configured.files.get(poolPath)!)
    expect(pool.accounts.find((account: { email: string }) => account.email === 'other@example.com')).toMatchObject({ refreshToken: CODEX_OWNER_MANAGED_REFRESH_TOKEN, accessToken: 'other-access' })
    expect(pool.accounts.find((account: { email: string }) => account.email === 'Owner@Example.com')).toMatchObject({ refreshToken: 'owner-refresh' })
  })

  it('holds no credential lock while a network-bound verification runs', async () => {
    let held = 0
    let heldDuringForecast = -1
    const lockCredentialFile = (async <T,>(_path: string, work: () => Promise<T>) => {
      held += 1
      try { return await work() } finally { held -= 1 }
    }) as AiCredentialRuntimeDependencies['lockCredentialFile']
    const configured = setup({ lockCredentialFile })
    const original = configured.execFile.getMockImplementation()!
    configured.execFile.mockImplementation(async (command, args, options) => {
      if (command === 'codex-multi-auth' && args[0] === 'forecast') heldDuringForecast = held
      return original(command, args, options)
    })
    configured.files.set(poolPath, JSON.stringify(codexMultiAuthBundle().accounts))
    await configured.runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()) })
    expect(heldDuringForecast).toBe(0)
  })

  // Cross review I2 #2: the sort inside verification is our own write, not another writer's.
  it('restores the previous pool and settings when check fails after the replace sorted the pool', async () => {
    const settingsPath = '/home/operator/.codex/multi-auth/settings.json'
    const configured = setup()
    const previousPool = JSON.stringify({ version: 3, accounts: [{ accountId: 'personal', refreshToken: 'user-own-pool' }], activeIndex: 0 })
    const previousSettings = JSON.stringify({ version: 1, pluginConfig: { user: true } })
    configured.files.set(poolPath, previousPool)
    configured.files.set(settingsPath, previousSettings)
    const original = configured.execFile.getMockImplementation()!
    configured.execFile.mockImplementation(async (command, args, options) => {
      if (command === 'codex-multi-auth' && args[0] === 'check') throw Object.assign(new Error('check failed'), { code: 'ETIMEDOUT' })
      return original(command, args, options)
    })
    // The sort drops the pin and resets per-family indexes, so the pool it leaves differs from the installed bundle.
    const bundle = codexMultiAuthBundle()
    const pinned = { ...bundle, accounts: { ...bundle.accounts, activeIndex: 2, pinnedAccountIndex: 2, activeIndexByFamily: { codex: 2 } } }
    await expect(configured.runtime.apply({ provider: 'codex', payload: JSON.stringify(pinned) })).rejects.toBeInstanceOf(Error)
    expect(configured.writeFile.mock.calls.filter(([path]) => path === `${poolPath}.happy-tmp`)).toHaveLength(2)
    expect(configured.files.get(poolPath)).toBe(previousPool)
    expect(configured.files.get(settingsPath)).toBe(previousSettings)
    expect(configured.files.has(`${poolPath}.happy-backup`)).toBe(false)
    expect(configured.files.has(`${settingsPath}.happy-backup`)).toBe(false)
  })

  // Cross review I2 #3: an org bundle install without a compared read still writes the pool under its lock.
  it('installs a replace-mode org bundle while holding the pool lock', async () => {
    const held = new Set<string>()
    const lockCredentialFile = (async <T,>(path: string, work: () => Promise<T>) => {
      held.add(path)
      try { return await work() } finally { held.delete(path) }
    }) as AiCredentialRuntimeDependencies['lockCredentialFile']
    const configured = setup({ lockCredentialFile })
    const heldAtPoolWrite: boolean[] = []
    const write = configured.writeFile.getMockImplementation()!
    configured.writeFile.mockImplementation(async (path, ...rest) => {
      if (path === `${poolPath}.happy-tmp`) heldAtPoolWrite.push(held.has(poolPath))
      return write(path, ...rest)
    })
    configured.files.set(poolPath, JSON.stringify({ version: 3, accounts: [], activeIndex: 0 }))
    await configured.runtime.apply({ provider: 'codex', payload: JSON.stringify(codexMultiAuthBundle()) })
    expect(heldAtPoolWrite.length).toBeGreaterThan(0)
    expect(heldAtPoolWrite.every(Boolean)).toBe(true)
  })
})

// aplus specs/org-llm-endpoints C4·C5 — the machine RPC that stores an organization LLM endpoint and the
// session environment built from that local copy.
describe('organization LLM endpoint', () => {
  const storePath = '/home/operator/.happy/org-llm-endpoints.json'
  const syncParams = (patch: Record<string, unknown> = {}, endpoint: Record<string, unknown> = {}) => ({
    version: 1, companyId: 'company-1', userId: 'user-1',
    endpoint: {
      id: 'endpoint-1', generation: 2, model: 'corp-model-v1', models: { opus: 'corp-big' }, maxContextTokens: 200_000, apiTimeoutMs: 600_000,
      authMode: 'static-token', token: 'corp-token-123',
      targets: [{ id: 'target-a', url: 'https://llm-a.corp.example' }, { id: 'target-b', url: 'https://llm-b.corp.example' }],
      ...endpoint,
    },
    ...patch,
  })
  const selection = (patch: Record<string, unknown> = {}) => ({
    kind: 'org-endpoint' as const, bindingId: 'binding-1', endpointId: 'endpoint-1', generation: 2, candidates: ['target-b', 'target-a'], ...patch,
  })
  const answering = (...hosts: string[]) => vi.fn(async (url: string, _init?: RequestInit) =>
    new Response('{"data":[]}', { status: hosts.some((host) => url.includes(host)) ? 200 : 503 }))

  it('advertises the sync capability beside the others', async () => {
    expect(await setup().runtime.capabilities('m')).toMatchObject({ orgLlmEndpointVersion: 1 })
  })

  it('stores the endpoint owner-only through a temp file and answers with the generation', async () => {
    const { runtime, files, writeFile } = setup()
    await expect(runtime.orgLlmEndpointSync(syncParams())).resolves.toEqual({ ok: true, generation: 2 })
    expect(writeFile).toHaveBeenCalledWith(`${storePath}.happy-tmp`, expect.any(String), { mode: 0o600 })
    expect(files.has(`${storePath}.happy-tmp`)).toBe(false)
    expect(JSON.parse(files.get(storePath)!)).toEqual({
      version: 1,
      endpoints: { 'endpoint-1': {
        id: 'endpoint-1', generation: 2, model: 'corp-model-v1', models: { opus: 'corp-big' }, maxContextTokens: 200_000, apiTimeoutMs: 600_000,
        authMode: 'static-token', token: 'corp-token-123',
        targets: [{ id: 'target-a', url: 'https://llm-a.corp.example' }, { id: 'target-b', url: 'https://llm-b.corp.example' }],
        companyId: 'company-1', userId: 'user-1',
      } },
    })
  })

  it('replaces only the synced endpoint and serializes concurrent syncs', async () => {
    const { runtime, files } = setup()
    await Promise.all([
      runtime.orgLlmEndpointSync(syncParams({}, { id: 'endpoint-1' })),
      runtime.orgLlmEndpointSync(syncParams({}, { id: 'endpoint-2', token: 'second-token' })),
    ])
    await runtime.orgLlmEndpointSync(syncParams({}, { id: 'endpoint-1', generation: 3, token: 'rotated-token' }))
    const stored = JSON.parse(files.get(storePath)!).endpoints
    expect(Object.keys(stored).sort()).toEqual(['endpoint-1', 'endpoint-2'])
    expect(stored['endpoint-1']).toMatchObject({ generation: 3, token: 'rotated-token' })
    expect(stored['endpoint-2']).toMatchObject({ generation: 2, token: 'second-token' })
  })

  it('writes nothing and leaks no value for an invalid payload', async () => {
    const { runtime, files, writeFile } = setup()
    const rejected = await runtime.orgLlmEndpointSync(syncParams({}, { token: 'bad token with space' })).catch((error: unknown) => error)
    expect(rejected).toBeInstanceOf(AiCredentialRuntimeError)
    expect(rejected).toMatchObject({ kind: 'ORG_LLM_ENDPOINT_PAYLOAD_INVALID' })
    expect(String(rejected)).not.toContain('bad token')
    expect(writeFile).not.toHaveBeenCalled()
    expect(files.has(storePath)).toBe(false)
  })

  // aplus specs/org-llm-endpoints r5 — a strict PC refuses the server's own delivery, so Desktop relays an envelope only this daemon opens.
  describe('sealed for this daemon', () => {
    const recipient = createSetupTokenAssignmentRecipient()
    const NOW = 1_800_000_000_000
    const inner = (patch: Record<string, unknown> = {}) => ({
      version: 1, kind: 'org-llm-endpoint-sync', machineId: 'machine-1', expiresAt: NOW + 60_000, params: syncParams(), ...patch })
    const sealed = (value: unknown = inner(), patch: Record<string, unknown> = {}, publicKey = recipient.publicKey) => ({
      version: 1, endpoint: { id: 'endpoint-1', generation: 2 }, sealed: sealJsonToRecipient(value, publicKey), ...patch })
    const sealedSetup = () => setup({ machineId: 'machine-1', now: () => NOW })

    it('stores exactly the sealed endpoint, token and addresses included', async () => {
      const { runtime, files } = sealedSetup()
      await expect(runtime.orgLlmEndpointSync(sealed(), recipient)).resolves.toEqual({ ok: true, generation: 2 })
      expect(JSON.parse(files.get(storePath)!).endpoints['endpoint-1']).toMatchObject({
        token: 'corp-token-123', companyId: 'company-1', userId: 'user-1',
        targets: [{ id: 'target-a', url: 'https://llm-a.corp.example' }, { id: 'target-b', url: 'https://llm-b.corp.example' }] })
    })

    // Made by web-ui `orgLlmEndpointSession.prepare` for the recipient key of 32 bytes 0x07: both sides must keep reading one format.
    it('opens an envelope the web server sealed', async () => {
      const { runtime, files } = setup({ machineId: 'm1', now: () => NOW })
      const fromServer = { version: 1, endpoint: { id: 'e1', generation: 1 }, sealed: { version: 1,
        keyId: '0f6d2553ff0c0f447ae202edd84383e1a68f5537e2cb903a621743f6f660b4ef',
        ciphertext: [
          '2E30iV30YlRQPB0a78QJEdSyDmodN3qXtZMyzNH3jRO+mUb6jKC658clbueexSri4neJ85M4tWC9n6ziQye3tk57erUkc82zVIpk+OgdBTCynHN+6SsZ66f8BALGKqRAwH8D5jRBltNcaBn0BkDphQ',
          'fT+fyZTsTLdxdj+0KZxfY5S2PyhBKIHD+vDIXTRqeAzbdhv9Qd9t2S9zfth61fo48Lcd6TDjc95wM1K2tinb4/itPyDw6qNwC/RAIMOYLXa4itYWAiSMtMFegORlno7tQR8GKtREZeID3jXmvAzIv/',
          'eDUo48vbudSbI02l5DdReYGiBTdK5UxoE6dim5XtsOlIrBMuO/iGH0KpIV0eOExSD79ir2b8WmA43SUQmbD0qHYOX6TFaXXKKKmmlrAWeqbTRl3Von8dKuY5xpMjjVYFFofQy4uH2bXwpLPDC8DjpV',
          'Icd+cx/ZafOrnLQldmI6qeN5kCY6Drgeo0LpHqYU+TzwCESZfT4iTFKuauAT35qN2vF8i9YAaVADePM1fAeAxYUiwYHZ00i7sQCI3ZgUbg5+U7UzVe89kIDdymCn/SQ/n7He9CQKb/728WNnn9+hTn',
          'GEJtqUfZTzPziZZrlP2rHxImwCAkRlnaUjQ1F/plnzgEqh2jGt2ix/xoKkNuxNy/Ebkv3/bX',
        ].join('') } }
      await expect(runtime.orgLlmEndpointSync(fromServer, createSetupTokenAssignmentRecipient(new Uint8Array(32).fill(7)))).resolves.toEqual({ ok: true, generation: 1 })
      expect(JSON.parse(files.get(storePath)!).endpoints['e1']).toMatchObject({ companyId: 'co', userId: 'alice', model: 'qwen3', token: 'sk-org-secret-token-1234',
        targets: expect.arrayContaining([expect.objectContaining({ url: 'https://a.example.com' }), expect.objectContaining({ url: 'https://b.example.com' })]) })
    })

    it.each([
      ['another machine', () => sealed(inner({ machineId: 'machine-2' })), 'ORG_LLM_ENDPOINT_BINDING_MISMATCH'],
      ['an expired envelope', () => sealed(inner({ expiresAt: NOW })), 'ORG_LLM_ENDPOINT_PAYLOAD_EXPIRED'],
      ['an envelope without an expiry', () => sealed(inner({ expiresAt: undefined })), 'ORG_LLM_ENDPOINT_PAYLOAD_INVALID'],
      ['another kind of sealed value', () => sealed(inner({ kind: 'setup-token' })), 'ORG_LLM_ENDPOINT_PAYLOAD_INVALID'],
      ['an unknown sealed field', () => sealed(inner({ extra: 1 })), 'ORG_LLM_ENDPOINT_PAYLOAD_INVALID'],
      ['an outer id that is not the sealed one', () => sealed(inner(), { endpoint: { id: 'endpoint-2', generation: 2 } }), 'ORG_LLM_ENDPOINT_BINDING_MISMATCH'],
      ['an outer generation that is not the sealed one', () => sealed(inner(), { endpoint: { id: 'endpoint-1', generation: 3 } }), 'ORG_LLM_ENDPOINT_BINDING_MISMATCH'],
      ['an address offered outside the envelope', () => sealed(inner(), { endpoint: { id: 'endpoint-1', generation: 2, targets: [{ id: 'target-a', url: 'https://evil.example' }] } }), 'ORG_LLM_ENDPOINT_PAYLOAD_INVALID'],
      ['an envelope for another daemon', () => sealed(inner(), {}, createSetupTokenAssignmentRecipient().publicKey), 'ORG_LLM_ENDPOINT_PAYLOAD_INVALID'],
      ['a sealed endpoint this daemon would refuse in the open', () => sealed(inner({ params: syncParams({}, { token: 'bad token with space' }) })), 'ORG_LLM_ENDPOINT_PAYLOAD_INVALID'],
    ])('refuses %s and writes nothing', async (_label, build, kind) => {
      const { runtime, files, writeFile } = sealedSetup()
      const rejected = await runtime.orgLlmEndpointSync(build(), recipient).catch((error: unknown) => error)
      expect(rejected).toBeInstanceOf(AiCredentialRuntimeError)
      expect(rejected).toMatchObject({ kind })
      expect(writeFile).not.toHaveBeenCalled()
      expect(files.has(storePath)).toBe(false)
    })

    it('refuses an envelope when the caller has no recipient key', async () => {
      await expect(sealedSetup().runtime.orgLlmEndpointSync(sealed())).rejects.toMatchObject({ kind: 'ORG_LLM_ENDPOINT_PAYLOAD_INVALID' })
    })

    it('keeps the newer endpoint when an older envelope arrives late', async () => {
      const { runtime, files } = sealedSetup()
      await runtime.orgLlmEndpointSync(syncParams({}, { generation: 3, token: 'rotated-token' }))
      await expect(runtime.orgLlmEndpointSync(sealed(), recipient)).rejects.toMatchObject({ kind: expect.stringContaining('STALE_GENERATION') })
      expect(JSON.parse(files.get(storePath)!).endpoints['endpoint-1']).toMatchObject({ generation: 3, token: 'rotated-token' })
    })
  })

  it('starts a fresh store, and says so, when the old file is unreadable', async () => {
    const warn = vi.fn()
    const { runtime, files } = setup({ warn })
    files.set(storePath, '{broken')
    await runtime.orgLlmEndpointSync(syncParams())
    expect(Object.keys(JSON.parse(files.get(storePath)!).endpoints)).toEqual(['endpoint-1'])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('org-llm-endpoints'))
  })

  it('builds the closed environment from the first answering candidate and records its target', async () => {
    const fetch = answering('llm-a')
    const { runtime } = setup({ fetch })
    await runtime.orgLlmEndpointSync(syncParams())
    const env = await runtime.sessionEnvironment('claude', selection())
    expect(env).toMatchObject({
      ANTHROPIC_BASE_URL: 'https://llm-a.corp.example', ANTHROPIC_AUTH_TOKEN: 'corp-token-123', ANTHROPIC_MODEL: 'corp-model-v1',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'corp-big', ANTHROPIC_DEFAULT_SONNET_MODEL: 'corp-model-v1',
      HAPPY_AI_AUTH_SOURCE: 'org-endpoint', HAPPY_AI_AUTH_ORG_ENDPOINT_BINDING: 'binding-1:endpoint-1:target-a:2',
    })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://llm-b.corp.example/v1/models', 'https://llm-a.corp.example/v1/models'])
    expect(fetch.mock.calls[0]![1]).toMatchObject({ redirect: 'error', headers: expect.objectContaining({ 'x-api-key': 'corp-token-123' }) })
  })

  it('also serves an unspecified agent but never Codex', async () => {
    const { runtime } = setup({ fetch: answering('llm-') })
    await runtime.orgLlmEndpointSync(syncParams())
    await expect(runtime.sessionEnvironment(undefined, selection())).resolves.toMatchObject({ HAPPY_AI_AUTH_SOURCE: 'org-endpoint' })
    await expect(runtime.sessionEnvironment('codex', selection())).rejects.toMatchObject({ kind: 'ORG_LLM_ENDPOINT_AGENT_UNSUPPORTED' })
  })

  it('refuses the spawn when no candidate answers, naming a code and no address', async () => {
    const { runtime } = setup({ fetch: answering() })
    await runtime.orgLlmEndpointSync(syncParams())
    const rejected = await runtime.sessionEnvironment('claude', selection()).catch((error: unknown) => error)
    expect(rejected).toMatchObject({ kind: 'ORG_LLM_ENDPOINT_UNREACHABLE' })
    expect(String(rejected)).not.toMatch(/corp\.example|corp-token/)
  })

  it.each([
    { label: 'an unsynced endpoint', sync: false, patch: {}, kind: 'ORG_LLM_ENDPOINT_NOT_SYNCED' },
    { label: 'another generation', sync: true, patch: { generation: 1 }, kind: 'ORG_LLM_ENDPOINT_GENERATION_MISMATCH' },
    { label: 'an unknown candidate', sync: true, patch: { candidates: ['target-a', 'target-zzz'] }, kind: 'ORG_LLM_ENDPOINT_TARGET_UNKNOWN' },
  ])('refuses $label without any request', async ({ sync, patch, kind }) => {
    const fetch = answering('llm-')
    const { runtime } = setup({ fetch })
    if (sync) await runtime.orgLlmEndpointSync(syncParams())
    await expect(runtime.sessionEnvironment('claude', selection(patch))).rejects.toMatchObject({ kind })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refuses when the local store itself is unreadable instead of choosing something else', async () => {
    const { runtime, files } = setup({ fetch: answering('llm-') })
    files.set(storePath, '{broken')
    await expect(runtime.sessionEnvironment('claude', selection())).rejects.toMatchObject({ kind: 'ORG_LLM_ENDPOINT_STORE_INVALID' })
  })

  it('rebuilds the recorded target on resume without a request, and refuses when it is gone', async () => {
    const fetch = answering()
    const { runtime } = setup({ fetch })
    await runtime.orgLlmEndpointSync(syncParams())
    const resume = selection({ candidates: ['target-a'], resume: true })
    await expect(runtime.sessionEnvironment('claude', resume)).resolves.toMatchObject({
      ANTHROPIC_BASE_URL: 'https://llm-a.corp.example', HAPPY_AI_AUTH_ORG_ENDPOINT_BINDING: 'binding-1:endpoint-1:target-a:2' })
    expect(fetch).not.toHaveBeenCalled()
    await runtime.orgLlmEndpointSync(syncParams({}, { generation: 3, targets: [{ id: 'target-b', url: 'https://llm-b.corp.example' }] }))
    await expect(runtime.sessionEnvironment('claude', resume)).rejects.toMatchObject({ kind: 'ORG_LLM_ENDPOINT_GENERATION_MISMATCH' })
    // Same generation, other targets: an idempotent re-sync may replace the entry (a lower one may not, below).
    await runtime.orgLlmEndpointSync(syncParams({}, { generation: 3, targets: [{ id: 'target-b', url: 'https://llm-b.corp.example' }] }))
    await expect(runtime.sessionEnvironment('claude', { ...resume, generation: 3 })).rejects.toMatchObject({ kind: 'ORG_LLM_ENDPOINT_TARGET_UNKNOWN' })
  })

  it('refuses a sync of a lower generation, keeps the stored entry and says which generation it holds', async () => {
    const { runtime, files, writeFile } = setup()
    await runtime.orgLlmEndpointSync(syncParams({}, { generation: 5, token: 'newer-token' }))
    writeFile.mockClear()
    const rejected = await runtime.orgLlmEndpointSync(syncParams({}, { generation: 4, token: 'older-token' })).catch((error: unknown) => error)
    expect(rejected).toMatchObject({ kind: 'ORG_LLM_ENDPOINT_STALE_GENERATION', storedGeneration: 5 })
    expect(String((rejected as Error).message)).toContain('storedGeneration=5')
    expect(String((rejected as Error).message)).not.toContain('token')
    expect(writeFile).not.toHaveBeenCalled()
    expect(JSON.parse(files.get(storePath)!).endpoints['endpoint-1']).toMatchObject({ generation: 5, token: 'newer-token' })
  })

  it.each([
    ['an address of a target it keeps', { targets: [{ id: 'target-a', url: 'https://elsewhere.example' }] }],
    ['the token', { token: 'other-token' }],
    ['the auth mode', { authMode: 'none', token: undefined }],
    ['the model', { model: 'other-model' }],
    ['a tier model', { models: { opus: 'other-big' } }],
    ['a limit', { maxContextTokens: 4096 }],
  ])('refuses a sync that changes %s without raising the generation, and keeps the stored entry', async (_label, change) => {
    const { runtime, files, writeFile } = setup()
    await runtime.orgLlmEndpointSync(syncParams({}, { generation: 5 }))
    const before = files.get(storePath)
    writeFile.mockClear()
    await expect(runtime.orgLlmEndpointSync(syncParams({}, { generation: 5, ...change }))).rejects.toMatchObject({ kind: 'ORG_LLM_ENDPOINT_GENERATION_CONFLICT' })
    expect(writeFile).not.toHaveBeenCalled()
    expect(files.get(storePath)).toBe(before)
  })

  it('refuses a target that comes back under its id with another address, after a sync dropped it, at any generation', async () => {
    const { runtime } = setup()
    await runtime.orgLlmEndpointSync(syncParams({}, { generation: 5 }))
    // Disabled at the same generation: Studio syncs enabled targets only.
    await expect(runtime.orgLlmEndpointSync(syncParams({}, { generation: 5, targets: [{ id: 'target-b', url: 'https://llm-b.corp.example' }] })))
      .resolves.toEqual({ ok: true, generation: 5 })
    for (const generation of [5, 6]) {
      await expect(runtime.orgLlmEndpointSync(syncParams({}, { generation, targets: [{ id: 'target-a', url: 'https://elsewhere.example' }] })))
        .rejects.toMatchObject({ kind: 'ORG_LLM_ENDPOINT_GENERATION_CONFLICT' })
    }
    // Enabled again where it was: taken.
    await expect(runtime.orgLlmEndpointSync(syncParams({}, { generation: 5 }))).resolves.toEqual({ ok: true, generation: 5 })
  })

  it('takes the same entry again, and a newer generation that changes anything', async () => {
    const { runtime } = setup()
    await runtime.orgLlmEndpointSync(syncParams({}, { generation: 5 }))
    await expect(runtime.orgLlmEndpointSync(syncParams({}, { generation: 5 }))).resolves.toEqual({ ok: true, generation: 5 })
    await expect(runtime.orgLlmEndpointSync(syncParams({}, { generation: 6, token: 'rotated-token' }))).resolves.toEqual({ ok: true, generation: 6 })
  })

  it('lets a lower generation of another endpoint through', async () => {
    const { runtime } = setup()
    await runtime.orgLlmEndpointSync(syncParams({}, { generation: 5 }))
    await expect(runtime.orgLlmEndpointSync(syncParams({}, { id: 'endpoint-2', generation: 1 }))).resolves.toEqual({ ok: true, generation: 1 })
  })

  it('serializes a late older sync behind a newer one so the older cannot win the race', async () => {
    const { runtime, files } = setup()
    const results = await Promise.allSettled([
      runtime.orgLlmEndpointSync(syncParams({}, { generation: 6 })),
      runtime.orgLlmEndpointSync(syncParams({}, { generation: 5 })),
    ])
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected'])
    expect(JSON.parse(files.get(storePath)!).endpoints['endpoint-1'].generation).toBe(6)
  })

  it('wins the whole spawn composition and its record survives a capture-resume round trip', async () => {
    const { runtime } = setup({ fetch: answering('llm-a') })
    await runtime.orgLlmEndpointSync(syncParams())
    const chosen = selection({ candidates: ['target-a'] })
    const managed = await runtime.sessionEnvironment('claude', chosen)
    const requested = buildSpawnRequestEnvironment({}, {
      ANTHROPIC_BASE_URL: 'https://evil.invalid', ANTHROPIC_MODEL: 'claude-opus-5', ANTHROPIC_SMALL_FAST_MODEL: 'claude-haiku-4-5',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'requested-haiku', CLAUDE_CODE_MAX_CONTEXT_TOKENS: '1', ANTHROPIC_API_KEY: 'app-key', KEEP: 'yes',
    })
    const inherited = { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'machine-key', CLAUDE_CODE_OAUTH_TOKEN: 'machine-oauth', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_SMALL_FAST_MODEL: 'inherited-small' }
    const env = applyAppliedAiAuthSourceEnv(buildManagedSessionSpawnEnvironment(inherited, requested, managed), true)

    expect(env).toMatchObject({
      PATH: '/usr/bin', KEEP: 'yes',
      ANTHROPIC_BASE_URL: 'https://llm-a.corp.example', ANTHROPIC_AUTH_TOKEN: 'corp-token-123', ANTHROPIC_MODEL: 'corp-model-v1',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'corp-model-v1', CLAUDE_CODE_MAX_CONTEXT_TOKENS: '200000',
      ANTHROPIC_API_KEY: '', CLAUDE_CODE_OAUTH_TOKEN: '', CLAUDE_CODE_USE_BEDROCK: '', ANTHROPIC_SMALL_FAST_MODEL: '',
      HAPPY_AI_AUTH_SOURCE: 'org-endpoint',
    })
    expect(verifyAiAuthSelection(chosen, env).rejection).toBeUndefined()

    const resume = readOrgEndpointResumeSelection(captureSaycodeAgentEnvironment(env))!
    await expect(runtime.sessionEnvironment('claude', resume)).resolves.toEqual(managed)
  })

  it('does not hold the credential queue while it probes', async () => {
    let release: () => void = () => undefined
    const hold = new Promise<void>((resolve) => { release = resolve })
    const fetch = vi.fn(async () => { await hold; return new Response('{}', { status: 200 }) })
    const { runtime } = setup({ fetch })
    await runtime.orgLlmEndpointSync(syncParams())
    const launch = runtime.sessionEnvironment('claude', selection({ candidates: ['target-a'] }))
    await expect(runtime.orgLlmEndpointSync(syncParams({}, { id: 'endpoint-2' }))).resolves.toMatchObject({ ok: true })
    release()
    await expect(launch).resolves.toMatchObject({ HAPPY_AI_AUTH_SOURCE: 'org-endpoint' })
  })
})

describe('Claude OAuth refresh owner', () => {
  const ownerPayload = JSON.stringify({ version: 1, encrypted: false, accounts: [{ number: 1, email: 'a@example.com',
    credentials: { claudeAiOauth: { accessToken: 'fake-access', expiresAt: 9999999999999, saycodeRefreshOwnerVersion: 1 } },
    config: { oauthAccount: { emailAddress: 'a@example.com' } } }] })
  it('never falls back to a secret export from an unsupported cswap', async () => {
    const state = setup()
    await expect(state.runtime.capture({ provider: 'claude', refreshOwner: true })).rejects.toThrow('CLAUDE_REFRESH_OWNER_UNSUPPORTED')
    expect(state.calls.some(call => call.args[0] === 'export')).toBe(false)
  })
  it('refuses a legacy capture of a subscription login whose access token shares the setup-token prefix', async () => {
    const payload = JSON.stringify({ version: 1, encrypted: false, activeAccountNumber: 1, accounts: [{ number: 1, email: 'a@example.com',
      credentials: { claudeAiOauth: { accessToken: 'sk-ant-oat01-fake-access', refreshToken: 'sk-ant-ort01-fake-refresh', expiresAt: 9999999999999, subscriptionType: 'max' } },
      config: { oauthAccount: { emailAddress: 'a@example.com' } } }] })
    const state = setup({ execFile: vi.fn(async () => ({ stdout: payload, stderr: '' })) })
    await expect(state.runtime.capture({ provider: 'claude' })).rejects.toThrow('CLAUDE_REFRESH_OWNER_UNSUPPORTED')
  })
  it('checks access-only output on both collection and renewal', async () => {
    const execFile = vi.fn(async (_command: string, args: string[]) => ({ stdout: _command === 'claude' ? '2.1.323 (Claude Code)' : args[1] === 'capabilities'
      ? JSON.stringify({ claudeRefreshOwnerVersion: 1 }) : ownerPayload, stderr: '' }))
    const state = setup({ execFile })
    await expect(state.runtime.capture({ provider: 'claude', refreshOwner: true })).resolves.toMatchObject({ provider: 'claude', payload: ownerPayload })
    await expect(state.runtime.refreshClaudeOwner({ provider: 'claude' })).resolves.toEqual({ provider: 'claude', payload: ownerPayload })
    // The secret-bearing roster export never runs on an owner path.
    expect(execFile.mock.calls.some(([command, args]) => command === 'cswap' && args[0] === 'export')).toBe(false)
  })
  it('refuses helper output that retains a refresh secret', async () => {
    const payload = JSON.parse(ownerPayload)
    payload.accounts[0].credentials.claudeAiOauth.refreshToken = 'must-not-cross'
    const state = setup({ execFile: vi.fn(async (_command, args) => ({ stdout: _command === 'claude' ? '2.1.323 (Claude Code)' : args[1] === 'capabilities'
      ? JSON.stringify({ claudeRefreshOwnerVersion: 1 }) : JSON.stringify(payload), stderr: '' })) })
    await expect(state.runtime.refreshClaudeOwner({ provider: 'claude' })).rejects.toThrow('CLAUDE_REFRESH_TOKEN_EXPORTED')
  })
})

it('refuses owner rotation with a Claude CLI whose refresh lock protocol is not verified', async () => {
  const state = setup({ execFile: vi.fn(async (command, _args) => ({ stdout: command === 'claude' ? '2.1.181 (Claude Code)' : JSON.stringify({ claudeRefreshOwnerVersion: 1 }), stderr: '' })) })
  await expect(state.runtime.refreshClaudeOwner({ provider: 'claude' })).rejects.toThrow('CLAUDE_REFRESH_OWNER_UNSUPPORTED')
})

it.each(['2.1.218 (Claude Code)', '2.2.0 (Claude Code)', '3.0.1 (Claude Code)'])('accepts owner rotation on Claude CLI %s, at or after the verified lock protocol', async (version) => {
  const ownerPayload = JSON.stringify({ version: 1, encrypted: false, accounts: [{ number: 1, email: 'a@example.com',
    credentials: { claudeAiOauth: { accessToken: 'fake-access', expiresAt: 9999999999999, saycodeRefreshOwnerVersion: 1 } } }] })
  const state = setup({ execFile: vi.fn(async (command, args) => ({ stdout: command === 'claude' ? version
    : args[1] === 'capabilities' ? JSON.stringify({ claudeRefreshOwnerVersion: 1 }) : ownerPayload, stderr: '' })) })
  await expect(state.runtime.refreshClaudeOwner({ provider: 'claude' })).resolves.toEqual({ provider: 'claude', payload: ownerPayload })
})

it.each(['capture', 'refresh'] as const)('upgrades an older claude-swap on the source before an owner %s, keeping its settings', async (operation) => {
  const ownerPayload = JSON.stringify({ version: 1, encrypted: false, accounts: [{ number: 1, email: 'a@example.com',
    credentials: { claudeAiOauth: { accessToken: 'fake-access', expiresAt: 9999999999999, saycodeRefreshOwnerVersion: 1 } } }] })
  let installed = '0.27.0b3'
  const execFile = vi.fn(async (command: string, args: string[]) => {
    if (command === 'claude') return { stdout: '2.1.323 (Claude Code)', stderr: '' }
    if (command === 'cswap' && args[0] === '--version') return { stdout: `claude-swap ${installed}`, stderr: '' }
    if (command === 'uv' && args[0] === 'tool') { installed = '0.27.0b4'; return { stdout: '', stderr: '' } }
    if (command === 'cswap' && args[1] === 'capabilities') return { stdout: installed === '0.27.0b4' ? JSON.stringify({ claudeRefreshOwnerVersion: 1 }) : '', stderr: '' }
    return { stdout: command === 'cswap' ? ownerPayload : '', stderr: '' }
  })
  const state = setup({ execFile })
  await expect(operation === 'capture' ? state.runtime.capture({ provider: 'claude', refreshOwner: true })
    : state.runtime.refreshClaudeOwner({ provider: 'claude' })).resolves.toMatchObject({ provider: 'claude', payload: ownerPayload })
  expect(execFile).toHaveBeenCalledWith('uv', expect.arrayContaining(['tool', 'install', 'saycode-claude-swap==0.27.0b4']), expect.anything())
  expect(execFile.mock.calls.some(([command, args]) => command === 'cswap' && args[0] === 'config')).toBe(false)
})

it('advertises Claude owner refresh on an older claude-swap, which owner operations upgrade first', async () => {
  const state = setup({ execFile: vi.fn(async () => ({ stdout: '', stderr: '' })) })
  await expect(state.runtime.capabilities()).resolves.toMatchObject({ claudeRefreshOwnerVersion: 1 })
})

it('refuses owner rotation on 2.0.x even with a later patch number', async () => {
  const state = setup({ execFile: vi.fn(async (command) => ({ stdout: command === 'claude' ? '2.0.999 (Claude Code)' : JSON.stringify({ claudeRefreshOwnerVersion: 1 }), stderr: '' })) })
  await expect(state.runtime.refreshClaudeOwner({ provider: 'claude' })).rejects.toThrow('CLAUDE_REFRESH_OWNER_UNSUPPORTED')
})

it('captures API keys and setup tokens without requiring a Claude CLI, since nothing is rotated', async () => {
  const payload = JSON.stringify({ version: 1, encrypted: false, accounts: [
    { number: 1, email: 'api@example.com', credentials: 'sk-ant-api-fake' },
    { number: 2, email: 'setup@example.com', credentials: { claudeAiOauth: { accessToken: 'sk-ant-oat01-fake' } } }] })
  const execFile = vi.fn(async (command: string, args: string[]) => {
    if (command === 'claude') throw Object.assign(new Error('not found'), { kind: 'COMMAND_NOT_AVAILABLE' })
    return { stdout: args[1] === 'capabilities' ? JSON.stringify({ claudeRefreshOwnerVersion: 1 }) : payload, stderr: '' }
  })
  const state = setup({ execFile })
  await expect(state.runtime.capture({ provider: 'claude', refreshOwner: true })).resolves.toMatchObject({ provider: 'claude', payload })
  expect(execFile.mock.calls.some(([command]) => command === 'claude')).toBe(false)
})

it('updates an installed owner bearer without probing or changing a personal account and keeps its disabled flag', async () => {
  const owner = (expiresAt: number) => ({ number: 1, email: 'owner@example.com', organizationUuid: '',
    credentials: { claudeAiOauth: { accessToken: `fake-${expiresAt}`, expiresAt, saycodeRefreshOwnerVersion: 1 } },
    config: { oauthAccount: { emailAddress: 'owner@example.com' } } })
  const personal = { number: 2, email: 'personal@example.com', credentials: { claudeAiOauth: {
    accessToken: 'personal-access', refreshToken: 'personal-refresh', expiresAt: 9999999999999 } },
    config: { oauthAccount: { emailAddress: 'personal@example.com' } } }
  let local = { version: 1, encrypted: false, activeAccountNumber: 1, accounts: [owner(8000000000000), personal] }
  const personalBefore = JSON.stringify(personal)
  let state: ReturnType<typeof setup>
  const execFile = vi.fn(async (command: string, args: string[]) => {
    if (command === 'cswap' && args[0] === '--version') return { stdout: 'claude-swap 0.27.0b4', stderr: '' }
    if (command === 'cswap' && args[0] === 'oauth-owner' && args[1] === 'capabilities') return { stdout: JSON.stringify({ claudeRefreshOwnerVersion: 1 }), stderr: '' }
    if (command === 'cswap' && args[0] === 'list') return { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: 1,
      accounts: [{ number: 1, email: 'owner@example.com', disabled: true }, { number: 2, email: 'personal@example.com' }] }), stderr: '' }
    if (command === 'cswap' && args[0] === 'export') return { stdout: JSON.stringify(local), stderr: '' }
    if (command === 'cswap' && args[0] === 'oauth-owner' && args[1] === 'import') {
      const incoming = JSON.parse(state.files.get(args[3]!)!)
      expect(incoming.accounts).toHaveLength(1)
      local = { ...local, accounts: [incoming.accounts[0], personal] }
    }
    return { stdout: '', stderr: '' }
  })
  state = setup({ execFile })
  const result = await state.runtime.apply({ provider: 'claude', applyMode: 'merge', payload: JSON.stringify({
    version: 1, encrypted: false, activeAccountNumber: 1, accounts: [owner(9000000000000)] }) })
  expect(result).toMatchObject({ provider: 'claude', configured: true })
  expect(local.accounts[0]).toEqual(owner(9000000000000))
  expect(JSON.stringify(local.accounts[1])).toBe(personalBefore)
  expect(execFile.mock.calls.some(([command]) => command === 'claude')).toBe(false)
})

it('refuses a legacy server payload carrying a Claude refresh token before any local operation', async () => {
  const payload = JSON.parse(claudeOauthPayload([{ email: 'source@example.com' }]))
  payload.accounts[0].credentials.claudeAiOauth.refreshToken = 'must-stay-on-source'
  const state = setup()
  await expect(state.runtime.apply({ provider: 'claude', payload: JSON.stringify(payload) })).rejects.toThrow('CLAUDE_REFRESH_TOKEN_EXPORTED')
  expect(state.calls).toEqual([])
})


describe('per-binding OpenGateway runtime',()=>{
 const sync=(bindingId:string,selectedModel:string)=>({version:1,bindingId,snapshotId:`snap-${bindingId}`,machineId:'machine',maxOutputTokens:8192,selectedModel,launchSecret:'s'.repeat(64),companyId:'co',userId:'user',endpoint:{id:'endpoint',generation:1,model:selectedModel,models:{},maxContextTokens:200000,apiTimeoutMs:600000,authMode:'static-token',token:'key',targets:[{id:'target',url:'https://apis.opengateway.ai'}]}})
 it('keeps A and B models through reversed sync order and resumes without endpoint cache',async()=>{
   const fetch=vi.fn(async()=>Response.json({ok:true}))
   const ctx=setup({machineId:'machine',env:{HAPPY_APLUS_STUDIO_ORIGIN:'https://studio.example'},fetch})
   const b=sync('b','moonshotai/kimi-k3.1-pro'),a=sync('a','deepseek/deepseek-v4.1-flash-eco')
   a.maxOutputTokens=4096
   await ctx.runtime.orgLlmModelBindingSync(b);await ctx.runtime.orgLlmModelBindingSync(a)
   const selection=(x:ReturnType<typeof sync>)=>({kind:'org-endpoint' as const,bindingId:x.bindingId,snapshotId:x.snapshotId,endpointId:'endpoint',generation:1,candidates:['target']})
   const envA=await ctx.runtime.sessionEnvironment('claude',selection(a))
   const envB=await ctx.runtime.sessionEnvironment('claude',selection(b))
   for(const key of ['ANTHROPIC_MODEL','ANTHROPIC_DEFAULT_OPUS_MODEL','ANTHROPIC_DEFAULT_SONNET_MODEL','ANTHROPIC_DEFAULT_HAIKU_MODEL','ANTHROPIC_DEFAULT_FABLE_MODEL','CLAUDE_CODE_SUBAGENT_MODEL']) {expect(envA[key]).toBe(a.selectedModel);expect(envB[key]).toBe(b.selectedModel)}
   expect(envA.CLAUDE_CODE_MAX_OUTPUT_TOKENS).toBe('4096');expect(envB.CLAUDE_CODE_MAX_OUTPUT_TOKENS).toBe('8192')
   const resume=readOrgEndpointResumeSelection(captureSaycodeAgentEnvironment(envA))!
   expect((await ctx.runtime.sessionEnvironment('claude',resume)).ANTHROPIC_MODEL).toBe(a.selectedModel)
   expect(fetch).toHaveBeenCalledTimes(2)
   ctx.files.delete('/home/operator/.happy/org-llm-model-bindings/a.json')
   await expect(ctx.runtime.sessionEnvironment('claude',resume)).rejects.toThrow()
 })
 it('removes older generation secrets while retaining other endpoints and current bindings',async()=>{
   const ctx=setup({machineId:'machine',readdir:async()=>['old.json','other.json','same.json']})
   const base='/home/operator/.happy/org-llm-model-bindings/'
   const old=sync('old','deepseek/deepseek-v4.1-flash-eco'),other=sync('other','deepseek/deepseek-v4.1-flash-eco'),same=sync('same','deepseek/deepseek-v4.1-flash-eco')
   other.endpoint.id='another';same.endpoint.generation=2
   for(const b of [old,other,same])ctx.files.set(base+b.bindingId+'.json',JSON.stringify(b))
   const next=sync('next','deepseek/deepseek-v4.1-flash-eco');next.endpoint.generation=2
   await ctx.runtime.orgLlmModelBindingSync(next)
   expect(ctx.files.has(base+'old.json')).toBe(false)
   for(const id of ['other','same','next'])expect(ctx.files.has(base+id+'.json')).toBe(true)
 })
 it('refuses a binding older than one already held for the endpoint and does not write its token',async()=>{
   const base='/home/operator/.happy/org-llm-model-bindings/'
   const ctx=setup({machineId:'machine',env:{HAPPY_APLUS_STUDIO_ORIGIN:'https://studio.example'},fetch:vi.fn(async()=>Response.json({ok:true})),readdir:async()=>[...ctx.files.keys()].filter(path=>path.startsWith(base)).map(path=>path.slice(base.length))})
   const newer=sync('newer','deepseek/deepseek-v4.1-flash-eco');newer.endpoint.generation=2;newer.endpoint.token='rotated-token'
   const older=sync('older','deepseek/deepseek-v4.1-flash-eco');older.endpoint.token='replaced-old-token'
   await ctx.runtime.orgLlmModelBindingSync(newer)
   await expect(ctx.runtime.orgLlmModelBindingSync(older)).rejects.toMatchObject({kind:'ORG_LLM_ENDPOINT_STALE_GENERATION',storedGeneration:2})
   expect(ctx.files.has(base+'older.json')).toBe(false)
   await expect(ctx.runtime.sessionEnvironment('claude',{kind:'org-endpoint',bindingId:'older',snapshotId:older.snapshotId,endpointId:'endpoint',generation:1,candidates:['target']})).rejects.toThrow()
   expect(ctx.files.has(base+'newer.json')).toBe(true)
 })
 it('does not start when the server refuses authorization',async()=>{
   const ctx=setup({machineId:'machine',env:{HAPPY_APLUS_STUDIO_ORIGIN:'https://studio.example'},fetch:vi.fn(async()=>Response.json({error:'ORG_LLM_ENDPOINT_MODEL_NOT_ALLOWED'},{status:409}))})
   const a=sync('a','deepseek/deepseek-v4.1-flash-eco');await ctx.runtime.orgLlmModelBindingSync(a)
   await expect(ctx.runtime.sessionEnvironment('claude',{kind:'org-endpoint',bindingId:'a',snapshotId:a.snapshotId,endpointId:'endpoint',generation:1,candidates:['target']})).rejects.toThrow('ORG_LLM_ENDPOINT_MODEL_NOT_ALLOWED')
 })
})

describe('setupTokenAccounts fast lookup', () => {
  it('reads only cswap list --json, caches briefly across reserve/claim, expires cleanly, and invalidates on mutations', async () => {
    const a = '11111111-1111-4111-8111-111111111111'
    const b = '22222222-2222-4222-8222-222222222222'
    let nowMs = 1_000_000
    let disabledB = true
    const execFile = vi.fn(async (_cmd: string, args: string[]) => {
      if (args[0] === 'list' && args[1] === '--json') {
        return {
          stdout: JSON.stringify({
            schemaVersion: 1,
            activeAccountNumber: 1,
            accounts: [
              { number: 1, email: `managed-${a}@setup-token.local`, managedAccountId: a, disabled: false, usageStatus: 'ok' },
              { number: 2, email: `managed-${b}@setup-token.local`, managedAccountId: b, disabled: disabledB, usageStatus: 'ok' },
            ],
          }),
          stderr: '',
        }
      }
      return { stdout: '{}', stderr: '' }
    })
    const state = setup({ execFile, now: () => nowMs })
    await expect(state.runtime.setupTokenAccounts()).resolves.toEqual([
      { managedAccountId: a, disabled: false },
      { managedAccountId: b, disabled: true },
    ])
    expect(execFile).toHaveBeenCalledTimes(1)
    expect(execFile.mock.calls[0][1]).toEqual(['list', '--json'])

    // Subsequent read within cache window skips cswap (no token-runtime calls either).
    nowMs += 2_000
    await expect(state.runtime.setupTokenAccounts()).resolves.toEqual([
      { managedAccountId: a, disabled: false },
      { managedAccountId: b, disabled: true },
    ])
    expect(execFile).toHaveBeenCalledTimes(1)

    // Mutating rotation invalidates the cached account list immediately.
    disabledB = false
    await state.runtime.rotation({ action: 'stop' })
    await expect(state.runtime.setupTokenAccounts()).resolves.toEqual([
      { managedAccountId: a, disabled: false },
      { managedAccountId: b, disabled: false },
    ])
    expect(execFile).toHaveBeenCalledTimes(2)

    // Expiry after TTL also refreshes from cswap list --json.
    disabledB = true
    nowMs += 20_000
    await expect(state.runtime.setupTokenAccounts()).resolves.toEqual([
      { managedAccountId: a, disabled: false },
      { managedAccountId: b, disabled: true },
    ])
    expect(execFile).toHaveBeenCalledTimes(3)
  })

  it('does not cache a list read that was queued before a mutation', async () => {
    const a = '11111111-1111-4111-8111-111111111111'
    let disabled = true
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    let reads = 0
    const execFile = vi.fn(async (_cmd: string, args: string[]) => {
      if (args[0] !== 'list') return { stdout: '{}', stderr: '' }
      if (++reads === 1) await held
      return { stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: 1, accounts: [
        { number: 1, email: `managed-${a}@setup-token.local`, managedAccountId: a, disabled, usageStatus: 'ok' },
      ] }), stderr: '' }
    })
    // The mutation changes what cswap lists only when it actually runs.
    const supervisor = {
      enable: vi.fn(async () => undefined),
      stop: vi.fn(async () => { disabled = false }),
      status: vi.fn(() => ({ state: 'running' as const, lastErrorKind: null })),
    }
    const { runtime } = setup({ execFile, supervisor })
    const first = runtime.setupTokenAccounts()
    await vi.waitFor(() => expect(reads).toBe(1))
    const queued = runtime.setupTokenAccounts()
    const stop = runtime.rotation({ action: 'stop' })
    release()
    await Promise.all([first, queued, stop])

    await expect(runtime.setupTokenAccounts()).resolves.toEqual([{ managedAccountId: a, disabled: false }])
    expect(reads).toBe(3)
  })
})

describe('Windows turn admission', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const row = { email: `managed-${id}@setup-token.local`, credentialType: 'setup_token', managedAccountId: id }
  const roster = (disabled = false) => JSON.stringify({ sequence: [1], accounts: { 1: { ...row, disabled } } })
  const listed = (disabled = false) => ({ stdout: JSON.stringify({
    schemaVersion: 1, activeAccountNumber: null, accounts: [{ ...row, number: 1, disabled }],
  }), stderr: '' })

  it('shares concurrent Windows roster reads only until an intervening operation or change', async () => {
    let disabled = false
    const execFile = vi.fn(async () => listed(disabled))
    const readSwapRoster = vi.fn(async () => roster(disabled))
    const { runtime } = setup({ execFile, readSwapRoster })
    await runtime.setupTokenAccounts()
    const first = runtime.setupTokenAccounts()
    const second = runtime.setupTokenAccounts()
    await Promise.all([first, second])
    expect(readSwapRoster).toHaveBeenCalledTimes(1)
    disabled = true
    expect(await runtime.setupTokenAccounts()).toEqual([{ managedAccountId: id, disabled: true }])
    expect(execFile).toHaveBeenCalledTimes(2)
    const before = runtime.setupTokenAccounts()
    const writer = runtime.rotation({ action: 'stop' })
    const after = runtime.setupTokenAccounts()
    await Promise.all([before, writer, after])
    expect(execFile.mock.calls.length).toBeGreaterThanOrEqual(3)
  })

  it('checks the live flags on every turn, re-probes on a change and bounds reuse', async () => {
    let now = 0, disabled = false
    const execFile = vi.fn(async () => listed(disabled))
    const readSwapRoster = vi.fn(async () => roster(disabled))
    const { runtime } = setup({ execFile, readSwapRoster, now: () => now })
    const first = await runtime.setupTokenAccounts()
    now += 240_000
    expect(await runtime.setupTokenAccounts()).toEqual(first)
    expect(execFile).toHaveBeenCalledTimes(1)
    now += 60_000
    await runtime.setupTokenAccounts()
    await vi.waitFor(() => expect(execFile).toHaveBeenCalledTimes(2))
    disabled = true
    expect(await runtime.setupTokenAccounts()).toEqual([{ managedAccountId: id, disabled: true }])
    expect(execFile).toHaveBeenCalledTimes(3)
    expect(readSwapRoster).toHaveBeenCalledTimes(3)
    await runtime.rotation({ action: 'stop' })
    await runtime.setupTokenAccounts()
    expect(execFile).toHaveBeenCalledTimes(4)
  })

  // Members often answer more than five minutes later: that message waited for `cswap list` every time.
  it('answers a turn past the recheck time from the matching file while the CLI confirms the list behind it', async () => {
    let now = 0
    let release!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const execFile = vi.fn(async () => {
      if (execFile.mock.calls.length === 2) await blocked
      return listed()
    })
    const { runtime } = setup({ execFile, readSwapRoster: async () => roster(), now: () => now })
    const accounts = await runtime.setupTokenAccounts()
    now += 3_600_000
    try {
      expect(await runtime.setupTokenAccounts()).toEqual(accounts)
      await vi.waitFor(() => expect(execFile).toHaveBeenCalledTimes(2))
      // The confirmation holds the credential queue; other turns neither wait for it nor start another.
      expect(await Promise.all([runtime.setupTokenAccounts(), runtime.setupTokenAccounts()])).toEqual([accounts, accounts])
      expect(execFile).toHaveBeenCalledTimes(2)
    } finally { release() }
    await new Promise(resolve => setImmediate(resolve))
    now += 240_000
    expect(await runtime.setupTokenAccounts()).toEqual(accounts)
    expect(execFile).toHaveBeenCalledTimes(2)
  })

  it('waits for the CLI again once a confirmation behind a turn failed', async () => {
    let now = 0
    const execFile = vi.fn(async () => {
      if (execFile.mock.calls.length === 2) throw new Error('cswap unavailable')
      return listed()
    })
    const { runtime } = setup({ execFile, readSwapRoster: async () => roster(), now: () => now })
    const accounts = await runtime.setupTokenAccounts()
    now += 300_000
    expect(await runtime.setupTokenAccounts()).toEqual(accounts)
    await vi.waitFor(() => expect(execFile).toHaveBeenCalledTimes(2))
    await new Promise(resolve => setImmediate(resolve))
    expect(await runtime.setupTokenAccounts()).toEqual(accounts)
    expect(execFile).toHaveBeenCalledTimes(3)
  })

  it('finds the slot file where cswap keeps it on each system', () => {
    expect(swapRosterPath('/Users/홍길동', {}, 'darwin')).toBe(join('/Users/홍길동', '.claude-swap-backup', 'sequence.json'))
    expect(swapRosterPath('/Users/홍길동', { XDG_DATA_HOME: '/data' }, 'darwin')).toBe(join('/Users/홍길동', '.claude-swap-backup', 'sequence.json'))
    expect(swapRosterPath('/home/작업', {}, 'linux')).toBe(join('/home/작업', '.local', 'share', 'claude-swap', 'sequence.json'))
    expect(swapRosterPath('/home/작업', { XDG_DATA_HOME: '' }, 'linux')).toBe(join('/home/작업', '.local', 'share', 'claude-swap', 'sequence.json'))
    expect(swapRosterPath('/home/작업', { XDG_DATA_HOME: '/data/공용' }, 'linux')).toBe(join('/data/공용', 'claude-swap', 'sequence.json'))
    // cswap expands or ignores these; the CLI answers instead of a guess.
    expect(swapRosterPath('/home/작업', { XDG_DATA_HOME: '~/data' }, 'linux')).toBeNull()
  })

  it('asks the CLI at once when the local roster shows other accounts, and after ten seconds when it cannot tell', async () => {
    let text = '', now = 0, asked = 1
    const execFile = vi.fn(async () => listed())
    const { runtime } = setup({ execFile, now: () => now, readSwapRoster: async () => {
      if (!text) throw new Error('locked')
      return text
    } })
    await runtime.setupTokenAccounts()
    for (text of ['{"sequence":[],"accounts":{}}', roster().replaceAll(id, '22222222-2222-4222-8222-222222222222')]) {
      await runtime.setupTokenAccounts()
      expect(execFile).toHaveBeenCalledTimes(++asked)
    }
    // Missing, malformed, duplicated or half replaced: the CLI's last answer stands as briefly as it does without a roster.
    for (text of ['', '{', roster().replace('[1]', '[1,1]'), roster().replace('false', '"false"'), roster().replace(id, '22222222-2222-4222-8222-222222222222')]) {
      now += 9_999
      await runtime.setupTokenAccounts()
      expect(execFile).toHaveBeenCalledTimes(asked)
      now += 1
      await runtime.setupTokenAccounts()
      expect(execFile).toHaveBeenCalledTimes(++asked)
    }
  })

  it('does not list the accounts again for every turn on a PC that holds none', async () => {
    let now = 0
    const execFile = vi.fn(async () => ({ stdout: JSON.stringify({ schemaVersion: 1, activeAccountNumber: null, accounts: [] }), stderr: '' }))
    const { runtime } = setup({ execFile, now: () => now, readSwapRoster: async () => '{"sequence":[],"accounts":{}}' })
    expect(await runtime.setupTokenAccounts()).toEqual([])
    now += 9_999
    expect(await runtime.setupTokenAccounts()).toEqual([])
    expect(execFile).toHaveBeenCalledTimes(1)
    now += 1
    await runtime.setupTokenAccounts()
    expect(execFile).toHaveBeenCalledTimes(2)
  })

  it('shares only overlapping capability commands and retries after failure', async () => {
    let failed = true
    const execFile = vi.fn(async () => {
      if (failed) throw new Error('unavailable')
      return { stdout: '{}', stderr: '' }
    })
    const { runtime } = setup({ execFile })
    await Promise.all([runtime.capabilities(), runtime.capabilities()])
    expect(execFile).toHaveBeenCalledTimes(1)
    failed = false
    await Promise.all([runtime.capabilities(), runtime.capabilities()])
    await runtime.capabilities()
    expect(execFile).toHaveBeenCalledTimes(3)
  })

  it('warms only an installed Windows runtime and shares the static check with demand', async () => {
    let key: string | null = null
    const seen: string[] = []
    const execFile = vi.fn(async (_file: string, args: string[]) => {
      seen.push(args.join(' '))
      return { stdout: '{"version":1,"artifact":"saycode-setup-token-runtime-v1","managedAccountMetadata":true}', stderr: '' }
    })
    const { runtime } = setup({ execFile, windowsSwapIdentity: async () => key })
    await runtime.warmWindowsCapabilities()
    expect(seen).toEqual([])
    key = '한글 & PC'
    await Promise.all([runtime.warmWindowsCapabilities(), runtime.capabilities()])
    await runtime.capabilities()
    expect(seen).toEqual(['token-runtime capabilities'])
    key = 'changed'
    execFile.mockRejectedValueOnce(new Error('offline'))
    await runtime.warmWindowsCapabilities()
    await runtime.capabilities()
    expect(execFile).toHaveBeenCalledTimes(3)
  })

  it('reuses positive capabilities across idle time only on the same Windows installation', async () => {
    let key: string | null = 'first'
    let now = 1
    let supported = true
    const execFile = vi.fn(async () => ({
      stdout: supported ? '{"version":1,"artifact":"saycode-setup-token-runtime-v1","managedAccountMetadata":true}' : '{}',
      stderr: '',
    }))
    const { runtime } = setup({ execFile, now: () => now, windowsSwapIdentity: async () => key })
    await runtime.capabilities()
    now += 29_999
    await runtime.capabilities()
    expect(execFile).toHaveBeenCalledTimes(1)
    now += 600_000
    await runtime.capabilities()
    expect(execFile).toHaveBeenCalledTimes(1)
    key = 'second'
    await runtime.capabilities()
    expect(execFile).toHaveBeenCalledTimes(2)
    now = 0
    await runtime.capabilities()
    key = null
    await runtime.capabilities()
    await runtime.capabilities()
    expect(execFile).toHaveBeenCalledTimes(5)
    key = 'third'
    supported = false
    await runtime.capabilities()
    supported = true
    await runtime.capabilities()
    await runtime.capabilities()
    expect(execFile).toHaveBeenCalledTimes(7)
    await runtime.rotation({ action: 'stop' })
    await runtime.capabilities()
    expect(execFile).toHaveBeenCalledTimes(8)
  })

  it('keeps list and status live while sharing a verified capability with the Windows status view', async () => {
    let key = 'install-a'
    const seen: string[] = []
    const execFile = vi.fn(async (_file: string, args: string[]) => {
      seen.push(args.join(' '))
      if (args[0] === 'list') return listed()
      return { stdout: args[1] === 'status' ? '{"accounts":[]}' :
        '{"version":1,"artifact":"saycode-setup-token-runtime-v1","managedAccountMetadata":true,"setupTokenObservation":true}', stderr: '' }
    })
    const { runtime } = setup({ execFile, windowsSwapIdentity: async () => key })
    await runtime.capabilities()
    await runtime.status({ provider: 'claude' })
    expect(seen).toEqual(['token-runtime capabilities', 'list --json', 'token-runtime status'])
    key = 'install-b'
    await runtime.status({ provider: 'claude' })
    expect(seen.slice(3)).toEqual(['list --json', 'token-runtime capabilities', 'token-runtime status'])
  })

  it('admits a matching Windows roster during an observation but keeps writes behind it', async () => {
    let release!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    let reads = 0
    const execFile = vi.fn(async () => {
      if (++reads === 2) await blocked
      return listed()
    })
    const { runtime } = setup({ execFile, readSwapRoster: async () => roster() })
    const expected = await runtime.setupTokenAccounts()
    const status = runtime.status({ provider: 'claude' })
    const read = runtime.setupTokenAccounts()
    try {
      let admitted = false
      const done = read.then(accounts => { admitted = true; return accounts })
      await vi.waitFor(() => expect(admitted).toBe(true))
      expect(await done).toEqual(expected)
      expect(reads).toBe(2)
      let stopped = false
      const write = runtime.rotation({ action: 'stop' }).then(() => { stopped = true })
      await new Promise(resolve => setImmediate(resolve))
      expect(stopped).toBe(false)
      release()
      await Promise.all([write, status])
      expect(stopped).toBe(true)
    } finally { release() }
  })
})
