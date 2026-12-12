import { Prisma } from "@prisma/client";
import { delay } from "@/utils/delay";
import { db } from "@/storage/db";
import { isRetryableTransactionConflict } from './transactionConflict';

export type Tx = Prisma.TransactionClient;

const symbol = Symbol();

export function afterTx(tx: Tx, callback: () => void) {
    let callbacks = (tx as any)[symbol] as (() => void)[];
    callbacks.push(callback);
}

export class TransactionDeadlineError extends Error {
    constructor() {
        super('Transaction deadline exceeded');
        this.name = 'TransactionDeadlineError';
    }
}

export async function inTx<T>(
    fn: (tx: Tx) => Promise<T>,
    options?: { deadlineAt?: number; timeoutMs?: number },
): Promise<T> {
    let counter = 0;
    const deadlineAt = options?.deadlineAt
        ?? (options?.timeoutMs !== undefined ? Date.now() + Math.max(1, options.timeoutMs) : undefined);
    let wrapped = async (tx: Tx) => {
        if (deadlineAt !== undefined && Date.now() >= deadlineAt) {
            throw new TransactionDeadlineError();
        }
        (tx as any)[symbol] = [];
        let result = await fn(tx);
        if (deadlineAt !== undefined && Date.now() >= deadlineAt) {
            throw new TransactionDeadlineError();
        }
        let callbacks = (tx as any)[symbol] as (() => void)[];
        return { result, callbacks };
    }
    while (true) {
        const remaining = deadlineAt !== undefined ? deadlineAt - Date.now() : undefined;
        if (remaining !== undefined && remaining <= 0) {
            throw new TransactionDeadlineError();
        }
        // Share the single remaining budget between connection wait and transaction execution (never double-spend).
        const txMaxWait = remaining !== undefined ? Math.min(2000, Math.max(1, Math.floor(remaining / 2))) : undefined;
        const txTimeout = remaining !== undefined ? Math.min(10000, Math.max(1, remaining - (txMaxWait ?? 0))) : 10000;
        try {
            let result = await db.$transaction(wrapped, {
                isolationLevel: 'Serializable',
                timeout: txTimeout,
                ...(txMaxWait !== undefined ? { maxWait: txMaxWait } : {}),
            });
            for (let callback of result.callbacks) {
                try {
                    callback();
                } catch (e) { // Ignore errors in callbacks because they are used mostly for notifications
                    console.error(e);
                }
            }
            return result.result;
        } catch (e) {
            if (counter < 3 && isRetryableTransactionConflict(e)) {
                counter++;
                const backoffMs = counter * 100;
                if (deadlineAt !== undefined && Date.now() + backoffMs >= deadlineAt) {
                    throw new TransactionDeadlineError();
                }
                await delay(backoffMs);
                continue;
            }
            throw e;
        }
    }
}
