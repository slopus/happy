import { motionWorkbenchRequest } from '@/sync/motionWorkbench.web';

/** Revalidate a previously granted project without creating a new grant. */
export async function verifyMotionProjectAccess(sessionId: string, projectPath: string, expectedProjectId?: string): Promise<string> {
    const project = await motionWorkbenchRequest(sessionId, 'motionWorkbenchRegister', { projectPath });
    if (expectedProjectId && project.projectId !== expectedProjectId) throw new Error('The project identity changed. Refresh the list.');
    return project.projectPath;
}
