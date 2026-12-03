/** Authenticated machine RPC, usable before a session exists. No editor or grants are created. */
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { MotionAssociationCatalogRequestSchema, type MotionWorkbenchResult } from '@slopus/happy-wire';
import type { RpcHandlerManager } from '@/api/rpc/RpcHandlerManager';
import { createMotionProjectCatalog } from './catalog';
import { resolveMotionProject } from './bridge';
import { MotionWorkbenchError } from './errors';

export function createMotionAssociationCatalog(catalogDirectory: string) {
    return async (input: unknown): Promise<MotionWorkbenchResult<unknown>> => {
        try {
            const request = MotionAssociationCatalogRequestSchema.parse(input);
            if (!isAbsolute(request.workspacePath) || (request.action === 'validate' && !isAbsolute(request.projectPath))) {
                throw new MotionWorkbenchError('INVALID_REQUEST', 'Choose an absolute project directory.');
            }
            const root = await realpath(request.workspacePath);
            const before = await lstat(root, { bigint: true });
            if (!before.isDirectory()) throw new MotionWorkbenchError('PROJECT_NOT_FOUND', 'The selected workspace is unavailable.');
            const catalog = createMotionProjectCatalog(root, resolveMotionProject, join(catalogDirectory, 'discovery'));
            const value = request.action === 'list' ? await catalog.list({ readOnly: true }) : await catalog.preview(request.projectPath);
            const afterRoot = await realpath(request.workspacePath), after = await lstat(afterRoot, { bigint: true });
            if (root !== afterRoot || before.dev !== after.dev || before.ino !== after.ino) {
                throw new MotionWorkbenchError('PROJECT_NOT_ALLOWED', 'The workspace changed. Reopen the film picker.');
            }
            return { ok: true, value };
        } catch (error) {
            if (error instanceof MotionWorkbenchError) return { ok: false, error: { code: error.code, message: error.message } };
            if (error instanceof z.ZodError) return { ok: false, error: { code: 'INVALID_REQUEST', message: 'Invalid film discovery request.' } };
            return { ok: false, error: { code: 'PROJECT_NOT_FOUND', message: 'The film directory could not be verified.' } };
        }
    };
}

export function registerMotionAssociationCatalog(manager: Pick<RpcHandlerManager, 'registerHandler'>, catalogDirectory: string) {
    manager.registerHandler('motion-association-catalog', createMotionAssociationCatalog(catalogDirectory));
}
