import { claudeOwnerEnvironment } from '../daemon/claudeOwnerBundle'
import { runAiCredentialCommand } from '../daemon/aiCredentialRuntime'
import { waitForSetupTokenStart, waitForSharedSetupTokenStart } from './setupTokenStartBudget';
import { requestSetupTokenStart, requestSetupTokenCapacity } from '../daemon/controlClient';
import { createSetupTokenCapacityRuntime } from './setupTokenUserCapacity';
import { configuration } from '@/configuration';
import { join } from 'node:path';
import { MANUAL_PERSONAL_ENV } from '@/daemon/manualPersonalClaude';
import { createSetupTokenActivityReporter } from './setupTokenActivity';
import { MandatorySandboxError } from '@/sandbox/sandboxPolicy';
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import type { Metadata } from '@/api/types';
import { withSdkMetadata } from './sdkMetadataUpdate';
import { render } from "ink";
import { createManagedGracefulStop, registerManagedGracefulStop, type ManagedGracefulStop } from '@/managed/managedGracefulStop'
import { createProviderExitObserver, type ProviderExitObserver } from '@/managed/managedProviderExitObserver'
import { waitForObservedExit, MANAGED_REPORT_EXIT_BUDGET_MS } from '@/managed/managedProviderExitObserver'
import { reportManagedStopOutcome } from '@/managed/managedStartup'
import { createGenerationProofs, type GenerationProof } from '@/managed/managedGenerationProof'
import { MANAGED_STOP_CLEAN } from '@/managed/managedControlChannel'
import { Session } from "./session";
import { MessageBuffer } from "@/ui/ink/messageBuffer";
import { RemoteModeDisplay } from "@/ui/ink/RemoteModeDisplay";
import React from "react";
import { claudeRemote, type ClaudeActiveInputSender, type ClaudeTurnLatencyInput } from "./claudeRemote";
import { readLiveOauthAccount, type LiveOauthAccount, type ClaudeAuthObservation, type ObservedAiAuthSource } from "./aiAuthObservation";
import { ClaudeSideQuestionBridge, createSideQuestionRpcHandler } from "./claudeSideQuestion";
import { PermissionHandler } from "./utils/permissionHandler";
import { Future } from "@/utils/future";
import type { CollectedBatch, QueueLatencyTrace } from "@/utils/MessageQueue2";
import { SDKAssistantMessage, SDKMessage, SDKUserMessage } from "./sdk";
import { formatClaudeMessageForInk } from "@/ui/messageFormatterInk";
import { logger } from "@/ui/logger";
import { SDKToLogConverter } from "./utils/sdkToLogConverter";
import { EnhancedMode } from "./loop";
import { orgRefusalTranscriptRecord } from "./claudeOrgRequirements";
import { refuseInputControlled, reportInputControlBlock } from "@/inputControl/report";
import { inputControlRefusal } from "@/inputControl/rule";
import { RawJSONLines } from "@/claude/types";
import { parseCompact } from "@/parsers/specialCommands";
import { OutgoingMessageQueue } from "./utils/OutgoingMessageQueue";
import { installChannelPermissionWiring } from '@/channel/channelPermissionWiring';
import {
    createOrderedTurnDispatcher,
    finalAnswerItem,
    pendingRequestItem,
    structuredOutputItem,
    turnEndItem,
    type ChannelTurnOrderingTarget,
} from '@/channel/channelTurnOrdering';
import { judgeStructuredOutput, type StructuredOutputResult } from '@/claude/structuredOutput';
import { getToolName } from "./utils/getToolName";
import { mergeUsageLimits } from "./utils/usageLimits";
import { getAskUserQuestionToolCallIds } from "./utils/questionNotification";
import { cleanupStdinAfterInk } from "@/utils/terminalStdinCleanup";
import type { ContentBlockParam } from '@anthropic-ai/sdk/resources';
import { createEnvelope, isAutomationExecutionSessionId, type McpRuntimeServerStatus, type SessionTurnFailure, type SessionTurnFailureReason } from '@slopus/happy-wire';
import { createClaudeTurnFailureReasons } from './claudeTurnFailureReason';
import { modelRefusalFallbackNotice } from '@/claude/modelRefusalFallback';
import type { McpRuntimeRecovery } from './mcpRuntimeRecovery';
import { registerMcpReconnectHandler } from './registerMcpReconnectHandler';
import { createClaudeBackgroundTaskDetails } from './claudeBackgroundTaskDetails';
import { advertiseBackgroundTaskStop, registerBackgroundTaskStopHandler } from '@/utils/backgroundTaskStop';
import { publishClaudePromptSuggestion } from './promptSuggestionMetadata';
import { createStreamDeltaRelay } from './streamDeltaRelay';
import { contextUsageBreakdownRequestItem, contextUsageSignalItem, withContextUsageSignals, type ClaudeControlRequest } from './claudeContextUsage';
import { describeCheckpointFailure } from '@/checkpoint/checkpointFailure';
import { claudeLaunchFailureReason, claudeNotSignedInNotice, isClaudeAuthenticationFailure, isClaudeRevokedTokenFailure, isClaudeTokenRefreshFailure, describeClaudeLaunchFailure,
    isHeldOrganizationRefusal, ORGANIZATION_CLAUDE_AUTH_RESTART_NOTICE, isProcessBoundCapacityRefusal, CAPACITY_RESTART_NOTICE,
    PERSONAL_CLAUDE_BLOCKED, PERSONAL_CLAUDE_BLOCKED_NOTICE } from './utils/launchFailureMessage';
import { buildMandatoryRemoteDenyRules, resolveClaudeRemoteSandbox } from '@/sandbox/claudeSdkSandbox';

interface PermissionsField {
    date: number;
    result: 'approved' | 'denied';
    mode?: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan';
    allowedTools?: string[];
}

import { AUTH_KEYS, createPersonalClaudeFallback, PersonalClaudeRecheckRequired, PERSONAL_RECHECK_NOTICE, PERSONAL_RENEWED_CONTINUE_PROMPT } from './personalClaudeFallback';
import { readPersonalClaudeCredential } from './personalClaudeCredential';
import { readSetupTokenResumeSelection, isMachineSetupTokenBinding } from '@/daemon/sessionEnv';
import { createLessonTurnObservations } from '@/memory/lessonTurnObservations';
import { createSetupTokenAccountSwitching, CONTINUE_PROMPT, RESUME_REBOUND_NOTICE, UNASSIGNED_NOTICE } from './setupTokenAccountSwitching';
import { reportSetupTokenActivity, reportSetupTokenUsage, requestSetupTokenRebind, requestSetupTokenRelease, requestSetupTokenAvailability, returnFromPersonalClaude } from '@/daemon/controlClient';
import {
    CLAUDE_TRANSIENT_CONTINUE_PROMPT,
    CLAUDE_TRANSIENT_RETRY_DELAYS_MS,
    createClaudeTransientRetry,
} from './claudeTransientRetry';
import { SETUP_TOKEN_BINDING_ENV, SETUP_TOKEN_RESUME_REBOUND_ENV, SETUP_TOKEN_SHARED_ACCOUNT_ENV, sharedMachineSetupTokenAuthority } from '@/daemon/sessionEnv';
import { orgEndpointLocalModeRefusal } from './utils/orgEndpointLocalMode';
import { isPromptCommand, clientTurnPromptChange, describeClientPromptChange, launchPromptBlocks, legacyProfileText, splitTurnOnlyPromptBlocks, withoutTurnScopedBlocks } from '@/prompt/promptProvenance';
import { AppWarmTurnError } from './appWarm';

/** Sent when the member retries a turn the organization account refused to authenticate (Saycode specs/org-auth-failure-account-switch). */
const AUTHENTICATION_RETRY_PROMPT = 'The previous request stopped because the organization Claude account could not authenticate. Try the request again from where you stopped.';

/** Sent when a provider restarted onto other Claude credentials had to stop its background work first. */
export const BACKGROUND_WORK_STOPPED_FOR_RESTART_NOTICE = 'Claude 계정이 바뀌어 새 계정으로 이어가기 위해 실행 중이던 백그라운드 작업을 중지했습니다. 필요하면 다시 실행해 달라고 요청하세요.';
/** How long a provider ended for other credentials may take to leave before it is closed. */
export const CREDENTIAL_RESTART_EXIT_BUDGET_MS = 15_000;

/**
 * specs/cli-usage-limits-snapshot — queries started per session client, across launcher entries (local↔remote).
 * Only the newest publishes usage limits: an older one's late patch (its seed outlived a restart onto another
 * account, or the launcher it ran in) describes what it left.
 */
const usageLimitsQueries = new WeakMap<object, number>();

/**
 * Saycode specs/org-revoked-personal-continuation — session clients whose conversation left the organization, across launcher
 * entries (local↔remote): a message that may not run on this PC's own login stays refused in them. In a conversation that never
 * ran on the organization the app decides that.
 * `consented`: the member had agreed to personal Claude in it, which outlives the organization's account.
 * `untold`: it was reopened like that and nothing ran since, so the conversation does not say so yet.
 */
const organizationLeft = new WeakMap<object, { consented: boolean; untold: boolean }>();

export async function claudeRemoteLauncher(session: Session): Promise<'switch' | 'exit'> {
    logger.debug('[claudeRemoteLauncher] Starting remote launcher');
    const isolatedAutomation = isAutomationExecutionSessionId(session.client.sessionId);
    const observeWorkspaceExit = isolatedAutomation || session.standaloneDrain?.workspaceExitObservation === true;

    // Survives generation restarts within this session; see the call below.
    const lessonObservations = createLessonTurnObservations();

    // Check if we have a TTY for UI rendering
    const hasTTY = process.stdout.isTTY && process.stdin.isTTY;
    logger.debug(`[claudeRemoteLauncher] TTY available: ${hasTTY}`);

    // Configure terminal
    let messageBuffer = new MessageBuffer();
    let inkInstance: any = null;

    if (hasTTY) {
        console.clear();
        inkInstance = render(React.createElement(RemoteModeDisplay, {
            messageBuffer,
            logPath: process.env.DEBUG ? session.logPath : undefined,
            onExit: async () => {
                // Exit the entire client
                logger.debug('[remote]: Exiting client via Ctrl-C');
                if (!exitReason) {
                    exitReason = 'exit';
                }
                await abort();
            },
            onSwitchToLocal: () => {
                // Switch to local mode
                logger.debug('[remote]: Switching to local mode via double space');
                doSwitch();
            }
        }), {
            exitOnCtrlC: false,
            patchConsole: false
        });
    }

    if (hasTTY) {
        process.stdin.resume();
        if (process.stdin.isTTY) {
            process.stdin.setRawMode(true);
        }
        process.stdin.setEncoding("utf8");
    }

    // Handle abort
    let exitReason: 'switch' | 'exit' | null = null;
    let abortController: AbortController | null = null;
    let launchFailure: string | null = null;
    /** The closed cause of `launchFailure`, when one is known (Saycode specs/channel-turn-failure-reasons — R8). */
    let launchFailureReason: SessionTurnFailureReason | undefined;
    /** Capacity refused the authority this process holds; the generation's end decides whether the process ends. */
    let capacityRestartWanted = false;
    let abortFuture: Future<void> | null = null;
    let activeInputSender: ClaudeActiveInputSender | null = null;
    let pending: CollectedBatch<EnhancedMode> | null = null;
    // A dequeued batch can still be awaiting lessons/checkpoints before the SDK write.
    let preparingBatch: CollectedBatch<EnhancedMode> | null = null;
    let lastCommittedBatch: CollectedBatch<EnhancedMode> | null = null;
    /** A steer followed the last committed batch on the input stream: a refusal held back the steer, not that batch. */
    let steeredSinceCommit = false;

    /**
     * This generation's SDK exit observer, reachable from the abort path.
     *
     * The observer is per generation and lives inside the loop; an abort can
     * arrive from outside it, and a cancelled provider must never be able to
     * look like one that finished on its own.
     */
    /**
     * One provider generation's proof, held as a single record.
     *
     * The two halves have to belong to the same SDK process, so they live
     * together: the observer that watched it, and whether *its* input ended by
     * exhaustion. A record is installed as `current` only when a real process
     * is watched, so a loop turn that launches nothing can neither answer nor
     * be written into — there is no shared latch to guard.
     */
    const generationProofs = createGenerationProofs();
    const startedGeneration = (): GenerationProof | null => generationProofs.current();

    async function abort() {
        session.client.inputEvidence?.cancelContinuation('cancelled');
        session.cancelLessonReview();
        // Stop means stop: a retry waiting to fire must not restart the work (and exit/switch end it too).
        transientRetry.cancel();
        personalFallback?.cancelPending();
        forgetRefusedTurn();
        setupTokenSwitching?.cancelForStop();
        if (abortController && !abortController.signal.aborted) {
            /*
             * Recorded before the abort, not after. A provider that handles
             * the cancellation and exits 0 reports no signal, so the exit
             * alone reads exactly like a graceful end — the request is the
             * only thing that distinguishes them.
             */
            startedGeneration()?.observer.markForced();
            abortController.abort();
        }
        await abortFuture?.promise;
    }

    async function doAbort() {
        session.client.inputEvidence?.cancelContinuation('cancelled');
        logger.debug('[remote]: doAbort');
        // aplus-dev-studio-desktop#2111 — before any await, so the mark is in place when this RPC answers.
        session.client.markCurrentTurnAborted?.(); // optional: test doubles of the client omit it; the abort must not depend on it
        session.onAbort();
        personalFallback?.cancelPending();
        forgetRefusedTurn();
        setupTokenSwitching?.cancelForStop();
        /*
         * Only a retry was waiting (specs/claude-transient-retry R5a): the stop ends the wait. The
         * provider is idle, so killing it would only restart it, and its failed turn is already closed.
         */
        if (transientRetry.cancel() && !session.thinking) {
            session.cancelLessonReview();
            return;
        }
        await abort();
    }

    async function doSwitch() {
        // The terminal's Claude cannot be pinned to the endpoint (orgEndpointLocalMode): say so, and stay remote.
        const refusal = orgEndpointLocalModeRefusal(process.env);
        if (refusal) {
            session.client.sendSessionEvent({ type: 'message', message: refusal });
            return { success: false, error: refusal };
        }
        session.client.setInputMode?.('transitioning');
        for (const batch of [preparingBatch, pending]) {
            if (!batch) continue;
            const surviving = session.queue.revalidateBatch(batch);
            if (surviving?.items) session.queue.queue.unshift(...surviving.items);
        }
        preparingBatch = pending = null;
        logger.debug('[remote]: doSwitch');
        if (!exitReason) {
            exitReason = 'switch';
        }
        await abort();
        return undefined;
    }

    session.client.setInputMode?.('remote');
    session.client.setInputSteerAvailable?.(true);
    // Saycode Desktop specs/terminal-native-agent: the terminal lent to `scode` says the app has the conversation, and two
    // spaces there come back to the native screen — what RemoteModeDisplay does on a runner's own terminal.
    session.terminalAttach?.showRemote();
    const offTerminalSwitch = session.terminalAttach?.onSwitchToLocal(() => { void doSwitch(); });
    // When to abort
    session.client.rpcHandlerManager.registerHandler('abort', doAbort); // When abort clicked
    session.client.rpcHandlerManager.registerHandler('switch', doSwitch); // When switch clicked
    session.client.rpcHandlerManager.registerHandler('steer', async (params: Record<string, unknown>) => {
        if (session.managedRun) {
            // A managed run answers exactly the prompt its envelope was admitted
        // for. Steering and setting a goal are free-text instructions that
        // reach the provider outside that admission — steering is injected
        // into the turn already running, and a goal is carried into every turn
        // after it. Refused before the provider or the queue is touched;
        // clearing a goal removes an instruction rather than adding one, so it
        // stays. Permission answers are bound to a request this run is already
        // waiting on and are untouched.
            return { success: false, error: 'A managed run cannot be steered' };
        }
        const text = typeof params?.text === 'string' ? params.text : '';
        if (!text.trim()) {
            return { success: false, error: 'Steer text is required' };
        }
        // The organization's input control judges a steer like a turn (aplus-dev-studio-desktop specs/org-input-control R9).
        const blocked = refuseInputControlled(text);
        if (blocked !== null) return { success: false, error: blocked };
        // Steering is input: refused once a standalone drain froze the runtime, tracked while it runs.
        const gate = session.standaloneDrain?.gate;
        if (gate?.isClosed()) return { success: false, error: 'This session is shutting down' };
        const steer = async () => {
            await messageQueue.flush(); // Bind against the transcript already emitted before writing again.
            const attempt = session.client.inputEvidence?.attempt('steer');
            try {
                // Set before the write: the account recheck can refuse the steer before this call returns.
                steeredSinceCommit = true;
                if (!await activeInputSender?.(text)) {
                    attempt?.settle('rejected');
                    return { success: false, error: 'No active Claude turn' };
                }
                attempt?.settle('accepted');
                session.onActiveUserInputAccepted?.(text);
                return { success: true };
            } catch (error) {
                attempt?.settle('unknown');
                throw error;
            }
        };
        return gate ? gate.admit(steer) : steer();
    });
    // `/btw`: one answer from the live conversation, outside the transcript and the turn queue.
    const sideQuestion = new ClaudeSideQuestionBridge();
    // The live query's control request, for the context-usage breakdown after each turn result.
    // Same channel and lifetime as `/btw`'s: absent for a managed run and between queries.
    let contextUsageRequest: ClaudeControlRequest | null = null;
    session.client.rpcHandlerManager.registerHandler('side-question', createSideQuestionRpcHandler({
        bridge: sideQuestion,
        isManagedRun: () => session.managedRun === true,
        gate: () => session.standaloneDrain?.gate,
        reportUsage: (usage) => session.client.reportSideQuestionUsage(usage, aiAuthObservation?.current()),
        newRequestId: () => randomUUID(),
    }));
    // Removed catch-all stdin handler - now handled by RemoteModeDisplay keyboard handlers

    // Create permission handler
    const permissionHandler = new PermissionHandler(session);
    // The unattended wait reads this run's turn attendance (codexcli-approval-session-binding R10).
    permissionHandler.setAttendance(session.turnAttendance);
    session.policyApprover = permissionHandler;
    let mcpStatusReader: Pick<McpRuntimeRecovery, 'readStatuses'> | null = null;
    let mcpController: Pick<McpRuntimeRecovery, 'reconnectServer'> | null = null;
    registerMcpReconnectHandler(
        session.client.rpcHandlerManager,
        session.client.sessionId,
        () => mcpController,
        () => mcpStatusReader,
    );
    // Stops one listed background task through the live query (specs/agent-background-work-panel R2). Not for a
    // managed run: the server's managed scope does not admit this RPC name, so it is neither registered nor advertised.
    let stopBackgroundTask: ((taskId: string) => Promise<void>) | null = null;
    if (!session.managedRun) {
        registerBackgroundTaskStopHandler(session.client.rpcHandlerManager, async (taskId) => {
            if (!backgroundTasks?.available || !backgroundTasks.tasks?.some(task => task.taskId === taskId)) return 'not_found';
            if (!stopBackgroundTask) return 'unavailable';
            await stopBackgroundTask(taskId);
            return 'requested';
        });
        advertiseBackgroundTaskStop(session.client);
    }

    // Drop any permission requests left over in agent state from a
    // previous CLI process that died while a tool prompt was open. The
    // in-memory pendingRequests map is fresh and empty, but the server
    // still has `requests: { [id]: {...} }` and the app shows a spinner
    // + "Permission required" banner that no click can clear — the
    // previous process is gone and the new one has no record of the id.
    // reset() moves any stale entries to completedRequests with status
    // 'canceled' so the UI reflects what actually happened.
    permissionHandler.reset('Previous CLI process exited before responding', 'runtime-restart');

    // Token-level preview frames ride a separate volatile channel and never
    // enter the persisted message queue below.
    const streamRelay = createStreamDeltaRelay({
        emit: (frame) => session.client.sendStreamDelta(frame),
    });

    /*
     * Outgoing message queue. It also carries the channel turn markers — the correlation id, the
     * final candidate and the terminal — so all three land in the same order as the transcript
     * they belong to. See `createOrderedTurnDispatcher` for why each of them must not be called
     * directly from an SDK callback.
     */
    /*
     * The dispatcher target. Everything but the permission binding is the session client's own
     * method; the binding needs the handler too, so it is composed here rather than giving the
     * client a reference to the handler.
     */
    let bindChannelPermission: (
        permissionId: string, toolName: string, instanceSeq: number,
    ) => void = () => { };
    /*
     * The current run's observation of its Claude login, and what it said when each log message
     * arrived. Captured on arrival because the queue sends later — possibly after the run that
     * observed it is over — and a message must carry what its own run saw, not the next one's.
     */
    let aiAuthObservation: ClaudeAuthObservation | null = null;
    /*
     * Compiled once: the format is session-scoped (specs/claude-cli-benchmark-followups R2), so
     * every turn is judged against the same schema. Null for an ordinary session, which then emits
     * no structured-output events at all.
     */
    const judgeTurnStructuredOutput = session.outputFormat ? judgeStructuredOutput(session.outputFormat) : null;
    if (judgeTurnStructuredOutput) session.client.enableStructuredOutputVerdicts();
    const observedAiAuthByLogMessage = new WeakMap<object, ObservedAiAuthSource>();
    const orderingTarget: ChannelTurnOrderingTarget = {
        observeClaudeBackgroundInput: message => session.client.observeClaudeBackgroundInput?.(message),
        setPendingTurnRequestId: (requestId) => session.client.setPendingTurnRequestId(requestId),
        setPendingInputEvidence: batch => session.client.startClaudeInputEvidence?.(batch),
        continueInputEvidence: kind => session.client.continueClaudeInputEvidence?.(kind),
        sendFinalAnswerForChannelTurn: (text) => session.client.sendFinalAnswerForChannelTurn(text),
        sendStructuredOutput: (envelope) => session.client.sendStructuredOutput(envelope),
        closeClaudeSessionTurn: (status, ...options) => session.client.closeClaudeSessionTurn(status, ...options),
        // The dispatcher carries ordinary log messages as `unknown` because it also carries the
        // markers; the client's own signature is the narrower one.
        sendClaudeSessionMessage: (logMessage) =>
            session.client.sendClaudeSessionMessage(
                logMessage as Parameters<typeof session.client.sendClaudeSessionMessage>[0],
                undefined,
                observedAiAuthByLogMessage.get(logMessage as object),
                // An SDK message is handed over before its response ends; `onStreamEvent` brings the final usage.
                'streaming',
            ),
        // Late-bound: the queue needs the target, and the wiring needs the queue.
        bindChannelPermission: (permissionId, toolName, instanceSeq) =>
            bindChannelPermission(permissionId, toolName, instanceSeq),
    };
    // The context meter's init and compaction signals ride the queue too (Saycode
    // specs/desktop-chat-context-window-meter): it drops `system` log messages.
    const messageQueue = new OutgoingMessageQueue(withContextUsageSignals(
        createOrderedTurnDispatcher(orderingTarget),
        (signal) => session.client.noteContextUsageSignal(signal),
    ));

    const commitInput = (batch: CollectedBatch<EnhancedMode>) => {
        preparingBatch = batch;
        return () => {
            if (preparingBatch !== batch) return false; // switch already returned its surviving items
            preparingBatch = null;
            const valid = session.queue.revalidateBatch(batch);
            if (valid !== batch) {
                if (valid?.items) session.queue.queue.unshift(...valid.items);
                return false;
            }
            const continuation = batch.continuation && session.client.inputEvidence
                ? session.client.inputEvidence.claimContinuation(batch.continuation) : batch.continuation;
            if (batch.continuation && !continuation) return false;
            lastCommittedBatch = batch;
            steeredSinceCommit = false;
            // Claude writes it to its transcript now, however long it waited in the queue.
            session.onUserInputDelivered?.(batch.items?.length ? batch.items.map(item => item.message) : [batch.message]);
            messageQueue.enqueue(pendingRequestItem(batch.channelRequestId ?? null, {
                inputs: batch.inputs ?? [], inputCount: batch.inputCount, continuation,
            }));
            return true;
        };
    };

    /*
     * A batch the organization gate refused (codexcli-org-requirements R10.2), or its input control
     * (aplus-dev-studio-desktop specs/org-input-control R9): the input is consumed by a
     * turn that says why and ends failed, so every client — older ones and a messenger channel included —
     * sees a finished turn instead of a wait. Nothing reaches the provider.
     */
    const refuseTurn = (batch: CollectedBatch<EnhancedMode>, text: string) => {
        if (!commitInput(batch)()) return;
        messageQueue.enqueue(orgRefusalTranscriptRecord(session.sessionId, text));
        if (batch.channelRequestId) messageQueue.enqueue(finalAnswerItem(text));
        messageQueue.enqueue(turnEndItem('failed'));
    };
    /** A routed model the organization does not allow is not applied: the batch keeps its checked model. */
    const orgAllowedRoute = <R extends { model: string } | null | undefined>(route: R): R | null => (
        route && session.orgRequirements && !session.orgRequirements.allowsRoutedModel(route.model) ? null : route
    );
    /** Batches whose mode the ceiling clipped: a running provider must be told, it only reads its mode at launch. */
    const orgClampedBatches = new WeakSet<CollectedBatch<EnhancedMode>>();

    /*
     * The prompt→turn binding and the sanitized observation. The ordering this depends on lives in
     * `channel/channelPermissionWiring.ts` so this launcher and its tests run the same code.
     */
    bindChannelPermission = installChannelPermissionWiring({
        queue: messageQueue,
        handler: permissionHandler,
        // Membership, not "what is current" — see `channel/channelPermissionWiring.ts`.
        turnContextFor: (toolCallId, apply) =>
            session.client.bindChannelPermissionWhenKnown(toolCallId, apply),
        publish: (event) => session.client.sendSessionProtocolMessage(createEnvelope('agent', event)),
    });

    // Create SDK to Log converter (pass responses from permissions)
    const sdkToLogConverter = new SDKToLogConverter({
        sessionId: session.sessionId || 'unknown',
        cwd: session.path,
        version: process.env.npm_package_version
    }, permissionHandler.getResponses());


    // Handle messages
    /**
     * Whether the most recent SDK result reported success.
     *
     * `onReady` fires on *any* result, and closed every turn as `completed` regardless. For a
     * channel request that is the difference between "here is your answer" and "this failed":
     * the terminal is what makes a candidate deliverable, so a failed run reported as completed
     * would relay whatever text happened to be standing (Saycode specs/desktop-messenger-channels).
     */
    let lastResultSucceeded = true, lastOrganizationAuthenticationFailed = false;
    /** Why the last turn failed, from structured signals only (Saycode specs/channel-turn-failure-reasons — R8). */
    const turnFailureReasons = createClaudeTurnFailureReasons();
    let lastTurnFailure: SessionTurnFailure | undefined;
    /**
     * Saycode specs/org-auth-failure-account-switch — the switch after an organization authentication failure runs by
     * itself; aborted when the member took another account now or asked to retry a first turn, so the waiting provider
     * ends and the next one continues.
     */
    let organizationRecoveryWake = new AbortController();
    /** The drain reads it: after its interrupt Claude Code exits 1, which only an interrupted turn explains. */
    let lastResultInterrupted = false;
    /** The dispatched turn already succeeded: a provider exit after that leaves no refused input to continue. */
    let dispatchedTurnAnswered = false;
    /*
     * Saycode specs/claude-transient-retry — a turn a temporary API failure ended before it produced
     * anything is asked again after a short wait, unless the user acts first. Survives provider
     * restarts: a checkpoint-protected session ends its provider at every turn.
     */
    const transientRetry = createClaudeTransientRetry<{ mode: EnhancedMode; hash: string | null }>({
        delaysMs: CLAUDE_TRANSIENT_RETRY_DELAYS_MS,
        onState: (state) => {
            // A scheduled run's failed turn is not final while its retry waits (specs/_archive/automation-result-delivery).
            session.client.setTransientRetryPending(state !== null);
            session.client.updateAgentState((current) => ({ ...current, transientRetry: state }));
        },
    });
    /** Whether the last turn was a slash command: a note in its place would not re-run it. */
    let lastTurnCommand = false;
    const isCommandText = (content: unknown) => typeof content === 'string' && isPromptCommand(content);
    /** Whether the last turn was `/compact`: the SDK answers it with no message that opens a turn. */
    let lastTurnCompact = false;
    let ongoingToolCalls = new Map<string, { parentToolCallId: string | null }>();
    let notifiedQuestionToolCalls = new Set<string>();

    /*
     * Saycode specs/claude-setup-token-account-selection — a session bound to an organization
     * setup-token account moves off it once the provider reports it used up. The token is read when
     * a provider process starts, so a switch restarts the provider on the same conversation.
     * An unbound shared-PC session moves the same way, within the PC's own assignment
     * (Saycode specs/shared-pc-session-account-continuation).
     */
    const runningAuthority = () => process.env[SETUP_TOKEN_BINDING_ENV] ?? sharedMachineSetupTokenAuthority(process.env);
    const initialPersonalAuthority = (() => { try { return readSetupTokenResumeSelection({ [SETUP_TOKEN_BINDING_ENV]: process.env[SETUP_TOKEN_BINDING_ENV]! })?.binding } catch { return undefined } })();
    let personalFallback = initialPersonalAuthority && !isMachineSetupTokenBinding(initialPersonalAuthority) && !session.managedRun && !session.exitAfterFirstTurn ? createPersonalClaudeFallback({
        env: process.env, now: Date.now, binding: () => process.env[SETUP_TOKEN_BINDING_ENV], busy: () => session.thinking || lastTurnChannel,
        availability: (binding, consent, failure) => requestSetupTokenAvailability(session.client.sessionId, binding, consent, failure),
        commitManual: async (binding, consent) => { const result = await requestSetupTokenAvailability(session.client.sessionId, binding, consent); if (!result.consentApproved) throw new PersonalClaudeRecheckRequired(); },
        personal: readPersonalClaudeCredential, initialManual: process.env[MANUAL_PERSONAL_ENV],
        rebind: (binding, failure) => returnFromPersonalClaude(session.client.sessionId, binding, failure),
        notify: message => session.client.sendSessionEvent({ type: 'message', message }),
    }) : null;
    /** The account this launcher started on: personal use takes it out of the environment. */
    const startingAuthority = runningAuthority();
    await personalFallback?.initialize();
    /** What the member's latest message said about this PC's own Claude login. */
    let personalClaude: EnhancedMode['personalClaude'];
    /** The latest input is a message of the member's own: only that takes the conversation from the organization to this PC's own login. */
    let ownMessage = false;
    /** The account the conversation left: what ran on it still reports there how it ended. */
    let leftAuthority: string | undefined;
    let leaving: Promise<'left' | 'blocked' | null> | null = null;
    /**
     * Saycode specs/org-revoked-personal-continuation — no organization account is left for this PC, so the conversation goes on
     * with what a new one here gets. The daemon decides and records it; until it does (null) nothing changes. Only ever asked
     * between turns, and by callers that then end this provider (`leftOrganization`).
     */
    const leaveOrganization = (): Promise<'left' | 'blocked' | null> => leaving ??= (async () => {
        if (organizationLeft.has(session.client)) return 'left' as const;
        const authority = runningAuthority() ?? startingAuthority;
        if (!authority || session.managedRun || !ownMessage) return null;
        const consented = !!personalFallback?.identity();
        const released = await requestSetupTokenRelease(session.client.sessionId, authority, personalClaude === 'blocked' && !consented)
            .catch(() => ({ ok: false as const, reason: 'REQUEST_FAILED' }));
        if (!released.ok) {
            logger.debug(`[remote]: conversation keeps its organization account: ${released.reason}`);
            return released.reason === 'PERSONAL_BLOCKED' ? 'blocked' as const : null;
        }
        if (setupTokenSwitching?.hasAccountRefusal() && !lastResultSucceeded && !lastTurnChannel) continuation = lastTurnMode;
        setupTokenSwitching?.dispose();
        // Puts back the environment it replaced, so it goes before the environment is changed.
        personalFallback?.cancel();
        if (personalFallback) session.client.setPersonalClaudeFallback(undefined);
        setupTokenSwitching = personalFallback = null;
        for (const key of [...AUTH_KEYS, 'HAPPY_AI_AUTH_SETUP_TOKEN_LEGACY_SHARED', SETUP_TOKEN_SHARED_ACCOUNT_ENV]) delete process.env[key];
        Object.assign(process.env, released.environment);
        leftAuthority = authority;
        organizationLeft.set(session.client, { consented, untold: false });
        session.client.setClaudeRuntimeAccount(undefined);
        session.client.updateMetadata(metadata => ({ ...metadata, setupTokenRotation: undefined }));
        tellUnassigned();
        wakeOrganizationRecovery();
        return 'left' as const;
    })().finally(() => { leaving = null; });
    const tellUnassigned = () => session.client.sendSessionEvent({ type: 'message', message: UNASSIGNED_NOTICE, setupTokenRotation: { version: 1, state: 'unassigned' } });
    /**
     * The personal login the provider holds a copy of. 'refused': Claude refused that copy and the turn boundary has not looked yet.
     * 'renewed': the refused turn already went on once by itself; not again until an answer came through.
     */
    let personalLogin: 'usable' | 'refused' | 'renewed' = 'usable';
    /** Stop means stop: neither a login being read nor a continuation waiting for its provider may run the refused turn again. */
    const forgetRefusedTurn = () => { personalLogin = 'usable'; continuation = null; };
    const notePersonalLoginRefused = () => {
        if (personalFallback?.identity() && !providerStale() && personalLogin === 'usable') personalLogin = 'refused';
    };
    let personalRenewal: Promise<boolean> | null = null;
    /**
     * A new message checks the personal login before it runs, but an answered question or long work does not, and a login renewed
     * elsewhere meanwhile revokes the provider's copy. The same check runs here; only when it brought another credential does the
     * refused turn go on. Shared: a provider that ends meanwhile leaves the check to the next one's boundary as well.
     */
    const renewPersonalLogin = (): Promise<boolean> => personalRenewal ??= (async () => {
        const fallback = personalFallback;
        if (!fallback || personalLogin !== 'refused') return false;
        const generation = fallback.generation(), answered = dispatchedTurnAnswered;
        await fallback.beforeUserTurn().catch(() => logger.debug('[remote]: personal Claude login could not be checked after it was refused'));
        // Stopped by the member meanwhile.
        if (personalLogin !== 'refused') return false;
        // An answered turn leaves nothing to go on with, e.g. when only its background agent was refused.
        const renewed = fallback.generation() !== generation && !answered;
        personalLogin = renewed ? 'renewed' : 'usable';
        if (renewed) continuation = lastTurnMode;
        return renewed;
    })().finally(() => { personalRenewal = null; });
    const recheckPersonalInput = async (message: { channelRequestId?: string; mode: EnhancedMode } | null) => {
        if (!message) return;
        ownMessage = message.channelRequestId === undefined && message.mode.personalClaude !== undefined;
        if (ownMessage) personalClaude = message.mode.personalClaude;
        try {
            // One check at a time: a second one is refused, and this message with it.
            await personalRenewal;
            await personalFallback?.beforeUserTurn();
            if (message.channelRequestId && personalFallback?.identity()) throw new PersonalClaudeRecheckRequired();
        } catch (error) {
            if (!(error instanceof PersonalClaudeRecheckRequired)) throw error;
            const left = await leaveOrganization();
            if (left === 'left') return;
            launchFailure = left === 'blocked' ? PERSONAL_CLAUDE_BLOCKED_NOTICE : PERSONAL_RECHECK_NOTICE;
            // Bind the refusal in order, after the previous turn's queued terminal.
            messageQueue.enqueue(pendingRequestItem(message.channelRequestId ?? null));
            if (message.channelRequestId) messageQueue.enqueue(finalAnswerItem(launchFailure));
            throw left === 'blocked' ? new Error(PERSONAL_CLAUDE_BLOCKED) : error;
        }
    };
    session.client.rpcHandlerManager.registerHandler('personal-claude-fallback', async (params: { action?: unknown; accountRef?: unknown; nonce?: unknown; consentProof?: unknown; personal?: unknown; managedAccountId?: unknown; excludeManagedAccountIds?: unknown }) => {
        if (!personalFallback) return { version: 1, supported: false };
        if (params.action === 'prepare-manual') {
            if (typeof params.accountRef !== 'string' || !/^[a-f0-9]{64}$/.test(params.accountRef)) throw new Error('CLAUDE_PERSONAL_SELECTION_INVALID');
            return { version: 1, supported: true, offer: await personalFallback.status(params.accountRef) };
        }
        if (params.action === 'restore-organization') {
            const restored = await personalFallback.restoreOrganization();
            // Control requests must not reach an old SDK process that still holds the personal token.
            const deadline = Date.now() + 10_000;
            while (restored && providerStale() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
            return { version: 1, supported: true, restored: restored && !providerStale() };
        }
        if (params.action === 'accept') {
            if (typeof params.accountRef !== 'string' || typeof params.nonce !== 'string' || typeof params.consentProof !== 'string') throw new Error('CLAUDE_PERSONAL_CONSENT_REQUIRED');
            const continueRefusal = setupTokenSwitching?.hasAccountRefusal() || lastOrganizationAuthenticationFailed;
            await personalFallback.accept(params.accountRef, params.nonce, params.consentProof);
            setupTokenSwitching?.cancelForStop();
            // Explicit consent continues the refused quota/authentication turn once, never a successful/channel turn.
            if (!lastResultSucceeded && !lastTurnChannel && continueRefusal) continuation = lastTurnMode;
            return { version: 1, supported: true, accepted: true };
        }
        if (params.action === 'switch-organization') {
            if (!organizationSwitchOffered()) return { version: 1, supported: true, switched: false, reason: 'UNAVAILABLE' };
            const continueRefusal = !lastResultSucceeded && !lastTurnChannel;
            const result = await setupTokenSwitching!.switchNow();
            // No organization account was left to take, and the conversation went on without one.
            if (organizationLeft.has(session.client)) return { version: 1, supported: true, switched: true };
            if (!result.switched) return { version: 1, supported: true, switched: false, reason: result.reason };
            if (continueRefusal) continuation = lastTurnMode;
            clearAuthenticationFailure();
            wakeOrganizationRecovery();
            return { version: 1, supported: true, switched: true };
        }
        // Saycode specs/usage-org-account-current-chat — the member picked an organization account for this conversation.
        if (params.action === 'select-organization') {
            const accountId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
            const exclude = params.excludeManagedAccountIds ?? [];
            if (!accountId(params.managedAccountId) || !Array.isArray(exclude) || exclude.length > 50 || !exclude.every(accountId)) throw new Error('CLAUDE_ORGANIZATION_SELECTION_INVALID');
            if (!setupTokenSwitching) return { version: 1, supported: true, switched: false, reason: 'UNAVAILABLE' };
            const continueRefusal = !session.thinking && !lastResultSucceeded && !lastTurnChannel && (setupTokenSwitching.hasAccountRefusal() || lastOrganizationAuthenticationFailed);
            const result = await setupTokenSwitching.switchTo(params.managedAccountId, exclude);
            if (!result.switched) return { version: 1, supported: true, switched: false, reason: result.reason };
            if (continueRefusal) continuation = lastTurnMode;
            clearAuthenticationFailure();
            chosenAccountPending = true;
            // A waiting provider ends now and a running one at its turn's end (`nextMessage` sees it stale); either way
            // the conversation names the chosen account as it ends, and the next message starts one on it.
            wakeOrganizationRecovery();
            return { version: 1, supported: true, switched: true };
        }
        if (params.action === 'retry') {
            if (!authenticationRefused() || !lastTurnMode || pending || session.queue.size() !== 0 || session.queue.isClosed()) return { version: 1, supported: true, retried: false };
            // No native transcript yet: send the actual request again, with its attachments and authority.
            if (!session.sessionId && lastCommittedBatch) {
                pending = { ...lastCommittedBatch, mode: lastTurnMode, continuation: session.client.inputEvidence?.takeContinuation() };
                wakeOrganizationRecovery();
            } else {
                session.queue.unshiftIsolated(AUTHENTICATION_RETRY_PROMPT, withoutTurnOnlyBlocks(lastTurnMode), undefined, session.turnAttendance?.continuationInput(), {
                    ref: { kind: 'unidentified', runtimeInputId: randomUUID() },
                    continuation: session.client.inputEvidence?.takeContinuation(),
                });
            }
            clearAuthenticationFailure();
            return { version: 1, supported: true, retried: true };
        }
        if (params.action !== 'status') throw new Error('CLAUDE_PERSONAL_FALLBACK_INVALID_ACTION');
        // Another organization account first: it spends no personal quota. `personal: false` — this PC does not allow one.
        if (organizationSwitchOffered()) return { version: 1, supported: true, offer: { state: 'organization-offer' } };
        // The automatic switch has not answered yet: nothing to offer until it does.
        if (organizationSwitchPending()) return { version: 1, supported: true, offer: null };
        const offer = params.personal === false ? null : await personalFallback.status();
        return { version: 1, supported: true, offer: offer ?? (authenticationRefused() ? { state: 'none' } : null) };
    });
    /** The last turn failed organization authentication and nothing has run since. */
    const authenticationRefused = () => lastOrganizationAuthenticationFailed && !lastResultSucceeded && !lastTurnChannel
        && !session.thinking && !personalFallback?.identity();
    /** Taken up by the member: the offer must not reappear while the next provider starts. A new failure sets it again. */
    const clearAuthenticationFailure = () => { lastOrganizationAuthenticationFailed = false; personalFallback?.noteOrganizationAuthentication(false); };
    /** The automatic switch after the failure is still running: it answers before the member is offered anything. */
    const organizationSwitchPending = () => authenticationRefused() && !!setupTokenSwitching?.canSwitch() && setupTokenSwitching.lastFailure() === null;
    /**
     * The automatic switch could not bind yet another account may: the member can ask again now. None left, or a binding
     * that cannot rotate, falls through to the personal offer or none.
     */
    const organizationSwitchOffered = () => authenticationRefused() && !!setupTokenSwitching?.canSwitch()
        && setupTokenSwitching.lastFailureMayPass();
    /** The member's chosen account waits for the provider that holds the old token to end (Saycode specs/usage-org-account-current-chat). */
    let chosenAccountPending = false;
    /** That provider ends: the conversation runs on the chosen account from now on, so it is named before the next message. */
    const reportMovedAccount = () => {
        if (!chosenAccountPending || !providerStale() || personalFallback?.identity()) return;
        chosenAccountPending = false;
        session.client.setClaudeRuntimeAccount(process.env[SETUP_TOKEN_BINDING_ENV]);
    };
    const wakeOrganizationRecovery = () => { organizationRecoveryWake.abort(); organizationRecoveryWake = new AbortController(); };
    let providerCredentialGeneration = 0;
    let setupTokenSwitching: ReturnType<typeof createSetupTokenAccountSwitching> | null = (runningAuthority() || initialPersonalAuthority) ? createSetupTokenAccountSwitching({
        sessionId: () => session.client.sessionId ?? null,
        binding: () => personalFallback?.identity() ? undefined : providerBinding ?? runningAuthority(),
        report: reportSetupTokenUsage,
        rebind: requestSetupTokenRebind,
        applyEnvironment: (environment) => { for (const [key, value] of Object.entries(environment)) process.env[key] = value; },
        organizationGone: async () => {
            const left = await leaveOrganization();
            // A message that is only starting reports this as its own failure; a refused turn has nobody else to say it.
            if (left === 'blocked' && setupTokenSwitching?.hasAccountRefusal()) session.client.sendSessionEvent({ type: 'message', message: PERSONAL_CLAUDE_BLOCKED_NOTICE, isError: true });
            return left !== null;
        },
        notify: (message) => session.client.sendSessionEvent({ type: 'message', message }),
        notifyState: (message, state) => {
            if (state === 'retry-expired') session.client.inputEvidence?.cancelContinuation('cancelled');
            session.client.sendSessionEvent({ type: 'message', message, setupTokenRotation: { version: 1, state } });
        },
    }) : null;
    // Saycode specs/managed-account-session-continuation — said once per move, not again when this process relaunches.
    if (process.env[SETUP_TOKEN_RESUME_REBOUND_ENV] === '1') {
        session.client.sendSessionEvent({ type: 'message', message: RESUME_REBOUND_NOTICE, setupTokenRotation: { version: 1, state: 'resume-rebound' } });
    }
    if (process.env[SETUP_TOKEN_RESUME_REBOUND_ENV] === 'unassigned') organizationLeft.set(session.client, { consented: false, untold: true });
    delete process.env[SETUP_TOKEN_RESUME_REBOUND_ENV];
    /** Whether this generation's provider process has started (its `system/init` arrived). */
    let providerRunning = false;
    /** The provider runs a turn, sent or opened by itself (e.g. a background report), that has no result yet. */
    let providerTurnOpen = false;
    /** The mode the last turn ran with, across provider restarts — the continuation of a refused turn reuses it. */
    let lastTurnMode: EnhancedMode | null = null;
    /** The setup-token binding (or shared-PC account) the running provider started with; usage is booked to it, not to a later switch. */
    let providerBinding: string | undefined;
    let providerActivityBinding: string | undefined;
    /** An unbound shared-PC provider's account authority, which asks to start turns but reports no activity. */
    let providerSharedStartAuthority: string | undefined;
    const activityReporter = createSetupTokenActivityReporter({
        sessionId: () => session.client.sessionId,
        binding: () => providerActivityBinding,
        report: reportSetupTokenActivity,
        warn: () => logger.debug('[setup-token-load] Activity report unavailable; load is unobserved'),
    });
    /** Whether the last turn answered a channel request; its lifecycle cannot authorize a second execution. */
    let lastTurnChannel = false;
    /** A refused turn to continue as the first turn of the next provider (set by a switch). */
    let continuation: EnhancedMode | null = null;
    /** A request the organization account check held back from Claude; the continuation sends it, not a note. */
    let heldRequest: CollectedBatch<EnhancedMode> | null = null;
    /** The one automatic resend of a held request is spent until a provider starts. */
    let heldRequestRetried = false;
    // aplus-dev-studio-desktop specs/org-integration-control R15 — told once, again only when what is turned off changes.
    let noticedIntegrationBlock = '';
    function enqueueAccountContinuation(mode: EnhancedMode) {
        if (mode.setupTokenCapacityActor) mode = { ...mode, setupTokenCapacityRetry: true };
        // No native transcript exists yet, or the request never reached it: retain the actual request, attachments and authority.
        const request = heldRequest ?? (!session.sessionId ? lastCommittedBatch : null);
        heldRequest = null;
        if (request) {
            pending = { ...request, mode, continuation: session.client.inputEvidence?.takeContinuation() };
            return;
        }
        session.queue.unshiftIsolated(personalLogin === 'renewed' && personalFallback?.identity() ? PERSONAL_RENEWED_CONTINUE_PROMPT : CONTINUE_PROMPT, withoutTurnOnlyBlocks(mode), undefined, session.turnAttendance?.continuationInput(), {
            ref: { kind: 'unidentified', runtimeInputId: randomUUID() },
            continuation: session.client.inputEvidence?.takeContinuation(),
        });
    }

    /** The provider runs on a binding the session has since switched away from. */
    const providerStale = () => providerRunning && (providerCredentialGeneration !== (personalFallback?.generation() ?? 0) || providerBinding !== undefined && providerBinding !== runningAuthority());

    let capacityWork: Promise<void> = Promise.resolve();
    const admissionNotices = {
        'daemon-updating': '이 PC의 작업 실행기가 업데이트를 마칠 때까지 기다립니다(최대 30분). 입력과 첨부는 유지되며, 취소할 수 있습니다.',
        'capacity': '조직 AI 계정이 모두 사용 중입니다. 계정당 최대 4명까지 사용할 수 있어 자리가 생길 때까지 기다립니다. 입력과 첨부는 유지되며, 취소할 수 있습니다.',
        'transition': '조직 AI 계정의 사용 정책을 전환하고 있어요. 전환이 끝나면 자동으로 시작해요.',
        'account': '조직 Claude 계정으로 지금 실행할 수 없어 기다리고 있습니다. 사용 가능한 계정이 생기면 자동으로 시작합니다.',
        'start-budget': '조직 Claude 계정의 실행 횟수 한도에 도달했어요. 실행할 수 있을 때 자동으로 시작해요.',
    };
    let admissionNoticeActive = false;
    function showAdmission(reason: keyof typeof admissionNotices) {
        admissionNoticeActive = true;
        session.client.sendSessionEvent({ type: 'message', message: admissionNotices[reason], setupTokenAdmission: reason });
    }
    const capacity = createSetupTokenCapacityRuntime({
        directory: join(configuration.happyHomeDir, 'setup-token-capacity', session.client.sessionId),
        request: (operation, actor, runtimeId, extra, signal) => {
            const binding = runningAuthority() ?? leftAuthority;
            if (!binding) throw new Error('CAPACITY_BINDING_MISSING');
            return requestSetupTokenCapacity(session.client.sessionId, binding, operation, actor, runtimeId, extra, signal);
        },
        move: async () => !!await setupTokenSwitching?.switchForStartBudget(),
        notify: showAdmission,
        // aplus-dev-studio specs/setup-token-turn-admission: one round trip while the policy is off; otherwise the flow below.
        turn: { moveFromExhausted: async () => !!await setupTokenSwitching?.switchForExhaustedStart() },
    });
    const queueCapacity = (action: () => Promise<void>) => {
        capacityWork = capacityWork.then(action).catch(error => {
            logger.warn(`[setup-token-capacity] ${error instanceof Error ? error.message : 'lifecycle unavailable'}`);
        });
    };
    // Ambient login metadata is only a restart signal, never evidence of billing or authority.
    // Scoped/managed providers own their credentials and must not follow the PC login.
    const readAmbientAccount = () => session.managedRun || session.scopeProcessSandbox || setupTokenSwitching
        ? Promise.resolve(null)
        : readLiveOauthAccount({ env: process.env, homeDir: homedir(), readFile: path => readFile(path, 'utf8') });

    let backgroundTasks: NonNullable<Metadata['claudeBackgroundTasks']> | undefined;
    /** Every task the running provider's last level signal named, ambient ones included: any of them keeps it running. */
    let liveBackgroundTaskIds: string[] = [];
    const backgroundTaskDetails = createClaudeBackgroundTaskDetails();
    function publishBackgroundTasks(next: NonNullable<Metadata['claudeBackgroundTasks']>) {
        backgroundTasks = next;
        session.client.updateMetadata(current => ({ ...current, claudeBackgroundTasks: next }));
    }

    function onMessage(message: SDKMessage) {
        if (message.type === 'system' && message.subtype === 'task_notification') void session.client.reconcileClaudeTranscriptUsage?.();
        if (process.env.HAPPY_CLAUDE_OWNER_IDENTITY && isClaudeAuthenticationFailure(message)) {
            session.client.sendSessionEvent({ type: 'message', message: 'Claude error: [CLAUDE_OWNER_REFRESH_REQUIRED] Check the source PC.', isError: true });
            // Keep the provider lifecycle event, but suppress local-login recovery for an owner-managed account.
            const notice = 'Claude error: [CLAUDE_OWNER_REFRESH_REQUIRED] Check the source PC.';
            if (message.type === 'result' && message.subtype === 'success') message = { ...message, result: notice };
            else if (message.type === 'result') message = { ...message, errors: [notice] };
            else if (message.type === 'assistant') message = { ...message, message: { ...message.message,
                content: message.message.content.map(block => block.type === 'text' ? { ...block, text: notice } : block) } };
        }
        if (!process.env.HAPPY_CLAUDE_OWNER_IDENTITY && isClaudeAuthenticationFailure(message) && !personalFallback?.identity() && !providerStale()) {
            lastOrganizationAuthenticationFailed = true; personalFallback?.noteOrganizationAuthentication(true);
            setupTokenSwitching?.onAuthenticationFailure(isClaudeRevokedTokenFailure(message));
        }
        if (isClaudeAuthenticationFailure(message)) notePersonalLoginRefused();
        sideQuestion.noteMainMessage(message);
        transientRetry.observe(message);
        turnFailureReasons.observe(message);
        const refusalFallback = modelRefusalFallbackNotice(message);
        if (refusalFallback) session.client.sendSessionEvent({ type: 'message', message: refusalFallback });
        // A provider still on the account the session switched away from (e.g. the member's choice mid-turn) speaks for
        // that account: its quota must not move the session off the one it now runs on.
        if (!personalFallback?.identity() && !providerStale() && (message as { type?: unknown }).type === 'rate_limit_event') {
            setupTokenSwitching?.onRateLimitEvent((message as { rate_limit_info?: unknown }).rate_limit_info);
        }
        if (message.type === 'system' && message.subtype === 'init') {
            providerRunning = true;
            providerTurnOpen = true;
            heldRequest = null;
            heldRequestRetried = false;
            if (!providerStale()) chosenAccountPending = false;
            // `providerBinding` stays what this process was started with (set at launch): `init` opens every turn, and a
            // switch since then has not reached this process's token.
            providerCredentialGeneration = personalFallback?.generation() ?? 0;
            if (personalFallback && initialPersonalAuthority) session.client.setPersonalClaudeFallback({ companyId: initialPersonalAuthority.companyId,
                machineId: initialPersonalAuthority.machineId, generation: personalFallback.generation(), personal: personalFallback.identity() });
            session.client.setClaudeRuntimeAccount(personalFallback?.identity() ? process.env[SETUP_TOKEN_BINDING_ENV] : providerActivityBinding);
            // The level signal is per provider process and comes only when its set
            // changes, but `init` opens every turn: a list naming live work is kept,
            // or that work would vanish until it ends (`finally` drops it with the
            // process). Until its first full snapshot, older CLIs still use this
            // generation's transcript.
            if (!backgroundTasks?.tasks?.length) publishBackgroundTasks({ startedAt: Date.now(), available: true, tasks: null });
        }
        if (message.type === 'system' && message.subtype === 'background_tasks_changed') {
            liveBackgroundTaskIds = message.tasks.map(task => task.task_id);
            publishBackgroundTasks({
                startedAt: backgroundTasks?.startedAt ?? Date.now(),
                available: true,
                // REPLACE, including empty: edge bookends can arrive out of
                // order and must never resurrect a task removed by this list.
                tasks: backgroundTaskDetails.list(message.tasks.filter(task => !task.ambient)),
            });
            if (!message.tasks.some(task => !task.ambient) && ongoingToolCalls.size === 0) queueCapacity(() => capacity.idle());
            return;
        }
        // The command of a task already listed (its `task_started` usually follows the list).
        const commandKnown = backgroundTaskDetails.observe(message);
        if (commandKnown && backgroundTasks?.tasks?.some(task => task.taskId === commandKnown && !task.command)) {
            publishBackgroundTasks({ ...backgroundTasks, tasks: backgroundTaskDetails.withCommands(backgroundTasks.tasks) });
        }


        // Write to message log
        formatClaudeMessageForInk(message, messageBuffer);

        // 턴 종료 result 는 transcript 로 가지 않는다 — 사용량 보정만 세션에 넘긴다
        // (Z.AI 호환 경로의 assistant usage 0 문제, src/usage/claudeTurnUsage.ts).
        if (message.type === 'result') {
            const backgroundActive = !!backgroundTasks?.tasks?.length || ongoingToolCalls.size > 0;
            queueCapacity(() => capacity.result(message, backgroundActive));
            session.client.applyClaudeTurnResult(
                message as unknown as { uuid?: unknown; usage?: unknown; modelUsage?: unknown },
                aiAuthObservation?.current(),
            );
            if (contextUsageRequest) messageQueue.enqueue(contextUsageBreakdownRequestItem(contextUsageRequest));
            /*
             * The SDK's own final answer (Saycode specs/desktop-messenger-channels — R14).
             *
             * `result` on a successful result message is the text Claude finished with, as the
             * provider reports it — not something inferred from the position of a tool call in
             * the transcript. It is published only when the open turn is answering a channel
             * request, and is still just a candidate: the matching `turn-end` with
             * `status: 'completed'` is what makes it deliverable.
             */
            const result = message as unknown as { subtype?: unknown; is_error?: unknown; result?: unknown };
            lastResultSucceeded = result.subtype === 'success' && result.is_error !== true;
            lastResultInterrupted = result.subtype === 'error_during_execution';
            lastTurnFailure = turnFailureReasons.settle(message);
            dispatchedTurnAnswered = lastResultSucceeded;
            providerTurnOpen = false;
            const notSignedIn = claudeNotSignedInNotice(result);
            if (lastResultSucceeded) { personalLogin = 'usable'; lastOrganizationAuthenticationFailed = false; personalFallback?.noteOrganizationAuthentication(false); }
            if (notSignedIn) session.client.sendSessionEvent({ type: 'message', message: notSignedIn });
            if (isClaudeTokenRefreshFailure(result)) {
                logger.warn(`[claude-auth] OAuth token refresh failed this turn (session process ${process.pid}); a retry may succeed. Concurrent refreshes or a locked keychain are the usual causes.`);
            }
            // Only a successful result carries an answer. A failed one must not leave an earlier
            // candidate standing either — the queue marker with an empty text clears it, and the
            // terminal that follows then reports no answer rather than an old one.
            if (result.subtype === 'success' && result.is_error !== true && typeof result.result === 'string') {
                messageQueue.enqueue(finalAnswerItem(result.result));
            }
            // Every turn gets a verdict, `missing` included; presence of a valid value decides it,
            // never `subtype` alone (an unsatisfiable schema ends `success` with no value).
            if (judgeTurnStructuredOutput) {
                messageQueue.enqueue(structuredOutputItem(judgeTurnStructuredOutput(result as StructuredOutputResult)));
            }
        }

        // Track active tool calls
        if (message.type === 'assistant') {
            let umessage = message as SDKAssistantMessage;
            if (umessage.message.content && Array.isArray(umessage.message.content)) {
                for (let c of umessage.message.content) {
                    if (c.type === 'tool_use') {
                        logger.debug('[remote]: detected tool use ' + c.id! + ' parent: ' + umessage.parent_tool_use_id);
                        ongoingToolCalls.set(c.id!, { parentToolCallId: umessage.parent_tool_use_id ?? null });
                    }
                }
            }
        }

        // Notify once when Claude asks the user a native clarifying question
        for (const toolCallId of getAskUserQuestionToolCallIds(message)) {
            if (notifiedQuestionToolCalls.has(toolCallId)) {
                continue;
            }
            notifiedQuestionToolCalls.add(toolCallId);
            // A managed run holds a scoped runner grant: there is no account
            // behind it, and `push()` refuses it — correctly, and that refusal
            // stays. This is an ordinary progress notification, so on a managed
            // run there is simply nobody to tell.
            if (!session.managedRun) session.api.push().sendSessionNotification({
                kind: 'question',
                metadata: session.client.getMetadata(),
                data: {
                    sessionId: session.client.sessionId,
                    tool: 'AskUserQuestion',
                    toolCallId,
                    type: 'question_request',
                    provider: 'claude',
                }
            });
        }

        if (message.type === 'user') {
            let umessage = message as SDKUserMessage;
            if (umessage.message.content && Array.isArray(umessage.message.content)) {
                for (let c of umessage.message.content) {
                    if (c.type === 'tool_result' && c.tool_use_id) {
                        ongoingToolCalls.delete(c.tool_use_id);

                        // When tool result received, release any delayed messages for this tool call
                        messageQueue.releaseToolCall(c.tool_use_id);
                    }
                }
            }
        }

        const contextUsageSignal = contextUsageSignalItem(message);
        if (contextUsageSignal) messageQueue.enqueue(contextUsageSignal);

        // Convert SDK message to log format and send to client
        const logMessage = sdkToLogConverter.convert(message);
        if (logMessage) {
            const observedAiAuth = aiAuthObservation?.current();
            if (observedAiAuth) observedAiAuthByLogMessage.set(logMessage, observedAiAuth);
            // Add permissions field to tool result content
            if (logMessage.type === 'user' && logMessage.message?.content) {
                const content = Array.isArray(logMessage.message.content)
                    ? logMessage.message.content
                    : [];

                // Modify the content array to add permissions to each tool_result
                for (let i = 0; i < content.length; i++) {
                    const c = content[i];
                    if (c.type === 'tool_result' && c.tool_use_id) {
                        const responses = permissionHandler.getResponses();
                        const response = responses.get(c.tool_use_id);

                        if (response) {
                            const permissions: PermissionsField = {
                                date: response.receivedAt || Date.now(),
                                result: response.approved ? 'approved' : 'denied'
                            };

                            // Add optional fields if they exist
                            if (response.mode) {
                                permissions.mode = response.mode;
                            }

                            if (response.allowTools && response.allowTools.length > 0) {
                                permissions.allowedTools = response.allowTools;
                            }

                            // Add permissions directly to the tool_result content object
                            content[i] = {
                                ...c,
                                permissions
                            };
                        }
                    }
                }
            }

            // Queue message with optional delay for tool calls
            if (logMessage.type === 'assistant' && message.type === 'assistant') {
                const assistantMsg = message as SDKAssistantMessage;
                const toolCallIds: string[] = [];

                if (assistantMsg.message.content && Array.isArray(assistantMsg.message.content)) {
                    for (const block of assistantMsg.message.content) {
                        if (block.type === 'tool_use' && block.id) {
                            toolCallIds.push(block.id);
                        }
                    }
                }

                if (toolCallIds.length > 0) {
                    // Check if this is a sidechain tool call (has parent_tool_use_id)
                    const isSidechain = assistantMsg.parent_tool_use_id !== undefined;

                    if (!isSidechain) {
                        // Top-level tool call - queue with delay
                        messageQueue.enqueue(logMessage, {
                            delay: 250,
                            toolCallIds
                        });
                        return; // Don't queue again below
                    }
                }
            }

            // Queue all other messages immediately (no delay)
            messageQueue.enqueue(logMessage);
        }

        // Insert a fake message to start the sidechain
        if (message.type === 'assistant') {
            let umessage = message as SDKAssistantMessage;
            if (umessage.message.content && Array.isArray(umessage.message.content)) {
                for (let c of umessage.message.content) {
                    if (c.type === 'tool_use' && c.name === 'Task' && c.input && typeof (c.input as any).prompt === 'string') {
                        const logMessage2 = sdkToLogConverter.convertSidechainUserMessage(c.id!, (c.input as any).prompt);
                        if (logMessage2) {
                            messageQueue.enqueue(logMessage2);
                        }
                    }
                }
            }
        }
    }

    // Declared outside the `try` because the stop verdict is reported from
    // its `finally`, once the loop is really over.
    let gracefulStop: ManagedGracefulStop | null = null;
    try {

        /*
         * Queue time ends when a generation takes the batch. A batch held back
         * behind a provider restart is taken by the next generation, so it is
         * measured there — its restart cost belongs to its record.
         */
        const toTurnLatency = (batch: { inputCount: number; latencyTraces: QueueLatencyTrace[] }): ClaudeTurnLatencyInput | undefined => (
            batch.latencyTraces.length > 0
                ? {
                    attribution: batch.inputCount === 1 ? 'exclusive' : 'coalesced',
                    inputCount: batch.inputCount,
                    traces: batch.latencyTraces.map((trace) => ({
                        ...trace,
                        queueMs: Math.max(0, performance.now() - trace.receivedAt),
                    })),
                }
                : undefined
        );

        /**
         * Distinguishes one applied execution from the next, so a replayed or
         * duplicated boundary commits once. It counts *engine applications*, not
         * transport retries — a provider-level retry never re-enters this path.
         */

        /*
         * A managed run can be asked to end its input without being killed.
         *
         * Built here because it needs `pending`, which is what the message
         * loop holds back for the next turn and is invisible to the queue.
         * Only for managed runs: an ordinary session ends when its user says
         * so, and nothing else may end one on its behalf.
         */
        // A Windows standalone launch ends the same way when the daemon drains it (W0-5c).
        const drain = session.standaloneDrain;
        gracefulStop = session.managedRun || drain
            ? createManagedGracefulStop({
                queueSize: () => session.queue.size(),
                hasPending: () => pending !== null,
                // Wakes the `nextMessage()` that is waiting for input. The
                // queue is empty and nothing is pending, so this resolves the
                // waiter with `false` rather than delivering anything.
                wake: () => { session.queue.close(); },
            })
            : null;
        // Reachable from the control channel, which was read long before this
        // loop existed. A stop asked for in between is applied here.
        if (session.managedRun) registerManagedGracefulStop(gracefulStop);
        drain?.attachLauncher({
            requestEndInput: () => { gracefulStop?.request(); },
            cancelPendingPermissions: () => { permissionHandler.reset('Session is shutting down', 'shutdown'); },
            generation: () => startedGeneration()?.observer ?? null,
            hasHeldBackInput: () => pending !== null,
            lastResultInterrupted: () => lastResultInterrupted,
        });
        // A dispatched turn has no result yet: an earlier turn's interrupt must not answer for it.
        /**
         * A warm app session's spawn-fixed start (specs/agent-app-session-prewarm P1-3), until its one turn is handed
         * to a provider. A generation that ends before then (a held-back message) starts warm again.
         */
        let warmStart = session.appWarm ?? null;
        const dispatchTurn = () => { lastResultInterrupted = false; dispatchedTurnAnswered = false; providerTurnOpen = true; transientRetry.turnStarted(); turnFailureReasons.turnStarted(); lastTurnFailure = undefined; drain?.dispatched(); warmStart = null; };

        // Track session ID to detect when it actually changes
        // This prevents context loss when mode changes (permission mode, model, etc.)
        // without starting a new session. Only reset parent chain when session ID
        // actually changes (e.g., new session started or /clear command used).
        // See: https://github.com/anthropics/happy-cli/issues/143
        let previousSessionId: string | null = null;
        while (!exitReason) {
            if (process.env.HAPPY_CLAUDE_OWNER_IDENTITY) {
                try {
                    const exported = await runAiCredentialCommand('cswap', ['oauth-owner', 'active'], { maxOutputBytes: 1024 * 1024, timeoutMs: 120_000 });
                    Object.assign(process.env, claudeOwnerEnvironment(exported.stdout, Date.now(), process.env.HAPPY_CLAUDE_OWNER_IDENTITY));
                } catch (error) {
                    // Keep the current bearer: an expired one fails at the provider, which reports the source PC notice.
                    logger.debug('[remote]: owner bearer check failed before launch', error);
                }
            }
            logger.debug('[remote]: launch');
            // Per generation, not per session — see the note at the call.
            /*
             * A generation begins when the SDK actually spawns a process, not
             * when this loop comes round.
             *
             * A turn that returns `not-started` — an idle stop waking
             * `nextMessage`, for instance — launches no query at all. Swapping
             * in a fresh observer there would discard the previous
             * generation's real clean exit and report `provider-exit-unclean`
             * for a provider that had flushed and for a generation that never
             * existed. So both halves move together, and only when something
             * actually starts.
             */
            const proof = generationProofs.begin((onStarted) => (
                session.managedRun || drain || isolatedAutomation || runningAuthority() ? createProviderExitObserver(() => { onStarted(); capacity.providerStarted(); }) : null
            ));
            const sdkExit = proof?.observer ?? null;
            messageBuffer.addMessage('═'.repeat(40), 'status');

            // Only reset parent chain and show "new session" message when session ID actually changes
            const isNewSession = session.sessionId !== previousSessionId;
            if (isNewSession) {
                messageBuffer.addMessage('Starting new Claude session...', 'status');
                permissionHandler.reset(undefined, 'reset'); // Reset permissions before starting new session
                sdkToLogConverter.resetParentChain(); // Reset parent chain for new conversation
                logger.debug(`[remote]: New session detected (previous: ${previousSessionId}, current: ${session.sessionId})`);
            } else {
                messageBuffer.addMessage('Continuing Claude session...', 'status');
                logger.debug(`[remote]: Continuing existing session: ${session.sessionId}`);
            }

            previousSessionId = session.sessionId;
            const controller = new AbortController();
            abortController = controller;
            /** This generation's provider has ended; a wait it left behind must not take a due retry. */
            let providerEnded = false;
            /** A provider turn is running, including one the provider opened itself when its background work reported. */
            let providerTurnRunning = false;
            /** Aborted with `providerEnded`: an input wait this generation left behind frees the queue's single waiter slot. */
            const generationEnded = new AbortController();
            // A wait left over from a previous result can collect input while Claude is running
            // a turn of its own. Only the next result may decide to refuse it or restart.
            const deferUntilResult = async (batch: CollectedBatch<EnhancedMode>): Promise<null> => {
                const surviving = session.queue.revalidateBatch(batch);
                if (surviving?.items) session.queue.queue.unshift(...surviving.items);
                drain?.releaseClaim();
                const ended = AbortSignal.any([controller.signal, generationEnded.signal]);
                if (!ended.aborted) await new Promise(resolve => ended.addEventListener('abort', resolve, { once: true }));
                return null;
            };
            const capacityHeartbeat = setInterval(() => queueCapacity(() => capacity.heartbeat()), 15000);
            capacityHeartbeat.unref();
            const admitTurn = async (message: { channelRequestId?: string; mode?: EnhancedMode } | null) => {
                const binding = personalFallback?.identity() ? undefined : providerActivityBinding ?? providerSharedStartAuthority;
                const departed = organizationLeft.get(session.client);
                // Consent covers what the member does here, not what a messenger asks.
                const blocked = departed && personalClaude === 'blocked' && !(departed.consented && message?.channelRequestId === undefined);
                if (!binding && !blocked) {
                    if (departed?.untold) { departed.untold = false; tellUnassigned(); }
                    return true;
                }
                const shared = binding !== providerActivityBinding;
                const actor = message?.mode?.setupTokenCapacityActor;
                try {
                    if (!binding) throw new Error(PERSONAL_CLAUDE_BLOCKED);
                    const sessionId = session.client.sessionId;
                    if (!sessionId) throw new Error('SETUP_TOKEN_START_SESSION_MISSING');
                    // Background reports go first. Their failures are logged, not held against this turn: admission
                    // below asks the server again, and a held failure blocked every later turn of the process.
                    await capacityWork;
                    let legacyRequestId: string | undefined;
                    if (actor) {
                        if (message?.mode?.setupTokenCapacityRetry) await capacity.retry(actor);
                        const outcome = await capacity.admit(actor, AbortSignal.any([controller.signal, generationEnded.signal]));
                        if (outcome.state === 'moved') return false;
                        if (outcome.state === 'result') {
                            // Restore the saved provider result only; never submit its original input again.
                            messageQueue.enqueue(pendingRequestItem(message?.channelRequestId ?? null));
                            const result = outcome.result as { result?: unknown };
                            if (typeof result?.result === 'string') {
                                await messageQueue.flush();
                                if (message?.channelRequestId) session.client.sendFinalAnswerForChannelTurn(result.result);
                                else session.client.sendSessionEvent({ type: 'message', message: `이전에 완료된 응답을 복구했습니다.\n\n${result.result}` });
                            }
                            controller.abort();
                            return false;
                        }
                        if (outcome.state === 'admitted') return !providerOptionsStale();
                        if (outcome.state === 'off') legacyRequestId = outcome.legacyRequestId;
                    }
                    const admitted = await (shared ? waitForSharedSetupTokenStart : waitForSetupTokenStart)({
                        ...(legacyRequestId ? { requestId: legacyRequestId } : {}),
                        request: (requestId, signal) => requestSetupTokenStart(sessionId, binding, requestId, signal),
                        signal: AbortSignal.any([controller.signal, generationEnded.signal]),
                        notify: showAdmission,
                        // Moved: this provider holds the old token, so the input stays pending for the next one. A due
                        // transient retry (no message) has nothing to keep pending, so it waits on this account.
                        ...(message ? { moveToPreferred: async () => !!await setupTokenSwitching?.switchForStartBudget(), moveFromExhausted: async () => !!await setupTokenSwitching?.switchForExhaustedStart(),
                            moveFromRevoked: async () => {
                                const left = await leaveOrganization();
                                if (left === 'blocked') throw new Error(PERSONAL_CLAUDE_BLOCKED);
                                return left === 'left';
                            } } : {}),
                    });
                    if (admitted && actor && legacyRequestId) await capacity.observe(actor, AbortSignal.any([controller.signal, generationEnded.signal]));
                    return admitted && !providerOptionsStale();
                } catch (error) {
                    const ended = () => controller.signal.aborted || generationEnded.signal.aborted;
                    if (ended()) return false;
                    // Refused, perhaps because no organization account is left. Asked only for an input that certainly never ran, and
                    // not of a daemon that just did not answer.
                    const left = binding && message && !(error instanceof Error && error.message.endsWith('DAEMON_UNREACHABLE'))
                        && (!actor || await capacity.undelivered(actor)) ? await leaveOrganization() : null;
                    if (left === 'left' || ended()) return false;
                    const failure = left === 'blocked' ? new Error(PERSONAL_CLAUDE_BLOCKED) : error;
                    // A later turn's rejection never reaches the launch catch (claudeRemote ends the input), so report it here.
                    launchFailure = describeClaudeLaunchFailure(failure);
                    // Decided when this generation ends, not here: input can still arrive while it tears down.
                    if (isProcessBoundCapacityRefusal(failure)) capacityRestartWanted = true;
                    if (message) {
                        messageQueue.enqueue(pendingRequestItem(message.channelRequestId ?? null));
                        if (message.channelRequestId) messageQueue.enqueue(finalAnswerItem(launchFailure));
                    }
                    throw failure;
                } finally {
                    if (admissionNoticeActive) {
                        admissionNoticeActive = false;
                        session.client.sendSessionEvent({ type: 'message', message: '', setupTokenAdmission: 'clear' });
                    }
                }
            };

            abortFuture = new Future<void>();
            const launchModeHash = (value: EnhancedMode) => value.setupTokenCapacityActor !== undefined
                ? session.queue.modeHasher({ ...value, setupTokenCapacityActor: undefined })
                : session.queue.modeHasher(value);
            let modeHash: string | null = null;
            // The mode this provider started with: what its system prompt was built from.
            let launched: EnhancedMode | null = null;
            let mode: EnhancedMode | null = null;
            const isShellRunning = () => Boolean(backgroundTasks?.available && backgroundTasks.tasks?.some(task => task.kind === 'shell'));
            /** `claudeRemote` can send the changed instructions with this turn: nothing else about it needs a new process. */
            const instructionsTravel = (batch: CollectedBatch<EnhancedMode>) => launched !== null
                && !batch.isolate && !session.managedRun
                // A command must stay the first input token, so nothing can go with it.
                && !isCommandText(batch.message)
                && samePromptSettings(launched, batch.mode)
                && sameToolPolicy(mode, batch.mode);
            // A warm provider starts before its first message: that message is compared with the mode it started
            // on, so one that matches runs on it instead of tearing it down for a new one. A message an earlier
            // generation held back for its different mode is this one's first, so this one starts on its mode.
            // Cast: `pending` is set in callbacks, which the narrowing from its `null` start does not see.
            const warm = warmStart && { ...warmStart, mode: (pending as CollectedBatch<EnhancedMode> | null)?.mode ?? warmStart.mode };
            if (warm) {
                launched = warm.mode;
                modeHash = launchModeHash(warm.mode);
            }
            providerRunning = false;
            providerTurnOpen = false;
            // Capture authority before the first thinking callback, which can precede system/init.
            providerBinding = runningAuthority();
            providerActivityBinding = personalFallback?.identity() ? undefined : process.env[SETUP_TOKEN_BINDING_ENV];
            providerSharedStartAuthority = personalFallback?.identity() || providerActivityBinding ? undefined : sharedMachineSetupTokenAuthority(process.env);
            const optionsCredentialGeneration = personalFallback?.generation() ?? 0;
            const startedOnOrganization = setupTokenSwitching !== null;
            /** The conversation left the organization's accounts since this provider was launched, started or not: only the next one may take input. */
            const leftOrganization = () => startedOnOrganization && !setupTokenSwitching;
            const providerOptionsStale = () => providerStale() || optionsCredentialGeneration !== (personalFallback?.generation() ?? 0) || leftOrganization();
            let credentialRestartClose: ReturnType<typeof setTimeout> | undefined;
            /** This generation was closed to restart on other credentials, not stopped by the member. */
            let closedForNewCredentials = false;
            /** This provider's input was ended for a restart on other credentials. */
            let askedToLeave = false;
            /**
             * Ends this provider's input so the next one starts on other credentials. Claude Code keeps running after
             * its input ends while background work runs, and the message held for the restart would wait for that
             * work, which a dev server never finishes. So the work is stopped first, while the input still carries
             * control requests, and a provider that still does not leave (an unanswered stop) is closed. Without
             * work to stop nothing is closed: the provider leaves after a turn of its own, however long it takes.
             */
            const endForNewCredentials = async (): Promise<null> => {
                askedToLeave = true;
                if (providerEnded || controller.signal.aborted) return null;
                const stop = stopBackgroundTask, taskIds = liveBackgroundTaskIds;
                if (!stop || taskIds.length === 0) return null;
                credentialRestartClose ??= setTimeout(() => {
                    if (providerEnded || controller.signal.aborted) return;
                    logger.debug('[remote]: provider did not leave for its restart on other credentials; closing it');
                    closedForNewCredentials = true;
                    startedGeneration()?.observer.markForced();
                    controller.abort();
                }, CREDENTIAL_RESTART_EXIT_BUDGET_MS);
                credentialRestartClose.unref?.();
                logger.debug(`[remote]: stopping ${taskIds.length} background task(s) to restart on other credentials`);
                session.client.sendSessionEvent({ type: 'message', message: BACKGROUND_WORK_STOPPED_FOR_RESTART_NOTICE });
                await Promise.all(taskIds.map(taskId => stop(taskId).catch(error => logger.debug(`[remote]: background task stop failed: ${error instanceof Error ? error.message : 'unavailable'}`))));
                return null;
            };
            const usageLimitsQuery = (usageLimitsQueries.get(session.client) ?? 0) + 1;
            usageLimitsQueries.set(session.client, usageLimitsQuery);
            let providerOauthAccount: LiveOauthAccount | null = null;
            /** The user stopped this run: its turn closes as cancelled once the run's own output has gone out (see the finally). */
            let stoppedByUser = false;
            try {
                const remoteResult = await claudeRemote({
                    sessionId: session.sessionId,
                    lessonProposalTurn: session.lessonProposalTurn,
                    turnCards: session.turnCards,
                    lessonReviewLifecycle: session.lessonReviewLifecycle,
                    /*
                     * The host and completed-turn history belong to the session.
                     * The shared observation buffer is drained at every turn and
                     * generation boundary; interrupted work is never evidence
                     * for a later successful turn.
                     */
                    ...(session.lessons
                        ? {
                            lessons: {
                                turn: session.lessons.turn,
                                review: session.lessons.review,
                                sessionKind: session.lessons.sessionKind,
                                observations: lessonObservations,
                                /*
                                 * The authoritative Happy session id, not the
                                 * Claude provider one — that is null here on a
                                 * fresh session, and a placeholder would
                                 * attribute traces to an identity nobody can
                                 * resolve.
                                 */
                                sessionId: session.client.sessionId ?? null,
                            },
                        }
                        : {}),
                    path: session.path,
                    managedSettingsLockdown: session.managedSettingsLockdown,
                    personalClaudeAuth: personalFallback?.identity() ? { oauthToken: process.env.CLAUDE_CODE_OAUTH_TOKEN ?? '' } : undefined,
                    managedRun: session.managedRun,
                    workspaceExitObservation: session.standaloneDrain?.workspaceExitObservation,
                    onWorkspaceReadinessReady: reader => session.standaloneDrain?.setWorkspaceReadiness(reader),
                    /*
                     * A fresh observer for **this** generation.
                     *
                     * The observer keeps the first exit it sees, so one reused
                     * across generations would answer for a process that ended
                     * before this one started. A restart is a different
                     * process and gets a different observer.
                     */
                    ...(sdkExit ? { providerExitObserver: sdkExit } : {}),
                    ...(observeWorkspaceExit ? { onAutomationContextExit: (evidence: NonNullable<Session['automationContextExitEvidence']>) => {
                        const previous = session.automationContextExitEvidence;
                        session.automationContextExitEvidence = {
                            foregroundDrained: (previous?.foregroundDrained ?? true) && evidence.foregroundDrained,
                            backgroundDrained: (previous?.backgroundDrained ?? true) && evidence.backgroundDrained,
                            providerExitedCleanly: (previous?.providerExitedCleanly ?? true) && evidence.providerExitedCleanly,
                        };
                    } } : {}),
                    /*
                     * `completeTurn` and `exitAfterFirstTurn` return without
                     * ever calling `nextMessage`, so the exhaustion they do
                     * reach has to be reported from there — otherwise a
                     * managed run in either mode can never be proven, however
                     * cleanly it ended.
                     */
                    onInputExhausted: () => { if (proof) proof.inputExhausted = true; },
                    allowedTools: session.allowedTools ?? [],
                    mcpServers: session.mcpServers,
                    mcpConfig: session.mcpConfig ? {
                        ...session.mcpConfig,
                        onApplied: (servers, aplusServers) => {
                            session.updateMcpConfiguration(servers, aplusServers);
                        },
                    } : undefined,
                    hookSettingsPath: session.hookSettingsPath,
                    offTurnTitle: session.offTurnTitle,
                    // SDK sandbox(주로 Bash 경계) 와 CLI 권한 규칙(도구 경계)을
                    // 함께 내려보낸다 — 한쪽만으로는 floor 가 반만 걸린다.
                    permissionsDeny: buildMandatoryRemoteDenyRules(
                        session.sandboxPolicyMode ?? 'owner-choice',
                    ),
                    scopeProcessSandbox: session.scopeProcessSandbox,
                    sandboxConfig: session.sandboxConfig,
                    sandboxPolicyMode: session.sandboxPolicyMode,
                    sandbox: resolveClaudeRemoteSandbox({
                        checkpointSandbox: session.checkpointComposition?.claudeSandbox,
                        sandboxConfig: session.sandboxConfig,
                        sessionPath: session.path,
                        policyMode: session.sandboxPolicyMode ?? 'owner-choice',
                    }),
                    beforeTurn: session.checkpointComposition?.beforeTurn
                        ?? session.checkpointComposition?.localHistory?.beforeTurn,
                    afterTurn: session.checkpointComposition?.localHistory?.afterTurn,
                    checkpointGuidance: session.checkpointComposition?.agentReader?.guidance,
                    prepareChannelExecution: session.prepareChannelExecution,
                    beginChannelExecution: session.beginChannelExecution,
                    completeTurn: session.checkpointComposition?.completeTurn,
                    jsRuntime: session.jsRuntime,
                    canCallTool: permissionHandler.handleToolCall,
                    isAborted: (toolCallId: string) => {
                        return permissionHandler.isAborted(toolCallId);
                    },
                    nextMessage: async () => {
                        // Personal consent can arrive while evidence/transcript delivery is draining.
                        // Capture the refused turn's mode synchronously, before yielding to that consent.
                        if (mode) lastTurnMode = mode;
                        await messageQueue.flush();
                        const wasAccountRefused = setupTokenSwitching?.hasAccountRefusal();
                        const accountSwitch = await setupTokenSwitching?.switchIfWanted();
                        if (accountSwitch?.switched && accountSwitch.continueAfter && !lastResultSucceeded && !lastTurnChannel && !controller.signal.aborted) {
                            continuation = mode ?? lastTurnMode;
                        }
                        // Consent accepted during the lookup has already selected a continuation.
                        // Cancelling the old organization wait must not cancel that input witness.
                        if (wasAccountRefused && accountSwitch && !accountSwitch.switched && !continuation && !setupTokenSwitching?.backgroundSignal()
                            && session.client.inputEvidence?.snapshot()?.continuation.kind === 'claude-account-switch') {
                            session.client.inputEvidence.cancelContinuation('cancelled');
                        }
                        if (personalLogin === 'refused' && !await renewPersonalLogin() && !continuation
                            && session.client.inputEvidence?.snapshot()?.continuation.kind === 'claude-account-switch') {
                            session.client.inputEvidence.cancelContinuation('cancelled');
                        }
                        // A running provider keeps the token it started with: end it, the loop resumes the conversation.
                        if (providerOptionsStale()) { reportMovedAccount(); return endForNewCredentials(); }
                        // The next provider's first turn: ahead of anything the user queued meanwhile, and alone.
                        if (!providerRunning && continuation) {
                            // A held request never reached the transcript: input queued meanwhile waits behind it, not in its place.
                            if (!pending && !session.queue.isClosed() && (heldRequest || session.queue.size() === 0)) {
                                enqueueAccountContinuation(continuation);
                            }
                            continuation = null;
                        }
                        // The provider ended while this call waited above (an account switch outlives a refused
                        // provider). The live generation waits for input now: a wait registered here would replace
                        // its waiter and hand the next message to a provider that is gone.
                        if (providerEnded) return null;
                        if (pending) {
                            // A held-back batch is a turn like any other: refused once input is closed.
                            if (drain && !drain.claimTurn()) { exitReason = 'exit'; return null; }
                            providerOauthAccount = await readAmbientAccount();
                            if (controller.signal.aborted) return null;
                            let p = pending;
                            pending = null;
                            await recheckPersonalInput(p);
                            if (providerOptionsStale()) {
                                pending = p;
                                drain?.releaseClaim();
                                return endForNewCredentials();
                            }
                            // This is the path an isolated channel turn actually takes: it was
                            // deferred when the previous query ended, and *this* is the moment it
                            // becomes the running turn.

                            preparingBatch = p; // A local-mode switch must retain input still waiting for admission.
                            if (!await admitTurn(p)) { preparingBatch = null; if (!controller.signal.aborted) pending = p; drain?.releaseClaim(); return null; }
                            session.turnAttendance?.startTurn({ allUnattended: p.allUnattended, channel: p.channelRequestId !== undefined });
                            lastTurnChannel = Boolean(p.channelRequestId);
                            lastTurnCommand = isCommandText(p.message);
                            lastTurnCompact = parseCompact(p.message).isCompact;
                            if (!p.continuation) session.client.inputEvidence?.cancelContinuation('replaced');
                            transientRetry.userTurnStarted();
                            // This message starts the new provider. Seed its comparison
                            // baseline too, or the next model/effort change is missed.
                            modeHash = launchModeHash(p.mode);
                            launched = p.mode;
                            mode = p.mode;
                            permissionHandler.handleModeChange(p.mode.permissionMode);
                            if (orgClampedBatches.has(p)) permissionHandler.applyModeToRunningQuery(p.mode.permissionMode);
                            /*
                             * The boundary may raise a decision that was queued
                             * before the floor rose. Applying the revision to
                             * the mode we are about to hand the SDK is the whole
                             * point: recording it while the turn still ran on
                             * the stale model would make the state a claim
                             * rather than a record of what executed.
                             */
                            const revisedPending = orgAllowedRoute(session.onModeApplied?.(p.requestIds, randomUUID()));
                            if (revisedPending) {
                                const revisedMode: EnhancedMode = {
                                    ...p.mode,
                                    model: revisedPending.model,
                                    effort: (revisedPending.effort ?? undefined) as EnhancedMode['effort'],
                                };
                                mode = revisedMode;
                                p = { ...p, mode: revisedMode };
                            }
                            dispatchTurn();
                            return { ...p, message: claudeBatchMessage(p), commitInput: commitInput(p), latency: toTurnLatency(p) };
                        }

                        /*
                         * The turn boundary. A stop asked for mid-turn lands
                         * here, with the turn finished and nothing accepted
                         * after it.
                         *
                         * `exitReason` is set as well as returning `null`:
                         * `null` alone ends this provider's input, and the
                         * `while (!exitReason)` loop above would then launch a
                         * fresh one.
                         */
                        if (gracefulStop?.mayEndInput()) {
                            /*
                             * The only natural exhaustion. Recorded here and
                             * nowhere else: an abort also makes this function
                             * return `null`, and so does a mode change holding
                             * a message back, so the `null` itself proves
                             * nothing.
                             *
                             * And only for a generation that exists. This
                             * function is called for the *initial* message
                             * too, before any query spawns — so on an idle
                             * stop there is no SDK process at all, and marking
                             * exhaustion here would retroactively turn the
                             * previous generation's clean-but-unexhausted exit
                             * into a proof it never earned.
                             */
                            // Recorded on **this** generation's record. If it
                            // never started, nothing reads it.
                            if (proof) proof.inputExhausted = true;
                            exitReason = 'exit';
                            transientRetry.cancel();
                            return null;
                        }

                        /*
                         * Waits for the user and, alongside, for a retry to fall due
                         * (specs/claude-transient-retry). Whatever comes first wins: a
                         * queued message is collected before a due retry is looked at, so
                         * the two never both go out.
                         */
                        let msg: Awaited<ReturnType<typeof session.queue.waitForMessagesAndGetAsString>>;
                        const accountBeforeDequeue: { current: LiveOauthAccount | null } = { current: null };
                        /** The organization ceiling clipped this batch's mode. */
                        let orgClamped = false;
                        while (true) {
                            const retryWake = transientRetry.waitSignal();
                            // A refused turn waiting for an organization account in the background
                            // (Saycode specs/claude-setup-token-managed-sync R7).
                            const switchWake = setupTokenSwitching?.backgroundSignal() ?? null;
                            const personalWake = personalFallback?.signal() ?? null;
                            const organizationWake = organizationRecoveryWake.signal;
                            const wakes = [retryWake, switchWake, personalWake, organizationWake].filter((signal): signal is AbortSignal => signal !== null);
                            msg = await session.queue.waitForMessagesAndGetAsString(
                                AbortSignal.any([controller.signal, generationEnded.signal, ...wakes]),
                                drain ? () => drain.claimTurn() : undefined,
                                async () => {
                                    // Keep input in the queue while reading: a local-mode switch or
                                    // provider exit during this await must not lose an uncommitted batch.
                                    accountBeforeDequeue.current = await readAmbientAccount();
                                    return true;
                                },
                            );
                            if (!msg && personalWake?.aborted && !controller.signal.aborted && providerStale()) return endForNewCredentials();
                            // The member took another account (a stale provider) or asked to resend a first turn (pending).
                            if (!msg && organizationWake.aborted && !controller.signal.aborted && (providerStale() || pending)) { reportMovedAccount(); return endForNewCredentials(); }
                            if (!msg && switchWake?.aborted && !controller.signal.aborted) {
                                // A wait an ended provider left behind leaves the finished switch to the live generation.
                                if (providerEnded) return null;
                                // The switch finished while nobody typed: continue the refused turn on the new account,
                                // exactly like a switch made at the turn boundary.
                                const accountSwitch = await setupTokenSwitching?.switchIfWanted();
                                if (accountSwitch?.switched && accountSwitch.continueAfter && !lastResultSucceeded && !lastTurnChannel) {
                                    continuation = mode ?? lastTurnMode;
                                }
                                if (providerOptionsStale()) return endForNewCredentials();
                                if (!providerRunning && continuation) {
                                    // A held request never reached the transcript: input queued meanwhile waits behind it, not in its place.
                                    if (!pending && !session.queue.isClosed() && (heldRequest || session.queue.size() === 0)) {
                                        enqueueAccountContinuation(continuation);
                                    }
                                    continuation = null;
                                }
                                continue;
                            }
                            // The organization gate sees the batch as it would run, and may refuse it
                            // (a failed turn with the reason) or clip its mode; then the wait goes on.
                            // Its input control (aplus-dev-studio-desktop specs/org-input-control R9) reads the
                            // person's text — not the title instruction or continuation runClaude added to it —
                            // and refuses the same way: nothing it blocks reaches the provider.
                            const org = msg && session.orgRequirements ? session.orgRequirements.checkTurn(msg.mode) : null;
                            if (msg) {
                                // Closing input cannot restart a provider while a long-running shell (e.g. a dev server)
                                // keeps it alive. Never kill the shell or run this request under stale instructions:
                                // changed instructions travel with the turn, and what cannot travel is refused.
                                const shellRunning = isShellRunning();
                                const needsRestart = shellRunning && profileChanged(launched, msg.mode)
                                    && !instructionsTravel({ ...msg, mode: org?.kind === 'run' ? org.mode : msg.mode });
                                const isolatedCommand = shellRunning && msg.isolate && isCommandText(msg.message);
                                const personText = msg.inputText ?? msg.message;
                                const inputRefusal = org?.kind === 'refuse' ? null : inputControlRefusal(personText);
                                const otherRefusal = msg.mode.promptError ?? (org?.kind === 'refuse' ? org.message : inputRefusal)
                                    ?? (isolatedCommand ? 'This command needs a separate process. A background command is still running. Retry after it finishes.' : null);
                                const refusal = otherRefusal ?? (needsRestart ? 'Conversation instructions changed. A background command is still running. Retry after it finishes or stop it first.' : null);
                                if (refusal !== null) {
                                    if (providerTurnRunning && msg.items?.length) return deferUntilResult(msg);
                                    // Still the person's own input: it replaces a waiting retry and an account wait, as below.
                                    if (!msg.continuation) session.client.inputEvidence?.cancelContinuation('replaced');
                                    transientRetry.userTurnStarted(); setupTokenSwitching?.userTurnStarted();
                                    if (otherRefusal === null && needsRestart && launched) {
                                        logger.debug(`[remote]: background shell refused input: ${describeProfileChange(launched, msg.mode)}`);
                                    }
                                    if (refusal === inputRefusal) reportInputControlBlock(personText);
                                    refuseTurn(msg, refusal);
                                    drain?.releaseClaim();
                                    // A run-once session's one turn was this refusal: it ended, nothing else will come.
                                    if (session.exitAfterFirstTurn) {
                                        if (proof) proof.inputExhausted = true;
                                        exitReason = 'exit';
                                        transientRetry.cancel();
                                        return null;
                                    }
                                    msg = null;
                                    continue;
                                }
                                if (org?.kind === 'run') {
                                    if (org.mode !== msg.mode) msg = { ...msg, mode: org.mode };
                                    orgClamped = org.modeClamped;
                                }
                            }
                            // Anything but the retry's own wake (a closed queue, a refused claim, an
                            // abort) is handled below, as it would be without a retry waiting.
                            if (msg || !retryWake?.aborted || controller.signal.aborted) break;
                            // The next generation runs it.
                            if (providerEnded) return null;
                            const due = transientRetry.takeDue();
                            // Cancelled rather than due: keep waiting for the user.
                            if (!due) continue;
                            if (!await admitTurn({ mode: { ...due.mode.mode, setupTokenCapacityRetry: true } })) {
                                if (!leftOrganization() || controller.signal.aborted) return null;
                                // The retry was handed out: the next provider takes the failed turn up instead.
                                continuation = due.mode.mode;
                                return endForNewCredentials();
                            }
                            session.client.noteTransientRetryDispatched();
                            if (drain && !drain.claimTurn()) { exitReason = 'exit'; return null; }
                            await messageQueue.flush();
                            const inherited = session.client.inputEvidence?.takeContinuation();
                            lastTurnChannel = false;
                            lastTurnCommand = false;
                            lastTurnCompact = false;
                            // The failed turn again keeps its attendance and its spent wait budget (R10a, Q6).
                            // The failed turn's own settings, unchanged — no provider restart.
                            mode = due.mode.mode;
                            // A retry that has to start the next provider starts it with the failed turn's own mode,
                            // which a kept turn's differs from the hash recorded for it: that mode is the baseline.
                            if (!launched) {
                                providerOauthAccount = await readAmbientAccount();
                                if (controller.signal.aborted || providerEnded) return null;
                                launched = mode; modeHash = launchModeHash(mode);
                            } else modeHash = due.mode.mode ? launchModeHash(due.mode.mode) : (due.mode.hash ?? modeHash);
                            permissionHandler.handleModeChange(mode.permissionMode);
                            logger.debug(`[remote]: transient API failure retry ${due.attempt}`);
                            dispatchTurn();
                            return { message: CLAUDE_TRANSIENT_CONTINUE_PROMPT, mode, commitInput: () => {
                                const continuation = inherited && session.client.inputEvidence
                                    ? session.client.inputEvidence.claimContinuation(inherited) : inherited;
                                if (inherited && !continuation) return false;
                                messageQueue.enqueue(pendingRequestItem(null, { inputs: [], inputCount: 0, continuation }));
                                return true;
                            } };
                        }
                        // Woken by its own end, or handed a message just before it: the live generation answers it.
                        if (providerEnded) {
                            if (msg) { pending = msg; drain?.releaseClaim(); }
                            return null;
                        }
                        // The user's own input replaces a waiting retry, and a background wait for an account.
                        if (msg) {
                            lastOrganizationAuthenticationFailed = false;
                            if (!msg.continuation) session.client.inputEvidence?.cancelContinuation('replaced');
                            transientRetry.userTurnStarted(); setupTokenSwitching?.userTurnStarted();
                        }
                        if (msg === null && gracefulStop?.requested() && !controller.signal.aborted) {
                            /*
                             * Woken by the stop rather than aborted — and the
                             * abort check is the whole point: a run that was
                             * aborted while a stop happened to be pending must
                             * not be recorded as having exhausted its input.
                             *
                             * Recorded on this generation's record. An idle
                             * wake before any query spawned has no record
                             * installed, so it ends the run without claiming
                             * an exhaustion the previous generation never had.
                             */
                            if (proof) proof.inputExhausted = true;
                            exitReason = 'exit';
                        }
                        // A kill seals the gate without requesting a stop; a batch it refused must
                        // end the loop, or every relaunch meets the same refusal and spins forever.
                        if (msg === null && drain?.gate.isClosed()) exitReason = 'exit';

                        // A switch that failed at the boundary is tried again before this message reaches the used-up
                        // account. The user's own message replaces the automatic continuation.
                        await recheckPersonalInput(msg);
                        if (msg && !personalFallback?.identity() && !providerStale()) await setupTokenSwitching?.switchIfWanted();
                        // A message that arrives after a switch (another boundary, or while it ran) belongs to the next provider.
                        if (msg && providerOptionsStale()) {
                            pending = msg;
                            drain?.releaseClaim();
                            return endForNewCredentials();
                        }

                        // A new owner bearer belongs to the next uncommitted input, never a replay of a failed turn.
                        if (msg && process.env.HAPPY_CLAUDE_OWNER_IDENTITY) {
                            try {
                                const exported = await runAiCredentialCommand('cswap', ['oauth-owner', 'active'], { maxOutputBytes: 1024 * 1024, timeoutMs: 120_000 });
                                const environment = claudeOwnerEnvironment(exported.stdout, Date.now(), process.env.HAPPY_CLAUDE_OWNER_IDENTITY);
                                if (environment.CLAUDE_CODE_OAUTH_TOKEN !== process.env.CLAUDE_CODE_OAUTH_TOKEN) {
                                    Object.assign(process.env, environment);
                                    pending = msg;
                                    drain?.releaseClaim();
                                    return endForNewCredentials();
                                }
                            } catch (error) {
                                // The input still goes out on the current bearer; dropping it here would lose the user's message.
                                logger.debug('[remote]: owner bearer check failed before input', error);
                            }
                        }
                        if (msg) {
                            const liveAccount = accountBeforeDequeue.current;
                            if (providerOauthAccount && liveAccount && (
                                providerOauthAccount.email !== liveAccount.email
                                || providerOauthAccount.organizationUuid !== liveAccount.organizationUuid
                            )) {
                                // Preserve the entire batch (attachments/receipt included). End the old
                                // query before the queued request reaches its cached OAuth credentials.
                                pending = msg;
                                drain?.releaseClaim();
                                return endForNewCredentials();
                            }
                            if (!mode) providerOauthAccount = liveAccount;
                        }

                        // Check if mode has changed
                        if (msg) {
                            // Preview without committing: a changed engine setting needs a
                            // fresh SDK query before this request can be marked applied.
                            const resolved = orgAllowedRoute(session.onModeResolved?.(msg.requestIds));
                            if (resolved) {
                                msg = { ...msg, mode: { ...msg.mode, model: resolved.model,
                                    effort: (resolved.effort ?? undefined) as EnhancedMode['effort'] } };
                            }
                            // The organization's blanket tool blocks join a batch's disallowedTools at the turn boundary,
                            // after its hash was taken: a change reaches the SDK only with a new provider.
                            const engineModeChanged = mode && (mode.model !== msg.mode.model || mode.effort !== msg.mode.effort
                                || !isDeepStrictEqual(mode.disallowedTools, msg.mode.disallowedTools));
                            /*
                             * A different hash used to mean a new provider. Desktop composes the
                             * prompt again for every turn, though, and most differences are one
                             * client-turn block — a guide for this question — which `claudeRemote`
                             * sends with the turn instead. The provider stays when that is the whole
                             * difference: every other hashed setting matches the one it started with,
                             * the standing context is the same, and no block it started with is gone.
                             * A block the client marked for one turn was never in the provider's prompt.
                             */
                            const nextLaunchHash = launchModeHash(msg.mode);
                            /*
                             * A warm provider's first message (no mode applied yet): the organization gate and the routed
                             * model and effort rewrote it after it was queued, never the warm mode, taken at spawn.
                             * Compared only after them, every warm session's first turn tore its provider down
                             * (1.1.10-aplus.447–452, +1.3–1.7s). It changed only when neither the queue's hash (without
                             * the capacity proof, as the launch hash) nor the rewritten one matches the warm mode.
                             */
                            const warmFirst = Boolean(warm) && mode === null;
                            const hashChanged = Boolean(modeHash) && nextLaunchHash !== modeHash && !(warmFirst && msg.hash === modeHash);
                            if (warmFirst && !hashChanged && nextLaunchHash !== modeHash) {
                                logger.debug('[remote]: warm provider kept for its first message; the turn boundary rewrote its launch settings');
                            }
                            const promptChange = hashChanged ? clientTurnPromptChange(providerPromptOf(launched), providerPromptOf(msg.mode)) : null;
                            // Both sides as the organization gate rewrote them: the queue hashed this batch before that.
                            // A turn that starts like a command cannot carry a block in front of its text.
                            const turnBlocksOnly = promptChange !== null && !promptChange.restart && launched !== null
                                && !(promptChange.added && isCommandText(msg.message))
                                && launchModeHash({ ...msg.mode, appendSystemPrompt: launched.appendSystemPrompt, turnOnlyPromptTokens: launched.turnOnlyPromptTokens,
                                    saycodePromptBlocks: launchPromptBlocks(msg.mode.saycodePromptBlocks) })
                                    === launchModeHash({ ...launched, saycodePromptBlocks: launchPromptBlocks(launched.saycodePromptBlocks) });
                            // A warm provider's first message is alone by construction: nothing went in before it.
                            if ((hashChanged && !turnBlocksOnly) || engineModeChanged || (msg.isolate && !warm)) {
                                /*
                                 * A restart ends this provider's input and waits for it to
                                 * exit, but live background work keeps Claude Code running:
                                 * every message after this one would wait for that work to
                                 * end. So the running provider answers it — `claudeRemote`
                                 * switches model and effort in place — and the old hash
                                 * stays, so the first message after the work restarts the
                                 * provider with the settings that need a new process.
                                 *
                                 * Not for an isolated turn, which needs its own provider, nor
                                 * for a managed run, whose model and effort its plan binds,
                                 * nor for a changed tool policy or plan mode: both reach the
                                 * SDK only at launch, and the running provider would still
                                 * allow what the message disallows.
                                 */
                                const keepForBackgroundWork = !msg.isolate && !session.managedRun
                                    // A running provider cannot adopt or remove another client's standing profile. Only a
                                    // shell, which may never end, makes the new one travel with the turn instead.
                                    && (!profileChanged(launched, msg.mode) || (isShellRunning() && instructionsTravel(msg)))
                                    && (backgroundTasks?.tasks?.length ?? 0) > 0
                                    && sameToolPolicy(mode, msg.mode);
                                if (!keepForBackgroundWork && providerTurnRunning && msg.items?.length) return deferUntilResult(msg);
                                if (!keepForBackgroundWork) {
                                    // Which part asked for the restart; block tokens are checksums, never prompt text.
                                    // Then the server sequence numbers of the messages that asked: runClaude logs
                                    // the sender with the same number when it queues a message.
                                    const askedBy = (msg.inputs ?? []).flatMap(input => input.kind === 'rest' && input.serverSeq !== null ? [input.serverSeq] : []);
                                    logger.debug(`[remote]: mode has changed, pending message (${[
                                        msg.isolate && 'isolated turn',
                                        engineModeChanged && 'model, effort or blocked tools',
                                        hashChanged && !turnBlocksOnly && (promptChange?.restart
                                            ? `prompt: ${describeClientPromptChange(providerPromptOf(launched), providerPromptOf(msg.mode))}`
                                            : 'another launch setting'),
                                    ].filter(Boolean).join('; ')})${askedBy.length ? ` seq ${askedBy.join(',')}` : ''}`);
                                    pending = msg;
                                    if (orgClamped) orgClampedBatches.add(msg);
                                    drain?.releaseClaim();
                                    return null;
                                }
                                logger.debug(`[remote]: mode has changed, kept provider for its background work${
                                    launched && profileChanged(launched, msg.mode) ? `; instructions sent with the turn: ${describeProfileChange(launched, msg.mode)}` : ''}`);
                            } else if (!turnBlocksOnly) {
                                // Only the message that starts the provider: a later one of the same hash may
                                // mark its blocks differently, and the provider's prompt does not change with it.
                                if (!modeHash) launched = msg.mode;
                                modeHash = nextLaunchHash;
                            }
                            mode = msg.mode;
                            // The batch about to run is what answers the request, so the handle is
                            // attached here rather than where the message was queued: between those
                            // two points the queue may have reordered, isolated or dropped it.
                            // A batch with no channel message clears it, so an in-app turn never
                            // inherits an id.

                            preparingBatch = msg;
                            const admissionStarted = Date.now();
                            const admitted = await admitTurn(msg).finally(() => logger.debug(`[timing] claude turn admission ${Date.now() - admissionStarted}ms`));
                            if (!admitted) { preparingBatch = null; if (!controller.signal.aborted) pending = msg; drain?.releaseClaim(); return leftOrganization() ? endForNewCredentials() : null; }
                            session.turnAttendance?.startTurn({ allUnattended: msg.allUnattended, channel: msg.channelRequestId !== undefined });
                            lastTurnChannel = Boolean(msg.channelRequestId);
                            lastTurnCommand = isCommandText(msg.message);
                            lastTurnCompact = parseCompact(msg.message).isCompact;
                            permissionHandler.handleModeChange(mode.permissionMode);
                            if (orgClamped) permissionHandler.applyModeToRunningQuery(mode.permissionMode);
                            const latency = toTurnLatency(msg);

                            /*
                             * The engine-applied boundary for Claude. This batch's
                             * mode — model and effort included — is now the query's
                             * settings, so auto-routing may commit its floor here
                             * and nowhere earlier: everything before this point
                             * could still have been cancelled with the routed model
                             * never reaching the engine.
                             *
                             * This is not provider confirmation. It says the runner
                             * applied the setting, not that Anthropic served it.
                             *
                             * A batch whose mode differs returns above, so a message
                             * held back as `pending` is not committed here — it is
                             * committed by the generation that actually runs it.
                             */
                            const revisedBatch = orgAllowedRoute(session.onModeApplied?.(msg.requestIds, randomUUID()));
                            if (revisedBatch) {
                                const revisedMode: EnhancedMode = {
                                    ...msg.mode,
                                    model: revisedBatch.model,
                                    effort: (revisedBatch.effort ?? undefined) as EnhancedMode['effort'],
                                };
                                mode = revisedMode;
                                msg = { ...msg, mode: revisedMode };
                            }

                            // Carried through so the slash-command parser in `claudeRemote` knows
                            // this text was relayed rather than typed into the app. A channel
                            // batch normally reaches that parser via the `pending` branch above,
                            // but the handle travels on every path so no future route drops it.
                            dispatchTurn();
                            return {
                                commitInput: commitInput(msg),
                                message: claudeBatchMessage(msg),
                                mode: msg.mode,
                                latency,
                                ...(msg.channelRequestId !== undefined ? { channelRequestId: msg.channelRequestId } : {}),
                            }
                        }

                        // Exit
                        return null;
                    },
                    onSessionFound: (sessionId) => {
                        // Update converter's session ID when new session is found
                        sdkToLogConverter.updateSessionId(sessionId);
                        session.onSessionFound(sessionId);
                        /*
                         * Onto **this** generation's record, captured in this
                         * iteration's closure — not `startedGeneration()`,
                         * which is whichever generation is current when the
                         * callback happens to run. The SDK reports a session
                         * asynchronously, so a slow callback from a finished
                         * generation can arrive after the next one began.
                         */
                        if (proof) proof.nativeId = sessionId;
                    },
                    onSDKMetadata: (metadata) => {
                        logger.debug('[remote] SDK metadata received, updating session:', metadata);
                        session.policyToolsSeen?.(metadata.tools ?? []);
                        // system/init repeats every turn: the same lists are not written back (V1-4(e)).
                        session.client.updateMetadata((currentMetadata) => withSdkMetadata(currentMetadata, metadata), { skipUnchanged: true });
                    },
                    onPromptSuggestionChange: (suggestion) => {
                        publishClaudePromptSuggestion(
                            session.client.updateMetadata.bind(session.client),
                            suggestion,
                        );
                    },
                    onQueryReady: (q) => {
                        drain?.setQuery({ interrupt: q.interrupt });
                        stopBackgroundTask = q.stopTask;
                        permissionHandler.setPermissionModeUpdater(async (mode) => {
                            await q.setPermissionMode(mode);
                        });
                    },
                    onMcpStatusReaderReady: (reader) => { mcpStatusReader = reader; },
                    onMcpControllerReady: (controller) => {
                        mcpController = controller;
                    },
                    onActiveInputReady: (sender) => {
                        activeInputSender = sender;
                    },
                    onSideQuestionChannelReady: (channel) => {
                        if (channel) sideQuestion.provide(channel); else sideQuestion.clear();
                        contextUsageRequest = channel?.request ?? null;
                    },
                    // Merged inside the write, so a version-mismatch retry merges again on the newest state.
                    onUsageLimits: (patch) => {
                        if (usageLimitsQuery !== usageLimitsQueries.get(session.client)) return;
                        session.client.updateAgentState((current) => ({ ...current, usageLimits: mergeUsageLimits(current.usageLimits, patch) }));
                    },
                    onMcpStatus: (status: McpRuntimeServerStatus) => {
                        session.client.updateMetadata((currentMetadata) => ({
                            ...currentMetadata,
                            mcpServers: [
                                ...(currentMetadata.mcpServers ?? []).filter((server) => server.name !== status.name),
                                status,
                            ],
                        }));
                    },
                    onThinkingChange: (thinking) => { providerTurnRunning = thinking; activityReporter.thinking(thinking); session.onThinkingChange(thinking); },
                    claudeEnvVars: session.claudeEnvVars,
                    claudeArgs: session.claudeArgs,
                    onMessage,
                    onUsageTranscriptLocation: (projectDir, nativeId) => session.client.setClaudeUsageTranscript?.(projectDir, nativeId),
                    onAiAuthObservationReady: (observation) => { aiAuthObservation = observation; },
                    onAiPlanTierSourceReady: (source) => session.client.setAiPlanTierSource?.(source),
                    onStreamEvent: (message) => {
                        transientRetry.observe(message);
                        session.client.noteClaudeStreamEvent?.(message);
                        streamRelay.handleStreamEvent(message);
                    },
                    onTurnLatency: (diagnostic) => session.client.sendTurnLatency(diagnostic),
                    onCompletionEvent: (message: string) => {
                        logger.debug(`[remote]: Completion event: ${message}`);
                        session.client.sendSessionEvent({ type: 'message', message });
                    },
                    onIntegrationsBlocked: (names: string[]) => {
                        const notice = `조직 정책으로 다음 연동을 사용할 수 없습니다: ${names.join(', ')}`;
                        if (notice === noticedIntegrationBlock) return;
                        noticedIntegrationBlock = notice;
                        session.client.sendSessionEvent({ type: 'message', message: notice });
                    },
                    onSessionReset: () => {
                        logger.debug('[remote]: Session reset');
                        session.clearSessionId();
                        session.client.resetContextUsage();
                        session.onSessionReset?.();
                    },
                    onReady: () => {
                        drain?.turnEnded();
                        // Nothing waiting: a scheduled prompt that arrives next is the next turn (specs/_archive/automation-result-delivery).
                        if (!pending && session.queue.size() === 0) session.client.noteInputQueueEmpty?.();
                        // Queued, not called: a terminal emitted ahead of the transcript closes a
                        // turn that has not received its text yet, and the later flush opens a
                        // second, unrelated one.

                        const turnMode = mode ?? lastTurnMode;
                        // Channel requests are terminal after their turn; a managed or run-once turn
                        // answers only its admitted prompt; a note in its place cannot re-run a command.
                        // Input already waiting replaces it, so it is not announced at all.
                        const retry = transientRetry.afterTurn(turnMode && !lastTurnChannel && !lastTurnCommand
                            && !session.managedRun && !session.exitAfterFirstTurn && !controller.signal.aborted
                            // The gateway owns retries and may retain unknown-cost holds after a 5xx.
                            && !['platform-plan', 'platform-plan-pending'].includes(process.env.HAPPY_AI_AUTH_SOURCE ?? '')
                            && !pending && session.queue.size() === 0 && !gracefulStop?.requested()
                            ? { mode: turnMode, hash: modeHash } : null);
                        const accountRetry = !lastResultSucceeded && !lastTurnChannel
                            && (setupTokenSwitching?.hasAccountRefusal() || (personalFallback && lastOrganizationAuthenticationFailed) || personalLogin === 'refused');
                        if (retry?.kind === 'scheduled' || accountRetry) messageQueue.enqueue({
                            __inputContinuation: accountRetry ? 'claude-account-switch' : 'claude-transient',
                        });
                        messageQueue.enqueue(turnEndItem(lastResultSucceeded ? 'completed' : 'failed', lastTurnCompact, lastResultSucceeded ? undefined : lastTurnFailure));
                        lastTurnFailure = undefined;
                        if (retry) {
                            const notice = retry.kind === 'scheduled'
                                ? `Temporary API error${retry.state.status === null ? '' : ` (${retry.state.status})`} — retrying automatically in ${Math.round((retry.state.retryAt - retry.state.scheduledAt) / 1000)}s (${retry.state.attempt}/${retry.state.maxAttempts}). Send a message or stop to cancel.`
                                : `Automatic retry gave up after ${retry.maxAttempts} attempts — the API is still unavailable.`;
                            messageBuffer.addMessage(notice, 'status');
                            session.client.sendSessionEvent({ type: 'message', message: notice });
                        }
                        // Not done while a retry waits: the turn will be answered after all.
                        if (retry?.kind !== 'scheduled' && !pending && session.queue.size() === 0) {
                            // Same reason as the question notification above.
                            // This one matters more: `onReady` fires on ANY SDK
                            // result and fires *after* the turn finished, so a
                            // throw here ends the launch at the moment of
                            // completion and masks the turn's real outcome.
                            if (!session.managedRun) session.api.push().sendSessionNotification({
                                kind: 'done',
                                metadata: session.client.getMetadata(),
                                data: {
                                    sessionId: session.client.sessionId,
                                    type: 'ready',
                                    provider: 'claude',
                                }
                            });
                        }
                    },
                    signal: abortController.signal,
                    exitAfterFirstTurn: session.exitAfterFirstTurn,
                    outputFormat: session.outputFormat,
                    appProfile: session.appProfile,
                    ...(warm ? { appWarm: warm } : {}),
                });

                if (remoteResult === 'turn-complete') {
                    logger.debug('[remote]: Automation turn completed, exiting run-once session');
                    exitReason = 'exit';
                }
                
                // Consume one-time Claude flags only after a command or provider
                // turn actually started. A remote→local switch can abort while
                // nextMessage() is still waiting; local mode must retain the
                // original --resume/--continue flags in that case.
                if (remoteResult !== 'not-started') {
                    session.consumeOneTimeFlags();
                }
                
                if (!exitReason && abortController.signal.aborted && !closedForNewCredentials) stoppedByUser = true;
            } catch (e) {
                if (e instanceof MandatorySandboxError) throw e;
                logger.debug('[remote]: launch error', e);
                const authenticationError = { is_error: true, result: e instanceof Error ? e.message : '' };
                if (!exitReason && !controller.signal.aborted && !personalFallback?.identity() && !providerStale()
                    && !process.env.HAPPY_CLAUDE_OWNER_IDENTITY && isClaudeAuthenticationFailure(authenticationError)) {
                    lastOrganizationAuthenticationFailed = true;
                    personalFallback?.noteOrganizationAuthentication(true);
                    setupTokenSwitching?.onAuthenticationFailure(isClaudeRevokedTokenFailure(authenticationError));
                }
                if (!exitReason && !controller.signal.aborted && !dispatchedTurnAnswered && isClaudeAuthenticationFailure(authenticationError)) notePersonalLoginRefused();
                if (mode) lastTurnMode = mode;
                // A provider closed for its restart on other credentials did not fail: the next one takes the held message.
                if (!exitReason && !closedForNewCredentials) {
                    // Reported after `finally` has flushed what the run already produced, so the
                    // failure is the last thing in the turn and closes it exactly once.
                    // A warm app session's one turn, refused for want of the end user's grant: nothing else will come.
                    if (e instanceof AppWarmTurnError) { launchFailure = e.message; exitReason = 'exit'; }
                    else if (e instanceof PersonalClaudeRecheckRequired) { launchFailure = PERSONAL_RECHECK_NOTICE; }
                    else if (isHeldOrganizationRefusal(e) && lastCommittedBatch && !steeredSinceCommit && !lastTurnChannel && !controller.signal.aborted && (mode ?? lastTurnMode)) {
                        if (!heldRequestRetried) {
                            // Claude never received the request: a fresh provider sends it once more.
                            logger.debug(`[remote]: organization account check refused a held request (stage=${e.stage} reason=${e.reason}); sending it again`);
                            heldRequestRetried = true;
                            heldRequest = lastCommittedBatch;
                            messageQueue.enqueue({ __inputContinuation: 'claude-account-switch' });
                            lastResultSucceeded = false;
                            continuation = mode ?? lastTurnMode;
                        } else {
                            launchFailure = describeClaudeLaunchFailure(e);
                            // Refused again in this process: end it so the next message starts the conversation on a
                            // new one (the installed CLI and the account resolved then). Waiting input keeps it running.
                            if (!pending && session.queue.size() === 0) {
                                launchFailure = `${launchFailure} ${ORGANIZATION_CLAUDE_AUTH_RESTART_NOTICE}`;
                                exitReason = 'exit';
                            }
                        }
                    }
                    else if (await renewPersonalLogin()) {
                        // Observe after queued assistant activity, as for an organization account below.
                        messageQueue.enqueue({ __inputContinuation: 'claude-account-switch' });
                        lastResultSucceeded = false;
                    }
                    else if (setupTokenSwitching?.hasAccountRefusal()) {
                        // An answered turn still moves accounts, but leaves no refused input to continue.
                        if (!dispatchedTurnAnswered) {
                            // Observe after queued assistant activity; main keeps this native turn open.
                            if (!lastTurnChannel) messageQueue.enqueue({ __inputContinuation: 'claude-account-switch' });
                            lastResultSucceeded = false;
                        }
                        // Read before the switch: a stop meanwhile forgets why the account refused.
                        const refusalNotice = setupTokenSwitching.refusalNotice();
                        const refusalReason = setupTokenSwitching.refusalReason();
                        const switched = await setupTokenSwitching.switchIfWanted();
                        const moved = switched.switched || leftOrganization();
                        if (!dispatchedTurnAnswered && switched.switched && switched.continueAfter && !lastTurnChannel && !controller.signal.aborted) continuation = mode ?? lastTurnMode;
                        // The provider exited because the account refused, not because Claude Code could not start here.
                        // An answered turn already closed; the switch's own notice says why later turns may fail.
                        const checkpointFailure = moved ? null : describeCheckpointFailure(e);
                        launchFailure = moved ? null : checkpointFailure ?? (dispatchedTurnAnswered ? null : refusalNotice);
                        if (!moved && !checkpointFailure && !dispatchedTurnAnswered) launchFailureReason = refusalReason;
                    // A provider that was asked to end loses nothing by how it goes, and repeats its last refused answer; one that dies in a turn of its own did fail.
                    } else if (!leftOrganization() && !(askedToLeave && !providerTurnOpen)) {
                        const checkpointFailure = describeCheckpointFailure(e);
                        launchFailure = checkpointFailure ?? describeClaudeLaunchFailure(e);
                        if (!checkpointFailure) launchFailureReason = claudeLaunchFailureReason(e);
                    }
                    continue;
                }
            } finally {
                clearInterval(capacityHeartbeat);
                await capacityWork;
                try {
                    if (sdkExit && capacity.hasActive()) await waitForObservedExit(sdkExit, MANAGED_REPORT_EXIT_BUDGET_MS);
                    await capacity.providerStopped(!!sdkExit?.observed() && !backgroundTasks?.tasks?.length && ongoingToolCalls.size === 0);
                }
                catch (error) { logger.warn(`[setup-token-capacity] provider exit report failed: ${error instanceof Error ? error.message : 'unavailable'}`); }
                activityReporter.thinking(false);
                providerEnded = true;
                generationEnded.abort();
                if (backgroundTasks) {
                    publishBackgroundTasks({ ...backgroundTasks, available: false });
                    backgroundTasks = undefined;
                }
                liveBackgroundTaskIds = [];
                clearTimeout(credentialRestartClose);

                mcpController = null;
                mcpStatusReader = null;
                // The process is gone: whatever text is still buffered can
                // never be completed, so ship it as-is rather than let it
                // leak into the next launch's frames.
                streamRelay.flush();

                logger.debug('[remote]: launch finally');

                // Terminate all ongoing tool calls. Queued, not sent: their starts can still be waiting in
                // the queue for these results, and a result sent ahead of its start opens a turn of its own.
                for (let [toolCallId, { parentToolCallId }] of ongoingToolCalls) {
                    const converted = sdkToLogConverter.generateInterruptedToolResult(toolCallId, parentToolCallId);
                    if (converted) {
                        logger.debug('[remote]: terminating tool call ' + toolCallId + ' parent: ' + parentToolCallId);
                        messageQueue.enqueue(converted);
                    }
                }
                ongoingToolCalls.clear();
                // Behind everything the stopped run produced, for the same reason as `onReady`: closed ahead of
                // that output, the turn ended empty and the late output opened an unlinked turn that never closed,
                // so the next request was answered inside it without a turn-start of its own.
                // A provider closed for its restart on other credentials ends its turn the same way. The member was told why
                // when its work was stopped, so that close is not announced as their stop.
                if (stoppedByUser || closedForNewCredentials) messageQueue.enqueue(turnEndItem('cancelled'));

                // Flush any remaining messages in the queue
                logger.debug('[remote]: flushing message queue');
                await messageQueue.flush();
                if (stoppedByUser) session.client.sendSessionEvent({ type: 'message', message: 'Aborted by user' });
                await session.client.finishClaudeUsageExecution?.();
                messageQueue.destroy();
                logger.debug('[remote]: message queue flushed');
                if (capacityRestartWanted) {
                    capacityRestartWanted = false;
                    // This process holds the refused authority in its environment, so every later turn is refused the
                    // same way. End it once nothing waits: the next message starts a new one that resolves the account.
                    // Input that arrived meanwhile keeps it for one more generation, which admits (and reports) that input.
                    if (!exitReason && !pending && session.queue.size() === 0) {
                        launchFailure = launchFailure ? `${launchFailure} ${CAPACITY_RESTART_NOTICE}` : CAPACITY_RESTART_NOTICE;
                        exitReason = 'exit';
                    }
                }
                if (launchFailure) {
                    session.client.sendSessionEvent({ type: 'message', message: launchFailure, isError: true });
                    // A launch that died before its first message opened no turn; this opens one if needed.
                    session.client.failClaudeLaunchTurn(launchFailureReason ? { failureReason: launchFailureReason } : undefined);
                    // A failed run-once worker has no next prompt. Waiting here
                    // keeps its worktree busy and blocks the remaining PR queue.
                    if (session.exitAfterFirstTurn && !continuation && !heldRequest) exitReason = 'exit';
                    launchFailure = null;
                    launchFailureReason = undefined;
                }

                // A batch this generation left uncommitted (stopped, refused) was dropped, not held back.
                preparingBatch = null;
                // Reset abort controller and future
                abortController = null;
                abortFuture?.resolve(undefined);
                abortFuture = null;
                logger.debug('[remote]: launch done');
                // This generation is gone; no turn of it can still be running.
                drain?.setQuery(null);
                stopBackgroundTask = null;
                drain?.turnEnded();
                permissionHandler.reset(undefined, 'generation-ended');
                modeHash = null;
                mode = null;
            }
        }
    } finally {
        offTerminalSwitch?.();
        session.cancelLessonReview();
        /*
         * The verdict for this run, reported once, and only for a run that was
         * asked to stop.
         *
         * Here rather than inside the loop: a turn can end without the run
         * ending — a mode change parks the message and relaunches — and a
         * report there was a verdict for a run still going, followed by a
         * second one when it actually ended. The supervisor reads one.
         *
         * Both halves are required, and they are read **after the provider's
         * own process has been given a chance to leave**. `claudeRemote`
         * returns as soon as its message loop ends; the SDK child exits a
         * moment later. Reading `exitedCleanly()` right away reported
         * `provider-exit-unclean` for a provider that was in the middle of
         * exiting perfectly well — the runtime then refused the checkpoint
         * with `eof-unverified`, which is a refusal caused entirely by
         * reporting too early. So wait, bounded, for the exit this
         * generation is about.
         */
        // The managed supervisor's verdict; a standalone drain reads the observer itself.
        if (gracefulStop?.requested() && session.managedRun) {
            const generation = startedGeneration();
            // Which of the two silences this is: no generation to report
            // for, or one whose exit has not been seen yet.
            logger.debug(`[managed] stop report generation=${generation ? 'present' : 'absent'}`);
            if (generation) {
                await waitForObservedExit(
                    generation.observer,
                    MANAGED_REPORT_EXIT_BUDGET_MS,
                );
            }
            reportManagedStopOutcome(
                generation?.inputExhausted && generation.observer.exitedCleanly()
                    ? MANAGED_STOP_CLEAN
                    : generation?.inputExhausted
                        ? 'provider-exit-unclean'
                        : 'input-not-exhausted',
                // The identity of the generation being reported on, or none —
                // a generation that never learned a session has nothing to
                // name, and says so.
                { nativeId: generation?.nativeId ?? null },
            );
        }

        activeInputSender = null;
        streamRelay.dispose();
        // Nothing will run it now; a state left behind would show a countdown to nothing.
        transientRetry.cancel();
        session.client.inputEvidence?.cancelContinuation('cancelled');
        session.client.setInputSteerAvailable?.(false);
        personalFallback?.cancel();
        if (personalFallback) { session.client.setPersonalClaudeFallback(undefined); session.client.setClaudeRuntimeAccount(undefined); }
        await activityReporter.dispose();
        setupTokenSwitching?.dispose();

        // Clean up permission handler
        session.policyApprover = null;
        permissionHandler.reset(undefined, 'shutdown');
        permissionHandler.setAttendance(null);

        // Reset Terminal
        const t0 = Date.now();
        /*
         * The bridge points at this run's loop. Left registered, a stop
         * arriving after a mode switch would be applied to a loop that has
         * ended — or remembered and handed to the *next* run, which nobody
         * asked to stop.
         */
        registerManagedGracefulStop(null);
        logger.debug(`[remote]: cleanup begin exitReason=${exitReason} hasInk=${!!inkInstance} rawMode=${(process.stdin as any).isRaw}`);
        if (inkInstance) {
            inkInstance.unmount();
        }
        logger.debug(`[remote]: ink.unmount() done +${Date.now() - t0}ms rawMode=${(process.stdin as any).isRaw}`);

        // Drain any keystrokes that landed in stdin while Ink owned it (e.g.
        // extra spaces from the double-space switch confirmation, or anything
        // typed before the user perceives that the switch has completed) so
        // they don't leak into the next interactive child process when local
        // mode takes stdin back via stdio: 'inherit'. Raw mode stays on for
        // the whole window so the kernel does not echo any in-flight bytes
        // at whatever screen position Ink last left the cursor.
        await cleanupStdinAfterInk({
            stdin: process.stdin,
            drainMs: 150,
            onDebug: (event) => {
                logger.debug(`[remote]: stdin drain ${event.bytes}B / ${event.chunks} chunk(s) +${Date.now() - t0}ms`);
            },
        });
        logger.debug(`[remote]: cleanup done +${Date.now() - t0}ms rawMode=${(process.stdin as any).isRaw}`);
        messageBuffer.clear();

        // Resolve abort future
        if (abortFuture) { // Just in case of error
            abortFuture.resolve(undefined);
        }
        // After the loop's last write: the drain may now count its output as drained.
        session.standaloneDrain?.markLoopFinished();
    }

    return exitReason || 'exit';
}

/**
 * Detect the image media type Claude accepts from the decrypted blob's
 * magic-byte header. The wire-supplied mimeType is unreliable (iOS picker
 * reports things like "image/heic" or no value at all), and the Anthropic
 * API enforces a strict enum on `image.source.base64.media_type`. Returning
 * null when the bytes don't match a supported format causes the caller to
 * drop the attachment instead of shipping an invalid request that the API
 * rejects with HTTP 400.
 */
function detectClaudeImageMime(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | null {
    if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
        return 'image/png';
    }
    if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
        return 'image/jpeg';
    }
    if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
        return 'image/gif';
    }
    if (
        bytes.length >= 12 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
        return 'image/webp';
    }
    return null;
}

// The hash covers the Desktop text. CLI-owned settings travel beside that text.
function describeProfileChange(before: EnhancedMode, after: EnhancedMode): string {
    const format = (mode: EnhancedMode) => mode.sessionPromptHash === undefined ? 'legacy' : 'session';
    const previous = launchPromptBlocks(before.saycodePromptBlocks);
    const current = launchPromptBlocks(after.saycodePromptBlocks);
    const keys = ['agentOrchestration', 'coAuthoredCredit', 'workerDelegation', 'axBase', 'developmentGuidance', 'nextSteps', 'archiveRequest'] as const;
    const changed = keys.filter(key => previous?.[key] !== current?.[key]);
    return [
        `${format(before)}->${format(after)}`,
        `hashChanged=${before.sessionPromptHash !== after.sessionPromptHash}`,
        `customChanged=${before.customSystemPrompt !== after.customSystemPrompt}`,
        `masterChanged=${before.saycodeSystemPromptEnabled !== after.saycodeSystemPromptEnabled}`,
        `blocks=${changed.join(',') || 'none'}`,
        describeClientPromptChange(providerPromptOf(before), providerPromptOf(after)),
    ].join(' ');
}

function profileChanged(launched: EnhancedMode | null, next: EnhancedMode): boolean {
    if (!launched) return false;
    if (launched.sessionPromptHash !== next.sessionPromptHash) {
        // Only a late capability announcement can upgrade legacy input in place.
        // Losing a profile or replacing one session profile with another still needs a restart.
        if (launched.sessionPromptHash !== undefined || !next.sessionPromptHash) return true;
        if (launched.customSystemPrompt !== next.customSystemPrompt) return true;
        const legacy = providerPromptOf(launched) ?? '';
        const profile = providerPromptOf(next) ?? '';
        if (legacy !== profile && legacyProfileText(legacy) !== profile) return true;
    }
    return !!next.sessionPromptHash && (launched.saycodeSystemPromptEnabled !== next.saycodeSystemPromptEnabled
        || !isDeepStrictEqual(launchPromptBlocks(launched.saycodePromptBlocks), launchPromptBlocks(next.saycodePromptBlocks)));
}

/** The person's own prompt settings, which only a launch applies. What the sending client can draw is switched per turn. */
function samePromptSettings(launched: EnhancedMode, next: EnhancedMode): boolean {
    return launched.customSystemPrompt === next.customSystemPrompt
        && (launched.saycodeSystemPromptEnabled !== false) === (next.saycodeSystemPromptEnabled !== false)
        && isDeepStrictEqual(withoutTurnScopedBlocks(launched.saycodePromptBlocks) ?? {}, withoutTurnScopedBlocks(next.saycodePromptBlocks) ?? {});
}

/** Tool lists and plan mode reach the SDK only at launch. */
function sameToolPolicy(running: EnhancedMode | null, next: EnhancedMode): boolean {
    return isDeepStrictEqual(running?.allowedTools, next.allowedTools)
        && isDeepStrictEqual(running?.disallowedTools, next.disallowedTools)
        && (running?.permissionMode === 'plan') === (next.permissionMode === 'plan');
}

/** What a provider's system prompt may hold of a mode's prompt: everything but the blocks marked for one turn. */
function providerPromptOf(mode: EnhancedMode | null): string | undefined {
    return splitTurnOnlyPromptBlocks(mode?.appendSystemPrompt, mode?.turnOnlyPromptTokens).provider;
}

/** For a note sent in a turn's place: it is not the turn that turn's one-turn blocks were written for. */
function withoutTurnOnlyBlocks(mode: EnhancedMode): EnhancedMode {
    return { ...mode, appendSystemPrompt: providerPromptOf(mode), turnOnlyPromptTokens: undefined };
}

/** Both freshly dequeued and replayed input retain their own decrypted attachments. */
function claudeBatchMessage(batch: CollectedBatch<EnhancedMode>): string | ContentBlockParam[] {
    if (!batch.attachments?.length) return batch.message;
    const content: ContentBlockParam[] = [];
    for (const attachment of batch.attachments) {
        const mediaType = detectClaudeImageMime(attachment.data);
        if (!mediaType) {
            logger.debug(`[remote] Skipping unsupported attachment (no magic-byte match): ${attachment.name}, claimed mimeType=${attachment.mimeType}`);
            continue;
        }
        content.push({ type: 'image', source: { type: 'base64', media_type: mediaType, data: Buffer.from(attachment.data).toString('base64') } });
    }
    content.push({ type: 'text', text: batch.message });
    return content;
}
