/**
 * Saycode Desktop specs/terminal-native-agent — a session lending its native screen to `scode` keeps the idle guard's
 * local-session protection, including after a daemon restart. run.ts 는 거대한 클로저라 단위로 부를 수 없으므로 소스
 * 배선을 본다(sharedSetupTokenSwitchWiring.test.ts 와 같은 방식) — 표시가 저장·복구에서 빠지면, 재시작 뒤 사람이 앉아 있는
 * 화면을 빈 대화 정리가 끈다.
 */
import { describe, expect, it } from 'vitest'

async function runSource(): Promise<string> {
  const { readFile } = await import('node:fs/promises')
  const { fileURLToPath } = await import('node:url')
  return readFile(fileURLToPath(new URL('./run.ts', import.meta.url)), 'utf8')
}

describe('terminal attach reaper wiring', () => {
  it('marksEveryTrackedSpawnThatLendsANativeScreenFreshAndTmux', async () => {
    const source = await runSource()
    expect(source).toContain("...(env[TERMINAL_ATTACH_ENV] === '1' ? { terminalAttach: true } : {}),")
    expect(source).toContain("...(tmuxEnv[TERMINAL_ATTACH_ENV] === '1' ? { terminalAttach: true } : {}),")
  })

  it('keepsTheMarkAcrossADaemonRestartThroughTheTrackedSessionStateFile', async () => {
    const source = await runSource()
    const serialize = source.slice(source.indexOf('const serializeTrackedSessions = ('), source.indexOf('let persistTrackedSessions'))
    expect(serialize).toContain('...(s.terminalAttach ? { terminalAttach: true } : {}),')
    const recovered = source.slice(source.indexOf('const recovered: TrackedSession = {'), source.indexOf('pidToTrackedSession.set(persisted.pid, recovered);'))
    expect(recovered).toContain('...(persisted.terminalAttach ? { terminalAttach: true } : {}),')
  })

  it('keepsTheLatestReportOfAnAttachedScreenOnTheTrackedSession', async () => {
    const source = await runSource()
    const merge = source.slice(source.indexOf('const prev = trackedSession.runtime;'), source.indexOf('autonomousQualityGateRegistry.noteSessionRuntime('))
    expect(merge).toContain('const terminalScreen = runtime.terminalScreen ?? prev?.terminalScreen;')
    expect(merge).toContain('...(terminalScreen !== undefined ? { terminalScreen } : {}),')
  })

  it('handsTheMarkToTheIdleStopGuard', async () => {
    const source = await runSource()
    const guard = source.slice(source.indexOf('const decision = evaluateIdleStopGuard({'))
    expect(guard.slice(0, guard.indexOf('});'))).toContain('...(session.terminalAttach ? { terminalAttach: true } : {}),')
  })
})

describe('terminal attach resume wiring (R10)', () => {
  const resumeSource = async () => {
    const source = await runSource()
    return source.slice(source.indexOf('const resumeSession = async ('), source.indexOf('const queueCheckpointRestart ='))
  }

  it('settlesTheLentScreenBeforeAResumeIsSharedOrStarted', async () => {
    const resume = await resumeSource()
    const order = ['if (options?.terminalAttach) {', 'await settleLentScreen({ underway: () => resumeInFlight.get(happySessionId),', "if (screen === 'lent') return { type: 'success', sessionId: happySessionId };", "code: 'SESSION_LIVE'", 'rmSync(terminalAttachRecordPath(', 'return shareResumeInFlight(']
    const positions = order.map((step) => resume.indexOf(step))
    expect(positions).not.toContain(-1)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
  })

  // A resume that waits for the previous runner still starts a new one: a live runner alone does not mean this request started none.
  it('remembersTheEnvironmentOfAResumeUnlessTheScreenIsAlreadyLent', async () => {
    const source = await runSource()
    const remember = source.slice(source.indexOf('const resumeRememberingEnvironment ='), source.indexOf('const recoverSession = ('))
    expect(remember).toContain('(options?.terminalAttach === true && !lentScreen(sessionId).published())')
  })

  it('answersWhetherAScreenIsLentFromTheLiveRunnerAndItsRecord', async () => {
    const source = await runSource()
    expect(source).toContain('createDaemonSessionStateHandler(getCurrentChildren, (sessionId) => { const screen = lentScreen(sessionId); return screen.lending() && screen.published(); })')
  })

  it('asksTheResumedRunnerToLendItsScreenOnlyWhenTheRequestDoes', async () => {
    const source = await runSource()
    const explicit = source.slice(source.indexOf('explicit: {\n              ...reconnectEnvironment,'), source.indexOf('agentEnvironment: tracked.agentEnvironment,\n            sessionId: happySessionId,'))
    expect(explicit).toContain("...(options?.terminalAttach ? { [TERMINAL_ATTACH_ENV]: '1' } : {}),")
  })
})
