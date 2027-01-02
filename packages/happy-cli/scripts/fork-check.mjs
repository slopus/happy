#!/usr/bin/env node
/**
 * Runs the built CLI end to end and checks what it publishes to the apps, for
 * the features in fork-features.json. Unit tests mock the seams; this catches a
 * merge that leaves the code in place but no longer connected.
 *
 *   node scripts/fork-check.mjs [path/to/happy/package]
 *
 * Everything is local and throwaway: a stand-in Happy server and Anthropic
 * gateway on loopback with random tokens and models, and a temporary Happy
 * home. It never touches ~/.happy, a real gateway or a running session, and
 * sends no prompt. Claude Code's own list comes from the real bundled Claude.
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { Server } from 'socket.io'
import nacl from 'tweetnacl'

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cli = resolve(process.argv[2] ?? here)
const entry = join(cli, 'dist', 'index.mjs')
if (!existsSync(entry)) throw new Error(`No build at ${entry}`)
const contextDir = join(here, '..', '..', '.context')
mkdirSync(contextDir, { recursive: true })
const scratch = mkdtempSync(join(contextDir, 'fork-check-'))
const TIMEOUT_MS = 45_000

/** The caller's environment without anything that picks a gateway, model or Happy home. */
function cleanEnv(extra) {
    const kept = Object.entries(process.env).filter(([key]) => !/^(ANTHROPIC_|CLAUDE|HAPPY_)/i.test(key))
    return { ...Object.fromEntries(kept), ...extra }
}

function listen(server) {
    return new Promise((ready) => server.listen(0, '127.0.0.1', () => ready(`http://127.0.0.1:${server.address().port}`)))
}

const readBody = async (request) => {
    let text = ''
    for await (const chunk of request) text += chunk
    return text ? JSON.parse(text) : {}
}

/** A Happy server that accepts one session and records its decrypted metadata. */
async function startHappyServer(secret) {
    const decrypt = (value) => {
        const bytes = new Uint8Array(Buffer.from(value, 'base64'))
        const opened = nacl.secretbox.open(bytes.slice(24), bytes.slice(0, 24), secret)
        if (!opened) throw new Error('Cannot decrypt metadata')
        return JSON.parse(new TextDecoder().decode(opened))
    }
    const seen = { created: null, updates: [] }
    let version = 0
    const http = createServer(async (request, response) => {
        const send = (body, status = 200) => {
            response.writeHead(status, { 'content-type': 'application/json' })
            response.end(JSON.stringify(body))
        }
        try {
            const body = await readBody(request)
            if (request.method === 'POST' && request.url === '/v1/machines') {
                return send({ machine: { id: body.id, metadata: body.metadata, metadataVersion: 0, daemonState: body.daemonState ?? null, daemonStateVersion: 0 } })
            }
            if (request.method === 'POST' && request.url === '/v1/sessions') {
                seen.created = decrypt(body.metadata)
                return send({ session: { id: 'fork-check-session', seq: 0, metadata: body.metadata, metadataVersion: 0, agentState: body.agentState, agentStateVersion: 0 } })
            }
            if (request.url.includes('/messages')) return send({ messages: [], hasMore: false })
            send({})
        } catch (error) {
            send({ error: String(error) }, 400)
        }
    })
    const io = new Server(http, { path: '/v1/updates', transports: ['websocket'] })
    io.on('connection', (socket) => {
        socket.on('update-metadata', (data, ack) => {
            seen.updates.push(decrypt(data.metadata))
            ack({ result: 'success', version: ++version, metadata: data.metadata })
        })
        socket.on('update-state', (data, ack) => ack?.({ result: 'success', version: data.expectedVersion + 1, agentState: data.agentState }))
    })
    const url = await listen(http)
    return { url, seen, close: () => new Promise((done) => io.close(done)) }
}

function randomGateway(accepts) {
    const token = `token-${randomUUID()}`
    const models = Array.from({ length: 3 + randomBytes(1)[0] % 6 }, () => ({ id: `vendor/${randomUUID()}`, display_name: `Model ${randomUUID()}` }))
    const requests = []
    const http = createServer((request, response) => {
        requests.push(request.url)
        const ok = accepts(request.headers, token)
        response.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' })
        response.end(JSON.stringify(ok ? { data: models } : { error: 'unauthorized' }))
    })
    return { token, models, requests, http }
}

function stopTree(child) {
    if (child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    else child.kill('SIGKILL')
}

/** Starts the CLI as free-claude-code's launcher does, and waits for `done(seen)`. */
async function runCli(name, claudeEnv, done) {
    const home = join(scratch, name)
    const project = join(home, 'project')
    mkdirSync(project, { recursive: true })
    const secret = new Uint8Array(randomBytes(32))
    writeFileSync(join(home, 'access.key'), JSON.stringify({ secret: Buffer.from(secret).toString('base64'), token: 'fork-check' }))
    const server = await startHappyServer(secret)
    const env = cleanEnv({ HAPPY_HOME_DIR: home, HAPPY_SERVER_URL: server.url, HAPPY_DISABLE_CAFFEINATE: 'true' })
    const flags = Object.entries(claudeEnv).flatMap(([key, value]) => ['--claude-env', `${key}=${value}`])
    const node = ['--no-warnings', '--no-deprecation', entry]
    let output = ''
    const child = spawn(process.execPath, [...node, ...flags, '--happy-starting-mode', 'remote'], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    try {
        const deadline = Date.now() + TIMEOUT_MS
        while (!done(server.seen)) {
            if (child.exitCode !== null) throw new Error(`CLI exited with ${child.exitCode}: ${output.slice(-1500)}`)
            if (Date.now() > deadline) {
                const published = server.seen.updates.at(-1)?.models ?? server.seen.created?.models
                throw new Error(`Timed out. Session created: ${Boolean(server.seen.created)}. Last list: ${JSON.stringify(published)?.slice(0, 600)}. Output: ${output.slice(-600)}`)
            }
            await new Promise((next) => setTimeout(next, 100))
        }
        return server.seen
    } finally {
        // The CLI starts a daemon for this temporary home: stop that one too.
        spawnSync(process.execPath, [...node, 'daemon', 'stop'], { cwd: project, env, stdio: 'ignore', timeout: 15_000, windowsHide: true })
        stopTree(child)
        await server.close()
    }
}

function assertEqual(actual, expected, what) {
    if (!isDeepStrictEqual(actual, expected)) {
        throw new Error(`${what}\n  expected ${JSON.stringify(expected)?.slice(0, 900)}\n  received ${JSON.stringify(actual)?.slice(0, 900)}`)
    }
}

/** Claude Code's own list, asked directly: the truth to compare the CLI with. It depends on the credentials. */
async function claudeCodeModels(claudeEnv) {
    const sdk = createRequire(join(cli, 'package.json')).resolve('@anthropic-ai/claude-agent-sdk')
    const { query } = await import(pathToFileURL(sdk).href)
    const abortController = new AbortController()
    const prompt = (async function* () { await new Promise((stop) => abortController.signal.addEventListener('abort', stop)) })()
    try {
        const models = await query({ prompt, options: { cwd: scratch, env: cleanEnv(claudeEnv), abortController, tools: [], persistSession: false, settings: { disableAllHooks: true } } }).supportedModels()
        if (models.length < 2) throw new Error(`Claude Code offered only ${models.length} models`)
        return models.map((model) => ({ code: model.value, value: model.displayName, description: model.description || null }))
    } finally {
        abortController.abort()
    }
}

async function gatewayCheck(name, accepts) {
    const gateway = randomGateway(accepts)
    const url = await listen(gateway.http)
    try {
        const seen = await runCli(name, { ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: gateway.token }, ({ created }) => created)
        const listed = seen.created.models ?? []
        assertEqual(listed.slice(0, 4).map((model) => model.code), ['default', 'opus', 'sonnet', 'haiku'], 'Claude aliases come first')
        assertEqual(listed.slice(4), gateway.models.map((model) => ({ code: model.id, value: model.display_name, description: null })), 'the new session lists every gateway model')
        return `${gateway.models.length} random gateway models`
    } finally {
        gateway.http.closeAllConnections()
        gateway.http.close()
    }
}

async function ownListCheck(name, claudeEnv) {
    const [expected, seen] = await Promise.all([
        claudeCodeModels(claudeEnv),
        runCli(name, claudeEnv, ({ updates }) => updates.some((metadata) => metadata.models)),
    ])
    assertEqual(seen.created.models, undefined, 'the new session claims no list before Claude Code answers')
    assertEqual(seen.updates.find((metadata) => metadata.models).models, expected, "the session lists Claude Code's own models")
    return `${expected.length} Claude Code models`
}

const checks = {
    'gateway-bearer': (name) => gatewayCheck(name, (headers, token) => headers.authorization === `Bearer ${token}`),
    'gateway-api-key': (name) => gatewayCheck(name, (headers, token) => headers['x-api-key'] === token),
    'subscription': (name) => ownListCheck(name, {}),
    'gateway-down': async (name) => {
        // A port that was free a moment ago: nothing answers there.
        const probe = createServer()
        const url = await listen(probe)
        await new Promise((done) => probe.close(done))
        return ownListCheck(name, { ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: 'unused' })
    },
}

const results = await Promise.all(Object.entries(checks).map(async ([name, check]) => {
    try {
        console.log(`PASS ${name}: ${await check(name)}`)
        return true
    } catch (error) {
        console.log(`FAIL ${name}: ${error.message}`)
        const logs = join(scratch, name, 'logs')
        for (const file of existsSync(logs) ? readdirSync(logs) : []) {
            const lines = readFileSync(join(logs, file), 'utf8').split('\n').filter((line) => line.includes('[models]'))
            if (lines.length) console.log(`  ${file}: ${lines.join('\n  ')}`)
        }
        return false
    }
}))
try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
} catch (error) {
    console.log(`Could not remove ${scratch}: ${error.message}`)
}
const failed = results.filter((ok) => !ok).length
console.log(failed ? `${failed} of ${results.length} fork checks FAILED` : `All ${results.length} fork checks passed`)
process.exit(failed ? 1 : 0)
