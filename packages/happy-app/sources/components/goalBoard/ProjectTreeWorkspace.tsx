import type * as React from 'react';
import type { GoalProject, GoalTask } from '@slopus/happy-wire';
import type { ProjectBoardData } from '@/sync/projectGoals';

export type ProjectTreeWorkspaceProps = {
    machineId: string;
    projects: GoalProject[];
    selectedProjectPath?: string;
    selectedFeaturePath?: string;
    selectedTaskId?: string;
    selectedConversationId?: string;
    authorSessionId?: string;
    selectedBoard: ProjectBoardData | null;
    agent: 'codex' | 'claude' | 'antigravity';
    offline: boolean;
    loading: boolean;
    readOnly: boolean;
    surface: string;
    revision?: string;
    libraryOpen: boolean;
    onLibraryOpenChange: (open: boolean) => void;
    onNavigate: (patch: { project?: string; feature?: string; task?: string; conversation?: string; author?: string; view?: string; file?: string }) => void;
    onRefresh: () => Promise<void>;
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
