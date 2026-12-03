import * as React from 'react';
import { act } from 'react';
// @ts-expect-error renderer declarations are not installed.
import TestRenderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolFullView } from './ToolFullView';
import type { ToolCall } from '@/sync/typesMessage';

const fixture = vi.hoisted(() => ({ load: vi.fn(), specialized: null as any }));
vi.mock('react-native', () => ({ Text: 'Text', View: 'View', ScrollView: 'ScrollView', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator',
    useWindowDimensions: () => ({ width: 400 }), Platform: { select: () => 'monospace' } }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('@/sync/storage', () => ({ useLocalSetting: () => false }));
vi.mock('@/sync/sync', () => ({ sync: { getCredentials: () => ({ token: 'a' }) } }));
vi.mock('@/sync/loadToolPayload', () => ({ loadToolPayload: fixture.load }));
vi.mock('@/sync/attachmentCacheContext', () => ({ attachmentCacheGeneration: () => 0, subscribeAttachmentCache: () => () => {} }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('../CodeView', () => ({ CodeView: 'CodeView' }));
vi.mock('../layout', () => ({ layout: { maxWidth: 900 } }));
vi.mock('./PermissionFooter', () => ({ PermissionFooter: 'PermissionFooter' }));
vi.mock('./views/_all', () => ({ getToolFullViewComponent: () => fixture.specialized }));
vi.mock('react-native-unistyles', () => {
    const colors: any = new Proxy({}, { get: () => colors });
    return { StyleSheet: { create: (factory: any) => factory({ colors }) } };
});

const blob = { version: 1 as const, encoding: 'json' as const, ref: 'sessions/s1/attachments/tool.enc', byteLength: 12000, sha256: 'a'.repeat(64) };
const base: ToolCall = { callId: 'call', name: 'CodexBash', state: 'completed', input: { command: 'preview' }, result: 'preview output',
    createdAt: 1, startedAt: 1, completedAt: 2, description: null };
function SummaryOnly() { return <React.Fragment>summary-only</React.Fragment>; }
let renderer: any;
const codes = () => renderer.root.findAllByType('CodeView').map((node: any) => node.props.code);
beforeEach(() => {
    vi.clearAllMocks(); fixture.specialized = SummaryOnly;
    (globalThis as any).__DEV__ = false;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => { act(() => renderer?.unmount()); renderer = null; });

describe('native complete tool originals', () => {
    it('displays hydrated input and output without relying on a summary-only specialized view or developer mode', async () => {
        fixture.load.mockResolvedValueOnce({ command: 'unique-original-command' }).mockResolvedValueOnce('unique-original-output');
        await act(async () => { renderer = TestRenderer.create(<ToolFullView tool={{ ...base, inputBlob: blob, outputBlob: blob }} sessionId="s1" />); });
        expect(codes()).toContain('unique-original-output');
        expect(codes().some((code: string) => code.includes('unique-original-command'))).toBe(true);
        expect(renderer.root.findAllByType(SummaryOnly)).toHaveLength(0);
        expect(JSON.stringify(renderer.toJSON())).not.toContain('tools.fullView.rawJsonDevMode');
    });

    it.each([0, false, null, ''])('retains exact JSON output %j after loading the original', async output => {
        fixture.load.mockResolvedValueOnce(output);
        await act(async () => { renderer = TestRenderer.create(<ToolFullView tool={{ ...base, outputBlob: blob }} sessionId="s1" />); });
        expect(codes()).toContain(typeof output === 'string' ? output : JSON.stringify(output, null, 2));
        expect(JSON.stringify(renderer.toJSON())).not.toContain('tools.fullView.noOutput');
    });

    it('keeps existing inline-only specialized views and avoids downloads', async () => {
        await act(async () => { renderer = TestRenderer.create(<ToolFullView tool={base} sessionId="s1" />); });
        expect(renderer.root.findAllByType(SummaryOnly)).toHaveLength(1);
        expect(fixture.load).not.toHaveBeenCalled();
    });

    it('keeps a cancelled tool original accessible', async () => {
        fixture.load.mockResolvedValueOnce('cancelled-original-output');
        await act(async () => { renderer = TestRenderer.create(<ToolFullView tool={{ ...base, state: 'cancelled', outputBlob: blob }} sessionId="s1" />); });
        expect(codes()).toContain('cancelled-original-output');
    });
});
