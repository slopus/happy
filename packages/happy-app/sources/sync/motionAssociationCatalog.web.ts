import { z } from 'zod';
import { MotionAssociationCatalogRequestSchema, MotionMachineCapabilitySchema, MotionProjectListSchema, MotionProjectSchema, MotionWorkbenchErrorCodeSchema } from '@slopus/happy-wire';
import { accountRuntimeCurrent, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { apiSocket } from './apiSocket';
import { storage } from './storage';
import { MotionWorkbenchRpcError } from './motionWorkbench.web';

async function requestCatalog(machineId: string, input: z.input<typeof MotionAssociationCatalogRequestSchema>): Promise<unknown> {
    const request = MotionAssociationCatalogRequestSchema.parse(input);
    const account = getRuntimeAccountSelection();
    const machine = storage.getState().machines[machineId];
    const capability = MotionMachineCapabilitySchema.safeParse(machine?.metadata?.motionWorkbench);
    if (!accountRuntimeCurrent() || !machine?.active || !capability.success || machine.metadata?.motionAssociationCatalog !== 1
        || machine.daemonState?.status !== 'running' || machine.daemonState.startedAt !== capability.data.daemonStartedAt) {
        throw new MotionWorkbenchRpcError('UNAVAILABLE', '请连接已支持影片关联的执行机器。');
    }
    const generation = capability.data.daemonStartedAt;
    const current = () => {
        const now = storage.getState().machines[machineId];
        const cap = MotionMachineCapabilitySchema.safeParse(now?.metadata?.motionWorkbench);
        return accountRuntimeCurrent() && getRuntimeAccountSelection() === account && now?.active
            && cap.success && now.metadata?.motionAssociationCatalog === 1 && cap.data.daemonStartedAt === generation
            && now.daemonState?.status === 'running' && now.daemonState.startedAt === generation;
    };
    let response: unknown;
    try { response = await apiSocket.machineRPC(machineId, 'motion-association-catalog', request, { timeoutMs: 40_000 }); }
    catch { throw new MotionWorkbenchRpcError('UNAVAILABLE', current() ? '无法读取影片，请重试。' : '账号或执行机器已变化，请重新选择影片。'); }
    if (!current()) throw new MotionWorkbenchRpcError('UNAVAILABLE', '账号或执行机器已变化，请重新选择影片。');
    const envelope = z.discriminatedUnion('ok', [
        z.object({ ok: z.literal(true), value: z.unknown() }).strict(),
        z.object({ ok: z.literal(false), error: z.object({ code: MotionWorkbenchErrorCodeSchema, message: z.string().max(2048) }).strict() }).strict(),
    ]).safeParse(response);
    if (!envelope.success) throw new MotionWorkbenchRpcError('UNAVAILABLE', '执行机器返回了无效的影片信息。');
    if (!envelope.data.ok) throw new MotionWorkbenchRpcError(envelope.data.error.code, envelope.data.error.message);
    return envelope.data.value;
}

export async function loadMachineFilmAssociations(machineId: string, workspacePath: string) {
    return MotionProjectListSchema.parse(await requestCatalog(machineId, { action: 'list', workspacePath }));
}
export async function validateMachineFilmAssociation(machineId: string, workspacePath: string, projectPath: string) {
    return MotionProjectSchema.parse(await requestCatalog(machineId, { action: 'validate', workspacePath, projectPath }));
}
