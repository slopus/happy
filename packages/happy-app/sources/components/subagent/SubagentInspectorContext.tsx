import * as React from 'react';
import type { DelegationRole, DelegationRoleInput } from '@slopus/happy-wire';
import type { getFirstSubmissionScope } from '@/sync/firstSubmissionScope';
import type {
    ConversationActivityStatus,
    SubagentConversationActivity,
} from '@/utils/conversationActivity';

export type SubagentInspectorSelection = Pick<SubagentConversationActivity, 'id' | 'title'> & {
    status: ConversationActivityStatus;
    kind?: 'native' | 'delegated-task' | 'agent-roles' | 'role-detail';
    roleId?: string;
    parentSessionId?: string;
    machineId?: string;
    provider?: string | null;
    savedRole?: DelegationRole;
    roleOwner?: ReturnType<typeof getFirstSubmissionScope>;
};

export type DelegatedTaskViewTab = 'live' | 'task' | 'context' | 'result';

export function subagentSplitKey(kind: 'native' | 'delegated-task', id: string): string {
    return `${kind}:${id}`;
}

export type SubagentSplitBridge = {
    open: (selection: SubagentInspectorSelection) => boolean;
    openAll?: (selections: readonly SubagentInspectorSelection[]) => boolean;
    openSplitKeys: ReadonlySet<string>;
    focusedSplitKey: string | null;
};

export type SubagentInspectorContextValue = {
    selection: SubagentInspectorSelection | null;
    open: (selection: SubagentInspectorSelection) => void;
    openAll?: (selections: readonly SubagentInspectorSelection[]) => void;
    close: (options?: { restoreFocus?: boolean }) => void;
    openSplitKeys?: ReadonlySet<string>;
    focusedSplitKey?: string | null;
    setSplitBridge?: (bridge: SubagentSplitBridge | null) => void;
    delegationRoles?: DelegationRole[] | null;
    setDelegationRoles?: (roles: DelegationRole[] | null) => void;
    roleDrafts?: React.MutableRefObject<Map<string, DelegationRoleInput>>;
    taskViews?: React.MutableRefObject<Map<string, { tab: DelegatedTaskViewTab; version?: number }>>;
};

const SubagentInspectorContext = React.createContext<SubagentInspectorContextValue | null>(null);

export const SubagentInspectorProvider = React.memo(function SubagentInspectorProvider({
    children,
    sessionId,
    onOpenInSplitStage,
    onTileInSplitStage,
    openSplitKeys: propOpenSplitKeys,
    focusedSplitKey: propFocusedSplitKey,
}: React.PropsWithChildren<{
    sessionId: string;
    onOpenInSplitStage?: (selection: SubagentInspectorSelection) => boolean;
    onTileInSplitStage?: (selections: readonly SubagentInspectorSelection[]) => boolean;
    openSplitKeys?: ReadonlySet<string>;
    focusedSplitKey?: string | null;
}>) {
    const [selection, setSelection] = React.useState<SubagentInspectorSelection | null>(null);
    const [delegationRoles, setDelegationRoles] = React.useState<DelegationRole[] | null>(null);
    const [bridge, setBridge] = React.useState<SubagentSplitBridge | null>(null);
    const roleDrafts = React.useRef(new Map<string, DelegationRoleInput>());
    const taskViews = React.useRef(new Map<string, { tab: DelegatedTaskViewTab; version?: number }>());
    const trigger = React.useRef<HTMLElement | null>(null);
    const onOpenInSplitStageRef = React.useRef(onOpenInSplitStage);
    onOpenInSplitStageRef.current = onOpenInSplitStage;
    const onTileInSplitStageRef = React.useRef(onTileInSplitStage);
    onTileInSplitStageRef.current = onTileInSplitStage;
    const bridgeRef = React.useRef<SubagentSplitBridge | null>(null);

    const setSplitBridge = React.useCallback((next: SubagentSplitBridge | null) => {
        bridgeRef.current = next;
        setBridge(current => {
            if (current === next) return current;
            if (!current || !next) return next;
            if (
                Boolean(current.openAll) === Boolean(next.openAll)
                && current.focusedSplitKey === next.focusedSplitKey
                && current.openSplitKeys.size === next.openSplitKeys.size
                && [...current.openSplitKeys].every(key => next.openSplitKeys.has(key))
            ) {
                return current;
            }
            return next;
        });
    }, []);

    const open = React.useCallback((nextSelection: SubagentInspectorSelection) => {
        const handledByBridge = bridgeRef.current?.open(nextSelection)
            || onOpenInSplitStageRef.current?.(nextSelection);
        if (handledByBridge) {
            trigger.current = null;
            setSelection(null);
            return;
        }
        trigger.current = typeof document !== 'undefined' && nextSelection.kind && nextSelection.kind !== 'native'
            ? document.activeElement as HTMLElement | null : null;
        setSelection(nextSelection);
    }, []);
    const hasTileHandler = Boolean(bridge?.openAll || onTileInSplitStage);
    const openAll = React.useMemo(() => (
        hasTileHandler
            ? (selections: readonly SubagentInspectorSelection[]) => {
                const handled = bridgeRef.current?.openAll?.(selections)
                    || onTileInSplitStageRef.current?.(selections);
                if (handled) {
                    trigger.current = null;
                    setSelection(null);
                }
            }
            : undefined
    ), [hasTileHandler]);
    const close = React.useCallback((options?: { restoreFocus?: boolean }) => {
        const previous = trigger.current;
        trigger.current = null;
        setSelection(null);
        if (options?.restoreFocus !== false && previous?.isConnected) queueMicrotask(() => {
            if (previous.isConnected) previous.focus({ preventScroll: true });
        });
    }, []);

    React.useEffect(() => {
        setSelection(null);
        setDelegationRoles(null);
        roleDrafts.current.clear();
        taskViews.current.clear();
        trigger.current = null;
    }, [sessionId]);

    const openSplitKeys = bridge?.openSplitKeys ?? propOpenSplitKeys;
    const focusedSplitKey = bridge ? bridge.focusedSplitKey : propFocusedSplitKey;

    const value = React.useMemo<SubagentInspectorContextValue>(() => ({
        selection,
        open,
        openAll,
        close,
        openSplitKeys,
        focusedSplitKey,
        setSplitBridge,
        delegationRoles,
        setDelegationRoles,
        roleDrafts,
        taskViews,
    }), [close, open, openAll, selection, openSplitKeys, focusedSplitKey, setSplitBridge, delegationRoles]);

    return (
        <SubagentInspectorContext.Provider value={value}>
            {children}
        </SubagentInspectorContext.Provider>
    );
});

export function useSubagentInspector(): SubagentInspectorContextValue | null {
    return React.useContext(SubagentInspectorContext);
}
