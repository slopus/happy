import { accountRuntimeCurrent } from '@/auth/accountRuntime';
import { attachMotionProjectStartup, resourceOwnerOf } from './studioProjectStartup.web';
import { createMotionQueueLifetime } from './motionQueueLifetime.shared';
const lifetime = createMotionQueueLifetime(attachMotionProjectStartup, sessionId => {
    const owner = accountRuntimeCurrent() && resourceOwnerOf(sessionId);
    return owner ? JSON.stringify(owner) : undefined;
});
export const observeMotionQueue = lifetime.update;
