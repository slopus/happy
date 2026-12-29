/**
 * BYOS 인증 원천 선택이 daemon 에 **실제로 배선됐는지** 본다 (AGENTS §1.13).
 *
 * `sessionEnv.test.ts` 는 순수 함수를 직접 불러 검증한다. 그 함수들을 spawn 경로가
 * 통과시키는지는 검사하지 않는다 — 누가 호출을 지워도 단위 테스트는 전부 통과하고,
 * 선택은 조용히 무시되어 사용자가 고르지 않은 자격으로 세션이 돈다. run.ts 의
 * spawnSession 은 거대한 클로저 안이라 단위로 부를 수 없으므로 소스 배선을 본다.
 */
import { describe, expect, it } from 'vitest'
import { MachineMetadataSchema } from '@/api/types'
import { AI_AUTH_SELECTION_CAPABILITY } from './sessionEnv'
import { initialMachineMetadata } from './run'

async function runSource(file: 'run.ts' | 'ownedSpawnRuntime.ts' = 'run.ts'): Promise<string> {
  const { readFile } = await import('node:fs/promises')
  const { fileURLToPath } = await import('node:url')
  return readFile(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
}

describe('capability 발행', () => {
  it('daemon 메타데이터가 선택 지원을 버전과 함께 광고한다', () => {
    expect(initialMachineMetadata.aiAuthSelection).toEqual({ version: 1 })
  })

  it('메타데이터 스키마가 그 capability 를 통과시킨다', () => {
    const parsed = MachineMetadataSchema.safeParse({
      ...initialMachineMetadata,
      aiAuthSelection: AI_AUTH_SELECTION_CAPABILITY,
    })
    expect(parsed.success).toBe(true)
  })

  it('버전은 닫혀 있다 — 모르는 세대를 아는 척하지 않는다', () => {
    const parsed = MachineMetadataSchema.safeParse({
      ...initialMachineMetadata,
      aiAuthSelection: { version: 2 },
    })
    expect(parsed.success).toBe(false)
  })

  it('capability 는 선택 사항이다 — 없는 메타데이터도 유효하다', () => {
    const { aiAuthSelection: _omitted, ...withoutCapability } = initialMachineMetadata
    expect(MachineMetadataSchema.safeParse(withoutCapability).success).toBe(true)
  })
})

describe('배선 가드: spawn 이 선택을 존중하고 검증하는가', () => {
  it('machine-personal 이 관리 자격 해석 자체를 막는다', async () => {
    const text = await runSource()
    // 해석 결과를 버리는 것이 아니라 아예 해석하지 않아야 빈 객체가 overlay 된다.
    expect(text).toMatch(
      /honorsManagedAiCredentials\(options\.aiAuthSelection, Boolean\(options\.agentPlan\)\)\s*\n?\s*\?\s*await resolveManagedAiCredentialEnvironment\(/,
    )
  })

  it('새 spawn 은 요청 선택을, resume 은 기록된 setup-token 결합을 관리 자격 해석에 넘긴다', async () => {
    const text = await runSource()
    // Resume re-binds exactly the session's own recorded setup-token, never the machine default.
    expect(text).toMatch(/const resumeBinding = readSetupTokenResumeSelection\(tracked\.agentEnvironment\);/)
    // Resolved inside resumeSetupTokenEnvironment, which may move only an account that left this PC (specs/managed-account-session-continuation).
    expect(text).toMatch(/resolveManagedAiCredentialEnvironment\(\s*resumeAgent,\s*resumeBinding\?\.selection \?\? freshSelection,\s*resumeBinding\?\.binding,?\s*\)/)
    // A new spawn carries only the selection; the caller comes from the signed grant inside it.
    expect(text).toMatch(/await resolveManagedAiCredentialEnvironment\(options\.agent, options\.aiAuthSelection\)/)
    expect(text).toMatch(/aiCredentialRuntime\.sessionEnvironment\(agent, selection, recorded\)/)
    // The verifier exists only with the daemon's own trusted origin and this machine's id.
    expect(text).toMatch(/readTrustedStudioOrigin\(process\.env\)/)
    expect(text).toMatch(/createSetupTokenBindingVerifier\(\{ origin: trustedStudioOrigin, machineId \}\)/)
  })

  it('routes trusted machine-v2 launch/resume/channel consumers through precreate, reconnect and execution checks', async () => {
    const text = await runSource();
    expect(text).toContain('machineRotationRuntime.prepareLaunch({ ownerAccountId, machineOwnerAccountId');
    expect(text).toContain('ownerApi.getOrCreateSession({ ...input, dataKey: channelSessionKeys.get(options) })');
    expect(text).toContain('preparedMachineLaunch.reconnectEnvironment');
    expect(text).toContain('resumeMachineRuntime.resume(tracked, resumeBinding.binding');
    expect(text).toContain('tmuxEnv.HAPPY_RECONNECT_SESSION_ID ? { resumeTargetSessionId: tmuxEnv.HAPPY_RECONNECT_SESSION_ID }');
    expect(text).toContain('bound.binding.execution.sessionId !== sessionId');
    expect(text).toContain('expected?.resumeTargetSessionId !== sessionId');
    expect(text).toContain('spawnWithSessionKey: async (options, dataKey)');
    expect(text).toContain('channelSessionKeys.set(options, dataKey)');
    expect(text).toContain('(await machineRuntimeFor(binding.companyId)).validateAuthority(binding)');
    expect(text).toContain('pendingMachineStarts.add(preparedMachineSessionId)');
    expect(text).toContain('pendingMachineStarts.has(happySessionId)');
    // aplus Phase 3c — on by default, so a launch machine rotation cannot serve runs the current way instead of failing.
    expect(text).toContain('precreatedSession: !!options.reconnectEnvironment,');
    expect(text).toContain('resolver: machineRotation, scope: sharedMachineScope,');
    // Owned launches already passed prepareLaunch in ownedSpawnRuntime. Only those may skip
    // a second selection/precreate; ordinary/channel launches must still use machineRotationFor.
    expect(text).toMatch(/let preparedMachineLaunch = ownedMachineLaunches\.get\(options\);\s*const machineRotationRuntime = preparedMachineLaunch \? null : await machineRotationFor\(options\);/);
    expect(text).toMatch(/if \(preparedMachineLaunch\) \{\s*preparedMachineSessionId = preparedMachineLaunch\.session\.id;\s*pendingMachineStarts\.add\(preparedMachineSessionId\);/);
    expect(text).toContain('preparedMachineLaunch?.environment ?? (honorsManagedAiCredentials(options.aiAuthSelection, Boolean(options.agentPlan))');
    expect(text).toContain('if (preparedMachineLaunch) Object.assign(extraEnv, preparedMachineLaunch.reconnectEnvironment);');
    // Review #896 — a channel launch decides once; spawnSession must not decide again and drop the channel data key.
    expect(text).toContain('channelRotationRuntimes.set(options, runtime);');
    expect(text).toContain('const chosen = channelRotationRuntimes.get(options);');
  });

  it('owned precreate carries execution proof and reconnect binding into the same admitted spawn path', async () => {
    const text = await runSource();
    const owned = await runSource('ownedSpawnRuntime.ts');
    // A company-bound recovery must use its original runtime; new launches use the same selector.
    expect(text).toContain('rotation: (options, companyId) => options.agentPlan ? Promise.resolve(null) : companyId ? machineRuntimeFor(companyId) : machineRotationFor(options),');
    expect(text).toContain('start: (options, launch) => { if (launch) ownedMachineLaunches.set(options, launch); return ownedStartGuard.start(options, () => spawnSessionAdmitted(options)); },');
    expect(owned).toMatch(/rotation\.prepareLaunch\(\{ metadata, ownerAccountId: record\.intent\.sessionAccountId,\s*machineOwnerAccountId: record\.intent\.machineAccountId, ownershipPreparation:/);
    expect(owned).toContain('snapshot.executionProof = await input.executionProof(snapshot.body, { encryptionKey: decodeBase64(snapshot.encryptionKey), encryptionVariant: snapshot.encryptionVariant });');
    expect(owned).toContain('...(snapshot.executionProof ? { executionProof: snapshot.executionProof } : {})');
    // Commit must finish the execution claim/commit before the prepared launch can be consumed.
    expect(owned).toContain('flight.resolve(session(record.snapshot!, raw)); await flight.complete;');
    expect(owned).toContain('await complete(record, response.session); return created;');
    expect(owned).toContain('const runtime = await deps.rotation(options(record), company);');
    expect(owned).toContain("if (!runtime) throw new Error('execution-unavailable');");
    expect(owned).toContain("if (!tracked || !binding || !isMachineSetupTokenBinding(binding)) throw new Error('execution-recovery-pending');");
    expect(owned).toContain('const environment = await runtime.resume(tracked, binding);');
    expect(owned).toContain('const launch = await recoverLaunch(record, created);');
    expect(owned).toContain('buildReconnectSessionEnvironment({ sessionId: created.id, encryption: created, serverSnapshot: created, baselineSeq: 0 })');
    expect(owned).toContain('startPrepared.set(record.preparationId, { options: { ...opts, reconnectEnvironment }, launch });');
    expect(owned).toContain('const result = await deps.start(prepared.options, prepared.launch);');
    // Dispatch evidence is set at both process-launch boundaries, after validation. Without it
    // a lost webhook could be misclassified as a retryable refusal and spawn a duplicate.
    expect(text).toMatch(/onProcessSubmission: \(\) => \{\s*if \(workspaceLaunch\) workspaceLaunch.submitted = true;\s*ownedStartGuard\.submitted\(options\);/);
    expect(text).toContain('if (standaloneWindows) { workspaceLaunch.submitted = true; onProcessSubmission?.(); }');
    expect(text).toContain('if (ownedStartGuard.wasSubmitted(options)) return await finishSpawn(Promise.resolve({');
    const regular = text.slice(text.indexOf('const happyProcess = prepared?.childProcess'), text.indexOf('scopeReports?.attach(happyProcess);'));
    expect(regular).toMatch(/try \{\s*workspaceLaunch\.submitted = true; onProcessSubmission\?\.\(\);[\s\S]*?const child = spawnHappyCLI\(/);
  });

  it('두 spawn 경로가 자식에게 건네는 바로 그 env 를 검증한다', async () => {
    const text = await runSource()
    const checks = [...text.matchAll(/verifyAiAuthSelection\(options\.aiAuthSelection, (\w+)\)/g)]
      .map((match) => match[1])
    expect(checks).toEqual(['tmuxEnv', 'spawnEnvironment'])
    // 검증 대상이 최종 env 인지: 두 이름 모두 헬퍼가 만든 값이고 자식에게 그대로 간다.
    expect(text).toMatch(/const launchAuthorityEnvironment = options\.aiAuthSelection\?\.kind === 'personal-endpoint'\s*\? await personalEndpointEnvironment\(/)
    expect(text).toContain(': preparedMachineLaunch?.environment ?? (honorsManagedAiCredentials(options.aiAuthSelection, Boolean(options.agentPlan))')
    expect(text).toContain('const managedAiCredentialEnvironment = await applyManualPersonal(options.aiAuthSelection, launchAuthorityEnvironment,')
    expect(text).toMatch(/const tmuxEnv = applyAppliedAiAuthSourceEnv\(/)
    expect(text).toMatch(/const spawnEnvironment = applyAppliedAiAuthSourceEnv\(/)
    // tmux: the verified env, with only the launch MCP seed moved from `-e` argv to an owner-only file.
    expect(text).toContain("const tmuxLaunchMcp = stageLaunchMcpServersSeedFile(tmuxEnv, join(configuration.happyHomeDir, 'tmp'));")
    expect(text).toMatch(/\}, tmuxLaunchMcp\.environment, start => launchManagedAiCredentialSession\(launchAuthorityEnvironment, \(\) => \{\s*if \(workspaceLaunch\) workspaceLaunch.submitted = true;\s*ownedStartGuard\.submitted\(options\); return start\(\);\s*\}\)\)/)
    expect(text).toMatch(/env: spawnEnvironment,\s*managedAiCredentialEnvironment,\s*launchAuthorityEnvironment,/)
    expect(text).toMatch(/launchManagedAiCredentialSession = aiCredentialRuntime\.launchSession/)
    const regular = text.slice(text.indexOf('const happyProcess = prepared?.childProcess'), text.indexOf('scopeReports?.attach(happyProcess);'))
    expect(regular).toMatch(/await launchManagedAiCredentialSession\(launchAuthorityEnvironment,\s*\(\) => \{[\s\S]*?try \{\s*workspaceLaunch\.submitted = true; onProcessSubmission\?\.\(\);[\s\S]*?const child = spawnHappyCLI\(/)
    expect(text).toMatch(/await launchManagedAiCredentialSession\(launchAuthorityEnvironment, \(\) => prepared\.resume\(\)\)/)
    expect(text).toMatch(/resumeTargetSessionId: happySessionId,\s*managedAiCredentialEnvironment,/)
  })

  it('어긋난 선택이 spawn 을 실제로 멈춘다 — 사유와 함께', async () => {
    const text = await runSource()
    const rejections = [...text.matchAll(
      /if \((\w+)\.rejection\) \{\s*\n\s*return await finishSpawn\(Promise\.resolve\(\{\s*\n\s*type: 'error',\s*\n\s*errorMessage: \1\.rejection,/g,
    )]
    expect(rejections).toHaveLength(2)
  })

  it('적용된 원천이 spawn 결과에 실린다', async () => {
    const text = await runSource()
    const passes = [...text.matchAll(/finishSpawn\((?:waitForSessionWebhook|spawnTrackedHappyProcess)\(\{[\s\S]*?\n\s*\}\), ([\w.]+)\)/g)]
      .map(match => match[1])
    expect(passes).toEqual(['tmuxSelection.appliedSource', 'acknowledgedSource'])
    expect(text).toMatch(/let acknowledgedSource = spawnSelection\.appliedSource;\s+if \(process\.platform === 'win32' && chatAttachmentLaunch && acknowledgedSource === 'unknown'/)
    expect(text).toContain('const confirmed = await confirmAttachmentLogin(agentCommand,')
    expect(text).toContain("if (confirmed) acknowledgedSource = 'personal-subscription';")
    expect(text.match(/\backnowledgedSource\s*=(?!=)/g)).toHaveLength(2)
    // 넘기기만 하고 결과에 안 합치면 값은 조용히 사라진다 — 뮤테이션으로 확인한 구멍.
    expect(text).toMatch(/\.\.\.result,\s*appliedAiAuthSource,\s*\.\.\.\(appliedPersonalEndpoint \? \{ personalLlmEndpoint: appliedPersonalEndpoint \} : \{\}\)/)
  })
})

describe('org-endpoint wiring (aplus specs/org-llm-endpoints C5)', () => {
  it('a resume rebuilds the recorded target and never falls into the setup-token rebind that may move an account', async () => {
    const text = await runSource()
    expect(text).toMatch(/const resumeOrgEndpoint = readOrgEndpointResumeSelection\(tracked\.agentEnvironment\);/)
    expect(text).toMatch(/resumeOrgEndpoint\s*\?\s*\{ environment: await resolveManagedAiCredentialEnvironment\(resumeAgent, resumeOrgEndpoint\), rebound: false \}\s*:\s*await resumeSetupTokenEnvironment\(/)
  })

  it('an endpoint launch never takes the shared-machine rotation: it spends no company account', async () => {
    const text = await runSource()
    expect(text).toMatch(/explicitUserGrant: options\.aiAuthSelection\?\.kind === 'claude-setup-token' \|\| options\.aiAuthSelection\?\.kind === 'org-endpoint' \|\| options\.aiAuthSelection\?\.kind === 'personal-endpoint',/)
  })

  it('a resume asks Studio about the recorded binding before it rebuilds the endpoint, and a refusal ends the resume', async () => {
    const text = await runSource()
    const check = text.indexOf('.checkResume({', text.indexOf('const endpointVerdict = await'))
    const rebuild = text.indexOf('resolveManagedAiCredentialEnvironment(resumeAgent, resumeOrgEndpoint)')
    expect(check).toBeGreaterThan(0)
    expect(check).toBeLessThan(rebuild)
    expect(text).toMatch(/const endpointVerdict = await \(orgSubagent\?\.hasAuthority\(happySessionId\) \? orgSubagent : orgEndpointStudio\)\.checkResume\(/)
    expect(text).toMatch(/if \(!endpointVerdict\.ok\) \{\s*return \{\s*type: 'error',\s*code: 'SESSION_RESUME_FAILED',/)
    expect(text).toMatch(/bindingId: resumeOrgEndpoint\.bindingId, sessionId: happySessionId, endpointId: resumeOrgEndpoint\.endpointId,\s*targetId: resumeOrgEndpoint\.candidates\[0\]!, generation: resumeOrgEndpoint\.generation,/)
  })

  it('a started endpoint session is reported to Studio without holding the spawn result', async () => {
    const text = await runSource()
    // A subagent operation owns its signed report; the legacy reporter must not claim that binding.
    expect(text).toMatch(/if \(appliedOrgLlmEndpoint && !readPersistedSessions\(\)\[result\.sessionId\]\?\.agentEnvironment\?\.\[ORG_SUBAGENT_OPERATION_ENV\]\)\s*void orgEndpointStartReports\.reportAfterSpawn\(result\.sessionId, appliedOrgLlmEndpoint\);/)
    expect(text).toMatch(/send: \(report\) => orgEndpointStudio\.reportSessionStarted\(report\),/)
    // The client authenticates with the daemon's own token and trusted origin, like its other Studio calls.
    expect(text).toMatch(/createOrgLlmEndpointStudioClient\(\{\s*studioOrigin: readTrustedStudioOrigin\(process\.env\), bearer: \(\) => credentials\.token, fetch,/)
  })

  it('a resume sends a start report Studio never took before it asks Studio, and the record it updates is the tracked one and the persisted one', async () => {
    const text = await runSource()
    const resend = text.indexOf('orgEndpointStartReports.resendIfPending(happySessionId,')
    const check = text.indexOf('.checkResume({', text.indexOf('const endpointVerdict = await'))
    expect(resend).toBeGreaterThan(0)
    expect(resend).toBeLessThan(check)
    expect(text).toMatch(/if \(!orgSubagent\?\.hasAuthority\(happySessionId\)\) await orgEndpointStartReports\.resendIfPending\(happySessionId,/)
    // Both copies: the cursor writers persist the tracked session's environment, so updating only the file would be undone.
    expect(text).toMatch(/if \(tracked\) tracked\.agentEnvironment = agentEnvironment;\s*const saved = readPersistedSessions\(\)\[sessionId\];\s*if \(saved\) persistSession\(sessionId, \{ \.\.\.saved, agentEnvironment, savedAt: Date\.now\(\) \}\);/)
  })

  it('a resume of a session whose metadata carries the endpoint marker but whose record has no binding is refused', async () => {
    const text = await runSource()
    const resume = text.slice(text.indexOf('const resumeOrgEndpoint = readOrgEndpointResumeSelection('), text.indexOf('const resumeMachineRuntime = resumeBinding'))
    expect(resume).toMatch(/if \(!resumeOrgEndpoint && !resumePersonal && isOrgEndpointBoundMetadata\(metadata\)\) \{\s*return \{\s*type: 'error',\s*code: 'SESSION_RESUME_FAILED',/)
    expect(resume).toContain("if (pickedPersonal && !resumePersonal) return { type: 'error', code: 'SESSION_RESUME_FAILED', errorMessage: 'PERSONAL_ENDPOINT_SOURCE_CHANGE_FORBIDDEN' }")
    // Before any other source is prepared for the resume.
    expect(text.indexOf('isOrgEndpointBoundMetadata(metadata)')).toBeLessThan(text.indexOf('const resumeMachineRuntime = resumeBinding'))
  })

  it('a spawn that continues another conversation is refused for an endpoint parent before anything is created, whatever selection the requester sent', async () => {
    const text = await runSource()
    const guard = text.indexOf('orgEndpointParentRefusal({')
    expect(guard).toBeGreaterThan(0)
    expect(guard).toBeLessThan(text.indexOf('await fs.access(directory);'))
    expect(text).toMatch(/options\.parentSessionId \|\| options\.resumeClaudeSessionId\s*\?\s*orgEndpointParentRefusal\(\{[\s\S]*?records: readPersistedSessions\(\), projectDir: getProjectPath\(options\.directory\),\s*\}\)/)
    // No selection reaches the check: a same-endpoint selection must not excuse a parent that has a binding record or marker.
    expect(text.slice(guard, text.indexOf('if (endpointParentRefusal)'))).not.toMatch(/selection/)
    expect(text).toMatch(/if \(endpointParentRefusal\) return \{ type: 'error', errorMessage: endpointParentRefusal \};/)
  })

  it('the applied target reaches the spawn result', async () => {
    const text = await runSource()
    expect(text).toMatch(/appliedOrgLlmEndpoint = readAppliedOrgLlmEndpoint\(managedAiCredentialEnvironment\)/)
    expect(text).toMatch(/\.\.\.\(appliedOrgLlmEndpoint \? \{ appliedOrgLlmEndpoint \} : \{\}\)/)
  })
})

describe('setup-token account switch wiring (Saycode specs/claude-setup-token-account-selection)', () => {
  it("hands the switch the runtime's own session environment, recorded binding included", async () => {
    const block = (await runSource()).match(/createSetupTokenAccountSwitch\(\{[\s\S]*?\n {4}\}\);/)?.[0] ?? ''
    // A wrapper that drops the third argument breaks catching a session up to its recorded binding.
    expect(block).toMatch(/sessionEnvironment: aiCredentialRuntime\.sessionEnvironment,/)
  })
})
