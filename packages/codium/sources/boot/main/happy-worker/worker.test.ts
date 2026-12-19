import { EventEmitter, once } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import type { HappyWorkerMessage } from '../../../shared/happy-protocol'

afterEach(() => {
    vi.unstubAllGlobals()
    vi.doUnmock('node:worker_threads')
    vi.doUnmock('node:fs/promises')
})

it('restores the same secret from Base64URL and backup codes without accepting damaged keys', async () => {
    const port = new EventEmitter()
    vi.doMock('node:worker_threads', () => ({
        parentPort: Object.assign(port, {
            postMessage: (message: HappyWorkerMessage) => port.emit(message.kind, message),
        }),
        workerData: { storagePath: 'test.json', serverUrl: 'https://example.com', clientId: 'test' },
    }))
    const writeFile = vi.fn()
    vi.doMock('node:fs/promises', () => ({
        readFile: async () => '{}', mkdir: vi.fn(), writeFile, rename: vi.fn(), unlink: vi.fn(),
    }))
    const network = vi.fn(async () => ({ ok: true, json: async () => ({ token: 'test' }) }))
    vi.stubGlobal('fetch', network)

    const boot = once(port, 'state')
    await import('./worker')
    await boot
    async function restore(secretKey: string) {
        const response = once(port, 'response')
        port.emit('message', { kind: 'restoreSecret', requestId: 'test', secretKey })
        return (await response)[0]
    }

    // 0xf8 followed by 31 zero bytes, in both encodings.
    const raw = '-' + 'A'.repeat(42)
    const backup = '7AAAA-' + 'AAAAA-'.repeat(9) + 'AA'
    for (const input of [raw.slice(1), raw.slice(0, -1) + 'B', backup.slice(0, 43), backup.slice(0, -1)]) {
        expect(await restore(input)).toMatchObject({ ok: false })
    }
    expect(network).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()

    for (const input of [raw, raw + '=', backup, backup.toLowerCase().replaceAll('-', ' ')]) {
        expect(await restore(input)).toMatchObject({ ok: true, state: { status: 'authenticated' } })
        expect(JSON.parse(writeFile.mock.lastCall![1]).secret).toBe(raw)
    }
})
