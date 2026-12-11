import * as React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { SettingsView } from '@/components/SettingsView';
import { useIsDesktopModalScene } from '@/components/DesktopModalScene';
import AppearanceSettingsScreen from '@/app/(app)/settings/appearance';
import {
    DesktopSettingsAboutPane,
    DesktopSettingsConnectionsPane,
    DesktopSettingsMachinesPane,
} from './DesktopSettingsSectionPanes.web';

export function SettingsIndexScreen() {
    const inDesktopModal = useIsDesktopModalScene();
    const params = useLocalSearchParams<{ section?: string | string[] }>();
    const section = Array.isArray(params.section) ? params.section[0] : params.section;

    if (!inDesktopModal) {
        return <SettingsView />;
    }

    if (section === 'connections') {
        return <DesktopSettingsConnectionsPane />;
    }
    if (section === 'machines') {
        return <DesktopSettingsMachinesPane />;
    }
    if (section === 'about') {
        return <DesktopSettingsAboutPane />;
    }

    return <AppearanceSettingsScreen />;
}
