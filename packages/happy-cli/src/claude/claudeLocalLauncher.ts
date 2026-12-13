import { logger } from "@/ui/logger";
import { claudeLocal, ExitCodeError } from "./claudeLocal";
import { Session } from "./session";
import { Future } from "@/utils/future";
import { createSessionScanner } from "./utils/sessionScanner";
import { launchFailureMessage } from "./utils/launchFailureMessage";
import { RawJSONLines } from "./types";

/**
 * The model a main-thread assistant turn of this launch ran on, from the local transcript.
 * Entries written before [since] are replayed history (`--continue`, a reconnect): they
 * still reach the chat, but name the model an earlier run used.
 */
function localTurnModel(message: RawJSONLines, since: number): string | undefined {
    if (message.type !== 'assistant' || message.isSidechain === true) return undefined;
    const timestamp = (message as { timestamp?: unknown }).timestamp;
    if (typeof timestamp !== 'string' || !(Date.parse(timestamp) >= since)) return undefined;
    const model = message.message?.model;
    return model && model !== '<synthetic>' ? model : undefined;
}

/** Whether a turn's model is the one already published; transcripts drop a `[1m]` suffix. */
function isPublishedModel(published: string | undefined, model: string): boolean {
    return published !== undefined && published.replace(/\[1m\]$/i, '') === model;
}

// A launch that fails before Claude starts (a spawn error, a signal kill) fails the same way on
// every attempt; retrying with no wait and no limit turned one such failure into tens of thousands
// of spawns, session events and log lines a minute.
const MAX_CONSECUTIVE_LAUNCH_FAILURES = 3;
const LAUNCH_RETRY_DELAY_MS = 1000;
// onSessionFound cannot mark a real start: offline mode calls it before the spawn.
const LAUNCH_STARTED_AFTER_MS = 10_000;

function waitBeforeRetry(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        if (signal.aborted) {
            resolve();
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            resolve();
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal.addEventListener('abort', onAbort, { once: true });
    });
}

export type LauncherResult = { type: 'switch' } | { type: 'exit', code: number };

export async function claudeLocalLauncher(session: Session): Promise<LauncherResult> {

    let scannerMessageChain = Promise.resolve();
    let lastTurnModel: string | undefined;
    const launchedAt = Date.now();

    // Create scanner
    const scanner = await createSessionScanner({
        sessionId: session.sessionId,
        workingDirectory: session.path,
        env: { ...process.env, ...session.claudeEnvVars },
        onMessage: (message) => { 
            // Block SDK summary messages - we generate our own
            if (message.type !== 'summary') {
                // The terminal can switch models (/model): publish what local turns run,
                // so an unpicked app composer shows and sends that model, not a stale one.
                const model = localTurnModel(message, launchedAt);
                if (model && model !== lastTurnModel) {
                    lastTurnModel = model;
                    session.client.updateMetadata((metadata) => isPublishedModel(metadata.currentModelCode, model)
                        ? metadata
                        : { ...metadata, currentModelCode: model });
                }
                scannerMessageChain = scannerMessageChain.then(async () => {
                    try {
                        await session.client.sendClaudeSessionMessageFromLocalTranscript(message);
                    } catch (error) {
                        logger.debug('[local]: failed to send Claude transcript message', error);
                    }
                });
            }
        }
    });
    
    // Register callback to notify scanner when session ID is found via hook
    // This is important for --continue/--resume where session ID is not known upfront
    const scannerSessionCallback = (sessionId: string) => {
        scanner.onNewSession(sessionId);
    };
    session.addSessionFoundCallback(scannerSessionCallback);


    // Handle abort
    let exitReason: LauncherResult | null = null;
    let switchRequested = false;
    const processAbortController = new AbortController();
    let exutFuture = new Future<void>();
    try {
        async function abort() {

            // Send abort signal
            if (!processAbortController.signal.aborted) {
                processAbortController.abort();
            }

            // Await full exit
            await exutFuture.promise;
        }

        async function doAbort() {
            logger.debug('[local]: doAbort');
            session.onAbort();

            // Switching to remote mode
            if (!exitReason) {
                exitReason = { type: 'switch' };
            }

            session.client.closeClaudeSessionTurn('cancelled');

            // Reset sent messages
            session.queue.reset();

            // Abort
            await abort();
        }

        async function doSwitch() {
            logger.debug('[local]: doSwitch');
            switchRequested = true;
            if (!processAbortController.signal.aborted) {
                processAbortController.abort();
            }
        }

        // When to abort
        session.client.rpcHandlerManager.registerHandler('abort', doAbort); // Abort current process, clean queue and switch to remote mode
        session.client.rpcHandlerManager.registerHandler('switch', doSwitch); // When user wants to switch to remote mode
        session.queue.setOnMessage((_message: string, _mode) => {
            // Remote messages request control from the app. Stop local Claude
            // so queued app messages can be picked up by remote mode now.
            void doSwitch();
        });

        // Exit if there are messages in the queue
        if (session.queue.size() > 0) {
            return { type: 'switch' };
        }

        // Handle session start
        const handleSessionStart = (sessionId: string) => {
            session.onSessionFound(sessionId);
            scanner.onNewSession(sessionId);
        }

        // Run local mode
        let consecutiveLaunchFailures = 0;
        while (true) {
            // If we already have an exit reason, return it
            if (exitReason) {
                return exitReason;
            }

            // Launch
            logger.debug('[local]: launch');
            const attemptStartedAt = performance.now();
            try {
                await claudeLocal({
                    path: session.path,
                    sessionId: session.sessionId,
                    onSessionFound: handleSessionStart,
                    onThinkingChange: session.onThinkingChange,
                    abort: processAbortController.signal,
                    claudeEnvVars: session.claudeEnvVars,
                    claudeArgs: session.claudeArgs,
                    model: session.model,
                    mcpServers: session.mcpServers,
                    allowedTools: session.allowedTools,
                    hookSettingsPath: session.hookSettingsPath,
                    sandboxConfig: session.sandboxConfig,
                });

                // Consume one-time Claude flags after spawn
                // For example we don't want to pass --resume flag after first spawn
                session.consumeOneTimeFlags();

                // Normal exit
                if (!exitReason) {
                    session.client.closeClaudeSessionTurn('completed');
                    exitReason = (switchRequested || session.queue.size() > 0)
                        ? { type: 'switch' }
                        : { type: 'exit', code: 0 };
                    break;
                }
            } catch (e) {
                logger.debug('[local]: launch error', e);
                // If Claude exited with non-zero exit code, propagate it
                if (e instanceof ExitCodeError) {
                    if (exitReason) {
                        break; // preserve existing exit reason (e.g. switch intent) — SIGTERM is expected
                    }
                    if (switchRequested || session.queue.size() > 0) {
                        session.client.closeClaudeSessionTurn('failed');
                        exitReason = { type: 'switch' };
                        break;
                    }
                    session.client.closeClaudeSessionTurn('failed');
                    exitReason = { type: 'exit', code: e.exitCode };
                    break;
                }
                if (exitReason) {
                    break;
                }
                if (switchRequested || session.queue.size() > 0) {
                    session.client.closeClaudeSessionTurn('failed');
                    exitReason = { type: 'switch' };
                    break;
                }
                // A crash after Claude ran for a while is not a failed start; only back-to-back start failures count.
                consecutiveLaunchFailures = performance.now() - attemptStartedAt >= LAUNCH_STARTED_AFTER_MS ? 0 : consecutiveLaunchFailures + 1;
                session.client.sendSessionEvent({ type: 'message', message: launchFailureMessage(e) });
                if (consecutiveLaunchFailures >= MAX_CONSECUTIVE_LAUNCH_FAILURES) {
                    session.client.sendSessionEvent({
                        type: 'message',
                        message: `Claude Code failed to start ${consecutiveLaunchFailures} times in a row; giving up.`,
                    });
                    session.client.closeClaudeSessionTurn('failed');
                    exitReason = { type: 'exit', code: 1 };
                    break;
                }
                await waitBeforeRetry(Math.max(1, consecutiveLaunchFailures) * LAUNCH_RETRY_DELAY_MS, processAbortController.signal);
                if (!exitReason && (switchRequested || session.queue.size() > 0)) {
                    session.client.closeClaudeSessionTurn('failed');
                    exitReason = { type: 'switch' };
                }
                continue;
            }
            logger.debug('[local]: launch done');
        }
    } finally {

        // Resolve future
        exutFuture.resolve(undefined);

        // Set handlers to no-op
        session.client.rpcHandlerManager.registerHandler('abort', async () => { });
        session.client.rpcHandlerManager.registerHandler('switch', async () => { });
        session.queue.setOnMessage(null);
        
        // Remove session found callback
        session.removeSessionFoundCallback(scannerSessionCallback);

        // Cleanup
        await scanner.cleanup();
        await scannerMessageChain;
    }

    // Return
    return exitReason || { type: 'exit', code: 0 };
}
