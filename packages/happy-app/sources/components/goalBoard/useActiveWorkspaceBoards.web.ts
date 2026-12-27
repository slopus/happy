import * as React from 'react';
import type { GoalTask, GoalTaskSession } from '@slopus/happy-wire';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import {
    loadProjectGoalBoard,
    loadProjectScopeHistory,
    loadProjectTaskHistory,
    type ProjectBoardData,
} from '@/sync/projectGoals';
import {
    projectBoardSchema,
    projectCacheKey,
    projectHistorySchema,
    readProjectCache,
    writeProjectCache,
} from '@/sync/projectWorkspaceCache';

function ownerIdentity() {
    const account = getRuntimeAccountSelection();
    return JSON.stringify([account?.key, account?.generation, account?.serverUrl]);
}

export function taskHistoryKey(featurePath: string, taskId: string): string {
    return `${featurePath}::${taskId}`;
}

function mergeSessionLists(a: GoalTaskSession[], b: GoalTaskSession[]): GoalTaskSession[] {
    const map = new Map<string, GoalTaskSession>();
    for (const item of a) map.set(item.sessionId, item);
    for (const item of b) {
        const existing = map.get(item.sessionId);
        if (!existing || item.updatedAt >= existing.updatedAt) {
            map.set(item.sessionId, item);
        }
    }
    return [...map.values()].sort((x, y) => y.updatedAt - x.updatedAt || y.sessionId.localeCompare(x.sessionId));
}

const MAX_AUTO_TASK_HISTORIES_PER_FEATURE = 12;
const MAX_AUTO_TASK_HISTORIES_TOTAL = 24;

/**
 * Loads and caches Goal boards, global scope histories, and paginated task histories
 * for every expanded active feature/task in the left Active Workspace tree.
 *
 * Uses O(1) parsed local-cache overlays for instant render-0 hydration and background SWR refresh.
 */
export function useActiveWorkspaceBoards(input: {
    machineId: string;
    featurePaths: string[];
    globalExpandedPaths: string[];
    expandedTaskTargets: Array<{ featurePath: string; taskId: string }>;
    autoLoadBoardTaskHistories?: boolean;
    offline: boolean;
    readOnly?: boolean;
    revision?: string;
    selectedFeaturePath?: string;
    selectedBoard?: ProjectBoardData | null;
    onBoardUpdated?: (featurePath: string, board: ProjectBoardData) => void;
}) {
    const {
        machineId,
        featurePaths,
        globalExpandedPaths,
        expandedTaskTargets,
        autoLoadBoardTaskHistories = false,
        offline,
        readOnly = false,
        revision,
        selectedFeaturePath,
        selectedBoard,
        onBoardUpdated,
    } = input;
    const onBoardUpdatedRef = React.useRef(onBoardUpdated);
    onBoardUpdatedRef.current = onBoardUpdated;
    const owner = ownerIdentity();
    const scopeTuple = JSON.stringify([owner, machineId]);
    const scopeRef = React.useRef(scopeTuple);
    scopeRef.current = scopeTuple;
    const aliveRef = React.useRef(true);
    React.useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    const featureKey = JSON.stringify(featurePaths);
    const globalKey = JSON.stringify(globalExpandedPaths);

    const [boards, setBoards] = React.useState<Record<string, ProjectBoardData>>({});
    const [loadingFeatures, setLoadingFeatures] = React.useState<Record<string, boolean>>({});
    const [errorsByFeature, setErrorsByFeature] = React.useState<Record<string, string>>({});
    const [globalSessions, setGlobalSessions] = React.useState<Record<string, GoalTaskSession[]>>({});
    const [globalFailed, setGlobalFailed] = React.useState<Record<string, boolean>>({});
    const [loadingGlobal, setLoadingGlobal] = React.useState<Record<string, boolean>>({});
    const [taskHistories, setTaskHistories] = React.useState<Record<string, GoalTaskSession[]>>({});
    const [loadingTasks, setLoadingTasks] = React.useState<Record<string, boolean>>({});
    const [optimisticTasksByFeature, setOptimisticTasksByFeature] = React.useState<Record<string, Array<{ task: GoalTask; epoch: number; featureTitle?: string }>>>({});
    const [optimisticStatusByFeature, setOptimisticStatusByFeature] = React.useState<Record<string, Record<string, { status: GoalTask['status']; epoch: number }>>>({});

    // Track last verified revision and monotonically increasing request epoch per key to drop stale responses.
    const verifiedBoardRef = React.useRef(new Map<string, string>());
    const loadingBoardRevisionRef = React.useRef(new Map<string, string>());
    const loadingGlobalRevision = React.useRef(new Map<string, string>());
    const verifiedGlobalRef = React.useRef(new Map<string, string>());
    const loadingTaskInFlight = React.useRef(new Map<string, { revTag: string; reqEpoch: number; promise: Promise<GoalTaskSession[]> }>());
    const verifiedTaskRef = React.useRef(new Map<string, string>());
    const hydratedTaskCacheRef = React.useRef(new Set<string>());
    const boardEpochRef = React.useRef(new Map<string, number>());
    const globalEpochRef = React.useRef(new Map<string, number>());
    const taskEpochRef = React.useRef(new Map<string, number>());

    const prevScopeRef = React.useRef(scopeTuple);
    const isSameScope = prevScopeRef.current === scopeTuple;

    // Reset in-memory maps cleanly on account or machine switch (never wiping initial mount).
    React.useEffect(() => {
        if (prevScopeRef.current === scopeTuple) return;
        prevScopeRef.current = scopeTuple;
        setBoards({});
        setLoadingFeatures({});
        setErrorsByFeature({});
        setGlobalSessions({});
        setLoadingGlobal({});
        setGlobalFailed({});
        setTaskHistories({});
        setLoadingTasks({});
        setOptimisticTasksByFeature({});
        setOptimisticStatusByFeature({});
        verifiedBoardRef.current.clear();
        loadingBoardRevisionRef.current.clear();
        verifiedGlobalRef.current.clear();
        loadingGlobalRevision.current.clear();
        loadingTaskInFlight.current.clear();
        verifiedTaskRef.current.clear();
        hydratedTaskCacheRef.current.clear();
        boardEpochRef.current.clear();
        globalEpochRef.current.clear();
        taskEpochRef.current.clear();
    }, [scopeTuple]);

    // Mirror parent's selectedBoard only when its featurePath matches and it is not older than
    // a fresher post-mutation board already loaded by this hook.
    React.useEffect(() => {
        if (!selectedFeaturePath || !selectedBoard) return;
        if (selectedBoard.snapshot.featurePath !== selectedFeaturePath) return;
        setBoards(prev => {
            const existing = prev[selectedFeaturePath];
            if (existing === selectedBoard) return prev;
            if (existing && selectedBoard.snapshot.updatedAt < existing.snapshot.updatedAt) return prev;
            return { ...prev, [selectedFeaturePath]: selectedBoard };
        });
    }, [selectedFeaturePath, selectedBoard]);

    const hydrateTaskCachesForBoard = React.useCallback(
        (featurePath: string, board: ProjectBoardData) => {
            if (!machineId) return;
            const patch: Record<string, GoalTaskSession[]> = {};
            let hasPatch = false;
            for (const task of board.snapshot.tasks) {
                const key = taskHistoryKey(featurePath, task.id);
                if (hydratedTaskCacheRef.current.has(key)) continue;
                hydratedTaskCacheRef.current.add(key);
                const cached = readProjectCache(projectCacheKey('history', machineId, featurePath, task.id), projectHistorySchema)?.value.sessions ?? [];
                const fromBoard = board.sessions[task.id] ?? [];
                const merged = mergeSessionLists(fromBoard, cached);
                if (merged.length > 0) {
                    patch[key] = merged;
                    hasPatch = true;
                }
            }
            if (hasPatch) {
                setTaskHistories(prev => {
                    const next = { ...prev };
                    for (const [key, list] of Object.entries(patch)) {
                        next[key] = mergeSessionLists(prev[key] ?? [], list);
                    }
                    return next;
                });
            }
        },
        [machineId],
    );

    const fetchBoard = React.useCallback(
        async (featurePath: string, force = false) => {
            if (!machineId || offline) return;
            const reqScope = scopeTuple;
            const revTag = revision ?? '';
            if (!force && (verifiedBoardRef.current.get(featurePath) === revTag || loadingBoardRevisionRef.current.get(featurePath) === revTag)) return;
            loadingBoardRevisionRef.current.set(featurePath, revTag);
            const reqEpoch = (boardEpochRef.current.get(featurePath) ?? 0) + 1;
            boardEpochRef.current.set(featurePath, reqEpoch);
            setLoadingFeatures(prev => (prev[featurePath] ? prev : { ...prev, [featurePath]: true }));
            try {
                // Salt forced post-mutation reads so they never coalesce onto a stale pre-mutation in-flight promise.
                const readVersion = force ? `${revTag}:force:${reqEpoch}` : revTag;
                const data = await loadProjectGoalBoard(machineId, featurePath, readVersion);
                if (!aliveRef.current || !accountRuntimeCurrent() || scopeRef.current !== reqScope || boardEpochRef.current.get(featurePath) !== reqEpoch) {
                    return;
                }
                verifiedBoardRef.current.set(featurePath, revTag);
                writeProjectCache(projectCacheKey('board', machineId, featurePath), data, revision);
                setBoards(prev => ({ ...prev, [featurePath]: data }));
                onBoardUpdatedRef.current?.(featurePath, data);
                setOptimisticTasksByFeature(prev => {
                    const list = prev[featurePath];
                    if (!list || list.length === 0) return prev;
                    const remaining = list.filter(entry => entry.epoch > reqEpoch);
                    if (remaining.length === list.length) return prev;
                    const next = { ...prev };
                    if (remaining.length > 0) next[featurePath] = remaining;
                    else delete next[featurePath];
                    return next;
                });
                setOptimisticStatusByFeature(prev => {
                    const map = prev[featurePath];
                    if (!map) return prev;
                    let changed = false;
                    const remaining: Record<string, { status: GoalTask['status']; epoch: number }> = {};
                    for (const [tid, entry] of Object.entries(map)) {
                        if (entry.epoch > reqEpoch) {
                            remaining[tid] = entry;
                        } else {
                            changed = true;
                        }
                    }
                    if (!changed) return prev;
                    const next = { ...prev };
                    if (Object.keys(remaining).length > 0) next[featurePath] = remaining;
                    else delete next[featurePath];
                    return next;
                });
                hydrateTaskCachesForBoard(featurePath, data);
                setErrorsByFeature(prev => {
                    if (!prev[featurePath]) return prev;
                    const next = { ...prev };
                    delete next[featurePath];
                    return next;
                });
            } catch (error) {
                if (!aliveRef.current || !accountRuntimeCurrent() || scopeRef.current !== reqScope || boardEpochRef.current.get(featurePath) !== reqEpoch) {
                    return;
                }
                setErrorsByFeature(prev => ({ ...prev, [featurePath]: error instanceof Error ? error.message : String(error) }));
            } finally {
                if (aliveRef.current && accountRuntimeCurrent() && scopeRef.current === reqScope && boardEpochRef.current.get(featurePath) === reqEpoch) {
                    loadingBoardRevisionRef.current.delete(featurePath);
                    setLoadingFeatures(prev => (prev[featurePath] ? { ...prev, [featurePath]: false } : prev));
                }
            }
        },
        [machineId, offline, revision, scopeTuple, hydrateTaskCachesForBoard],
    );

    const fetchGlobal = React.useCallback(
        async (featurePath: string, force = false): Promise<void> => {
            if (!machineId || offline || readOnly) return;
            const reqScope = scopeTuple;
            const revTag = revision ?? '';
            // Selection and expansion can change the set of paths in separate renders.
            if (!force && (verifiedGlobalRef.current.get(featurePath) === revTag || loadingGlobalRevision.current.get(featurePath) === revTag)) return;
            loadingGlobalRevision.current.set(featurePath, revTag);
            setGlobalFailed(prev => prev[featurePath] ? { ...prev, [featurePath]: false } : prev);
            const reqEpoch = (globalEpochRef.current.get(featurePath) ?? 0) + 1;
            globalEpochRef.current.set(featurePath, reqEpoch);
            setLoadingGlobal(prev => (prev[featurePath] ? prev : { ...prev, [featurePath]: true }));
            try {
                const sessions = await loadProjectScopeHistory(machineId, featurePath);
                if (!aliveRef.current || !accountRuntimeCurrent() || scopeRef.current !== reqScope || globalEpochRef.current.get(featurePath) !== reqEpoch) {
                    return;
                }
                verifiedGlobalRef.current.set(featurePath, revTag);
                writeProjectCache(projectCacheKey('history', machineId, featurePath), { sessions });
                setGlobalSessions(prev => ({ ...prev, [featurePath]: mergeSessionLists(prev[featurePath] ?? [], sessions) }));
            } catch {
                if (aliveRef.current && accountRuntimeCurrent() && scopeRef.current === reqScope && globalEpochRef.current.get(featurePath) === reqEpoch) {
                    setGlobalFailed(prev => ({ ...prev, [featurePath]: true }));
                }
            } finally {
                if (aliveRef.current && accountRuntimeCurrent() && scopeRef.current === reqScope && globalEpochRef.current.get(featurePath) === reqEpoch) {
                    loadingGlobalRevision.current.delete(featurePath);
                    setLoadingGlobal(prev => (prev[featurePath] ? { ...prev, [featurePath]: false } : prev));
                }
            }
        },
        [machineId, offline, readOnly, revision, scopeTuple],
    );

    const fetchTaskHistory = React.useCallback(
        async (featurePath: string, taskId: string, force = false): Promise<GoalTaskSession[]> => {
            const key = taskHistoryKey(featurePath, taskId);
            if (!machineId || offline) {
                return readProjectCache(projectCacheKey('history', machineId, featurePath, taskId), projectHistorySchema)?.value.sessions ?? [];
            }
            const reqScope = scopeTuple;
            const revTag = revision ?? '';
            if (!force && verifiedTaskRef.current.get(key) === revTag) {
                return readProjectCache(projectCacheKey('history', machineId, featurePath, taskId), projectHistorySchema)?.value.sessions ?? [];
            }
            const existingInFlight = loadingTaskInFlight.current.get(key);
            if (!force && existingInFlight && existingInFlight.revTag === revTag) {
                return existingInFlight.promise;
            }
            const reqEpoch = (taskEpochRef.current.get(key) ?? 0) + 1;
            taskEpochRef.current.set(key, reqEpoch);
            setLoadingTasks(prev => (prev[key] ? prev : { ...prev, [key]: true }));
            const run = (async () => {
                try {
                    const readVersion = force ? `${revTag}:force:${reqEpoch}` : revTag;
                    const page = await loadProjectTaskHistory(machineId, featurePath, taskId, undefined, undefined, readVersion);
                    if (!aliveRef.current || !accountRuntimeCurrent() || scopeRef.current !== reqScope || taskEpochRef.current.get(key) !== reqEpoch) {
                        return [];
                    }
                    verifiedTaskRef.current.set(key, revTag);
                    const cached = readProjectCache(projectCacheKey('history', machineId, featurePath, taskId), projectHistorySchema)?.value.sessions ?? [];
                    const merged = mergeSessionLists(cached, page.sessions);
                    writeProjectCache(projectCacheKey('history', machineId, featurePath, taskId), { sessions: merged, nextCursor: page.nextCursor });
                    setTaskHistories(prev => ({ ...prev, [key]: mergeSessionLists(prev[key] ?? [], merged) }));
                    return merged;
                } catch {
                    if (!aliveRef.current || !accountRuntimeCurrent() || scopeRef.current !== reqScope || taskEpochRef.current.get(key) !== reqEpoch) {
                        return [];
                    }
                    return readProjectCache(projectCacheKey('history', machineId, featurePath, taskId), projectHistorySchema)?.value.sessions ?? [];
                } finally {
                    if (loadingTaskInFlight.current.get(key)?.reqEpoch === reqEpoch) {
                        loadingTaskInFlight.current.delete(key);
                    }
                    if (aliveRef.current && accountRuntimeCurrent() && scopeRef.current === reqScope && taskEpochRef.current.get(key) === reqEpoch) {
                        setLoadingTasks(prev => (prev[key] ? { ...prev, [key]: false } : prev));
                    }
                }
            })();
            loadingTaskInFlight.current.set(key, { revTag, reqEpoch, promise: run });
            return run;
        },
        [machineId, offline, revision, scopeTuple],
    );

    // Hydrate from local cache once & fetch fresh boards for expanded features.
    React.useEffect(() => {
        if (!machineId || featurePaths.length === 0) return;
        const cachedPatch: Record<string, ProjectBoardData> = {};
        let hasCached = false;
        for (const fp of featurePaths) {
            const cached = readProjectCache(projectCacheKey('board', machineId, fp), projectBoardSchema);
            if (cached?.value) {
                cachedPatch[fp] = cached.value;
                hasCached = true;
            }
        }
        if (hasCached) {
            setBoards(prev => {
                let changed = false;
                const next = { ...prev };
                for (const [fp, val] of Object.entries(cachedPatch)) {
                    if (!next[fp]) {
                        next[fp] = val;
                        changed = true;
                    }
                }
                return changed ? next : prev;
            });
            for (const [fp, val] of Object.entries(cachedPatch)) {
                hydrateTaskCachesForBoard(fp, val);
            }
        }
        if (!offline) {
            for (const fp of featurePaths) {
                void fetchBoard(fp);
            }
        }
    }, [machineId, featureKey, offline, revision, fetchBoard, hydrateTaskCachesForBoard]);

    // Also hydrate cached task histories whenever selectedBoard arrives from parent.
    React.useEffect(() => {
        if (!selectedFeaturePath || !selectedBoard) return;
        if (selectedBoard.snapshot.featurePath !== selectedFeaturePath) return;
        hydrateTaskCachesForBoard(selectedFeaturePath, selectedBoard);
    }, [selectedFeaturePath, selectedBoard, hydrateTaskCachesForBoard]);

    // Hydrate & fetch global scope history when a feature's global node is expanded.
    React.useEffect(() => {
        if (!machineId || globalExpandedPaths.length === 0) return;
        const cachedPatch: Record<string, GoalTaskSession[]> = {};
        let hasCached = false;
        for (const fp of globalExpandedPaths) {
            const cached = readProjectCache(projectCacheKey('history', machineId, fp), projectHistorySchema);
            if (cached?.value?.sessions) {
                cachedPatch[fp] = cached.value.sessions;
                hasCached = true;
            }
        }
        if (hasCached) {
            setGlobalSessions(prev => {
                let changed = false;
                const next = { ...prev };
                for (const [fp, val] of Object.entries(cachedPatch)) {
                    if (!next[fp]) {
                        next[fp] = val;
                        changed = true;
                    }
                }
                return changed ? next : prev;
            });
        }
        if (!offline && !readOnly) {
            for (const fp of globalExpandedPaths) {
                void fetchGlobal(fp);
            }
        }
    }, [machineId, globalKey, offline, readOnly, revision, fetchGlobal]);

    const addLocalGlobalSession = React.useCallback((featurePath: string, session: GoalTaskSession) => {
        setGlobalSessions(prev => {
            const existing = prev[featurePath] ?? [];
            return { ...prev, [featurePath]: [session, ...existing.filter(item => item.sessionId !== session.sessionId)] };
        });
    }, []);

    const addLocalTaskSession = React.useCallback((featurePath: string, taskId: string, session: GoalTaskSession) => {
        const key = taskHistoryKey(featurePath, taskId);
        setTaskHistories(prev => {
            const existing = prev[key] ?? [];
            return { ...prev, [key]: [session, ...existing.filter(item => item.sessionId !== session.sessionId)] };
        });
        setBoards(prev => {
            const board = prev[featurePath];
            if (!board) return prev;
            const current = board.sessions[taskId] ?? [];
            const nextSessions = [session, ...current.filter(item => item.sessionId !== session.sessionId)];
            return {
                ...prev,
                [featurePath]: {
                    ...board,
                    sessions: { ...board.sessions, [taskId]: nextSessions },
                },
            };
        });
    }, []);

    const addLocalTask = React.useCallback((featurePath: string, task: GoalTask, featureTitle?: string) => {
        // Invalidate any older pre-create fetchBoard in flight so a stale response cannot erase the optimistic task.
        const nextEpoch = (boardEpochRef.current.get(featurePath) ?? 0) + 1;
        boardEpochRef.current.set(featurePath, nextEpoch);
        loadingBoardRevisionRef.current.delete(featurePath);
        setOptimisticTasksByFeature(prev => {
            const existing = prev[featurePath] ?? [];
            const filtered = existing.filter(entry => entry.task.id !== task.id);
            return {
                ...prev,
                [featurePath]: [...filtered, { task, epoch: nextEpoch, featureTitle }],
            };
        });
    }, []);

    const effectiveBoardsRef = React.useRef<Record<string, ProjectBoardData>>({});

    const updateLocalTaskStatus = React.useCallback((featurePath: string, taskId: string, status: GoalTask['status']) => {
        // Invalidate any older in-flight fetchBoard so a stale snapshot cannot revert the saved task status.
        const nextEpoch = (boardEpochRef.current.get(featurePath) ?? 0) + 1;
        boardEpochRef.current.set(featurePath, nextEpoch);
        loadingBoardRevisionRef.current.delete(featurePath);
        setOptimisticStatusByFeature(prev => ({
            ...prev,
            [featurePath]: {
                ...(prev[featurePath] ?? {}),
                [taskId]: { status, epoch: nextEpoch },
            },
        }));
        const currentBoard = effectiveBoardsRef.current[featurePath];
        if (currentBoard) {
            let changed = false;
            const tasks = currentBoard.snapshot.tasks.map(item => {
                if (item.id !== taskId || item.status === status) return item;
                changed = true;
                return { ...item, status };
            });
            if (changed) {
                const nextBoard: ProjectBoardData = {
                    ...currentBoard,
                    snapshot: {
                        ...currentBoard.snapshot,
                        updatedAt: currentBoard.snapshot.updatedAt + 1,
                        tasks,
                    },
                };
                if (machineId) {
                    writeProjectCache(projectCacheKey('board', machineId, featurePath), nextBoard, revision);
                }
                setBoards(prev => ({ ...prev, [featurePath]: nextBoard }));
                onBoardUpdatedRef.current?.(featurePath, nextBoard);
            }
        }
    }, [machineId, revision]);

    // Synchronously overlay O(1) parsed local caches and optimistic created tasks on render 0 so
    // /projects renders cached boards immediately and stale selectedBoard props never erase optimistic tasks.
    const effectiveBoards = React.useMemo(() => {
        const base = isSameScope ? boards : {};
        const optimisticMap = isSameScope ? optimisticTasksByFeature : {};
        const statusMap = isSameScope ? optimisticStatusByFeature : {};
        let next: Record<string, ProjectBoardData> | null = null;
        if (selectedFeaturePath && selectedBoard && selectedBoard.snapshot.featurePath === selectedFeaturePath && !base[selectedFeaturePath]) {
            next = { ...base, [selectedFeaturePath]: selectedBoard };
        }
        if (machineId) {
            const paths = selectedFeaturePath && !featurePaths.includes(selectedFeaturePath)
                ? [...featurePaths, selectedFeaturePath]
                : featurePaths;
            for (const fp of paths) {
                if ((next ?? base)[fp]) continue;
                const cached = readProjectCache(projectCacheKey('board', machineId, fp), projectBoardSchema);
                if (cached?.value) {
                    if (!next) next = { ...base };
                    next[fp] = cached.value;
                }
            }
        }
        const optimisticEntries = Object.entries(optimisticMap);
        if (optimisticEntries.length > 0) {
            for (const [fp, entries] of optimisticEntries) {
                if (entries.length === 0) continue;
                const current = (next ?? base)[fp]
                    ?? (machineId ? readProjectCache(projectCacheKey('board', machineId, fp), projectBoardSchema)?.value : undefined)
                    ?? {
                        snapshot: {
                            featurePath: fp,
                            title: entries[0]?.featureTitle || fp.split('/').filter(Boolean).pop() || fp,
                            revision: `optimistic:${entries[entries.length - 1]!.epoch}`,
                            updatedAt: Date.now(),
                            tasks: [],
                            warnings: [],
                        },
                        sessions: {},
                    };
                let mergedTasks = current.snapshot.tasks;
                let changed = false;
                for (const { task } of entries) {
                    if (!mergedTasks.some(item => item.id === task.id)) {
                        if (!changed) mergedTasks = [...mergedTasks];
                        mergedTasks.push(task);
                        changed = true;
                    }
                }
                if (changed || !(next ?? base)[fp]) {
                    if (!next) next = { ...base };
                    next[fp] = {
                        ...current,
                        snapshot: {
                            ...current.snapshot,
                            tasks: mergedTasks,
                        },
                    };
                }
            }
        }
        const statusEntries = Object.entries(statusMap);
        if (statusEntries.length > 0) {
            for (const [fp, taskPatch] of statusEntries) {
                const current = (next ?? base)[fp];
                if (!current) continue;
                let changed = false;
                const patchedTasks = current.snapshot.tasks.map(item => {
                    const patch = taskPatch[item.id];
                    if (!patch || item.status === patch.status) return item;
                    changed = true;
                    return { ...item, status: patch.status };
                });
                if (changed) {
                    if (!next) next = { ...base };
                    next[fp] = {
                        ...current,
                        snapshot: {
                            ...current.snapshot,
                            tasks: patchedTasks,
                        },
                    };
                }
            }
        }
        return next ?? base;
    }, [scopeTuple, isSameScope, boards, optimisticTasksByFeature, optimisticStatusByFeature, selectedFeaturePath, selectedBoard, machineId, featureKey]);
    effectiveBoardsRef.current = effectiveBoards;

    const effectiveGlobalSessions = React.useMemo(() => {
        const base = isSameScope ? globalSessions : {};
        if (!machineId || globalExpandedPaths.length === 0) return base;
        let next: Record<string, GoalTaskSession[]> | null = null;
        for (const fp of globalExpandedPaths) {
            if (base[fp]) continue;
            const cached = readProjectCache(projectCacheKey('history', machineId, fp), projectHistorySchema);
            if (cached?.value?.sessions) {
                if (!next) next = { ...base };
                next[fp] = cached.value.sessions;
            }
        }
        return next ?? base;
    }, [scopeTuple, isSameScope, globalSessions, machineId, globalKey]);

    const allTaskTargets = React.useMemo(() => {
        const targets: Array<{ featurePath: string; taskId: string }> = [];
        const seen = new Set<string>();
        for (const target of expandedTaskTargets) {
            const key = taskHistoryKey(target.featurePath, target.taskId);
            if (seen.has(key)) continue;
            seen.add(key);
            targets.push(target);
        }
        if (autoLoadBoardTaskHistories) {
            let autoAddedTotal = 0;
            for (const fp of featurePaths) {
                if (autoAddedTotal >= MAX_AUTO_TASK_HISTORIES_TOTAL) break;
                const board = effectiveBoards[fp];
                if (!board) continue;
                const prioritized = [
                    ...board.snapshot.tasks.filter(task => task.status !== 'done'),
                    ...board.snapshot.tasks.filter(task => task.status === 'done'),
                ];
                let autoAddedForFeature = 0;
                for (const task of prioritized) {
                    if (autoAddedForFeature >= MAX_AUTO_TASK_HISTORIES_PER_FEATURE || autoAddedTotal >= MAX_AUTO_TASK_HISTORIES_TOTAL) break;
                    const key = taskHistoryKey(fp, task.id);
                    if (seen.has(key)) continue;
                    seen.add(key);
                    targets.push({ featurePath: fp, taskId: task.id });
                    autoAddedForFeature++;
                    autoAddedTotal++;
                }
            }
        }
        return targets;
    }, [expandedTaskTargets, autoLoadBoardTaskHistories, featureKey, effectiveBoards]);
    const taskTargetKey = JSON.stringify(allTaskTargets);

    // Fetch real historical task sessions via goalTaskHistory for selected tasks and bounded expanded-project boards.
    React.useEffect(() => {
        if (!machineId || allTaskTargets.length === 0) return;
        for (const target of allTaskTargets) {
            const key = taskHistoryKey(target.featurePath, target.taskId);
            if (!hydratedTaskCacheRef.current.has(key)) {
                hydratedTaskCacheRef.current.add(key);
                const cached = readProjectCache(projectCacheKey('history', machineId, target.featurePath, target.taskId), projectHistorySchema)?.value.sessions ?? [];
                if (cached.length > 0) {
                    setTaskHistories(prev => ({ ...prev, [key]: mergeSessionLists(prev[key] ?? [], cached) }));
                }
            }
            if (!offline) {
                void fetchTaskHistory(target.featurePath, target.taskId);
            }
        }
    }, [machineId, taskTargetKey, offline, revision, fetchTaskHistory]);

    const effectiveTaskHistories = React.useMemo(() => {
        const base = isSameScope ? taskHistories : {};
        if (!machineId || allTaskTargets.length === 0) return base;
        let next: Record<string, GoalTaskSession[]> | null = null;
        for (const target of allTaskTargets) {
            const key = taskHistoryKey(target.featurePath, target.taskId);
            if (base[key]) continue;
            const cached = readProjectCache(projectCacheKey('history', machineId, target.featurePath, target.taskId), projectHistorySchema);
            if (cached?.value?.sessions?.length) {
                if (!next) next = { ...base };
                next[key] = cached.value.sessions;
            }
        }
        return next ?? base;
    }, [scopeTuple, isSameScope, taskHistories, machineId, taskTargetKey]);

    const refreshAll = React.useCallback(async () => {
        const allBoardPaths = [...new Set([...featurePaths, ...(selectedFeaturePath ? [selectedFeaturePath] : [])])];
        await Promise.all([
            ...allBoardPaths.map(fp => fetchBoard(fp, true)),
            ...globalExpandedPaths.map(fp => fetchGlobal(fp, true)),
            ...allTaskTargets.map(t => fetchTaskHistory(t.featurePath, t.taskId, true)),
        ]);
    }, [featurePaths, selectedFeaturePath, globalExpandedPaths, allTaskTargets, fetchBoard, fetchGlobal, fetchTaskHistory]);

    return {
        boards: effectiveBoards,
        loadingFeatures: isSameScope ? loadingFeatures : {},
        errorsByFeature: isSameScope ? errorsByFeature : {},
        globalSessions: effectiveGlobalSessions,
        loadingGlobal: isSameScope ? loadingGlobal : {},
        globalFailed: isSameScope ? globalFailed : {},
        taskHistories: effectiveTaskHistories,
        loadingTasks: isSameScope ? loadingTasks : {},
        refreshFeature: (fp: string) => fetchBoard(fp, true),
        refreshGlobal: (fp: string) => fetchGlobal(fp, true),
        ensureTaskHistory: (fp: string, taskId: string) => fetchTaskHistory(fp, taskId, false),
        refreshAll,
        addLocalGlobalSession,
        addLocalTaskSession,
        addLocalTask,
        updateLocalTaskStatus,
    };
}
