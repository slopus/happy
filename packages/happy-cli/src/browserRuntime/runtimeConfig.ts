/**
 * Runtime configuration file (`/etc/abp/runtime.json`, root 0600, mounted
 * read-only into the Runtime container).
 *
 * Identity (machine, workspace, profile owners) and trust (issuer public
 * keys, daemon token hash) come only from here, never from a request. The
 * file holds no secret: the daemon token is stored as its SHA-256.
 * Errors name the offending field but never quote file content.
 */
import { createPublicKey } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { z } from 'zod'
import type { TrustedIssuer } from './auth'
import type { AuthMode, MachineId, PrincipalId, ProfileId, WorkspaceId } from './contracts'
import { isSiteOrigin } from './policy'
import { MAX_SHARED_PROFILES, TENANCY_MODES, sharedProfileId } from './tenancy'

const id = z.string().min(1).max(256)
const origin = z.string().refine((value) => {
    try { return new URL(value).origin === value } catch { return false }
}, 'must be a bare origin such as https://shop.example')

const profileSchema = z.object({
    profileId: id,
    principalId: id,
    /** Browser container endpoints; may instead come from ABP_PROFILES. */
    cdpHttpUrl: z.string().url().optional(),
    instanceUrl: z.string().url().optional(),
    /** x11vnc of the browser container on the profile network (`host:port`), for the Runtime viewer. */
    vncAddress: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}:\d{1,5}$/, 'must be host:port').optional(),
    /** The profile's current assignment (schema 2). */
    assignmentId: z.string().regex(/^[0-9a-f]{32}$/, 'must be 32 lowercase hex characters').optional(),
}).strict()

const schema = z.object({
    schemaVersion: z.union([z.literal(1), z.literal(2)]).default(1),
    /** dedicated: one assigned user (default). shared: a profile per user, 0 to 8 (schema 2). */
    tenancyMode: z.enum(TENANCY_MODES).default('dedicated'),
    sharedPageView: z.boolean().optional(),
    dedicatedPageView: z.boolean().optional(),
    /** A reassignment awaits verification: task API and broker closed until opened on the admin socket. */
    admissionHold: z.boolean().default(false),
    authMode: z.enum(['harness', 'production']),
    nativeService: z.object({
        // Legacy native installations remain guarded; new basic installs opt in explicitly.
        networkProtection: z.enum(['basic', 'guard']).default('guard'),
        platform: z.literal('darwin'), runtimeUid: z.number().int().min(200).max(0x7fffffff),
        runtimeGid: z.number().int().min(200).max(0x7fffffff), browserUid: z.number().int().min(200).max(0x7fffffff),
        browserGid: z.number().int().min(200).max(0x7fffffff), policyEpoch: z.number().int().positive().safe(),
        proxyPort: z.number().int().min(1024).max(65535),
    }).strict().optional(),
    /** Single-user PC: the runtime and its browser run as the signed-in OS user (no service
     * identity, no network guard). Paths and sockets derive from the user's fixed Saycode
     * directory; brokerSocketPath/adminSocketPath are not used in this mode. */
    personalDesktop: z.object({
        platform: z.enum(['darwin', 'win32']),
        browserExecutable: z.string().min(1).max(1024),
    }).strict().refine(({ platform, browserExecutable }) => {
        const path = platform === 'win32' ? win32 : posix
        return path.isAbsolute(browserExecutable) && path.normalize(browserExecutable) === browserExecutable && !browserExecutable.includes('\0')
    }, { path: ['browserExecutable'], message: 'must be a normalized absolute path' }).optional(),
    machineId: id,
    workspaceId: id,
    profiles: z.array(profileSchema),
    trustedIssuers: z.array(z.object({ kid: id, publicKeyPem: z.string().min(1).max(4096) }).strict()).default([]),
    /** Shared machines: users whose profile the operator removed, and when (abp-stack remove-profile). */
    profileTombstones: z.array(z.object({ principalId: id, removedAtMs: z.number().int().nonnegative() }).strict()).max(1024).default([]),
    /** Site policy entries; their action rules are validated by the policy module. */
    sites: z.array(z.object({
        origin: z.string().refine(isSiteOrigin, 'must be a bare origin such as https://shop.example, or "*" for all sites'),
    }).passthrough()).default([]),
    runtimeHost: z.string().min(1).default('0.0.0.0'),
    runtimePort: z.number().int().min(1).max(65_535).default(8787),
    brokerSocketPath: z.string().startsWith('/').default('/run/abp/broker.sock'),
    adminSocketPath: z.string().startsWith('/').default('/run/abp/admin.sock'),
    /** Group that may connect to the broker socket (abp-session); the Runtime chowns the socket to it. */
    /** Grace period for resuming sessions after their process exits. */
    brokerOrphanTtlMs: z.number().int().positive().default(60 * 60_000),
    brokerSocketGid: z.number().int().nonnegative().optional(),
    /** SHA-256 (hex) of the daemon token installed at /var/lib/abp/daemon-token. */
    daemonTokenSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    /** Origins the viewer WebSocket accepts besides loopback ones. Defense in depth only: the one-time viewer ticket is the boundary. */
    viewerOrigins: z.array(origin).default([]),
    /** Studio web origins that open the console through the preview relay and hand it its capability (window.opener). */
    consoleHostOrigins: z.array(origin).default([]),
    adaptiveSpaceQuota: z.boolean().default(true),
    maxAgentWindows: z.number().int().min(1).max(16).default(4),
    /** Open task spaces per profile; default min(4, maxAgentWindows), never above maxAgentWindows. */
    maxSpacesPerProfile: z.number().int().min(1).max(16).optional(),
    /** Spaces whose tasks are all finished are closed after this long without activity. */
    spaceIdleReclaimMs: z.number().int().min(60_000).max(24 * 60 * 60_000).default(15 * 60_000),
    retentionDays: z.number().int().min(1).max(365).default(7),
}).strict().superRefine((config, ctx) => {
    const seen = new Set<string>()
    for (const [index, profile] of config.profiles.entries()) {
        if (seen.has(profile.profileId)) ctx.addIssue({ code: 'custom', path: ['profiles', index, 'profileId'], message: 'duplicate profileId' })
        seen.add(profile.profileId)
    }
    if (config.tenancyMode === 'dedicated' && config.profiles.length === 0)
        ctx.addIssue({ code: 'custom', path: ['profiles'], message: 'dedicated tenancy needs one profile' })
    if (config.tenancyMode === 'dedicated' && config.profileTombstones.length > 0)
        ctx.addIssue({ code: 'custom', path: ['profileTombstones'], message: 'only a shared machine removes profiles' })
    if (config.sharedPageView && (config.tenancyMode !== 'shared' || config.authMode !== 'production'))
        ctx.addIssue({ code: 'custom', path: ['sharedPageView'], message: 'requires shared production tenancy' })
    if (config.tenancyMode === 'shared') {
        if (config.schemaVersion !== 2) ctx.addIssue({ code: 'custom', path: ['schemaVersion'], message: 'shared tenancy needs schema 2' })
        if (config.profiles.length > MAX_SHARED_PROFILES) ctx.addIssue({ code: 'custom', path: ['profiles'], message: `shared tenancy runs at most ${MAX_SHARED_PROFILES} profiles` })
        // The broker finds a session user's profile by this name.
        for (const [index, profile] of config.profiles.entries())
            if (profile.profileId !== sharedProfileId(profile.principalId)) ctx.addIssue({ code: 'custom', path: ['profiles', index, 'profileId'], message: "must be the owner's shared profile id (u-<16 hex of sha256(principalId)>)" })
    }
    for (const [index, issuer] of config.trustedIssuers.entries()) {
        let type: string | undefined
        try { type = createPublicKey(issuer.publicKeyPem).asymmetricKeyType } catch { type = undefined }
        if (type !== 'ed25519') ctx.addIssue({ code: 'custom', path: ['trustedIssuers', index, 'publicKeyPem'], message: 'must be an Ed25519 public key (PEM)' })
    }
    if (config.maxSpacesPerProfile !== undefined && config.maxSpacesPerProfile > config.maxAgentWindows)
        ctx.addIssue({ code: 'custom', path: ['maxSpacesPerProfile'], message: 'must not exceed maxAgentWindows' })
    if (config.schemaVersion === 2) {
        for (const [index, profile] of config.profiles.entries())
            if (!profile.assignmentId) ctx.addIssue({ code: 'custom', path: ['profiles', index, 'assignmentId'], message: 'schema 2 needs an assignmentId per profile' })
        // The dedicated broker ledger keys every profile's assignment together, so reassigning one profile would
        // retire sessions that use only the others: one profile. The shared ledger keeps each profile apart.
        if (config.tenancyMode === 'dedicated' && config.profiles.length > 1)
            ctx.addIssue({ code: 'custom', path: ['profiles'], message: 'dedicated tenancy supports one profile per machine' })
    } else {
        for (const [index, profile] of config.profiles.entries())
            if (profile.assignmentId) ctx.addIssue({ code: 'custom', path: ['profiles', index, 'assignmentId'], message: 'needs schemaVersion 2' })
        if (config.admissionHold) ctx.addIssue({ code: 'custom', path: ['admissionHold'], message: 'needs schemaVersion 2' })
    }
    if (config.authMode === 'production') {
        if (config.schemaVersion !== 2) ctx.addIssue({ code: 'custom', path: ['schemaVersion'], message: 'production needs schema 2 (profile assignments); reinstall with abp-install' })
        if (config.trustedIssuers.length === 0) ctx.addIssue({ code: 'custom', path: ['trustedIssuers'], message: 'production needs at least one trusted issuer' })
        if (!config.daemonTokenSha256 && !config.nativeService && !config.personalDesktop) ctx.addIssue({ code: 'custom', path: ['daemonTokenSha256'], message: 'production needs the daemon token hash' })
    }
    if (config.nativeService && (config.authMode !== 'production' || config.tenancyMode !== 'dedicated' ||
        config.nativeService.runtimeUid === config.nativeService.browserUid || config.runtimeHost !== '127.0.0.1' ||
        config.daemonTokenSha256 !== undefined || config.brokerSocketGid !== undefined ||
        config.brokerSocketPath !== '/Library/Application Support/SaycodeNative/run/broker.sock' ||
        config.adminSocketPath !== '/Library/Application Support/SaycodeNative/run/admin.sock' ||
        config.nativeService.proxyPort === config.runtimePort ||
        config.profiles.some(p => p.cdpHttpUrl || p.instanceUrl || p.vncAddress)))
        ctx.addIssue({ code: 'custom', path: ['nativeService'], message: 'native production requires isolated identities, fixed local sockets and signed broker requests' })
    // A personal runtime is never a weaker reading of a protected installation.
    if (config.personalDesktop && (config.nativeService || config.authMode !== 'production' || config.tenancyMode !== 'dedicated' ||
        config.runtimeHost !== '127.0.0.1' || config.daemonTokenSha256 !== undefined || config.brokerSocketGid !== undefined ||
        config.profiles.some(p => p.cdpHttpUrl || p.instanceUrl || p.vncAddress)))
        ctx.addIssue({ code: 'custom', path: ['personalDesktop'], message: 'a personal desktop runtime requires production, one local user, a loopback API and signed broker requests' })
})

export interface RuntimeConfig extends Omit<z.infer<typeof schema>, 'authMode' | 'machineId' | 'workspaceId' | 'trustedIssuers' | 'maxSpacesPerProfile' | 'profileTombstones'> {
    maxSpacesPerProfile: number
    sharedPageView: boolean
    dedicatedPageView: boolean
    authMode: AuthMode
    machineId: MachineId
    workspaceId: WorkspaceId
    trustedIssuers: TrustedIssuer[]
    profilePrincipals: ReadonlyMap<ProfileId, PrincipalId>
    profileTombstones: ReadonlyMap<PrincipalId, number>
    /** Each profile's assignment (schema 2); undefined for a schema 1 (harness) file. */
    profileAssignments?: ReadonlyMap<ProfileId, string>
}

export function parseRuntimeConfig(value: unknown, platform: NodeJS.Platform = process.platform): RuntimeConfig {
    const parsed = schema.safeParse(value)
    if (!parsed.success) {
        // Issue messages are ours or zod's generic text; received values are never included.
        const detail = parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.code === 'unrecognized_keys' ? `unknown key(s) ${issue.keys.join(', ')}` : issue.message}`).join('; ')
        throw new Error(`ABP runtime config is invalid: ${detail}`)
    }
    const config = parsed.data
    const dedicated = config.tenancyMode === 'dedicated' && config.authMode === 'production' && !config.nativeService &&
        (platform === 'linux' && !config.personalDesktop || platform === 'win32' && config.personalDesktop?.platform === 'win32')
    if (config.dedicatedPageView && !dedicated) throw new Error('dedicatedPageView requires dedicated Linux or personal Windows production')
    return {
        ...config,
        dedicatedPageView: config.dedicatedPageView ?? (dedicated && platform === 'win32'),
        sharedPageView: config.sharedPageView ?? (platform === 'linux' && config.tenancyMode === 'shared' && config.authMode === 'production'),
        maxSpacesPerProfile: config.maxSpacesPerProfile ?? Math.min(4, config.maxAgentWindows),
        machineId: config.machineId as MachineId,
        workspaceId: config.workspaceId as WorkspaceId,
        profilePrincipals: new Map(config.profiles.map((profile) => [profile.profileId as ProfileId, profile.principalId as PrincipalId])),
        profileTombstones: new Map(config.profileTombstones.map((entry) => [entry.principalId as PrincipalId, entry.removedAtMs])),
        ...config.schemaVersion === 2
            ? { profileAssignments: new Map(config.profiles.map((profile) => [profile.profileId as ProfileId, profile.assignmentId as string])) }
            : {},
    }
}

export function loadRuntimeConfig(path: string): RuntimeConfig {
    let raw: unknown
    try {
        raw = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
        throw new Error('ABP runtime config is unreadable or not JSON')
    }
    return parseRuntimeConfig(raw)
}
