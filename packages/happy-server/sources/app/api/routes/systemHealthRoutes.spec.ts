import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerHealthSnapshotSchema, type MachineHealthSnapshot } from '@slopus/happy-wire';

vi.mock('@/storage/db', () => ({
    db: {
        $queryRaw: vi.fn(async () => [{ '?column?': 1 }]),
    },
}));

vi.mock('@/app/events/eventRouter', () => ({
    eventRouter: {
        getUserSocketCounts: vi.fn(async () => ({
            total: 4,
            userScoped: 1,
            machineScoped: 3,
            sessionScoped: 0,
        })),
    },
}));

import { systemHealthRoutes } from './systemHealthRoutes';
import { enableMonitoring } from '@/app/api/utils/enableMonitoring';
import { systemHealthTracker } from '@/app/monitoring/systemHealthTracker';
import { db } from '@/storage/db';

const sampleMachine: MachineHealthSnapshot = {
    sampledAt: Date.now(),
    platform: 'darwin',
    cpuCount: 10,
    loadAvg1m: 1.5,
    loadAvg5m: 1.3,
    memTotalBytes: 24 * 1024 ** 3,
    memAvailableBytes: 12 * 1024 ** 3,
    swapTotalBytes: 4 * 1024 ** 3,
    swapUsedBytes: 1 * 1024 ** 3,
    diskTotalBytes: 500 * 1024 ** 3,
    diskAvailableBytes: 200 * 1024 ** 3,
    daemonRssBytes: 350 * 1024 ** 2,
    daemonHeapUsedBytes: 110 * 1024 ** 2,
    daemonUptimeSec: 900,
    eventLoopLagMs: 9,
    trackedSessions: 4,
    workerProcessCount: 6,
    providerProcessCount: 4,
};

afterEach(() => {
    systemHealthTracker.resetForTest();
    vi.clearAllMocks();
});

describe('GET /v1/system/health', () => {
    it('enforces auth, isolates per-user traffic & machines, and never leaks unmatched /share capability tokens', async () => {
        systemHealthTracker.recordMachineHealth('user-1', 'mac-mini', sampleMachine);
        systemHealthTracker.recordMachineHealth('user-2', 'stranger-machine', sampleMachine);

        const app = Fastify().withTypeProvider<ZodTypeProvider>() as any;
        app.setValidatorCompiler(validatorCompiler);
        app.setSerializerCompiler(serializerCompiler);
        app.decorate('authenticate', async (request: any, reply: any) => {
            if (request.headers.authorization === 'Bearer token-1') {
                request.userId = 'user-1';
                return;
            }
            if (request.headers.authorization === 'Bearer token-2') {
                request.userId = 'user-2';
                return;
            }
            return reply.code(401).send({ error: 'Unauthorized' });
        });
        enableMonitoring(app);
        systemHealthRoutes(app);
        app.get('/v1/demo/:id', { preHandler: app.authenticate }, async () => ({ ok: true }));
        app.setNotFoundHandler((_req: any, reply: any) => reply.code(200).send('spa'));

        // Simulate public /share/<capabilityToken> request served by SPA fallback (unauthenticated & unmatched)
        await app.inject({ method: 'GET', url: '/share/ps_super_secret_share_token_123456' });
        // Simulate user-1 hitting matched route
        await app.inject({
            method: 'GET',
            url: '/v1/demo/secret-session-id',
            headers: { authorization: 'Bearer token-1' },
        });

        const unauth = await app.inject({ method: 'GET', url: '/v1/system/health' });
        expect(unauth.statusCode).toBe(401);

        // User 1 sees their matched route template `/v1/demo/:id` and their own machine, never raw IDs or /share tokens
        const ok1 = await app.inject({
            method: 'GET',
            url: '/v1/system/health',
            headers: { authorization: 'Bearer token-1' },
        });
        expect(ok1.statusCode).toBe(200);
        expect(ok1.headers['cache-control']).toBe('no-store');
        const parsed1 = ServerHealthSnapshotSchema.parse(ok1.json());
        expect(parsed1.dbOk).toBe(true);
        expect(parsed1.sockets).toEqual({ total: 4, userScoped: 1, machineScoped: 3, sessionScoped: 0 });
        expect(Object.keys(parsed1.machines)).toEqual(['mac-mini']);
        expect(parsed1.topRoutes.map((r) => r.route)).toEqual(['/v1/demo/:id']);
        expect(JSON.stringify(parsed1)).not.toContain('ps_super_secret_share_token_123456');
        expect(JSON.stringify(parsed1)).not.toContain('secret-session-id');

        // User 2 sees ZERO of user 1's routes/traffic and only their own machine
        const ok2 = await app.inject({
            method: 'GET',
            url: '/v1/system/health',
            headers: { authorization: 'Bearer token-2' },
        });
        expect(ok2.statusCode).toBe(200);
        const parsed2 = ServerHealthSnapshotSchema.parse(ok2.json());
        expect(parsed2.requestsPerMin).toBe(0);
        expect(parsed2.topRoutes).toEqual([]);
        expect(Object.keys(parsed2.machines)).toEqual(['stranger-machine']);

        // Simulate DB failure gracefully without crashing the endpoint
        vi.mocked(db.$queryRaw).mockRejectedValueOnce(new Error('connection lost'));
        const dbDown = await app.inject({
            method: 'GET',
            url: '/v1/system/health',
            headers: { authorization: 'Bearer token-1' },
        });
        expect(dbDown.statusCode).toBe(200);
        const parsedDown = ServerHealthSnapshotSchema.parse(dbDown.json());
        expect(parsedDown.dbOk).toBe(false);
        expect(parsedDown.dbPingMs).toBeNull();

        await app.close();
    });
});
