import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { terminalAttachRecordPath } from './terminalAttachEndpoint'

describe('terminalAttachRecordPath', () => {
    it('names the record of a session inside the directory', () => {
        expect(terminalAttachRecordPath('/home/.happy', 'cmy0winuj0002tcdqrcjd6cqk')).toBe(join('/home/.happy', 'terminal-attach', 'cmy0winuj0002tcdqrcjd6cqk.json'))
    })

    // The daemon removes a stale record by the id a resume request names: `../settings` would be the PC's Happy settings.
    it.each(['../settings', '../../project/package', '/etc/x', 'a/b', '..\\settings', ''])('refuses %j, which is not a session id', (sessionId) => {
        expect(() => terminalAttachRecordPath('/home/.happy', sessionId)).toThrow('Invalid session id')
    })
})
