// Native retains its compact mobile composer. Editable bring-back pills are PC Web first.
import { EMPTY_BRING_BACK_SNIPPETS, type BringBackSnippet } from './bringBackDraft';

export type BringBackComposerProps = {
    sessionId: string;
};

export function BringBackComposer(_props: BringBackComposerProps) {
    return null;
}

export function useBringBackSnippets(_sessionId: string): readonly BringBackSnippet[] {
    return EMPTY_BRING_BACK_SNIPPETS;
}

export function prepareBringBackMessage(_sessionId: string, text: string) {
    return {
        text,
        displayText: text,
        snippets: EMPTY_BRING_BACK_SNIPPETS,
        commit: () => {},
        commitDurable: async () => {},
    };
}

export function restoreBringBackSnippets(_sessionId: string, _snippets: readonly BringBackSnippet[]) {}

export function guardDirtyBringBackEditor(_sessionId: string): boolean {
    return false;
}
