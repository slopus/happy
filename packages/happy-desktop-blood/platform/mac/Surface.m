#import <AppKit/AppKit.h>
#import <QuartzCore/CADisplayLink.h>
#include "../happy.h"

// A trapped Blood export returns a zero sentinel. Never continue dispatching
// with partially updated state or publish a successful capture in that case.
extern int32_t blood_last_trap_code(void);
static void checkExport(void) {
    int32_t code = blood_last_trap_code();
    if (code) {
        fprintf(stderr, "Blood export failed (code %d).\n", code);
        exit(EXIT_FAILURE);
    }
}

static NSString *utf8(const uint8_t *p, size_t n) {
    return n ? [[NSString alloc] initWithBytes:p length:n encoding:NSUTF8StringEncoding] ?: @"" : @"";
}

#include "Graphics.h"
#include "Grain.h"

static double clockMS(void) { return clock_gettime_nsec_np(CLOCK_UPTIME_RAW) * 1e-6; }
static double launched, started;
static NSDictionary<NSString *, NSString *> *options;
static NSMutableArray *draws, *inputs;
static NSMutableDictionary *launchStages;

static void markLaunch(NSString *stage) {
    if (launchStages) launchStages[stage] = @(clockMS() - launched);
}
static NSUInteger drawCount, eventCount, inputCount, linkFrames, timerFrames;
#if HB_QA
static double requestMS;
static NSMutableArray *callbacks;
static void beginPaintCapture(void);
static void endPaintCapture(void);
#endif
static BOOL insideBlood, requested, dragRequested, capturing;
static BOOL animationRequested, preparingFrame, fullDamage;
// Keep disjoint regions separate until AppKit applies its display clip. Bound
// storage and collapse excess requests, including repeated animation damage.
// A full set of 32 animated tiles can coexist with eight other changes.
static NSRect damageRects[40];
static NSUInteger damageCount;
static uint32_t cursor;
static CADisplayLink *displayLink API_AVAILABLE(macos(14.0));
static NSTimer *frameTimer, *alarmTimer;
static double alarmTime;

enum { Tick, Move, Down, Up, Scroll, Key, Text, Focus, Blur, Resize = 11, PointerCancel = 19, Frame = 20, LocaleChanged = 21, ClipboardResult = 22 };
typedef NS_ENUM(uint8_t, HBPress) { NoPress, PrimaryPress, CapturedPress };

@interface HBSurface : NSView <NSTextInputClient>
@property uint64_t slot;
@property NSPoint pointer;
@property HBPress press;
@property (strong) NSTrackingArea *tracking;
@property (copy) NSString *marked;
@property NSRange selection;
- (void)frameTick:(BOOL)fromDisplay;
- (void)cancelPress;
@end

static HBSurface *surface;

static uint32_t modifiers(NSEventModifierFlags m) {
    return (m & NSEventModifierFlagCommand ? 8 : 0) | (m & NSEventModifierFlagShift ? 16 : 0) |
           (m & NSEventModifierFlagOption ? 32 : 0) | (m & NSEventModifierFlagControl ? 64 : 0);
}

static BOOL darkAppearance(void) {
    NSAppearanceName mode = [surface.effectiveAppearance bestMatchFromAppearancesWithNames:@[NSAppearanceNameAqua, NSAppearanceNameDarkAqua]];
    return [mode isEqual:NSAppearanceNameDarkAqua];
}

// The preload has already finished. Match the initial backing color without
// overriding AppKit's effective appearance or changing later event flags.
static NSColor *launchBackground(void) {
    static const uint8_t key[] = "launch.appearance";
    uint8_t value[8];
    uint32_t length = hb_load(0, key, sizeof key - 1, value, sizeof value);
    NSString *hint = length <= sizeof value ? utf8(value, length) : nil;
    BOOL dark = [hint isEqual:@"dark"] || [hint isEqual:@"midnight"] ||
                (![hint isEqual:@"light"] && darkAppearance());
    return rgba(dark ? 0x06050fff : 0xf4f2ffff);
}

static uint32_t flags(void) {
    NSString *override = options[@"HAPPY_BLOOD_REDUCED_MOTION"];
    BOOL reduced = override ? override.boolValue : NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
    uint32_t scale = (uint32_t)MIN(255, round(16 * surface.window.backingScaleFactor));
    return (scale << 8) | 4 | (darkAppearance() ? 1 : 0) | (reduced ? 2 : 0) |
           (surface.window.styleMask & NSWindowStyleMaskFullScreen ? 128 : 0);
}

#include "Generated.h"

static void deliver(uint32_t kind, double dx, double dy, uint32_t mods, uint32_t identifier,
                    uint32_t status, const uint8_t *bytes, size_t length) {
    if (!started || !surface) return;
    if (insideBlood) {
        NSData *copy = [NSData dataWithBytes:bytes length:length];
        dispatch_async(dispatch_get_main_queue(), ^{
            deliver(kind, dx, dy, mods, identifier, status, copy.bytes, copy.length);
        });
        return;
    }
    insideBlood = YES;
    NSSize size = surface.bounds.size;
    NSPoint p = surface.pointer;
    eventCount++;
    hb_event(kind, size.width, size.height, p.x, p.y, dx, dy, clockMS() - launched, flags() | mods,
             identifier, status, bytes, length);
    checkExport();
    insideBlood = NO;
}

void hb_receive(uint32_t kind, uint32_t identifier, uint32_t status, const uint8_t *bytes, size_t length) {
    deliver(kind, 0, 0, 0, identifier, status, bytes, length);
}

static void input(uint32_t kind, double dx, double dy, uint32_t mods, NSString *value, double scheduled) {
    inputCount++;
    if (inputs && inputs.count < 32768) [inputs addObject:@[@(kind), @(scheduled), @(clockMS() - started)]];
    deliver(kind, dx, dy, mods, 0, 0, (const uint8_t *)value.UTF8String, [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding]);
}

uint64_t hb_slot(uint64_t value) {
    if (value) surface.slot = value;
    return surface.slot;
}

void hb_wake(uint32_t delay) {
    double deadline = clockMS() + delay;
    if (alarmTimer && deadline >= alarmTime) return;
    [alarmTimer invalidate];
    alarmTime = deadline;
    alarmTimer = [NSTimer timerWithTimeInterval:delay / 1000.0 repeats:NO block:^(__unused NSTimer *timer) {
        alarmTimer = nil;
        hb_receive(Tick, 0, 0, NULL, 0);
    }];
    [NSRunLoop.mainRunLoop addTimer:alarmTimer forMode:NSRunLoopCommonModes];
}

static void scheduleFrame(void) {
    if (preparingFrame || frameTimer || !started) return;
    if (!capturing && !(surface.window.occlusionState & NSWindowOcclusionStateVisible)) return;
#if HB_QA
    if (callbacks) requestMS = clockMS() - started;
#endif
    if (@available(macOS 14.0, *)) {
        displayLink.paused = NO;
    }
    // Some remote displays never issue display-link callbacks. Race each requested
    // frame with a single watchdog and cancel the loser. No work is scheduled at idle.
    NSInteger hz = surface.window.screen.maximumFramesPerSecond;
    frameTimer = [NSTimer timerWithTimeInterval:1.0 / (hz ?: 60) repeats:NO block:^(__unused NSTimer *timer) {
        [surface frameTick:NO];
    }];
    [NSRunLoop.mainRunLoop addTimer:frameTimer forMode:NSRunLoopCommonModes];
}

void hb_invalidate(void) {
    requested = fullDamage = YES;
    scheduleFrame();
}

void hb_damage(double x, double y, double width, double height) {
    if (fullDamage || !isfinite(x) || !isfinite(y) || !isfinite(width) || !isfinite(height) ||
        width <= 0 || height <= 0) return;
    NSRect rect = NSIntersectionRect(surface.bounds, NSMakeRect(x, y, width, height));
    if (NSIsEmptyRect(rect)) return;
    rect = NSIntegralRect(rect);
    for (NSUInteger i = 0; i < damageCount;) {
        if (NSContainsRect(damageRects[i], rect)) return;
        if (NSContainsRect(rect, damageRects[i])) {
            damageRects[i] = damageRects[--damageCount];
        } else {
            i++;
        }
    }
    if (damageCount == sizeof damageRects / sizeof damageRects[0]) {
        for (NSUInteger i = 0; i < damageCount; i++) rect = NSUnionRect(rect, damageRects[i]);
        damageCount = 0;
    }
    damageRects[damageCount++] = rect;
    requested = YES;
    scheduleFrame();
}

void hb_frame_next(void) {
    animationRequested = YES;
    scheduleFrame();
}

void hb_drag(void) { dragRequested = YES; }

uint32_t hb_capture(uint32_t enabled) {
    // AppKit routes the rest of a press to the original view, even beyond
    // the window. No second monitor or event loop is needed for capture.
    if (!enabled) {
        if (surface.press == CapturedPress) surface.press = NoPress;
        return 1;
    }
    if (surface.press == NoPress || dragRequested) return 0;
    surface.press = CapturedPress;
    return 1;
}

void hb_title(const uint8_t *text, size_t len) {
    NSWindow *window = surface.window;
    NSString *title = len ? utf8(text, len) : NSProcessInfo.processInfo.processName;
    if (!window || [window.title isEqual:title]) return;
    window.title = title;
    NSAccessibilityPostNotification(window, NSAccessibilityTitleChangedNotification);
}

void hb_cursor(uint32_t kind) { cursor = kind; }

uint32_t hb_language(uint8_t *out, size_t capacity) {
    NSString *language = NSLocale.preferredLanguages.firstObject;
    NSData *bytes = [language dataUsingEncoding:NSUTF8StringEncoding];
    if (!out || !bytes.length || bytes.length > capacity || bytes.length > UINT32_MAX) return 0;
    [bytes getBytes:out length:bytes.length];
    return (uint32_t)bytes.length;
}

uint32_t hb_clipboard(const uint8_t *text, size_t len) {
    if (!len) return 0;
    NSPasteboard *board = NSPasteboard.generalPasteboard;
    [board clearContents];
    return [board setString:utf8(text, len) forType:NSPasteboardTypeString];
}

// Requests are allocated on the main thread. This counter outlives any
// individual view, including a new Settings instance after an account switch.
uint32_t hb_clipboard_id(void) {
    static uint32_t next = 0x40000000;
    return next < 0x80000000 ? next++ : 0;
}

uint32_t hb_clipboard_request(const uint8_t *text, size_t length, uint32_t identifier) {
    if (!started || !identifier || !text || !length) return 0;
    // The FFI buffer belongs to this call. Validate and retain an immutable
    // copy until AppKit writes it after the current event has unwound.
    NSString *value = [[NSString alloc] initWithBytes:text length:length encoding:NSUTF8StringEncoding];
    if (!value) return 0;
    dispatch_async(dispatch_get_main_queue(), ^{
        NSPasteboard *board = NSPasteboard.generalPasteboard;
        [board clearContents];
        BOOL success = [board setString:value forType:NSPasteboardTypeString];
        hb_receive(ClipboardResult, identifier, success ? 1 : 0, NULL, 0);
    });
    return 1;
}

@implementation HBSurface
- (BOOL)isFlipped { return YES; }
// Keep clicks under the transparent title bar. Only a drag explicitly
// requested by the content's mouseDown handler should move the window.
- (BOOL)mouseDownCanMoveWindow { return NO; }
- (BOOL)acceptsFirstResponder { return YES; }
- (BOOL)acceptsFirstMouse:(NSEvent *)event { return YES; }
- (void)displayLinkFired:(id)sender { [self frameTick:YES]; }
- (void)frameTick:(BOOL)fromDisplay {
    if (!frameTimer || preparingFrame) return;
    if (fromDisplay) linkFrames++; else timerFrames++;
#if HB_QA
    if (callbacks && callbacks.count < 32768) {
        [callbacks addObject:@[@(fromDisplay ? 1 : 2), @(requestMS), @(clockMS() - started)]];
    }
#endif
    if (@available(macOS 14.0, *)) displayLink.paused = YES;
    [frameTimer invalidate];
    frameTimer = nil;
    if (!started || (!capturing && !(self.window.occlusionState & NSWindowOcclusionStateVisible))) return;
    // Coalesce changes made by the frame callback into this paint. A new
    // frame request from that callback belongs to the next display tick.
    BOOL animate = animationRequested;
    animationRequested = NO;
    preparingFrame = YES;
    hb_receive(animate ? Frame : Tick, 0, 0, NULL, 0);
    preparingFrame = NO;
    if (animationRequested) scheduleFrame();
    if (!requested && !animate) return;
    if (fullDamage || !damageCount) self.needsDisplay = YES;
    else for (NSUInteger i = 0; i < damageCount; i++) [self setNeedsDisplayInRect:damageRects[i]];
    requested = fullDamage = NO;
    damageCount = 0;
    if (capturing && !(self.window.occlusionState & NSWindowOcclusionStateVisible)) [self displayIfNeeded];
}
- (void)drawRect:(NSRect)dirtyRect {
    if (!started || insideBlood) return;
    insideBlood = YES;
    if (drawCount == 0) markLaunch(@"firstDraw");
    double begin = draws ? clockMS() - started : 0;
#if HB_QA
    beginPaintCapture();
#endif
    canvas = NSGraphicsContext.currentContext.CGContext;
    cursor = 0;
    hb_draw();
    checkExport();
    while (clipDepth) hb_restore();
    // An undamaged image remains visible even when the app skips its draw call.
    if (previousImages.count || grainActive || faceEnabled || faceVisible.count) {
        const NSRect *regions = NULL;
        NSInteger count = 0;
        [self getRectsBeingDrawn:&regions count:&count];
        BOOL full = count <= 1 && NSContainsRect(dirtyRect, self.bounds);
        if (!full && previousImages.count) retainUndamagedImages();
        finishGrain(full);
        finishFaces(full);
    }
    finishImages();
    canvas = NULL;
#if HB_QA
    endPaintCapture();
#endif
    insideBlood = NO;
    drawCount++;
    if (draws && draws.count < 32768) [draws addObject:@[@(begin), @(clockMS() - started)]];
    if (self.window.keyWindow && NSPointInRect(self.pointer, self.bounds)) {
        NSCursor *next = cursor == 1 ? NSCursor.pointingHandCursor : cursor == 2 ? NSCursor.IBeamCursor :
                         cursor == 3 ? NSCursor.resizeLeftRightCursor : NSCursor.arrowCursor;
        if (next != NSCursor.currentCursor) [next set];
    }
}
- (void)viewDidChangeEffectiveAppearance {
    [super viewDidChangeEffectiveAppearance];
    hb_receive(Resize, 0, 0, NULL, 0);
}
- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (_tracking) [self removeTrackingArea:_tracking];
    _tracking = [[NSTrackingArea alloc] initWithRect:NSZeroRect options:NSTrackingInVisibleRect |
                 NSTrackingActiveInKeyWindow | NSTrackingMouseMoved | NSTrackingMouseEnteredAndExited
                 owner:self userInfo:nil];
    [self addTrackingArea:_tracking];
}
- (void)pointerEvent:(NSEvent *)event kind:(uint32_t)kind {
    _pointer = [self convertPoint:event.locationInWindow fromView:nil];
    double unit = kind == Scroll ? (event.hasPreciseScrollingDeltas ? -1 : -16) : 0;
    uint32_t mods = modifiers(event.modifierFlags);
    if (event.type == NSEventTypeRightMouseDown || event.type == NSEventTypeRightMouseUp ||
        event.type == NSEventTypeRightMouseDragged) mods |= 1u << 16;
    input(kind, unit ? unit * event.scrollingDeltaX : 0, unit ? unit * event.scrollingDeltaY : 0,
          mods, nil, -1);
}
- (void)mouseDown:(NSEvent *)event {
    [self cancelPress];
    _press = PrimaryPress;
    dragRequested = NO;
    [self pointerEvent:event kind:Down];
    BOOL drag = dragRequested && _press == PrimaryPress;
    dragRequested = NO;
    if (drag) {
        // Hand off only after Blood returns. A release may never arrive.
        _press = NoPress;
        [self.window performWindowDragWithEvent:event];
    }
}
- (void)cancelPress {
    if (_press == NoPress) return;
    _press = NoPress;
    hb_receive(PointerCancel, 0, 0, NULL, 0);
}
- (void)mouseUp:(NSEvent *)event {
    if (_press == NoPress) return;
    _press = NoPress;
    [self pointerEvent:event kind:Up];
}
- (void)mouseDragged:(NSEvent *)event {
    if (_press != NoPress) [self pointerEvent:event kind:Move];
}
- (void)rightMouseDown:(NSEvent *)event { [self pointerEvent:event kind:Down]; }
- (void)rightMouseUp:(NSEvent *)event { [self pointerEvent:event kind:Up]; }
- (void)rightMouseDragged:(NSEvent *)event { [self pointerEvent:event kind:Move]; }
- (void)mouseMoved:(NSEvent *)event { [self pointerEvent:event kind:Move]; }
- (void)mouseEntered:(NSEvent *)event { [self pointerEvent:event kind:Move]; }
- (void)mouseExited:(NSEvent *)event { [self pointerEvent:event kind:Move]; [NSCursor.arrowCursor set]; }
- (void)scrollWheel:(NSEvent *)event { [self pointerEvent:event kind:Scroll]; }

static NSString *keyName(NSEvent *event) {
    switch (event.keyCode) {
        case 36: case 76: return @"Enter";
        case 48: return @"Tab";
        case 51: return @"Backspace";
        case 53: return @"Escape";
        case 115: return @"Home";
        case 116: return @"PageUp";
        case 117: return @"Delete";
        case 119: return @"End";
        case 121: return @"PageDown";
        case 123: return @"ArrowLeft";
        case 124: return @"ArrowRight";
        case 125: return @"ArrowDown";
        case 126: return @"ArrowUp";
        default: return event.charactersIgnoringModifiers;
    }
}
- (BOOL)performKeyEquivalent:(NSEvent *)event {
    if (!(event.modifierFlags & NSEventModifierFlagCommand)) return [super performKeyEquivalent:event];
    NSString *key = keyName(event).lowercaseString;
    if ([@[@"q", @"w", @"m", @"h"] containsObject:key]) return NO;
    if ([key isEqual:@"v"]) [self paste:nil];
    else [self keyDown:event];
    return YES;
}
- (void)paste:(id)sender {
    NSString *s = [NSPasteboard.generalPasteboard stringForType:NSPasteboardTypeString];
    if (s.length) [self insertText:s replacementRange:NSMakeRange(NSNotFound, 0)];
}
- (void)keyDown:(NSEvent *)event {
    BOOL composing = self.hasMarkedText;
    uint32_t mods = modifiers(event.modifierFlags);
    NSString *key = keyName(event);
    if (!composing && key.length) input(Key, 0, 0, mods, key, -1);
    if (composing || !(mods & (8 | 64))) [self interpretKeyEvents:@[event]];
}
- (void)doCommandBySelector:(SEL)selector { /* Procedural keys already went to Blood. */ }
- (void)insertText:(id)string replacementRange:(NSRange)range {
    [self unmarkText];
    NSString *value = [string isKindOfClass:NSAttributedString.class] ? [string string] : string;
    if (value.length) input(Text, 0, 0, 0, value, -1);
}
- (void)setMarkedText:(id)string selectedRange:(NSRange)selection replacementRange:(NSRange)range {
    self.marked = [string isKindOfClass:NSAttributedString.class] ? [string string] : string;
    _selection = selection;
}
- (void)unmarkText { _marked = nil; _selection = NSMakeRange(0, 0); }
- (BOOL)hasMarkedText { return _marked.length > 0; }
- (NSRange)markedRange { return NSMakeRange(self.hasMarkedText ? 0 : NSNotFound, _marked.length); }
- (NSRange)selectedRange { return _selection; }
- (NSArray *)validAttributesForMarkedText { return @[]; }
- (NSAttributedString *)attributedSubstringForProposedRange:(NSRange)range actualRange:(NSRangePointer)actual {
    if (!_marked || NSMaxRange(range) > _marked.length) return nil;
    if (actual) *actual = range;
    return [[NSAttributedString alloc] initWithString:[_marked substringWithRange:range]];
}
- (NSUInteger)characterIndexForPoint:(NSPoint)point { return NSNotFound; }
- (NSRect)firstRectForCharacterRange:(NSRange)range actualRange:(NSRangePointer)actual {
    if (actual) *actual = range;
    NSRect rect = NSMakeRect(MAX(0, _pointer.x), MAX(0, _pointer.y), 1, 16);
    return [self.window convertRectToScreen:[self convertRect:rect toView:nil]];
}
@end

static NSPoint buttonCenter(NSButton *button) {
    return [surface convertPoint:NSMakePoint(NSMidX(button.bounds), NSMidY(button.bounds)) fromView:button];
}

static void alignControls(void) {
    NSWindow *window = surface.window;
    if (window.styleMask & NSWindowStyleMaskFullScreen) return;
    for (NSUInteger i = NSWindowCloseButton; i <= NSWindowZoomButton; i++) {
        NSButton *button = [window standardWindowButton:i];
        NSPoint center = buttonCenter(button);
        NSPoint target = [surface convertPoint:NSMakePoint(20 + 20 * i, 20) toView:button.superview];
        if (center.y != 20 || center.x != 20 + 20 * i) {
            [button setFrameOrigin:NSMakePoint(target.x - NSWidth(button.frame) / 2, target.y - NSHeight(button.frame) / 2)];
        }
    }
}

#include "Capture.h"

static void installMenus(void) {
    NSMenu *bar = [NSMenu new];
    NSMenu *app = [NSMenu new];
    [bar addItemWithTitle:@"" action:NULL keyEquivalent:@""].submenu = app;
    NSString *name = NSProcessInfo.processInfo.processName;
    [app addItemWithTitle:[@"Hide " stringByAppendingString:name] action:@selector(hide:) keyEquivalent:@"h"];
    [app addItemWithTitle:[@"Quit " stringByAppendingString:name] action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenu *edit = [[NSMenu alloc] initWithTitle:@"Edit"];
    [bar addItemWithTitle:@"" action:NULL keyEquivalent:@""].submenu = edit;
    [edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    NSMenu *window = [[NSMenu alloc] initWithTitle:@"Window"];
    [bar addItemWithTitle:@"" action:NULL keyEquivalent:@""].submenu = window;
    [window addItemWithTitle:@"Minimize" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    [window addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    NSApp.mainMenu = bar;
}

@interface HBApplication : NSObject <NSApplicationDelegate, NSWindowDelegate>
@property (strong) NSWindow *window;
@property BOOL preferencesReady;
@property BOOL terminating;
@property BOOL localePending;
@end

@implementation HBApplication
- (void)localeDidChange:(NSNotification *)note {
    // Foundation can post on any thread. Collapse a burst into a single
    // main-queue event after the current update or draw has returned.
    @synchronized (self) {
        if (_localePending) return;
        _localePending = YES;
    }
    dispatch_async(dispatch_get_main_queue(), ^{
        @synchronized (self) { self->_localePending = NO; }
        if (!self.terminating) hb_receive(LocaleChanged, 0, 0, NULL, 0);
    });
}
- (void)applicationWillFinishLaunching:(NSNotification *)note {
    markLaunch(@"willFinish");
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(localeDidChange:)
        name:NSCurrentLocaleDidChangeNotification object:nil];
    hb_preferences_preload(^{
        markLaunch(@"preferencesReady");
        self.preferencesReady = YES;
        [self presentWhenReady];
    });
}
- (void)applicationDidFinishLaunching:(NSNotification *)note {
    markLaunch(@"delegate");
    installMenus();
    markLaunch(@"menus");
    CGFloat w = options[@"HAPPY_BLOOD_WIDTH"].integerValue ?: 1280;
    CGFloat h = options[@"HAPPY_BLOOD_HEIGHT"].integerValue ?: 800;
    NSRect rect = NSMakeRect(0, 0, MIN(MAX(w, 720), 8192), MIN(MAX(h, 500), 8192));
    NSWindowStyleMask style = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable |
                              NSWindowStyleMaskResizable | NSWindowStyleMaskFullSizeContentView;
    _window = [[NSWindow alloc] initWithContentRect:rect styleMask:style backing:NSBackingStoreBuffered defer:NO];
    markLaunch(@"window");
    _window.releasedWhenClosed = NO;
    _window.restorable = NO;
    _window.tabbingMode = NSWindowTabbingModeDisallowed;
    _window.title = NSProcessInfo.processInfo.processName;
    _window.titleVisibility = NSWindowTitleHidden;
    _window.titlebarAppearsTransparent = YES;
    _window.titlebarSeparatorStyle = NSTitlebarSeparatorStyleNone;
    _window.contentMinSize = NSMakeSize(720, 500);
    _window.acceptsMouseMovedEvents = YES;
    NSString *theme = options[@"HAPPY_BLOOD_THEME"];
    if ([theme isEqual:@"light"]) _window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
    if ([theme isEqual:@"dark"]) _window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    surface = [[HBSurface alloc] initWithFrame:rect];
    surface.pointer = NSMakePoint(-1, -1);
    _window.contentView = surface;
    [_window center];
    _window.delegate = self;
    [_window makeFirstResponder:surface];
    if (@available(macOS 14.0, *)) {
        displayLink = [surface displayLinkWithTarget:surface selector:@selector(displayLinkFired:)];
        displayLink.paused = YES;
        [displayLink addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
    }
    [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(windowDidResize:)
         name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification object:nil];
    markLaunch(@"view");
    prepareCapture();
    [self presentWhenReady];
}
- (void)presentWhenReady {
    // AppKit and the preferences queue may finish in either order. Until both
    // are ready, leave the window unordered and suppress all Blood callbacks.
    if (!_preferencesReady || !surface || started || _terminating) return;
    _window.backgroundColor = launchBackground();
    started = clockMS();
    hb_receive(Resize, 0, 0, NULL, 0);
    markLaunch(@"firstEvent");
    [_window makeKeyAndOrderFront:nil];
    markLaunch(@"orderFront");
    alignControls();
    if (@available(macOS 14.0, *)) [NSApp activate];
    else [NSApp activateIgnoringOtherApps:YES];
    markLaunch(@"activate");
    surface.needsDisplay = YES;
    scheduleCapture();
}
- (void)windowDidResize:(NSNotification *)note {
    alignControls();
    if ([note.name isEqual:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification]) refreshFaceMotion(NO);
    hb_receive(Resize, 0, 0, NULL, 0);
}
- (void)windowDidChangeBackingProperties:(NSNotification *)note { [self windowDidResize:note]; }
- (void)windowDidEnterFullScreen:(NSNotification *)note { [self windowDidResize:note]; }
- (void)windowDidExitFullScreen:(NSNotification *)note { [self windowDidResize:note]; }
- (void)windowDidBecomeKey:(NSNotification *)note { hb_receive(Focus, 0, 0, NULL, 0); }
- (void)windowDidResignKey:(NSNotification *)note {
    [surface cancelPress];
    hb_receive(Blur, 0, 0, NULL, 0);
}
- (void)applicationDidResignActive:(NSNotification *)note { [surface cancelPress]; }
- (void)windowWillClose:(NSNotification *)note { [surface cancelPress]; releaseGrain(); releaseFaces(); }
- (void)windowDidChangeOcclusionState:(NSNotification *)note {
    faceVisibilityChanged();
    if (requested || animationRequested) scheduleFrame();
}
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)app {
    if (!_terminating) {
        _terminating = YES;
        releaseFaces();
        [NSNotificationCenter.defaultCenter removeObserver:self name:NSCurrentLocaleDidChangeNotification object:nil];
        [surface cancelPress];
        if (_window) hb_receive(Blur, 0, 0, NULL, 0);
        started = 0;
        hb_preferences_flush(^{ [app replyToApplicationShouldTerminate:YES]; });
    }
    return NSTerminateLater;
}
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }
@end

int main(void) {
    @autoreleasepool {
        launched = clockMS();
        options = NSProcessInfo.processInfo.environment;
        if (options[@"HAPPY_BLOOD_PROFILE"].isAbsolutePath && options[@"HAPPY_BLOOD_DIAGNOSTICS"].isAbsolutePath) {
            launchStages = [NSMutableDictionary dictionary];
        }
        markLaunch(@"init");
        NSApplication *app = NSApplication.sharedApplication;
        markLaunch(@"app");
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        markLaunch(@"policy");
        __attribute__((objc_precise_lifetime)) HBApplication *delegate = [HBApplication new];
        app.delegate = delegate;
        markLaunch(@"run");
        [app run];
    }
    return 0;
}
