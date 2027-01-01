/**
 * Token counts of the Claude Code and Codex conversations a member runs on their own, outside Saycode, read from the
 * session records those tools keep on this PC (aplus specs/member-direct-usage). Only the counts, the model, the time
 * and the provider's own ids leave a record: prompts, answers, titles and folders are never returned or stored.
 */
import { createLocalAiRecordCollector, type LineReader, type LocalAiRecordFiles } from './localAiRecords'

export type LocalAiUsageEvent = {
  tool: 'claude' | 'codex'
  /** The provider's id of the response (Claude `message.id`, Codex `response_id`); Studio counts each once. */
  id: string
  session: string
  at: number
  model: string | null
  input: number; output: number; cacheRead: number; cacheWrite: number
}

/** Studio never changes a response it has counted, so one that is still being written has to wait. */
const SETTLE_MS = 2 * 60_000
/** Studio takes 500 events and 256 KB in one request. */
const MAX_EVENTS = 300
const COUNTS = ['input', 'output', 'cacheRead', 'cacheWrite'] as const

const count = (value: unknown): number => (Number.isSafeInteger(value) && (value as number) > 0 ? value as number : 0)

const readClaudeLine: LineReader<LocalAiUsageEvent> = (line, context) => {
  if (!line.includes('"assistant"') || !line.includes('"usage"')) return null
  const record = JSON.parse(line)
  const message = record.message
  if (record.type !== 'assistant' || !message?.id || !message.usage || message.model === '<synthetic>') return null
  context.origin = record.entrypoint
  const { usage } = message
  return {
    tool: 'claude', id: message.id, session: record.sessionId, at: Date.parse(record.timestamp), model: message.model ?? null,
    input: count(usage.input_tokens), output: count(usage.output_tokens),
    cacheRead: count(usage.cache_read_input_tokens), cacheWrite: count(usage.cache_creation_input_tokens),
  }
}

const readCodexLine: LineReader<LocalAiUsageEvent> = (line, context) => {
  if (!/"(session_meta|turn_context|token_usage_record)"/.test(line)) return null
  const { type, payload, timestamp } = JSON.parse(line)
  if (type === 'session_meta') context.origin ??= payload.originator
  else if (type === 'turn_context') context.model = payload.model ?? context.model
  else if (type === 'token_usage_record' && payload.response_id && payload.usage) {
    // Codex counts cached tokens inside input_tokens; the ledger keeps the buckets separate, as Claude reports them.
    const cacheRead = count(payload.usage.cached_input_tokens)
    const cacheWrite = count(payload.usage.cache_write_input_tokens)
    return {
      tool: 'codex', id: payload.response_id, session: payload.session_id, at: Date.parse(timestamp), model: context.model ?? null,
      input: count(payload.usage.input_tokens - cacheRead - cacheWrite), output: count(payload.usage.output_tokens), cacheRead, cacheWrite,
    }
  }
  return null
}

export function createLocalAiUsageCollector(files: LocalAiRecordFiles) {
  return createLocalAiRecordCollector<LocalAiUsageEvent>({
    ...files, readClaudeLine, readCodexLine, batchSize: () => MAX_EVENTS,
    growth: { settleMs: SETTLE_MS, merge: (seen, again) => { for (const key of COUNTS) seen[key] = Math.max(seen[key], again[key]) } },
  })
}
