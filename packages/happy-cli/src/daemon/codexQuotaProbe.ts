import { CodexAppServerClient, type CodexAccountRateLimitsResponse } from '@/codex/codexAppServerClient';
import type { AccountApi } from './codexAccountLaunch';
import { CodexAccountLaunch } from './codexAccountLaunch';
import { prepareCodexQuotaProbe, finishCodexQuotaProbe } from './codexQuotaProbeRecovery';

class ProbeShutdownError extends Error {}

function applyCodexNetworkEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const proxyUrl = env.HAPPY_CODEX_PROXY_URL || env.CODEX_PROXY_URL;
  return proxyUrl ? { ...env, HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, http_proxy: proxyUrl, https_proxy: proxyUrl } : env;
}

const CODEX_QUOTA_PROBE_READ_TIMEOUT_MS = 20_000;
// Reserve post-read budget for child shutdown (up to 5s) + bounded credential sync / quota report.
const CODEX_QUOTA_PROBE_END_TO_END_RESERVE_MS = 15_000;
const CODEX_QUOTA_PROBE_MIN_READ_BUDGET_MS = 1_000;

function runWithDeadline<T>(
  deadlineMs: number | undefined,
  invoke: (options?: { timeoutMs?: number; signal?: AbortSignal }) => Promise<T>,
): Promise<T> {
  if (deadlineMs === undefined) {
    return invoke();
  }
  const remaining = deadlineMs - Date.now();
  if (remaining <= 0) {
    return Promise.reject(new Error('Codex quota probe exceeded end-to-end RPC deadline'));
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Codex quota probe exceeded end-to-end RPC deadline'));
    }, remaining);
    timer.unref?.();
  });
  return Promise.race([
    invoke({ timeoutMs: Math.min(10_000, remaining), signal: controller.signal }),
    timeoutPromise,
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function createDeadlineScopedApi(api: AccountApi, deadlineMs?: number): AccountApi {
  if (deadlineMs === undefined) return api;
  return {
    redeemCodexSessionGrant: (req) => runWithDeadline(deadlineMs, (opts) => api.redeemCodexSessionGrant(req, opts)),
    attachCodexSession: (launchId, req) => api.attachCodexSession(launchId, req),
    updateCodexAccountCredential: (id, req) => runWithDeadline(deadlineMs, (opts) => api.updateCodexAccountCredential(id, req, opts)),
    reportCodexAccountQuota: (id, req) => runWithDeadline(deadlineMs, (opts) => api.reportCodexAccountQuota(id, req, opts)),
    ...(api.reportCodexAccountQuotaProbe ? {
      reportCodexAccountQuotaProbe: (id, req) => runWithDeadline(deadlineMs, (opts) => api.reportCodexAccountQuotaProbe!(id, req, opts)),
    } : {}),
    reportCodexAccountStatus: (id, req) => runWithDeadline(deadlineMs, (opts) => api.reportCodexAccountStatus(id, req, opts)),
    ...(api.createCodexSessionGrant ? {
      createCodexSessionGrant: (req) => api.createCodexSessionGrant!(req),
    } : {}),
    ...(api.readCodexSessionCredential ? {
      readCodexSessionCredential: (launchId, req) => api.readCodexSessionCredential!(launchId, req),
    } : {}),
  };
}

async function readRateLimits(
  environment: NodeJS.ProcessEnv,
  markObserved: (observedAt: number) => void,
  timeoutMs: number = CODEX_QUOTA_PROBE_READ_TIMEOUT_MS,
): Promise<CodexAccountRateLimitsResponse> {
  const effectiveTimeoutMs = Math.min(CODEX_QUOTA_PROBE_READ_TIMEOUT_MS, Math.max(CODEX_QUOTA_PROBE_MIN_READ_BUDGET_MS, timeoutMs));
  const client = new CodexAppServerClient(undefined, { type: 'spawn' }, environment);
  const abortController = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        // Synchronously abort connect() (including `--version`) before settling the race
        // so connect() can never resume and spawn app-server after disconnect() returns.
        abortController.abort();
        reject(new Error(`Codex quota probe timed out after ${effectiveTimeoutMs}ms`));
      }, effectiveTimeoutMs);
      timer.unref?.();
    });
    return await Promise.race([
      (async () => {
        await client.connect({ signal: abortController.signal });
        const response = await client.readAccountRateLimits();
        // Stamp exact response arrival BEFORE waiting for child process shutdown.
        markObserved(Date.now());
        return response;
      })(),
      timeoutPromise,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    abortController.abort();
    try { await client.disconnect({ waitForExit: true }); }
    catch { throw new ProbeShutdownError('Codex probe shutdown could not be confirmed'); }
  }
}

export type CodexQuotaProbeResult = { type: 'success'; accepted: boolean } | { type: 'error'; errorMessage: string };

export type CodexQuotaProbeObserver = (info: {
  profileId: string;
  limits: CodexAccountRateLimitsResponse;
  observedAt: number;
  accepted: boolean;
}) => Promise<void> | void;

/** Reads account rate limits without starting a Codex turn or spending model tokens. */
export async function refreshCodexAccountQuota(
  api: AccountApi,
  machineId: string,
  grant: string,
  onLimitsObserved?: CodexQuotaProbeObserver,
  options?: { deadlineMs?: number },
): Promise<CodexQuotaProbeResult> {
  return withCodexQuotaProbe(
    api,
    machineId,
    grant,
    (env, markObserved) => {
      const remaining = options?.deadlineMs !== undefined
        ? options.deadlineMs - Date.now() - CODEX_QUOTA_PROBE_END_TO_END_RESERVE_MS
        : CODEX_QUOTA_PROBE_READ_TIMEOUT_MS;
      if (remaining < CODEX_QUOTA_PROBE_MIN_READ_BUDGET_MS) {
        return Promise.reject(new Error('Codex quota probe exceeded end-to-end RPC deadline before spawning'));
      }
      return readRateLimits(env, markObserved, remaining);
    },
    onLimitsObserved,
    options,
  );
}

/** Keep credential finalization independent from rate-limit reads, reporting, and state publishing. */
export async function withCodexQuotaProbe(
  api: AccountApi, machineId: string, grant: string,
  readLimits: (
    environment: NodeJS.ProcessEnv,
    markObserved: (observedAt: number) => void,
  ) => Promise<CodexAccountRateLimitsResponse>,
  onLimitsObserved?: CodexQuotaProbeObserver,
  options?: { deadlineMs?: number },
): Promise<CodexQuotaProbeResult> {
  const scopedApi = createDeadlineScopedApi(api, options?.deadlineMs);
  let launch: CodexAccountLaunch | undefined;
  let result: CodexQuotaProbeResult;
  let observed: { profileId: string; limits: CodexAccountRateLimitsResponse; observedAt: number; accepted: boolean } | undefined;
  try {
    launch = await prepareCodexQuotaProbe(scopedApi, machineId, grant);
    let capturedObservedAt: number | null = null;
    const markObserved = (timestamp: number) => {
      if (capturedObservedAt === null && Number.isFinite(timestamp)) {
        capturedObservedAt = timestamp;
      }
    };
    const limits = await readLimits(applyCodexNetworkEnv(launch.environment(process.env)), markObserved);
    const observedAt = capturedObservedAt ?? Date.now();
    await launch.syncProbeCredential();
    const isAccountLevel = Boolean(limits?.rateLimits && (limits.rateLimits.limitId == null || limits.rateLimits.limitId === 'codex'));
    try {
      const { accepted } = await launch.reportQuotaProbe(limits, observedAt);
      observed = { profileId: launch.profileId, limits, observedAt, accepted };
      result = { type: 'success', accepted };
    } catch (reportError) {
      // Even when weekly reporting fails (or no weekly window was returned), preserve any valid
      // account-level 5h reading with accepted=false so weekly stays untouched after cleanup.
      if (isAccountLevel) {
        observed = { profileId: launch.profileId, limits, observedAt, accepted: false };
      }
      throw reportError;
    }
  } catch (error) {
    if (error instanceof ProbeShutdownError) {
      // Keep the home active: neither cleanup nor the background drainer may race a producer.
      return { type: 'error', errorMessage: 'Codex probe shutdown could not be confirmed. Its login files have been preserved on this device.' };
    }
    result = { type: 'error', errorMessage: 'Unable to refresh this Codex account quota. Check that the bound device and account are available, then try again.' };
  }
  if (launch && !await finishCodexQuotaProbe(launch)) {
    return { type: 'error', errorMessage: 'Codex login recovery is pending on this device. The login has been preserved and Paws will retry saving it automatically.' };
  }
  // Decouple state publishing from credential finalization so a slow daemon state ACK
  // never blocks cleaning up the temporary probe home.
  if (observed && onLimitsObserved) {
    try {
      void Promise.resolve(onLimitsObserved(observed)).catch(() => undefined);
    } catch {
      // Ignore synchronous observer errors after probe finalization.
    }
  }
  return result;
}
