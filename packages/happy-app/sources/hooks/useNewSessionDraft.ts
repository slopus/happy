/**
 * Zustand store for new session draft state, backed by MMKV.
 * Persists the user's last-used configuration (machine, path, model, permissions, etc.)
 * so the new session screen restores the same defaults on next visit.
 */
import * as React from 'react';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import {
    loadNewSessionDraft,
    saveNewSessionDraft,
    type NewSessionDraft,
    type DraftModeSelection,
    type NewSessionAgentType,
    type NewSessionSessionType,
} from '@/sync/persistence';
import { storage } from '@/sync/storage';
import { resolveAgentDefaultConfig } from '@/sync/agentDefaults';
import type { PermissionModeKey } from '@/components/PermissionModeSelector';
import { normalizeTaskPermissionMode } from '@/utils/taskPermissionModes';
import { SCRATCH_WORKSPACE_SENTINEL, isScratchWorkspaceSelection } from '@/utils/scratchWorkspace';

export interface NewSessionDraftState {
    input: string;
    selectedMachineId: string | null;
    selectedPath: string | null;
    agentType: NewSessionAgentType;
    permissionMode: PermissionModeKey;
    modelMode: string;
    useMagpie?: boolean;
    effortLevel: string | null;
    permissionSelection?: DraftModeSelection;
    modelSelection?: DraftModeSelection;
    effortSelection?: DraftModeSelection;
    fastMode: boolean;
    sessionType: NewSessionSessionType;
    worktreeKey: string | null;

    setInput: (input: string) => void;
    setMachineId: (id: string | null) => void;
    setPath: (path: string | null) => void;
    setAgentType: (agent: NewSessionAgentType) => void;
    setPermissionMode: (mode: PermissionModeKey) => void;
    setModelMode: (mode: string, useMagpie?: boolean) => void;
    setEffortLevel: (level: string | null) => void;
    reconcileCodexDefaults: () => void;
    setFastMode: (enabled: boolean) => void;
    setSessionType: (type: NewSessionSessionType) => void;
    setWorktreeKey: (key: string | null) => void;
}

export function newSessionDraftSnapshot(state: NewSessionDraftState): NewSessionDraft {
    return {
        input: state.input,
        selectedMachineId: state.selectedMachineId,
        selectedPath: state.selectedPath,
        agentType: state.agentType,
        permissionMode: state.permissionMode,
        modelMode: state.modelMode,
        useMagpie: state.useMagpie,
        effortLevel: state.effortLevel,
        permissionSelection: state.permissionSelection,
        modelSelection: state.modelSelection,
        effortSelection: state.effortSelection,
        fastMode: state.fastMode,
        sessionType: state.sessionType,
        worktreeKey: state.worktreeKey,
        updatedAt: Date.now(),
    };
}

/** An optional isolated launch draft reuses the normal config controls without
 * replacing another new-session draft or its explicit model choices. */
export function createNewSessionDraftStore(initial: NewSessionDraft | null, save: (draft: NewSessionDraft) => void = saveNewSessionDraft) {
    const persist = (state: NewSessionDraftState) => save(newSessionDraftSnapshot(state));
    const initialAgentType = initial?.agentType ?? 'codex';
    const initialPermissionMode = normalizeTaskPermissionMode(initialAgentType, initial?.permissionMode ?? 'default') ?? 'default';
    return create<NewSessionDraftState>()((set, get) => ({
    input: initial?.input ?? '',
    selectedMachineId: initial?.selectedMachineId ?? null,
    selectedPath: initial?.selectedPath ?? null,
    agentType: initialAgentType,
    permissionMode: initialPermissionMode,
    modelMode: initial?.modelMode ?? 'default',
    useMagpie: initial?.useMagpie,
    effortLevel: initial?.effortLevel ?? null,
    permissionSelection: initial?.permissionSelection,
    modelSelection: initial?.modelSelection,
    effortSelection: initial?.effortSelection,
    fastMode: initial?.fastMode ?? false,
    sessionType: initial?.sessionType ?? 'simple',
    worktreeKey: initial?.worktreeKey ?? null,

    setInput: (input) => { set({ input }); persist(get()); },
    setMachineId: (id) => {
        const preservedPath = isScratchWorkspaceSelection(get().selectedPath) ? SCRATCH_WORKSPACE_SENTINEL : null;
        set({ selectedMachineId: id, selectedPath: preservedPath, worktreeKey: null,
            ...(id !== get().selectedMachineId && get().useMagpie ? { useMagpie: undefined, modelMode: 'default', modelSelection: undefined, fastMode: false } : {}) });
        persist(get());
    },
    setPath: (path) => { set({ selectedPath: path, worktreeKey: null }); persist(get()); },
    setAgentType: (agent) => {
        if (agent !== get().agentType) set({ agentType: agent, permissionSelection: undefined, modelSelection: undefined, effortSelection: undefined, useMagpie: undefined });
        persist(get());
    },
    setPermissionMode: (mode) => {
        const agent = get().agentType;
        const defaults = resolveAgentDefaultConfig(storage.getState().settings.agentDefaultOverrides, agent);
        const normalizedMode = normalizeTaskPermissionMode(agent, mode) as PermissionModeKey;
        set({ permissionMode: normalizedMode, permissionSelection: agent === 'antigravity' ? { agent, defaultValue: defaults.permissionMode } : undefined });
        persist(get());
    },
    setModelMode: (mode, useMagpie) => {
        const agent = get().agentType;
        const defaults = resolveAgentDefaultConfig(storage.getState().settings.agentDefaultOverrides, agent);
        set({ modelMode: mode, useMagpie, modelSelection: { agent, defaultValue: defaults.modelMode } });
        persist(get());
    },
    setEffortLevel: (level) => {
        const agent = get().agentType;
        const defaults = resolveAgentDefaultConfig(storage.getState().settings.agentDefaultOverrides, agent);
        set({ effortLevel: level, effortSelection: { agent, defaultValue: defaults.effortLevel } });
        persist(get());
    },
    reconcileCodexDefaults: () => {
        const state = get();
        const defaults = resolveAgentDefaultConfig(storage.getState().settings.agentDefaultOverrides, 'codex');
        // Old drafts stored the former built-in default as a provenance marker.
        // Keep their explicit selection when migrating to a provider-managed default.
        const migrateModel = !state.useMagpie && state.modelSelection?.agent === 'codex'
            && state.modelSelection.defaultValue === 'gpt-6.1-sol' && defaults.modelMode === 'default'
            && !storage.getState().settings.agentDefaultOverrides?.codex?.modelMode;
        const resetModel = !state.useMagpie && state.modelSelection?.agent === 'codex' && state.modelSelection.defaultValue !== defaults.modelMode;
        const resetEffort = state.effortSelection?.agent === 'codex' && state.effortSelection.defaultValue !== defaults.effortLevel;
        if (!resetModel && !resetEffort) return;
        set({
            ...(migrateModel ? { modelSelection: { agent: 'codex' as const, defaultValue: defaults.modelMode } }
                : resetModel ? { modelMode: 'default', modelSelection: undefined } : {}),
            ...(resetEffort ? { effortLevel: null, effortSelection: undefined } : {}),
        });
        persist(get());
    },
    setFastMode: (fastMode) => { set({ fastMode }); persist(get()); },
    setSessionType: (type) => { set({ sessionType: type }); persist(get()); },
    setWorktreeKey: (key) => { set({ worktreeKey: key }); persist(get()); },
}));
}

export type NewSessionDraftStore = UseBoundStore<StoreApi<NewSessionDraftState>>;
const defaultDraft = createNewSessionDraftStore(loadNewSessionDraft());
const DraftContext = React.createContext<NewSessionDraftStore | null>(null);
export function NewSessionDraftProvider({ store, children }: React.PropsWithChildren<{ store: NewSessionDraftStore }>) {
    return React.createElement(DraftContext.Provider, { value: store }, children);
}
export function useNewSessionDraftStore() { return React.useContext(DraftContext) ?? defaultDraft; }
function useScopedDraft(): NewSessionDraftState;
function useScopedDraft<T>(selector: (state: NewSessionDraftState) => T): T;
function useScopedDraft<T>(selector?: (state: NewSessionDraftState) => T) {
    const store = useNewSessionDraftStore();
    return store(selector ?? (state => state as T));
}
// Existing non-provider callers keep the same singleton and imperative API.
export const useNewSessionDraft = Object.assign(useScopedDraft, defaultDraft);
