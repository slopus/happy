import fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { SCHEDULED_TASK_PREFIX } from '@slopus/happy-wire';
import type { Fastify } from '@/app/api/types';

const kvGetMock = vi.fn();
const kvListMock = vi.fn();
const kvBulkGetMock = vi.fn();
const kvMutateMock = vi.fn();

vi.mock('@/app/kv/kvGet', () => ({ kvGet: (...args: any[]) => kvGetMock(...args) }));
vi.mock('@/app/kv/kvList', () => ({ kvList: (...args: any[]) => kvListMock(...args) }));
vi.mock('@/app/kv/kvBulkGet', () => ({ kvBulkGet: (...args: any[]) => kvBulkGetMock(...args) }));
vi.mock('@/app/kv/kvMutate', () => ({ kvMutate: (...args: any[]) => kvMutateMock(...args) }));

import { kvRoutes } from './kvRoutes';

describe('kvRoutes reserved scheduled-task namespace isolation', () => {
    const app = fastify();

    beforeAll(async () => {
        app.setValidatorCompiler(validatorCompiler);
        app.setSerializerCompiler(serializerCompiler);
        app.decorate('authenticate', async (request: any) => {
            request.userId = 'user-1';
        });
        kvRoutes(app as unknown as Fastify);
        await app.ready();
    });

    afterAll(async () => {
        await app.close();
    });

    it('blocks direct GET /v1/kv/:key reads under paws:scheduled:v1:', async () => {
        kvGetMock.mockReset();
        const key = `${SCHEDULED_TASK_PREFIX}webhook:task-1`;
        const res = await app.inject({
            method: 'GET',
            url: `/v1/kv/${encodeURIComponent(key)}`,
        });
        expect(res.statusCode).toBe(404);
        expect(kvGetMock).not.toHaveBeenCalled();
    });

    it('filters paws:scheduled:v1: entries out of GET /v1/kv list results and blocks prefix queries', async () => {
        kvListMock.mockReset();
        const prefixRes = await app.inject({
            method: 'GET',
            url: `/v1/kv?prefix=${encodeURIComponent(SCHEDULED_TASK_PREFIX)}`,
        });
        expect(prefixRes.statusCode).toBe(200);
        expect(prefixRes.json()).toEqual({ items: [] });
        expect(kvListMock).not.toHaveBeenCalled();

        kvListMock.mockResolvedValueOnce({
            items: [
                { key: 'user:pref', value: 'v1', version: 1 },
                { key: `${SCHEDULED_TASK_PREFIX}webhook:task-1`, value: 'secret-blob', version: 2 },
            ],
        });
        const listRes = await app.inject({ method: 'GET', url: '/v1/kv' });
        expect(listRes.statusCode).toBe(200);
        expect(kvListMock).toHaveBeenCalledWith(
            { uid: 'user-1' },
            expect.objectContaining({ excludePrefix: SCHEDULED_TASK_PREFIX }),
        );
        expect(listRes.json()).toEqual({
            items: [{ key: 'user:pref', value: 'v1', version: 1 }],
        });
    });

    it('strips paws:scheduled:v1: keys from POST /v1/kv/bulk requests', async () => {
        kvBulkGetMock.mockReset();
        const reservedOnly = await app.inject({
            method: 'POST',
            url: '/v1/kv/bulk',
            payload: { keys: [`${SCHEDULED_TASK_PREFIX}webhook:task-1`] },
        });
        expect(reservedOnly.statusCode).toBe(200);
        expect(reservedOnly.json()).toEqual({ values: [] });
        expect(kvBulkGetMock).not.toHaveBeenCalled();

        kvBulkGetMock.mockResolvedValueOnce({
            values: [{ key: 'user:pref', value: 'v1', version: 1 }],
        });
        const mixed = await app.inject({
            method: 'POST',
            url: '/v1/kv/bulk',
            payload: { keys: ['user:pref', `${SCHEDULED_TASK_PREFIX}task:task-1`] },
        });
        expect(mixed.statusCode).toBe(200);
        expect(kvBulkGetMock).toHaveBeenCalledWith({ uid: 'user-1' }, ['user:pref']);
    });

    it('rejects writes to paws:scheduled:v1: via POST /v1/kv', async () => {
        kvMutateMock.mockReset();
        const res = await app.inject({
            method: 'POST',
            url: '/v1/kv',
            payload: {
                mutations: [{ key: `${SCHEDULED_TASK_PREFIX}webhook:task-1`, value: '{}', version: -1 }],
            },
        });
        expect(res.statusCode).toBe(400);
        expect(kvMutateMock).not.toHaveBeenCalled();
    });
});
