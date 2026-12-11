import * as React from 'react';

export type DesktopSettingsSidebarData = {
    readonly showDeveloper: boolean;
    readonly onlineMachineCount: number;
    readonly profileDisplayName: string | null;
    readonly profileAvatarUrl: string | null;
};

const defaultSidebarData: DesktopSettingsSidebarData = {
    showDeveloper: typeof __DEV__ !== 'undefined' && Boolean(__DEV__),
    onlineMachineCount: 0,
    profileDisplayName: null,
    profileAvatarUrl: null,
};

export const DesktopSettingsSidebarDataContext = React.createContext<DesktopSettingsSidebarData>(defaultSidebarData);

export function useDesktopSettingsSidebarData(): DesktopSettingsSidebarData {
    return React.useContext(DesktopSettingsSidebarDataContext);
}
