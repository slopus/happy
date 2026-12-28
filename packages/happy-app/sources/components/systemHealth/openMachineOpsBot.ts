import { v4 as uuid } from 'uuid';
import type {
    MachineHealthInspectResponse,
    StewardBotSummary,
} from '@slopus/happy-wire';
import {
    collectSessionsForBot,
    notifyStewardBotsChanged,
} from '@/components/bots/stewardBotUtils';
import type { MachineHealthRow } from '@/hooks/useSystemHealth';
import {
    machineCreateStewardBot,
    machineLaunchStewardBot,
    machineListStewardBots,
} from '@/sync/ops';
import { ensureSessionHydratedWithRetry } from '@/sync/ensureSessionHydratedWithRetry';
import { isRetiredSession } from '@/sync/retiredSessions';
import { storage } from '@/sync/storage';
import { sync } from '@/sync/sync';
import { getCurrentLanguage } from '@/text';
import { isSessionArchived } from '@/utils/sessionLifecycle';
import {
    buildMachineHealthOpsPrompt,
    canOpenMachineOpsBot,
    MACHINE_OPS_BOT_ID,
    type MachineHealthOpsPrompt,
} from './machineOpsBotHelpers';

export {
    buildMachineHealthOpsPrompt,
    canOpenMachineOpsBot,
    MACHINE_OPS_BOT_ID,
    type MachineHealthOpsPrompt,
};

function isSendableBotSession(session: import('@/sync/storageTypes').Session): boolean {
    if (!session.active || isSessionArchived(session) || isRetiredSession(session)) {
        return false;
    }
    const metadata = session.metadata;
    if (!metadata) return true;
    if (metadata.conversationDeletePlan || metadata.conversationSwitch) {
        return false;
    }
    if (
        typeof metadata.conversationActiveSessionId === 'string'
        && metadata.conversationActiveSessionId.length > 0
        && metadata.conversationActiveSessionId !== session.id
    ) {
        return false;
    }
    return true;
}

export interface OpenMachineOpsBotDependencies {
    listBots?: typeof machineListStewardBots;
    createBot?: typeof machineCreateStewardBot;
    launchBot?: typeof machineLaunchStewardBot;
    getSessions?: () => Record<string, import('@/sync/storageTypes').Session>;
    ensureSessionHydrated?: (sessionId: string) => Promise<boolean>;
    recordOnboarding?: (
        sessionId: string,
        receipt: import('@/sync/messageOptionResponses').StewardBotOnboardingReceipt,
    ) => Promise<boolean>;
    sendMessage?: (
        sessionId: string,
        text: string,
        options?: { displayText?: string; localId?: string; skipComposerReferenceResolution?: boolean },
    ) => Promise<unknown>;
    notifyBotsChanged?: () => void;
    getLanguage?: () => string;
    createRequestId?: () => string;
}

export interface OpenMachineOpsBotResult {
    sessionId: string;
    botId: string;
    createdBot: boolean;
    reusedSession: boolean;
    promptDelivered: boolean;
}

/**
 * Ensures the machine's built-in `infra-ops` Bot exists, opens its active main thread
 * (or launches a fresh thread), and dispatches the current System Health snapshot for
 * read-only baseline diff + multi-select cleanup approval.
 */
export async function openMachineOpsBot(input: {
    row: MachineHealthRow;
    inspection?: MachineHealthInspectResponse;
    navigateToSession: (sessionId: string) => void;
    shouldNavigate?: () => boolean;
    deps?: OpenMachineOpsBotDependencies;
}): Promise<OpenMachineOpsBotResult> {
    const { row, inspection, navigateToSession, shouldNavigate, deps = {} } = input;
    if (!canOpenMachineOpsBot(row)) {
        throw new Error('Machine is offline or does not support Steward Bots');
    }

    const machineId = row.machine.id;
    const language = deps.getLanguage ? deps.getLanguage() : getCurrentLanguage();
    const nextId = deps.createRequestId ?? uuid;
    const listBots = deps.listBots ?? machineListStewardBots;
    const createBot = deps.createBot ?? machineCreateStewardBot;
    const launchBot = deps.launchBot ?? machineLaunchStewardBot;
    const getSessions = deps.getSessions ?? (() => storage.getState().sessions);
    const ensureSessionHydrated = deps.ensureSessionHydrated ?? ((sid: string) => ensureSessionHydratedWithRetry(sid));
    const recordOnboarding = deps.recordOnboarding ?? ((sid, receipt) => sync.recordStewardBotOnboarding(sid, receipt));
    const sendMessage = deps.sendMessage ?? ((sid, text, options) => sync.sendMessage(sid, text, options));
    const notifyChanged = deps.notifyBotsChanged ?? notifyStewardBotsChanged;

    // 1. Find existing `infra-ops` Bot or create it once from the built-in specialist template.
    let opsBot: StewardBotSummary | null = null;
    let createdBot = false;
    const listRes = await listBots(machineId, { language });
    if (listRes.success) {
        opsBot = listRes.bots.find((bot) => bot.scope === 'global' && bot.botId === MACHINE_OPS_BOT_ID) ?? null;
    }

    if (!opsBot) {
        const createRes = await createBot(machineId, {
            requestId: nextId(),
            templateId: MACHINE_OPS_BOT_ID,
            language,
        });
        if (!createRes.success) {
            if (createRes.code === 'ALREADY_EXISTS' && createRes.existing) {
                opsBot = createRes.existing;
                createdBot = false;
                notifyChanged();
            } else {
                throw new Error(createRes.error || 'Failed to create Ops Bot');
            }
        } else {
            opsBot = createRes.bot;
            createdBot = createRes.created;
            notifyChanged();
        }
    }

    // 2. Reuse the latest active, sendable main thread for this Bot, or launch a fresh thread.
    const existingThreads = collectSessionsForBot(getSessions(), machineId, opsBot)
        .filter((session) => isSendableBotSession(session));
    let sessionId: string;
    let reusedSession = false;

    if (existingThreads.length > 0) {
        sessionId = existingThreads[0].id;
        reusedSession = true;
    } else {
        const launchRes = await launchBot(machineId, {
            botId: opsBot.botId,
            requestId: nextId(),
            language,
        });
        if (!launchRes.success) {
            throw new Error(launchRes.error || 'Failed to launch Ops Bot');
        }
        sessionId = launchRes.sessionId;
        notifyChanged();
    }

    // 3. Hydrate the session, suppress duplicate generic onboarding, and deliver the snapshot.
    const { prompt, displayText } = buildMachineHealthOpsPrompt(row, inspection, language);
    let promptDelivered = false;
    try {
        const hydrated = await ensureSessionHydrated(sessionId);
        if (hydrated) {
            const onboarding = getSessions()[sessionId]?.metadata?.stewardBot?.onboarding;
            if (!reusedSession || onboarding?.enabled) {
                await recordOnboarding(sessionId, {
                    botId: opsBot.botId,
                    version: onboarding?.version ?? 1,
                    status: 'triggered',
                    triggeredAt: Date.now(),
                }).catch(() => false);
            }
            await sendMessage(sessionId, prompt, {
                displayText,
                localId: `health-ops-triage:${machineId}:${nextId()}`,
                skipComposerReferenceResolution: true,
            });
            promptDelivered = true;
        }
    } catch {
        // Still navigate to the launched Ops Bot session even if automatic handoff delivery fails.
        promptDelivered = false;
    }

    if (!shouldNavigate || shouldNavigate()) {
        navigateToSession(sessionId);
    }
    return {
        sessionId,
        botId: opsBot.botId,
        createdBot,
        reusedSession,
        promptDelivered,
    };
}
