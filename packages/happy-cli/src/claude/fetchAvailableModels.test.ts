import { randomUUID } from 'node:crypto'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchAvailableModels } from './fetchAvailableModels'

describe('fetchAvailableModels', () => {
    let server: Server | undefined
    // Random every run, so no hardcoded list can pass.
    const token = `token-${randomUUID()}`
    const gatewayModels = Array.from({ length: 5 }, () => ({ id: `vendor/${randomUUID()}[1m]`, display_name: `Model ${randomUUID()}` }))

    beforeEach(() => {
        vi.stubEnv('ANTHROPIC_BASE_URL', '')
        vi.stubEnv('ANTHROPIC_AUTH_TOKEN', '')
        vi.stubEnv('ANTHROPIC_API_KEY', '')
    })

    afterEach(async () => {
        vi.unstubAllEnvs()
        if (server) await new Promise((done) => server!.close(done))
        server = undefined
    })

    const bearer = (headers: IncomingHttpHeaders) => headers.authorization === `Bearer ${token}`

    async function startGateway(accepts = bearer) {
        server = createServer((request, response) => {
            const ok = request.url === '/v1/models' && accepts(request.headers)
            response.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' })
            response.end(JSON.stringify(ok
                ? { data: [{ id: 'opus', display_name: 'Duplicate' }, ...gatewayModels] }
                : { error: 'unauthorized' }))
        })
        await new Promise<void>((ready) => server!.listen(0, '127.0.0.1', ready))
        vi.stubEnv('ANTHROPIC_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
    }

    it('lists the aliases, then the gateway models', async () => {
        await startGateway()
        vi.stubEnv('ANTHROPIC_AUTH_TOKEN', token)
        const models = await fetchAvailableModels()
        expect(models?.slice(0, 4).map((model) => model.code)).toEqual(['default', 'opus', 'sonnet', 'haiku'])
        // An alias label must not claim a version: it outlives every model.
        expect(models?.slice(0, 4).map((model) => model.value).join()).not.toMatch(/\d/)
        expect(models?.slice(4)).toEqual(gatewayModels.map((model) => ({ code: model.id, value: model.display_name, description: null })))
    })

    it('accepts a gateway that only reads x-api-key', async () => {
        await startGateway((headers) => headers['x-api-key'] === token)
        for (const name of ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']) {
            vi.stubEnv('ANTHROPIC_AUTH_TOKEN', '')
            vi.stubEnv(name, token)
            expect(await fetchAvailableModels()).toHaveLength(4 + gatewayModels.length)
        }
    })

    it('returns no list without a gateway or a token', async () => {
        expect(await fetchAvailableModels()).toBeNull()
        vi.stubEnv('ANTHROPIC_BASE_URL', 'https://api.anthropic.com')
        expect(await fetchAvailableModels()).toBeNull()
    })

    it('returns no list when the gateway refuses the token or is down', async () => {
        await startGateway()
        vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'wrong')
        expect(await fetchAvailableModels()).toBeNull()
        await new Promise((done) => server!.close(done))
        server = undefined
        expect(await fetchAvailableModels()).toBeNull()
    })
})
