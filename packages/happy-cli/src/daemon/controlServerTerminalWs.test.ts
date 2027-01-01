import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { WebSocket, type RawData } from 'ws'
import { createPortRegistry } from './portRegistry'
import { startDaemonControlServer } from './controlServer'
import { encrypt, decrypt, encodeBase64, decodeBase64, getRandomBytes } from '@/api/encryption'
import { getDaemonTerminalSession, getDaemonTerminalSessionCount, _resetDaemonTerminalSessionsForTest } from './daemonTerminalSessions'
import { bindRpcRequest } from '@slopus/happy-wire'
import { createLegacyDispatchAdmission, createSubprocessWriteAdmission, createWorkspaceTurnAdmission } from '@/utils/workspaceTurnAdmission'
import type { TerminalOpenAdmissionInput } from './terminalOpenAdmission'

async function waitFor(check: () => boolean, ms: number): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('waitFor timeout')
}

describe('/terminal WS auth (T6)', () => {
  let dir: string
  let port: number
  let controlSecret: string
  let stopServer: () => Promise<void>

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'control-server-terminal-ws-'))
    const registry = createPortRegistry({
      filePath: path.join(dir, 'port-registry.json'),
      portMin: 30000,
      portMax: 30010,
      isPortBindable: async () => true,
    })
    const server = await startDaemonControlServer({
      getChildren: () => [],
      stopSession: () => ({ stopped: false, reason: 'not-found' }),
      spawnSession: async () => ({ type: 'error', errorMessage: 'unused' }),
      requestShutdown: () => {},
      onHappySessionWebhook: () => {},
      portRegistry: registry,
    })
    port = server.port
    controlSecret = server.controlSecret
    stopServer = server.stop
  })

  afterEach(async () => {
    await stopServer()
    rmSync(dir, { recursive: true, force: true })
  })

  it('rejects an upgrade with no Authorization header', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal`)
    const outcome = await new Promise<'open' | { code: number }>((resolve) => {
      ws.on('open', () => resolve('open'))
      ws.on('unexpected-response', (_req, res) => resolve({ code: res.statusCode ?? 0 }))
      ws.on('error', () => { /* the unexpected-response handler already resolved */ })
    })
    expect(outcome).toEqual({ code: 401 })
  })

  it('rejects an upgrade with the wrong secret', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal`, {
      headers: { Authorization: 'Bearer not-the-secret' },
    })
    const outcome = await new Promise<'open' | { code: number }>((resolve) => {
      ws.on('open', () => resolve('open'))
      ws.on('unexpected-response', (_req, res) => resolve({ code: res.statusCode ?? 0 }))
      ws.on('error', () => {})
    })
    expect(outcome).toEqual({ code: 401 })
  })

  it('accepts an upgrade with the correct secret', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal`, {
      headers: { Authorization: `Bearer ${controlSecret}` },
    })
    const outcome = await new Promise<'open' | { code: number }>((resolve) => {
      ws.on('open', () => resolve('open'))
      ws.on('unexpected-response', (_req, res) => resolve({ code: res.statusCode ?? 0 }))
      ws.on('error', () => {})
    })
    expect(outcome).toBe('open')
    ws.close()
  })

  // The desktop renderer's WebSocket is the standard browser API, which
  // cannot set an Authorization header on the upgrade request — only the
  // URL is under the caller's control. Without this, local-direct auth would
  // be Node-only and the desktop client (the actual point of ADR-061) could
  // never authenticate at all.
  it('accepts an upgrade authenticated via a ?token= query param instead of a header', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal?token=${encodeURIComponent(controlSecret)}`)
    const outcome = await new Promise<'open' | { code: number }>((resolve) => {
      ws.on('open', () => resolve('open'))
      ws.on('unexpected-response', (_req, res) => resolve({ code: res.statusCode ?? 0 }))
      ws.on('error', () => {})
    })
    expect(outcome).toBe('open')
    ws.close()
  })

  it('rejects an upgrade with the wrong secret in the query param', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal?token=not-the-secret`)
    const outcome = await new Promise<'open' | { code: number }>((resolve) => {
      ws.on('open', () => resolve('open'))
      ws.on('unexpected-response', (_req, res) => resolve({ code: res.statusCode ?? 0 }))
      ws.on('error', () => {})
    })
    expect(outcome).toEqual({ code: 401 })
  })

  it('stop() closes an open /terminal connection instead of leaving it dangling', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal`, {
      headers: { Authorization: `Bearer ${controlSecret}` },
    })
    await new Promise<void>((resolve) => ws.on('open', () => resolve()))

    const closed = new Promise<void>((resolve) => ws.on('close', () => resolve()))
    const stop = stopServer
    stopServer = async () => {} // afterEach also stops; avoid a double app.close()
    await stop()
    await closed
  })
})

// T7/T8: terminal-open -> ack, then bidirectional frames/resize/close over
// the same connection, encrypted the same way the relay path is.
describe('/terminal WS protocol (T7-T8)', () => {
  let dir: string
  let port: number
  let controlSecret: string
  let stopServer: () => Promise<void>
  let machineEncryption: { encryptionKey: Uint8Array; encryptionVariant: 'legacy'; machineId?: string; strict?: boolean } | null
  let reserve: TerminalOpenAdmissionInput['reserveLegacyDispatch']
  let admit: TerminalOpenAdmissionInput['admitSubprocess']
  let approved: string[] = []

  beforeEach(async () => {
    reserve = undefined; admit = undefined
    approved = []
    dir = mkdtempSync(path.join(tmpdir(), 'control-server-terminal-ws-proto-'))
    machineEncryption = { encryptionKey: getRandomBytes(32), encryptionVariant: 'legacy' }
    const registry = createPortRegistry({
      filePath: path.join(dir, 'port-registry.json'),
      portMin: 30000,
      portMax: 30010,
      isPortBindable: async () => true,
    })
    const input = {
      getChildren: () => [],
      stopSession: () => ({ stopped: false as const, reason: 'not-found' as const }),
      spawnSession: async () => ({ type: 'error' as const, errorMessage: 'unused' }),
      requestShutdown: () => {},
      onHappySessionWebhook: () => {},
      portRegistry: registry,
      allowedRoot: dir,
      approvedRoots: () => approved,
      getMachineEncryption: () => machineEncryption,
      reserveLegacyDispatch: (roots: readonly string[]) => reserve ? reserve(roots) : Promise.resolve({ acquired: true as const, finish: async () => undefined }),
      admitSubprocess: async (roots: readonly string[]) => { await admit?.(roots) },
    }
    const server = await startDaemonControlServer(input)
    port = server.port
    controlSecret = server.controlSecret
    stopServer = server.stop
  })

  afterEach(async () => {
    await stopServer()
    _resetDaemonTerminalSessionsForTest()
    // An opened terminal hands its write reservation back asynchronously, so its registry files can still appear here.
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  function connect(): Promise<WebSocket> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/terminal`, {
      headers: { Authorization: `Bearer ${controlSecret}` },
    })
    return new Promise((resolve) => ws.on('open', () => resolve(ws)))
  }

  /** Encrypts open params the same way desktop's `openRemoteTerminal` does. */
  function openParams(overrides: Record<string, unknown> = {}): string {
    return encodeBase64(encrypt(machineEncryption!.encryptionKey, machineEncryption!.encryptionVariant, {
      userId: 'user-1',
      cols: 80,
      rows: 24,
      shell: process.execPath,
      args: ['-e', overrides.script ?? "process.stdout.write('READY\\n')"],
      ...overrides,
    }))
  }

  function nextMessage(ws: WebSocket): Promise<any> {
    return new Promise((resolve) => {
      ws.once('message', (raw: RawData) => resolve(JSON.parse(raw.toString())))
    })
  }

  function decryptFrame(msg: any): string {
    expect(msg.data.event).toBe('terminal-frame')
    return decrypt(machineEncryption!.encryptionKey, machineEncryption!.encryptionVariant, decodeBase64(msg.data.data))
  }

  function open(ws: WebSocket, params: string): Promise<any> {
    const reqId = randomUUID()
    return new Promise(resolve => {
      const receive = (raw: RawData) => {
        const message = JSON.parse(raw.toString())
        if (message.reqId !== reqId) return
        ws.off('message', receive); resolve(message)
      }
      ws.on('message', receive)
      ws.send(JSON.stringify({ reqId, event: 'terminal-open', data: { params } }))
    })
  }

  it('holds a bound direct opening before consuming its nonce and permits the same request after automatic release', async () => {
    const directory = path.join(dir, 'project'); mkdirSync(directory)
    machineEncryption!.machineId = 'direct-machine'; machineEncryption!.strict = true
    reserve = createLegacyDispatchAdmission({ home: dir }); admit = createSubprocessWriteAdmission({ home: dir })
    const owner = createWorkspaceTurnAdmission({ home: dir, roots: [directory], kind: 'automation', sessionId: 'automation-run:direct' })
    expect(await owner.tryAcquire()).toEqual({ acquired: true })
    const params = encodeBase64(encrypt(machineEncryption!.encryptionKey, 'legacy', bindRpcRequest({
      method: 'terminal-open', scope: 'direct-machine', nonce: encodeBase64(getRandomBytes(16)), issuedAt: Date.now(),
      params: { terminalBinding: 1, terminalKey: encodeBase64(getRandomBytes(32)), terminalId: encodeBase64(getRandomBytes(16)),
        cwd: directory, shell: process.execPath, args: ['-e', 'setTimeout(() => {}, 10000)'] },
    })))
    const ws = await connect()
    try {
      const blocked = await open(ws, params)
      expect(blocked.error).toBeTruthy(); expect(getDaemonTerminalSessionCount()).toBe(0)
      expect(await owner.release(true)).toBe(true)
      const accepted = await open(ws, params)
      expect(accepted.data?.ok).toBe(true)
      await waitFor(() => getDaemonTerminalSessionCount() === 1, 1000)
    } finally { ws.close(); await owner.release(true) }
  })

  it('refuses a duplicate direct opening while the first admission is pending', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const finish = vi.fn(async () => undefined)
    const pendingReserve = vi.fn(async () => { await gate; return { acquired: true as const, finish } })
    reserve = pendingReserve
    admit = async () => undefined
    const ws = await connect()
    const first = open(ws, openParams({ cwd: dir, script: 'setTimeout(() => {}, 10000)' }))
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await vi.waitFor(() => expect(pendingReserve).toHaveBeenCalledOnce())
      const second = await Promise.race([open(ws, openParams({ cwd: dir })),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 1000) })])
      expect(second?.error).toMatch(/pending/)
      expect(pendingReserve).toHaveBeenCalledOnce()
    } finally { if (timer) clearTimeout(timer); release(); await first; ws.close() }
  })

  it('does not spawn a direct PTY when its websocket closed during admission', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const finish = vi.fn(async () => undefined)
    const pendingReserve = vi.fn(async () => { await gate; return { acquired: true as const, finish } })
    reserve = pendingReserve; admit = vi.fn(async () => undefined)
    const marker = path.join(dir, 'cancelled-terminal.txt'), ws = await connect()
    ws.send(JSON.stringify({ reqId: randomUUID(), event: 'terminal-open', data: {
      params: openParams({ cwd: dir, script: `require('fs').writeFileSync(${JSON.stringify(marker)}, 'spawned')` }),
    } }))
    try {
      await vi.waitFor(() => expect(pendingReserve).toHaveBeenCalledOnce())
      const closed = new Promise<void>(resolve => ws.once('close', () => resolve()))
      ws.close(); await closed; release()
      await vi.waitFor(() => expect(finish).toHaveBeenCalled())
      expect(getDaemonTerminalSessionCount()).toBe(0)
      expect(admit).not.toHaveBeenCalled()
      expect(existsSync(marker)).toBe(false)
    } finally { release(); ws.close() }
  })

  it('opens a PTY and acks with sessionId + local:true caps', async () => {
    const ws = await connect()
    const reqId = randomUUID()
    ws.send(JSON.stringify({ reqId, event: 'terminal-open', data: { machineId: 'm1', params: openParams() } }))

    const ack = await nextMessage(ws)
    expect(ack.reqId).toBe(reqId)
    expect(ack.data.ok).toBe(true)
    expect(typeof ack.data.sessionId).toBe('string')
    expect(ack.data.caps).toEqual({ resume: true, snapshot: true, local: true, attach: true, pagedResume: true })
    ws.close()
  })

  // aplus-dev-studio specs/approved-folder-roots — the same approval the file RPCs honor opens the terminal there.
  it('starts in a folder the machine owner approved outside the allowed root, and not once revoked', async () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'control-server-terminal-approved-'))
    const openAndCollect = async () => {
      const ws = await connect()
      const reqId = randomUUID()
      // One listener for the whole exchange: the fallback banner frame can arrive before the ack, back to back.
      const text = await new Promise<string>((resolve, reject) => {
        let collected = '', acked = false
        ws.on('message', (raw: RawData) => {
          const msg = JSON.parse(raw.toString())
          if (msg.reqId === reqId) { if (!msg.data?.ok) reject(new Error(JSON.stringify(msg))); acked = true }
          else if (msg.data?.event === 'terminal-frame') collected += decryptFrame(msg)
          if (acked && collected.includes('DONE')) resolve(collected)
        })
        ws.send(JSON.stringify({ reqId, event: 'terminal-open', data: { machineId: 'm1', params: openParams({ cwd: outside, script: "process.stdout.write('cwd=' + process.cwd() + '\\nDONE\\n')" }) } }))
      })
      ws.close()
      return text
    }
    try {
      approved = [outside]
      const inApproved = await openAndCollect()
      expect(inApproved).toContain(path.basename(outside))
      expect(inApproved).not.toContain('[info]')

      approved = []
      const revoked = await openAndCollect()
      expect(revoked).toContain('[info]')
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('errors the ack instead of opening when the machine key is not ready yet', async () => {
    machineEncryption = null
    const ws = await connect()
    const reqId = randomUUID()
    ws.send(JSON.stringify({ reqId, event: 'terminal-open', data: { machineId: 'm1', params: 'irrelevant' } }))

    const ack = await nextMessage(ws)
    expect(ack.reqId).toBe(reqId)
    expect(ack.data).toBeUndefined()
    expect(ack.error).toMatch(/not ready/)
    ws.close()
  })

  it('errors the ack when params were encrypted with a different key', async () => {
    const ws = await connect()
    const reqId = randomUUID()
    const wrongKeyParams = encodeBase64(encrypt(getRandomBytes(32), 'legacy', { cols: 80, rows: 24 }))
    ws.send(JSON.stringify({ reqId, event: 'terminal-open', data: { machineId: 'm1', params: wrongKeyParams } }))

    const ack = await nextMessage(ws)
    expect(ack.error).toMatch(/decrypt/)
    ws.close()
  })

  it('relays an input frame to the pty and the pty output back as an encrypted frame', async () => {
    const ws = await connect()
    ws.send(JSON.stringify({
      reqId: randomUUID(),
      event: 'terminal-open',
      data: {
        machineId: 'm1',
        params: openParams({
          script: "process.stdin.on('data', (c) => process.stdout.write('echo:' + c))",
        }),
      },
    }))
    const ack = await nextMessage(ws)
    const sessionId = ack.data.sessionId

    ws.send(JSON.stringify({
      event: 'terminal-frame',
      // Trailing \n: the pty's canonical-mode line discipline buffers input
      // until a newline, so the child's stdin 'data' handler never fires
      // without one — only the pty's own local echo of the raw keystrokes
      // would come back.
      data: { sessionId, data: encodeBase64(encrypt(machineEncryption!.encryptionKey, 'legacy', 'PING\n')) },
    }))

    // Collect frames until one contains the echo — startup timing can add an
    // extra frame or two before the echo arrives.
    let text = ''
    for (let i = 0; i < 10 && !text.includes('echo:PING'); i++) {
      text += decryptFrame(await nextMessage(ws))
    }
    expect(text).toContain('echo:PING')
    ws.close()
  })

  it('resizes the pty', async () => {
    // Asserts via the session registry's own cols/rows bookkeeping
    // (matches remoteTerminal.test.ts's "resize updates cols/rows on the
    // session"), not by observing SIGWINCH reach a spawned child — the
    // latter depends on the sandbox actually granting a real pty ioctl,
    // which this harness's environment does not reliably do.
    const ws = await connect()
    ws.send(JSON.stringify({
      reqId: randomUUID(),
      event: 'terminal-open',
      data: { machineId: 'm1', params: openParams({ script: 'setInterval(() => {}, 1000)' }) },
    }))
    const ack = await nextMessage(ws)
    const sessionId = ack.data.sessionId
    expect(getDaemonTerminalSession(sessionId)?.session.cols).toBe(80)

    ws.send(JSON.stringify({ event: 'terminal-resize', data: { sessionId, cols: 120, rows: 40 } }))
    await waitFor(() => getDaemonTerminalSession(sessionId)?.session.cols === 120, 3_000)

    expect(getDaemonTerminalSession(sessionId)?.session.rows).toBe(40)
    ws.close()
  })

  it('terminates the pty on terminal-close and pushes terminal-closed', async () => {
    const ws = await connect()
    ws.send(JSON.stringify({
      reqId: randomUUID(),
      event: 'terminal-open',
      data: { machineId: 'm1', params: openParams({ script: "setInterval(() => {}, 1000)" }) },
    }))
    const ack = await nextMessage(ws)
    const sessionId = ack.data.sessionId
    expect(getDaemonTerminalSessionCount()).toBe(1)

    ws.send(JSON.stringify({ event: 'terminal-close', data: { sessionId } }))

    let closedMsg: any = null
    for (let i = 0; i < 5 && !closedMsg; i++) {
      const msg = await nextMessage(ws)
      if (msg.data?.event === 'terminal-closed') closedMsg = msg
    }
    expect(closedMsg.data.sessionId).toBe(sessionId)
    expect(getDaemonTerminalSessionCount()).toBe(0)
    ws.close()
  })

  it('pushes terminal-closed when the pty exits on its own', async () => {
    const ws = await connect()
    ws.send(JSON.stringify({
      reqId: randomUUID(),
      event: 'terminal-open',
      data: { machineId: 'm1', params: openParams({ script: 'process.exit(3)' }) },
    }))
    const ack = await nextMessage(ws)
    const sessionId = ack.data.sessionId

    let closedMsg: any = null
    for (let i = 0; i < 5 && !closedMsg; i++) {
      const msg = await nextMessage(ws)
      if (msg.data?.event === 'terminal-closed') closedMsg = msg
    }
    expect(closedMsg.data.sessionId).toBe(sessionId)
    expect(closedMsg.data.code).toBe(3)
    expect(getDaemonTerminalSessionCount()).toBe(0)
    ws.close()
  })

  // T9: two /terminal connections on the same daemon are independent PTYs —
  // frames must not cross between them.
  it('keeps two concurrent connections isolated', async () => {
    const wsA = await connect()
    const wsB = await connect()

    wsA.send(JSON.stringify({
      reqId: randomUUID(),
      event: 'terminal-open',
      data: {
        machineId: 'm1',
        params: openParams({ script: "process.stdin.on('data', (c) => process.stdout.write('A:' + c))" }),
      },
    }))
    wsB.send(JSON.stringify({
      reqId: randomUUID(),
      event: 'terminal-open',
      data: {
        machineId: 'm1',
        params: openParams({ script: "process.stdin.on('data', (c) => process.stdout.write('B:' + c))" }),
      },
    }))
    const [ackA, ackB] = await Promise.all([nextMessage(wsA), nextMessage(wsB)])
    expect(ackA.data.sessionId).not.toBe(ackB.data.sessionId)
    expect(getDaemonTerminalSessionCount()).toBe(2)

    wsA.send(JSON.stringify({
      event: 'terminal-frame',
      data: { sessionId: ackA.data.sessionId, data: encodeBase64(encrypt(machineEncryption!.encryptionKey, 'legacy', 'ONLY-A\n')) },
    }))

    let textA = ''
    for (let i = 0; i < 10 && !textA.includes('A:ONLY-A'); i++) {
      textA += decryptFrame(await nextMessage(wsA))
    }
    expect(textA).toContain('A:ONLY-A')

    // B's own pty must never have seen A's input, and A's own connection
    // must never receive a frame carrying B's sessionId.
    wsB.send(JSON.stringify({ event: 'terminal-close', data: { sessionId: ackB.data.sessionId } }))
    let bClosed: any = null
    for (let i = 0; i < 5 && !bClosed; i++) {
      const msg = await nextMessage(wsB)
      if (msg.data?.event === 'terminal-closed') bClosed = msg
    }
    expect(bClosed.data.sessionId).toBe(ackB.data.sessionId)
    expect(getDaemonTerminalSessionCount()).toBe(1)

    wsA.close()
    wsB.close()
  })
})
