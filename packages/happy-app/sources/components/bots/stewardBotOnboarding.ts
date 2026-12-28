import type { StewardBotOnboardingConfig } from '@slopus/happy-wire';
import type { StewardBotOnboardingReceipt } from '@/sync/messageOptionResponses';
import type { Session } from '@/sync/storageTypes';
import { t } from '@/text';
import { isSessionArchived } from '@/utils/sessionLifecycle';

const inFlightOnboardingKeys = new Set<string>();

export function resetStewardBotOnboardingInFlightForTest(): void {
    inFlightOnboardingKeys.clear();
}

/**
 * Authoritative first-run onboarding configuration bound onto the session by the daemon.
 * Never falls back to built-in template defaults when absent, so explicit disables (`onboarding: null`
 * or `enabled: false`) and pre-existing Bots stay 100% consistent with daemon `profile.json`.
 */
export function resolveStewardBotOnboarding(
    session: Session,
): StewardBotOnboardingConfig | null {
    const binding = session.metadata?.stewardBot;
    if (!binding?.onboarding) return null;
    return binding.onboarding;
}

export function hasStewardBotOnboardingReceipt(
    receipt: StewardBotOnboardingReceipt | undefined,
    botId: string,
    version: number,
): boolean {
    return Boolean(receipt && receipt.botId === botId && receipt.version >= version);
}

export function buildStewardBotOnboardingKey(sessionId: string, botId: string, version: number): string {
    return `${sessionId}:${botId}:v${version}`;
}

export function shouldAutoTriggerStewardBotOnboarding(input: {
    session: Session;
    onboarding: StewardBotOnboardingConfig | null;
    hasTranscript: boolean;
    isLoaded: boolean;
    readOnly?: boolean;
}): boolean {
    const { session, onboarding, hasTranscript, isLoaded, readOnly } = input;
    if (readOnly || !isLoaded || hasTranscript || !session.active || session.thinking) return false;
    if (isSessionArchived(session)) return false;
    if (session.metadata?.conversationDeletePlan) return false;
    if (session.hasPendingLocalMessages) return false;
    const binding = session.metadata?.stewardBot;
    const botId = binding?.botId;
    if (!botId || !onboarding?.enabled || !onboarding.autoPrompt?.trim()) return false;
    // Never hijack a 1-click handoff or pre-mounted context session with generic first-run onboarding.
    if (binding.goalProject || (binding.attachedSessions && binding.attachedSessions.length > 0)) {
        return false;
    }
    const version = onboarding.version ?? 1;
    if (hasStewardBotOnboardingReceipt(session.metadata?.stewardBotOnboarding, botId, version)) {
        return false;
    }
    return !inFlightOnboardingKeys.has(buildStewardBotOnboardingKey(session.id, botId, version));
}

export async function triggerStewardBotOnboardingOnce(input: {
    session: Session;
    onboarding: StewardBotOnboardingConfig;
    force?: boolean;
    recordReceipt?: (sessionId: string, receipt: StewardBotOnboardingReceipt) => Promise<boolean>;
    sendMessage?: (
        sessionId: string,
        text: string,
        options?: { displayText?: string; localId?: string; skipComposerReferenceResolution?: boolean },
    ) => Promise<unknown>;
}): Promise<'sent' | 'skipped'> {
    const botId = input.session.metadata?.stewardBot?.botId;
    const prompt = input.onboarding.autoPrompt?.trim();
    if (!botId || !prompt) return 'skipped';
    const version = input.onboarding.version ?? 1;
    const key = buildStewardBotOnboardingKey(input.session.id, botId, version);
    if (inFlightOnboardingKeys.has(key)) return 'skipped';
    if (!input.force && hasStewardBotOnboardingReceipt(input.session.metadata?.stewardBotOnboarding, botId, version)) {
        return 'skipped';
    }

    inFlightOnboardingKeys.add(key);
    try {
        let recordReceipt = input.recordReceipt;
        let send = input.sendMessage;
        if (!recordReceipt || !send) {
            const { sync } = await import('@/sync/sync');
            recordReceipt ??= sync.recordStewardBotOnboarding;
            send ??= sync.sendMessage.bind(sync);
        }
        const claimed = await recordReceipt(input.session.id, {
            botId,
            version,
            status: 'triggered',
            triggeredAt: Date.now(),
        });
        if (!claimed && !input.force) {
            return 'skipped';
        }
        await send(input.session.id, prompt, {
            displayText: t('stewardBot.onboardingAutoDisplayText'),
            localId: `bot-onboarding:${input.session.id}:${botId}:v${version}`,
            skipComposerReferenceResolution: true,
        });
        return 'sent';
    } finally {
        inFlightOnboardingKeys.delete(key);
    }
}
