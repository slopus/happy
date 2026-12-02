import type { MotionWorkbenchErrorCode } from '@slopus/happy-wire';

export class MotionWorkbenchError extends Error {
    constructor(readonly code: MotionWorkbenchErrorCode, message: string) { super(message); }
}
