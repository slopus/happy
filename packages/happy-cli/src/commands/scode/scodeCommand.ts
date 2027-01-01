/**
 * `scode` — open Claude Code or Codex in its native screen on a Saycode conversation (Saycode Desktop
 * specs/terminal-native-agent T8).
 *
 * The Desktop starts the conversation exactly as a person's new conversation (same login, organization policy,
 * AI account and approvals); scode only asks for it and then attaches the native screen. It never falls back to
 * starting an agent itself: every failure ends here with what to do next.
 */
import type { ScodeAgent, ScodeOutcome, ScodeProgress, ScodeRefusalReason, ScodeRequest, ScodeTarget } from './brokerClient'
import { buildScodeRequest } from './brokerClient'
import { codexSupportsRemote } from './attachCodex'

export type ScodeArgs = { kind: 'target'; target: ScodeTarget } | { kind: 'help' } | { kind: 'version' } | { kind: 'usage' }

export interface ScodeCommandDeps {
    cwd: string
    env: NodeJS.ProcessEnv
    platform: NodeJS.Platform
    request(request: ScodeRequest, onProgress: (stage: ScodeProgress) => void): Promise<ScodeOutcome>
    /** Attaches the native screen; resolves to the exit code. */
    attach(session: { sessionId: string; agent: ScodeAgent; happyHomeDir: string; cliPath?: string }): Promise<number>
    /** `codex --version`, or null when `codex` is not installed. */
    codexVersion(): Promise<string | null>
    write(text: string): void
    version: string
    /** How the daemon of this PC is started again (`daemonStartCommand`). */
    daemonStartCommand: string
    signal: AbortSignal
}

/** `scode [claude|codex] [first message…]`, `scode "first message"`, `scode resume <id>`. */
export function parseScodeArgs(args: string[]): ScodeArgs {
    const [first, ...rest] = args
    if (first === '--help' || first === '-h') return { kind: 'help' }
    if (first === '--version' || first === '-v') return { kind: 'version' }
    if (first === 'resume') {
        const [id, ...extra] = rest
        return id && extra.length === 0 && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? { kind: 'target', target: { kind: 'resume', sessionId: id } } : { kind: 'usage' }
    }
    // The agent's own options are not passed through: the Desktop decides model, permissions and effort.
    if (first?.startsWith('-')) return { kind: 'usage' }
    const agent: ScodeAgent = first === 'codex' ? 'codex' : 'claude'
    const words = first === 'claude' || first === 'codex' ? rest : args
    const prompt = words.join(' ').trim()
    return { kind: 'target', target: { kind: 'open', agent, ...(prompt ? { prompt } : {}) } }
}

type Messages = { usage: string; progress: Record<ScodeProgress, string>; refused: Record<ScodeRefusalReason, string>; desktopUnavailable: string; notInstalled: string; noDesktop: string; daemonUnavailable(start: string): string; daemonOutdated(start: string): string; relayUnavailable: string; noCodex: string; oldCodex: string }

const KO: Messages = {
    usage: [
        '사용법:',
        '  scode [첫 메시지]              Claude Code 원래 화면으로 이 폴더에서 새 대화',
        '  scode codex [첫 메시지]        Codex 원래 화면으로 이 폴더에서 새 대화',
        '  scode resume <대화ID>          이 컴퓨터의 대화에 다시 붙기',
        '',
        '대화는 Saycode 데스크톱이 같은 계정·조직 설정·보안 규칙으로 시작하고 Saycode에 남습니다.',
        'Saycode 앱이 없는 작업PC(ssh·VS Code 원격)에서는 happy scode 로 실행하면 내 컴퓨터의 Saycode 앱에서 허용합니다.',
    ].join('\n'),
    progress: {
        'launching': 'Saycode 데스크톱을 여는 중…',
        'waiting-window': 'Saycode 데스크톱 창을 기다리는 중…',
        'waiting-approval': 'Saycode 데스크톱에서 허용을 기다리는 중…',
        'waiting-desktop': '내 컴퓨터의 Saycode 앱에서 허용을 기다리는 중… 앱 알림을 확인하세요.',
        'starting': '대화를 시작하는 중…',
    },
    refused: {
        'protocol-version': 'Saycode 앱과 scode의 버전이 맞지 않아요. Saycode 앱을 최신 버전으로 업데이트하세요.',
        'malformed': '요청을 읽지 못했어요. Saycode 앱을 최신 버전으로 업데이트하세요.',
        'not-signed-in': 'Saycode 데스크톱에 로그인한 뒤 다시 실행하세요.',
        'no-work-pc': '이 컴퓨터가 작업PC로 등록돼 있지 않아요. Saycode 데스크톱에서 이 컴퓨터를 작업PC로 등록하세요.',
        'work-pc-offline': '이 컴퓨터의 작업PC 연결이 끊겨 있어요. Saycode 데스크톱에서 연결 상태를 확인하세요.',
        'folder-not-allowed': '이 폴더에서는 대화를 열 수 없어요. 홈 폴더 아래의 프로젝트 폴더에서 실행하세요.',
        'denied': 'Saycode 데스크톱에서 거절했어요.',
        'approval-timeout': 'Saycode 데스크톱에서 허용을 기다리다 시간이 지났어요. 다시 실행하세요.',
        'agent-unavailable': '이 AI를 쓸 수 없어요. Saycode 데스크톱의 내 설정 › AI 도구에서 연결 상태와 조직 정책을 확인하세요.',
        'cli-install-failed': '필요한 CLI를 준비하지 못했어요. Saycode에서 설치 상태를 확인하고 다시 실행하세요.',
        'session-not-found': '그 대화를 찾지 못했어요. 대화 ID를 확인하세요.',
        'session-not-attachable': '이 컴퓨터의 Claude Code·Codex 대화만 다시 열 수 있어요.',
        'session-busy': 'Saycode에서 이 대화가 아직 작업 중이에요. 작업이 끝난 뒤 다시 실행하세요.',
        'start-failed': '대화를 시작하지 못했어요. 잠시 뒤 다시 실행하세요.',
    },
    desktopUnavailable: 'Saycode 데스크톱에 연결하지 못했어요. 앱을 연 뒤 다시 실행하세요.',
    notInstalled: 'scode는 Saycode 데스크톱의 내 설정 › AI 도구에서 설치한 명령으로 실행하세요.',
    noDesktop: '이 PC를 쓰는 내 Saycode 앱이 열려 있지 않아요. 내 컴퓨터에서 Saycode를 열고 다시 실행하세요.',
    daemonUnavailable: (start) => `이 PC의 Saycode 실행기(Happy 데몬)가 꺼져 있어요. ${start} 로 켠 뒤 다시 실행하세요.`,
    daemonOutdated: (start) => `이 PC의 Happy CLI가 이 기능을 지원하지 않아요. npm i -g @buzzni/happy-cli 로 업데이트하고 ${start} 로 다시 켜세요.`,
    relayUnavailable: '이 PC는 다른 컴퓨터의 Saycode 앱에 허용을 물을 수 없어요. 이 PC의 Saycode 앱에서 scode를 설치해 실행하세요.',
    noCodex: 'Codex CLI를 찾지 못했어요. Codex CLI를 설치한 뒤 다시 실행하세요.',
    oldCodex: 'Codex 원래 화면을 붙이려면 Codex CLI 0.172.0 이상이 필요해요. codex update 로 업데이트하세요.',
}

const EN: Messages = {
    usage: [
        'Usage:',
        '  scode [first message]          New conversation here in the native Claude Code screen',
        '  scode codex [first message]    New conversation here in the native Codex screen',
        '  scode resume <conv-id>         Attach again to a conversation on this computer',
        '',
        'Saycode Desktop starts the conversation with the same account, organization settings and security rules, and keeps it in Saycode.',
        'On a work PC without the Saycode app (ssh, VS Code Remote), run happy scode and approve it in the Saycode app on your computer.',
    ].join('\n'),
    progress: {
        'launching': 'Opening Saycode Desktop…',
        'waiting-window': 'Waiting for a Saycode Desktop window…',
        'waiting-approval': 'Waiting for your approval in Saycode Desktop…',
        'waiting-desktop': 'Waiting for your approval in the Saycode app on your computer… Check its notification.',
        'starting': 'Starting the conversation…',
    },
    refused: {
        'protocol-version': 'Saycode and scode versions do not match. Update the Saycode app.',
        'malformed': 'The request could not be read. Update the Saycode app.',
        'not-signed-in': 'Sign in to Saycode Desktop, then run it again.',
        'no-work-pc': 'This computer is not registered as a work PC. Register it in Saycode Desktop.',
        'work-pc-offline': 'This computer\'s work PC is disconnected. Check its connection in Saycode Desktop.',
        'folder-not-allowed': 'A conversation cannot be opened in this folder. Run it in a project folder under your home folder.',
        'denied': 'It was denied in Saycode Desktop.',
        'approval-timeout': 'Waiting for approval in Saycode Desktop timed out. Run it again.',
        'agent-unavailable': 'This AI is not available. Check its connection and your organization policy in My settings › AI tools.',
        'cli-install-failed': 'The required CLI could not be prepared. Check the installation in Saycode and try again.',
        'session-not-found': 'That conversation was not found. Check the conversation id.',
        'session-not-attachable': 'Only Claude Code and Codex conversations on this computer can be opened again.',
        'session-busy': 'This conversation is still working in Saycode. Run it again once it has finished.',
        'start-failed': 'The conversation could not be started. Try again in a moment.',
    },
    desktopUnavailable: 'Could not reach Saycode Desktop. Open the app and run it again.',
    notInstalled: 'Run scode through the command installed from Saycode Desktop (My settings › AI tools).',
    noDesktop: 'No Saycode app of yours that uses this PC is open. Open Saycode on your computer and run it again.',
    daemonUnavailable: (start) => `The Saycode runner (Happy daemon) on this PC is not running. Start it with ${start} and run it again.`,
    daemonOutdated: (start) => `The Happy CLI on this PC does not support this yet. Update it with npm i -g @buzzni/happy-cli and restart it with ${start}.`,
    relayUnavailable: 'This PC cannot ask the Saycode app on another computer. Install scode from the Saycode app on this PC and run it there.',
    noCodex: 'Codex CLI was not found. Install the Codex CLI and run it again.',
    oldCodex: 'Attaching the native Codex screen needs Codex CLI 0.172.0 or later. Update it with codex update.',
}

export async function runScodeCommand(args: string[], deps: ScodeCommandDeps): Promise<number> {
    const text = /^ko/i.test(deps.env.LC_ALL || deps.env.LC_MESSAGES || deps.env.LANG || '') ? KO : EN
    const parsed = parseScodeArgs(args)
    if (parsed.kind === 'help') { deps.write(`${text.usage}\n`); return 0 }
    if (parsed.kind === 'version') { deps.write(`scode ${deps.version}\n`); return 0 }
    if (parsed.kind === 'usage') { deps.write(`${text.usage}\n`); return 2 }
    const windows = deps.platform === 'win32'

    /** The native Codex screen attaches with `--remote`; checked before a conversation is started that it could not open. */
    const codexReady = async (): Promise<boolean> => {
        const version = await deps.codexVersion()
        if (version !== null && codexSupportsRemote(version)) return true
        deps.write(`${version === null ? text.noCodex : text.oldCodex}\n`)
        return false
    }
    const target = parsed.target
    // A Windows Desktop prepares Codex itself; through this PC's daemon nobody does, so it is checked here too.
    const checkCodex = !windows || !deps.env.SAYCODE_DESKTOP_USER_DATA
    if (target.kind === 'open' && target.agent === 'codex' && checkCodex && !await codexReady()) return 1
    const request = buildScodeRequest(target, { cwd: deps.cwd, termProgram: deps.env.TERM_PROGRAM })
    const outcome = await deps.request(request, (stage) => deps.write(`${text.progress[stage]}\n`))
    switch (outcome.kind) {
        case 'ready':
            if (checkCodex && target.kind === 'resume' && outcome.agent === 'codex' && !await codexReady()) return 1
            return deps.attach({ sessionId: outcome.sessionId, agent: outcome.agent, happyHomeDir: outcome.happyHomeDir, ...(outcome.cliPath ? { cliPath: outcome.cliPath } : {}) })
        case 'refused': deps.write(`${text.refused[outcome.reason]}\n`); return 1
        case 'desktop-unavailable': deps.write(`${text.desktopUnavailable}\n`); return 1
        case 'not-installed': deps.write(`${text.notInstalled}\n`); return 1
        case 'no-desktop': deps.write(`${text.noDesktop}\n`); return 1
        case 'daemon-unavailable': deps.write(`${text.daemonUnavailable(deps.daemonStartCommand)}\n`); return 1
        case 'daemon-outdated': deps.write(`${text.daemonOutdated(deps.daemonStartCommand)}\n`); return 1
        case 'relay-unavailable': deps.write(`${text.relayUnavailable}\n`); return 1
        case 'cancelled': return 130
    }
}
