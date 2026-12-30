import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, win32 } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

export const BROWSER_NATIVE_HOST_NAME = 'ai.saycode.happy_browser'
const BROWSER_NATIVE_HOST_FILE = `${BROWSER_NATIVE_HOST_NAME}.json`
const execFileAsync = promisify(execFile)

export interface NativeMessagingHostRegistry {
    setManifestPath(name: string, manifestPath: string): Promise<void>
}

const windowsNativeMessagingHostRegistry: NativeMessagingHostRegistry = {
    async setManifestPath(name, manifestPath) {
        const key = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${name}`
        await execFileAsync('reg.exe', ['ADD', key, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f'], {
            windowsHide: true, timeout: 5_000,
        })
    },
}

function manifestPathJoin(platform: NodeJS.Platform, homeDir: string, ...parts: string[]): string {
    // Tests can exercise the win32 branch on a POSIX host with a temporary
    // directory. Real Windows homes are drive-letter or UNC paths.
    if (platform === 'win32' && (/^[A-Za-z]:[\\/]/.test(homeDir) || homeDir.startsWith('\\\\'))) {
        return win32.join(homeDir, ...parts)
    }
    return join(homeDir, ...parts)
}

export async function prepareBrowserNativeMessaging({ readToken, registerHost, onRegistrationError }: {
    readToken: () => Promise<string>
    registerHost: (checkOnly: boolean) => Promise<string | null>
    onRegistrationError: (error: unknown) => void
}) {
    // Migration must finish before publishing anything Chrome can launch. The
    // listener winner alone calls register, both on startup and on takeover.
    const token = await readToken()
    let registered = false
    async function register() {
        try {
            const path = await registerHost(registered)
            registered = !!path
            return path
        } catch (error) {
            registered = false
            onRegistrationError(error)
            return null
        }
    }
    return { token, register }
}

export function resolveBrowserNativeHostManifestPath({ platform, homeDir }: {
    platform: NodeJS.Platform
    homeDir: string
}): string | null {
    if (platform === 'darwin') {
        return manifestPathJoin(
            platform,
            homeDir,
            'Library',
            'Application Support',
            'Google',
            'Chrome',
            'NativeMessagingHosts',
            BROWSER_NATIVE_HOST_FILE,
        )
    }
    if (platform === 'linux') {
        return manifestPathJoin(
            platform,
            homeDir,
            '.config',
            'google-chrome',
            'NativeMessagingHosts',
            BROWSER_NATIVE_HOST_FILE,
        )
    }
    if (platform === 'win32') {
        return manifestPathJoin(platform, homeDir, 'AppData', 'Local', 'Saycode', 'NativeMessagingHosts', BROWSER_NATIVE_HOST_FILE)
    }
    return null
}

/** The same extension published on the Chrome Web Store; users install it there instead of loading the bundle unpacked. */
export const CHROME_WEB_STORE_EXTENSION_ID = 'oonefemjapkafdiibkllemkjdlmmblbc'

export function buildBrowserNativeHostManifest({ extensionId, helperPath }: {
    extensionId: string
    helperPath: string
}) {
    if (!isAbsolute(helperPath) && !/^[A-Za-z]:[\\/]/.test(helperPath)) {
        throw new Error('Native Messaging helper path must be absolute')
    }
    return {
        name: BROWSER_NATIVE_HOST_NAME,
        description: 'Provides local Saycode Browser Extension pairing settings',
        path: helperPath,
        type: 'stdio' as const,
        allowed_origins: [...new Set([extensionId, CHROME_WEB_STORE_EXTENSION_ID])].map(id => `chrome-extension://${id}/`),
    }
}

/**
 * Chrome on Windows starts the manifest `path` as a process and cannot run a
 * `.mjs` script (it opens the "choose an app" dialog instead), so the manifest
 * points at a batch file that runs the host script with the daemon's own Node.
 * Chrome appends the extension origin and `--parent-window=<n>`; `%*` forwards
 * them, and stdio is inherited unchanged.
 */
export function buildWindowsNativeHostBatch({ nodePath, scriptPath }: { nodePath: string; scriptPath: string }): string {
    for (const value of [nodePath, scriptPath]) {
        if (/["\r\n]/.test(value)) throw new Error('Native Messaging host path cannot be quoted in a batch file')
    }
    const quote = (value: string) => `"${value.replace(/%/g, '%%')}"`
    return `@echo off\r\nchcp 65001 >nul\r\n${quote(nodePath)} ${quote(scriptPath)} %*\r\n`
}

// Do not truncate a live Chrome manifest or follow a stale symlink when repairing it.
async function replaceIfChanged(file: string, contents: string): Promise<boolean> {
    const current = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
    })
    if (current === contents) return false
    const temporary = file + '.' + randomUUID() + '.tmp'
    await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 })
    try { await rename(temporary, file) }
    catch (error) { await unlink(temporary).catch(() => {}); throw error }
    return true
}

export async function registerBrowserNativeHost({ platform, homeDir, extensionId, helperPath, nodePath = process.execPath, registry, checkOnly = false }: {
    platform: NodeJS.Platform
    homeDir: string
    extensionId: string
    helperPath: string
    /** Windows only: the Node that runs `helperPath` through the batch wrapper. */
    nodePath?: string
    registry?: NativeMessagingHostRegistry
    checkOnly?: boolean
}): Promise<string | null> {
    const manifestPath = resolveBrowserNativeHostManifestPath({ platform, homeDir })
    if (!manifestPath) return null

    await mkdir(dirname(manifestPath), { recursive: true })
    let wrapperChanged = false
    let manifestHelperPath = helperPath
    if (platform === 'win32') {
        manifestHelperPath = manifestPath.replace(/\.json$/, '.cmd')
        wrapperChanged = await replaceIfChanged(manifestHelperPath, buildWindowsNativeHostBatch({ nodePath, scriptPath: helperPath }))
    }
    const manifest = buildBrowserNativeHostManifest({ extensionId, helperPath: manifestHelperPath })
    const changed = await replaceIfChanged(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    if (platform === 'win32' && (!checkOnly || changed || wrapperChanged)) {
        await (registry ?? windowsNativeMessagingHostRegistry).setManifestPath(BROWSER_NATIVE_HOST_NAME, manifestPath)
    }
    return manifestPath
}
