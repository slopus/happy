import { beforeEach, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/sync/motionWorkbench.web', () => ({ motionWorkbenchRequest: rpc }));
import { verifyMotionProjectAccess } from './verifyMotionProjectAccess.web';

beforeEach(() => rpc.mockReset());

it('revalidates a known project without granting a new external directory', async () => {
    rpc.mockResolvedValue({ projectId: 'project', projectPath: '/authorized/film' });
    expect(await verifyMotionProjectAccess('session', '/authorized/film', 'project')).toBe('/authorized/film');
    expect(rpc).toHaveBeenCalledExactlyOnceWith('session', 'motionWorkbenchRegister', { projectPath: '/authorized/film' });
});

it('rejects a candidate whose verified identity has changed', async () => {
    rpc.mockResolvedValue({ projectId: 'replacement', projectPath: '/authorized/film' });
    await expect(verifyMotionProjectAccess('session', '/authorized/film', 'original')).rejects.toThrow('identity changed');
});
