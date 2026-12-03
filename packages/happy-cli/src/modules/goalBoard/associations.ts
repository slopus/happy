import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { digest } from './parser';
import { GoalAssociationReadRequestSchema, GoalAssociationChangeRequestSchema, type GoalAssociationState, type GoalAssociationTarget } from '@slopus/happy-wire';
import { associationCatalogPage, associationIdentity, readAssociationCatalog } from './associationCatalog';
import { createGoalAssociationStore, GoalAssociationError } from './associationStore';
import { createTaskIdentityStore, isStableTaskId } from './taskIdentity';
import type { Metadata } from '@/api/types';

type Options = { workingDirectory: string; homeDirectory?: string; storageDirectory: string; machineId?: string;
    readSession?: (id: string) => Promise<Metadata>; changed: () => void | Promise<void> };
export function createGoalAssociationService(options: Options) {
    let disposed = false;
    const store = createGoalAssociationStore(options.storageDirectory), identities = createTaskIdentityStore(options.storageDirectory);
    const owner = async (id: string) => {
        if (disposed) throw new GoalAssociationError('UNAVAILABLE', 'Association runtime is closed');
        if (!options.readSession || !options.machineId) throw new GoalAssociationError('UNAVAILABLE', 'Upgrade this machine to manage Goal First associations');
        const metadata = await options.readSession(id);
        if (disposed) throw new GoalAssociationError('UNAVAILABLE', 'Association runtime is closed');
        if (!metadata || metadata.machineId !== options.machineId || !metadata.path || (metadata as Metadata & { conversationDeletePlan?: unknown }).conversationDeletePlan || ['archived', 'archiveRequested'].includes(metadata.lifecycleState ?? '')) throw new GoalAssociationError('FORBIDDEN', 'The conversation does not belong to this machine or is no longer available');
        return { ...metadata, ...(metadata.goalBoard ? { goalBoard: { ...metadata.goalBoard } } : {}) };
    };
    const recheckOwner = async (id: string, previous: Metadata) => {
        const current = await owner(id);
        if (current.machineId !== previous.machineId || current.path !== previous.path) throw new GoalAssociationError('FORBIDDEN', 'The conversation owner or workspace changed during this read. Retry from the current conversation.');
    };
    const binding = (target: GoalAssociationTarget | null) => target ? { featurePath: target.featurePath, ...(target.taskId ? { taskId: target.taskId } : {}) } : null;
    const read = async (input: unknown) => {
        const { sessionId } = GoalAssociationReadRequestSchema.parse(input), metadata = await owner(sessionId), saved = await store.read(sessionId);
        if (saved) {
            let association = saved;
            if (saved.target) {
                const all = await readAssociationCatalog(options.workingDirectory, options.homeDirectory), previous = saved.target;
                const target = previous.kind === 'task' && isStableTaskId(previous.taskId!)
                    ? all.items.find(item => item.kind === 'task' && item.taskId === previous.taskId)
                    : all.items.find(item => associationIdentity(item) === associationIdentity(previous));
                association = { ...saved, target: target ?? previous, metadataBinding: target ? binding(target) : saved.metadataBinding,
                    available: !!target, ...(!target ? { unavailableReason: 'The associated archive no longer exists or cannot be uniquely resolved. Choose a target or remove this association.' } : {}) };
            }
            await recheckOwner(sessionId, metadata);
            return { success: true as const, association };
        }
        const all = await readAssociationCatalog(options.workingDirectory, options.homeDirectory), legacyId = await identities.session(sessionId);
        let target = metadata.goalAssociationSuppressed ? null : all.items.find(item => legacyId ? item.kind === 'task' && item.taskId === legacyId
            : metadata.goalBoard ? metadata.goalBoard.taskId ? item.kind === 'task' && item.taskId === metadata.goalBoard.taskId
                : item.kind !== 'task' && item.featurePath === metadata.goalBoard.featurePath : false) ?? null;
        if (!target && !metadata.goalAssociationSuppressed && metadata.goalBoard) {
            const explicit = metadata.goalBoard;
            if (!explicit.taskId) {
                const actual = await realpath(explicit.featurePath).catch(() => explicit.featurePath);
                target = all.items.find(item => item.kind !== 'task' && item.featurePath === actual) ?? null;
            } else {
                const actual = await realpath(metadata.path).catch(() => metadata.path), matches: GoalAssociationTarget[] = [];
                for (const item of all.items.filter(item => item.kind === 'task')) {
                    const aliases = await identities.paths(item.taskId!);
                    const directory = all.directories.get(associationIdentity(item));
                    if (directory && !aliases.includes(directory) && !await identities.hasPathHistory(directory)) aliases.push(directory);
                    if (aliases.some(path => digest(join(path, 'index.md')) === explicit.taskId)
                        || (aliases.includes(actual) && digest(join(metadata.path, 'index.md')) === explicit.taskId)) matches.push(item);
                }
                if (matches.length === 1) target = matches[0];
            }
        }
        let source: GoalAssociationState['source'] = target ? 'legacy' : 'none';
        if (!target && !metadata.goalAssociationSuppressed && !metadata.goalBoard && !legacyId) {
            const actual = await realpath(metadata.path).catch(() => metadata.path);
            const candidates = all.items.filter(item => all.directories.get(associationIdentity(item)) === actual);
            if (candidates.length === 1) { target = candidates[0]; source = 'automatic'; }
        }
        const association: GoalAssociationState = { sessionId, revision: 0, target, metadataBinding: binding(target), source,
            suppressAutomatic: metadata.goalAssociationSuppressed === true, updatedAt: 0 };
        await recheckOwner(sessionId, metadata);
        return { success: true as const, association };
    };
    const change = async (input: unknown) => {
        const data = GoalAssociationChangeRequestSchema.parse(input), metadata = await owner(data.sessionId);
        const inputHash = createHash('sha256').update(JSON.stringify(data)).digest('hex');
        const replay = await store.replay(data.sessionId, data.requestId, inputHash); if (replay) return { success: true as const, ...replay, association: (await read({ sessionId: data.sessionId })).association };
        const current = (await read({ sessionId: data.sessionId })).association;
        if (current.revision !== data.expectedRevision) throw new GoalAssociationError('CONFLICT', 'Association changed. Read the latest association.');
        let target: GoalAssociationTarget | null = null;
        if (data.target) {
            const all = await readAssociationCatalog(options.workingDirectory, options.homeDirectory);
            const requested = associationIdentity(data.target);
            target = all.items.find(item => associationIdentity(item) === requested) ?? null;
            if (!target) throw new GoalAssociationError('UNAVAILABLE', 'The exact project, goal or task no longer exists in the authorized catalog');
            if (data.mode === 'automatic') {
                if (current.suppressAutomatic || current.source === 'manual' || current.source === 'legacy') throw new GoalAssociationError('FORBIDDEN', 'An explicit association or unlink takes priority over automatic discovery');
                const actual = await realpath(metadata.path).catch(() => metadata.path);
                // Trust exact catalogued directories only. Message text, Skill availability and arbitrary paths are never authority.
                const candidates = all.items.filter(item => all.directories.get(associationIdentity(item)) === actual);
                if (candidates.length !== 1 || associationIdentity(candidates[0]) !== requested) throw new GoalAssociationError('FORBIDDEN', 'Automatic association requires one exact verified archive directory');
            }
        } else if (data.mode === 'automatic') throw new GoalAssociationError('FORBIDDEN', 'Automatic discovery cannot remove an association');
        await recheckOwner(data.sessionId, metadata); // Ownership is rechecked after potentially slow archive reads.
        const result = await store.change({ ...data, inputHash }, { sessionId: data.sessionId, target, metadataBinding: binding(target),
            source: data.mode, suppressAutomatic: target === null, updatedAt: Date.now() });
        await options.changed();
        return { success: true as const, ...result, association: (await read({ sessionId: data.sessionId })).association };
    };
    const wrap = (fn: (input: unknown) => Promise<unknown>) => async (input: unknown) => {
        try { if (disposed) throw new GoalAssociationError('UNAVAILABLE', 'Association runtime is closed'); const result = await fn(input); if (disposed) throw new GoalAssociationError('UNAVAILABLE', 'Association runtime is closed'); return result; }
        catch (error) { return { success: false as const, error: (error instanceof Error ? error.message : 'Association request failed').slice(0, 2048),
            ...(error instanceof GoalAssociationError ? { code: error.code } : {}) }; }
    };
    return { store, dispose() { disposed = true; }, read: wrap(read), change: wrap(change), catalog: wrap(input => associationCatalogPage(input, options.workingDirectory, options.homeDirectory)) };
}
