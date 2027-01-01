// Captures are opt-in and scoped to a private profile. No screen recording,
// event taps, window enumeration, or system-wide accessibility changes.
static NSString *capturePath, *diagnosticPath;

// Long dispatch_after deadlines can slip by seconds when the system batches
// timers. Use a single zero-tolerance timer for each private test deadline.
static void atCaptureDeadline(double remainingMS, void (^action)(void)) {
    dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, DISPATCH_TIMER_STRICT,
                                                     dispatch_get_main_queue());
    dispatch_source_set_timer(timer, dispatch_time(DISPATCH_TIME_NOW, MAX(0, remainingMS) * NSEC_PER_MSEC),
                              DISPATCH_TIME_FOREVER, 0);
    dispatch_source_set_event_handler(timer, ^{
        dispatch_source_cancel(timer);
        action();
    });
    dispatch_activate(timer);
}

#if HB_QA
#include "Playback.h"
#endif

static NSDictionary *drawStats(void) {
    NSMutableArray<NSNumber *> *samples = [NSMutableArray arrayWithCapacity:draws.count];
    for (NSArray *draw in draws) [samples addObject:@([draw[1] doubleValue] - [draw[0] doubleValue])];
    if (!samples.count) return @{};
    [samples sortUsingSelector:@selector(compare:)];
    return @{@"p50":samples[(samples.count * 50 - 1) / 100], @"p95":samples[(samples.count * 95 - 1) / 100],
             @"p99":samples[(samples.count * 99 - 1) / 100], @"max":samples.lastObject};
}

static void prepareCapture(void) {
    if (!options[@"HAPPY_BLOOD_PROFILE"].isAbsolutePath) {
#if HB_QA
        if (options[@"HAPPY_BLOOD_SCRIPT"] || options[@"HAPPY_BLOOD_PROJECTION"] ||
            options[@"HAPPY_BLOOD_FIRST_PAINT"]) exit(EXIT_FAILURE);
#endif
        return;
    }
    if (options[@"HAPPY_BLOOD_SCREENSHOT"].isAbsolutePath) capturePath = options[@"HAPPY_BLOOD_SCREENSHOT"];
    if (options[@"HAPPY_BLOOD_DIAGNOSTICS"].isAbsolutePath) {
        diagnosticPath = options[@"HAPPY_BLOOD_DIAGNOSTICS"];
        inputs = [NSMutableArray array];
        draws = [NSMutableArray array];
    }
    capturing = capturePath || diagnosticPath;
#if HB_QA
    if (diagnosticPath) callbacks = [NSMutableArray array];
    if (!loadPlayback() || !configurePaintCapture()) {
        fprintf(stderr, "Invalid private QA configuration or input script.\n");
        exit(EXIT_FAILURE);
    }
#endif
}

static void capture(void) {
    NSWindow *window = surface.window;
    NSRect bounds = surface.bounds;
    NSPoint close = buttonCenter([window standardWindowButton:NSWindowCloseButton]);
    double elapsed = clockMS() - started;
    BOOL ok = YES;
#if HB_QA
    ok = finishPlayback();
#endif
    if (diagnosticPath) {
        NSMutableDictionary *report = [@{
            @"width":@(bounds.size.width), @"height":@(bounds.size.height), @"scale":@(window.backingScaleFactor),
            @"visible":@(window.visible), @"occluded":@(!(window.occlusionState & NSWindowOcclusionStateVisible)),  @"key":@(window.keyWindow), @"flags":@(flags()),
            @"closeButton":@[@(close.x), @(close.y)], @"startupMS":@(started - launched),
            @"launchStagesMS":launchStages, @"elapsedMS":@(elapsed), @"eventCount":@(eventCount), @"drawCount":@(drawCount),
            @"draws":draws, @"inputs":inputs, @"drawDurationMS":drawStats(),
            @"displayHz":@(window.screen.maximumFramesPerSecond), @"displayLinkFrames":@(linkFrames),
            @"timerFrames":@(timerFrames), @"inputCount":@(inputCount)
        } mutableCopy];
#if HB_QA
        report[@"callbacks"] = callbacks;
        report[@"projectionCount"] = @(projectionCount);
        report[@"originUptimeMS"] = @(started);
        report[@"frames"] = frameMarkers();
        report[@"framesDropped"] = @(framesDropped);
        report[@"scriptCount"] = @(script.count);
        report[@"scriptPlayed"] = @(scriptIndex);
        extern NSDictionary *hb_local_qa_metrics(void);
        report[@"local"] = hb_local_qa_metrics();
        report[@"work"] = workSnapshot();
        report[@"workSamples"] = workSamples ?: @[];
        ok = savePaintCapture(report) && ok;
#endif
        NSData *data = [NSJSONSerialization dataWithJSONObject:report options:0 error:nil];
        ok = [data writeToFile:diagnosticPath atomically:YES] && ok;
    }
    if (capturePath) {
        NSBitmapImageRep *bitmap = [surface bitmapImageRepForCachingDisplayInRect:bounds];
        [surface cacheDisplayInRect:bounds toBitmapImageRep:bitmap];
        NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        ok = [png writeToFile:capturePath atomically:YES] && ok;
    }
    fprintf(stderr, "AppKit %.0fx%.0f %.1fx visible=%d key=%d elapsed=%.1fms capture=%s\n",
            NSWidth(bounds), NSHeight(bounds), window.backingScaleFactor, window.visible, window.keyWindow, elapsed, ok ? "ok" : "failed");
    if (!ok) exit(EXIT_FAILURE);
    // NSTerminateLater runs a nested AppKit loop. Leave the main dispatch
    // callback first so the preference flush can complete on that queue.
    [NSApp performSelector:@selector(terminate:) withObject:nil afterDelay:0];
}

static void scheduleCapture(void) {
    if (!capturing) return;
#if HB_QA
    publishStart();
    schedulePlayback();
#endif
    double delay = options[@"HAPPY_BLOOD_SCREENSHOT_MS"] ? options[@"HAPPY_BLOOD_SCREENSHOT_MS"].doubleValue : 1000;
    double remaining = MIN(3600000, MAX(0, started + delay - clockMS()));
    atCaptureDeadline(remaining, ^{ capture(); });
}
