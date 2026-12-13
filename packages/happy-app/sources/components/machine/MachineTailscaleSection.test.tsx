import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import renderer, { act } from 'react-test-renderer';

const themeHolder = vi.hoisted(() => ({ current: null as any }));

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (map: Record<string, unknown>) => map.web ?? map.default },
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    ActivityIndicator: 'ActivityIndicator',
    StyleSheet: { hairlineWidth: 1, create: (s: unknown) => s },
}));

vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({ theme: themeHolder.current }),
    StyleSheet: { hairlineWidth: 1, create: (fn: (t: unknown) => unknown) => (typeof fn === 'function' ? fn(themeHolder.current) : fn) },
}));

vi.mock('expo-clipboard', () => ({
    setStringAsync: vi.fn(async () => {}),
}));

vi.mock('@expo/vector-icons', () => ({
    Ionicons: 'Ionicons',
}));

vi.mock('@/components/Item', () => ({
    Item: (props: Record<string, unknown>) => React.createElement('Item', props),
}));

vi.mock('@/components/ItemGroup', () => ({
    ItemGroup: (props: Record<string, unknown>) => React.createElement('ItemGroup', props, props.children as React.ReactNode),
}));

vi.mock('@/components/Switch', () => ({
    Switch: (props: Record<string, unknown>) => React.createElement('Switch', props),
}));

vi.mock('@/modal', () => ({
    Modal: { alert: vi.fn(), prompt: vi.fn(async () => null) },
}));

vi.mock('@/text', () => ({
    t: (key: string) => key,
}));

vi.mock('@/utils/openExternalUrl', () => ({
    openExternalUrl: vi.fn(async () => {}),
}));

vi.mock('@/sync/ops', () => ({
    machineTailscaleStatus: vi.fn(async () => ({ success: true, snapshot: null })),
    machineTailscaleConfigure: vi.fn(async () => ({ success: true, snapshot: null })),
    machineTailscaleListLocalPreviews: vi.fn(async () => ({
        success: true,
        previews: [],
        listeningPorts: [{ port: 5173, processName: 'vite', address: '127.0.0.1' }],
    })),
    machineTailscaleOpenLocalPreview: vi.fn(async () => ({ success: true })),
    machineTailscaleCloseLocalPreview: vi.fn(async () => ({ success: true })),
}));

vi.mock('@/sync/tailscaleDirect', async () => {
    const { parseTailscaleDirectDaemonSnapshot } = await import('@slopus/happy-wire');
    const idleReachability = { state: 'idle' as const };
    return {
        getMachineTailscaleSnapshot: (m: any) => parseTailscaleDirectDaemonSnapshot(m?.daemonState?.tailscaleDirect),
        getMachineTailscaleReachability: () => idleReachability,
        subscribeTailscaleReachability: () => () => {},
        getTailscaleDevicePreference: () => true,
        setTailscaleDevicePreference: vi.fn(),
        probeMachineTailscaleDirect: vi.fn(async () => ({ state: 'direct', rttMs: 4 })),
    };
});

import { appThemes } from '@/themePacks';
import { MachineTailscaleSection } from './MachineTailscaleSection';

describe('MachineTailscaleSection (ginghamDark semantic theme tokens)', () => {
    it('renders ready Tailscale gateway, localhost previews, and uses ginghamDark tokens without default caramel colors', async () => {
        const ginghamDarkTheme = appThemes.ginghamDark;
        themeHolder.current = ginghamDarkTheme;

        const machine: any = {
            id: 'mac-mini-1',
            seq: 1,
            createdAt: 1,
            updatedAt: 1,
            active: true,
            activeAt: Date.now(),
            metadataVersion: 1,
            daemonStateVersion: 1,
            metadata: {
                host: 'jackydeMac-mini.local',
                platform: 'darwin',
                happyCliVersion: '1.3.20',
                homeDir: '/Users/jacky',
                happyHomeDir: '/Users/jacky/.happy',
                happyLibDir: '/tmp',
                tailscaleDirect: 1,
            },
            daemonState: {
                status: 'running',
                tailscaleDirect: {
                    version: 1,
                    enabled: true,
                    status: 'ready',
                    dnsName: 'jackymac-mini-1.tailfa00b4.ts.net',
                    gatewayOrigin: 'https://jackymac-mini-1.tailfa00b4.ts.net:18443',
                    gatewayPort: 18443,
                    certReady: true,
                    peerLinkHint: { directPeers: 2, relayPeers: 1 },
                    localPreviews: [
                        {
                            id: 'local-3000-18450',
                            targetPort: 3000,
                            servePort: 18450,
                            url: 'https://jackymac-mini-1.tailfa00b4.ts.net:18450',
                            label: 'Next.js',
                            createdAt: 1700000000000,
                        },
                    ],
                    updatedAt: 1700000000000,
                },
            },
        };

        let tree: renderer.ReactTestRenderer;
        await act(async () => {
            tree = renderer.create(React.createElement(MachineTailscaleSection, { machine }));
        });

        const pressables = tree!.root.findAllByType('Pressable' as any);
        expect(pressables.length).toBeGreaterThanOrEqual(3);

        const chipStyleFn = pressables[0]!.props.style as (state: { pressed: boolean }) => any[];
        const normalStyle = Object.assign({}, ...chipStyleFn({ pressed: false }));
        const pressedStyle = Object.assign({}, ...chipStyleFn({ pressed: true }));
        expect(normalStyle.backgroundColor).toBe(ginghamDarkTheme.colors.surfaceHigh);
        expect(pressedStyle.backgroundColor).toBe(ginghamDarkTheme.colors.surfacePressed);
        expect(normalStyle.borderColor).toBe(ginghamDarkTheme.colors.divider);

        const renderedText = tree!.root
            .findAllByType('Text' as any)
            .map((node: any) => (Array.isArray(node.props.children) ? node.props.children.join('') : String(node.props.children ?? '')))
            .join('\n');
        expect(renderedText).toContain('jackymac-mini-1.tailfa00b4.ts.net:18450');
        expect(renderedText).toContain(':5173 · vite');

        const itemTitles = tree!.root.findAllByType('Item' as any).map((node: any) => node.props.title);
        expect(itemTitles).toContain('machine.tailscaleDeviceToggle');
        expect(itemTitles).toContain('machine.tailscaleTestConnection');
    });
});
