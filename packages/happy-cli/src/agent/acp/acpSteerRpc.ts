import { createEnvelope, type SessionEnvelope } from '@slopus/happy-wire';
import { createHash, randomUUID } from 'node:crypto';
import type { ApiSessionClient } from '@/api/apiSession';
import { decodeCodexSteerImages, type CodexSteerRequest, type CodexSteerResponse } from '@/codex/codexSteerRpc';
import { materializeCodexImageItems } from '@/codex/codexImageInput';
import type { ImageAttachment } from '@/utils/MessageQueue2';

export type AcpSteerRequest = CodexSteerRequest;
export type AcpSteerResponse = CodexSteerResponse;

export function createAcpSteerHandler(options: {
  steerTurn: (
    text: string,
    expectedTurnId: string,
    images: readonly ImageAttachment[],
    clientMessageId: string,
  ) => Promise<{ turnId: string }>;
  assertCanSteer?: (expectedTurnId: string) => void;
  sendMessage: (envelope: SessionEnvelope) => void;
  uploadImageAttachment?: ApiSessionClient['uploadImageAttachment'];
}) {
  // Keep confirmed and in-flight requests idempotent across transport retries.
  const requests = new Map<string, { signature: string; promise: Promise<AcpSteerResponse> }>();
  return async (request: AcpSteerRequest): Promise<AcpSteerResponse> => {
    if (!request || typeof request.text !== 'string' || request.text.length > 1_000_000
      || typeof request.expectedTurnId !== 'string' || !request.expectedTurnId
      || typeof request.clientMessageId !== 'string' || !request.clientMessageId || request.clientMessageId.length > 256) {
      throw new Error('Invalid ACP steering request.');
    }
    const signature = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const existing = requests.get(request.clientMessageId);
    if (existing) {
      if (existing.signature !== signature) throw new Error('A steering message ID cannot be reused with different input.');
      return existing.promise;
    }
    const attachments = decodeCodexSteerImages(request.images);
    if (!request.text.trim() && !attachments.length) throw new Error('Steering input must not be empty.');
    options.assertCanSteer?.(request.expectedTurnId);

    const promise = (async (): Promise<AcpSteerResponse> => {
      const stagedImages = materializeCodexImageItems(attachments, randomUUID());
      if (stagedImages.length !== attachments.length) {
        throw new Error('Could not prepare every steering image. Your message remains queued.');
      }
      if (stagedImages.length > 0 && !options.uploadImageAttachment) {
        throw new Error('Steering image history upload is unavailable. Your message remains queued.');
      }
      // Upload before submitting so failed uploads cannot lose accepted visual context.
      const uploadedImages = [];
      for (const image of stagedImages) {
        uploadedImages.push(await options.uploadImageAttachment!(image.path));
      }
      options.assertCanSteer?.(request.expectedTurnId);
      const { turnId } = await options.steerTurn(request.text, request.expectedTurnId, attachments, request.clientMessageId);
      uploadedImages.forEach((image, index) => {
        options.sendMessage(createEnvelope('user', {
          t: 'file', ref: image.ref, name: image.name, size: image.size,
          mimeType: attachments[index].mimeType, kind: 'image', source: 'user', encrypted: true,
          ...(image.dims ? { image: { ...image.dims, thumbhash: '' } } : {}),
          ...(image.motionPhoto ? { motionPhoto: image.motionPhoto } : {}),
        }, { id: `acp-steer:${request.clientMessageId}:image:${index}`, turn: turnId }));
      });
      options.sendMessage(createEnvelope('user', { t: 'text', text: request.text || 'Attached image' }, {
        id: `acp-steer:${request.clientMessageId}`, turn: turnId,
      }));
      return { accepted: true, turnId, clientMessageId: request.clientMessageId };
    })();

    requests.set(request.clientMessageId, { signature, promise });
    try {
      const result = await promise;
      // Never evict a request still awaiting its authoritative result.
      if (requests.size > 256) {
        for (const [id, entry] of requests) {
          if (id !== request.clientMessageId) {
            void entry.promise.then(() => { if (requests.size > 256) requests.delete(id); }, () => {});
          }
        }
      }
      return result;
    } catch (error) {
      requests.delete(request.clientMessageId);
      throw error;
    }
  };
}
