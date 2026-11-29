import { expect, it } from 'vitest';
import { UserInteractionPriority } from './userInteractionPriority';
it('background work waits for the newest foreground operation without polling', async () => {
 const lane = new UserInteractionPriority(); const releaseA = lane.hold();
 let ran = false; const background = lane.wait().then(() => { ran = true; });
 await Promise.resolve(); expect(ran).toBe(false);
 const releaseB = lane.hold(); releaseA();
 await Promise.resolve(); expect(ran).toBe(false);
 releaseB(); await background; expect(ran).toBe(true);
});
