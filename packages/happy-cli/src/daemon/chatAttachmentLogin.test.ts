import { describe, expect, it, vi } from 'vitest'
import { confirmAttachmentLogin } from './chatAttachmentLogin'
import { managedSetupTokenEmail } from './claudeSetupToken'
import { applyAppliedAiAuthSourceEnv, verifyAiAuthSelection } from './sessionEnv'

const login = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', storedClaudeAiLogin: true }
function fixture() {
    const env = applyAppliedAiAuthSourceEnv({})
    const initial = verifyAiAuthSelection(undefined, env)
    expect(initial.appliedSource).toBe('unknown')
    return {
        env, cwd: 'C:\\한글 & 검증', home: 'C:\\사용자',
        read: vi.fn(async (_path: string): Promise<string | null> => null),
        claude: vi.fn(async () => JSON.stringify(login)),
        codex: vi.fn(async (_cwd: string) => true),
    }
}

describe('Windows attachment reader local login evidence', () => {
    it.each(['claude', 'codex'] as const)('checks the native %s login without changing billing or credential selection', async agent => {
        const deps = fixture()
        await expect(confirmAttachmentLogin(agent, deps)).resolves.toBe(true)
        if (agent === 'codex') expect(deps.codex).toHaveBeenCalledWith(deps.cwd)
        else expect(deps.claude).toHaveBeenCalledOnce()
        expect(deps.env.HAPPY_AI_AUTH_SOURCE).toBe('unknown')
    })
    it.each(['ANTHROPIC_BASE_URL', 'anthropic_auth_token', 'CLAUDE_CODE_OAUTH_TOKEN', 'HAPPY_CLAUDE_PATH', 'CLAUDE_CONFIG_DIR'])('rejects %s', async key => {
        const deps = fixture()
        deps.env[key] = 'override'
        expect(await confirmAttachmentLogin('claude', deps)).toBe(false)
        expect(deps.claude).not.toHaveBeenCalled()
    })
    it.each([{ loggedIn: false }, { authMethod: 'api_key' }, { storedClaudeAiLogin: false }, { apiProvider: 'bedrock' }])('refuses insufficient Claude proof %j', async patch => {
        const deps = fixture()
        deps.claude.mockResolvedValue(JSON.stringify({ ...login, ...patch }))
        expect(await confirmAttachmentLogin('claude', deps)).toBe(false)
    })
    it('refuses custom providers, unknown logins and unreadable custody', async () => {
        const deps = fixture()
        deps.codex.mockResolvedValue(false)
        expect(await confirmAttachmentLogin('codex', deps)).toBe(false)
        deps.codex.mockResolvedValue(true)
        deps.env.OPENAI_BASE_URL = 'override'
        expect(await confirmAttachmentLogin('codex', deps)).toBe(false)
        deps.read.mockRejectedValue(new Error('denied'))
        expect(await confirmAttachmentLogin('claude', deps)).toBe(false)
    })
    it('rejects an imported login and a conflicting assignment appearing during the check', async () => {
        const deps = fixture()
        deps.read.mockImplementation(async path => path.endsWith('generations.json') ? '{"version":1,"generations":{"claude":1}}' : null)
        expect(await confirmAttachmentLogin('claude', deps)).toBe(false)
        deps.codex.mockImplementation(async () => { deps.read.mockResolvedValue('invalid'); return true })
        expect(await confirmAttachmentLogin('codex', deps)).toBe(false)
    })
    it.each([
        { managed: ['slot'], pending: false, expected: true },
        { managed: [], pending: false, expected: false },
        { managed: ['slot'], pending: true, expected: false },
    ])('distinguishes separate setup-token slots from competing CLI credentials %j', async ({ managed, pending, expected }) => {
        const deps = fixture()
        const entry = { scope: 'other', userId: 'user', appliedMachineId: 'other-pc', provider: 'claude',
            generation: 1, fingerprint: 'a'.repeat(64), payloadDigest: null, desired: ['slot'], owned: ['slot'], managed, pending }
        deps.read.mockImplementation(async path => path.endsWith('groups.json') ? JSON.stringify({ version: 1, entries: [entry] }) : null)
        expect(await confirmAttachmentLogin('claude', deps)).toBe(expected)
    })
    it('refuses an organization setup-token that is the active native Claude login', async () => {
        const deps = fixture()
        const entry = { scope: 'org', userId: 'user', provider: 'claude', generation: 1, fingerprint: 'a'.repeat(64),
            payloadDigest: null, desired: ['slot'], owned: ['slot'], managed: ['slot'], managedHeld: ['slot'], pending: false }
        deps.read.mockImplementation(async path => path.endsWith('groups.json') ? JSON.stringify({ version: 1, entries: [entry] }) : null)
        deps.claude.mockResolvedValue(JSON.stringify({ ...login, email: managedSetupTokenEmail('11111111-1111-4111-8111-111111111111') }))
        expect(await confirmAttachmentLogin('claude', deps)).toBe(false)
        deps.claude.mockResolvedValue(JSON.stringify({ ...login, email: 'person@example.com' }))
        expect(await confirmAttachmentLogin('claude', deps)).toBe(true)
    })
})
