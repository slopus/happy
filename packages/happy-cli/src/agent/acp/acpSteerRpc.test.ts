import { describe, expect, it, vi } from 'vitest';
import { createAcpSteerHandler } from './acpSteerRpc';

vi.mock('@/codex/codexImageInput', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/codex/codexImageInput')>();
  return {
    ...actual,
    materializeCodexImageItems: (attachments: unknown[]) =>
      attachments.map((_, index) => ({ type: 'localImage' as const, path: `/tmp/acp-steer-test-image-${index}.png` })),
  };
});

describe('ACP steer RPC', () => {
  it('deduplicates retries by clientMessageId and emits user envelopes on acceptance', async () => {
    let accept!: (result: { turnId: string }) => void;
    const steerTurn = vi.fn(() => new Promise<{ turnId: string }>((resolve) => { accept = resolve; }));
    const sendMessage = vi.fn();
    const handler = createAcpSteerHandler({ steerTurn, sendMessage });
    const request = { text: '106083', expectedTurnId: 'turn-1', clientMessageId: 'msg-1' };

    const first = handler(request);
    const retry = handler(request);
    expect(steerTurn).toHaveBeenCalledTimes(1);

    accept({ turnId: 'turn-1' });
    await expect(first).resolves.toEqual({ accepted: true, turnId: 'turn-1', clientMessageId: 'msg-1' });
    await expect(retry).resolves.toEqual({ accepted: true, turnId: 'turn-1', clientMessageId: 'msg-1' });
    expect(steerTurn).toHaveBeenCalledWith('106083', 'turn-1', [], 'msg-1');
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      id: 'acp-steer:msg-1',
      role: 'user',
      turn: 'turn-1',
      ev: { t: 'text', text: '106083' },
    }));
  });

  it('rejects before uploading images when assertCanSteer fails and allows retry later', async () => {
    let blocked = true;
    const assertCanSteer = vi.fn(() => {
      if (blocked) throw new Error('Cannot steer while waiting for a permission or question answer.');
    });
    const steerTurn = vi.fn().mockResolvedValue({ turnId: 'turn-1' });
    const uploadImageAttachment = vi.fn().mockResolvedValue({ ref: 'ref-1', name: 'img.png', size: 12, dims: null, motionPhoto: null });
    const sendMessage = vi.fn();
    const handler = createAcpSteerHandler({ assertCanSteer, steerTurn, sendMessage, uploadImageAttachment });

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
    const request = {
      text: 'after permission',
      expectedTurnId: 'turn-1',
      clientMessageId: 'msg-perm',
      images: [{ data: png, mimeType: 'image/png', name: 'shot.png' }],
    };

    await expect(handler(request)).rejects.toThrow('permission');
    expect(uploadImageAttachment).not.toHaveBeenCalled();
    expect(steerTurn).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();

    blocked = false;
    await expect(handler(request)).resolves.toEqual({ accepted: true, turnId: 'turn-1', clientMessageId: 'msg-perm' });
    expect(uploadImageAttachment).toHaveBeenCalledTimes(1);
    expect(steerTurn).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenNthCalledWith(1, expect.objectContaining({
      id: 'acp-steer:msg-perm:image:0',
      role: 'user',
      turn: 'turn-1',
      ev: expect.objectContaining({ t: 'file', ref: 'ref-1', kind: 'image', mimeType: 'image/png' }),
    }));
    expect(sendMessage).toHaveBeenNthCalledWith(2, expect.objectContaining({
      id: 'acp-steer:msg-perm',
      role: 'user',
      turn: 'turn-1',
      ev: { t: 'text', text: 'after permission' },
    }));
  });

  it('rejects reusing a clientMessageId with different content', async () => {
    const handler = createAcpSteerHandler({
      steerTurn: vi.fn().mockResolvedValue({ turnId: 'turn-1' }),
      sendMessage: vi.fn(),
    });
    await handler({ text: 'one', expectedTurnId: 'turn-1', clientMessageId: 'msg-dup' });
    await expect(handler({ text: 'two', expectedTurnId: 'turn-1', clientMessageId: 'msg-dup' }))
      .rejects.toThrow('cannot be reused');
  });
});
