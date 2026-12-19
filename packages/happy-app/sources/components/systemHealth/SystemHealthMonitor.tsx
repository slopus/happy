import * as React from 'react';
import type { HealthPopoverCloseReason, SystemHealthRailEntryProps } from './SystemHealthMonitor.web';

export type { HealthPopoverCloseReason, SystemHealthRailEntryProps };

// Desktop primary rail popover is web-only; native mobile inspects host health inside Machine Detail (/machine/[id]).
export const SystemHealthRailEntry = React.memo(function SystemHealthRailEntry(_props: SystemHealthRailEntryProps) {
    return null;
});
