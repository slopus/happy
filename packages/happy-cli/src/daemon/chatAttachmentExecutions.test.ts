import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createChatAttachmentExecutions } from './chatAttachmentExecutions'
import type { TrackedSession } from './types'

const workspaceRoot = join(tmpdir(), '한글 & QA', '실행 경로')

function child(overrides: Partial<TrackedSession> = {}): TrackedSession {
    return { pid: 101, happySessionId: 'session-1', startedBy: 'daemon', directory: workspaceRoot, sharedSetupTokenAccount: 'fixture-account-1', ...overrides }
}

function fixture() {
    const original = child()
    let sessions = [original]
    let alive = true
    let revision = 'credential-1'
    const authority = createChatAttachmentExecutions({
        children: () => sessions,
        isAlive: () => alive,
        credentialRevision: () => revision,
    })
    return {
        authority, original,
        replace: (next: TrackedSession[]) => { sessions = next },
        end: () => { alive = false },
        changeCredential: (next: string) => { revision = next },
    }
}

describe('chat attachment execution evidence', () => {
    it('names the launch that a staged reader was handed to, without its organization', () => {
        const { authority } = fixture()
        const launch = { ref: 'b8170ed2-3f75-4b27-9d64-ca9eb9b15021', companyId: 'org-1', targetKind: 'project', targetId: 'project-1' } as const
        authority.record('session-1', 'codex', 'personal-subscription', launch)
        const execution = authority.read('session-1')!
        expect(execution.launchRef).toBe(launch.ref)
        expect(execution).not.toHaveProperty('companyId')
    })

    it('reports the working directory and launch source of the live process without its credential identifier', () => {
        const { authority } = fixture()
        authority.record('session-1', 'claude', 'personal-subscription')
        const evidence = authority.read('session-1')
        expect(evidence).toEqual({
            version: 2, sessionId: 'session-1', executionId: expect.any(String),
            agent: 'claude', appliedAiAuthSource: 'personal-subscription', workspaceRoot,
        })
        expect(authority.read('session-1')).toEqual(evidence)
        expect(authority.read('other-session')).toBeNull()
    })

    it('refuses an unverified launch directory and retires an existing binding if the directory changes', () => {
        const { authority, original, replace } = fixture()
        replace([child({ directory: 'relative/workspace' })])
        authority.record('session-1', 'codex', 'platform-gateway')
        expect(authority.read('session-1')).toBeNull()

        replace([original])
        authority.record('session-1', 'codex', 'platform-gateway')
        expect(authority.read('session-1')?.workspaceRoot).toBe(workspaceRoot)
        original.directory = join(tmpdir(), '다른 폴더')
        expect(authority.read('session-1')).toBeNull()
        original.directory = workspaceRoot
        expect(authority.read('session-1')).toBeNull()
    })

    it('retires evidence on a credential change even if the previous credential is restored', () => {
        const { authority, changeCredential } = fixture()
        authority.record('session-1', 'codex', 'platform-gateway')
        changeCredential('credential-2')
        expect(authority.read('session-1')).toBeNull()
        changeCredential('credential-1')
        expect(authority.read('session-1')).toBeNull()
    })

    it('does not associate evidence with a detached or replacement PID or an unknown source', () => {
        const { authority, original, replace, end } = fixture()
        authority.record('session-1', 'codex', 'unknown')
        expect(authority.read('session-1')).toBeNull()
        authority.record('session-1', 'codex', 'org-bundle')
        const first = authority.read('session-1')
        expect(first).not.toBeNull()
        replace([original, child({ pid: 202 })])
        expect(authority.read('session-1')).toBeNull()
        replace([child()])
        expect(authority.read('session-1')).toBeNull()
        authority.record('session-1', 'codex', 'org-bundle')
        expect(authority.read('session-1')?.executionId).not.toBe(first?.executionId)
        end()
        expect(authority.read('session-1')).toBeNull()
    })

    it('does not accept adopted processes or use an execution after explicit account revocation', () => {
        const { authority, original, replace } = fixture()
        replace([child({ startedBy: 'persisted' })])
        authority.record('session-1', 'claude', 'personal-subscription')
        expect(authority.read('session-1')).toBeNull()
        replace([original])
        authority.record('session-1', 'claude', 'personal-subscription')
        expect(authority.read('session-1')).not.toBeNull()
        authority.revoke(original)
        expect(authority.read('session-1')).toBeNull()
    })
})
