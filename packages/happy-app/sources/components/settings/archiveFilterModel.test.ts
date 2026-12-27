import { describe, expect, it, vi } from 'vitest';
import type { Machine, Session } from '@/sync/storageTypes';

vi.mock('@/utils/sessionUtils', () => ({
    formatPathRelativeToHome: (projectPath: string, homeDir?: string) => homeDir && projectPath.startsWith(homeDir)
        ? `~${projectPath.slice(homeDir.length)}`
        : projectPath,
}));

import {
    ARCHIVE_FILTER_ALL,
    ARCHIVE_FILTER_NO_PROJECT,
    buildArchiveFilterFacets,
    filterArchivedSessions,
} from './archiveFilterModel';

function makeMachine(id: string, happyHomeDir = '/Users/jacky/.happy'): Machine {
    return {
        id,
        seq: 1,
        createdAt: 1,
        updatedAt: 1,
        active: true,
        activeAt: 1,
        metadata: {
            host: 'mac',
            platform: 'darwin',
            happyCliVersion: '1.0.0',
            happyHomeDir,
            homeDir: '/Users/jacky',
        },
        metadataVersion: 1,
        daemonState: null,
        daemonStateVersion: 1,
    };
}

function makeSession(id: string, path: string, happyHomeDir?: string): Session {
    return {
        id,
        seq: 1,
        createdAt: 1,
        updatedAt: 1,
        active: false,
        activeAt: 1,
        metadata: {
            path,
            host: 'mac',
            machineId: 'mac-1',
            homeDir: '/Users/jacky',
            ...(happyHomeDir ? { happyHomeDir } : {}),
        },
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 0,
        presence: 1,
    };
}

describe('archiveFilterModel scratch workspaces', () => {
    it('counts scratch sessions in noProjectCount and excludes them from project facets', () => {
        const machines = [makeMachine('mac-1', '/custom/paws-home')];
        const archived = [
            makeSession('repo-1', '/Users/jacky/happy'),
            makeSession('scratch-1', '/custom/paws-home/scratch/2026-12-27-aaaa1111'),
            makeSession('empty-1', ''),
        ];

        const facets = buildArchiveFilterFacets(archived, machines);
        expect(facets.projects.map((item) => item.value)).toEqual(['/Users/jacky/happy']);
        expect(facets.noProjectCount).toBe(2);

        expect(
            filterArchivedSessions(archived, { project: ARCHIVE_FILTER_NO_PROJECT, machine: ARCHIVE_FILTER_ALL }, machines)
                .map((item) => item.id),
        ).toEqual(['scratch-1', 'empty-1']);
    });
});
