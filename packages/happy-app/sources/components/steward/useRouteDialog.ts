import * as React from 'react';
import { Modal } from '@/modal';
import { workName } from './stewardAssignment';
import type { RouteDialogProps } from './StewardRouteDialog';

// A dialog belongs to exactly one live suggestion or machine settings page.
export function useRouteDialog(owner: string) {
    const generation = React.useRef(0);
    const current = React.useRef<string | null>(null);
    React.useEffect(() => () => {
        generation.current++;
        if (current.current) Modal.hide(current.current);
        current.current = null;
    }, [owner]);
    return async (input: RouteDialogProps) => {
        if (current.current) return;
        const token = ++generation.current;
        const { StewardRouteDialog } = await import('./StewardRouteDialog');
        if (token !== generation.current) return;
        const id = Modal.show({
            component: StewardRouteDialog,
            accessibilityLabel: workName(input.work),
            props: { ...input, onDismiss: () => { if (current.current === id) current.current = null; } },
        });
        current.current = id || null;
    };
}
