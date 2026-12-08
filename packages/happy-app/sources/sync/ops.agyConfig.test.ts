import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sessionRPC } = vi.hoisted(() => ({ sessionRPC: vi.fn() }));
vi.mock('./apiSocket', () => ({ apiSocket: { sessionRPC } }));
vi.mock('./sync', () => ({ sync: {} }));
vi.mock('@/text', async () => {
    const { zhHans } = await import('@/text/translations/zh-Hans');
    return { t: (key: string) => key.endsWith('.idleRequired')
        ? zhHans.agentInput.configuration.idleRequired : zhHans.agentInput.configuration.notConfirmed };
});
import { sessionSetAgyConfig } from './ops';

const acknowledgement = (model = 'argon', effort = 'high') => ({ configOptions: [
    { id: 'model', category: 'model', type: 'select', currentValue: model },
    { id: 'thought_level', category: 'thought_level', type: 'select', currentValue: effort },
] });
const notConfirmed = '未能确认配置修改，请重试。';

beforeEach(() => { sessionRPC.mockReset(); });

describe('Antigravity configuration acknowledgement', () => {
    it.each([{ model: 'argon' }, { effort: 'high' }])('localizes a busy rejection for %j before parsing success data', async request => {
        sessionRPC.mockResolvedValue({ error: 'Session must be idle to change configuration' });
        await expect(sessionSetAgyConfig('session-1', request)).rejects.toThrow('会话必须空闲才能修改配置');
        expect(sessionRPC).toHaveBeenCalledExactlyOnceWith('session-1', 'setAcpConfig', request, {
            timeoutMs: 30_000, overallTimeoutMs: 30_000,
        });
    });

    it('preserves other worker errors even if the response also includes configuration', async () => {
        sessionRPC.mockResolvedValue({ ...acknowledgement(), error: 'Unsupported reasoning effort' });
        await expect(sessionSetAgyConfig('session-1', { effort: 'high' })).rejects.toThrow('Unsupported reasoning effort');
    });

    it.each([undefined, null, '', '  ', {}, false])('handles an unusable worker error without schema diagnostics: %j', async error => {
        sessionRPC.mockResolvedValue({ error });
        await expect(sessionSetAgyConfig('session-1', { model: 'argon' })).rejects.toThrow(notConfirmed);
    });

    it.each([undefined, null, {}, { configOptions: 'invalid' }, { configOptions: [null] },
        { configOptions: [{ id: 'model', category: 'model', type: 'select' }] }, { configOptions: [] }])(
        'reports an invalid acknowledgement without exposing configOptions schema errors: %j', async response => {
            sessionRPC.mockResolvedValue(response);
            await expect(sessionSetAgyConfig('session-1', { model: 'argon' })).rejects.toThrow(notConfirmed);
        },
    );

    it.each([{ model: 'argon' }, { effort: 'high' }, { model: 'argon', effort: 'high' }])(
        'accepts an idle configuration update only after the worker confirms %j', async request => {
            sessionRPC.mockResolvedValue(acknowledgement());
            await expect(sessionSetAgyConfig('session-1', request)).resolves.toEqual({ model: 'argon', effort: 'high' });
        },
    );

    it('accepts a model with no reasoning selector and clears the previous effort', async () => {
        sessionRPC.mockResolvedValue({ configOptions: [acknowledgement().configOptions[0]] });
        await expect(sessionSetAgyConfig('session-1', { model: 'argon' })).resolves.toEqual({ model: 'argon', effort: null });
    });

    it.each([{ model: 'neon' }, { effort: 'low' }])('rejects a configuration that does not confirm %j', async request => {
        sessionRPC.mockResolvedValue(acknowledgement());
        await expect(sessionSetAgyConfig('session-1', request)).rejects.toThrow(notConfirmed);
    });

    it('preserves transport failures', async () => {
        const error = new Error('Socket not connected');
        sessionRPC.mockRejectedValue(error);
        await expect(sessionSetAgyConfig('session-1', { effort: 'high' })).rejects.toBe(error);
    });
});
