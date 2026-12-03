import type { SessionAssociationControlsProps } from './types';
export function useSessionAssociationControls(props: SessionAssociationControlsProps) {
    return { menuSection: null, dialogs: null, pending: false, error: '', goal: props.value?.goal ?? null, goalAvailable: true, goalUnavailableReason: '', films: props.value?.films ?? [], reload: async () => {} };
}
