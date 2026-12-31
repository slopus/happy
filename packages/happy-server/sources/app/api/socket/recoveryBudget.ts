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

export async function boundedRecovery<T>(restore: () => Promise<T>, timeout: number, onTimeout: () => void): Promise<T> {
    if (active >= 2) {
        recoveryResults.inc({ result: 'busy' });
        throw new Error('recovery busy');
    }
    recoveryActive.set(++active);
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
            recoveryActive.set(--active);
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
