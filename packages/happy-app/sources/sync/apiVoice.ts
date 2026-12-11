import {
    VoiceConversationResponseSchema,
    VoiceUsageResponseSchema,
    type VoiceConversationResponse,
    type VoiceUsageResponse,
} from '@slopus/happy-wire';
import { AuthCredentials } from '@/auth/tokenStorage';
import { getServerUrl } from './serverConfig';
import { getHappyClientId } from './apiSocket';
import { config } from '@/config';
import type { VolcengineAsrRequestConfig } from '@/voice/volcengineVoiceConfig';

export type { VoiceConversationResponse, VoiceUsageResponse };

export type VolcengineSpeedTestResult =
    | {
        ok: true;
        connectMs: number;
        firstResponseMs: number;
        totalMs: number;
        endpoint: string;
        resourceId: string;
    }
    | {
        ok: false;
        error: string;
        code?: number;
        totalMs: number;
    };

export async function testVolcengineVoiceConnection(
    credentials: AuthCredentials,
    asrConfig: VolcengineAsrRequestConfig,
): Promise<VolcengineSpeedTestResult> {
    const serverUrl = getServerUrl();
    const response = await fetch(`${serverUrl}/v1/voice/volcengine/test`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${credentials.token}`,
            'Content-Type': 'application/json',
            'X-Happy-Client': getHappyClientId(),
        },
        body: JSON.stringify(asrConfig),
    });

    if (!response.ok) {
        throw new Error(`Volcengine speed test request failed: ${response.status}`);
    }

    return await response.json() as VolcengineSpeedTestResult;
}

export async function fetchVoiceCredentials(
    credentials: AuthCredentials,
    sessionId: string
): Promise<VoiceConversationResponse> {
    const serverUrl = getServerUrl();

    const agentId = config.elevenLabsAgentId;

    if (!agentId) {
        throw new Error('Agent ID not configured');
    }

    const response = await fetch(`${serverUrl}/v1/voice/conversations`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${credentials.token}`,
            'Content-Type': 'application/json',
            'X-Happy-Client': getHappyClientId(),
        },
        body: JSON.stringify({
            agentId
        })
    });

    if (!response.ok) {
        throw new Error(`Voice token request failed: ${response.status}`);
    }

    return VoiceConversationResponseSchema.parse(await response.json());
}

export async function fetchVoiceUsage(
    credentials: AuthCredentials
): Promise<VoiceUsageResponse> {
    const serverUrl = getServerUrl();

    const response = await fetch(`${serverUrl}/v1/voice/usage`, {
        method: 'GET',
        headers: {
            'Authorization': `Bearer ${credentials.token}`,
            'X-Happy-Client': getHappyClientId(),
        },
    });

    if (!response.ok) {
        throw new Error(`Voice usage request failed: ${response.status}`);
    }

    return VoiceUsageResponseSchema.parse(await response.json());
}
