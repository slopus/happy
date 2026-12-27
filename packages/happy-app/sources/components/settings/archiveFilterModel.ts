import type { Machine, Session } from '@/sync/storageTypes';
import { isMachineOnline } from '@/utils/machineUtils';
import { formatPathRelativeToHome } from '@/utils/sessionUtils';
import { isScratchSessionPath } from '@/utils/scratchWorkspace';

export const ARCHIVE_FILTER_ALL = '__all__';
export const ARCHIVE_FILTER_NO_PROJECT = '__none__';

export interface ArchiveProjectFacet {
    readonly value: string;
    readonly name: string;
    readonly monogram: string;
    readonly displayPath: string;
    readonly count: number;
}

export interface ArchiveMachineFacet {
    readonly value: string;
    readonly name: string;
    readonly online: boolean;
    readonly count: number;
}

export interface ArchiveFilterCriteria {
    readonly project: string;
    readonly machine: string;
}

export function extractArchiveProjectName(rawPath: string): { name: string; monogram: string } {
    const normalized = rawPath.replace(/[\\/]+$/, '');
    const segments = normalized.split(/[\\/]/).filter(Boolean);
    const name = segments[segments.length - 1] || normalized || rawPath;
    const words = name.split(/[-_.\s]+/).filter(Boolean);
    const monogram = words.length >= 2
        ? `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase()
        : name.slice(0, 2).toUpperCase();
    return { name, monogram: monogram || 'PR' };
}

export function buildArchiveFilterFacets(
    archivedSessions: readonly Session[],
    machines: readonly Machine[],
): {
    readonly projects: ArchiveProjectFacet[];
    readonly noProjectCount: number;
    readonly machines: ArchiveMachineFacet[];
} {
    const projectMap = new Map<string, ArchiveProjectFacet>();
    let noProjectCount = 0;
    const machineCountMap = new Map<string, number>();

    const machinesById = new Map(machines.map((machine) => [machine.id, machine]));

    for (const session of archivedSessions) {
        const rawPath = session.metadata?.path?.trim() ?? '';
        const machine = session.metadata?.machineId ? machinesById.get(session.metadata.machineId) : undefined;
        const isScratch = isScratchSessionPath(rawPath, {
            happyHomeDir: session.metadata?.happyHomeDir ?? machine?.metadata?.happyHomeDir,
            homeDir: session.metadata?.homeDir ?? machine?.metadata?.homeDir,
        });
        if (!rawPath || isScratch) {
            noProjectCount += 1;
        } else {
            const existing = projectMap.get(rawPath);
            if (existing) {
                projectMap.set(rawPath, { ...existing, count: existing.count + 1 });
            } else {
                const { name, monogram } = extractArchiveProjectName(rawPath);
                projectMap.set(rawPath, {
                    value: rawPath,
                    name,
                    monogram,
                    displayPath: formatPathRelativeToHome(rawPath, session.metadata?.homeDir ?? undefined),
                    count: 1,
                });
            }
        }

        const machineId = session.metadata?.machineId?.trim();
        if (machineId) {
            machineCountMap.set(machineId, (machineCountMap.get(machineId) ?? 0) + 1);
        }
    }

    const machineIds = new Set<string>([...machines.map((m) => m.id), ...machineCountMap.keys()]);

    const machineFacets: ArchiveMachineFacet[] = Array.from(machineIds)
        .map((id) => {
            const machine = machinesById.get(id);
            return {
                value: id,
                name: machine?.metadata?.displayName || machine?.metadata?.host || id,
                online: machine ? isMachineOnline(machine) : false,
                count: machineCountMap.get(id) ?? 0,
            };
        })
        .sort((left, right) => {
            if (right.count !== left.count) return right.count - left.count;
            if (left.online !== right.online) return left.online ? -1 : 1;
            return left.name.localeCompare(right.name);
        });

    const projectFacets = Array.from(projectMap.values()).sort((left, right) => {
        if (right.count !== left.count) return right.count - left.count;
        return left.name.localeCompare(right.name);
    });

    return {
        projects: projectFacets,
        noProjectCount,
        machines: machineFacets,
    };
}

export function filterArchivedSessions(
    archivedSessions: readonly Session[],
    criteria: ArchiveFilterCriteria,
    machines?: readonly Machine[],
): Session[] {
    const machinesById = machines ? new Map(machines.map((machine) => [machine.id, machine])) : null;
    return archivedSessions.filter((session) => {
        if (criteria.machine !== ARCHIVE_FILTER_ALL) {
            const machineId = session.metadata?.machineId?.trim() ?? '';
            if (machineId !== criteria.machine) return false;
        }

        if (criteria.project !== ARCHIVE_FILTER_ALL) {
            const rawPath = session.metadata?.path?.trim() ?? '';
            const machine = session.metadata?.machineId ? machinesById?.get(session.metadata.machineId) : undefined;
            const isScratch = isScratchSessionPath(rawPath, {
                happyHomeDir: session.metadata?.happyHomeDir ?? machine?.metadata?.happyHomeDir,
                homeDir: session.metadata?.homeDir ?? machine?.metadata?.homeDir,
            });
            if (criteria.project === ARCHIVE_FILTER_NO_PROJECT) {
                if (rawPath.length > 0 && !isScratch) return false;
            } else if (rawPath !== criteria.project) {
                return false;
            }
        }

        return true;
    });
}
