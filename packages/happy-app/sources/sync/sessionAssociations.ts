import type { PendingSessionAssociations } from '@/components/associations/types';
import type { GoalAssociationState } from '@slopus/happy-wire';
export async function readSessionGoalAssociation(_sessionId: string, _machineId: string, _path: string): Promise<GoalAssociationState> {
    throw new Error('请在 PC Web 管理会话关联。');
}
/** PC Web owns this manager; native first submissions continue with empty choices. */
export async function applyPendingSessionAssociations(_sessionId: string, input: { machineId: string; path: string; associations: PendingSessionAssociations }) {
    if (input.associations.goal || input.associations.films.length) throw new Error('请在 PC Web 管理会话关联。');
}
