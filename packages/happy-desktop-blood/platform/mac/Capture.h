// Captures are opt-in and scoped to a private profile. No screen recording,
// event taps, window enumeration, or system-wide accessibility changes.
static NSString *capturePath, *diagnosticPath;

static void prepareCapture(void) {
    if (!options[@"HAPPY_BLOOD_PROFILE"].isAbsolutePath) return;
    if (options[@"HAPPY_BLOOD_SCREENSHOT"].isAbsolutePath) capturePath = options[@"HAPPY_BLOOD_SCREENSHOT"];
    if (options[@"HAPPY_BLOOD_DIAGNOSTICS"].isAbsolutePath) {
        diagnosticPath = options[@"HAPPY_BLOOD_DIAGNOSTICS"];
        inputs = [NSMutableArray array];
        draws = [NSMutableArray array];
    }
    capturing = capturePath || diagnosticPath;
}

static void capture(void) {
    NSWindow *window = surface.window;
    NSRect bounds = surface.bounds;
    NSPoint close = buttonCenter([window standardWindowButton:NSWindowCloseButton]);
    double elapsed = clockMS() - started;
    BOOL ok = YES;
    if (diagnosticPath) {
        NSDictionary *report = @{
            @"width":@(bounds.size.width), @"height":@(bounds.size.height), @"scale":@(window.backingScaleFactor),
            @"visible":@(window.visible), @"occluded":@(!(window.occlusionState & NSWindowOcclusionStateVisible)),  @"key":@(window.keyWindow), @"flags":@(flags()),
            @"closeButton":@[@(close.x), @(close.y)], @"startupMS":@(started - launched),
            @"elapsedMS":@(elapsed), @"eventCount":@(eventCount), @"drawCount":@(drawCount),
            @"draws":draws, @"inputs":inputs
        };
        NSData *data = [NSJSONSerialization dataWithJSONObject:report options:0 error:nil];
        ok = [data writeToFile:diagnosticPath atomically:YES];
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
    [NSApp terminate:nil];
}

static void scheduleCapture(void) {
    if (!capturePath && !diagnosticPath) return;
    double delay = options[@"HAPPY_BLOOD_SCREENSHOT_MS"] ? options[@"HAPPY_BLOOD_SCREENSHOT_MS"].doubleValue : 1000;
    double remaining = MIN(3600000, MAX(0, started + delay - clockMS()));
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, remaining * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ capture(); });
}
