/**
 * aplus-dev-studio specs/agent-harness-f1-cli-env-key-report R1·R4: every new session process gets the
 * report of which project keys its request asked for. Spawn (recover goes through it) and resume
 * (checkpoint restart goes through it) are closures inside runDaemon, so — like
 * spawnCallerGrantOrder.test.ts — this pins the wiring in the source.
 */
import { describe, expect, it } from 'vitest'

async function runSource(startMarker: string, endMarker: string): Promise<string> {
  const { readFile } = await import('node:fs/promises')
  const { fileURLToPath } = await import('node:url')
  const source = await readFile(fileURLToPath(new URL('./run.ts', import.meta.url)), 'utf8')
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  return source.slice(start, end)
}

describe('the daemon reports requested project keys to each new session process', () => {
  it('spawn: reports against what it forwards, before the variables are expanded and anything launches', async () => {
    const spawn = await runSource('const spawnSessionUnchecked = async (', 'const spawnSession = async (')
    // A spawn that continues a conversation (recovery, fork) reports as a resume; both compare the request's own surviving values.
    const report = spawn.search(/extraEnv\[ENV_KEY_REPORT_ENV\] = encodeEnvKeyReport\(buildEnvKeyReport\(\{\s*origin: options\.resumeClaudeSessionId \|\| options\.resumeCodexThreadId \? 'resume' : 'spawn',\s*requested: options\.environmentVariables,\s*forwarded: requestEnvironmentReachingSession\(options\.environmentVariables, managedAiCredentialEnvironment\),\s*isUnsafe: isUnsafeRequestKey/)
    expect(report).toBeGreaterThan(-1)
    for (const later of ['expandEnvironmentVariables(extraEnv', 'tmux.spawnInTmux(', 'spawnTrackedHappyProcess(']) {
      const at = spawn.indexOf(later)
      expect(at, later).toBeGreaterThan(report)
    }
  })

  it('resume: reports the resume and automation requests after the MCP environment is prepared, before the child launches', async () => {
    const resume = await runSource('const spawnResumedSession = async (', 'const resumeSession = async (')
    const prepared = resume.indexOf('if (!mcpEnvironment.ok)')
    const report = resume.search(/const requestedResumeEnvironment = \{ \.\.\.options\?\.environmentVariables, \.\.\.options\?\.automation\?\.environmentVariables \};\s*mcpEnvironment\.environmentVariables\[ENV_KEY_REPORT_ENV\] = encodeEnvKeyReport\(buildEnvKeyReport\(\{\s*origin: 'resume',\s*requested: requestedResumeEnvironment,\s*forwarded: requestEnvironmentReachingSession\(requestedResumeEnvironment, managedAiCredentialEnvironment\),\s*isUnsafe: isUnsafeRequestKey/)
    expect(prepared).toBeGreaterThan(-1)
    expect(report).toBeGreaterThan(prepared)
    expect(resume.indexOf('applyLessonLaunchEnvironment(')).toBeGreaterThan(report)
  })
})
