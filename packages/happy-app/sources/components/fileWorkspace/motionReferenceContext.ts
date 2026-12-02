import type { FileReference } from './context';
// Film workspaces are a Web feature. Preserve native ordinary-file behavior.
export async function refreshMotionReference(_sessionId: string, reference: FileReference,
    _options: { isCurrent(): boolean; readView?: () => Promise<string | false> }): Promise<FileReference> { return reference; }
