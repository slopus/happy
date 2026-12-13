import type * as React from 'react';
import type { AnnotationDragPayload } from '@/components/annotations/annotationDrag';

export type MainChatAnnotationDropZoneProps = {
    enabled: boolean;
    targetSessionId: string;
    canAcceptSource: (sourceSessionId: string) => boolean;
    onDropAnnotations: (payload: AnnotationDragPayload) => void;
    children: React.ReactNode;
};

/** Native passes children straight through; Web hosts the reverse annotation drop zone. */
export function MainChatAnnotationDropZone({ children }: MainChatAnnotationDropZoneProps) {
    return <>{children}</>;
}
