import { afterEach, describe, expect, it, vi } from 'vitest';

import { startDaemonControlServer } from './controlServer';
import { callDelegationBatchDaemon } from './controlClient';
import { createDelegationBatchControlHandler, delegationBatchControlProof } from './delegation/batchAuth';
import { createSessionMailboxControlHandler, sessionMailControlProof } from './sessionMailbox/auth';

describe('startDaemonControlServer', () => {
  let stopServer: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (stopServer) {
      await stopServer();
      stopServer = null;
    }
  });

  it('only forwards authenticated Antigravity resume requests for the selected worker', async () => {
    const resumeAntigravity = vi.fn().mockResolvedValue({ type: 'success', sessionId: 'original' });
    const { port, stop } = await startDaemonControlServer({
      getChildren: () => [], stopSession: () => false, spawnSession: vi.fn(),
      requestShutdown: () => {}, onHappySessionWebhook: () => {},
      sessionAutoResume: { authorize: value => value === 'test-proof', resumeAntigravity,
        onTurnFailed: vi.fn(), onTurnCompleted: vi.fn() },
    });
    stopServer = stop;
    const send = (authorization: string, pid: number) => fetch(`http://127.0.0.1:${port}/resume-antigravity`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', authorization },
      body: JSON.stringify({ sessionId: 'original', expectedWorkerPid: pid }),
    });
    expect((await send('', 42)).status).toBe(403);
    expect((await send('test-proof', 0)).status).toBe(400);
    expect(await (await send('test-proof', 42)).json()).toEqual({ type: 'success', sessionId: 'original' });
    expect(resumeAntigravity).toHaveBeenCalledOnce();
    expect(resumeAntigravity).toHaveBeenCalledWith('original', 42);
  });

  it('rejects retired Personal spawn requests without dispatching any worker', async () => {
    const spawnSession = vi.fn();
    const { port, stop } = await startDaemonControlServer({
      getChildren: () => [],
      stopSession: () => false,
      spawnSession,
      requestShutdown: () => {},
      onHappySessionWebhook: () => {},
    });
    stopServer = stop;

    const response = await fetch(`http://127.0.0.1:${port}/spawn-session`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ directory: '/repo', agent: 'personal' }),
    });

    expect(response.status).toBe(400);
    expect(spawnSession).not.toHaveBeenCalled();
  });

  it('forwards resume ids from local spawn requests', async () => {
    const spawnSession = vi.fn().mockResolvedValue({
      type: 'success',
      sessionId: 'happy-session-123',
    });
    const { port, stop } = await startDaemonControlServer({
      getChildren: () => [],
      stopSession: () => false,
      spawnSession,
      requestShutdown: () => {},
      onHappySessionWebhook: () => {},
    });
    stopServer = stop;

    const response = await fetch(`http://127.0.0.1:${port}/spawn-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        directory: '/repo',
        agent: 'claude',
        resumeClaudeSessionId: '93a9705e-bc6a-406d-8dce-8acc014dedbd',
      }),
    });

    expect(response.ok).toBe(true);
    expect(spawnSession).toHaveBeenCalledWith({
      directory: '/repo',
      agent: 'claude',
      resumeClaudeSessionId: '93a9705e-bc6a-406d-8dce-8acc014dedbd',
      sessionId: undefined,
      environmentVariables: undefined,
    });
  });

  it.each(['low', 'persistent'])('validates and forwards Codex model and effort from local spawn requests (effort=%s)', async (effort) => {
    const spawnSession = vi.fn().mockResolvedValue({
      type: 'success',
      sessionId: 'happy-session-123',
    });
    const { port, stop } = await startDaemonControlServer({
      getChildren: () => [],
      stopSession: () => false,
      spawnSession,
      requestShutdown: () => {},
      onHappySessionWebhook: () => {},
    });
    stopServer = stop;

    const response = await fetch(`http://127.0.0.1:${port}/spawn-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        directory: '/repo',
        agent: 'codex',
        model: 'gpt-5.6-luna',
        effort,
      }),
    });

    expect(response.ok).toBe(true);
    expect(spawnSession).toHaveBeenCalledWith(expect.objectContaining({
      directory: '/repo',
      agent: 'codex',
      model: 'gpt-5.6-luna',
      effort,
    }));
  });
  it.each(['/independent-session', '/independent-session/v2'])('validates an independent task with parent context at %s', async path => {
    const launchIndependentSession = vi.fn(async () => ({ success: true, sessionId: 'child', title: 'Task' }));
    const { port, stop } = await startDaemonControlServer({
      getChildren: () => [], stopSession: () => false, spawnSession: vi.fn(),
      launchIndependentSession, requestShutdown: () => {}, onHappySessionWebhook: () => {},
    });
    stopServer = stop;
    const task = { requestId: 'id', title: 'Task', prompt: 'Read files', model: 'provider/foo', effort: 'ultra' };
    const context = { permissionMode: 'read-only', appendSystemPrompt: 'User custom instructions', currentModel: 'native', currentEffort: null };
    const post = (body: unknown) => fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    expect(await (await post({ parentSessionId: 'parent', ...task, context })).json()).toEqual({ success: true, sessionId: 'child', title: 'Task' });
    expect(launchIndependentSession).toHaveBeenCalledWith('parent', task, context);
    expect((await post({ parentSessionId: 'parent', ...task, prompt: '' })).status).toBe(400);
    for (const invalid of [{ model: '   ' }, { effort: '' }, { model: 'x'.repeat(513) }, { effort: 1 }]) {
      expect((await post({ parentSessionId: 'parent', ...task, ...invalid })).status).toBe(400);
    }
    expect(launchIndependentSession).toHaveBeenCalledTimes(1);
  });

  it('passes a verified selection or a failure to the startup handler, rejecting ambiguous receipts', async () => {
    const onHappySessionWebhook = vi.fn();
    const { port, stop } = await startDaemonControlServer({
      getChildren: () => [], stopSession: () => false, spawnSession: vi.fn(),
      requestShutdown: () => {}, onHappySessionWebhook,
    });
    stopServer = stop;
    const post = (independentSelection: unknown) => fetch(`http://127.0.0.1:${port}/session-started`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'worker', metadata: { hostPid: 123 }, independentSelection }),
    });
    for (const receipt of [{ model: 'native', effort: 'ultra' }, { error: 'unsupported' }]) {
      expect((await post(receipt)).ok).toBe(true);
      expect(onHappySessionWebhook).toHaveBeenLastCalledWith('worker', { hostPid: 123 }, undefined, undefined, receipt);
    }
    expect((await post({ error: 'unsupported', model: 'other' })).status).toBe(400);
    expect((await post({ effort: 'ultra' })).status).toBe(400);
    expect(onHappySessionWebhook).toHaveBeenCalledTimes(2);
  });

  it('authenticates, limits payload size, validates and routes /session-mail/* local control endpoints', async () => {
    const handlers = {
      listLinkedSessions: vi.fn(async () => ({ success: true, sessionId: 'parent', sessions: [] })),
      sendMessage: vi.fn(async () => ({ success: true, delivered: true, mailId: 'mail_1', toSessionId: 'child', hopCount: 1 })),
      reportTaskDone: vi.fn(async () => ({ success: true, delivered: true, mailId: 'mail_2', toSessionId: 'parent', hopCount: 1 })),
      reportMilestone: vi.fn(async () => ({ success: true, delivered: true, mailId: 'mail_3', toSessionId: 'parent', hopCount: 0 })),
      setKeepOpen: vi.fn(async () => ({ success: true, sessionId: 'child', keepOpen: true })),
      recordActivity: vi.fn(async () => ({ success: true })),
    };
    const token = 'daemon-secret-token';
    const authHeader = `PawsMail ${sessionMailControlProof(token)}`;
    const { port, stop } = await startDaemonControlServer({
      getChildren: () => [], stopSession: () => false, spawnSession: vi.fn(),
      sessionMailbox: createSessionMailboxControlHandler(token, handlers),
      requestShutdown: () => {}, onHappySessionWebhook: () => {},
    });
    stopServer = stop;
    const post = (path: string, body: unknown, authorization?: string) => fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
      body: JSON.stringify(body),
    });

    // Missing or invalid Authorization header is rejected with HTTP 401 before touching handlers
    expect((await post('/session-mail/list', { sessionId: 'parent' })).status).toBe(401);
    expect((await post('/session-mail/send', { fromSessionId: 'parent', requestId: 'r1', toSessionId: 'child', subject: 'Hi', body: 'Hello' }, 'PawsMail wrong')).status).toBe(401);
    expect((await post('/session-mail/keep-open', { sessionId: 'child', keepOpen: true })).status).toBe(401);
    expect(handlers.listLinkedSessions).not.toHaveBeenCalled();
    expect(handlers.sendMessage).not.toHaveBeenCalled();
    expect(handlers.setKeepOpen).not.toHaveBeenCalled();

    // Valid HMAC authorization routes through to handlers
    expect(await (await post('/session-mail/list', { sessionId: 'parent' }, authHeader)).json()).toEqual({ success: true, sessionId: 'parent', sessions: [] });
    expect(await (await post('/session-mail/send', { fromSessionId: 'parent', requestId: 'r1', toSessionId: 'child', subject: 'Hi', body: 'Hello' }, authHeader)).json()).toMatchObject({ success: true, delivered: true, mailId: 'mail_1' });
    expect(await (await post('/session-mail/report-done', { fromSessionId: 'child', requestId: 'r2', status: 'succeeded', summary: 'Done' }, authHeader)).json()).toMatchObject({ success: true, delivered: true, mailId: 'mail_2' });
    expect(await (await post('/session-mail/keep-open', { sessionId: 'child', keepOpen: true }, authHeader)).json()).toEqual({ success: true, sessionId: 'child', keepOpen: true });
    expect(await (await post('/session-mail/activity', { sessionId: 'child', source: 'human', occurredAt: 1700000000000 }, authHeader)).json()).toEqual({ success: true });

    // Invalid payloads rejected with HTTP 400 without invoking handler
    expect((await post('/session-mail/send', { fromSessionId: 'parent', requestId: 'r1', toSessionId: 'child', subject: '', body: 'Hello' }, authHeader)).status).toBe(400);
    expect((await post('/session-mail/report-done', { fromSessionId: 'child', requestId: 'r2', status: 'invalid', summary: 'Done' }, authHeader)).status).toBe(400);
    // Oversized payload rejected by route bodyLimit with HTTP 413
    expect((await post('/session-mail/list', { sessionId: 'a'.repeat(20 * 1024) }, authHeader)).status).toBe(413);
    expect(handlers.sendMessage).toHaveBeenCalledTimes(1);
    expect(handlers.reportTaskDone).toHaveBeenCalledTimes(1);
  });

  it('P1-1 & P1-F: authenticates /delegation-batch with per-session proof for dataKey & legacy sessions and blocks spoofing', async () => {
    const token = 'daemon-secret-token';
    const parentKey = new Uint8Array(32).fill(0x11);
    const otherSessionKey = new Uint8Array(32).fill(0x22);
    const sharedLegacyMaster = new Uint8Array(32).fill(0x99);
    const legacyParentSecret = 'a'.repeat(64);
    const legacyChildSecret = 'b'.repeat(64);
    const sessions = new Map<string, { encryptionKey: Uint8Array; encryptionVariant: 'legacy' | 'dataKey'; controlSecret?: string; delegated?: boolean }>([
      ['parent-1', { encryptionKey: parentKey, encryptionVariant: 'dataKey' }],
      ['child-1', { encryptionKey: otherSessionKey, encryptionVariant: 'dataKey', delegated: true }],
      ['legacy-parent', { encryptionKey: sharedLegacyMaster, encryptionVariant: 'legacy', controlSecret: legacyParentSecret }],
      ['legacy-no-secret', { encryptionKey: sharedLegacyMaster, encryptionVariant: 'legacy' }],
      ['legacy-child', { encryptionKey: sharedLegacyMaster, encryptionVariant: 'legacy', controlSecret: legacyChildSecret, delegated: true }],
    ]);
    const handleBatch = vi.fn(async () => ({ success: true, batches: [] }));
    const { port, stop } = await startDaemonControlServer({
      getChildren: () => [],
      stopSession: () => false,
      spawnSession: vi.fn(),
      delegationBatch: createDelegationBatchControlHandler({
        token,
        resolveSessionAuth: id => sessions.get(id) ?? null,
        handle: handleBatch,
      }),
      requestShutdown: () => {},
      onHappySessionWebhook: () => true,
    });
    stopServer = stop;

    const post = (body: unknown, authorization?: string, path = '/delegation-batch') => fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
      body: JSON.stringify(body),
    });

    // /session-started NEVER echoes controlSecret over HTTP (it is injected only via daemon child env at spawn time).
    const startedRes = await post({ sessionId: 'legacy-parent', metadata: { hostPid: process.pid } }, undefined, '/session-started');
    expect(startedRes.status).toBe(200);
    expect(await startedRes.json()).toEqual({ status: 'ok' });

    const validParentAuth = `PawsBatch ${delegationBatchControlProof({ token, sessionId: 'parent-1', encryptionVariant: 'dataKey', sessionEncryptionKey: parentKey })}`;
    const childKeySpoofingParentAuth = `PawsBatch ${delegationBatchControlProof({ token, sessionId: 'parent-1', encryptionVariant: 'dataKey', sessionEncryptionKey: otherSessionKey })}`;
    const childOwnAuth = `PawsBatch ${delegationBatchControlProof({ token, sessionId: 'child-1', encryptionVariant: 'dataKey', sessionEncryptionKey: otherSessionKey })}`;
    const validLegacyParentAuth = `PawsBatch ${delegationBatchControlProof({ token, sessionId: 'legacy-parent', encryptionVariant: 'legacy', controlSecret: legacyParentSecret })}`;
    const legacyChildSpoofingParentAuth = `PawsBatch ${delegationBatchControlProof({ token, sessionId: 'legacy-parent', encryptionVariant: 'legacy', controlSecret: legacyChildSecret })}`;

    // Legacy proof MUST NOT be derivable without a per-session controlSecret!
    expect(delegationBatchControlProof({ token, sessionId: 'legacy-no-secret', encryptionVariant: 'legacy', sessionEncryptionKey: sharedLegacyMaster })).toBeUndefined();

    // Missing header, wrong key, delegated child, and legacy spoofing ALL fail 401!
    expect((await post({ action: 'list', parentSessionId: 'parent-1' })).status).toBe(401);
    expect((await post({ action: 'list', parentSessionId: 'parent-1' }, 'PawsBatch not-hex')).status).toBe(401);
    expect((await post({ action: 'list', parentSessionId: 'parent-1' }, childKeySpoofingParentAuth)).status).toBe(401);
    expect((await post({ action: 'list', parentSessionId: 'parent-1' }, childOwnAuth)).status).toBe(401);
    expect((await post({ action: 'list', parentSessionId: 'child-1' }, childOwnAuth)).status).toBe(401);
    expect((await post({ action: 'list', parentSessionId: 'legacy-parent' }, legacyChildSpoofingParentAuth)).status).toBe(401);
    const legacyNoSecretRes = await post({ action: 'list', parentSessionId: 'legacy-no-secret' }, validLegacyParentAuth);
    expect(legacyNoSecretRes.status).toBe(401);
    expect((await legacyNoSecretRes.json() as { error?: string }).error).toMatch(/Legacy session requires a daemon-spawned or reconnected session/i);
    expect((await post({ action: 'unknown-session' as any, parentSessionId: 'unknown-session' }, validParentAuth)).status).toBe(400);
    expect((await post({ action: 'list', parentSessionId: 'unknown-session' }, validParentAuth)).status).toBe(401);
    expect(handleBatch).not.toHaveBeenCalled();

    // Valid dataKey AND valid legacy session-bound proofs succeed!
    const okDataKey = await post({ action: 'list', parentSessionId: 'parent-1' }, validParentAuth);
    expect(okDataKey.status).toBe(200);
    expect(await okDataKey.json()).toEqual({ success: true, batches: [] });
    const okLegacy = await post({ action: 'list', parentSessionId: 'legacy-parent' }, validLegacyParentAuth);
    expect(okLegacy.status).toBe(200);
    expect(handleBatch).toHaveBeenCalledTimes(2);

    // Invalid body with valid auth format fails 400.
    expect((await post({ action: 'invalid', parentSessionId: 'parent-1' }, validParentAuth)).status).toBe(400);

    // P2-2: Missing proof returns actionable legacy guidance directly to callers.
    const missingProof = await callDelegationBatchDaemon('legacy-no-secret', { action: 'list' }, undefined);
    expect(missingProof.success).toBe(false);
    expect(missingProof.error).toMatch(/Legacy shared-key sessions require a daemon-spawned or reconnected session/i);
  });

});
