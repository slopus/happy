import * as React from 'react';
import { View } from 'react-native';
import { DesktopDialogFrame } from '@/components/DesktopDialogFrame';

/** One modal owns dismissal, Escape and focus; pending encrypted writes protect it. */
export function AssociationPickerFrame({ visible, title, pending, onClose, children, testID }: {
    visible: boolean; title: string; pending: boolean; onClose: () => void; children: React.ReactNode; testID: string;
}) {
    const root = React.useRef<View>(null);
    const returnFocus = React.useRef<HTMLElement | null>(null);
    const close = () => { if (!pending) onClose(); };
    React.useEffect(() => {
        if (!visible || typeof document === 'undefined') return;
        returnFocus.current = document.activeElement as HTMLElement | null;
        return () => {
            const previous = returnFocus.current;
            // Explicit cancellation/confirmation may return to the composer;
            // an outside navigation that changed focus keeps its own target.
            if (previous?.isConnected && (!document.activeElement || document.activeElement === document.body
                || (root.current as unknown as HTMLElement | null)?.contains(document.activeElement))) previous.focus();
        };
    }, [visible]);
    React.useEffect(() => {
        if (!visible || typeof document === 'undefined') return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.isComposing) return;
            const dialog = (root.current as unknown as HTMLElement | null)?.parentElement;
            if (!dialog?.contains(document.activeElement)) return;
            if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(); return; }
            if (event.key !== 'Tab') return;
            const elements = dialog ? [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]')]
                .filter(element => element.getAttribute('aria-disabled') !== 'true' && element.getAttribute('aria-hidden') !== 'true') : [];
            if (!elements.length) return;
            const first = elements[0], last = elements.at(-1)!;
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        };
        // RN Web's Modal also closes on a document keyup. This picker owns
        // Escape on keydown; consume its keyup so IME cancellation cannot fall
        // through to Modal's unconditional Escape listener.
        const onKeyUp = (event: KeyboardEvent) => {
            const dialog = (root.current as unknown as HTMLElement | null)?.parentElement;
            if (event.key === 'Escape' && dialog?.contains(document.activeElement)) event.stopImmediatePropagation();
        };
        document.addEventListener('keydown', onKeyDown, true);
        document.addEventListener('keyup', onKeyUp, true);
        return () => { document.removeEventListener('keydown', onKeyDown, true); document.removeEventListener('keyup', onKeyUp, true); };
    }, [visible, pending, onClose]);
    return <DesktopDialogFrame visible={visible} title={title} maxWidth={720} onClose={close} testID={testID}>
        <View ref={root} style={{ flexShrink: 1 }}>{children}</View>
    </DesktopDialogFrame>;
}
