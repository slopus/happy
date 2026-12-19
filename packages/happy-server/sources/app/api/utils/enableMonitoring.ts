import { db } from "@/storage/db";
import { Fastify } from "../types";
import { httpRequestsCounter, httpRequestDurationHistogram, getMetricsLabelsFromRequest } from "@/app/monitoring/metrics2";
import { systemHealthTracker } from "@/app/monitoring/systemHealthTracker";
import { log } from "@/utils/log";
import { sanitizeUrlForLogs } from "@/utils/sanitizeUrlForLogs";

export function enableMonitoring(app: Fastify) {
    // Add metrics hooks
    app.addHook('onRequest', async (request, reply) => {
        request.startTime = Date.now();
    });

    app.addHook('onResponse', async (request, reply) => {
        const durationMs = Math.max(0, Date.now() - (request.startTime || Date.now()));
        const duration = durationMs / 1000;
        const method = request.method;
        // Use routeOptions.url for the route template, fallback to sanitized URL path
        const route = request.routeOptions?.url || sanitizeUrlForLogs(request.url).split('?')[0] || 'unknown';
        const status = reply.statusCode.toString();
        const labels = getMetricsLabelsFromRequest(request);

        // Increment request counter
        httpRequestsCounter.inc({ method, route, status, ...labels });

        // Record request duration
        httpRequestDurationHistogram.observe({ method, route, status, ...labels }, duration);

        // Record in-memory rolling 60s latency/error metrics strictly scoped by authenticated userId
        // and matched Fastify route template (never raw request.url, preventing unmatched/share token leaks).
        const matchedRouteTemplate = request.routeOptions?.url;
        const userId = (request as { userId?: unknown }).userId;
        if (typeof userId === 'string' && userId.length > 0 && matchedRouteTemplate !== '/v1/system/health') {
            systemHealthTracker.recordHttpObservation(matchedRouteTemplate, reply.statusCode, durationMs, userId);
        }
    });

    app.get('/health', async (request, reply) => {
        try {
            // Test database connectivity
            await db.$queryRaw`SELECT 1`;
            reply.send({
                status: 'ok',
                timestamp: new Date().toISOString(),
                service: 'happy-server'
            });
        } catch (error) {
            log({ module: 'health', level: 'error' }, `Health check failed: ${error}`);
            reply.code(503).send({
                status: 'error',
                timestamp: new Date().toISOString(),
                service: 'happy-server',
                error: 'Database connectivity failed'
            });
        }
    });
}