// Run under happy-server-rs/compat/withpg.sh. Own every child so a failed
// scenario can only restart or stop the replicas it created.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { createServer, connect } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import Redis from 'ioredis';

const compat = fileURLToPath(new URL('../../../happy-server-rs/compat/', import.meta.url));
const { WORK } = process.env;
const selected = process.argv[2];
if (process.argv.length > 3) throw new Error('Usage: run-all.sh --local [scenario]');
if (!WORK || !process.env.PGPASSWORD) throw new Error('Run with withpg.sh');
const host = '127.0.0.1';
const db = 'd_ts_replicas';
execFileSync(join(compat, 'freshdb.sh'), [db]);
const children = new Set();
function start(name, command, args) {
    const fd = openSync(join(WORK, `${name}.log`), 'a');
    const child = spawn(command, args, { stdio: ['ignore', fd, fd] });
    closeSync(fd);
    children.add(child);
    child.once('close', () => children.delete(child));
    return child;
}

async function unusedPort() {
    const server = createServer().listen(0, host);
    await once(server, 'listening');
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    return port;
}

async function stopChild(child, signal = 'SIGTERM') {
    if (!children.has(child)) return;
    const closed = once(child, 'close');
    child.kill(signal);
    const timeout = setTimeout(() => child.kill('SIGKILL'), 10000);
    try { await closed; } finally { clearTimeout(timeout); }
}

const pods = new Map();
async function startReplica(name) {
    const port = await unusedPort();
    const url = `http://${host}:${port}`;
    const child = start(name, join(compat, 'tsserver.sh'), [db, String(port)]);
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline && children.has(child)) {
        const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
        if (response?.ok) {
            pods.set(name, { url, port, child });
            return;
        }
        await sleep(150);
    }
    throw new Error(`${name} did not start: ${readFileSync(join(WORK, `${name}.log`), 'utf8').slice(-1000)}`);
}

// The clients reconnect through a stable TCP endpoint while a replica restarts.
let next = 0;
const proxy = createServer(client => {
    const replica = [...pods.values()][next++ % pods.size];
    if (!replica) return client.destroy();
    const target = connect(replica.port, host);
    const close = () => { client.destroy(); target.destroy(); };
    for (const socket of [client, target]) socket.on('error', close).on('close', close);
    client.pipe(target).pipe(client);
});
const cluster = {
    names: ['replica-1', 'replica-2', 'replica-3'],
    url: name => pods.get(name).url,
    async stop(name, signal) {
        const { child } = pods.get(name);
        pods.delete(name);
        await stopChild(child, signal);
    },
    async recover() {
        for (const name of this.names) if (!pods.has(name)) await startReplica(name);
    },
};

async function shutdown() {
    proxy.close();
    await Promise.all([...children].map(child => stopChild(child)));
}
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    process.once(signal, async () => {
        await shutdown();
        process.exit(code);
    });
}

let failures = 0;
async function run(name, test) {
    try {
        if (!await test()) throw new Error(`${name} failed`);
        console.log(`PASS ${name}`);
    } catch (error) {
        console.error(`FAIL ${name}`, error);
        failures++;
    } finally {
        await cluster.recover();
    }
}

try {
    const port = await unusedPort();
    const password = randomBytes(24).toString('hex');
    process.env.REDIS_URL = `redis://:${password}@${host}:${port}`;
    process.env.REDIS_PORT = String(port);
    process.env.REDIS_PASSWORD = password;
    start('redis', 'redis-server', ['--bind', host, '--port', String(port), '--dir', WORK,
        '--save', '', '--appendonly', 'no', '--requirepass', password]);
    const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 10 });
    redis.on('error', () => {}); // Startup race. PING still fails after the retry budget.
    try { await redis.ping(); } finally { redis.disconnect(); }
    await cluster.recover();
    proxy.listen(0, host);
    await once(proxy, 'listening');
    process.env.SERVER_URL = `http://${host}:${proxy.address().port}`;
    const { streamPressure } = await import('./stress-prod-realistic.mjs');
    const { scenarios } = await import('./stress-rpc-registration.mjs');
    const { deadDaemon } = await import('./test-rpc-dead-daemon.mjs');
    if (!selected) await run('stream pressure', streamPressure);
    for (const [name, test] of Object.entries(scenarios)) {
        if (!selected || selected === name) await run(name, () => test(cluster));
    }
    if (!selected) await run('dead daemon', () => deadDaemon(cluster));
    else if (!Object.hasOwn(scenarios, selected)) throw new Error(`Unknown scenario ${selected}`);
} finally {
    await shutdown();
}
process.exit(failures ? 1 : 0);
