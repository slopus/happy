import { createHmac, timingSafeEqual } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

export const MotionProjectContextInputSchema = z.object({ projectPath: z.string().min(1).max(4096), bindingId: z.string().uuid().optional() }).strict();
export type MotionProjectContextInput = z.infer<typeof MotionProjectContextInputSchema>;
export const MotionProjectLocalRequestSchema = MotionProjectContextInputSchema.extend({ sessionId: z.string().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/) }).strict();
export type MotionProjectLocalRequest = z.infer<typeof MotionProjectLocalRequestSchema>;
export const motionContextToolError = (error: unknown): CallToolResult => ({ isError: true,
    content: [{ type: 'text', text: error instanceof Error ? error.message.slice(0, 1000) : 'The selected film context is unavailable' }] });
export const motionContextControlProof = (token: string) => createHmac('sha256', token).update('paws-motion-context-local-v1').digest('hex');
export function createMotionContextControlHandler(token: string, invoke: (request: MotionProjectLocalRequest) => Promise<CallToolResult>) {
    const expected = Buffer.from('PawsMotion ' + motionContextControlProof(token));
    return async (authorization: string | undefined, body: unknown) => {
        const received = Buffer.from(authorization ?? '');
        if (received.length !== expected.length || !timingSafeEqual(received, expected)) return { status: 401, result: motionContextToolError(new Error('Motion context authentication failed')) };
        try { return { status: 200, result: await invoke(MotionProjectLocalRequestSchema.parse(body)) }; }
        catch (error) { return { status: 200, result: motionContextToolError(error) }; }
    };
}
export function registerMotionProjectContextTool(server: McpServer, invoke: (input: MotionProjectContextInput) => Promise<CallToolResult>) {
    server.registerTool('motion_project_context', {
        title: 'Read Selected Film Context',
        description: 'Read the explicitly selected MotionHarness film on this Paws execution machine. Returns a fresh saved document/build, annotations and, when connected, the actual editor playback/selection with its observation time. Supply the projectPath and optional editor binding from the film reference in the user message. Closed editors have view=null; never infer that a saved document is a current screenshot. This tool does not grant another project, change files, open a browser, or stop work.',
        inputSchema: MotionProjectContextInputSchema.shape,
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    }, async input => {
        try { return await invoke(MotionProjectContextInputSchema.parse(input)); }
        catch (error) { return motionContextToolError(error); }
    });
}

export const MotionProjectActivitySchema = z.object({ sessionId: z.string().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/), busy: z.boolean(), workerPid: z.number().int().positive() }).strict();
export type MotionProjectActivity = z.infer<typeof MotionProjectActivitySchema>;
export function createMotionActivityControlHandler(token: string, invoke: (request: MotionProjectActivity) => Promise<{ updated: boolean; error?: string }>) {
    const expected = Buffer.from('PawsMotion ' + motionContextControlProof(token));
    return async (authorization: string | undefined, body: unknown) => {
        const received = Buffer.from(authorization ?? '');
        if (received.length !== expected.length || !timingSafeEqual(received, expected)) return { status: 401, result: { updated: false } };
        try { return { status: 200, result: await invoke(MotionProjectActivitySchema.parse(body)) }; }
        catch { return { status: 200, result: { updated: false, error: 'The film task owner could not be verified' } }; }
    };
}
