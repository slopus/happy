import * as React from 'react';

export type SideChatHostContextValue = {
    parentSessionId: string;
    parentRootSessionId?: string;
    moveAnnotationsToSideChat: (ids: string[]) => void;
    focusSideChatTab: (tabId: string, targetSessionId?: string) => void;
    openSideChatPanel: () => void;
};

export const SideChatHostContext = React.createContext<SideChatHostContextValue | null>(null);

export function useSideChatHost(): SideChatHostContextValue | null {
    return React.useContext(SideChatHostContext);
}
