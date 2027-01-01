// Share this exact host between the offline import check and the browser.
// The test advances its own clock, so it needs no real window or scheduler.
export function controllerPorts(createIO, options) {
    let slot = 0n;
    return {
        ...createIO(options),
        hb_slot(value) { if (value !== 0n) slot = value; return slot; },
        hb_drag() {}, hb_wake() {}, hb_invalidate() {}, hb_frame_next() {},
    };
}
