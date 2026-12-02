import { expect, it, vi } from 'vitest';
import { createMotionContextControlHandler, motionContextControlProof, registerMotionProjectContextTool, MotionProjectLocalRequestSchema } from './contextTools';

it('authenticates local context reads before forwarding a session or project path', async () => {
 const invoke = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'fresh context' }] }));
 const handler = createMotionContextControlHandler('synthetic-account-token', invoke);
 const request = { sessionId: 'owned-session', projectPath: '/work/film' };
 expect((await handler(undefined, request)).status).toBe(401);
 expect(invoke).not.toHaveBeenCalled();
 const authorization = 'PawsMotion ' + motionContextControlProof('synthetic-account-token');
 expect(await handler(authorization, request)).toMatchObject({ status: 200, result: { content: [{ text: 'fresh context' }] } });
 expect(invoke).toHaveBeenCalledExactlyOnceWith(request);
 expect(MotionProjectLocalRequestSchema.safeParse({ ...request, sessionId: '../other' }).success).toBe(false);
 expect(MotionProjectLocalRequestSchema.safeParse({ ...request, action: 'stop' }).success).toBe(false);
});
it('advertises an actual read-only tool and preserves an explicit editor binding', async () => {
 const registrations = new Map<string, any>();
 const server = { registerTool: (name: string, options: unknown, call: unknown) => registrations.set(name, { options, call }) };
 const invoke = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'context result' }] }));
 registerMotionProjectContextTool(server as any, invoke);
 const tool = registrations.get('motion_project_context');
 expect(tool.options.annotations.readOnlyHint).toBe(true);
 const request = { projectPath: '/work/film', bindingId: '00000000-0000-4000-8000-000000000001' };
 expect(await tool.call(request)).toEqual({ content: [{ type: 'text', text: 'context result' }] });
 expect(invoke).toHaveBeenCalledExactlyOnceWith(request);
});
