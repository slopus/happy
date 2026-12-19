import { Fastify } from "../types";
import { db } from "@/storage/db";
import { eventRouter } from "@/app/events/eventRouter";
import { systemHealthTracker } from "@/app/monitoring/systemHealthTracker";

const DB_PING_TIMEOUT_MS = 3_000;

async function measureDbPing(): Promise<{ dbOk: boolean; dbPingMs: number | null }> {
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            db.$queryRaw`SELECT 1`,
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('DB ping timeout')), DB_PING_TIMEOUT_MS);
            }),
        ]);
        return { dbOk: true, dbPingMs: Date.now() - startedAt };
    } catch {
        return { dbOk: false, dbPingMs: null };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

export function systemHealthRoutes(app: Fastify) {
    app.get('/v1/system/health', {
        preHandler: app.authenticate,
    }, async (request, reply) => {
        const [{ dbOk, dbPingMs }, sockets] = await Promise.all([
            measureDbPing(),
            eventRouter.getUserSocketCounts(request.userId),
        ]);
        reply.header('Cache-Control', 'no-store');
        return reply.send(systemHealthTracker.buildSnapshot({
            userId: request.userId,
            dbOk,
            dbPingMs,
            sockets,
        }));
    });
}
