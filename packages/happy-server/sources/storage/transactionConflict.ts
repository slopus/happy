import { Prisma } from '@prisma/client';

/** PostgreSQL may expose a raw FOR UPDATE serialization/deadlock as P2010,
 * while ordinary Prisma operations use P2034. Retry only these exact trusted
 * database categories, never messages or arbitrary raw-query failures. */
export function isRetryableTransactionConflict(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && (
        error.code === 'P2034' || error.code === 'P2010' && (error.meta?.code === '40001' || error.meta?.code === '40P01')
    );
}
