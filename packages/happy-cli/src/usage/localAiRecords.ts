/**
 * Reads what is new in the session records Claude Code and Codex keep on this PC, for the conversations a member runs on
 * their own, outside Saycode. The caller says what one line means; only what its line readers return is ever sent, and
 * the state file holds offsets and a few markers, never content or paths.
 */
import { createHash } from 'node:crypto'
import { open, mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { logger } from '@/ui/logger'

export type LocalAiRecord = {
  /** The tool's own id of the record; Studio takes each once. */
  id: string
  session: string
  at: number
}

/** What earlier lines of a file said that later lines depend on. */
export type FileContext = { origin?: string; model?: string; session?: string; agent?: boolean; labelled?: boolean }
type FileState = FileContext & { offset: number }
type State = { since: number; files: Record<string, FileState> }
export type LineReader<T> = (line: string, context: FileContext) => T | null

/** A conversation Saycode runs itself already reaches Studio on its own. */
const SAYCODE_ORIGINS = new Set(['remote_mobile', 'happy-codex', 'happy-codex-side'])
const CHUNK_BYTES = 256 * 1024
/** Longer rows carry attachments. */
const MAX_ROW_BYTES = 8 * 1024 * 1024
const NEWLINE = 10

/** Calls `onLine` with each complete line from `offset` and where it starts; returns the offset after the last one. */
async function readLines(path: string, offset: number, onLine: (line: string, start: number) => void): Promise<number> {
  const handle = await open(path, 'r')
  try {
    let position = offset, lineStart = offset, pending: Buffer[] = [], pendingBytes = 0
    for (;;) {
      const { bytesRead, buffer } = await handle.read(Buffer.allocUnsafe(CHUNK_BYTES), 0, CHUNK_BYTES, position)
      if (!bytesRead) return lineStart
      const chunk = buffer.subarray(0, bytesRead)
      let from = 0
      for (let end: number; (end = chunk.indexOf(NEWLINE, from)) !== -1; from = end + 1) {
        if (pendingBytes + end - from <= MAX_ROW_BYTES) onLine(Buffer.concat([...pending, chunk.subarray(from, end)]).toString('utf8'), lineStart)
        pending = []; pendingBytes = 0
        lineStart = position + end + 1
      }
      pendingBytes += bytesRead - from
      if (pendingBytes <= MAX_ROW_BYTES) pending.push(chunk.subarray(from))
      else pending = []
      position += bytesRead
    }
  } finally {
    await handle.close()
  }
}

/** Session records changed since `since`; a folder or file that is gone or locked is left out. */
async function changedRecords(root: string, since: number): Promise<Array<{ path: string; size: number }>> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])
  const records: Array<{ path: string; size: number }> = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
    const path = join(entry.parentPath, entry.name)
    const info = await stat(path).catch(() => null)
    if (info && info.mtimeMs >= since) records.push({ path, size: info.size })
  }
  return records
}

/** A record the tool writes again as it grows: what to keep of each writing, and how long it must rest before it counts as final. */
type Growth<T> = { settleMs: number; merge(seen: T, again: T): void }

/** Reads what is new in one record: the entries that are complete, and where the next run has to start. */
async function readRecord<T extends LocalAiRecord>(path: string, known: FileState, readLine: LineReader<T>, since: number, now: number, growth?: Growth<T>): Promise<{ events: T[]; next: FileState }> {
  const { offset, ...context } = known
  const responses = new Map<string, { event: T; latest: number; start: FileState }>()
  const end = await readLines(path, offset, (line, start) => {
    const before = { ...context, offset: start }
    let event: T | null
    try { event = readLine(line, context) } catch { return }
    if (!event || !event.session || !(event.at >= since) || SAYCODE_ORIGINS.has(context.origin ?? '')) return
    const seen = responses.get(event.id)
    if (!seen) { responses.set(event.id, { event, latest: event.at, start: before }); return }
    seen.latest = Math.max(seen.latest, event.at)
    growth?.merge(seen.event, event)
  })
  const settled = ({ latest }: { latest: number }) => !growth || now - latest >= growth.settleMs
  const all = [...responses.values()]
  const growing = all.filter(response => !settled(response))
  return {
    events: all.filter(settled).map(({ event }) => event),
    // Map keeps the order of the file, so the first one still growing is where the next run starts.
    next: growing[0]?.start ?? { ...context, offset: end },
  }
}

export type LocalAiRecordFiles = { claudeDir: string; codexDir: string; statePath: string; now?: () => number }

export function createLocalAiRecordCollector<T extends LocalAiRecord>(deps: LocalAiRecordFiles & {
  readClaudeLine: LineReader<T>
  readCodexLine: LineReader<T>
  growth?: Growth<T>
  /** How many of the waiting entries fit in the next request; at least one. */
  batchSize(waiting: T[]): number
}) {
  const now = deps.now ?? Date.now
  const sources = [
    { root: join(deps.claudeDir, 'projects'), readLine: deps.readClaudeLine },
    { root: join(deps.codexDir, 'sessions'), readLine: deps.readCodexLine },
  ]

  async function load(since: number): Promise<State> {
    try {
      const state = JSON.parse(await readFile(deps.statePath, 'utf8')) as State
      if (state.since === since && state.files) return state
    } catch { /* first run, or a file that cannot be read: Studio drops what it already has */ }
    return { since, files: {} }
  }

  async function save(state: State): Promise<void> {
    await mkdir(dirname(deps.statePath), { recursive: true, mode: 0o700 })
    await writeFile(`${deps.statePath}.tmp`, JSON.stringify(state), { mode: 0o600 })
    await rename(`${deps.statePath}.tmp`, deps.statePath)
  }

  return {
    /**
     * Sends every complete entry since `since`. `send` answers whether Studio took them; what it did not take
     * is read again next time.
     */
    async collect({ since, send }: { since: number; send: (events: T[]) => Promise<boolean> }): Promise<void> {
      const previous = await load(since)
      const state: State = { since, files: {} }
      let waiting: T[] = []
      let read: Record<string, FileState> = {}
      let refused = false
      const flush = async () => {
        while (waiting.length && !refused) {
          const size = deps.batchSize(waiting)
          if (await send(waiting.slice(0, size))) waiting = waiting.slice(size)
          else refused = true
        }
        if (!refused) Object.assign(state.files, read)
        read = {}
      }
      for (const { root, readLine } of sources) {
        for (const { path, size } of await changedRecords(root, since)) {
          const key = createHash('sha256').update(path).digest('hex')
          const known = previous.files[key] && previous.files[key].offset <= size ? previous.files[key] : { offset: 0 }
          state.files[key] = known
          if (refused || known.offset === size) continue
          try {
            const { events, next } = await readRecord(path, known, readLine, since, now(), deps.growth)
            waiting.push(...events)
            read[key] = next
          } catch (error) {
            logger.debug(`[local-ai-records] could not read a session record: ${(error as NodeJS.ErrnoException).code ?? (error as Error).name}`)
          }
          if (waiting.length && deps.batchSize(waiting) < waiting.length) await flush()
        }
      }
      await flush()
      await save(state)
    },
  }
}
