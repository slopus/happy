export const MIN_READING_WIDTH = 800;

// Preserve the glass margins on wide screens. As space runs out, share the
// remaining room between the inner and outer margins so the edge keeps moving
// all the way to the workspace boundary.
const GLASS_PADDING = 250;
export function readingFrameWidth(content: number, available: number): number {
    if (!available) return content + GLASS_PADDING;
    return Math.min(available, content + GLASS_PADDING, (available + content) / 2);
}

export function readingWidthFromFrame(frame: number, available: number): number {
    const content = Math.max(frame - GLASS_PADDING, 2 * frame - available);
    return Math.min(available, Math.max(MIN_READING_WIDTH, Math.round(content)));
}
