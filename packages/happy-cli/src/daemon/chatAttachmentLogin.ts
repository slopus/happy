import { join } from 'node:path'
import { CLAUDE_AUTH_OVERRIDE_ENV_KEYS } from '@/claude/utils/claudeAuthOverrideEnv'
import { hasCompetingGroupLogin, type GroupProvider } from './aiCredentialGroups'
import { managedSetupTokenId } from './claudeSetupToken'

interface LoginCheck {
    env: NodeJS.ProcessEnv
    home: string
    cwd: string
    read(path: string): Promise<string | null>
    claude(): Promise<string>
    codex(cwd: string): Promise<boolean>
}

async function clearCustody(agent: GroupProvider, deps: LoginCheck) {
    const read = (name: string) => deps.read(join(deps.home, '.happy', name))
    const custody = await read('ai-credential-groups.json')
    if (hasCompetingGroupLogin(custody, agent)) return false
    const raw = await read('ai-credential-apply-generations.json')
    if (raw !== null) {
        const record = JSON.parse(raw)
        if (record?.version !== 1 || !record.generations || typeof record.generations !== 'object' ||
            Array.isArray(record.generations) || agent in record.generations) return false
    }
    return agent !== 'claude' || await read('ai-credential-provenance.json') === null
}

/** Evidence for a redeemed, own-PC reader only. Never use this to select credentials or attribute usage. */
export async function confirmAttachmentLogin(agent: string, deps: LoginCheck): Promise<boolean> {
    if (agent !== 'codex' && agent !== 'claude') return false
    const blocked = new Set(agent === 'claude'
        ? [...CLAUDE_AUTH_OVERRIDE_ENV_KEYS, 'HAPPY_CLAUDE_PATH', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR']
        : ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'CODEX_API_KEY', 'CHATGPT_BASE_URL', 'CODEX_HOME', 'HAPPY_CODEX_PATH'])
    if (Object.entries(deps.env).some(([key, value]) => value && blocked.has(key.toUpperCase()))) return false
    try {
        if (!await clearCustody(agent, deps)) return false
        if (agent === 'claude') {
            const status = JSON.parse(await deps.claude())
            if (status?.loggedIn !== true || status.authMethod !== 'claude.ai' ||
                status.apiProvider !== 'firstParty' || status.storedClaudeAiLogin !== true) return false
            // An organization setup-token switched in as the native login looks personal in every other field.
            if (managedSetupTokenId(status.email) !== null) return false
        } else if (!await deps.codex(deps.cwd)) return false
        return await clearCustody(agent, deps)
    } catch {
        return false
    }
}
