import { join } from 'node:path'
import { readBrowserSetupPolicy, writeBrowserSetupPolicy } from './browserLocalSetupStore'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import type { BrowserLocalSetup } from './browserLocalSetup'
import type { BrowserBridge } from './browserBridge'
import { chromeAccessGeneration, chromeBasicGrantSchema } from './chromeBasicAccess'

const scope = z.string().regex(/^bv1_[A-Za-z0-9_-]{32}$/)

/** Older test builds could pair. Only retire their scoped local permission, never contact the shared host. */
export function attachDisabledBrowserSetupRoutes(app: FastifyInstance, happyHome: string) {
    const typed = app.withTypeProvider<ZodTypeProvider>()
    for (const action of ['status', 'begin'] as const) {
        typed.post('/browser/local-setup/' + action, async (_request, reply) =>
            reply.code(503).send({ ok: false, error: 'BRIDGE_DISABLED' }))
    }
    const file = join(happyHome, 'browser-local-setup.v1.json')
    let pending = Promise.resolve()
    typed.post('/browser/local-setup/revoke', { schema: { body: z.object({ viewerKey: scope }).strict() } },
        async (request, reply) => {
            const { viewerKey } = request.body
            const revoke = pending.then(async () => {
                const policy = await readBrowserSetupPolicy(file)
                if (policy[viewerKey]) await writeBrowserSetupPolicy(file, { ...policy, [viewerKey]: null })
            })
            pending = revoke.catch(() => {})
            try { await revoke; return { state: 'revoked' } }
            catch { return reply.code(503).send({ ok: false, error: 'REVOCATION_UNCONFIRMED' }) }
        })
}

/** All routes inherit the control server bearer and managed-runtime restrictions. */
export function attachBrowserLocalSetupRoutes(app: FastifyInstance, setup: BrowserLocalSetup, bridge: BrowserBridge) {
    const typed = app.withTypeProvider<ZodTypeProvider>()
    // While another process holds the bridge port, the extension connects to it, not to this daemon,
    // so a pairing set up here would never complete. Opens again once this daemon takes the port over.
    const preHandler = async (_request: FastifyRequest, reply: FastifyReply) => {
        if (bridge.heldPort !== null) return reply.code(503).send({ ok: false, error: 'BRIDGE_PORT_IN_USE' })
    }
    typed.post('/browser/local-setup/begin', { preHandler, schema: { body: z.object({ viewerKey: scope, profile: z.string().min(1).max(128), extensionId: z.string().regex(/^[a-p]{32}$/).optional(),
        control: z.object({ studioOrigin: z.string().url().max(512), studioToken: z.string().regex(/^aps_[A-Za-z0-9_-]{43}$/) }).strict().optional() }).strict() } },
        async request => setup.begin(request.body.viewerKey, request.body.profile, request.body.extensionId, request.body.control))
    typed.post('/browser/local-setup/status', { preHandler, schema: { body: z.object({ viewerKey: scope }).strict() } },
        async request => setup.status(request.body.viewerKey))
    typed.post('/browser/local-setup/revoke', { preHandler, schema: { body: z.object({ viewerKey: scope }).strict() } },
        async request => setup.revoke(request.body.viewerKey))
    typed.post('/browser/local-setup/remember-basic', { preHandler, schema: {
        body: z.object({
            viewerKey: scope, connectionId: z.string().uuid(), grant: chromeBasicGrantSchema,
            projectCaller: z.object({
                callerGrant: z.string().max(16_384).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
                projectId: z.string().regex(/^[A-Za-z0-9._:-]{1,256}$/),
            }).strict().optional(),
        }).strict(),
    } }, async (request, reply) => {
        const { viewerKey, connectionId, grant, projectCaller } = request.body
        const cancelled = new AbortController()
        const onClose = () => cancelled.abort()
        reply.raw.once('close', onClose)
        try {
            const code = await setup.rememberBasic(viewerKey, connectionId, grant, cancelled.signal, projectCaller)
            return code ? reply.code(409).send({ remembered: false, code }) : { remembered: true }
        } finally { reply.raw.removeListener('close', onClose) }
    })
    typed.post('/browser/local-setup/allow-basic', { preHandler, schema: { body: z.object({
        viewerKey: scope, operationId: chromeAccessGeneration, basicAccessGeneration: chromeAccessGeneration,
        studioOrigin: z.string().url().max(512),
        studioToken: z.string().regex(/^aps_[A-Za-z0-9_-]{43}$/),
    }).strict() } }, async (request, reply) => {
        const cancelled = new AbortController()
        const onClose = () => cancelled.abort()
        reply.raw.once('close', onClose)
        try {
            return await setup.allowBasicFromSettings(request.body, cancelled.signal)
                ? { allowed: true } : reply.code(409).send({ allowed: false })
        } catch { return reply.code(503).send({ allowed: false }) }
        finally { reply.raw.removeListener('close', onClose) }
    })
    typed.post('/browser/local-setup/revoke-basic', { preHandler, schema: { body: z.object({ viewerKey: scope }).strict() } },
        async (request, reply) => await setup.revokeBasic(request.body.viewerKey) ? { revoked: true } : reply.code(409).send({ revoked: false }))
    // Extension-started connection: the native host asks on the extension's behalf, the daemon resolves whose key.
    typed.post('/browser/local-setup/offer', { preHandler, schema: { body: z.object({}).strict() } },
        async (_request, reply) => {
            try { return { ok: true, account: (await setup.offer()).account } }
            catch (error) { reply.code(409); return { ok: false, error: setupErrorCode(error) } }
        })
    typed.post('/browser/local-setup/connect', { preHandler, schema: { body: z.object({ profile: z.string().min(1).max(128) }).strict() } },
        async (request, reply) => {
            try { return { ok: true, config: await setup.connect(request.body.profile) } }
            catch (error) { reply.code(409); return { ok: false, error: setupErrorCode(error) } }
        })
    typed.post('/browser/local-setup/consume', { preHandler, schema: { body: z.object({ operationId: z.string().regex(/^[A-Za-z0-9_-]{32}$/) }).strict() } },
        async (request, reply) => {
            try { return { ok: true, config: await setup.consume(request.body.operationId) } }
            catch { reply.code(409); return { ok: false, error: 'SETUP_EXPIRED' } }
        })
}

const SETUP_ERROR_CODES = new Set(['MACHINE_NOT_ELIGIBLE', 'SCOPE_UNAVAILABLE', 'INVALID_PROFILE'])
/** Only known codes leave the daemon; anything else is a generic unavailability. */
function setupErrorCode(error: unknown): string {
    return error instanceof Error && SETUP_ERROR_CODES.has(error.message) ? error.message : 'SCOPE_UNAVAILABLE'
}
