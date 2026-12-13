import * as React from 'react';
import { useUnistyles } from 'react-native-unistyles';
import { t } from '@/text';
import {
    getActiveAnnotationDrag,
    registerAnnotationDropTarget,
    subscribeAnnotationDragActive,
    type AnnotationDragPayload,
} from '@/components/annotations/annotationDrag';
import type { MainChatAnnotationDropZoneProps } from './MainChatAnnotationDropZone';

function useActiveAnnotationDrag() {
    return React.useSyncExternalStore(
        subscribeAnnotationDragActive,
        getActiveAnnotationDrag,
        () => null,
    );
}

export function MainChatAnnotationDropZone({
    enabled,
    targetSessionId,
    canAcceptSource,
    onDropAnnotations,
    children,
}: MainChatAnnotationDropZoneProps) {
    const { theme } = useUnistyles();
    const c = theme.colors;
    const activeDrag = useActiveAnnotationDrag();
    const [dragOver, setDragOver] = React.useState(false);
    const ref = React.useRef<HTMLDivElement>(null);
    const canAcceptRef = React.useRef(canAcceptSource);
    canAcceptRef.current = canAcceptSource;
    const onDropRef = React.useRef(onDropAnnotations);
    onDropRef.current = onDropAnnotations;

    const dragEligible = enabled
        && activeDrag !== null
        && activeDrag.sourceSessionId !== targetSessionId
        && canAcceptSource(activeDrag.sourceSessionId);

    React.useEffect(() => {
        if (!enabled) {
            setDragOver(false);
            return;
        }
        const el = ref.current;
        if (!el) return;
        return registerAnnotationDropTarget({
            element: el,
            targetKey: targetSessionId,
            canDrop: (payload: AnnotationDragPayload) => (
                payload.sourceSessionId !== targetSessionId && canAcceptRef.current(payload.sourceSessionId)
            ),
            onDragEnter: () => setDragOver(true),
            onDragLeave: () => setDragOver(false),
            onDrop: (payload) => {
                setDragOver(false);
                onDropRef.current(payload);
            },
        });
    }, [enabled, targetSessionId]);

    React.useEffect(() => {
        if (!dragEligible) setDragOver(false);
    }, [dragEligible]);

    return (
        <div
            ref={ref}
            data-testid="main-chat-annotation-drop-zone"
            style={{
                flex: 1,
                minWidth: 0,
                minHeight: 0,
                width: '100%',
                display: 'flex',
                flexDirection: 'column',
                position: 'relative',
                outline: dragOver ? `2px dashed ${c.accent}` : dragEligible ? `1px dashed ${c.divider}` : 'none',
                outlineOffset: -6,
                borderRadius: 20,
                transition: 'outline-color 140ms ease',
            }}
        >
            {children}
            {dragEligible && (
                <div
                    role="status"
                    data-testid="main-chat-annotation-drop-banner"
                    style={{
                        position: 'absolute',
                        top: 56,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        zIndex: 1100,
                        pointerEvents: 'none',
                        padding: '7px 14px',
                        borderRadius: 999,
                        border: `1px solid ${dragOver ? c.accent : c.divider}`,
                        background: dragOver ? c.button.primary.background : c.surfaceSelected,
                        color: dragOver ? c.button.primary.tint : c.text,
                        fontSize: 12,
                        fontWeight: 600,
                        whiteSpace: 'nowrap',
                        boxShadow: `0 6px 20px ${c.shadow.color}`,
                    }}
                >
                    {t('sideChat.dropToReturnMainHint')}
                </div>
            )}
        </div>
    );
}
