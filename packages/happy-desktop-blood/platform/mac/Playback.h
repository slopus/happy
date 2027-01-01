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

// Copy on the drawing path and defer parsing until the capture is complete.
void hb_frame(const uint8_t *json, size_t length) {
    if (!hb_frame_enabled()) return;
    if (!length || length > 4096 || frameData.count >= 4096) {
        framesDropped++;
        return;
    }
    if (!frameData) frameData = [NSMutableArray array];
    [frameData addObject:[NSData dataWithBytes:json length:length]];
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
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, MAX(0, remaining) * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        NSUInteger batch = 0;
        while (scriptIndex < script.count && batch++ < 64 &&
               [script[scriptIndex][@"ms"] doubleValue] <= clockMS() - started) {
            playInput(script[scriptIndex++]);
        }
        schedulePlayback();
    });
}
