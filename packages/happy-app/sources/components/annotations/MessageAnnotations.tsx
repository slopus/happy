// Native retains its existing text-selection interaction. DOM annotation UI is Web-only.
import type { FileReference } from '../fileWorkspace/context';
import type { ReactNode } from 'react';
import { EMPTY_ANNOTATIONS, type MessageAnnotation } from './annotationDraft';
import type { AnnotationReview } from './annotationMessage';
export type AnnotationSourceProps = { sessionId?: string; messageId: string; enabled: boolean; children: ReactNode };
export type FileAnnotationSourceProps = { sessionId?: string; file: FileReference | null; children: ReactNode };
export function AnnotatableFile({ children }: FileAnnotationSourceProps) { return <>{children}</>; }
export type AnnotationComposerProps = {
    sessionId: string;
    onMoveAnnotationsToSideChat?: (ids: string[]) => void;
    transferDirection?: 'to-sidechat' | 'to-main';
    dragDisabled?: boolean;
    /** Freeze edit/remove actions while a first-turn draft snapshot is materializing (V2R1-P1-1). */
    readOnly?: boolean;
};
export function AnnotatableMessage({ children }: AnnotationSourceProps) { return <>{children}</>; }
export function AnnotationComposer(_props: AnnotationComposerProps) { return null; }
export function useMessageAnnotations(_sessionId: string) { return EMPTY_ANNOTATIONS; }
export function prepareAnnotatedMessage(_sessionId: string, text: string, _numberById?: ReadonlyMap<string, number>) { return { text, contextPrefix: '', userText: text, displayText: text, annotations: EMPTY_ANNOTATIONS, annotationReview: undefined as AnnotationReview | undefined, commit: () => {} }; }

export function restoreAnnotatedMessage(_sessionId: string, _annotations: readonly MessageAnnotation[]) {}

export function transferMessageAnnotations(_fromSessionId: string, _toSessionId: string, _ids: readonly string[]): readonly MessageAnnotation[] {
    return EMPTY_ANNOTATIONS;
}

export async function transferMessageAnnotationsAtomic(_fromSessionId: string, _toSessionId: string, _ids: readonly string[], _options?: { beforeWrite?: () => boolean }): Promise<readonly MessageAnnotation[]> {
    return EMPTY_ANNOTATIONS;
}

export function formatAnnotatedMessageFromSnapshot(_sessionId: string, text: string, _snapshot: readonly MessageAnnotation[], _numberById?: ReadonlyMap<string, number>) {
    return { text, contextPrefix: '', userText: text, displayText: text, annotations: EMPTY_ANNOTATIONS, annotationReview: undefined as AnnotationReview | undefined, commit: () => {} };
}

export function getMessageAnnotationsSnapshot(_sessionId: string): readonly MessageAnnotation[] {
    return EMPTY_ANNOTATIONS;
}

export function FileAnnotationControls(_props: { sessionId: string; enabled: boolean }) { return null; }
export function FileAnnotationHint(_props: { sessionId: string }) { return null; }
export function FileAnnotationPanel(_props: { sessionId: string; compact?: boolean; showPreview?: (path: string) => void }) { return null; }
