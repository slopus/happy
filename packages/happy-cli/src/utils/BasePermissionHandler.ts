/**
 * Base Permission Handler
 *
 * Abstract base class for permission handlers that manage tool approval requests.
 * Shared by Codex and Gemini permission handlers.
 *
 * @module BasePermissionHandler
 */

import { logger } from "@/ui/logger";
import { ApiSessionClient } from "@/api/apiSession";
import { AgentState, type AcpPermissionOption } from "@/api/types";

/**
 * Permission response from the mobile app.
 */
export interface PermissionResponse {
    id: string;
    approved: boolean;
    decision?: 'approved' | 'approved_for_session' | 'denied' | 'abort';
    optionId?: string;
}

/**
 * Pending permission request stored while awaiting user response.
 */
export interface PendingRequest {
    resolve: (value: PermissionResult) => void;
    reject: (error: Error) => void;
    toolName: string;
    input: unknown;
    permissionOptions?: AcpPermissionOption[];
}

/**
 * Result of a permission request.
 */
export interface PermissionResult {
    decision: 'approved' | 'approved_for_session' | 'denied' | 'abort';
    optionId?: string;
}

/**
 * Abstract base class for permission handlers.
 *
 * Subclasses must implement:
 * - `getLogPrefix()` - returns the log prefix (e.g., '[Codex]')
 */
export abstract class BasePermissionHandler {
    protected pendingRequests = new Map<string, PendingRequest>();
    protected session: ApiSessionClient;
    private isResetting = false;

    hasPendingRequests(): boolean {
        return this.pendingRequests.size > 0;
    }

    /**
     * Returns the log prefix for this handler.
     */
    protected abstract getLogPrefix(): string;

    protected resolvePermissionResponse(response: PermissionResponse, _pending: PendingRequest): PermissionResult {
        return {
            decision: response.approved
                ? response.decision === 'approved_for_session' ? 'approved_for_session' : 'approved'
                : response.decision === 'denied' ? 'denied' : 'abort',
            ...(typeof response.optionId === 'string' ? { optionId: response.optionId } : {}),
        };
    }

    constructor(session: ApiSessionClient) {
        this.session = session;
        this.setupRpcHandler();
    }

    /**
     * Update the session reference (used after offline reconnection swaps sessions).
     * This is critical for avoiding stale session references after onSessionSwap.
     */
    updateSession(newSession: ApiSessionClient): void {
        logger.debug(`${this.getLogPrefix()} Session reference updated`);
        this.session = newSession;
        // Re-setup RPC handler with new session
        this.setupRpcHandler();
    }

    /**
     * Setup RPC handler for permission responses.
     */
    protected setupRpcHandler(): void {
        this.session.rpcHandlerManager.registerHandler<PermissionResponse, void>(
            'permission',
            async (response) => {
                const pending = this.pendingRequests.get(response.id);
                if (!pending) {
                    logger.debug(`${this.getLogPrefix()} Permission request not found or already resolved`);
                    return;
                }

                // Remove from pending
                this.pendingRequests.delete(response.id);

                // Resolve the permission request
                const result = this.resolvePermissionResponse(response, pending);
                const approved = result.decision === 'approved' || result.decision === 'approved_for_session';

                pending.resolve(result);

                // Move request to completed in agent state
                this.session.updateAgentState((currentState) => {
                    const request = currentState.requests?.[response.id];
                    if (!request) return currentState;

                    const { [response.id]: _, ...remainingRequests } = currentState.requests || {};

                    let res = {
                        ...currentState,
                        requests: remainingRequests,
                        completedRequests: {
                            ...currentState.completedRequests,
                            [response.id]: {
                                ...request,
                                completedAt: Date.now(),
                                status: approved ? 'approved' : 'denied',
                                decision: result.decision,
                                ...(result.optionId !== undefined ? { optionId: result.optionId } : {})
                            }
                        }
                    } satisfies AgentState;
                    return res;
                });

                logger.debug(`${this.getLogPrefix()} Permission ${approved ? 'approved' : 'denied'} for ${pending.toolName}`);
            }
        );
    }

    /**
     * Add a pending request to the agent state.
     */
    protected addPendingRequestToState(toolCallId: string, toolName: string, input: unknown, permissionOptions?: AcpPermissionOption[]): void {
        this.session.updateAgentState((currentState) => ({
            ...currentState,
            requests: {
                ...currentState.requests,
                [toolCallId]: {
                    tool: toolName,
                    arguments: input,
                    createdAt: Date.now(),
                    ...(permissionOptions ? { permissionOptions } : {})
                }
            }
        }));
    }

    /** Cancel one provider-scoped permission without disturbing unrelated prompts. */
    protected cancelPendingRequest(toolCallId: string, reason: string): boolean {
        const pending = this.pendingRequests.get(toolCallId);
        if (!pending) return false;
        this.pendingRequests.delete(toolCallId);
        pending.resolve({ decision: 'abort' });

        this.session.updateAgentState((currentState) => {
            const request = currentState.requests?.[toolCallId];
            if (!request) return currentState;
            const { [toolCallId]: _, ...remainingRequests } = currentState.requests || {};
            return {
                ...currentState,
                requests: remainingRequests,
                completedRequests: {
                    ...currentState.completedRequests,
                    [toolCallId]: {
                        ...request,
                        completedAt: Date.now(),
                        status: 'canceled',
                        reason,
                    },
                },
            } satisfies AgentState;
        });
        return true;
    }

    /**
     * Approve every currently pending request.
     * Used when a running session switches into a no-prompt mode mid-turn.
     */
    protected approveAllPending(decision: 'approved' | 'approved_for_session'): void {
        const pendingSnapshot = Array.from(this.pendingRequests.entries());
        if (pendingSnapshot.length === 0) return;

        this.pendingRequests.clear();

        const results = new Map<string, PermissionResult>();

        for (const [id, pending] of pendingSnapshot) {
            try {
                const result = this.resolvePermissionResponse({ id, approved: true, decision }, pending);
                results.set(id, result);
                pending.resolve(result);
            } catch (err) {
                logger.debug(`${this.getLogPrefix()} Error resolving approved request ${id}:`, err);
            }
        }

        this.session.updateAgentState((currentState) => {
            const pendingRequests = currentState.requests || {};
            const completedRequests = { ...currentState.completedRequests };

            for (const [id, request] of Object.entries(pendingRequests)) {
                const result = results.get(id);
                if (!result) continue;
                completedRequests[id] = {
                    ...request,
                    completedAt: Date.now(),
                    status: result.decision === 'approved' || result.decision === 'approved_for_session' ? 'approved' : 'denied',
                    decision: result.decision,
                    ...(result.optionId !== undefined ? { optionId: result.optionId } : {}),
                };
            }

            return {
                ...currentState,
                requests: {},
                completedRequests,
            } satisfies AgentState;
        });

        logger.debug(`${this.getLogPrefix()} Auto-approved ${pendingSnapshot.length} pending permission(s)`);
    }

    /**
     * Abort all pending permission requests.
     * Unlike reset(), this resolves (not rejects) pending promises with { decision: 'abort' },
     * causing the approval response to send 'cancel' to the provider. This is used when the
     * user presses the abort/stop button — it unblocks any pending tool approval so the provider
     * can process the turn cancellation.
     */
    abortAll(): void {
        const pendingSnapshot = Array.from(this.pendingRequests.entries());
        if (pendingSnapshot.length === 0) return;

        this.pendingRequests.clear();

        for (const [id, pending] of pendingSnapshot) {
            try {
                pending.resolve({ decision: 'abort' });
            } catch (err) {
                logger.debug(`${this.getLogPrefix()} Error resolving aborted request ${id}:`, err);
            }
        }

        // Move pending requests to completed as canceled in agent state
        this.session.updateAgentState((currentState) => {
            const pendingRequests = currentState.requests || {};
            const completedRequests = { ...currentState.completedRequests };

            for (const [id, request] of Object.entries(pendingRequests)) {
                completedRequests[id] = {
                    ...request,
                    completedAt: Date.now(),
                    status: 'canceled',
                    reason: 'Aborted by user'
                };
            }

            return {
                ...currentState,
                requests: {},
                completedRequests
            };
        });

        logger.debug(`${this.getLogPrefix()} Aborted ${pendingSnapshot.length} pending permission(s)`);
    }

    /**
     * Reset state for new sessions.
     * This method is idempotent - safe to call multiple times.
     */
    reset(reason: string = 'Session reset'): void {
        // Guard against re-entrant/concurrent resets
        if (this.isResetting) {
            logger.debug(`${this.getLogPrefix()} Reset already in progress, skipping`);
            return;
        }
        this.isResetting = true;

        try {
            // Snapshot pending requests to avoid Map mutation during iteration
            const pendingSnapshot = Array.from(this.pendingRequests.entries());
            this.pendingRequests.clear(); // Clear immediately to prevent new entries being processed

            // Reject all pending requests from snapshot
            for (const [id, pending] of pendingSnapshot) {
                try {
                    pending.reject(new Error('Session reset'));
                } catch (err) {
                    logger.debug(`${this.getLogPrefix()} Error rejecting pending request ${id}:`, err);
                }
            }

            // Clear requests in agent state
            this.session.updateAgentState((currentState) => {
                const pendingRequests = currentState.requests || {};
                const completedRequests = { ...currentState.completedRequests };

                // Move all pending to completed as canceled
                for (const [id, request] of Object.entries(pendingRequests)) {
                    completedRequests[id] = {
                        ...request,
                        completedAt: Date.now(),
                        status: 'canceled',
                        reason
                    };
                }

                return {
                    ...currentState,
                    requests: {},
                    completedRequests
                };
            });

            logger.debug(`${this.getLogPrefix()} Permission handler reset`);
        } finally {
            this.isResetting = false;
        }
    }
}
