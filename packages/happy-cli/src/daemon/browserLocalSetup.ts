import { randomBytes } from 'node:crypto'
import { BrowserBridge, deriveBrowserSetupPairingToken, getPairingBasicAccess, type BrowserSetupPolicy } from './browserBridge'
import { CHROME_WEB_STORE_EXTENSION_ID } from './browserNativeHostRegistration'
import { GENERAL_CHROME_APPROVAL, SETTINGS_CHROME_APPROVAL, type ChromeBasicGrant } from './chromeBasicAccess'
import type { ChromeProjectCaller } from './browserExtensionScope'

const SCOPE = /^bv1_[A-Za-z0-9_-]{32}$/
const TTL = 5 * 60 * 1000
interface Operation { id: string; profile: string; expires: number; consumed: boolean }
export interface LocalBrowserSetupStatus {
    state: 'idle' | 'waiting' | 'connected' | 'revoked' | 'expired' | 'probe-failed'
    operationId?: string
    profile?: string
    extensionDirectory: string
    extensionId: string
    extensionVersion: string
    optionsUrl?: string
    storeExtensionId: string
    chromeBasicAccess?: boolean
    generalControlSupported?: boolean
    settingsAlwaysAllow?: boolean
    chromeBasicAccessFromSettings?: boolean
    basicAccessGeneration?: string
}

export function shouldEnableBrowserLocalSetup({ policy, host }: {
    policy: BrowserSetupPolicy | null
    host: string
}): boolean {
    return policy !== null && host === '127.0.0.1'
}

/** Trusted daemon service; native config never crosses the public progress DTO. */
export class BrowserLocalSetup {
    private readonly operations = new Map<string, Operation>()
    private serial: Promise<unknown> = Promise.resolve()
    constructor(private readonly options: {
        bridge: BrowserBridge
        ensureHost?(): Promise<void>
        readToken(): Promise<string>
        port: number
        extension(): { directory: string; id: string; version: string }
        persistPolicy(policy: BrowserSetupPolicy): Promise<void>
        now?: () => number
        /** This daemon's own server lookup of its owner's key; the extension never supplies one. */
        extensionScope?(signal?: AbortSignal, projectCaller?: ChromeProjectCaller): Promise<{ viewerKey: string; account: string }>
        settingsScope?(token: string, studioOrigin: string, signal: AbortSignal): Promise<string>
    }) {}

    private scope(key: string) { if (!SCOPE.test(key)) throw new Error('INVALID_SCOPE') }
    private now() { return this.options.now?.() ?? Date.now() }
    private exclusive<T>(work: () => Promise<T>): Promise<T> {
        const next = this.serial.then(work, work)
        this.serial = next.catch(() => {})
        return next
    }
    private metadata() {
        const extension = this.options.extension()
        return { ...(this.options.settingsScope ? { generalControlSupported: true } : {}), extensionDirectory: extension.directory, extensionId: extension.id, extensionVersion: extension.version, storeExtensionId: CHROME_WEB_STORE_EXTENSION_ID }
    }
    /** `extensionId` picks which install opens the setup page: the bundled one (default) or the Web Store listing. */
    begin(viewerKey: string, profile: string, extensionId?: string, control?: { studioOrigin: string; studioToken: string }): Promise<LocalBrowserSetupStatus & { operationId: string; optionsUrl: string }> {
        return this.exclusive(async () => {
            this.scope(viewerKey)
            if (!profile.trim() || profile.length > 128 || /[\x00-\x1f]/.test(profile)) throw new Error('INVALID_PROFILE')
            const metadata = this.metadata()
            const target = extensionId ?? metadata.extensionId
            // The daemon cannot see which store version Chrome installed; callers send the store ID only once it supports setup pairing (>= 0.2.0).
            if (target !== metadata.extensionId && target !== CHROME_WEB_STORE_EXTENSION_ID) throw new Error('INVALID_EXTENSION')
            const operation: Operation = { id: randomBytes(24).toString('base64url'), profile, expires: this.now() + TTL, consumed: false }
            const policy = this.options.bridge.getSetupPolicy()
            if (control) {
                const owner = await this.options.settingsScope?.(control.studioToken, control.studioOrigin, AbortSignal.timeout(8000))
                if (owner !== viewerKey || target !== CHROME_WEB_STORE_EXTENSION_ID) throw new Error('SCOPE_UNAVAILABLE')
            }
            const generation = randomBytes(24).toString('base64url')
            policy[viewerKey] = { pairingId: operation.id, profile, ...(control ? { basicAccess: { generation }, generalControlGeneration: generation } : {}) }
            // Durable write precedes permission grant; a failed write cannot authorize control.
            await this.options.persistPolicy(policy)
            this.options.bridge.setSetupPolicy(policy)
            this.operations.set(viewerKey, operation)
            return { state: 'waiting', operationId: operation.id, profile, ...metadata,
                optionsUrl: `chrome-extension://${target}/src/options.html?setup=${operation.id}` }
        })
    }
    consume(operationId: string): Promise<{ token: string; port: number; host: string; viewerKey: string; pairingId: string; profile: string }> {
        return this.exclusive(async () => {
            const entry = [...this.operations].find(([, op]) => op.id === operationId)
            if (!entry || entry[1].consumed || entry[1].expires <= this.now()) throw new Error('SETUP_EXPIRED')
            const [viewerKey, op] = entry
            const token = deriveBrowserSetupPairingToken(await this.options.readToken(), viewerKey, op.id)
            op.consumed = true
            return { token, port: this.options.port, host: '127.0.0.1', viewerKey, pairingId: op.id, profile: op.profile }
        })
    }
    /** What the extension may show before the user approves; grants nothing. */
    async offer(): Promise<{ account: string }> {
        return { account: (await this.serverScope()).account }
    }
    /** The extension-side approval: the asking profile replaces this account's earlier pairing. */
    async connect(profile: string) {
        const { viewerKey } = await this.serverScope()
        return this.consume((await this.begin(viewerKey, profile)).operationId)
    }
    private async serverScope(signal?: AbortSignal, projectCaller?: ChromeProjectCaller): Promise<{ viewerKey: string; account: string }> {
        let scope: { viewerKey: string; account: string }
        try {
            if (!this.options.extensionScope) throw new Error('SCOPE_UNAVAILABLE')
            scope = await this.options.extensionScope(signal, projectCaller)
        } catch (error) {
            throw new Error(error instanceof Error && error.message === 'MACHINE_NOT_ELIGIBLE' ? 'MACHINE_NOT_ELIGIBLE' : 'SCOPE_UNAVAILABLE')
        }
        if (!SCOPE.test(scope.viewerKey)) throw new Error('SCOPE_UNAVAILABLE')
        return scope
    }
    async status(viewerKey: string): Promise<LocalBrowserSetupStatus> {
        this.scope(viewerKey)
        await this.options.ensureHost?.()
        const metadata = this.metadata()
        const policy = this.options.bridge.getSetupPolicy()
        const grant = policy[viewerKey]
        if (!grant) return { state: Object.hasOwn(policy, viewerKey) ? 'revoked' : 'idle', ...metadata }
        const base = { operationId: grant.pairingId, profile: grant.profile, chromeBasicAccess: !!getPairingBasicAccess(grant).policyRevision,
            settingsAlwaysAllow: !!this.options.settingsScope, ...metadata }
        const connection = this.options.bridge.connections(viewerKey).find(c => c.profile === grant.profile && c.pairingId === grant.pairingId)
        if (!connection) {
            const op = this.operations.get(viewerKey)
            // A consumed pairing whose Chrome is offline is waiting to reconnect, not an expired setup.
            return { state: op && !op.consumed && op.expires <= this.now() ? 'expired' : 'waiting', ...base }
        }
        try {
            const result = await this.options.bridge.request('tabs_list', {}, { viewerKey, profile: grant.profile, timeoutMs: 5000 })
            // Account switches/revocation during the probe must not turn stale replies into success.
            const current = this.options.bridge.getSetupPolicy()[viewerKey]
            const stillConnected = this.options.bridge.connections(viewerKey).some(c => c.profile === grant.profile && c.pairingId === grant.pairingId)
            if (!current || current.pairingId !== grant.pairingId || !stillConnected) return { state: 'revoked', ...metadata }
            if (!result || typeof result !== 'object' || !Array.isArray((result as { tabs?: unknown }).tabs)) throw new Error('INVALID_PROBE')
            const basicAccess = getPairingBasicAccess(current)
            return { state: 'connected', ...base, chromeBasicAccess: !!basicAccess.policyRevision,
                basicAccessGeneration: basicAccess.generation, chromeBasicAccessFromSettings: basicAccess.policyRevision === SETTINGS_CHROME_APPROVAL || basicAccess.policyRevision === GENERAL_CHROME_APPROVAL }
        } catch { return { state: 'probe-failed', ...base } }
    }
    rememberBasic(viewerKey: string, connectionId: string, grant: ChromeBasicGrant, signal: AbortSignal, projectCaller?: ChromeProjectCaller) {
        return this.exclusive(async () => {
            this.scope(viewerKey)
            if (signal.aborted || grant.policyRevision === GENERAL_CHROME_APPROVAL || grant.policyRevision === SETTINGS_CHROME_APPROVAL) return 'CHROME_BASIC_ACCESS_CHANGED'
            let owner
            try { owner = await this.serverScope(signal, projectCaller) }
            catch (error) {
                if (signal.aborted) return 'CHROME_BASIC_ACCESS_CHANGED'
                if (!(error instanceof Error) || error.message !== 'MACHINE_NOT_ELIGIBLE') return 'CHROME_BASIC_ACCESS_OWNER_UNVERIFIED'
                return projectCaller ? 'CHROME_BASIC_ACCESS_PROJECT_UNVERIFIED' : 'CHROME_BASIC_ACCESS_OWNER_MISMATCH'
            }
            if (signal.aborted) return 'CHROME_BASIC_ACCESS_CHANGED'
            if (owner.viewerKey !== viewerKey) return 'CHROME_BASIC_ACCESS_OWNER_MISMATCH'
            const current = this.options.bridge.chromeBasicAccess(viewerKey, connectionId)
            const policy = this.options.bridge.getSetupPolicy()
            const pairing = policy[viewerKey]
            if (!pairing || current?.generation !== grant.generation || current.policyRevision === GENERAL_CHROME_APPROVAL || current.policyRevision === SETTINGS_CHROME_APPROVAL) return 'CHROME_BASIC_ACCESS_CHANGED'
            policy[viewerKey] = { ...pairing, basicAccess: grant }
            try { await this.options.persistPolicy(policy) }
            catch { return 'CHROME_BASIC_ACCESS_SAVE_FAILED' }
            this.options.bridge.setSetupPolicy(policy)
            return null
        })
    }
    allowBasicFromSettings(input: { viewerKey: string; operationId: string; basicAccessGeneration: string; studioOrigin: string; studioToken: string }, signal: AbortSignal): Promise<boolean> {
        return this.exclusive(async () => {
            const { viewerKey, operationId, basicAccessGeneration, studioOrigin, studioToken } = input
            this.scope(viewerKey)
            const owner = await this.options.settingsScope?.(studioToken, studioOrigin, signal).catch(() => null)
            if (owner !== viewerKey || signal.aborted) return false
            const policy = this.options.bridge.getSetupPolicy()
            const pairing = policy[viewerKey]
            if (pairing?.pairingId !== operationId || getPairingBasicAccess(pairing).generation !== basicAccessGeneration || !this.options.bridge.connections(viewerKey).some(
                connection => connection.pairingId === operationId && connection.profile === pairing.profile,
            )) return false
            if (getPairingBasicAccess(pairing).policyRevision === GENERAL_CHROME_APPROVAL || getPairingBasicAccess(pairing).policyRevision === SETTINGS_CHROME_APPROVAL) return true
            const generation = randomBytes(24).toString('base64url')
            policy[viewerKey] = { ...pairing, basicAccess: { generation }, settingsApprovalGeneration: generation }
            await this.options.persistPolicy(policy)
            this.options.bridge.setSetupPolicy(policy)
            return true
        })
    }
    revokeBasic(viewerKey: string): Promise<boolean> {
        return this.exclusive(async () => {
            this.scope(viewerKey)
            const policy = this.options.bridge.getSetupPolicy()
            const pairing = policy[viewerKey]
            if (!pairing) return false
            policy[viewerKey] = { pairingId: pairing.pairingId, profile: pairing.profile, basicAccess: { generation: randomBytes(24).toString('base64url') } }
            this.options.bridge.setSetupPolicy(policy)
            await this.options.persistPolicy(policy)
            return true
        })
    }
    revoke(viewerKey: string): Promise<LocalBrowserSetupStatus> {
        return this.exclusive(async () => {
            this.scope(viewerKey)
            const policy = this.options.bridge.getSetupPolicy()
            policy[viewerKey] = null
            // Immediately deny new/ongoing calls even if durable revocation fails.
            this.options.bridge.setSetupPolicy(policy)
            this.operations.delete(viewerKey)
            await this.options.persistPolicy(policy)
            return { state: 'revoked', ...this.metadata() }
        })
    }
}
