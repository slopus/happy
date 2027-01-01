import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { LaunchMcpRequest } from '@/aplus/launchMcpServers'
import type { MachineType } from './machineTypeMarker'

export const CHAT_ATTACHMENT_MCP_NAME = 'saycode-chat-attachment'
/**
 * The reader is part of the Fasoo inspector, so the organization's integration rule allows it with that extension
 * (Desktop specs/org-integration-control R13). Set here, on a redeemed handoff only; its port changes at every start.
 */
const FASOO_INSPECTOR_EXTENSION_ID = 'buzzni.fasoo-inspector'
const referencePrefix = 'Saycode-Local '
const maxPendingLaunches = 128
const launchTtlMs = 5 * 60_000
const identifier = z.string().regex(/^[A-Za-z0-9._:-]{1,256}$/)

export const chatAttachmentLaunchSchema = z.object({
    companyId: identifier,
    targetKind: z.enum(['personal', 'project']),
    targetId: identifier,
    agent: z.enum(['claude', 'codex']),
    url: z.string().regex(/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/mcp$/).refine(value => URL.canParse(value) && new URL(value).href === value),
    authorization: z.string().length(50).regex(/^Bearer [A-Za-z0-9_-]{43}$/),
}).strict()

export type ChatAttachmentLaunch = z.infer<typeof chatAttachmentLaunchSchema>
export type ChatAttachmentLaunchBinding = Readonly<Pick<ChatAttachmentLaunch, 'companyId' | 'targetKind' | 'targetId'> & { ref: string }>
type LaunchScope = { targetKind: ChatAttachmentLaunch['targetKind']; targetId: string; agent: string }

/** Stages the locally authenticated broker's credential outside the socket request and any persisted launch options. */
export function createChatAttachmentLaunches(now = Date.now) {
    const entries = new Map<string, { launch: ChatAttachmentLaunch; expiresAt: number }>()

    return {
        stage(launch: ChatAttachmentLaunch): string | null {
            const current = now()
            for (const [id, entry] of entries) {
                if (entry.expiresAt <= current) entries.delete(id)
            }
            if (entries.size >= maxPendingLaunches) return null
            const id = randomUUID()
            entries.set(id, { launch, expiresAt: current + launchTtlMs })
            return id
        },
        apply(request: LaunchMcpRequest | undefined, scope: LaunchScope | null, onRedeemed?: (binding: ChatAttachmentLaunchBinding) => void): LaunchMcpRequest | undefined {
            const entry = request?.servers[CHAT_ATTACHMENT_MCP_NAME]
            if (!request || !entry) return request
            const servers = { ...request.servers }
            delete servers[CHAT_ATTACHMENT_MCP_NAME]
            const reference = entry.transport === 'http' ? entry.headers?.Authorization : undefined
            const id = reference?.startsWith(referencePrefix) ? reference.slice(referencePrefix.length) : undefined
            const stored = id ? entries.get(id) : undefined
            if (id && stored && stored.expiresAt <= now()) entries.delete(id)
            else if (id && stored && entry.transport === 'http' && scope &&
                stored.launch.targetKind === scope.targetKind && stored.launch.targetId === scope.targetId &&
                stored.launch.agent === scope.agent && stored.launch.url === entry.url) {
                entries.delete(id)
                const { url, authorization, companyId, targetKind, targetId } = stored.launch
                onRedeemed?.({ ref: id, companyId, targetKind, targetId })
                servers[CHAT_ATTACHMENT_MCP_NAME] = { transport: 'http', url, headers: { Authorization: authorization }, extensionId: FASOO_INSPECTOR_EXTENSION_ID }
                return { servers, dropped: request.dropped }
            }
            return { servers, dropped: [...request.dropped, { name: CHAT_ATTACHMENT_MCP_NAME, reason: 'invalid' }] }
        },
    }
}

/**
 * Desktop and Studio check the person, their PC and their conversation. This PC only keeps the reader away from a PC
 * several people share; it asks for no organization device approval, so an installed inspector works at once.
 */
export function stageOnOwnPc(
    launches: Pick<ReturnType<typeof createChatAttachmentLaunches>, 'stage'>,
    readMachineType: () => Promise<MachineType | null>,
) {
    return async (launch: ChatAttachmentLaunch) => await readMachineType() === 'shared' ? null : launches.stage(launch)
}
