import { AsyncLocalStorage } from 'node:async_hooks';
import type { Redis } from 'ioredis';
import { recoveryActive, recoveryBytes, recoveryResults } from '@/app/monitoring/metrics2';

type Budget = {
    pages: number;
    entries: number;
    bytes: number;
    reason?: string;
    connection?: Redis;
};
const current = new AsyncLocalStorage<Budget>();
let active = 0;
const queue = new Set<() => void>();

function releaseSlot() {
    const next = queue.values().next().value;
    if (next) next();
    else recoveryActive.set(--active);
}

function waitForSlot(timeout: number): Promise<number> {
    if (queue.size >= 192) {
        recoveryResults.inc({ result: 'busy' });
        return Promise.reject(new Error('recovery busy'));
    }
    const deadline = performance.now() + timeout;
    return new Promise((resolve, reject) => {
        const expire = () => {
            queue.delete(resume);
            recoveryResults.inc({ result: 'queue_timeout' });
            reject(new Error('recovery queue timed out'));
        };
        const resume = () => {
            clearTimeout(timer);
            const remaining = deadline - performance.now();
            if (remaining <= 0) {
                expire();
                releaseSlot();
                return;
            }
            queue.delete(resume);
            resolve(remaining);
        };
        const timer = setTimeout(expire, timeout);
        queue.add(resume);
    });
}

function stop(budget: Budget, reason: string): never {
    budget.reason ??= reason;
    throw new Error('recovery ' + budget.reason + ' limit');
}

// Keep oversized replies off the Node socket. Redis still materializes one
// bounded page, so do not scan the entire stream in a single script.
const readPage = `
local rows = redis.call('XRANGE', KEYS[1], ARGV[1], ARGV[2], 'COUNT', ARGV[3])
local remaining = tonumber(ARGV[4])
for _, row in ipairs(rows) do
    remaining = remaining - #row[1]
    for _, field in ipairs(row[2]) do remaining = remaining - #field end
    if remaining < 0 then return -1 end
end
return rows`;
const maxBytes = 16 * 1024 * 1024;

export function boundRecoveryReads(writer: Redis) {
    const xrange = writer.xrange.bind(writer);
    writer.xrange = (async (key: string, start: string, end: string, ...args: unknown[]) => {
        const budget = current.getStore();
        if (!budget) return Reflect.apply(xrange, writer, [key, start, end, ...args]);
        if (budget.reason) stop(budget, budget.reason);
        // A timed-out ioredis command can still be receiving data. Use a
        // disposable connection so cancellation cannot interrupt the bus.
        budget.connection ??= writer.duplicate({ commandTimeout: undefined, retryStrategy: () => null });
        let rows: [string, string[]][] | -1;
        try {
            rows = await budget.connection.eval(readPage, 1, key, start, end, 32, maxBytes - budget.bytes) as typeof rows;
        } catch (error) {
            budget.reason ??= 'read_error';
            throw error;
        }
        if (rows === -1) stop(budget, 'byte');
        let bytes = 0;
        for (const [id, fields] of rows) {
            bytes += Buffer.byteLength(id);
            for (const field of fields) bytes += Buffer.byteLength(field);
        }
        recoveryBytes.inc(bytes);
        budget.bytes += bytes;
        if (budget.reason) stop(budget, budget.reason);
        if (budget.bytes > maxBytes) stop(budget, 'byte');
        // Never let the upstream 100-page loop report partial success.
        if (end === '+' && rows.length) {
            if (++budget.pages >= 100) stop(budget, 'page');
            budget.entries += rows.length;
            if (budget.entries > 2000) stop(budget, 'entry');
        }
        return rows;
    }) as Redis['xrange'];
}

export async function boundedRecovery<T>(exists: () => Promise<number>, restore: () => Promise<T>, timeout: number, onTimeout: () => void): Promise<T> {
    // This runs before Socket.IO authentication. An unknown pid must not
    // open a TCP connection or occupy a replay slot. GETDEL remains authoritative.
    const started = performance.now();
    let probeTimer: NodeJS.Timeout | undefined;
    try {
        const found = await Promise.race([exists(), new Promise<never>((_, reject) => {
            probeTimer = setTimeout(() => reject(new Error('restoreSession timed out')), timeout);
        })]);
        if (!found) {
            recoveryResults.inc({ result: 'missing' });
            return Promise.reject('session or offset not found');
        }
    } catch (error) {
        recoveryResults.inc({ result: 'probe_error' });
        throw error;
    } finally {
        clearTimeout(probeTimer);
    }
    timeout -= performance.now() - started;
    if (timeout <= 0) {
        recoveryResults.inc({ result: 'timeout' });
        throw new Error('restoreSession timed out');
    }
    // Reserve the slot before yielding. A release transfers ownership
    // directly to the oldest waiter without admitting a third read.
    if (active >= 2) timeout = await waitForSlot(timeout);
    else recoveryActive.set(++active);
    const budget: Budget = { pages: 0, entries: 0, bytes: 0 };
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            budget.reason = 'timeout';
            budget.connection?.disconnect();
            reject(new Error('restoreSession timed out'));
            onTimeout();
        }, timeout);
    });
    // GETDEL can reject while the parallel offset probe is still in flight.
    // Never free a slot just because the caller stopped waiting.
    const work = current.run(budget, async () => {
        try {
            return await restore();
        } finally {
            budget.connection?.disconnect();
            releaseSlot();
        }
    });
    try {
        const session = await Promise.race([work, deadline]);
        recoveryResults.inc({ result: 'success' });
        return session;
    } catch (error) {
        recoveryResults.inc({ result: budget.reason ?? 'unrecovered' });
        throw error;
    } finally {
        clearTimeout(timer);
    }
}
