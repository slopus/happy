import * as React from 'react';
import { DesktopAppStack } from './DesktopAppStack';
import { DesktopSettingsSidebarDataContext } from './desktopSettings/DesktopSettingsSidebarData.web';
import { useAllMachines, useLocalSetting, useProfile } from '@/sync/storage';
import { isMachineOnline } from '@/utils/machineUtils';
import { getAvatarUrl, getDisplayName } from '@/sync/profile';

const DesktopSettingsSidebarDataProvider = React.memo(function DesktopSettingsSidebarDataProvider({
    children,
}: {
    children: React.ReactNode;
}) {
    const devModeEnabled = useLocalSetting('devModeEnabled');
    const allMachines = useAllMachines({ includeOffline: true });
    const profile = useProfile();

    const onlineMachineCount = React.useMemo(
        () => allMachines.filter(isMachineOnline).length,
        [allMachines],
    );
    const profileDisplayName = React.useMemo(() => getDisplayName(profile), [profile]);
    const profileAvatarUrl = React.useMemo(() => getAvatarUrl(profile), [profile]);
    const showDeveloper = Boolean((typeof __DEV__ !== 'undefined' && __DEV__) || devModeEnabled);

    const value = React.useMemo(() => ({
        showDeveloper,
        onlineMachineCount,
        profileDisplayName,
        profileAvatarUrl,
    }), [onlineMachineCount, profileAvatarUrl, profileDisplayName, showDeveloper]);

    return (
        <DesktopSettingsSidebarDataContext.Provider value={value}>
            {children}
        </DesktopSettingsSidebarDataContext.Provider>
    );
});

function WebAppStack(props: React.ComponentProps<typeof DesktopAppStack>) {
    return (
        <DesktopSettingsSidebarDataProvider>
            <DesktopAppStack {...props} />
        </DesktopSettingsSidebarDataProvider>
    );
}

export const Stack = Object.assign(WebAppStack, {
    Screen: DesktopAppStack.Screen,
    Protected: DesktopAppStack.Protected,
});
