import { describe, expect, it } from 'vitest';
import { goalAssociationAncestors, goalAssociationAvailable, goalAssociationKey, replaceFilmAssociation, sameGoalAssociation } from './model';
import type { GoalAssociationSelection } from './types';

const project: GoalAssociationSelection = { kind: 'project', projectPath: '/goals/a', featurePath: '/goals/a', title: 'A', projectTitle: 'A' };
describe('association identities and visibility', () => {
    it('distinguishes equally named objects at every precise scope', () => {
        const feature = { ...project, kind: 'feature' as const, featurePath: '/goals/a/features/b' };
        const task = { ...feature, kind: 'task' as const, taskId: 'GFT-abcd1234' };
        expect(new Set([project, feature, task].map(goalAssociationKey)).size).toBe(3);
        expect(sameGoalAssociation(task, { ...task, title: 'Renamed' })).toBe(true);
        expect(goalAssociationAncestors({ ...task, featureTitle: 'B' })).toBe('A / B · GFT-abcd1234');
    });
    it('does not reintroduce archived or deleted ancestors through search', () => {
        const task = { ...project, kind: 'task' as const, featurePath: '/goals/a/features/b', taskId: 'GFT-abcd1234' };
        const preferences = [{ machineId: 'm', projectPath: '/goals/a', kind: 'project' as const, state: 'deleted' as const, favorite: false }];
        expect(goalAssociationAvailable(task, preferences)).toBe(false);
        expect(goalAssociationAvailable({ ...project, projectPath: '/goals/ab', featurePath: '/goals/ab' }, preferences)).toBe(true);
    });
    it('follows a globally stable task identity after a move but keeps legacy labels scoped', () => {
        const task = { ...project, kind: 'task' as const, taskId: 'GFT-abcd1234' };
        const moved = { ...task, projectPath: '/goals/other', featurePath: '/goals/other/features/moved' };
        expect(sameGoalAssociation(task, moved)).toBe(true);
        expect(sameGoalAssociation({ ...task, taskId: 'G01' }, { ...moved, taskId: 'G01' })).toBe(false);
    });
    it('replaces one reference without silently collapsing another film', () => {
        const first = { projectId: 'a', projectPath: '/films/a', title: 'A' }, second = { projectId: 'b', projectPath: '/films/b', title: 'B' };
        expect(() => replaceFilmAssociation([first, second], second, first.projectId)).toThrow('already associated');
        const replacement = { projectId: 'c', projectPath: '/films/c', title: 'C' };
        expect(replaceFilmAssociation([first, second], replacement, first.projectId)).toEqual([replacement, second]);
        expect(() => replaceFilmAssociation([second], replacement, first.projectId)).toThrow('changed');
    });
});
