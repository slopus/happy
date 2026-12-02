export type MotionWorkbenchHandle = { prepareClose(): Promise<boolean>; cancelStartup?(): Promise<void> };
export type MotionWorkbenchProps = { sessionId: string; projectPath: string; visible: boolean; onClose(): void; onProjectTitleChange?(title: string): void };
