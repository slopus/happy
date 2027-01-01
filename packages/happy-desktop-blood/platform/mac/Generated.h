// Generated faces share one 8 Hz clock and one asynchronous render pass.
// The caller supplies original preset indices, geometry and clipping.
#include "FaceRenderer.h"
#import <IOKit/ps/IOPowerSources.h>
#import <IOKit/ps/IOPSKeys.h>

static dispatch_queue_t faceWorker;
static dispatch_source_t faceTimer;
static HBFaceBatch facePaint, faceVisible, faceDisplayed;
static NSArray *faceImages;
static BOOL faceEnabled, faceBusy, faceFailed, faceMoving, faceResume;
static BOOL facePowerKnown, faceOnBattery, facePowerReading, facePowerChanged;
static NSUInteger faceGeneration;
static double faceLastStart;

static BOOL sameFace(HBFace a, HBFace b) {
    return a.index == b.index && a.pixels == b.pixels && (a.rect.size.width <= 48) == (b.rect.size.width <= 48);
}

static BOOL sameFaces(HBFaceBatch *a, HBFaceBatch *b) {
    if (a->count != b->count) return NO;
    // Disjoint damage can visit only the last few faces first. Reordering
    // equal-size tiles does not invalidate any rendered pixels.
    uint32_t used = 0;
    for (unsigned i = 0; i < a->count; i++) {
        unsigned j = i;
        if ((used & (1u << j)) || !sameFace(a->item[i], b->item[j])) {
            for (j = 0; j < b->count; j++) {
                if (!(used & (1u << j)) && sameFace(a->item[i], b->item[j])) break;
            }
            if (j == b->count) return NO;
        }
        used |= 1u << j;
    }
    return YES;
}

static void includeFace(HBFace face) {
    unsigned place = 0;
    while (place < facePaint.count && facePaint.item[place].pixels >= face.pixels) {
        HBFace existing = facePaint.item[place++];
        if (sameFace(existing, face) && CGRectEqualToRect(existing.rect, face.rect)) return;
    }
    if (place >= HBFaceLimit) return;
    if (facePaint.count < HBFaceLimit) facePaint.count++;
    for (unsigned i = facePaint.count - 1; i > place; i--) facePaint.item[i] = facePaint.item[i - 1];
    facePaint.item[place] = face;
}

static void stopFaceClock(void) {
    if (!faceTimer) return;
    dispatch_source_cancel(faceTimer);
    faceTimer = nil;
}

static void releaseFaces(void) {
    stopFaceClock();
    faceEnabled = NO;
    facePaint.count = 0;
    if (!faceVisible.count) return;
    faceGeneration++;
    faceImages = nil;
    faceVisible.count = faceDisplayed.count = 0;
    if (!faceBusy) dispatch_async(faceWorker, ^{ clearFaceRenderer(); });
}

static BOOL showFaces(void) {
    NSWindow *window = surface.window;
    return window.visible && !window.miniaturized && (window.occlusionState & NSWindowOcclusionStateVisible);
}

static void faceVisibilityChanged(void) {
    if (!showFaces()) {
        if (faceVisible.count) faceResume = YES;
        releaseFaces();
    } else if (faceResume) {
        faceResume = NO;
        hb_invalidate();
    }
}

static void damageFaces(void) {
    for (unsigned i = 0; i < faceVisible.count; i++) {
        CGRect rect = faceVisible.item[i].rect;
        hb_damage(rect.origin.x, rect.origin.y, rect.size.width, rect.size.height);
    }
}

static void submitFaces(void);

static void scheduleFaces(void) {
    if (faceBusy || faceTimer || !faceMoving || !faceVisible.count || !showFaces()) return;
    double remaining = MAX(1, faceLastStart + 125 - clockMS());
    dispatch_source_t timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, DISPATCH_TIMER_STRICT, dispatch_get_main_queue());
    dispatch_source_set_timer(timer, dispatch_time(DISPATCH_TIME_NOW, remaining * NSEC_PER_MSEC),
                              DISPATCH_TIME_FOREVER, 0);
    dispatch_source_set_event_handler(timer, ^{
        if (faceTimer != timer) return;
        stopFaceClock();
        submitFaces();
    });
    faceTimer = timer;
    dispatch_activate(timer);
}

static void submitFaces(void) {
    if (faceBusy || !faceVisible.count || !facePowerKnown || !showFaces()) return;
    HBFaceBatch input = faceVisible;
    NSUInteger generation = faceGeneration;
    faceBusy = YES;
    faceLastStart = clockMS();
    double time = faceMoving ? (faceLastStart - launched) / 1000.0 : 0;
    dispatch_async(faceWorker, ^{ @autoreleasepool {
        NSArray *images = renderFaces(input, time);
        dispatch_async(dispatch_get_main_queue(), ^{
            faceBusy = NO;
            if (!faceVisible.count) {
                dispatch_async(faceWorker, ^{ clearFaceRenderer(); });
                return;
            }
            if (generation != faceGeneration) { submitFaces(); return; }
            if (!images) {
                faceFailed = YES;
                if (faceImages) damageFaces();
                releaseFaces();
                return;
            }
            if (!showFaces()) { faceVisibilityChanged(); return; }
            faceImages = images;
            faceDisplayed = input;
            damageFaces();
            scheduleFaces();
        });
    }});
}

static BOOL shouldMoveFaces(void) {
    return !(flags() & 2) && !NSProcessInfo.processInfo.lowPowerModeEnabled && !faceOnBattery;
}

static void refreshFaceMotion(BOOL changed) {
    if (!faceVisible.count || !facePowerKnown) return;
    BOOL moving = shouldMoveFaces();
    if (changed || moving != faceMoving) {
        faceGeneration++;
        faceMoving = moving;
        stopFaceClock();
        submitFaces();
    }
}

// Read power on the worker once, then only when IOKit signals a change.
static void facePowerUpdate(void *context) {
    (void)context;
    if (facePowerReading) { facePowerChanged = YES; return; }
    facePowerReading = YES;
    dispatch_async(faceWorker, ^{
        CFTypeRef info = IOPSCopyPowerSourcesInfo();
        CFStringRef source = info ? IOPSGetProvidingPowerSourceType(info) : NULL;
        BOOL battery = !source || !CFEqual(source, CFSTR(kIOPSACPowerValue));
        if (info) CFRelease(info);
        dispatch_async(dispatch_get_main_queue(), ^{
            facePowerReading = NO;
            if (facePowerChanged) {
                facePowerChanged = NO;
                facePowerUpdate(NULL);
                return;
            }
            BOOL first = !facePowerKnown;
            facePowerKnown = YES;
            faceOnBattery = battery;
            refreshFaceMotion(first);
        });
    });
}

static void startFaceWorker(void) {
    if (faceWorker) return;
    faceWorker = dispatch_queue_create("app.graphics.faces", DISPATCH_QUEUE_SERIAL);
    CFRunLoopSourceRef source = IOPSNotificationCreateRunLoopSource(facePowerUpdate, NULL);
    if (source) {
        CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopCommonModes);
        CFRelease(source);
    }
    [NSNotificationCenter.defaultCenter addObserverForName:NSProcessInfoPowerStateDidChangeNotification
        object:nil queue:NSOperationQueue.mainQueue usingBlock:^(__unused NSNotification *note) {
            refreshFaceMotion(NO);
        }];
    facePowerUpdate(NULL);
}

void hb_generated_enabled(uint32_t enabled) {
    faceEnabled = enabled && !faceFailed;
}

uint32_t hb_generated(uint32_t index, double x, double y, double side) {
    if (!faceEnabled || !canvas || index >= HBFaceCount || !(side > 0) ||
        !isfinite(side) || !isfinite(x) || !isfinite(y)) return 0;
    CGRect rect = CGRectMake(x, y, side, side);
    if (!CGRectIntersectsRect(rect, CGContextGetClipBoundingBox(canvas)) || ![surface needsToDrawRect:rect]) return 0;
    CGSize pixels = CGContextConvertSizeToDeviceSpace(canvas, rect.size);
    HBFace face = {index, MIN(HBFaceSize, MAX(1, ceil(fabs(pixels.width)))), rect};
    includeFace(face);
    for (unsigned i = 0; i < faceDisplayed.count; i++) {
        if (!sameFace(faceDisplayed.item[i], face)) continue;
        CGContextSaveGState(canvas);
        CGContextTranslateCTM(canvas, x, y + side);
        CGContextScaleCTM(canvas, 1, -1);
        CGContextDrawImage(canvas, CGRectMake(0, 0, side, side), (__bridge CGImageRef)faceImages[i]);
        CGContextRestoreGState(canvas);
        return 1;
    }
    return 0;
}

static void finishFaces(BOOL full) {
    if (!faceEnabled) { releaseFaces(); return; }
    faceEnabled = NO;
    if (!full) {
        for (unsigned i = 0; i < faceVisible.count; i++) {
            HBFace face = faceVisible.item[i];
            if (![surface needsToDrawRect:face.rect]) includeFace(face);
        }
    }
    if (!facePaint.count || !showFaces()) {
        faceResume = facePaint.count > 0;
        releaseFaces();
        return;
    }
    startFaceWorker();
    BOOL changed = !sameFaces(&faceVisible, &facePaint);
    faceVisible = facePaint;
    facePaint.count = 0;
    refreshFaceMotion(changed);
}
