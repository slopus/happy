import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLocalAiPromptCollector, type LocalAiPrompt } from './localAiPrompts'

const NOW = Date.UTC(2027, 0, 1, 3, 0, 0)
const SINCE = NOW - 60 * 60_000
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

const claudeLine = (id: string, content: unknown, extra: Record<string, unknown> = {}) => `${JSON.stringify({
  type: 'user', uuid: id, sessionId: 'claude-1', timestamp: minutesAgo(10), cwd: '/Users/이영업/결제', entrypoint: 'cli',
  promptSource: 'typed', origin: { kind: 'human' }, isSidechain: false, message: { role: 'user', content }, ...extra,
})}\n`
const codexMeta = (extra: Record<string, unknown> = {}) => `${JSON.stringify({ type: 'session_meta', timestamp: minutesAgo(50), payload: {
  id: 'codex-1', session_id: 'codex-1', cwd: '/Users/이영업/결제', originator: 'codex_cli_rs', source: 'cli', thread_source: 'user', ...extra } })}\n`
const codexMessage = (id: string, parts: Array<[kind: string, text: string]>) => `${JSON.stringify({ type: 'response_item', timestamp: minutesAgo(9), payload: {
  type: 'message', role: 'user', id, content: parts.map(([, text]) => ({ type: 'input_text', text })),
  internal_chat_message_metadata_passthrough: { content_item_kinds: parts.map(([kind]) => kind) } } })}\n`
const codexEvent = (message: string) => `${JSON.stringify({ type: 'event_msg', timestamp: minutesAgo(8), payload: { type: 'user_message', message, images: [] } })}\n`

describe('prompts a member types into Claude Code and Codex on this PC (aplus specs/member-direct-prompts)', () => {
  let root: string, claudeFile: string, codexFile: string
  let sent: LocalAiPrompt[]
  const collector = () => createLocalAiPromptCollector({ claudeDir: join(root, 'claude'), codexDir: join(root, 'codex'), statePath: join(root, '상태', 'prompts.json'), now: () => NOW })
  const collect = () => collector().collect({ since: SINCE, send: async prompts => { sent.push(...prompts); return true } })
  const texts = () => sent.map(prompt => prompt.text)

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), '프롬프트-'))
    claudeFile = join(root, 'claude', 'projects', '-Users-이영업-결제', 'claude-1.jsonl')
    codexFile = join(root, 'codex', 'sessions', '2027', '01', '01', 'rollout-1.jsonl')
    for (const file of [claudeFile, codexFile]) await mkdir(join(file, '..'), { recursive: true })
    sent = []
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('sends what was typed in both tools once, without answers or folders', async () => {
    await writeFile(claudeFile, claudeLine('u-1', '견적서 수식 고쳐줘') + `${JSON.stringify({ type: 'assistant', sessionId: 'claude-1', message: { id: 'm', content: [{ type: 'text', text: '비밀 답변' }], usage: {} } })}\n`)
    await writeFile(codexFile, codexMeta() + codexMessage('item-1', [['user.text', '배포 로그 정리해줘']]))
    await collect()
    expect(sent).toEqual([
      { tool: 'claude', id: 'u-1', session: 'claude-1', at: NOW - 10 * 60_000, text: '견적서 수식 고쳐줘' },
      { tool: 'codex', id: 'item-1', session: 'codex-1', at: NOW - 9 * 60_000, text: '배포 로그 정리해줘' },
    ])
    await collect()
    expect(sent).toHaveLength(2)
    expect(await readFile(join(root, '상태', 'prompts.json'), 'utf8')).not.toMatch(/견적서|배포|이영업|결제/)
  })

  it('leaves out Claude Code rows nobody typed', async () => {
    await writeFile(claudeFile, [
      claudeLine('tool', [{ type: 'tool_result', tool_use_id: 't', content: '파일 내용' }]),
      claudeLine('meta', '스킬 본문', { isMeta: true }),
      claudeLine('agent', '하위 에이전트 지시', { isSidechain: true }),
      claudeLine('summary', '이어 하기 요약', { isCompactSummary: true }),
      claudeLine('system', '<task-notification>끝남</task-notification>', { promptSource: 'system', origin: { kind: 'task-notification' } }),
      claudeLine('coordinator', '자동 지시', { promptSource: undefined, origin: { kind: 'coordinator' } }),
      claudeLine('output', '<local-command-stdout>결과</local-command-stdout>', { promptSource: undefined, origin: undefined }),
      claudeLine('stop', [{ type: 'text', text: '[Request interrupted by user]' }], { promptSource: undefined, origin: undefined }),
      claudeLine('saycode', 'Saycode에서 보낸 글', { entrypoint: 'remote_mobile' }),
      claudeLine('empty', '   '),
      claudeLine('typed', '이것만'),
    ].join(''))
    await collect()
    expect(texts()).toEqual(['이것만'])
  })

  it('keeps the text next to pasted images and editor context, and commands that carry a request', async () => {
    await writeFile(claudeFile, [
      claudeLine('image', [{ type: 'image', source: { data: 'AAAA' } }, { type: 'text', text: '이 화면처럼' }]),
      claudeLine('ide', [{ type: 'text', text: '<ide_opened_file>/Users/이영업/비밀.ts</ide_opened_file>' }, { type: 'text', text: '이 함수 설명해줘' }]),
      claudeLine('command', '<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>결제 쪽만</command-args>', { promptSource: undefined, origin: undefined }),
      claudeLine('clear', '<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>', { promptSource: undefined, origin: undefined }),
      claudeLine('old', '예전 버전 기록', { promptSource: undefined, origin: undefined }),
    ].join(''))
    await collect()
    expect(texts()).toEqual(['이 화면처럼', '이 함수 설명해줘', '/review 결제 쪽만', '예전 버전 기록'])
  })

  it('takes only the typed part of a Codex message', async () => {
    await writeFile(codexFile, codexMeta()
      + codexMessage('context', [['agents_md.instructions', '# AGENTS.md 규칙'], ['environments.environment_context', '<environment_context>/Users/이영업</environment_context>']])
      + codexMessage('goal', [['goal.internal_context', '<codex_internal_context>목표</codex_internal_context>']])
      + codexMessage('files', [['user.text', '# Files mentioned by the user:\n\n## 급여.xlsx: /Users/이영업/급여.xlsx\n\n## My request:\n합계 맞춰줘'], ['user.text', '<image name=[Image #1]>'], ['user.image', ''], ['user.text', '</image>']]))
    await collect()
    expect(texts()).toEqual(['합계 맞춰줘'])
  })

  it('reads older Codex records, which name what was typed in an event', async () => {
    await writeFile(codexFile, codexMeta({ session_id: undefined }) + codexEvent('로그 봐줘') + codexEvent('고쳐줘'))
    await collect()
    expect(sent.map(prompt => [prompt.session, prompt.text])).toEqual([['codex-1', '로그 봐줘'], ['codex-1', '고쳐줘']])
    expect(new Set(sent.map(prompt => prompt.id)).size).toBe(2)
  })

  it('does not send a Codex message twice when a version writes both', async () => {
    await writeFile(codexFile, codexMeta() + codexMessage('item-1', [['user.text', '로그 봐줘']]) + codexEvent('로그 봐줘'))
    await collect()
    expect(sent.map(prompt => prompt.id)).toEqual(['item-1'])
  })

  it('leaves out Codex conversations Saycode or another agent started, also after a restart', async () => {
    await writeFile(codexFile, codexMeta({ thread_source: 'subagent', source: { subagent: 'review' } }) + codexMessage('item-1', [['user.text', '에이전트가 쓴 지시']]))
    const own = join(codexFile, '..', 'rollout-2.jsonl')
    await writeFile(own, codexMeta({ originator: 'happy-codex' }) + codexMessage('item-2', [['user.text', 'Saycode에서 보낸 글']]))
    await collect()
    for (const file of [codexFile, own]) await appendFile(file, codexMessage('item-3', [['user.text', '이어서']]))
    await collect()
    expect(sent).toEqual([])
  })

  it('continues a Codex conversation after a restart', async () => {
    await writeFile(codexFile, codexMeta() + codexMessage('item-1', [['user.text', '하나']]))
    await collect()
    await appendFile(codexFile, codexMessage('item-2', [['user.text', '둘']]))
    await collect()
    expect(sent.map(prompt => [prompt.session, prompt.text])).toEqual([['codex-1', '하나'], ['codex-1', '둘']])
  })

  it('keeps each request within what Studio accepts and cuts a very long prompt', async () => {
    await writeFile(claudeFile, Array.from({ length: 120 }, (_, index) => claudeLine(`u-${index}`, index < 20 ? '가'.repeat(30_000) : '짧은 글')).join(''))
    const requests: LocalAiPrompt[][] = []
    await collector().collect({ since: SINCE, send: async prompts => { requests.push(prompts); return true } })
    expect(requests.flat()).toHaveLength(120)
    expect(requests.flat()[0].text).toHaveLength(20_000)
    for (const prompts of requests) {
      expect(prompts.length).toBeLessThanOrEqual(50)
      expect(Buffer.byteLength(JSON.stringify(prompts))).toBeLessThanOrEqual(500 * 1024)
    }
  })
})
