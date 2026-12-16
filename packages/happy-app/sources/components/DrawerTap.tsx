import type { ReactElement } from 'react';

export interface DrawerTapProps {
    children: ReactElement;
    hitSlop: number;
}

export function DrawerTap({ children }: DrawerTapProps) {
    return children;
}
