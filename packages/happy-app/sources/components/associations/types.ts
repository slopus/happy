import type { GoalAssociationTarget } from '@slopus/happy-wire';
/** A precise Goal First selection. Project scope uses its path as featurePath. */
export type GoalAssociationSelection = GoalAssociationTarget;

export type FilmAssociationSelection = { projectId: string; projectPath: string; title: string };

export type PendingSessionAssociations = {
    goal: GoalAssociationSelection | null;
    films: FilmAssociationSelection[];
};

export type GoalAssociationCatalogInput = { query?: string; projectPath?: string; featurePath?: string; limit?: number; cursor?: string };
export type GoalAssociationCatalogPage = {
    items: GoalAssociationSelection[];
    revision: string;
    nextCursor?: string;
    complete: boolean;
    warnings: string[];
};

export type AssociationMenuSectionProps = {
    onBeforeAction?: (dismiss?: boolean) => void;
    error?: string;
    onRetry?: () => void;
    goal: GoalAssociationSelection | null;
    films: FilmAssociationSelection[];
    pending?: boolean;
    disabled?: boolean;
    onAddGoal: () => void;
    onEditGoal: () => void;
    onRemoveGoal: () => void;
    onOpenGoal?: () => void;
    onAddFilm: () => void;
    onEditFilm: (id: string) => void;
    onRemoveFilm: (id: string) => void;
    onOpenFilm?: (id: string) => void;
};

export type GoalAssociationPickerProps = {
    visible: boolean;
    machineId: string;
    ownerKey?: string;
    selection?: GoalAssociationSelection | null;
    loadCatalog?: (input: GoalAssociationCatalogInput) => Promise<GoalAssociationCatalogPage>;
    onSelect: (selection: GoalAssociationSelection) => void | Promise<void>;
    onClose: () => void;
};

export type FilmAssociationPickerProps = {
    visible: boolean;
    machineId: string;
    ownerKey?: string;
    links?: FilmAssociationSelection[];
    editingProjectId?: string;
    loadProjects: () => Promise<{ projects: FilmAssociationSelection[]; truncated?: boolean; warnings?: string[] }>;
    inspectProject: (projectPath: string) => Promise<FilmAssociationSelection>;
    onSelect: (selection: FilmAssociationSelection) => void | Promise<void>;
    onClose: () => void;
};

export type SessionAssociationControlsProps = {
    machineId?: string | null;
    path?: string | null;
    sessionId?: string;
    ownerKey?: string;
    value?: PendingSessionAssociations;
    onChange?: (next: PendingSessionAssociations) => void | Promise<void>;
    pending?: boolean;
    disabled?: boolean;
    onOpenGoal?: (target: GoalAssociationSelection) => void | Promise<void>;
    onOpenFilm?: (id: string) => void;
};
