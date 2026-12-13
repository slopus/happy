import { readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
    DelegationBatchJudgeSpecSchema,
    DelegationBatchMemberStatusSchema,
    DelegationBatchModeSchema,
    DelegationBatchStatusSchema,
    DelegatedTaskResultSchema,
    DelegatedTaskStatusSchema,
    DelegatedTaskWorkspaceSchema,
    DelegationAgentSchema,
    FrozenBatchArtifactSummarySchema,
    type DelegationBatchJudgeSpec,
    type DelegationBatchMemberStatus,
    type DelegationBatchMode,
    type DelegationBatchStatus,
    type DelegatedTaskResult,
    type DelegatedTaskStatus,
    type DelegatedTaskWorkspace,
    type DelegationAgent,
    type FrozenBatchArtifactSummary,
} from '@slopus/happy-wire';
import { ensureDelegationDirectory, readDelegationJson, writeDelegationJson } from './store';
import { logger } from '@/ui/logger';

export interface StoredBatchMember {
    slotId: string;
    anonymousLabel: string;
    taskId: string;
    version: number;
    childSessionId?: string;
    roleId?: string;
    roleName: string;
    agent: DelegationAgent;
    model?: string;
    effort?: string;
    label?: string;
    focus?: string;
    status: DelegationBatchMemberStatus;
    startedAt: number;
    updatedAt: number;
    finishedAt?: number;
    result?: DelegatedTaskResult;
    sealedResult?: DelegatedTaskResult;
    lateResult?: DelegatedTaskResult;
    resultSha256?: string;
    includedInSeal: boolean;
    arrivedAfterSeal?: boolean;
    cancelRequested?: boolean;
    error?: string;
    workspace?: DelegatedTaskWorkspace;
    workspaceCleaned?: boolean;
}

export interface StoredBatchJudge {
    taskId: string;
    version: number;
    childSessionId?: string;
    roleId?: string;
    roleName: string;
    agent: DelegationAgent;
    model?: string;
    effort?: string;
    status: DelegatedTaskStatus;
    sealedRevision: number;
    startedAt: number;
    updatedAt: number;
    finishedAt?: number;
    judgeDeadlineAt?: number;
    result?: DelegatedTaskResult;
    error?: string;
    workspace?: DelegatedTaskWorkspace;
    workspaceCleaned?: boolean;
}

export interface StoredBatchProvisioningWorkspace {
    slotId: string;
    requestId: string;
    workspace: DelegatedTaskWorkspace;
}

export interface StoredBatchProvisioningSlot {
    slotId: string;
    requestId: string;
}

export interface StoredBatchProvisioning {
    schemaVersion?: 1 | 2;
    batchId: string;
    parentSessionId: string;
    requestId: string;
    inputHash: string;
    createdAt: number;
    taskDispatchStarted?: boolean;
    expectedSlots?: StoredBatchProvisioningSlot[];
    workspaces: StoredBatchProvisioningWorkspace[];
    tasks: Array<{ taskId: string; slotId: string; requestId: string; childSessionId?: string }>;
}

export interface StoredDelegationBatch {
    schemaVersion?: 1 | 2;
    id: string;
    parentSessionId: string;
    parentDirectory: string;
    requestId: string;
    inputHash: string;
    title: string;
    mode: DelegationBatchMode;
    status: DelegationBatchStatus;
    round: number;
    artifact: FrozenBatchArtifactSummary;
    artifactBundleDir: string;
    deadlineAt: number;
    minCompleted: number;
    sealedAt?: number;
    sealedRevision: number;
    createdAt: number;
    updatedAt: number;
    finishedAt?: number;
    cancelRequested?: boolean;
    error?: string;
    judgeSpec: DelegationBatchJudgeSpec;
    members: StoredBatchMember[];
    judge?: StoredBatchJudge;
    summaryDeliveredRevision?: number;
}

const safeId = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const storedMemberSchema = z.object({
    slotId: z.string().regex(/^reviewer-[A-E]$/),
    anonymousLabel: z.string().min(1).max(40),
    taskId: z.string().regex(safeId),
    version: z.number().int().positive(),
    childSessionId: z.string().regex(safeId).optional(),
    roleId: z.string().regex(safeId).optional(),
    roleName: z.string().min(1).max(100),
    agent: DelegationAgentSchema,
    model: z.string().min(1).max(256).optional(),
    effort: z.string().min(1).max(100).optional(),
    label: z.string().min(1).max(100).optional(),
    focus: z.string().min(1).max(4_000).optional(),
    status: DelegationBatchMemberStatusSchema,
    startedAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    finishedAt: z.number().int().nonnegative().optional(),
    result: DelegatedTaskResultSchema.optional(),
    sealedResult: DelegatedTaskResultSchema.optional(),
    lateResult: DelegatedTaskResultSchema.optional(),
    resultSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    includedInSeal: z.boolean(),
    arrivedAfterSeal: z.boolean().optional(),
    cancelRequested: z.boolean().optional(),
    error: z.string().max(4_000).optional(),
    workspace: DelegatedTaskWorkspaceSchema.optional(),
    workspaceCleaned: z.boolean().optional(),
});

const storedJudgeSchema = z.object({
    taskId: z.string().regex(safeId),
    version: z.number().int().positive(),
    childSessionId: z.string().regex(safeId).optional(),
    roleId: z.string().regex(safeId).optional(),
    roleName: z.string().min(1).max(100),
    agent: DelegationAgentSchema,
    model: z.string().min(1).max(256).optional(),
    effort: z.string().min(1).max(100).optional(),
    status: DelegatedTaskStatusSchema,
    sealedRevision: z.number().int().positive(),
    startedAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    finishedAt: z.number().int().nonnegative().optional(),
    judgeDeadlineAt: z.number().int().nonnegative().optional(),
    result: DelegatedTaskResultSchema.optional(),
    error: z.string().max(4_000).optional(),
    workspace: DelegatedTaskWorkspaceSchema.optional(),
    workspaceCleaned: z.boolean().optional(),
});

const storedProvisioningWorkspaceEntrySchema = z.object({
    slotId: z.string().min(1).max(40),
    requestId: z.string().regex(safeId),
    workspace: DelegatedTaskWorkspaceSchema,
});

const storedProvisioningSchema = z.object({
    schemaVersion: z.union([z.literal(1), z.literal(2)]).optional(),
    batchId: z.string().regex(/^[a-f0-9-]{36}$/),
    parentSessionId: z.string().regex(safeId),
    requestId: z.string().regex(safeId),
    inputHash: z.string().regex(/^[a-f0-9]{64}$/),
    createdAt: z.number().int().nonnegative(),
    taskDispatchStarted: z.boolean().optional(),
    expectedSlots: z.array(z.object({
        slotId: z.string().min(1).max(40),
        requestId: z.string().regex(safeId),
    })).max(10).optional(),
    workspaces: z.array(z.union([storedProvisioningWorkspaceEntrySchema, DelegatedTaskWorkspaceSchema])).max(10),
    tasks: z.array(z.object({
        taskId: z.string().regex(safeId),
        slotId: z.string().min(1).max(40),
        requestId: z.string().regex(safeId),
        childSessionId: z.string().regex(safeId).optional(),
    })).max(10),
}).transform((raw): StoredBatchProvisioning => {
    let migratedLegacyWorkspace = false;
    const workspaces: StoredBatchProvisioningWorkspace[] = raw.workspaces.map((entry, idx) => {
        if ('workspace' in entry) return entry;
        migratedLegacyWorkspace = true;
        return {
            slotId: `legacy-unknown-${idx}`,
            requestId: `legacy-unknown-${idx}`,
            workspace: entry,
        };
    });
    return {
        ...raw,
        schemaVersion: raw.schemaVersion ?? (migratedLegacyWorkspace ? 1 : 2),
        // Conservatively treat any legacy record omitting `taskDispatchStarted` (or migrated bare workspaces)
        // as potentially having dispatched tasks so unreadable-task recovery always fails closed.
        taskDispatchStarted: migratedLegacyWorkspace ? true : (raw.taskDispatchStarted ?? true),
        workspaces,
    };
});

const storedBatchSchema = z.object({
    schemaVersion: z.union([z.literal(1), z.literal(2)]).optional(),
    id: z.string().regex(/^[a-f0-9-]{36}$/),
    parentSessionId: z.string().regex(safeId),
    parentDirectory: z.string().min(1).max(4096),
    requestId: z.string().regex(safeId),
    inputHash: z.string().regex(/^[a-f0-9]{64}$/),
    title: z.string().min(1).max(200),
    mode: DelegationBatchModeSchema,
    status: DelegationBatchStatusSchema,
    round: z.number().int().positive(),
    artifact: FrozenBatchArtifactSummarySchema,
    artifactBundleDir: z.string().min(1).max(4096),
    deadlineAt: z.number().int().nonnegative(),
    minCompleted: z.number().int().min(1).max(5),
    sealedAt: z.number().int().nonnegative().optional(),
    sealedRevision: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    finishedAt: z.number().int().nonnegative().optional(),
    cancelRequested: z.boolean().optional(),
    error: z.string().max(4_000).optional(),
    judgeSpec: DelegationBatchJudgeSpecSchema,
    members: z.array(storedMemberSchema).min(2).max(5),
    judge: storedJudgeSchema.optional(),
    summaryDeliveredRevision: z.number().int().nonnegative().optional(),
});

const BATCH_RECORD_MAX_BYTES = 32 * 1024 * 1024;

export function createDelegationBatchStore(directory: string) {
    ensureDelegationDirectory(directory);
    const batchesDirectory = join(directory, 'batches');
    const artifactsDirectory = join(batchesDirectory, 'artifacts');
    ensureDelegationDirectory(batchesDirectory);
    ensureDelegationDirectory(artifactsDirectory);

    return {
        batchesDirectory,
        artifactsDirectory,
        loadBatches(): StoredDelegationBatch[] {
            const names = readdirSync(batchesDirectory).filter(name => /^batch-[a-f0-9-]{36}\.json$/.test(name));
            return names.flatMap(name => {
                try {
                    const batch = readDelegationJson<StoredDelegationBatch>(batchesDirectory, name, BATCH_RECORD_MAX_BYTES);
                    if (!batch || name !== `batch-${batch.id}.json`) throw new Error('Invalid batch filename');
                    storedBatchSchema.parse(batch);
                    return [batch];
                } catch (error) {
                    logger.warn('[DELEGATION BATCH] Skipping unreadable batch record', {
                        file: name,
                        error: error instanceof Error ? error.message : String(error),
                    });
                    return [];
                }
            });
        },
        saveBatch(batch: StoredDelegationBatch): void {
            const stamped: StoredDelegationBatch = { ...batch, schemaVersion: 2 };
            storedBatchSchema.parse(stamped);
            writeDelegationJson(batchesDirectory, `batch-${stamped.id}.json`, stamped);
        },
        loadProvisionings(): StoredBatchProvisioning[] {
            const names = readdirSync(batchesDirectory).filter(name => /^provisioning-[a-f0-9-]{36}\.json$/.test(name));
            return names.flatMap(name => {
                try {
                    const raw = readDelegationJson<unknown>(batchesDirectory, name, 4 * 1024 * 1024);
                    if (!raw || typeof raw !== 'object' || (raw as { batchId?: unknown }).batchId !== name.slice('provisioning-'.length, -'.json'.length)) {
                        throw new Error('Invalid provisioning filename');
                    }
                    const record = storedProvisioningSchema.parse(raw);
                    return [record];
                } catch (error) {
                    logger.warn('[DELEGATION BATCH] Skipping unreadable provisioning record', {
                        file: name,
                        error: error instanceof Error ? error.message : String(error),
                    });
                    return [];
                }
            });
        },
        saveProvisioning(record: StoredBatchProvisioning): void {
            const stamped: StoredBatchProvisioning = { ...record, schemaVersion: 2 };
            storedProvisioningSchema.parse(stamped);
            writeDelegationJson(batchesDirectory, `provisioning-${stamped.batchId}.json`, stamped);
        },
        deleteProvisioning(batchId: string): void {
            if (!/^[a-f0-9-]{36}$/.test(batchId)) return;
            try {
                unlinkSync(join(batchesDirectory, `provisioning-${batchId}.json`));
            } catch (error) {
                if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
            }
        },
    };
}
