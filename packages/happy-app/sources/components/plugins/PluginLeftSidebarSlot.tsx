import * as React from 'react';

import { usePluginSurfaceViews } from './usePluginSurfaceViews';

export const PluginLeftSidebarSlot = React.memo(function PluginLeftSidebarSlot(_props: {
    desktopDensity?: boolean;
    fillAvailableSpace?: boolean;
    onNavigate: (path: string) => void;
}) {
    usePluginSurfaceViews('left-sidebar');
    return null;
});
