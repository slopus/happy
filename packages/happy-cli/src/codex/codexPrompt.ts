import type { MessageMeta, PermissionMode } from '@/api/types';
import { CHANGE_TITLE_INSTRUCTION } from '@/gemini/constants';
import {
    isSaycodePromptBlockEnabled,
    resolveMessagePromptBlocks,
    splitClientTurnPromptBlocks,
    type SaycodePromptBlockOverrides,
} from '@/prompt/promptProvenance';
import { hashObject } from '@/utils/deterministicJson';
import { SAYCODE_API_GATEWAY_PROMPT } from '@/prompt/saycodeApiGatewayPrompt';

import type { ReasoningEffort } from './codexAppServerTypes';
import type { ModelOrigin } from '@/orgRequirements/resolve';

export interface CodexEnhancedMode {
    skill?: { ref: string; messageId: string; localPermit?: { token: string; turnHash: string } };
    permissionMode: PermissionMode;
    model?: string;
    /** Happy app instructions appended to the first Codex prompt for option chips. */
    appendSystemPrompt?: string;
    /** An isolated rejected input. Consume in order without dispatching to the provider. */
    promptError?: string;
    /** Profile turns carry the title instruction on the thread instead of in the user's text. */
    sessionPrompt?: boolean;
    /** Tokens of the client-turn blocks a completed turn need not resend while unchanged (carryOverPromptBlocks.ts); not part of the mode hash. */
    carryOverPromptTokens?: string[];
    /** Explicit policy for Saycode-owned instructions. Missing preserves legacy enabled behavior. */
    saycodeSystemPromptEnabled?: boolean;
    /** Per-block overrides; default-on blocks do not inherit the master policy. */
    saycodePromptBlocks?: SaycodePromptBlockOverrides;
    /** Reasoning effort passed through to Codex's sendTurnAndWait. */
    effort?: ReasoningEffort;
    /**
     * Where `model` came from, for the organization gate (codexcli-org-requirements R10.2a): a model a
     * resumed conversation carried, or none chosen, runs on an allowed one instead of being refused.
     */
    orgModelOrigin?: ModelOrigin;
}

// Keep this identifier and array form stable: Desktop's staged-runtime guard also
// recognizes it in the bundled CLI while older Happy releases still need patching.
const VALID_REMOTE_EFFORTS: readonly ReasoningEffort[] = [
    'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra',
];

export function isSupportedCodexReasoningEffort(value: unknown): value is ReasoningEffort {
    return typeof value === 'string' && VALID_REMOTE_EFFORTS.includes(value as ReasoningEffort);
}

export function resolveCodexSaycodePromptBlocks(
    current: CodexEnhancedMode['saycodePromptBlocks'],
    meta: Pick<MessageMeta, 'saycodePromptBlocks'> | undefined,
): CodexEnhancedMode['saycodePromptBlocks'] {
    return resolveMessagePromptBlocks(current, meta).standing;
}

export function hashCodexEnhancedMode(mode: CodexEnhancedMode): string {
    return hashObject({
        skill: mode.skill,
        sessionPrompt: mode.sessionPrompt,
        permissionMode: mode.permissionMode,
        model: mode.model,
        appendSystemPrompt: mode.appendSystemPrompt,
        saycodeSystemPromptEnabled: mode.saycodeSystemPromptEnabled,
        saycodePromptBlocks: mode.saycodePromptBlocks,
        effort: mode.effort,
    });
}

export function buildCodexDeveloperInstructions({
    connectorGuidance,
    envKeyGuidance,
    mcpServerInstructions,
    checkpointGuidance,
    agentOrchestrationPrompt,
    nextStepsPrompt,
    mode,
}: {
    connectorGuidance?: string;
    /** Which project env keys reached the agent process (aplus F1); a fact, so not under the Saycode switch. */
    envKeyGuidance?: string;
    /** Saycode MCP servers' initialize instructions (skill catalogs); Codex does not surface them itself. Which skills are connected is a fact, so not under the Saycode switch. */
    mcpServerInstructions?: string;
    checkpointGuidance?: string;
    agentOrchestrationPrompt?: string;
    /** Turn-card guidance (common:next-steps); only on a turn whose client draws the card. */
    nextStepsPrompt?: string;
    mode: Pick<CodexEnhancedMode, 'sessionPrompt' | 'appendSystemPrompt' | 'saycodeSystemPromptEnabled' | 'saycodePromptBlocks'>;
}): string | undefined {
    const blocks = [connectorGuidance, envKeyGuidance];
    if (mode.sessionPrompt) blocks.push('Only if this chat has no title: ' + CHANGE_TITLE_INSTRUCTION);
    blocks.push(mcpServerInstructions, checkpointGuidance);
    if (isSaycodePromptBlockEnabled(
        'agentOrchestration',
        mode.saycodePromptBlocks,
        mode.saycodeSystemPromptEnabled,
    )) {
        blocks.push(agentOrchestrationPrompt);
    }
    if (mode.sessionPrompt || mode.saycodeSystemPromptEnabled !== undefined) {
        // Client-turn blocks go with the turn input (buildCodexTurnPrompt): an open Codex
        // thread keeps its first developer instructions, so a turn-only block put here
        // would answer every later turn with turn 1's content.
        blocks.push(splitClientTurnPromptBlocks(mode.appendSystemPrompt).standing);
    }
    if (mode.saycodeSystemPromptEnabled !== false) {
        blocks.push(SAYCODE_API_GATEWAY_PROMPT);
    }
    if (isSaycodePromptBlockEnabled('nextSteps', mode.saycodePromptBlocks, mode.saycodeSystemPromptEnabled)) {
        blocks.push(nextStepsPrompt);
    }
    return blocks.filter((block): block is string => Boolean(block)).join('\n\n') || undefined;
}

export function buildCodexTurnPrompt(opts: {
    message: string;
    mode: Pick<CodexEnhancedMode, 'sessionPrompt' | 'appendSystemPrompt' | 'saycodeSystemPromptEnabled'>;
    includeAppendSystemPrompt: boolean;
    hasTitle: boolean;
    /**
     * Project lessons recalled for this turn, already bounded and labelled.
     *
     * Placed before the user's message and after the system prompt: it is
     * reference material for the request that follows, not an instruction of
     * its own, and the block says so in its own words.
     */
    lessonBlock?: string;
    /** Host-scoped event memories, bounded before prompt assembly. */
    memoryBlock?: string;
}): string {
    const parts: string[] = [];

    if (opts.includeAppendSystemPrompt && !opts.mode.sessionPrompt && opts.mode.appendSystemPrompt) {
        parts.push(opts.mode.appendSystemPrompt);
    } else {
        const turnBlocks = splitClientTurnPromptBlocks(opts.mode.appendSystemPrompt).turn;
        if (turnBlocks) parts.push(turnBlocks);
    }
    if (opts.lessonBlock) {
        parts.push(opts.lessonBlock);
    }
    if (opts.memoryBlock) {
        parts.push(opts.memoryBlock);
    }
    parts.push(opts.message);

    if (!opts.hasTitle && !opts.mode.sessionPrompt) {
        parts.push(CHANGE_TITLE_INSTRUCTION);
    }

    return parts.join('\n\n');
}
