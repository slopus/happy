import { createSessionWriteScopeContinuation } from './sessionWriteScopeContinuation';
import { execFile } from 'node:child_process';
import { ScopeJournal } from './sessionWriteScopeJournal';
import { join } from 'node:path';
import { createHash, createPublicKey, randomUUID, timingSafeEqual } from 'node:crypto';
import { userInfo } from 'node:os';
import { SandboxConfigSchema } from '@/persistence';
import type { TrackedSession } from './types';
import { SessionWriteScopeBroker } from './sessionWriteScope';
import { canonicalizeSessionWriteRoot } from './sessionWriteScopePaths';
import { confirmScopeProfile, replaceSessionWriteScope, scopeSandboxEnvironment } from './sessionWriteScopeRestart';
import { hasReliableResumeBaseline } from './reconnectSessionEnv';
import { logger } from '@/ui/logger';
import { configuration } from '@/configuration';
import { readMachineSandboxPolicyMode, sandboxTrustFloorPaths } from '@/sandbox/sandboxPolicy';
import { ScopeReportAuthority } from './sessionWriteScopeReports';
import type { ManagedReportClaim } from './controlServer';
import { StandaloneLaunchControl } from './standaloneLaunchControl';

export function isSessionWriteScopeLaunch(input: { provider: string; userHomeDir?: string; sandboxConfig?: string }): boolean {
  if (!['codex', 'claude'].includes(input.provider) || input.userHomeDir || !input.sandboxConfig) return false;
  try {
    const config = SandboxConfigSchema.parse(JSON.parse(input.sandboxConfig));
    return config.enabled && !config.checkpointProtection;
  } catch { return false; }
}

// A nested Seatbelt denial happens before the provider starts. Detect it before the
// daemon announces a session. Never disable write scope or replace the actual profile check.
function probeMacSandboxApplication(): Promise<{ code: unknown; stderr: string }> {
  return new Promise(resolve => {
    execFile('/usr/bin/sandbox-exec', [
      '-p', '(version 1)(deny default)(allow process-exec (literal "/usr/bin/true"))(allow file-read*)', '/usr/bin/true',
    ], { cwd: '/', env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, timeout: 3000, maxBuffer: 8192, windowsHide: true },
    (error, _stdout, stderr) => resolve({ code: error?.code ?? 0, stderr }));
  });
}

export async function scopedMacLaunchRefusal(scope: string | undefined, platform = process.platform, probe = probeMacSandboxApplication) {
  if (platform !== 'darwin' || scope !== '1') return;
  try {
    const { code, stderr } = await probe();
    if (code === 71 && stderr.trim() === 'sandbox-exec: sandbox_apply: Operation not permitted') {
      return { type: 'error' as const, errorMessage: 'macOS가 프로젝트 격리 실행을 거부했습니다. Saycode를 완전히 종료한 뒤 Finder나 Dock에서 다시 열고 프로젝트 대화를 시작해 주세요. (PROJECT_SANDBOX_APPLY_DENIED)' };
    }
  } catch { /* An inconclusive probe leaves the mandatory child check in charge. */ }
  return undefined;
}

export async function supportsSessionWriteScopePlatform(platform: NodeJS.Platform, probeLinux = () => new Promise<boolean>(resolve => {
  execFile('/usr/bin/bwrap', ['--ro-bind', '/', '/', '--proc', '/proc', '--dev', '/dev',
    '--unshare-user', '--unshare-pid', '--unshare-net', '--die-with-parent', '--', '/bin/true'],
    { timeout: 5000, maxBuffer: 8192, env: { PATH: '/usr/bin:/bin' } }, error => resolve(!error));
})) {
  if (platform === 'darwin') return true;
  if (platform !== 'linux') return false;
  try { return await probeLinux(); } catch { return false; }
}

export async function createSessionWriteScopeRuntime(input: {
  machineId: string; env: NodeJS.ProcessEnv; managed: boolean;
  findSession: (id: string) => TrackedSession | undefined;
  preserve: (session: TrackedSession) => boolean;
  readToken?: (session: TrackedSession) => Promise<string | null>;
  resume: (id: string, environment: Record<string, string>, validate: () => Promise<void>) => Promise<{ type: string }>;
}) {
  if (input.managed || readMachineSandboxPolicyMode() !== 'owner-choice'
    || input.env.HAPPY_WRITE_SCOPE_HOST_VERSION !== '1') return null;
  if (!await supportsSessionWriteScopePlatform(process.platform)) return null;
  const accountId = input.env.HAPPY_WRITE_SCOPE_HOST_ACCOUNT_ID;
  const incarnation = input.env.HAPPY_WRITE_SCOPE_HOST_INCARNATION;
  const publicPem = input.env.HAPPY_WRITE_SCOPE_HOST_PUBLIC_KEY;
  if (!accountId || !incarnation || !publicPem) return null;
  const publicKey = createPublicKey(publicPem);
  if (publicKey.asymmetricKeyType !== 'ed25519') return null;
  const hostProtected = JSON.parse(input.env.HAPPY_WRITE_SCOPE_HOST_PROTECTED_ROOTS ?? '[]') as unknown;
  if (!Array.isArray(hostProtected) || hostProtected.some(path => typeof path !== 'string')) return null;
  const home = userInfo().homedir;
  const protectedRoots = [...hostProtected as string[], ...sandboxTrustFloorPaths({ homeDir: home, daemonHappyHomeDir: configuration.happyHomeDir })];
  const confirmations = new Map<string, { sessionId: string; digest: string; resolve: (value: boolean) => void }>();
  const reports = new ScopeReportAuthority();
  const applyingSessions = new Set<string>();
  const resolveTarget = (id: string) => {
    const session = input.findSession(id);
    if (!session || session.startedBy !== 'daemon' || !session.childProcess
      || !['codex', 'claude'].includes(session.happySessionMetadataFromLocalWebhook?.flavor ?? '') || !session.encryption
      || session.agentEnvironment?.HAPPY_WRITE_SCOPE_SESSION !== '1'
      || !reports.authenticated(session.pid, id)
      || !hasReliableResumeBaseline({ reportedSeq: session.runtime?.lastProcessedSeq, persistedSeq: session.persistedLastProcessedSeq })
      || !session.directory || !session.agentEnvironment?.HAPPY_PROJECT_SANDBOX_CONFIG) return null;
    const config = SandboxConfigSchema.parse(JSON.parse(session.agentEnvironment.HAPPY_PROJECT_SANDBOX_CONFIG));
    if (!isSessionWriteScopeLaunch({ provider: session.happySessionMetadataFromLocalWebhook!.flavor!, userHomeDir: session.userHomeDir,
      sandboxConfig: session.agentEnvironment.HAPPY_PROJECT_SANDBOX_CONFIG })) return null;
    return { session, config };
  };
  const journal = new ScopeJournal(join(configuration.happyHomeDir, 'session-write-scope.json'), accountId, input.machineId);
  const recovered = await journal.recover();
  const launchControl = await StandaloneLaunchControl.open(incarnation);
  const launches = new Map<number, string>();
  const continuation = input.env.HAPPY_WRITE_SCOPE_HOST_CONTINUATION === '1' && input.readToken
    ? createSessionWriteScopeContinuation({ serverUrl: configuration.serverUrl,
      findSession: id => resolveTarget(id)?.session, list: id => broker.list(id), readToken: input.readToken,
      log: message => logger.debug(message) }) : undefined;
  const broker: SessionWriteScopeBroker = new SessionWriteScopeBroker({
    requested: request => continuation?.capture(request),
    applied: request => continuation?.applied(request),
    changed: requests => journal.write([...recovered, ...requests]),
    accountId, machineId: input.machineId, incarnation, publicKey,
    resolveSession: async id => {
      const target = resolveTarget(id);
      return target ? { projectRoot: target.session.directory!, generation: String(target.session.pid) } : null;
    },
    readiness: input.env.HAPPY_WRITE_SCOPE_HOST_DEFERRED === '1' ? request => {
      const session = input.findSession(request.sessionId);
      if (!session || String(session.pid) !== request.generation || session.directory !== request.projectRoot) {
        throw new Error('SESSION_SCOPE_CHANGED');
      }
      const runtime = session.runtime;
      if (!runtime || !reports.authenticated(session.pid, request.sessionId)) return 'SCOPE_WAITING_STATE';
      if (runtime.pendingUserInput) return 'SCOPE_WAITING_INPUT';
      if (runtime.hasOpenToolCall) return 'SCOPE_WAITING_TOOL';
      if (runtime.thinking) return 'SCOPE_WAITING_TURN';
      return undefined;
    } : undefined,
    canonicalize: path => canonicalizeSessionWriteRoot(path, { home, protectedRoots }),
    apply: async (request, roots) => {
      const target = resolveTarget(request.sessionId);
      if (!target || String(target.session.pid) !== request.generation) throw new Error('SESSION_SCOPE_CHANGED');
      const runtime = target.session.runtime;
      // Never interrupt in-flight tool/output work; an agent asks and then parks its turn.
      const busy = !runtime || runtime.thinking || runtime.hasOpenToolCall || runtime.pendingUserInput === true;
      const environment = scopeSandboxEnvironment(target.config, roots, request.projectRoot);
      const token = randomUUID();
      const digest = createHash('sha256').update(environment.HAPPY_PROJECT_SANDBOX_CONFIG).digest('hex');
      const confirmation = new Promise<boolean>(resolve => confirmations.set(token, { sessionId: request.sessionId, digest, resolve }));
      const timer = setTimeout(() => confirmations.get(token)?.resolve(false), 110000);
      applyingSessions.add(request.sessionId);
      try {
        const result = await replaceSessionWriteScope({ busy, child: target.session.childProcess!,
          preserve: () => input.preserve(target.session),
          drain: async () => {
            const launchId = launches.get(target.session.pid);
            if (!launchId) return false;
            const deadline = performance.now() + 30000;
            const proof = await launchControl.drain(launchId, new AbortController().signal,
              { remainingMs: () => Math.max(0, deadline - performance.now()) });
            return proof.stored && proof.releaseAcknowledged && input.preserve(target.session);
          },
          resume: env => input.resume(request.sessionId, env, async () => {
            for (const root of roots) {
              const checked = await canonicalizeSessionWriteRoot(root.root, { home, protectedRoots });
              if (checked.root !== root.root || checked.identity !== root.identity
                || JSON.stringify(checked.floor) !== JSON.stringify(root.floor)) throw new Error('WRITE_SCOPE_CHANGED');
            }
            if (request.expiresAt <= Date.now()) throw new Error('REQUEST_EXPIRED');
          }), waitForProfile: async () => {
            if (!await confirmScopeProfile(input.findSession(request.sessionId)?.childProcess, confirmation)) throw new Error('SCOPE_PROFILE_TIMEOUT');
            const renewed = resolveTarget(request.sessionId);
            const child = renewed?.session.childProcess;
            return Boolean(renewed && String(renewed.session.pid) !== request.generation
              && child?.exitCode === null && child.signalCode === null);
          },
          environment: { ...environment, HAPPY_WRITE_SCOPE_APPLY_TOKEN: token, HAPPY_WRITE_SCOPE_PROFILE_DIGEST: digest } });
        const launchId = launches.get(target.session.pid);
        if (input.env.HAPPY_WRITE_SCOPE_HOST_DEFERRED === '1' && result.error === 'SCOPE_DRAIN_UNCONFIRMED'
          && launchId && launchControl.canRetry(launchId)) throw new Error('SCOPE_DRAIN_RETRY_SAFE');
        return result;
      } finally { clearTimeout(timer); confirmations.delete(token); applyingSessions.delete(request.sessionId); }
    },
  });
  let closed = false;
  const flush = () => { if (closed) return; void broker.flush().then(() => continuation?.flush()).catch(() => logger.debug('[write-scope] status persistence failed')); };
  const watchdog = setInterval(flush, 500); watchdog.unref?.();
  return {
    broker,
    prepareReports: (sessionId?: string) => {
      const launchId = randomUUID(), bootstrap = launchControl.reserve(launchId);
      const report = reports.prepare(sessionId, bootstrap);
      return { environment: report.environment, attach: (child: NonNullable<TrackedSession['childProcess']>) => {
        report.attach(child); launches.set(child.pid!, launchId);
        const forget = () => { launches.delete(child.pid!); launchControl.forget(launchId); };
        child.once('exit', forget); child.once('error', forget);
      } };
    },
    close: () => { closed = true; continuation?.close(); clearInterval(watchdog); return launchControl.close(); },
    verifyReport: (claim: ManagedReportClaim) => {
      const verified = reports.verify(claim, input.findSession(claim.sessionId)?.agentEnvironment?.HAPPY_WRITE_SCOPE_SESSION === '1');
      if (verified) setImmediate(flush).unref?.();
      return verified;
    },
    list: (id: string) => [...recovered.filter(request => request.sessionId === id), ...broker.list(id)],
    capabilities: { sessionWriteScope: { version: 1, agents: ['codex', 'claude'], lifetime: 'session', incarnation, accountId,
      machineId: input.machineId, hostKey: createHash('sha256').update(publicPem).digest('hex') } },
    confirm(value: { token: string; sessionId: string; digest: string; pid: number }): boolean {
      const claim = confirmations.get(value.token);
      const session = input.findSession(value.sessionId);
      if (!claim || claim.sessionId !== value.sessionId || session?.pid !== value.pid
        || claim.digest.length !== value.digest.length
        || !timingSafeEqual(Buffer.from(claim.digest), Buffer.from(value.digest))) return false;
      claim.resolve(true); confirmations.delete(value.token); return true;
    },
    isApplying(id: string) { return applyingSessions.has(id); },
    sessionEnded(id: string) { if (!applyingSessions.has(id)) { broker.sessionEnded(id); continuation?.sessionEnded(id); } },
  };
}
export type SessionWriteScopeRuntime = NonNullable<Awaited<ReturnType<typeof createSessionWriteScopeRuntime>>>;
