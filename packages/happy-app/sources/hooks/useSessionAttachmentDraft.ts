import type { AttachmentPreview } from '@/sync/attachmentTypes';
import type { SetStateAction } from 'react';
export type SessionAttachmentSelection = { images: AttachmentPreview[]; setImages: (update: SetStateAction<AttachmentPreview[]>) => void };
export function getSessionAttachmentDraft(_sessionId: string): AttachmentPreview[] { return []; }
export function clearSessionAttachmentDraft(_sessionId: string): void {}
export function transferSessionAttachmentDraft(_fromSessionId: string, _toSessionId: string): void {}
export function useSessionAttachmentDraft(_sessionId: string): SessionAttachmentSelection | undefined { return undefined; }
