type Bounds = { top: number; bottom?: number; height?: number };
type MeasuredNode = {
    getBoundingClientRect: () => Bounds;
    parentElement?: MeasuredNode | null;
    matches?: (selector: string) => boolean;
};

/** Geometry outside an inner scroll owner's clip is overscan, not visible
 * transcript content. Return only pixels painted inside every owning viewport. */
export function visibleTranscriptBounds(node: MeasuredNode, viewport: Bounds): { top: number; bottom: number; height: number } | null {
    const bounds = node.getBoundingClientRect();
    let top = Math.max(bounds.top, viewport.top);
    let bottom = Math.min(bounds.bottom ?? bounds.top + (bounds.height ?? 0),
        viewport.bottom ?? viewport.top + (viewport.height ?? 0));
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (!parent.matches?.('[data-transcript-inner-scroll]')) continue;
        const clip = parent.getBoundingClientRect();
        top = Math.max(top, clip.top);
        bottom = Math.min(bottom, clip.bottom ?? clip.top + (clip.height ?? 0));
    }
    return Number.isFinite(top) && Number.isFinite(bottom) && bottom > top ? { top, bottom, height: bottom - top } : null;
}
