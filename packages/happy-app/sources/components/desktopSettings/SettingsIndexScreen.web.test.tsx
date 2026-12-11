import * as React from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error narrow renderer harness
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    inDesktopModal: true,
    params: {} as Record<string, string | string[] | undefined>,
}));

vi.mock('expo-router', () => ({ useLocalSearchParams: () => mocks.params }));
vi.mock('@/components/DesktopModalScene', () => ({ useIsDesktopModalScene: () => mocks.inDesktopModal }));
vi.mock('@/components/SettingsView', () => ({ SettingsView: () => React.createElement('SettingsView') }));
vi.mock('@/app/(app)/settings/appearance', () => ({ default: () => React.createElement('AppearanceScreen') }));
vi.mock('./DesktopSettingsSectionPanes.web', () => ({
    DesktopSettingsConnectionsPane: () => React.createElement('ConnectionsPane'),
    DesktopSettingsMachinesPane: () => React.createElement('MachinesPane'),
    DesktopSettingsAboutPane: () => React.createElement('AboutPane'),
}));

import { SettingsIndexScreen } from './SettingsIndexScreen.web';

describe('SettingsIndexScreen.web', () => {
    let renderer: TestRenderer.ReactTestRenderer | undefined;

    afterEach(() => {
        act(() => renderer?.unmount());
        renderer = undefined;
        mocks.inDesktopModal = true;
        mocks.params = {};
    });

    it('falls back to SettingsView outside the desktop modal (narrow web)', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
        mocks.inDesktopModal = false;
        act(() => { renderer = TestRenderer.create(<SettingsIndexScreen />); });
        expect(renderer!.root.findByType('SettingsView')).toBeDefined();
    });

    it('defaults to Appearance inside the desktop modal and routes inline sections cleanly', () => {
        (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

        act(() => { renderer = TestRenderer.create(<SettingsIndexScreen />); });
        expect(renderer!.root.findByType('AppearanceScreen')).toBeDefined();

        mocks.params = { section: 'connections' };
        act(() => renderer!.update(<SettingsIndexScreen />));
        expect(renderer!.root.findByType('ConnectionsPane')).toBeDefined();

        mocks.params = { section: 'machines' };
        act(() => renderer!.update(<SettingsIndexScreen />));
        expect(renderer!.root.findByType('MachinesPane')).toBeDefined();

        mocks.params = { section: 'about' };
        act(() => renderer!.update(<SettingsIndexScreen />));
        expect(renderer!.root.findByType('AboutPane')).toBeDefined();
    });
});
