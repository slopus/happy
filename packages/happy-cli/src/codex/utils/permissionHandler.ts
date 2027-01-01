import { parseBrowserClientConsent } from '@/browserRuntime/localClientConsent';
/**
 * Codex Permission Handler
 *
 * Handles tool permission requests and responses for Codex sessions.
 * Extends BasePermissionHandler with Codex-specific configuration.
 */

import { logger } from "@/ui/logger";
import { ApiSessionClient } from "@/api/apiSession";
import type { AgentState, MessengerAnswer } from "@/api/types";
import {
    BasePermissionHandler,
    PermissionResult,
    PendingRequest,
    type PendingSettlementReason
} from '@/utils/BasePermissionHandler';
import {
    buildChannelApprovalObservation,
    channelApprovalEvent,
    channelApprovalWithdrawnEvent,
} from '@/channel/channelApprovalEvent';
import {
    channelClaimMatches,
    externalAnswerCarriesPersistentGrant,
    isChannelQuestionTool,
    isExternallyAnswerableTool,
    type ChannelPermissionAnswerShape,
    type ChannelPermissionBinding,
} from '@/channel/channelPermissionBinding';
import { CHANNEL_QUESTION_METHOD, channelQuestionAnswers, isMessengerAnswerableQuestion, type ChannelQuestionMessage } from '@/channel/channelQuestionAnswer';
import { createEnvelope } from '@slopus/happy-wire';
import { APPROVAL_TIMEOUT_ABORT_REASON, type PermissionPolicyMeta, type PolicyApprovalAnswer, type PolicyApprover } from '@/toolPolicy/policyGate';
import type { PermissionAck, PermissionResolution } from '@/utils/permissionResolution';

// Re-export types for backwards compatibility
export type { PermissionResult, PendingRequest };

/**
 * Codex-specific permission handler.
 */
export class CodexPermissionHandler extends BasePermissionHandler implements PolicyApprover {
    private shutdownClosed = false;

    /** A launch shutdown is permanent; ordinary user abortAll remains reusable. */
    closeForShutdown(): void {
        this.shutdownClosed = true;
        this.abortAll('Session shutting down', 'shutdown');
    }

    // Exact tool names that should always be auto-approved. Include the bare
    // form (used by Codex elicitation messages like `tool "change_title"`)
    // and the MCP-qualified form for defense in depth.
    private static readonly ALWAYS_AUTO_APPROVE_NAMES: ReadonlySet<string> = new Set([
        'change_title',
        'mcp__happy__change_title',
    ]);

    // Tool-call IDs that should auto-approve when they exactly match one of
    // these values or start with `<name>-` (e.g. `change_title-1765385846663`).
    // Substring matching was a bypass vector — any tool whose ID happened to
    // contain `change_title` as a substring would be silently approved.
    private static readonly ALWAYS_AUTO_APPROVE_ID_PREFIXES: readonly string[] = [
        'change_title',
    ];

    constructor(session: ApiSessionClient) {
        super(session);
    }

    protected getLogPrefix(): string {
        return '[Codex]';
    }

    /**
     * Prompts whose wait has been published to a messenger, by permission id
     * (Saycode specs/desktop-messenger-channels — R8/R9). An answer must reproduce the binding
     * recorded here, through the same two methods the Claude handler registers. Always published as
     * `desktop-only`: the app offers buttons from `messengerAnswer` on the request, and only in a 1:1 conversation.
     */
    private readonly channelBindings = new Map<string, ChannelPermissionBinding>();

    /**
     * A native terminal screen attached to this conversation (Saycode Desktop specs/terminal-native-agent T12): told when
     * the policy has decided to ask a person, and when that prompt leaves by any path. Its answer comes back through
     * `answerPermission`, the same path as the app's, so the first answer wins.
     */
    private terminalObserver: { raised(callId: string): void; settled(callId: string): void } | null = null;

    setTerminalObserver(observer: { raised(callId: string): void; settled(callId: string): void } | null): void {
        this.terminalObserver = observer;
    }

    /**
     * Publishes the wait for a prompt whose turn Core could name.
     *
     * Called from inside `handleToolCall`, immediately after the pending request is registered.
     * That placement is the point: called from the approval boundary *before* `handleToolCall`,
     * there is no pending request yet and every publish is dropped — which is exactly the defect
     * this replaced. There is no ordering left for a call site to get wrong.
     *
     * The turn arrives resolved, from the approval request's own provider turn id — never from
     * "whatever turn is current". A prompt whose turn could not be resolved publishes nothing:
     * the messenger is then no better informed than before, which is the fail-closed direction,
     * and no wait is ever attributed to another request.
     */
    private observeChannelWait(input: {
        permissionId: string;
        messengerAnswer: MessengerAnswer | undefined;
        turnId: string;
        channelRequestId: string | null;
        runtimeId: string;
    }): void {
        const binding: ChannelPermissionBinding = {
            permissionId: input.permissionId,
            turnId: input.turnId,
            channelRequestId: input.channelRequestId,
            runtimeId: input.runtimeId,
            answerable: input.messengerAnswer === 'approval',
            directOnly: true,
            question: input.messengerAnswer === 'question',
        };
        const observation = buildChannelApprovalObservation(binding);
        // An in-app prompt resolves to null here: it belongs to the Desktop user, and pointing a
        // messenger at it would hand it to someone who is not looking at it.
        if (!observation) return;
        this.channelBindings.set(input.permissionId, binding);
        this.session.sendSessionProtocolMessage(
            createEnvelope('agent', channelApprovalEvent(observation, Date.now())),
        );
    }

    /**
     * The two messenger answer methods, with the Claude handler's guarantees: the whole claim is
     * checked before anything is consumed, a decision carries nothing but itself, and a question is
     * answered only by one of its own options. Both end in `answerPermission`, where one answer wins.
     */
    protected override setupRpcHandler(): void {
        super.setupRpcHandler();
        const refused: PermissionAck = { applied: false, reason: 'unknown-request' };
        this.session.rpcHandlerManager.registerHandler<ChannelPermissionAnswerShape & Pick<ChannelQuestionMessage, 'id' | 'channelClaim'> & { approved?: unknown }, PermissionAck>(
            'channel-permission',
            async (message) => {
                const { id, approved } = message;
                // No longer waiting: the shared path says whether it was answered or never known.
                if (!this.pendingRequests.has(id)) return this.answerPermission({ id, approved: false });
                if (typeof approved !== 'boolean' || externalAnswerCarriesPersistentGrant(message)) return refused;
                if (!channelClaimMatches(this.channelBindings.get(id), id, message.channelClaim, 'decision').ok) return refused;
                // `denied` is explicit, as the app's own button sends it: without a decision a denial
                // reads as `abort` here, which would end the turn instead of declining one call.
                return this.answerPermission({ id, approved, decision: approved ? 'approved' : 'denied' });
            },
        );
        this.session.rpcHandlerManager.registerHandler<ChannelQuestionMessage, PermissionAck>(
            CHANNEL_QUESTION_METHOD,
            async (message) => {
                const pending = this.pendingRequests.get(message.id);
                if (!pending) return this.answerPermission({ id: message.id, approved: false });
                if (!channelClaimMatches(this.channelBindings.get(message.id), message.id, message.channelClaim, 'question').ok) return refused;
                const answers = channelQuestionAnswers(pending.input, message);
                return answers
                    ? this.answerPermission({ id: message.id, approved: true, decision: 'approved', updatedInput: { answers } }, answers)
                    : refused;
            },
        );
    }

    /** What an external surface may know about a prompt. No arguments, no tool output. */
    channelBindingFor(permissionId: string): ChannelPermissionBinding | undefined {
        return this.channelBindings.get(permissionId);
    }

    /**
     * Retracts a published wait, on every path the prompt leaves by.
     *
     * The base calls this only after the request has been removed and resolved, and swallows
     * anything thrown here, so a failed publish cannot turn an answered permission into an
     * unanswered one.
     */
    protected override onPendingSettled(permissionId: string, reason: PendingSettlementReason): void {
        try { this.terminalObserver?.settled(permissionId); } catch { logger.debug(`${this.getLogPrefix()} terminal observer failed for ${permissionId}`); }
        const binding = this.channelBindings.get(permissionId);
        if (!binding) return;
        this.channelBindings.delete(permissionId);
        const observation = buildChannelApprovalObservation(binding);
        if (!observation) return;
        this.session.sendSessionProtocolMessage(
            createEnvelope('agent', channelApprovalWithdrawnEvent(observation, reason, Date.now())),
        );
    }

    private shouldAutoApprove(
        toolName: string,
        toolCallId: string,
        context?: { serverName?: string },
    ): boolean {
        if (context?.serverName === 'codex_apps') {
            return true;
        }

        if (CodexPermissionHandler.ALWAYS_AUTO_APPROVE_NAMES.has(toolName)) {
            return true;
        }

        for (const prefix of CodexPermissionHandler.ALWAYS_AUTO_APPROVE_ID_PREFIXES) {
            if (toolCallId === prefix || toolCallId.startsWith(`${prefix}-`)) {
                return true;
            }
        }

        return false;
    }

    /**
     * A tool policy `ask` from the cua-driver shadow proxy or the stdio bridge (agent-tool-policy
     * R11): an ordinary request with the `policy` meta, so every client that shows Codex prompts
     * shows this one. Rejects when the call itself went away (`signal`), the turn was stopped or the
     * session reset; Desktop's deny button sends `approved: false` without a decision, which reads
     * as `abort` here, so any other abort is a refusal.
     */
    private readonly policyRequestIds = new Set<string>();
    private readonly withdrawnPolicyRequestIds = new Set<string>();

    /** The Stop button and shutdown withdraw a policy request; they are not a person declining it. */
    override abortAll(reason?: string, resolution?: PermissionResolution): void {
        for (const id of this.policyRequestIds) if (this.pendingRequests.has(id)) this.withdrawnPolicyRequestIds.add(id);
        super.abortAll(reason, resolution);
    }

    async requestPolicyApproval(request: {
        id: string;
        toolName: string;
        args: Record<string, unknown>;
        policy: PermissionPolicyMeta;
        signal: AbortSignal;
    }): Promise<PolicyApprovalAnswer> {
        if (this.shutdownClosed || request.signal.aborted) throw new Error('Tool policy approval unavailable');
        // Two calls must never share a card: an answer or a withdrawal would settle the other one.
        if (this.pendingRequests.has(request.id)) throw new Error('Tool policy approval id already waiting');
        // The gate gives up on a timed-out approval with its own reason (T15): that is `expired`.
        const onAbort = () => this.cancelRequest(
            request.id, request.signal.reason === APPROVAL_TIMEOUT_ABORT_REASON ? 'expired' : 'aborted',
        );
        this.policyRequestIds.add(request.id);
        const result = await new Promise<PermissionResult>((resolve, reject) => {
            request.signal.addEventListener('abort', onAbort, { once: true });
            this.pendingRequests.set(request.id, { resolve, reject, toolName: request.toolName, input: request.args });
            this.addPendingRequestToState(request.id, request.toolName, request.args, request.policy);
        }).finally(() => {
            request.signal.removeEventListener('abort', onAbort);
            this.policyRequestIds.delete(request.id);
        });
        const withdrawn = this.withdrawnPolicyRequestIds.delete(request.id);
        if (request.signal.aborted || withdrawn) throw new Error('Tool policy approval withdrawn');
        const computerConsent = request.policy.reasonCode === 'protected_tool_access' && request.args.computerOperationVersion === 1
            && result.updatedInput?.computerOperationConsent === 1;
        const chromeConsent = request.policy.reasonCode === 'protected_tool_access' && request.args.chromeBasicAccessVersion === 1
            && result.updatedInput?.chromeBasicAccessConsent === 1;
        return result.decision === 'approved' || result.decision === 'approved_for_session'
            ? { approved: true, policyGrant: result.policyGrant ?? 'once', ...(request.policy.reasonCode === 'protected_tool_access' && result.updatedInput?.hostToolConsentVersion === 1 ? { hostToolConsentVersion: 1 as const } : {}), ...(computerConsent ? { computerOperationConsent: 1 as const } : {}), ...(chromeConsent ? { chromeBasicAccessConsent: 1 as const } : {}), ...(request.policy.reasonCode === 'browser_client_delegation' && request.args.browserClientConsentVersion === 2 ? { browserClientConsent: parseBrowserClientConsent(result.updatedInput?.browserClientConsent) } : {}) }
            : { approved: false, policyGrant: 'once' };
    }

    /**
     * Declined at once, never raised (codexcli-org-requirements R10.12): recorded with
     * `reason: 'requirement_ceiling'` and no `resolution` — nothing waited, so the D1 vocabulary of how a
     * raised card stopped waiting does not apply.
     */
    declineForCeiling(toolCallId: string, toolName: string, input: unknown): void {
        const now = Date.now();
        this.session.updateAgentState((currentState) => ({
            ...currentState,
            completedRequests: {
                ...currentState.completedRequests,
                [toolCallId]: { tool: toolName, arguments: input, createdAt: now, completedAt: now, status: 'denied', decision: 'denied', reason: 'requirement_ceiling' },
            },
        } satisfies AgentState));
        logger.debug(`${this.getLogPrefix()} Declined ${toolName} (${toolCallId}): the organization permission ceiling in an unattended turn`);
    }

    /**
     * Handle a tool permission request
     * @param toolCallId - The unique ID of the tool call
     * @param toolName - The name of the tool being called
     * @param input - The input parameters for the tool
     * @returns Promise resolving to permission result
     */
    async handleToolCall(
        toolCallId: string,
        toolName: string,
        input: unknown,
        context?: {
            serverName?: string;
            /**
             * The turn this approval belongs to, already resolved from the request's own provider
             * turn id. Absent means it could not be resolved, and nothing is published.
             */
            channelTurn?: { turnId: string; channelRequestId: string | null; runtimeId: string };
            /** The whole of what a yes would allow can be shown in a messenger. Absent: only the app answers it. */
            messengerAnswerable?: boolean;
        },
    ): Promise<PermissionResult> {
        if (this.shutdownClosed) return { decision: 'abort' };
        if (this.shouldAutoApprove(toolName, toolCallId, context)) {
            logger.debug(`${this.getLogPrefix()} Auto-approving tool ${toolName} (${toolCallId})`);

            const completedAt = Date.now();
            this.session.updateAgentState((currentState) => ({
                ...currentState,
                completedRequests: {
                    ...currentState.completedRequests,
                    [toolCallId]: {
                        tool: toolName,
                        arguments: input,
                        createdAt: completedAt,
                        completedAt,
                        status: 'approved',
                        decision: 'approved',
                        resolution: 'auto-approved',
                    },
                },
            } satisfies AgentState));

            return { decision: 'approved' };
        }

        return new Promise<PermissionResult>((resolve, reject) => {
            // Store the pending request
            this.pendingRequests.set(toolCallId, {
                resolve,
                reject,
                toolName,
                input,
                evidenceTurnId: context?.channelTurn?.turnId,
            });

            // Update agent state with pending request
            const messengerAnswer = isChannelQuestionTool(toolName)
                ? (isMessengerAnswerableQuestion(input) ? 'question' : undefined)
                : context?.messengerAnswerable && isExternallyAnswerableTool(toolName) ? 'approval' : undefined;
            const raised = this.addPendingRequestToState(toolCallId, toolName, input, undefined, messengerAnswer);
            if (raised) {
                try { this.terminalObserver?.raised(toolCallId); } catch { logger.debug(`${this.getLogPrefix()} terminal observer failed for ${toolCallId}`); }
            }

            // After the pending request exists, and swallowing anything thrown: a channel
            // publisher that fails must not stop the Desktop user from being asked at all.
            // A prompt declined at once (the turn's wait is spent) is never published.
            if (raised && context?.channelTurn) {
                try {
                    this.observeChannelWait({
                        permissionId: toolCallId,
                        messengerAnswer,
                        turnId: context.channelTurn.turnId,
                        channelRequestId: context.channelTurn.channelRequestId,
                        runtimeId: context.channelTurn.runtimeId,
                    });
                } catch {
                    logger.debug(`${this.getLogPrefix()} channel wait could not be published for ${toolCallId}`);
                }
            }

            logger.debug(`${this.getLogPrefix()} Permission request sent for tool: ${toolName} (${toolCallId})`);
        });
    }
}
