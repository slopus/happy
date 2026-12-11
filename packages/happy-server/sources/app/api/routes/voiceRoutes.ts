import { z } from "zod";
import * as crypto from "crypto";
import { VoiceConversationResponseSchema, VoiceUsageResponseSchema } from "@slopus/happy-wire";
import { type Fastify } from "../types";
import { log } from "@/utils/log";
import { VolcengineAsrConfigSchema } from "@/app/voice/volcengineAsrProtocol";
import {
    testVolcengineAsrConnection,
    type VolcengineSpeedTestResult,
} from "@/app/voice/volcengineAsrClient";

const VOICE_FREE_LIMIT_SECONDS = 1200;  // 20 minutes free tier per 30 days (~$0.76 cost)
const VOICE_HARD_LIMIT_SECONDS = 18000; // 5 hours absolute cap per 30 days (even with subscription)
const VOICE_MAX_CONVERSATIONS = 100;    // Max conversations trackable per 30 days (ElevenLabs page_size limit)
const VOICE_EXTRA_LIMIT_SECONDS = 5 * 60 * 60;
const VOICE_EXTRA_LIMIT_PUBLIC_IDS = new Set([
    "cmp66x5u018d9wz0unf56tp07",
]);
const ELEVEN_LABS_API = "https://api.elevenlabs.io/v1/convai";

function getVoiceHardLimitSeconds(userId: string): number {
    if (VOICE_EXTRA_LIMIT_PUBLIC_IDS.has(userId)) {
        return VOICE_HARD_LIMIT_SECONDS + VOICE_EXTRA_LIMIT_SECONDS;
    }
    return VOICE_HARD_LIMIT_SECONDS;
}

function deriveElevenUserId(happyUserId: string): string {
    const hmac = crypto.createHmac("sha256", process.env.HANDY_MASTER_SECRET!);
    hmac.update(happyUserId);
    const digest = hmac.digest();
    const base64url = digest
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    return `u_${base64url}`;
}

/**
 * Get a user's voice usage in seconds over the last 30 days.
 * Queries ElevenLabs directly by user_id (set via participant_name on token mint).
 * ElevenLabs is the source of truth — no local DB needed.
 *
 * Returns { usedSeconds, conversationCount }.
 */
async function getVoiceUsage(
    elevenLabsApiKey: string,
    elevenUserId: string,
): Promise<{ usedSeconds: number; conversationCount: number }> {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400 * 1000).toISOString();

    // Query across all agents — usage is per-user, not per-agent
    const res = await fetch(
        `${ELEVEN_LABS_API}/conversations?user_id=${elevenUserId}&created_after=${thirtyDaysAgo}&page_size=100`,
        { headers: { "xi-api-key": elevenLabsApiKey } }
    );

    if (!res.ok) {
        log({ module: 'voice' }, `ElevenLabs conversations query failed: ${res.status}`);
        throw new Error(`ElevenLabs conversations query failed: ${res.status}`);
    }

    const data = (await res.json()) as {
        conversations?: Array<{ call_duration_secs: number }>;
    };

    const conversations = data.conversations || [];
    let usedSeconds = 0;
    for (const c of conversations) {
        usedSeconds += c.call_duration_secs ?? 0;
    }
    return { usedSeconds, conversationCount: conversations.length };
}

async function hasActiveSubscription(userId: string): Promise<boolean> {
    const revenueCatApiKey = process.env.REVENUECAT_API_KEY;
    if (!revenueCatApiKey) return false;

    try {
        const response = await fetch(
            `https://api.revenuecat.com/v2/projects/proj493735ad/customers/${userId}/active_entitlements`,
            {
                method: "GET",
                headers: {
                    "Authorization": `Bearer ${revenueCatApiKey}`,
                },
            }
        );
        if (!response.ok) {
            log({ module: 'voice' }, `RevenueCat check failed for ${userId}: ${response.status}`);
            return false;
        }
        const data = (await response.json()) as { items?: Array<{ entitlement_id: string }> };
        return (data.items?.length ?? 0) > 0;
    } catch {
        return false;
    }
}

const VolcengineSpeedTestResponseSchema = z.discriminatedUnion("ok", [
    z.object({
        ok: z.literal(true),
        connectMs: z.number(),
        firstResponseMs: z.number(),
        totalMs: z.number(),
        endpoint: z.string(),
        resourceId: z.string(),
    }),
    z.object({
        ok: z.literal(false),
        error: z.string(),
        code: z.number().optional(),
        totalMs: z.number(),
    }),
]);

export interface VoiceRoutesDependencies {
    testVolcengineConnection?: (
        config: z.infer<typeof VolcengineAsrConfigSchema>,
        options: { uid: string },
    ) => Promise<VolcengineSpeedTestResult>;
}

const SPEED_TEST_WINDOW_MS = 60_000;
const SPEED_TEST_MAX_PER_WINDOW = 15;
const SPEED_TEST_MAX_CONCURRENT = 2;

export function voiceRoutes(app: Fastify, dependencies: VoiceRoutesDependencies = {}) {
    const runVolcengineSpeedTest = dependencies.testVolcengineConnection ?? testVolcengineAsrConnection;
    const speedTestRateState = new Map<string, { startedAt: number; count: number }>();
    const activeSpeedTests = new Map<string, number>();

    app.post('/v1/voice/volcengine/test', {
        preHandler: app.authenticate,
        schema: {
            body: VolcengineAsrConfigSchema,
            response: {
                200: VolcengineSpeedTestResponseSchema,
            },
        },
    }, async (request, reply) => {
        const userId = request.userId;
        const now = Date.now();
        if (speedTestRateState.size > 10_000) {
            for (const [key, entry] of speedTestRateState) {
                if (now - entry.startedAt >= SPEED_TEST_WINDOW_MS) {
                    speedTestRateState.delete(key);
                }
            }
        }
        const rate = speedTestRateState.get(userId);
        if (!rate || now - rate.startedAt >= SPEED_TEST_WINDOW_MS) {
            speedTestRateState.set(userId, { startedAt: now, count: 1 });
        } else if (rate.count >= SPEED_TEST_MAX_PER_WINDOW) {
            return reply.send({
                ok: false as const,
                error: 'Too many speed test requests. Please wait a minute and try again.',
                totalMs: 0,
            });
        } else {
            rate.count += 1;
        }

        const inFlight = activeSpeedTests.get(userId) ?? 0;
        if (inFlight >= SPEED_TEST_MAX_CONCURRENT) {
            return reply.send({
                ok: false as const,
                error: 'Another speed test is already in progress.',
                totalMs: 0,
            });
        }

        activeSpeedTests.set(userId, inFlight + 1);
        const config = request.body;
        log(
            { module: 'voice-asr' },
            `Volcengine speed test requested by ${userId} (version=${config.accessVersion}, resource=${config.resourceId})`,
        );
        try {
            const result = await runVolcengineSpeedTest(config, { uid: `paws_${userId}` });
            return reply.send(result);
        } finally {
            const next = (activeSpeedTests.get(userId) ?? 1) - 1;
            if (next <= 0) activeSpeedTests.delete(userId);
            else activeSpeedTests.set(userId, next);
        }
    });
    app.post('/v1/voice/conversations', {
        preHandler: app.authenticate,
        schema: {
            body: z.object({
                agentId: z.string(),
            }),
            response: {
                200: VoiceConversationResponseSchema,
                500: z.object({ error: z.string() }),
            },
        },
    }, async (request, reply) => {
        const userId = request.userId;
        const { agentId } = request.body;

        log({ module: 'voice' }, `Voice token request from user ${userId}`);

        const elevenLabsApiKey = process.env.ELEVENLABS_API_KEY;
        if (!elevenLabsApiKey) {
            return reply.code(500).send({ error: 'ELEVENLABS_API_KEY not configured' });
        }
        if (!process.env.REVENUECAT_API_KEY) {
            return reply.code(500).send({ error: 'REVENUECAT_API_KEY not configured' });
        }

        const elevenUserId = deriveElevenUserId(userId);
        const hardLimitSeconds = getVoiceHardLimitSeconds(userId);

        // Check usage from ElevenLabs directly
        const { usedSeconds, conversationCount } = await getVoiceUsage(elevenLabsApiKey, elevenUserId);
        log({ module: 'voice' }, `User ${userId}: ${usedSeconds}s used, ${conversationCount} convos (free=${VOICE_FREE_LIMIT_SECONDS}s, hard=${hardLimitSeconds}s)`);

        // Conversation count cap — we can only track 100 per query (ElevenLabs page_size limit)
        if (conversationCount >= VOICE_MAX_CONVERSATIONS) {
            return reply.send({
                allowed: false as const,
                reason: 'voice_conversation_limit_reached' as const,
                usedSeconds,
                limitSeconds: hardLimitSeconds,
                agentId,
            });
        }

        // Hard cap — normally 5 hours, with account-specific credits applied.
        if (usedSeconds >= hardLimitSeconds) {
            return reply.send({
                allowed: false as const,
                reason: 'voice_hard_limit_reached' as const,
                usedSeconds,
                limitSeconds: hardLimitSeconds,
                agentId,
            });
        }

        // Free tier — 1 hour, then need subscription
        if (usedSeconds >= VOICE_FREE_LIMIT_SECONDS) {
            const subscribed = await hasActiveSubscription(userId);
            log({ module: 'voice' }, `User ${userId}: subscription check = ${subscribed}`);
            if (!subscribed) {
                return reply.send({
                    allowed: false as const,
                    reason: 'subscription_required' as const,
                    usedSeconds,
                    limitSeconds: VOICE_FREE_LIMIT_SECONDS,
                    agentId,
                });
            }
        }

        // Get conversation token (JWT for WebRTC) with user identity
        try {
            const tokenRes = await fetch(
                `${ELEVEN_LABS_API}/conversation/token?agent_id=${agentId}&participant_name=${elevenUserId}`,
                { headers: { 'xi-api-key': elevenLabsApiKey } }
            );

            if (!tokenRes.ok) {
                log({ module: 'voice' }, `Failed to get conversation token for user ${userId}: ${tokenRes.status}`);
                return reply.code(500).send({ error: 'Failed to get voice credentials' });
            }

            const { token: conversationToken } = (await tokenRes.json()) as { token: string };

            // Extract conversation_id from JWT payload (LiveKit room name contains it)
            const jwtPayload = JSON.parse(Buffer.from(conversationToken.split('.')[1], 'base64').toString());
            const conversationId = (jwtPayload.video?.room || '').match(/(conv_[a-zA-Z0-9]+)/)?.[0];

            if (!conversationId) {
                log({ module: 'voice' }, `No conversation_id in JWT for user ${userId}`);
                return reply.code(500).send({ error: 'Failed to get conversation ID' });
            }

            log({ module: 'voice' }, `Voice token issued for user ${userId}, conv=${conversationId}`);
            return reply.send({
                allowed: true as const,
                conversationToken,
                conversationId,
                agentId,
                elevenUserId,
                usedSeconds,
                limitSeconds: usedSeconds >= VOICE_FREE_LIMIT_SECONDS ? hardLimitSeconds : VOICE_FREE_LIMIT_SECONDS,
            });
        } catch (error) {
            log({ module: 'voice' }, `ElevenLabs request error for user ${userId}: ${error}`);
            return reply.code(500).send({ error: 'Failed to get voice credentials' });
        }
    });

    /**
     * Returns voice usage for the authenticated user over the last 30 days.
     * Queries ElevenLabs directly — no local DB needed.
     */
    app.get('/v1/voice/usage', {
        preHandler: app.authenticate,
        schema: {
            response: {
                200: VoiceUsageResponseSchema,
                500: z.object({ error: z.string() }),
            },
        },
    }, async (request, reply) => {
        const userId = request.userId;
        const elevenUserId = deriveElevenUserId(userId);
        const hardLimitSeconds = getVoiceHardLimitSeconds(userId);
        const elevenLabsApiKey = process.env.ELEVENLABS_API_KEY;
        if (!elevenLabsApiKey) {
            return reply.send({ available: false as const });
        }

        try {
            const [{ usedSeconds, conversationCount }, subscribed] = await Promise.all([
                getVoiceUsage(elevenLabsApiKey, elevenUserId),
                hasActiveSubscription(userId),
            ]);
            return reply.send({
                available: true as const,
                usedSeconds,
                limitSeconds: subscribed ? hardLimitSeconds : VOICE_FREE_LIMIT_SECONDS,
                conversationCount,
                conversationLimit: VOICE_MAX_CONVERSATIONS,
                elevenUserId,
            });
        } catch (error) {
            log({ module: 'voice' }, `Failed to get voice usage for user ${userId}: ${error}`);
            return reply.send({ available: false as const });
        }
    });
}
