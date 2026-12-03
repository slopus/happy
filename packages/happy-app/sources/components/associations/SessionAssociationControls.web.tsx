import * as React from 'react';
import { getRuntimeAccountSelection, accountRuntimeCurrent } from '@/auth/accountRuntime';
import { storage } from '@/sync/storage';
import { readSessionGoalAssociation, changeSessionGoalAssociation, changeSessionFilmAssociation } from '@/sync/sessionAssociations.web';
import { loadMachineFilmAssociations, validateMachineFilmAssociation } from '@/sync/motionAssociationCatalog.web';
import { loadMotionLinks } from '@/components/motionWorkbench/motionArtifactLinks.web';
import { AssociationMenuSection } from './AssociationMenuSection.web';
import { GoalAssociationPicker } from './GoalAssociationPicker.web';
import { FilmAssociationPicker } from './FilmAssociationPicker.web';
import { replaceFilmAssociation } from './model';
import { Modal } from '@/modal';
import type { GoalAssociationState } from '@slopus/happy-wire';
import type { AssociationMenuSectionProps, FilmAssociationSelection, GoalAssociationSelection, SessionAssociationControlsProps } from './types';

export function useSessionAssociationControls(props: SessionAssociationControlsProps) {
    const session = storage(state => props.sessionId ? state.sessions[props.sessionId] : undefined);
    const machine = storage(state => props.machineId ? state.machines[props.machineId] : undefined);
    const scope = JSON.stringify([getRuntimeAccountSelection(), props.machineId, props.path, props.sessionId, props.ownerKey]);
    const scopeRef = React.useRef(scope); scopeRef.current = scope;
    const generation = React.useRef(0), working = React.useRef(false), mounted = React.useRef(true);
    const refreshAfterWork = React.useRef(false), observedRevision = React.useRef(-1), acceptedRevision = React.useRef(-1);
    const [goal, setGoal] = React.useState<GoalAssociationSelection | null>(null);
    const [goalUnavailableReason, setGoalUnavailableReason] = React.useState('');
    const [error, setError] = React.useState(''), [busy, setBusy] = React.useState(false);
    const [picker, setPicker] = React.useState<'goal' | 'film' | null>(null);
    const [editingFilm, setEditingFilm] = React.useState<string | undefined>();
    const callbacks = React.useRef(props); callbacks.current = props;
    const scopeAvailable = !!props.machineId && !!props.path;
    const disabled = props.disabled || !scopeAvailable;
    const current = (token: number, owner: string) => mounted.current && token === generation.current && scopeRef.current === owner && accountRuntimeCurrent();
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; }; }, []);
    const films: FilmAssociationSelection[] = props.sessionId ? loadMotionLinks(session?.metadata, props.path ?? undefined) : props.value?.films ?? [];
    const selectedGoal = props.sessionId ? goal : props.value?.goal ?? null;
    const valueRef = React.useRef({ goal: selectedGoal, films }); valueRef.current = { goal: selectedGoal, films };
    const acceptGoal = (result: GoalAssociationState) => {
        const sessionId = callbacks.current.sessionId;
        const projectedRevision = sessionId ? storage.getState().sessions[sessionId]?.metadata?.goalAssociationRevision ?? -1 : -1;
        const requiredRevision = Math.max(observedRevision.current, projectedRevision);
        if (result.revision < requiredRevision) {
            // A new metadata event owns the one follow-up read. A persistently
            // stale service response requires manual retry, never a read loop.
            if (!refreshAfterWork.current) setError('关联仍在同步，请重新读取最新关联。');
            return false;
        }
        acceptedRevision.current = result.revision;
        setGoal(result.target);
        setGoalUnavailableReason(result.available === false ? result.unavailableReason || '原关联已不可用，可编辑或移除关联。' : '');
        refreshAfterWork.current = false;
        return true;
    };
    const finish = (token: number, owner: string) => {
        if (!current(token, owner)) return;
        working.current = false; setBusy(false);
        if (refreshAfterWork.current) {
            refreshAfterWork.current = false;
            // One coalesced read consumes metadata events received while busy.
            void reload();
        }
    };
    const reload = async () => {
        const { machineId, path, sessionId } = callbacks.current;
        if (!machineId || !path || !sessionId || working.current) return;
        const token = generation.current, owner = scopeRef.current;
        refreshAfterWork.current = false;
        working.current = true; setBusy(true); setError('');
        try {
            const result = await readSessionGoalAssociation(sessionId, machineId, path);
            if (current(token, owner)) acceptGoal(result);
        } catch (failure) { if (current(token, owner)) setError(failure instanceof Error ? failure.message : String(failure)); }
        finally { finish(token, owner); }
    };
    React.useEffect(() => {
        generation.current++; working.current = false; refreshAfterWork.current = false; observedRevision.current = -1; acceptedRevision.current = -1;
        setBusy(false); setError(''); setPicker(null); setEditingFilm(undefined); setGoal(null); setGoalUnavailableReason('');
        if (scopeAvailable && props.sessionId && machine?.active && session?.metadata) void reload();
        return () => { generation.current++; };
    }, [scope, !!session?.metadata, machine?.active, machine?.metadata?.goalAssociations]);
    // Reconcile once on a metadata event from another client; this is event driven.
    const previousRevision = React.useRef<{ scope: string; revision: number | undefined } | undefined>(undefined);
    React.useEffect(() => {
        const revision = session?.metadata?.goalAssociationRevision;
        if (previousRevision.current?.scope === scope && revision === previousRevision.current.revision) return;
        previousRevision.current = { scope, revision };
        observedRevision.current = Math.max(observedRevision.current, revision ?? -1);
        if (!props.sessionId || (revision ?? -1) <= acceptedRevision.current) return;
        if (working.current) refreshAfterWork.current = true;
        else void reload();
    }, [scope, session?.metadata?.goalAssociationRevision]);
    const change = async (operation: () => Promise<void>) => {
        if (scopeRef.current !== scope || working.current || callbacks.current.disabled || callbacks.current.pending || !accountRuntimeCurrent()) throw new Error('关联上下文已变化或仍在保存，请重新打开。');
        const token = generation.current, owner = scopeRef.current;
        working.current = true; setBusy(true); setError('');
        try { await operation(); }
        catch (failure) { if (current(token, owner)) setError(failure instanceof Error ? failure.message : String(failure)); throw failure; }
        finally { finish(token, owner); }
    };
    const changeGoal = (next: GoalAssociationSelection | null) => change(async () => {
        const { machineId, path, sessionId, onChange } = callbacks.current;
        if (!machineId || !path) throw new Error('请先选择机器和工作目录。');
        const owner = scopeRef.current, token = generation.current;
        if (sessionId) {
            const result = await changeSessionGoalAssociation(sessionId, machineId, path, next);
            if (current(token, owner)) acceptGoal(result);
        } else {
            if (!onChange) throw new Error('当前草稿不支持关联管理。');
            await onChange({ ...valueRef.current, goal: next });
        }
    });
    const changeFilm = (next: FilmAssociationSelection | null, editingProjectId?: string) => change(async () => {
        const { machineId, path, sessionId, onChange } = callbacks.current;
        if (!machineId || !path) throw new Error('请先选择机器和工作目录。');
        if (sessionId) await changeSessionFilmAssociation(sessionId, machineId, path, next, editingProjectId);
        else {
            if (!onChange) throw new Error('当前草稿不支持关联管理。');
            const films = next ? replaceFilmAssociation(valueRef.current.films, next, editingProjectId) : valueRef.current.films.filter(film => film.projectId !== editingProjectId);
            await onChange({ ...valueRef.current, films });
        }
    });
    const openGoal = async () => {
        const token = generation.current, owner = scopeRef.current;
        try {
            await change(async () => {
                const { machineId, path, sessionId, onOpenGoal } = callbacks.current;
                if (!machineId || !path || !sessionId || !onOpenGoal) throw new Error('当前会话关联尚未就绪，请重新打开。');
                // Stable tasks can move without advancing the association's
                // revision. Navigate only from this user-triggered fresh read.
                const result = await readSessionGoalAssociation(sessionId, machineId, path);
                if (!current(token, owner)) return;
                if (!acceptGoal(result)) throw new Error('关联仍在同步，请重新读取最新关联。');
                if (result.available === false) throw new Error(result.unavailableReason || '原关联已不可用，可编辑或移除关联。');
                if (!result.target) throw new Error('该会话已解除关联，请重新选择。');
                await onOpenGoal(result.target);
            });
        } catch (failure) {
            // The Add menu has closed before opening; report failures in a
            // visible dialog, while late replies from an old owner stay inert.
            if (current(token, owner)) Modal.alert('无法打开关联', failure instanceof Error ? failure.message : String(failure));
        }
    };
    const begin = (kind: 'goal' | 'film', projectId?: string) => {
        if (scopeRef.current !== scope || disabled || working.current || props.pending || !accountRuntimeCurrent()) return;
        setError(''); setEditingFilm(projectId); setPicker(kind);
    };
    const pending = busy || props.pending === true;
    const loadFilms = async () => {
        const machineId = props.machineId!, path = props.path!;
        const known = new Map<string, FilmAssociationSelection>();
        for (const row of Object.values(storage.getState().sessions)) {
            if (row.metadata?.machineId !== machineId || row.metadata.conversationDeletePlan
                || ['archived', 'archiveRequested'].includes(row.metadata.lifecycleState ?? '')) continue;
            for (const film of loadMotionLinks(row.metadata)) known.set(film.projectId, film);
        }
        try {
            const discovered = await loadMachineFilmAssociations(machineId, path);
            for (const film of discovered.projects) known.set(film.projectId, film);
            return { projects: [...known.values()], truncated: discovered.truncated };
        } catch (failure) {
            if (!known.size) throw failure;
            return { projects: [...known.values()], truncated: false, warnings: [failure instanceof Error ? failure.message : String(failure)] };
        }
    };
    const menuSection: React.ReactElement<AssociationMenuSectionProps> = <AssociationMenuSection goal={selectedGoal} films={films} pending={pending} disabled={disabled}
        error={error || goalUnavailableReason} onRetry={props.sessionId ? () => void reload() : undefined}
        onAddGoal={() => begin('goal')} onEditGoal={() => begin('goal')} onRemoveGoal={() => { void changeGoal(null).catch(() => {}); }} onOpenGoal={!goalUnavailableReason && props.onOpenGoal ? () => { void openGoal(); } : undefined}
        onAddFilm={() => begin('film')} onEditFilm={id => begin('film', id)} onRemoveFilm={id => { void changeFilm(null, id).catch(() => {}); }} onOpenFilm={props.onOpenFilm} />;
    const dialogs = scopeAvailable ? <>
        <GoalAssociationPicker visible={picker === 'goal'} machineId={props.machineId!} ownerKey={scope} selection={selectedGoal}
            onSelect={changeGoal} onClose={() => setPicker(null)} />
        <FilmAssociationPicker visible={picker === 'film'} machineId={props.machineId!} ownerKey={scope} links={films} editingProjectId={editingFilm}
            loadProjects={loadFilms}
            inspectProject={projectPath => validateMachineFilmAssociation(props.machineId!, props.path!, projectPath)}
            onSelect={next => changeFilm(next, editingFilm)} onClose={() => setPicker(null)} />
    </> : null;
    return { menuSection, dialogs, pending, error: error || goalUnavailableReason, goal: selectedGoal, goalAvailable: !goalUnavailableReason, goalUnavailableReason, films, reload };
}
