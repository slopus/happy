import type { SessionRowData } from '@/sync/storage';
import type { Machine } from '@/sync/storageTypes';
import { formatPathRelativeToHome } from '@/utils/sessionUtils';
import { sortSessionsForList } from '@/utils/sessionPinning';
import { compareSessionOrder } from './sessionOrdering';
import { getSessionActivityTime } from '@/utils/sessionActivity';
import { SCRATCH_WORKSPACE_SENTINEL, isScratchSessionPath } from '@/utils/scratchWorkspace';

export interface SessionNavigationProjectGroup {
    displayPath: string;
    isScratch?: boolean;
    key: string;
    path: string;
    sessions: SessionRowData[];
}

export interface SessionNavigationMachineGroup {
    machineId: string;
    machineName: string;
    projects: SessionNavigationProjectGroup[];
}

export interface SessionNavigationTimeGroup {
    dayOffset: number;
    key: string;
    sessions: SessionRowData[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function getLocalDayIndex(timestamp: number): number {
    const date = new Date(timestamp);
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

export function buildSessionNavigationTimeGroups(
    sessions: SessionRowData[],
    now: number = Date.now(),
): SessionNavigationTimeGroup[] {
    const currentDay = getLocalDayIndex(now);
    const grouped = new Map<number, SessionRowData[]>();

    for (const session of [...sessions].sort(compareSessionOrder)) {
        const day = getLocalDayIndex(getSessionActivityTime(session));
        const group = grouped.get(day) ?? [];
        group.push(session);
        grouped.set(day, group);
    }

    return Array.from(grouped.entries())
        .sort(([a], [b]) => b - a)
        .map(([day, groupedSessions]) => ({
            dayOffset: Math.max(0, currentDay - day),
            key: String(day),
            sessions: groupedSessions,
        }));
}

export function getSessionNavigationProjectKey(machineId: string, projectPath: string): string {
    return `${encodeURIComponent(machineId)}--${encodeURIComponent(projectPath)}`;
}

export function buildSessionNavigationGroups({
    machines,
    noProjectLabel = 'No project',
    pinnedOrder,
    sessions,
    unknownLabel,
}: {
    machines: Machine[];
    noProjectLabel?: string;
    pinnedOrder: string[];
    sessions: SessionRowData[];
    unknownLabel: string;
}): SessionNavigationMachineGroup[] {
    const machinesById = new Map(machines.map((machine) => [machine.id, machine]));
    const machineGroups = new Map<string, {
        machineId: string;
        machineName: string;
        projects: Map<string, SessionNavigationProjectGroup>;
    }>();

    for (const session of sessions) {
        const machineId = session.machineId || unknownLabel;
        const machine = machineId === unknownLabel ? null : machinesById.get(machineId);
        const machineName = machine?.metadata?.displayName
            || machine?.metadata?.host
            || (machineId === unknownLabel ? `<${unknownLabel}>` : machineId);
        let machineGroup = machineGroups.get(machineId);

        if (!machineGroup) {
            machineGroup = { machineId, machineName, projects: new Map() };
            machineGroups.set(machineId, machineGroup);
        }

        const rawPath = session.path || '';
        const homeDir = session.homeDir ?? machine?.metadata?.homeDir ?? undefined;
        const happyHomeDir = session.happyHomeDir ?? machine?.metadata?.happyHomeDir ?? undefined;
        const isScratch = isScratchSessionPath(rawPath, { happyHomeDir, homeDir });
        const projectPath = isScratch ? SCRATCH_WORKSPACE_SENTINEL : rawPath;
        let projectGroup = machineGroup.projects.get(projectPath);
        if (!projectGroup) {
            projectGroup = {
                displayPath: isScratch ? noProjectLabel : formatPathRelativeToHome(projectPath, homeDir),
                ...(isScratch ? { isScratch: true } : {}),
                key: getSessionNavigationProjectKey(machineId, projectPath),
                path: projectPath,
                sessions: [],
            };
            machineGroup.projects.set(projectPath, projectGroup);
        }
        projectGroup.sessions.push(session);
    }

    return Array.from(machineGroups.values())
        .map((machineGroup) => ({
            machineId: machineGroup.machineId,
            machineName: machineGroup.machineName,
            projects: Array.from(machineGroup.projects.values())
                .map((project) => ({
                    ...project,
                    sessions: sortSessionsForList(project.sessions, pinnedOrder),
                }))
                .sort((a, b) => {
                    if (Boolean(a.isScratch) !== Boolean(b.isScratch)) {
                        return a.isScratch ? -1 : 1;
                    }
                    return a.displayPath.localeCompare(b.displayPath);
                }),
        }))
        .sort((a, b) => a.machineName.localeCompare(b.machineName));
}
