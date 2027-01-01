import { appendFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLocalAiUsageCollector, type LocalAiUsageEvent } from './localAiUsage'

const NOW = Date.UTC(2026, 11, 23, 3, 0, 0)
const SINCE = NOW - 60 * 60_000
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

const claudeLine = (id: string, minutes: number, overrides: { output?: number; entrypoint?: string; model?: string } = {}) => `${JSON.stringify({
  type: 'assistant', uuid: `row-${id}`, sessionId: 'claude-1', timestamp: minutesAgo(minutes), cwd: '/Users/이영업/결제', entrypoint: overrides.entrypoint ?? 'cli',
  message: { id, model: overrides.model ?? 'claude-opus-5-6', content: [{ type: 'text', text: '비밀 답변' }],
    usage: { input_tokens: 3, output_tokens: overrides.output ?? 20, cache_read_input_tokens: 100, cache_creation_input_tokens: 7 } },
})}\n`
const codexMeta = (originator: string) => `${JSON.stringify({ type: 'session_meta', timestamp: minutesAgo(50), payload: { cwd: '/Users/이영업/결제', originator } })}\n`
const codexTurn = (model: string) => `${JSON.stringify({ type: 'turn_context', timestamp: minutesAgo(49), payload: { model } })}\n`
const codexLine = (id: string, minutes: number) => `${JSON.stringify({
  type: 'token_usage_record', timestamp: minutesAgo(minutes), payload: { response_id: id, session_id: 'codex-1',
    usage: { input_tokens: 100, cached_input_tokens: 60, cache_write_input_tokens: 0, output_tokens: 5 } },
})}\n`

describe('direct Claude Code and Codex usage on this PC (aplus specs/member-direct-usage)', () => {
  let root: string, claudeFile: string, codexFile: string
  let sent: LocalAiUsageEvent[]
  const collector = (now = NOW) => createLocalAiUsageCollector({ claudeDir: join(root, 'claude'), codexDir: join(root, 'codex'), statePath: join(root, '상태', 'usage.json'), now: () => now })
  const accept = async (events: LocalAiUsageEvent[]) => { sent.push(...events); return true }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), '사용량-'))
    claudeFile = join(root, 'claude', 'projects', '-Users-이영업-결제', 'claude-1.jsonl')
    codexFile = join(root, 'codex', 'sessions', '2026', '12', '23', 'rollout-1.jsonl')
    for (const file of [claudeFile, codexFile]) await mkdir(join(file, '..'), { recursive: true })
    sent = []
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('sends token counts of both tools once, without content or folders', async () => {
    await writeFile(claudeFile, claudeLine('msg_1', 10))
    await writeFile(codexFile, codexMeta('codex_cli_rs') + codexTurn('gpt-6.2-sol') + codexLine('resp_1', 9))
    await collector().collect({ since: SINCE, send: accept })
    expect(sent).toEqual([
      { tool: 'claude', id: 'msg_1', session: 'claude-1', at: NOW - 10 * 60_000, model: 'claude-opus-5-6', input: 3, output: 20, cacheRead: 100, cacheWrite: 7 },
      { tool: 'codex', id: 'resp_1', session: 'codex-1', at: NOW - 9 * 60_000, model: 'gpt-6.2-sol', input: 40, output: 5, cacheRead: 60, cacheWrite: 0 },
    ])
    await collector().collect({ since: SINCE, send: accept })
    expect(sent).toHaveLength(2)
  })

  it('continues a file after a restart with the model it had read before', async () => {
    await writeFile(codexFile, codexMeta('codex_cli_rs') + codexTurn('gpt-6.2-sol') + codexLine('resp_1', 9))
    await collector().collect({ since: SINCE, send: accept })
    await appendFile(codexFile, codexLine('resp_2', 5))
    await collector().collect({ since: SINCE, send: accept })
    expect(sent.map(event => [event.id, event.model])).toEqual([['resp_1', 'gpt-6.2-sol'], ['resp_2', 'gpt-6.2-sol']])
  })

  it('waits for a response that is still being written and sends its final count', async () => {
    await writeFile(claudeFile, claudeLine('msg_1', 10) + claudeLine('msg_2', 3, { output: 1 }) + claudeLine('msg_2', 1, { output: 900 }))
    await collector().collect({ since: SINCE, send: accept })
    expect(sent.map(event => event.id)).toEqual(['msg_1'])
    await collector(NOW + 5 * 60_000).collect({ since: SINCE, send: accept })
    expect(sent.at(-1)).toMatchObject({ id: 'msg_2', output: 900 })
    expect(sent).toHaveLength(2)
  })

  it('leaves a half-written last line for the next run', async () => {
    const line = claudeLine('msg_1', 10)
    await writeFile(claudeFile, line.slice(0, 40))
    await collector().collect({ since: SINCE, send: accept })
    expect(sent).toEqual([])
    await writeFile(claudeFile, line)
    await collector().collect({ since: SINCE, send: accept })
    expect(sent).toHaveLength(1)
  })

  it('leaves out conversations Saycode runs itself and anything before the organization turned it on', async () => {
    await writeFile(claudeFile, claudeLine('msg_old', 61) + claudeLine('msg_own', 10, { entrypoint: 'remote_mobile' }) + claudeLine('msg_error', 9, { model: '<synthetic>' }) + claudeLine('msg_1', 8))
    await writeFile(codexFile, codexMeta('happy-codex') + codexTurn('gpt-6.2-sol') + codexLine('resp_own', 9))
    await collector().collect({ since: SINCE, send: accept })
    expect(sent.map(event => event.id)).toEqual(['msg_1'])
  })

  it('does not open files that have not changed since the organization turned it on', async () => {
    await writeFile(claudeFile, claudeLine('msg_1', 10))
    const old = new Date(SINCE - 1_000)
    await utimes(claudeFile, old, old)
    await collector().collect({ since: SINCE, send: accept })
    expect(sent).toEqual([])
  })

  it('sends again what Studio did not take', async () => {
    await writeFile(claudeFile, claudeLine('msg_1', 10))
    await collector().collect({ since: SINCE, send: async () => false })
    await collector().collect({ since: SINCE, send: accept })
    expect(sent.map(event => event.id)).toEqual(['msg_1'])
  })

  it('splits a long history into requests Studio accepts', async () => {
    await writeFile(claudeFile, Array.from({ length: 700 }, (_, index) => claudeLine(`msg_${index}`, 10)).join(''))
    const sizes: number[] = []
    await collector().collect({ since: SINCE, send: async events => { sizes.push(events.length); return true } })
    expect(sizes).toEqual([300, 300, 100])
  })

  it('starts over when the organization turns it on again, and keeps no content or path in its own file', async () => {
    await writeFile(claudeFile, claudeLine('msg_1', 10))
    await collector().collect({ since: SINCE, send: accept })
    const state = await readFile(join(root, '상태', 'usage.json'), 'utf8')
    expect(state).not.toMatch(/비밀|이영업|결제|msg_1/)
    await collector().collect({ since: SINCE + 1, send: accept })
    expect(sent.map(event => event.id)).toEqual(['msg_1', 'msg_1'])
  })
})
