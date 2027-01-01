import { describe, expect, it, vi } from 'vitest'
import { assertTerminalAttachSpawn, settleLentScreen } from './terminalAttachSpawn'

describe('assertTerminalAttachSpawn (Saycode Desktop specs/terminal-native-agent T10)', () => {
    it('acceptsAnAbsentOrFalseOptionForAnyAgent', () => {
        expect(() => assertTerminalAttachSpawn({ agent: 'claude' })).not.toThrow()
        expect(() => assertTerminalAttachSpawn({ terminalAttach: false, agent: 'gemini' })).not.toThrow()
    })

    it('acceptsItForClaudeAndCodexSessions', () => {
        expect(() => assertTerminalAttachSpawn({ terminalAttach: true, agent: 'codex' })).not.toThrow()
        expect(() => assertTerminalAttachSpawn({ terminalAttach: true, agent: 'claude' })).not.toThrow()
        expect(() => assertTerminalAttachSpawn({ terminalAttach: true })).not.toThrow()
    })

    it.each([
        [{ terminalAttach: 'yes', agent: 'codex' }, 'must be a boolean'],
        [{ terminalAttach: true, agent: 'gemini' }, 'only supported for Claude and Codex'],
        [{ terminalAttach: true, agent: 'codex', exitAfterFirstTurn: true }, 'run-once session'],
    ])('refuses %j', (input, message) => {
        expect(() => assertTerminalAttachSpawn(input)).toThrow(message)
    })
})

describe('settleLentScreen (Saycode Desktop specs/terminal-native-agent R10)', () => {
    const settle = (looks: Array<{ lending: boolean; published: boolean }>) => {
        let look = -1
        const at = () => looks[Math.min(look, looks.length - 1)]
        return settleLentScreen({ underway: () => undefined, lending: () => { look += 1; return at().lending }, published: () => at().published, waitMs: 40, pollMs: 1 })
    }

    it('findsTheScreenARunnerStillLends', async () => {
        await expect(settle([{ lending: true, published: true }])).resolves.toBe('lent')
    })

    it('waitsForAScreenThatIsStillOpening', async () => {
        await expect(settle([{ lending: true, published: false }, { lending: true, published: true }])).resolves.toBe('lent')
    })

    it('waitsForTheRunnerOfAClosedScreenToExit', async () => {
        await expect(settle([{ lending: true, published: false }, { lending: false, published: false }])).resolves.toBe('ended')
    })

    it('ignoresARecordACrashedRunnerLeft', async () => {
        await expect(settle([{ lending: false, published: true }])).resolves.toBe('ended')
    })

    // The app can resume the conversation while this waits (typing in its composer): that resume lends no screen.
    it('waitsForAResumeOfTheAppThatBeganMeanwhileInsteadOfSharingIt', async () => {
        let finish!: () => void
        const resume = new Promise<void>((resolve) => { finish = resolve })
        const underway = [undefined, resume, resume], lending = [true, false]
        const settled = vi.fn()
        const screen = settleLentScreen({ underway: () => underway.shift(), lending: () => lending.shift() ?? false, published: () => false, waitMs: 1000, pollMs: 1 }).then((result) => { settled(); return result })
        await new Promise((resolve) => setTimeout(resolve, 30))
        expect(settled).not.toHaveBeenCalled()
        finish()
        await expect(screen).resolves.toBe('ended')
    })

    it('outlivesAResumeThatFails', async () => {
        const underway: Array<Promise<unknown> | undefined> = [Promise.reject(new Error('offline'))]
        await expect(settleLentScreen({ underway: () => underway.shift(), lending: () => false, published: () => false })).resolves.toBe('ended')
    })

    it('givesUpOnARunnerThatNeitherPublishesNorExits', async () => {
        await expect(settle([{ lending: true, published: false }])).resolves.toBe('unsettled')
    })
})
