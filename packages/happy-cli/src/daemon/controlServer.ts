/**
 * HTTP control server for daemon management
 * Provides endpoints for listing sessions, stopping sessions, and daemon shutdown
 */

import fastify, { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from 'fastify-type-provider-zod';
import { logger } from '@/ui/logger';
import { Metadata } from '@/api/types';
import { decodeBase64 } from '@/api/encryption';
import { TrackedSession, SessionEncryptionData } from './types';
import { receiptSchema, type SelectionReceipt } from './independentSelection';
import { CODEX_SPAWN_EFFORTS } from '@/codex/reasoningEffort';
import type { SpawnSessionOptions, SpawnSessionResult } from '@/modules/common/registerCommonHandlers';

import { independentTaskSchema, independentContextSchema, delegationContextSchema, type IndependentContext, type DelegationContext, type IndependentTask, type IndependentTaskResult } from './independentSessions';
import {
  DelegationRequestSchema,
  SessionTurnCompletedNotificationSchema,
  SessionTurnFailedNotificationSchema,
  type DelegationRequest,
  type DelegationResponse,
  type SessionTurnCompletedNotification,
  type SessionTurnFailedNotification,
} from '@slopus/happy-wire';
import type { createMotionContextControlHandler, createMotionActivityControlHandler } from '@/modules/motionWorkbench/contextTools';
import type { createProjectCanvasControlHandler } from './projectCanvasLocal';
import type { createSessionMailboxControlHandler } from './sessionMailbox/auth';
import type { createDelegationBatchControlHandler } from './delegation/batchAuth';
import type { createScheduledTaskMcpControlHandler } from './scheduledTasks/mcpControlHandler';
import type { createPrWatchControlHandler } from './prWatch';
import type { createWorkflowControlHandler } from './workflow/workflowService';
import { hasUntrustedProcessInjectionEnv, ScheduledRuntimeIpcSchema, type ScheduledRuntimeIpcPayload } from './scheduledTasks/attestation';

const codexEffortSchema = z.enum(CODEX_SPAWN_EFFORTS);

export function startDaemonControlServer({
  getChildren,
  launchIndependentSession,
  delegation,
  delegationBatch,
  sessionMailbox,
  projectCanvas,
  motionProjectContext,
  motionProjectActivity,
  scheduledTasksMcp,
  sessionAutoResume,
  prWatch,
  workflow,
  stopSession,
  spawnSession,
  requestShutdown,
  onHappySessionWebhook
}: {
  getChildren: () => TrackedSession[];
  launchIndependentSession?: (parentSessionId: string, task: IndependentTask, context?: IndependentContext) => Promise<IndependentTaskResult>;
  delegation?: (request: DelegationRequest, context?: DelegationContext) => Promise<DelegationResponse>;
  delegationBatch?: ReturnType<typeof createDelegationBatchControlHandler>;
  sessionMailbox?: ReturnType<typeof createSessionMailboxControlHandler>;
  projectCanvas?: ReturnType<typeof createProjectCanvasControlHandler>;
  motionProjectContext?: ReturnType<typeof createMotionContextControlHandler>;
  motionProjectActivity?: ReturnType<typeof createMotionActivityControlHandler>;
  scheduledTasksMcp?: ReturnType<typeof createScheduledTaskMcpControlHandler>;
  sessionAutoResume?: {
    authorize: (authorization: string | undefined) => boolean;
    resumeAntigravity?: (sessionId: string, expectedWorkerPid: number) => Promise<SpawnSessionResult>;
    recordFailureHint?: (payload: SessionTurnFailedNotification) => void;
    onTurnFailed: (payload: SessionTurnFailedNotification) => Promise<void> | void;
    onTurnCompleted: (payload: SessionTurnCompletedNotification) => Promise<void> | void;
  };
  prWatch?: ReturnType<typeof createPrWatchControlHandler>;
  workflow?: ReturnType<typeof createWorkflowControlHandler>;
  stopSession: (sessionId: string) => boolean;
  spawnSession: (options: SpawnSessionOptions) => Promise<SpawnSessionResult>;
  requestShutdown: () => void;
  onHappySessionWebhook: (
    sessionId: string,
    metadata: Metadata,
    encryption?: SessionEncryptionData,
    scheduledRuntime?: ScheduledRuntimeIpcPayload,
    independentSelection?: SelectionReceipt,
  ) => boolean | void;
}): Promise<{ port: number; stop: () => Promise<void> }> {
  return new Promise((resolve) => {
    const app = fastify({
      logger: false // We use our own logger
    });

    // Set up Zod type provider
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    const typed = app.withTypeProvider<ZodTypeProvider>();

    if (projectCanvas) app.post('/project-canvas', { bodyLimit: 2 * 1024 * 1024 }, async (request, reply) => {
      const { status, result } = await projectCanvas(request.headers.authorization, request.body);
      return reply.code(status).send(result);
    });

    if (motionProjectContext) app.post('/motion-project-context', { bodyLimit: 64 * 1024 }, async (request, reply) => {
      const { status, result } = await motionProjectContext(request.headers.authorization, request.body);
      return reply.code(status).send(result);
    });

    if (motionProjectActivity) app.post('/motion-project-activity', { bodyLimit: 16 * 1024 }, async (request, reply) => {
      const { status, result } = await motionProjectActivity(request.headers.authorization, request.body);
      return reply.code(status).send(result);
    });

    if (scheduledTasksMcp) app.post('/scheduled-tasks-mcp', { bodyLimit: 256 * 1024 }, async (request, reply) => {
      const { status, result } = await scheduledTasksMcp(request.headers.authorization, request.body);
      return reply.code(status).send(result);
    });

    if (sessionAutoResume) {
      if (sessionAutoResume.resumeAntigravity) {
        const resume = sessionAutoResume.resumeAntigravity;
        app.post('/resume-antigravity', { bodyLimit: 1024 }, async (request, reply) => {
          if (!sessionAutoResume.authorize(request.headers.authorization)) return reply.code(403).send({ error: 'Unauthorized' });
          const parsed = z.object({ sessionId: z.string().trim().min(1), expectedWorkerPid: z.number().int().positive() }).strict().safeParse(request.body);
          if (!parsed.success) return reply.code(400).send({ error: 'Invalid resume request' });
          return resume(parsed.data.sessionId, parsed.data.expectedWorkerPid);
        });
      }
      app.post('/session-turn-failed', { bodyLimit: 16 * 1024 }, async (request, reply) => {
        if (!sessionAutoResume.authorize(request.headers.authorization)) {
          return reply.code(403).send({ error: 'Unauthorized auto-resume notification' });
        }
        const parsed = SessionTurnFailedNotificationSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({ error: 'Invalid turn-failed notification payload' });
        }
        sessionAutoResume.recordFailureHint?.(parsed.data);
        void Promise.resolve(sessionAutoResume.onTurnFailed(parsed.data)).catch(error => {
          logger.debug('[CONTROL SERVER] Failed handling /session-turn-failed:', error);
        });
        return reply.code(200).send({ status: 'ok' });
      });

      app.post('/session-turn-completed', { bodyLimit: 8 * 1024 }, async (request, reply) => {
        if (!sessionAutoResume.authorize(request.headers.authorization)) {
          return reply.code(403).send({ error: 'Unauthorized auto-resume notification' });
        }
        const parsed = SessionTurnCompletedNotificationSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({ error: 'Invalid turn-completed notification payload' });
        }
        void Promise.resolve(sessionAutoResume.onTurnCompleted(parsed.data)).catch(error => {
          logger.debug('[CONTROL SERVER] Failed handling /session-turn-completed:', error);
        });
        return reply.code(200).send({ status: 'ok' });
      });
    }

    if (prWatch) {
      app.post('/pr-watch', { bodyLimit: 16 * 1024 }, async (request, reply) => {
        const { status, result } = await prWatch(request.headers.authorization, request.body);
        return reply.code(status).send(result);
      });
    }

    if (workflow) {
      app.post('/workflow-run', { bodyLimit: 384 * 1024 }, async (request, reply) => {
        const { status, result } = await workflow(request.headers.authorization, request.body);
        return reply.code(status).send(result);
      });
    }

    // Session reports itself after creation
    typed.post('/session-started', {
      schema: {
        body: z.object({
          sessionId: z.string().trim().min(1),
          metadata: z.object({ hostPid: z.number().int().positive().optional() }).passthrough(),
          encryption: z.object({
            encryptionKey: z.string(),
            encryptionVariant: z.enum(['legacy', 'dataKey']),
            seq: z.number(),
            metadataVersion: z.number(),
            agentStateVersion: z.number(),
          }).optional(),
          scheduledRuntime: ScheduledRuntimeIpcSchema.optional(),
          independentSelection: receiptSchema.optional(),
        }),
        response: {
          200: z.object({
            status: z.literal('ok')
          }),
          403: z.object({
            error: z.string()
          })
        }
      }
    }, async (request, reply) => {
      const { sessionId, metadata, encryption, scheduledRuntime } = request.body;

      logger.debug(`[CONTROL SERVER] Session started: ${sessionId}`);

      let encryptionData: SessionEncryptionData | undefined;
      if (encryption) {
        encryptionData = {
          encryptionKey: decodeBase64(encryption.encryptionKey),
          encryptionVariant: encryption.encryptionVariant,
          seq: encryption.seq,
          metadataVersion: encryption.metadataVersion,
          agentStateVersion: encryption.agentStateVersion,
        };
      }

      const accepted = onHappySessionWebhook(sessionId, metadata as Metadata, encryptionData, scheduledRuntime, request.body.independentSelection);
      if (accepted === false) {
        return reply.code(403).send({ error: 'session-started-rejected' });
      }

      return { status: 'ok' as const };
    });

    // Do not filter idle or initializing workers: either can write on its next input.
    typed.post('/artifact-worker-inventory', async () => ({
      protocol: 1,
      workers: getChildren().map(child => ({
        pid: child.pid,
        directory: child.happySessionMetadataFromLocalWebhook?.path,
        protocol: child.happySessionMetadataFromLocalWebhook?.capabilities?.artifactLeases,
        sessionId: child.happySessionId,
      })),
    }));

    // List all tracked sessions
    typed.post('/list', {
      schema: {
        response: {
          200: z.object({
            children: z.array(z.object({
              startedBy: z.string(),
              happySessionId: z.string(),
              pid: z.number()
            }))
          })
        }
      }
    }, async () => {
      const children = getChildren();
      logger.debug(`[CONTROL SERVER] Listing ${children.length} sessions`);
      return { 
        children: children
          .filter(child => child.happySessionId !== undefined)
          .map(child => ({
            startedBy: child.startedBy,
            happySessionId: child.happySessionId!,
            pid: child.pid
          }))
      }
    });

    // Stop specific session
    typed.post('/stop-session', {
      schema: {
        body: z.object({
          sessionId: z.string()
        }),
        response: {
          200: z.object({
            success: z.boolean()
          })
        }
      }
    }, async (request) => {
      const { sessionId } = request.body;

      logger.debug(`[CONTROL SERVER] Stop session request: ${sessionId}`);
      const success = stopSession(sessionId);
      return { success };
    });

    // Keep the original route for existing parents. New parents require the model-aware endpoint.
    for (const path of ['/independent-session', '/independent-session/v2']) {
      typed.post(path, {
        schema: { body: independentTaskSchema.extend({ parentSessionId: z.string().min(1), context: independentContextSchema.optional() }) }
      }, async (request) => {
        if (!launchIndependentSession) return { success: false, error: 'Independent sessions unavailable' };
        const { parentSessionId, context, ...task } = request.body;
        return launchIndependentSession(parentSessionId, task, context);
      });
    }

    // Spawn new session
    typed.post('/delegation', async (request, reply) => {
      if (!delegation) return reply.code(503).send({ success: false, error: 'Delegation is unavailable in this daemon' });
      const body = request.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply.code(400).send({ success: false, error: 'Invalid delegation request' });
      const { delegationContext, ...input } = body as Record<string, unknown>;
      const parsed = DelegationRequestSchema.safeParse(input);
      const context = delegationContextSchema.safeParse(delegationContext);
      if (!parsed.success || (delegationContext !== undefined && !context.success)) return reply.code(400).send({ success: false, error: 'Invalid delegation request' });
      return delegation(parsed.data, context.success ? context.data : undefined);
    });

    app.post('/delegation-batch', { bodyLimit: 512 * 1024 }, async (request, reply) => {
      if (!delegationBatch) return reply.code(503).send({ success: false, error: 'Delegation batches are unavailable in this daemon' });
      const { status, result } = await delegationBatch(request.headers.authorization, request.body);
      return reply.code(status).send(result);
    });

    app.post('/session-mail/list', { bodyLimit: 16 * 1024 }, async (request, reply) => {
      if (!sessionMailbox) return reply.code(503).send({ success: false, error: 'Session mailbox is unavailable in this daemon' });
      const { status, result } = await sessionMailbox.listLinkedSessions(request.headers.authorization, request.body);
      return reply.code(status).send(result);
    });

    app.post('/session-mail/send', { bodyLimit: 512 * 1024 }, async (request, reply) => {
      if (!sessionMailbox) return reply.code(503).send({ success: false, delivered: false, reason: 'delivery_failed', error: 'Session mailbox is unavailable in this daemon' });
      const { status, result } = await sessionMailbox.sendMessage(request.headers.authorization, request.body);
      return reply.code(status).send(result);
    });

    app.post('/session-mail/report-done', { bodyLimit: 512 * 1024 }, async (request, reply) => {
      if (!sessionMailbox) return reply.code(503).send({ success: false, delivered: false, reason: 'delivery_failed', error: 'Session mailbox is unavailable in this daemon' });
      const { status, result } = await sessionMailbox.reportTaskDone(request.headers.authorization, request.body);
      return reply.code(status).send(result);
    });

    app.post('/session-mail/report-milestone', { bodyLimit: 128 * 1024 }, async (request, reply) => {
      if (!sessionMailbox) return reply.code(503).send({ success: false, delivered: false, reason: 'delivery_failed', error: 'Session mailbox is unavailable in this daemon' });
      const { status, result } = await sessionMailbox.reportMilestone(request.headers.authorization, request.body);
      return reply.code(status).send(result);
    });

    app.post('/session-mail/keep-open', { bodyLimit: 16 * 1024 }, async (request, reply) => {
      if (!sessionMailbox) return reply.code(503).send({ success: false, error: 'Session mailbox is unavailable in this daemon' });
      const { status, result } = await sessionMailbox.setKeepOpen(request.headers.authorization, request.body);
      return reply.code(status).send(result);
    });

    app.post('/session-mail/activity', { bodyLimit: 16 * 1024 }, async (request, reply) => {
      if (!sessionMailbox) return reply.code(503).send({ success: false });
      const { status, result } = await sessionMailbox.recordActivity(request.headers.authorization, request.body);
      return reply.code(status).send(result);
    });

    typed.post('/spawn-session', {
      schema: {
        body: z.object({
          directory: z.string(),
          sessionId: z.string().optional(),
          agent: z.enum(['claude', 'codex', 'gemini', 'opencode', 'antigravity', 'openclaw']).optional(),
          model: z.string().min(1).optional(),
          effort: codexEffortSchema.optional(),
          environmentVariables: z.record(z.string(), z.string()).optional(),
          resumeClaudeSessionId: z.string().optional(),
          resumeCodexThreadId: z.string().optional(),
          codexSessionGrant: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
        }).superRefine((input, context) => {
          if ((input.model !== undefined || input.effort !== undefined) && input.agent !== 'codex') {
            context.addIssue({
              code: 'custom',
              message: 'model and effort are supported only for Codex sessions',
              path: ['agent'],
            });
          }
          if (hasUntrustedProcessInjectionEnv(input.environmentVariables)) {
            context.addIssue({
              code: 'custom',
              message: 'process-injection environment variables are not allowed',
              path: ['environmentVariables'],
            });
          }
        }),
        response: {
          200: z.object({
            success: z.boolean(),
            sessionId: z.string().optional(),
            approvedNewDirectoryCreation: z.boolean().optional()
          }),
          409: z.object({
            success: z.boolean(),
            requiresUserApproval: z.boolean().optional(),
            actionRequired: z.string().optional(),
            directory: z.string().optional()
          }),
          500: z.object({
            success: z.boolean(),
            error: z.string().optional()
          })
        }
      }
    }, async (request, reply) => {
      const { directory, sessionId, agent, environmentVariables, model, effort, resumeClaudeSessionId, resumeCodexThreadId, codexSessionGrant } = request.body;

      logger.debug(`[CONTROL SERVER] Spawn session request: dir=${directory}, sessionId=${sessionId || 'new'}, agent=${agent || 'default'}`);
      const result = await spawnSession({
        directory,
        sessionId,
        agent,
        environmentVariables,
        model,
        effort,
        resumeClaudeSessionId,
        resumeCodexThreadId,
        codexSessionGrant,
      });

      switch (result.type) {
        case 'success':
          // Check if sessionId exists, if not return error
          if (!result.sessionId) {
            reply.code(500);
            return {
              success: false,
              error: 'Failed to spawn session: no session ID returned'
            };
          }
          return {
            success: true,
            sessionId: result.sessionId,
            approvedNewDirectoryCreation: true
          };
        
        case 'requestToApproveDirectoryCreation':
          reply.code(409); // Conflict - user input needed
          return { 
            success: false,
            requiresUserApproval: true,
            actionRequired: 'CREATE_DIRECTORY',
            directory: result.directory
          };
        
        case 'error':
          reply.code(500);
          return { 
            success: false,
            error: result.errorMessage
          };
      }
    });

    // Stop daemon
    typed.post('/stop', {
      schema: {
        response: {
          200: z.object({
            status: z.string()
          })
        }
      }
    }, async () => {
      logger.debug('[CONTROL SERVER] Stop daemon request received');

      // Give time for response to arrive
      setTimeout(() => {
        logger.debug('[CONTROL SERVER] Triggering daemon shutdown');
        requestShutdown();
      }, 50);

      return { status: 'stopping' };
    });

    app.listen({ port: 0, host: '127.0.0.1' }, (err, address) => {
      if (err) {
        logger.debug('[CONTROL SERVER] Failed to start:', err);
        throw err;
      }

      const port = parseInt(address.split(':').pop()!);
      logger.debug(`[CONTROL SERVER] Started on port ${port}`);

      resolve({
        port,
        stop: async () => {
          logger.debug('[CONTROL SERVER] Stopping server');
          await app.close();
          logger.debug('[CONTROL SERVER] Server stopped');
        }
      });
    });
  });
}
