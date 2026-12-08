import React from 'react';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), model: vi.fn(), effort: vi.fn(), alert: vi.fn() }));
vi.mock('@/sync/apiSocket', () => ({ apiSocket: { sessionRPC: mocks.rpc } }));
vi.mock('@/sync/sync', () => ({ sync: {} }));
vi.mock('@/auth/accountRuntime', () => ({ accountRuntimeCurrent: () => true }));
vi.mock('@/sync/storage', () => ({ storage: { getState: () => ({
    sessions: { session: { metadata: { flavor: 'antigravity', hostPid: 123 } } },
    updateSessionModelMode: mocks.model, updateSessionEffortLevel: mocks.effort,
}) } }));
vi.mock('@/modal', () => ({ Modal: { alert: mocks.alert } }));
vi.mock('@/text', async () => {
    const { zhHans } = await import('@/text/translations/zh-Hans');
    return { t: (key: string) => key === 'common.error' ? zhHans.common.error
        : key.endsWith('.idleRequired') ? zhHans.agentInput.configuration.idleRequired
            : zhHans.agentInput.configuration.notConfirmed };
});
import { useAgyConfig } from './useAgyConfig';
import { isAgyConfigPending } from '@/sync/agyConfigPending';

let renderer: ReturnType<typeof TestRenderer.create>;
let config: ReturnType<typeof useAgyConfig>;
function Harness() { config = useAgyConfig('session', 'antigravity'); return null; }

beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    act(() => { renderer = TestRenderer.create(<Harness />); });
});
afterEach(() => act(() => renderer.unmount()));

it.each([{ model: 'argon' }, { effort: 'high' }])('shows the Chinese busy reason, then allows an idle retry for %j', async request => {
    mocks.rpc.mockResolvedValueOnce({ error: 'Session must be idle to change configuration' });
    await act(async () => { await config.apply(request); });
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith('错误', '会话必须空闲才能修改配置');
    expect(mocks.model).not.toHaveBeenCalled();
    expect(mocks.effort).not.toHaveBeenCalled();
    expect(isAgyConfigPending('session')).toBe(false);
    expect(config.busy).toBe(false);

    mocks.rpc.mockResolvedValueOnce({ configOptions: [
        { id: 'model', category: 'model', type: 'select', currentValue: 'argon' },
        { id: 'thought_level', category: 'thought_level', type: 'select', currentValue: 'high' },
    ] });
    await act(async () => { await config.apply(request); });
    expect(mocks.model).toHaveBeenCalledExactlyOnceWith('session', 'argon');
    expect(mocks.effort).toHaveBeenCalledExactlyOnceWith('session', 'high');
    expect(mocks.alert).toHaveBeenCalledTimes(1);
    expect(isAgyConfigPending('session')).toBe(false);
});

it('shows a readable error for a malformed response and preserves the previous selection', async () => {
    mocks.rpc.mockResolvedValueOnce({});
    await act(async () => { await config.apply({ model: 'argon' }); });
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith('错误', '未能确认配置修改，请重试。');
    expect(mocks.model).not.toHaveBeenCalled();
    expect(mocks.effort).not.toHaveBeenCalled();
    expect(config.busy).toBe(false);
});
