import type { SDKMessage } from '@/claude/sdk';

/** `claude-opus-4-8` → `Opus 4.8`; an ID of any other shape is shown as it is. */
function modelName(id: string): string {
    const match = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/.exec(id);
    return match ? `${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2]}${match[3] ? `.${match[3]}` : ''}` : id;
}

/**
 * The provider's safeguards stopped the chosen model, and Claude Code moved the conversation to another one: later turns
 * run there too until the model is set again or a new process resumes the conversation, while the app still shows the
 * chosen model (Saycode specs/safeguard-refusal-guidance R3; measured on Claude Code 2.1.285). Saycode
 * matches this line literally to translate it. A subagent's own fallback leaves the conversation's model alone.
 */
export function modelRefusalFallbackNotice(message: SDKMessage): string | null {
    if (message.type !== 'system' || message.subtype !== 'model_refusal_fallback') return null;
    if (message.direction !== 'retry' || message.scope === 'local') return null;
    return `Claude's safeguards flagged this request on ${modelName(message.original_model)}, so ${modelName(message.fallback_model)} is answering. It may answer the next messages too.`;
}
