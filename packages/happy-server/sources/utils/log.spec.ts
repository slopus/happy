import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import {
    createLoggerBaseOptions,
    createPrimaryLogStream,
    isPrettyLoggingEnabled,
} from './log';

function createMemoryDestination() {
    const chunks: string[] = [];
    const stream = new Writable({
        write(chunk, _encoding, callback) {
            chunks.push(chunk.toString('utf8'));
            callback();
        },
    });
    return {
        stream: stream as unknown as pino.DestinationStream,
        read: () => chunks.join(''),
    };
}

describe('server log formatting policy', () => {
    it('disables pretty logging by default in production and enables it outside production', () => {
        expect(isPrettyLoggingEnabled({ NODE_ENV: 'production' })).toBe(false);
        expect(isPrettyLoggingEnabled({ NODE_ENV: 'development' })).toBe(true);
        expect(isPrettyLoggingEnabled({})).toBe(true);
    });

    it('respects explicit HAPPY_LOG_PRETTY overrides regardless of NODE_ENV', () => {
        for (const value of ['0', 'false', 'FALSE', 'no', 'off', ' off ']) {
            expect(isPrettyLoggingEnabled({ NODE_ENV: 'development', HAPPY_LOG_PRETTY: value })).toBe(false);
        }
        for (const value of ['1', 'true', 'TRUE', 'yes', 'on', ' 1 ']) {
            expect(isPrettyLoggingEnabled({ NODE_ENV: 'production', HAPPY_LOG_PRETTY: value })).toBe(true);
        }
    });

    it('falls back to NODE_ENV default when HAPPY_LOG_PRETTY is blank or unrecognized', () => {
        expect(isPrettyLoggingEnabled({ NODE_ENV: 'production', HAPPY_LOG_PRETTY: '' })).toBe(false);
        expect(isPrettyLoggingEnabled({ NODE_ENV: 'production', HAPPY_LOG_PRETTY: 'auto' })).toBe(false);
        expect(isPrettyLoggingEnabled({ NODE_ENV: 'development', HAPPY_LOG_PRETTY: 'auto' })).toBe(true);
    });

    it('emits compact single-line JSON without ANSI codes, duplicate localTime, or pid/hostname when pretty is off', () => {
        const memory = createMemoryDestination();
        const stream = createPrimaryLogStream(false, memory.stream);
        const testLogger = pino(createLoggerBaseOptions(false), pino.multistream([{ level: 'debug', stream }]));

        testLogger.info(
            {
                req: {
                    method: 'GET',
                    url: '/v3/sessions/test/messages',
                    headers: { authorization: 'Bearer top-secret', cookie: 'sid=abc' },
                },
            },
            'incoming request',
        );

        const raw = memory.read();
        const lines = raw.trim().split('\n');
        expect(lines).toHaveLength(1);
        expect(raw).not.toContain('\x1b[');
        expect(lines[0].match(/"localTime":/g)).toHaveLength(1);

        const parsed = JSON.parse(lines[0]);
        expect(parsed.msg).toBe('incoming request');
        expect(parsed.pid).toBeUndefined();
        expect(parsed.hostname).toBeUndefined();
        expect(typeof parsed.localTime).toBe('string');
        expect(parsed.req.headers.authorization).toBe('[REDACTED]');
        expect(parsed.req.headers.cookie).toBe('[REDACTED]');
    });

    it('emits pretty-formatted multi-line output when pretty is enabled', () => {
        const memory = createMemoryDestination();
        const stream = createPrimaryLogStream(true, memory.stream);
        const testLogger = pino(createLoggerBaseOptions(true), pino.multistream([{ level: 'debug', stream }]));

        testLogger.info({ module: 'auth-decorator' }, 'Auth success');

        const raw = memory.read();
        expect(raw).toContain('INFO Auth success');
        expect(raw).toContain('module');
        expect(raw).toContain('auth-decorator');
    });
});
