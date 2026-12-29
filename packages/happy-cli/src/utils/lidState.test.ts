import os from 'os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ execFileWithin: vi.fn() }))
vi.mock('@/utils/execFileWithin', () => ({ execFileWithin: mocks.execFileWithin }))

import { shouldReconnect } from './lidState'

const LID_CLOSED = '      "AppleClamshellState" = Yes'
const display = (type: string) => JSON.stringify({ SPDisplaysDataType: [{ spdisplays_ndrvs: [{ spdisplays_connection_type: type }] }] })

describe('shouldReconnect on macOS', () => {
    beforeEach(() => {
        vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
        vi.spyOn(os, 'networkInterfaces').mockReturnValue({ en0: [{ internal: false, family: 'IPv4' } as os.NetworkInterfaceInfo] })
        mocks.execFileWithin.mockReset()
    })
    afterEach(() => { vi.restoreAllMocks() })

    const answer = (outputs: Record<string, string | Error>) => mocks.execFileWithin.mockImplementation(async (file: string) => {
        const output = outputs[file]
        if (output instanceof Error) throw output
        return output
    })

    it('waits while the lid is closed with no external display', async () => {
        answer({ ioreg: LID_CLOSED, system_profiler: display('spdisplays_internal') })
        expect(await shouldReconnect()).toBe(false)
    })

    it('reconnects with the lid closed when an external display is attached', async () => {
        answer({ ioreg: LID_CLOSED, system_profiler: display('spdisplays_hdmi') })
        expect(await shouldReconnect()).toBe(true)
    })

    it('reconnects when the lid cannot be read', async () => {
        answer({ ioreg: new Error('ioreg did not finish within 5000ms') })
        expect(await shouldReconnect()).toBe(true)
    })
})
