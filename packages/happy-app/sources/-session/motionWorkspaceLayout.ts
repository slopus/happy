import { workspaceChatMinWidth, workspaceResizeWidth } from '@/components/fileWorkspace/documentPresentation';

const studioMinimumWidth = 640;

/** The editor owns the main workspace; the conversation remains a readable companion. */
export function getMotionWorkspaceLayout(rowWidth: number, preferredChatWidth: number, chatCollapsed?: boolean) {
    const reservedStudioWidth = Math.max(studioMinimumWidth, rowWidth * 0.6);
    const chatMaximumWidth = Math.max(workspaceChatMinWidth, rowWidth - workspaceResizeWidth - reservedStudioWidth);
    return {
        chatMaximumWidth,
        chatWidth: Math.max(workspaceChatMinWidth, Math.min(preferredChatWidth, chatMaximumWidth)),
        chatCollapsed: chatCollapsed ?? rowWidth < studioMinimumWidth + workspaceResizeWidth + workspaceChatMinWidth,
    };
}
