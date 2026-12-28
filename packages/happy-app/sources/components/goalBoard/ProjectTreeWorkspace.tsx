import type * as React from 'react';
import type { GoalProject, GoalTask } from '@slopus/happy-wire';
import type { ProjectBoardData } from '@/sync/projectGoals';

export type ProjectTreeWorkspaceMachineOption = {
    id: string;
    label: string;
    online: boolean;
};

export type ProjectTreeWorkspaceProps = {
    machineId: string;
    machines?: ProjectTreeWorkspaceMachineOption[];
    onSelectMachine?: (machineId: string) => void;
    projects: GoalProject[];
    selectedProjectPath?: string;
    selectedFeaturePath?: string;
    selectedTaskId?: string;
    selectedConversationId?: string;
    authorSessionId?: string;
    draftMode?: boolean;
    selectedBoard: ProjectBoardData | null;
    agent: 'codex' | 'claude' | 'antigravity';
    onSelectAgent?: (agent: 'codex' | 'claude' | 'antigravity') => void;
    onCycleAgent?: () => void;
    offline: boolean;
    canRetryMachine?: boolean;
    loading: boolean;
    readOnly: boolean;
    surface: string;
    revision?: string;
    dataStatusLabel?: string;
    libraryOpen: boolean;
    onLibraryOpenChange: (open: boolean) => void;
    onNavigate: (patch: { project?: string; feature?: string; task?: string; conversation?: string; author?: string; draft?: string; view?: string; file?: string }) => void;
    onOpenSession?: (sessionId: string) => void;
    onRefresh: () => Promise<void>;
    onRefreshCatalog?: () => Promise<void>;
    onBoardUpdated?: (featurePath: string, board: ProjectBoardData) => void;
    onOpenRetrospective?: () => void;
    canvasAvailable?: boolean;
    onOpenCanvas?: () => void;
    onEditDelivery: (featurePath: string, tasks: GoalTask[]) => void;
    onCreateNewProject: () => void;
    focusedRef?: React.RefObject<boolean>;
    focusEpochRef?: React.RefObject<number>;
    stewardPanelDirtyRef?: React.MutableRefObject<boolean>;
};

/** Desktop PC Web implementation lives in ProjectTreeWorkspace.web.tsx; native keeps mobile workspace. */
export function ProjectTreeWorkspace(_props: ProjectTreeWorkspaceProps) {
    return null;
}
