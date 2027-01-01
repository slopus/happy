// Included only in test builds. Scripted input enters this view's event adapter
// directly. It never posts events to WindowServer or reads the system clipboard.
// A strong export in the Blood library replaces this for instrumented builds.
// With no export a requested snapshot fails explicitly instead of writing junk.
__attribute__((weak, noinline)) void hb_dump(void) {}
static NSString *projectionPath;
static BOOL checkpointFailed;
static NSUInteger projectionCount;
static NSData *projection;
static BOOL dumping;
static NSArray<NSDictionary *> *script;
static NSUInteger scriptIndex;
static uint64_t visitedRows, drawnRows, reindexedRows;
static NSMutableArray *workSamples;
static NSMutableArray<NSData *> *frameData;
static NSUInteger framesDropped;

uint32_t hb_frame_enabled(void) {
    return diagnosticPath && [options[@"HAPPY_BLOOD_FRAMES"] isEqual:@"1"];
}

// Optional visual QA. Select a boolean field in the shared draw marker without
// interpreting any app state. The captured bitmap is also the one composited
// into the window. Do not replay a draw or run the image encoder on this path.
static NSString *paintPath, *paintKey;
static CGContextRef paintBuffer;
static CGImageRef firstPaint;
static NSDictionary *paintInfo;

static BOOL configurePaintCapture(void) {
    paintPath = options[@"HAPPY_BLOOD_FIRST_PAINT"];
    if (!paintPath) return YES;
    paintKey = options[@"HAPPY_BLOOD_PAINT_WHEN"];
    return hb_frame_enabled() && paintPath.isAbsolutePath && paintKey.length &&
           ![paintPath isEqual:diagnosticPath] && ![paintPath isEqual:capturePath] && ![paintPath isEqual:projectionPath];
}

static void beginPaintCapture(void) {
    if (!paintPath || paintInfo) return;
    NSSize size = [surface convertSizeToBacking:surface.bounds.size];
    if (size.width <= 0 || size.height <= 0 || size.width * size.height > 16777216) exit(EXIT_FAILURE);
    CGColorSpaceRef rgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    paintBuffer = CGBitmapContextCreate(NULL, lround(size.width), lround(size.height), 8, 0, rgb,
        kCGBitmapByteOrder32Little | kCGImageAlphaPremultipliedFirst);
    CGColorSpaceRelease(rgb);
    if (!paintBuffer) exit(EXIT_FAILURE);
    CGFloat scale = surface.window.backingScaleFactor;
    CGContextTranslateCTM(paintBuffer, 0, CGBitmapContextGetHeight(paintBuffer));
    CGContextScaleCTM(paintBuffer, scale, -scale);
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithCGContext:paintBuffer flipped:YES];
}

static void endPaintCapture(void) {
    if (!paintBuffer) return;
    [NSGraphicsContext restoreGraphicsState];
    CGImageRef image = CGBitmapContextCreateImage(paintBuffer);
    CGContextRelease(paintBuffer);
    paintBuffer = NULL;
    if (!image) exit(EXIT_FAILURE);
    CGContextRef window = NSGraphicsContext.currentContext.CGContext;
    CGContextSaveGState(window);
    CGContextSetInterpolationQuality(window, kCGInterpolationNone);
    CGContextTranslateCTM(window, 0, NSHeight(surface.bounds));
    CGContextScaleCTM(window, 1, -1);
    CGContextDrawImage(window, surface.bounds, image);
    CGContextRestoreGState(window);
    if (paintInfo) firstPaint = image;
    else CGImageRelease(image);
}

static BOOL savePaintCapture(NSMutableDictionary *report) {
    if (!paintPath) return YES;
    if (!firstPaint) return NO;
    report[@"firstPaint"] = paintInfo;
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:firstPaint];
    CGImageRelease(firstPaint);
    firstPaint = NULL;
    NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    return [png writeToFile:paintPath atomically:YES];
}

// Defer parsing for ordinary marker-only diagnostics.
void hb_frame(const uint8_t *json, size_t length) {
    if (!hb_frame_enabled()) return;
    if (!length || length > 4096 || frameData.count >= 4096) {
        framesDropped++;
        return;
    }
    if (!frameData) frameData = [NSMutableArray array];
    [frameData addObject:[NSData dataWithBytes:json length:length]];
    if (paintBuffer && !paintInfo) {
        id marker = [NSJSONSerialization JSONObjectWithData:frameData.lastObject options:0 error:nil];
        if ([marker isKindOfClass:NSDictionary.class] && [marker[paintKey] isEqual:@YES]) {
            paintInfo = @{@"draw":@(drawCount + 1), @"markerIndex":@(frameData.count - 1),
                          @"atMS":@(clockMS() - started), @"scale":@(surface.window.backingScaleFactor)};
        }
    }
}

static NSArray *frameMarkers(void) {
    NSMutableArray *markers = [NSMutableArray arrayWithCapacity:frameData.count];
    for (NSData *data in frameData) {
        id marker = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if (!marker) framesDropped++;
        [markers addObject:marker ?: NSNull.null];
    }
    return markers;
}

void hb_work(uint64_t visited, uint64_t drawn, uint64_t reindexed) {
    if (!capturing) return;
    visitedRows += visited;
    drawnRows += drawn;
    reindexedRows += reindexed;
}

void hb_projection(const uint8_t *text, size_t length) {
    if (dumping && length <= 32 * 1024 * 1024) projection = [NSData dataWithBytes:text length:length];
}

static NSDictionary *workSnapshot(void) {
    return @{@"atMS":@(clockMS() - started), @"visited":@(visitedRows),
             @"drawn":@(drawnRows), @"reindexed":@(reindexedRows)};
}

static BOOL saveProjection(void) {
    if (!projectionPath || insideBlood) return NO;
    projection = nil;
    insideBlood = dumping = YES;
    hb_dump();
    checkExport();
    insideBlood = dumping = NO;
    BOOL saved = [projection writeToFile:projectionPath atomically:YES];
    projection = nil;
    if (saved) projectionCount++;
    return saved;
}

static BOOL finishPlayback(void) {
    return scriptIndex == script.count && !checkpointFailed && (!projectionPath || saveProjection());
}

static void publishStart(void) {
    NSString *path = options[@"HAPPY_BLOOD_START_MARKER"];
    if (!diagnosticPath || !path.isAbsolutePath) return;
    NSDictionary *origin = @{@"uptimeMS":@(started), @"atMS":@0};
    NSData *data = [NSJSONSerialization dataWithJSONObject:origin options:0 error:nil];
    if (![data writeToFile:path atomically:YES]) checkpointFailed = YES;
}

static BOOL loadPlayback(void) {
    NSString *path = options[@"HAPPY_BLOOD_SCRIPT"];
    projectionPath = options[@"HAPPY_BLOOD_PROJECTION"];
    if (!path && !projectionPath) return YES;
    if (!options[@"HAPPY_BLOOD_PROFILE"].isAbsolutePath || (projectionPath && !projectionPath.isAbsolutePath)) return NO;
    capturing = YES;
    if (!path) return YES;
    if (!path.isAbsolutePath || (!capturePath && !diagnosticPath && !projectionPath)) return NO;
    NSDictionary *info = [NSFileManager.defaultManager attributesOfItemAtPath:path error:nil];
    if (![info.fileType isEqual:NSFileTypeRegular] || info.fileSize > 8 * 1024 * 1024) return NO;
    NSData *json = [NSData dataWithContentsOfFile:path];
    script = json ? [NSJSONSerialization JSONObjectWithData:json options:0 error:nil] : nil;
    if (![script isKindOfClass:NSArray.class] || script.count > 16384) return NO;
    NSArray *kinds = @[@"move", @"down", @"up", @"click", @"scroll", @"key", @"text", @"blur", @"focus",
                       @"resize", @"checkpoint", @"resetWork", @"projection"];
    double last = 0;
    for (NSDictionary *event in script) {
        if (![event isKindOfClass:NSDictionary.class] || ![kinds containsObject:event[@"kind"]] ||
            ![event[@"ms"] isKindOfClass:NSNumber.class]) return NO;
        if (event[@"text"] && ![event[@"text"] isKindOfClass:NSString.class]) return NO;
        for (NSString *field in @[@"ms", @"x", @"y", @"dx", @"dy", @"cmd", @"shift", @"alt", @"ctrl", @"width", @"height"]) {
            id value = event[field];
            if (value && (![value isKindOfClass:NSNumber.class] || !isfinite([value doubleValue]))) return NO;
        }
        double ms = [event[@"ms"] doubleValue];
        if (ms < last || ms > 3600000) return NO;
        last = ms;
    }
    workSamples = [NSMutableArray array];
    return YES;
}

static void playInput(NSDictionary *event) {
    NSString *kind = event[@"kind"];
    double ms = [event[@"ms"] doubleValue];
    if ([kind isEqual:@"projection"]) {
        if (!saveProjection()) checkpointFailed = YES;
        return;
    }
    if ([kind isEqual:@"checkpoint"] || [kind isEqual:@"resetWork"]) {
        [workSamples addObject:workSnapshot()];
        if ([kind isEqual:@"resetWork"]) visitedRows = drawnRows = reindexedRows = 0;
        return;
    }
    if ([kind isEqual:@"resize"]) {
        CGFloat w = MIN(MAX([event[@"width"] doubleValue], 720), 8192);
        CGFloat h = MIN(MAX([event[@"height"] doubleValue], 500), 8192);
        [surface.window setContentSize:NSMakeSize(w, h)];
        return;
    }
    if (event[@"x"] && event[@"y"]) surface.pointer = NSMakePoint([event[@"x"] doubleValue], [event[@"y"] doubleValue]);
    uint32_t mods = ([event[@"cmd"] boolValue] ? 8 : 0) | ([event[@"shift"] boolValue] ? 16 : 0) |
                    ([event[@"alt"] boolValue] ? 32 : 0) | ([event[@"ctrl"] boolValue] ? 64 : 0);
    if ([kind isEqual:@"click"]) {
        input(Down, 0, 0, mods, nil, ms);
        input(Up, 0, 0, mods, nil, ms);
        return;
    }
    NSDictionary *names = @{@"move":@(Move), @"down":@(Down), @"up":@(Up), @"scroll":@(Scroll),
                            @"key":@(Key), @"text":@(Text), @"focus":@(Focus), @"blur":@(Blur)};
    input([names[kind] unsignedIntValue], [event[@"dx"] doubleValue], [event[@"dy"] doubleValue], mods, event[@"text"], ms);
}

// Keep only one timer outstanding and preserve file order for equal deadlines.
static void schedulePlayback(void) {
    if (scriptIndex == script.count) return;
    double remaining = started + [script[scriptIndex][@"ms"] doubleValue] - clockMS();
    atCaptureDeadline(remaining, ^{
        NSUInteger batch = 0;
        while (scriptIndex < script.count && batch++ < 64 &&
               [script[scriptIndex][@"ms"] doubleValue] <= clockMS() - started) {
            playInput(script[scriptIndex++]);
        }
        schedulePlayback();
    });
}
