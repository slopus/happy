import { mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
    buildBrowserNativeHostManifest,
    prepareBrowserNativeMessaging,
    registerBrowserNativeHost,
    resolveBrowserNativeHostManifestPath,
} from './browserNativeHostRegistration'

const EXTENSION_ID = 'emaponnolfbhnoaabgiebjmbdlmoifke'
const HOST_FILE = 'ai.saycode.happy_browser.json'
const tempDirs: string[] = []

afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('browser native host registration', () => {
    it('prepares or migrates the bridge token before exposing the native host manifest', async () => {
        const events: string[] = []

        const result = await prepareBrowserNativeMessaging({
            readToken: async () => {
                events.push('token')
                return 'migrated-token'
            },
            registerHost: async () => {
                events.push('manifest')
                return '/tmp/native-host.json'
            },
            onRegistrationError: () => {},
        })

        expect(events).toEqual(['token'])
        expect(result.token).toBe('migrated-token')
        expect(await result.register()).toBe('/tmp/native-host.json')
        expect(events).toEqual(['token', 'manifest'])
    })

    it('keeps the prepared token available when native host registration fails', async () => {
        const errors: unknown[] = []

        const result = await prepareBrowserNativeMessaging({
            readToken: async () => 'existing-token',
            registerHost: async () => { throw new Error('read-only directory') },
            onRegistrationError: (error) => { errors.push(error) },
        })

        expect(await result.register()).toBeNull()
        expect(result.token).toBe('existing-token')
        expect(errors).toHaveLength(1)
    })

    it('resolves the macOS user-level Google Chrome manifest path', () => {
        expect(resolveBrowserNativeHostManifestPath({
            platform: 'darwin',
            homeDir: '/Users/happy',
        })).toBe(`/Users/happy/Library/Application Support/Google/Chrome/NativeMessagingHosts/${HOST_FILE}`)
    })

    it('resolves the Linux user-level Google Chrome manifest path', () => {
        expect(resolveBrowserNativeHostManifestPath({
            platform: 'linux' as const,
            homeDir: '/home/happy',
        })).toBe(`/home/happy/.config/google-chrome/NativeMessagingHosts/${HOST_FILE}`)
    })

    it('resolves the Windows manifest path used by the per-user registry entry', () => {
        expect(resolveBrowserNativeHostManifestPath({
            platform: 'win32',
            homeDir: 'C:\\Users\\happy',
        })).toBe(`C:\\Users\\happy\\AppData\\Local\\Saycode\\NativeMessagingHosts\\${HOST_FILE}`)
    })

    it('allows only the bundled Happy extension and its Chrome Web Store listing', () => {
        expect(buildBrowserNativeHostManifest({
            extensionId: EXTENSION_ID,
            helperPath: '/opt/happy/bin/happy-browser-native-host.mjs',
        })).toEqual({
            name: 'ai.saycode.happy_browser',
            description: 'Provides local Saycode Browser Extension pairing settings',
            path: '/opt/happy/bin/happy-browser-native-host.mjs',
            type: 'stdio',
            allowed_origins: [`chrome-extension://${EXTENSION_ID}/`, 'chrome-extension://oonefemjapkafdiibkllemkjdlmmblbc/'],
        })
    })

    it('rejects a relative helper path', () => {
        expect(() => buildBrowserNativeHostManifest({
            extensionId: EXTENSION_ID,
            helperPath: 'bin/happy-browser-native-host.mjs',
        })).toThrow('absolute')
    })

    it('writes the same user-level manifest when registration runs repeatedly', async () => {
        const homeDir = await mkdtemp(join(tmpdir(), 'happy-native-host-'))
        tempDirs.push(homeDir)
        const input = {
            platform: 'linux' as const,
            homeDir,
            extensionId: EXTENSION_ID,
            helperPath: '/opt/happy/bin/happy-browser-native-host.mjs',
        }

        const first = await registerBrowserNativeHost(input)
        const firstContents = await readFile(first!, 'utf8')
        const second = await registerBrowserNativeHost(input)

        expect(second).toBe(first)
        expect(await readFile(second!, 'utf8')).toBe(firstContents)
        expect(JSON.parse(firstContents).allowed_origins).toEqual([
            `chrome-extension://${EXTENSION_ID}/`,
            'chrome-extension://oonefemjapkafdiibkllemkjdlmmblbc/',
        ])
    })

    it('registers a Windows batch wrapper in HKCU because Chrome cannot run a .mjs host directly', async () => {
        const homeDir = await mkdtemp(join(tmpdir(), 'happy-native-host-win-'))
        tempDirs.push(homeDir)
        const registrations: Array<{ name: string; manifestPath: string }> = []

        const manifestPath = await registerBrowserNativeHost({
            platform: 'win32',
            homeDir,
            extensionId: EXTENSION_ID,
            helperPath: 'C:\\Program Files\\Saycode\\bin\\happy-browser-native-host.mjs',
            nodePath: 'C:\\Program Files\\Saycode\\node-runtime\\node.exe',
            registry: {
                setManifestPath: async (name, path) => { registrations.push({ name, manifestPath: path }) },
            },
        })

        const wrapperPath = join(homeDir, 'AppData', 'Local', 'Saycode', 'NativeMessagingHosts', 'ai.saycode.happy_browser.cmd')
        expect(manifestPath).toBe(join(homeDir, 'AppData', 'Local', 'Saycode', 'NativeMessagingHosts', HOST_FILE))
        expect(registrations).toEqual([{ name: 'ai.saycode.happy_browser', manifestPath }])
        expect(JSON.parse(await readFile(manifestPath!, 'utf8')).path).toBe(wrapperPath)
        expect(await readFile(wrapperPath, 'utf8')).toBe(
            '@echo off\r\nchcp 65001 >nul\r\n"C:\\Program Files\\Saycode\\node-runtime\\node.exe" "C:\\Program Files\\Saycode\\bin\\happy-browser-native-host.mjs" %*\r\n',
        )
    })

    it('escapes percent signs and refuses quotes in the Windows batch wrapper paths', async () => {
        const homeDir = await mkdtemp(join(tmpdir(), 'happy-native-host-win-'))
        tempDirs.push(homeDir)
        const base = {
            platform: 'win32' as const,
            homeDir,
            extensionId: EXTENSION_ID,
            registry: { setManifestPath: async () => {} },
        }

        await registerBrowserNativeHost({ ...base, helperPath: 'C:\\100%\\host.mjs', nodePath: 'C:\\node.exe' })
        const wrapper = await readFile(join(homeDir, 'AppData', 'Local', 'Saycode', 'NativeMessagingHosts', 'ai.saycode.happy_browser.cmd'), 'utf8')
        expect(wrapper).toContain('"C:\\100%%\\host.mjs"')
        await expect(registerBrowserNativeHost({ ...base, helperPath: 'C:\\a"b\\host.mjs', nodePath: 'C:\\node.exe' })).rejects.toThrow('cannot be quoted')
    })
})

it('repairs a Windows helper with a stale path without rewriting a healthy manifest', async () => {
    const homeDir = await mkdtemp(join(tmpdir(), '한글 경로 '))
    tempDirs.push(homeDir)
    const calls: string[] = []
    const input = { platform: 'win32' as const, homeDir, extensionId: EXTENSION_ID, helperPath: 'C:\\한글 앱\\host.mjs',
        nodePath: 'C:\\한글 앱\\node.exe', registry: { setManifestPath: async (_: string, path: string) => { calls.push(path) } } }
    const file = (await registerBrowserNativeHost(input))!
    const wrapper = file.replace(/\.json$/, '.cmd')
    const original = await readFile(wrapper, 'utf8')
    const inode = (await stat(file)).ino
    await registerBrowserNativeHost({ ...input, checkOnly: true })
    expect(calls).toEqual([file])
    await writeFile(wrapper, 'removed test app')
    await registerBrowserNativeHost({ ...input, checkOnly: true })
    expect(await readFile(wrapper, 'utf8')).toBe(original)
    expect((await stat(file)).ino).toBe(inode)
    expect(calls).toEqual([file, file])
})
