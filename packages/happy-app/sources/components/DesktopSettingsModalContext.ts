import * as React from 'react';

export type DesktopSettingsModalController = {
    isDesktop: boolean;
    openSettings: () => void;
    openRoute: (pathname: string, params?: Record<string, string>) => void;
};

export const DesktopSettingsModalContext = React.createContext<DesktopSettingsModalController | null>(null);

export function useOptionalDesktopSettingsModal(): DesktopSettingsModalController | null {
    return React.useContext(DesktopSettingsModalContext);
}
