import { motionWorkbenchRequest } from '@/sync/motionWorkbench.web';

/** Revalidate a previously granted project without creating a new grant. */
export async function verifyMotionProjectAccess(sessionId: string, projectPath: string): Promise<string> {
    const project = await motionWorkbenchRequest(sessionId, 'motionWorkbenchRegister', { projectPath });
    return project.projectPath;
}
