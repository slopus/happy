/**
 * A messenger's answer to a question the agent asked (Saycode specs/channel-dm-approval-details — R11).
 *
 * The messenger names **which option**, never the answer: `{ id, optionIndex, optionLabel, channelClaim }`.
 * The text that reaches the agent is built here, from the question this runtime is holding, so no
 * messenger, adapter or relay can put its own words — or any other tool input — into the call.
 *
 * The label is compared as well as the index because Desktop drops malformed options when it renders
 * a question: its third button may be the fourth entry of the original list.
 */

/** A separate RPC name for the reason `channel-permission` has one: a runtime without it fails closed. */
export const CHANNEL_QUESTION_METHOD = 'channel-question';

export interface ChannelQuestionMessage {
    id: string;
    optionIndex?: unknown;
    optionLabel?: unknown;
    channelClaim?: { turnId?: unknown; channelRequestId?: unknown; runtimeId?: unknown };
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The one question of a single-choice prompt and the key the app answers it by, or null when the
 * prompt is anything else: several questions, a multi-select, or a question with no key.
 * Keyed as the app keys it: by `answerKey` where the provider gave one (Codex), by the question text otherwise.
 */
function singleChoiceQuestion(input: unknown): { options: unknown[]; key: string } | null {
    if (!record(input) || !Array.isArray(input.questions) || input.questions.length !== 1) return null;
    const question: unknown = input.questions[0];
    if (!record(question) || !Array.isArray(question.options)) return null;
    if (question.multiSelect || question.multi_select || question.multiple) return null;
    const key = typeof question.answerKey === 'string' && question.answerKey.trim()
        ? question.answerKey.trim()
        : typeof question.question === 'string' ? question.question.trim() : '';
    return key ? { options: question.options, key } : null;
}

function optionLabel(option: unknown): string | null {
    const label = record(option) && typeof option.label === 'string' ? option.label.trim() : '';
    return label || null;
}

/**
 * Whether `channel-question` can answer this prompt with at least one of its options. Decides
 * `messengerAnswer: 'question'`, so a messenger is never offered choices this runtime would refuse.
 */
export function isMessengerAnswerableQuestion(input: unknown): boolean {
    const question = singleChoiceQuestion(input);
    return question !== null && question.options.some((option) => optionLabel(option) !== null);
}

/**
 * The `answers` map the app itself would send, or null when this is not one single-choice question
 * holding that option at that position.
 */
export function channelQuestionAnswers(
    input: unknown,
    message: Pick<ChannelQuestionMessage, 'optionIndex' | 'optionLabel'>,
): Record<string, string> | null {
    const { optionIndex, optionLabel: picked } = message;
    if (!Number.isSafeInteger(optionIndex) || (optionIndex as number) < 0) return null;
    if (typeof picked !== 'string' || !picked.trim()) return null;
    const question = singleChoiceQuestion(input);
    if (!question) return null;
    const label = optionLabel(question.options[optionIndex as number]);
    if (label === null || label !== picked) return null;
    // `fromEntries` defines the key even when it is `__proto__`; an assignment would drop the answer.
    return Object.fromEntries([[question.key, label]]);
}
