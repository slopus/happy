/**
 * What a member types into Claude Code and Codex on their own, outside Saycode, read from the session records those
 * tools keep on this PC while their organization asks for it (aplus specs/member-direct-prompts). Answers, tool output,
 * attachments, folder names and anything the tools or other agents wrote themselves are never returned.
 */
import { createHash } from 'node:crypto'
import { createLocalAiRecordCollector, type LineReader, type LocalAiRecordFiles } from './localAiRecords'

export type LocalAiPrompt = {
  tool: 'claude' | 'codex'
  /** The tool's id of the message; Studio stores each once. */
  id: string
  session: string
  at: number
  text: string
}

/** Studio takes 50 prompts of 20,000 characters and 512 KB in one request. */
const MAX_PROMPTS = 50
const MAX_TEXT = 20_000
const MAX_REQUEST_BYTES = 400 * 1024

/** Text Claude Code writes into the conversation itself: command output, reminders, what is open in the editor. */
const CLAUDE_OWN_TEXT = /^\s*(?:<(?:local-command-|bash-|system-reminder|task-notification|ide_)|\[Request interrupted by user)/
/** The Codex app lists attached files, with their folders, above what was typed. */
const CODEX_REQUEST_HEADING = /^## My request(?: for Codex)?:[ \t]*$/m

/** A command the member gave a request with; one without it, such as /clear, says nothing about their work. */
function typedCommand(text: string): string {
  const name = /<command-name>([^<]*)<\/command-name>/.exec(text)?.[1].trim()
  if (!name) return text
  const request = /<command-args>([\s\S]*)<\/command-args>/.exec(text)?.[1].trim()
  return request ? `${name} ${request}` : ''
}

const prompt = (input: LocalAiPrompt): LocalAiPrompt | null => {
  const text = input.text.trim().slice(0, MAX_TEXT)
  return text ? { ...input, text } : null
}

const readClaudeLine: LineReader<LocalAiPrompt> = (line, context) => {
  if (!line.includes('"user"')) return null
  const record = JSON.parse(line)
  if (record.type !== 'user') return null
  context.origin = record.entrypoint
  if (record.isMeta || record.isSidechain || record.isCompactSummary || record.promptSource === 'system') return null
  if (record.origin?.kind && record.origin.kind !== 'human') return null
  const content: unknown = record.message?.content
  const blocks: Array<{ type?: string; text?: string }> = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
  if (blocks.some(block => block.type === 'tool_result')) return null
  const typed = blocks.flatMap(block => block.type === 'text' && block.text && !CLAUDE_OWN_TEXT.test(block.text) ? [typedCommand(block.text)] : [])
  return prompt({ tool: 'claude', id: record.uuid, session: record.sessionId, at: Date.parse(record.timestamp), text: typed.join('\n') })
}

const readCodexLine: LineReader<LocalAiPrompt> = (line, context) => {
  if (!/"(session_meta|user_message|content_item_kinds)"/.test(line)) return null
  const { type, payload, timestamp } = JSON.parse(line)
  if (type === 'session_meta') {
    if (context.session) return null // A fork repeats the conversation it came from below its own.
    context.origin = payload.originator
    context.session = payload.session_id ?? payload.id
    context.agent = payload.thread_source === 'subagent' || Boolean(payload.source?.subagent)
    return null
  }
  if (context.agent || !context.session) return null
  const at = Date.parse(timestamp)
  const typed = (id: string, text: string) => prompt({ tool: 'codex', id, session: context.session!, at, text: text.split(CODEX_REQUEST_HEADING).at(-1)! })
  const kinds: unknown = payload.internal_chat_message_metadata_passthrough?.content_item_kinds
  if (type === 'response_item' && payload.role === 'user' && Array.isArray(kinds)) {
    context.labelled = true
    const parts = (payload.content as Array<{ text?: string }>).flatMap(({ text }, index) => kinds[index] === 'user.text' && text && !/^<\/?image\b/.test(text) ? [text] : [])
    return typed(payload.id, parts.join('\n'))
  }
  // Versions that do not label the parts of a message repeat what was typed in an event without an id.
  if (type === 'event_msg' && payload.type === 'user_message' && !context.labelled) {
    return typed(createHash('sha256').update(`${timestamp}\n${payload.message}`).digest('hex'), payload.message ?? '')
  }
  return null
}

export function createLocalAiPromptCollector(files: LocalAiRecordFiles) {
  return createLocalAiRecordCollector<LocalAiPrompt>({
    ...files, readClaudeLine, readCodexLine,
    batchSize: waiting => {
      let bytes = 0
      const over = waiting.slice(0, MAX_PROMPTS).findIndex(item => (bytes += Buffer.byteLength(JSON.stringify(item))) > MAX_REQUEST_BYTES)
      return over === -1 ? MAX_PROMPTS : Math.max(1, over)
    },
  })
}
