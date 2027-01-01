import { describe, it, expect } from 'vitest'
import {
  resolveOrphanAdoption,
  collectStartupOrphans,
  resolveTrackedPidOwner,
  resolveRecoveredPendingPromotion,
  decideRecoveredPendingWebhook,
  classifyRecoveredTrackedProcess,
  EXTERNAL_SESSION_STARTED_BY,
  PENDING_SPAWN_OWNER,
} from './orphanAdoption'
import type { PersistedSession } from '@/persistence'
import type { Metadata } from '@/api/types'

const NOW = 1_800_000_000_000

function persisted(overrides: {
  startedBy?: Metadata['startedBy']
  hostPid?: number
  savedAt?: number
} = {}): PersistedSession {
  return {
    encryptionKey: 'a2V5',
    encryptionVariant: 'dataKey',
    seq: 1,
    metadataVersion: 1,
    agentStateVersion: 1,
    savedAt: overrides.savedAt ?? NOW - 60_000,
    metadata: {
      path: '/work/project',
      host: 'test-host',
      ...(overrides.startedBy !== undefined ? { startedBy: overrides.startedBy } : {}),
      ...(overrides.hostPid !== undefined ? { hostPid: overrides.hostPid } : {}),
    } as Metadata,
  }
}

describe('resolveOrphanAdoption', () => {
  const alive = (pid: number) => pid === 4242

  it('adopts a live session that reported its own PID', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      hostPid: 4242,
      persistedSessions: { 'sess-1': persisted({ startedBy: 'terminal' }) },
      isPidAlive: alive,
      now: NOW,
    })

    expect(result.adopted).toBe(true)
    if (!result.adopted) return
    expect(result.session.pid).toBe(4242)
    expect(result.session.happySessionId).toBe('sess-1')
  })

  // The idle guard's local-session protection keys off startedBy !== 'daemon'.
  // Adopting a daemon-spawned session under any other label would make the
  // daemon treat it as a terminal the user is sitting at — protected forever.
  it('restores daemon provenance so the idle guard keeps its meaning', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      hostPid: 4242,
      persistedSessions: { 'sess-1': persisted({ startedBy: 'daemon' }) },
      isPidAlive: alive,
      now: NOW,
    })

    expect(result.adopted && result.session.startedBy).toBe('daemon')
  })

  it('labels a terminal-started session as externally started', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      hostPid: 4242,
      persistedSessions: { 'sess-1': persisted({ startedBy: 'terminal' }) },
      isPidAlive: alive,
      now: NOW,
    })

    expect(result.adopted && result.session.startedBy).toBe(EXTERNAL_SESSION_STARTED_BY)
  })

  // Age drives every reaper policy (min session age, hard cap, empty reap).
  // Restarting the clock on adoption would make a long-lived orphan immortal
  // as long as daemons keep restarting.
  it('keeps the original session age instead of restarting the clock', () => {
    const startedLongAgo = NOW - 15 * 60 * 60 * 1000
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      hostPid: 4242,
      persistedSessions: { 'sess-1': persisted({ savedAt: startedLongAgo }) },
      isPidAlive: alive,
      now: NOW,
    })

    expect(result.adopted && result.startedAt).toBe(startedLongAgo)
  })

  // Older sessions don't send hostPid — fall back to the persisted record.
  it('falls back to the persisted hostPid when the report omits one', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      persistedSessions: { 'sess-1': persisted({ hostPid: 4242 }) },
      isPidAlive: alive,
      now: NOW,
    })

    expect(result.adopted && result.session.pid).toBe(4242)
  })

  it('refuses to adopt a PID that is no longer alive', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      persistedSessions: { 'sess-1': persisted({ hostPid: 9999 }) },
      isPidAlive: alive,
      now: NOW,
    })

    expect(result).toEqual({ adopted: false, reason: 'pid-dead' })
  })

  it('refuses to adopt when no PID can be determined', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      persistedSessions: {},
      isPidAlive: alive,
      now: NOW,
    })

    expect(result).toEqual({ adopted: false, reason: 'no-pid' })
  })

  // A live process reporting its own PID is authoritative even with no
  // persisted record: adopting makes it visible, prunable, and reapable
  // instead of invisible forever. Provenance falls back to the protective side.
  it('adopts a live reporter with no persisted record, conservatively', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      hostPid: 4242,
      persistedSessions: {},
      isPidAlive: alive,
      now: NOW,
    })

    expect(result.adopted).toBe(true)
    if (!result.adopted) return
    expect(result.session.startedBy).toBe(EXTERNAL_SESSION_STARTED_BY)
    expect(result.startedAt).toBe(NOW)
    expect(result.session.happySessionMetadataFromLocalWebhook).toBeUndefined()
  })

  // An adopted session without encryption can never be preserved for resume:
  // preserveSessionForResume bails on it, so the reaper kills it before its
  // cursor reaches disk and every later resume refuses with
  // SESSION_CURSOR_MISSING (2026-08-15 incident).
  it('shouldRestoreEncryptionAndResumeCursorSoTheSessionStaysResumable', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      hostPid: 4242,
      persistedSessions: {
        'sess-1': { ...persisted({ startedBy: 'daemon' }), lastProcessedSeq: 77, userHomeDir: '/tmp/happy-session-9' },
      },
      isPidAlive: alive,
      now: NOW,
    })

    expect(result.adopted).toBe(true)
    if (!result.adopted) return
    expect(result.session.encryption?.encryptionVariant).toBe('dataKey')
    expect(result.session.persistedLastProcessedSeq).toBe(77)
    expect(result.session.userHomeDir).toBe('/tmp/happy-session-9')
  })

  // The reporting process's own PID is ground truth; a 14-day-old persisted
  // record can point at a recycled PID.
  it('prefers the reported PID over the persisted one', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      hostPid: 4242,
      persistedSessions: { 'sess-1': persisted({ hostPid: 1111 }) },
      isPidAlive: (pid) => pid === 4242 || pid === 1111,
      now: NOW,
    })

    expect(result.adopted && result.session.pid).toBe(4242)
  })
})

describe('collectStartupOrphans', () => {
  // A session can be alive but silent (wedged runtime, or simply between
  // reports). The report-driven path never sees it, so startup has to look for
  // it — this is what finally lets the zombie sweep reach a stuck process.
  it('adopts a live persisted session that this daemon is not tracking', async () => {
    const savedAt = NOW - 60_000
    const orphans = await collectStartupOrphans({
      persistedSessions: { 'sess-1': persisted({ hostPid: 4242, savedAt }) },
      trackedPids: new Set<number>(),
      isPidAlive: (pid) => pid === 4242,
      getProcessStartedAt: async () => savedAt - 1_000,
      now: NOW,
    })

    expect(orphans).toHaveLength(1)
    expect(orphans[0]).toMatchObject({ sessionId: 'sess-1', startedAt: savedAt })
    expect(orphans[0].session.pid).toBe(4242)
  })

  it('skips sessions already tracked by this daemon', async () => {
    const savedAt = NOW - 60_000
    expect(await collectStartupOrphans({
      persistedSessions: { 'sess-1': persisted({ hostPid: 4242, savedAt }) },
      trackedPids: new Set([4242]),
      isPidAlive: () => true,
      getProcessStartedAt: async () => savedAt - 1_000,
      now: NOW,
    })).toEqual([])
  })

  it('skips sessions whose process is gone', async () => {
    expect(await collectStartupOrphans({
      persistedSessions: { 'sess-1': persisted({ hostPid: 4242 }) },
      trackedPids: new Set<number>(),
      isPidAlive: () => false,
      getProcessStartedAt: async () => NOW - 120_000,
      now: NOW,
    })).toEqual([])
  })

  // Persisted records live for 14 days, so a recorded PID can belong to an
  // unrelated process by now. A process that started *after* the session record
  // was written cannot be that session — SIGTERM'ing it would kill a bystander.
  it('refuses a PID whose process started after the session was recorded', async () => {
    const savedAt = NOW - 60_000
    expect(await collectStartupOrphans({
      persistedSessions: { 'sess-1': persisted({ hostPid: 4242, savedAt }) },
      trackedPids: new Set<number>(),
      isPidAlive: () => true,
      getProcessStartedAt: async () => savedAt + 1_000,
      now: NOW,
    })).toEqual([])
  })

  it('refuses to adopt when the process start time cannot be read', async () => {
    expect(await collectStartupOrphans({
      persistedSessions: { 'sess-1': persisted({ hostPid: 4242 }) },
      trackedPids: new Set<number>(),
      isPidAlive: () => true,
      getProcessStartedAt: async () => undefined,
      now: NOW,
    })).toEqual([])
  })

  it('skips records that never captured a host PID', async () => {
    expect(await collectStartupOrphans({
      persistedSessions: { 'sess-1': persisted() },
      trackedPids: new Set<number>(),
      isPidAlive: () => true,
      getProcessStartedAt: async () => NOW - 120_000,
      now: NOW,
    })).toEqual([])
  })
})

describe('resolveOrphanAdoption — PID already claimed', () => {
  // pidToTrackedSession is keyed by PID, so adopting a session under a PID that
  // already belongs to a different session silently evicts that session from
  // tracking — turning the fix into the very leak it exists to prevent.
  it('refuses a PID already tracked by a different session', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-new',
      hostPid: 4242,
      persistedSessions: {},
      isPidAlive: () => true,
      trackedPidOwner: (pid) => (pid === 4242 ? 'sess-other' : undefined),
      now: NOW,
    })

    expect(result).toEqual({ adopted: false, reason: 'pid-conflict' })
  })

  it('allows re-adopting the same session under the same PID', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      hostPid: 4242,
      persistedSessions: {},
      isPidAlive: () => true,
      trackedPidOwner: (pid) => (pid === 4242 ? 'sess-1' : undefined),
      now: NOW,
    })

    expect(result.adopted).toBe(true)
  })
})

describe('resolveOrphanAdoption — process this daemon is stopping', () => {
  // 2026-11-10 incident: stop-session sent SIGTERM and dropped the session from
  // tracking, but the exiting process sent one more runtime report. Adopting it
  // made the next resume reuse a process that was already shutting down, and
  // the user's message was lost with it.
  it('refuses to re-adopt a session it just stopped under the same PID', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-1',
      hostPid: 4242,
      persistedSessions: {},
      isPidAlive: () => true,
      stoppedPidOwner: (pid) => (pid === 4242 ? 'sess-1' : undefined),
      now: NOW,
    })

    expect(result).toEqual({ adopted: false, reason: 'pid-stopping' })
  })

  it('still adopts a different session that reports under a stopped PID', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-new',
      hostPid: 4242,
      persistedSessions: {},
      isPidAlive: () => true,
      stoppedPidOwner: (pid) => (pid === 4242 ? 'sess-1' : undefined),
      now: NOW,
    })

    expect(result.adopted).toBe(true)
  })
})

describe('resolveTrackedPidOwner', () => {
  it('reports no owner for an untracked pid', () => {
    expect(resolveTrackedPidOwner(undefined)).toBeUndefined()
  })

  it('reports the happySessionId for a fully tracked pid', () => {
    expect(resolveTrackedPidOwner({ happySessionId: 'sess-1' })).toBe('sess-1')
  })

  // The 2026-08-15 recovery-timeout incident: a daemon-spawned entry is
  // registered before its session-started webhook arrives, so happySessionId
  // is still unset. Reporting undefined here lets a racing runtime report
  // fall through resolveOrphanAdoption's owner check and adopt the pid out
  // from under the pending spawn.
  it('reports a pending-spawn sentinel for a tracked pid with no happySessionId yet', () => {
    expect(resolveTrackedPidOwner({})).toBe(PENDING_SPAWN_OWNER)
  })

  it('the pending-spawn sentinel makes resolveOrphanAdoption refuse the pid', () => {
    const result = resolveOrphanAdoption({
      sessionId: 'sess-racing-report',
      hostPid: 4242,
      persistedSessions: {},
      isPidAlive: () => true,
      trackedPidOwner: (pid) => (pid === 4242 ? resolveTrackedPidOwner({}) : undefined),
      now: NOW,
    })

    expect(result).toEqual({ adopted: false, reason: 'pid-conflict' })
  })
})

describe('resolveRecoveredPendingPromotion', () => {
  const pending = {
    startedBy: 'daemon' as const,
    pid: 4242,
    tmuxSessionId: 'automation:1',
    userHomeDir: '/tmp/happy-session-4242',
  }
  const recoveredIdentity = {
    recoveredPendingStartedAt: 10_000,
    processStartedAt: 9_000,
  }

  it('promotes a recovered daemon spawn when the live reporter owns the same pid', () => {
    const encryption = {
      encryptionKey: new Uint8Array(32).fill(7),
      encryptionVariant: 'dataKey' as const,
      seq: 9,
      metadataVersion: 2,
      agentStateVersion: 3,
    }
    const result = resolveRecoveredPendingPromotion({
      sessionId: 'sess-recovered',
      hostPid: 4242,
      tracked: pending,
      resumable: {
        startedBy: 'persisted',
        pid: 0,
        happySessionId: 'sess-recovered',
        encryption,
        persistedLastProcessedSeq: 41,
      },
      ...recoveredIdentity,
      isPidAlive: () => true,
    })

    expect(result).toEqual({
      promoted: true,
      session: {
        ...pending,
        happySessionId: 'sess-recovered',
        encryption,
        persistedLastProcessedSeq: 41,
      },
    })
  })

  it('does not promote a same-daemon pending spawn that still has a webhook awaiter', () => {
    expect(resolveRecoveredPendingPromotion({
      sessionId: 'sess-racing-report',
      hostPid: 4242,
      tracked: pending,
      isPidAlive: () => true,
      processStartedAt: 9_000,
    })).toEqual({ promoted: false, reason: 'not-recovered-pending' })
  })

  it('does not promote a report for a different pid', () => {
    expect(resolveRecoveredPendingPromotion({
      sessionId: 'sess-other-pid',
      hostPid: 9999,
      tracked: pending,
      ...recoveredIdentity,
      isPidAlive: () => true,
    })).toEqual({ promoted: false, reason: 'pid-mismatch' })
  })

  it('does not promote a dead recovered process', () => {
    expect(resolveRecoveredPendingPromotion({
      sessionId: 'sess-dead',
      hostPid: 4242,
      tracked: pending,
      ...recoveredIdentity,
      isPidAlive: () => false,
    })).toEqual({ promoted: false, reason: 'pid-dead' })
  })

  it('does not promote a process that reused the recovered pid', () => {
    expect(resolveRecoveredPendingPromotion({
      sessionId: 'sess-reused-pid',
      hostPid: 4242,
      tracked: pending,
      recoveredPendingStartedAt: 10_000,
      isPidAlive: () => true,
      processStartedAt: 20_000,
    })).toEqual({ promoted: false, reason: 'pid-reused' })
  })

  it('does not promote when the reporter process start time cannot be verified', () => {
    expect(resolveRecoveredPendingPromotion({
      sessionId: 'sess-unverified-pid',
      hostPid: 4242,
      tracked: pending,
      recoveredPendingStartedAt: 10_000,
      isPidAlive: () => true,
      processStartedAt: undefined,
    })).toEqual({ promoted: false, reason: 'process-start-unknown' })
  })

  it('does not overwrite a recovered session that already has an id', () => {
    expect(resolveRecoveredPendingPromotion({
      sessionId: 'sess-other',
      hostPid: 4242,
      tracked: { ...pending, happySessionId: 'sess-existing' },
      ...recoveredIdentity,
      isPidAlive: () => true,
    })).toEqual({ promoted: false, reason: 'not-pending' })
  })

  it('does not promote an externally-started session', () => {
    expect(resolveRecoveredPendingPromotion({
      sessionId: 'sess-other',
      hostPid: 4242,
      tracked: { ...pending, startedBy: EXTERNAL_SESSION_STARTED_BY },
      ...recoveredIdentity,
      isPidAlive: () => true,
    })).toEqual({ promoted: false, reason: 'not-daemon-spawn' })
  })
})

describe('decideRecoveredPendingWebhook', () => {
  const pending = {
    startedBy: 'daemon' as const,
    pid: 4242,
    userHomeDir: '/tmp/happy-session-4242',
  }

  // Session startup normally reports its webhook before its first runtime
  // heartbeat. The webhook must apply the same PID identity check as runtime,
  // or it can consume the recovered marker before reuse is detected.
  it('releases a recovered pending entry when a webhook comes from a reused pid', () => {
    expect(decideRecoveredPendingWebhook({
      sessionId: 'sess-new-process',
      hostPid: 4242,
      tracked: pending,
      recoveredPendingStartedAt: 10_000,
      isPidAlive: () => true,
      processStartedAt: 20_000,
    })).toEqual({ action: 'release-and-register-external' })
  })

  it('promotes a recovered pending entry when the webhook process identity matches', () => {
    expect(decideRecoveredPendingWebhook({
      sessionId: 'sess-recovered',
      hostPid: 4242,
      tracked: pending,
      recoveredPendingStartedAt: 10_000,
      isPidAlive: () => true,
      processStartedAt: 9_000,
    })).toEqual({
      action: 'promote',
      session: { ...pending, happySessionId: 'sess-recovered' },
    })
  })
})

describe('classifyRecoveredTrackedProcess', () => {
  it('rejects a live pid that started after the daemon state record', () => {
    expect(classifyRecoveredTrackedProcess({
      pid: 4242,
      recordedStartedAt: 10_000,
      isPidAlive: () => true,
      processStartedAt: 20_000,
    })).toBe('reused')
  })

  it('keeps an unreadable live process unverified instead of treating it as the session', () => {
    expect(classifyRecoveredTrackedProcess({
      pid: 4242,
      recordedStartedAt: 10_000,
      isPidAlive: () => true,
      processStartedAt: undefined,
    })).toBe('unverified')
  })
})

describe('collectStartupOrphans — cost and collisions', () => {
  // Persisted records live 14 days, so most PIDs in the store are long dead.
  // getProcessStartedAt starts a `ps`, so probing a dead PID
  // costs a blocking subprocess spawn during daemon startup for nothing.
  it('does not probe process start time for a dead PID', async () => {
    const probed: number[] = []
    await collectStartupOrphans({
      persistedSessions: { 'sess-1': persisted({ hostPid: 4242 }) },
      trackedPids: new Set<number>(),
      isPidAlive: () => false,
      getProcessStartedAt: async (pid) => { probed.push(pid); return NOW - 120_000 },
      now: NOW,
    })

    expect(probed).toEqual([])
  })

  // Two records can name the same PID (e.g. a session re-registered under a new
  // id in the same process). Adopting both would make the second overwrite the
  // first in the PID-keyed tracked map.
  it('claims each PID at most once', async () => {
    const savedAt = NOW - 60_000
    const orphans = await collectStartupOrphans({
      persistedSessions: {
        'sess-1': persisted({ hostPid: 4242, savedAt }),
        'sess-2': persisted({ hostPid: 4242, savedAt }),
      },
      trackedPids: new Set<number>(),
      isPidAlive: () => true,
      getProcessStartedAt: async () => savedAt - 1_000,
      now: NOW,
    })

    expect(orphans).toHaveLength(1)
  })
})
