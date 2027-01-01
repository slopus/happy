// A fixed, bundled two-pass effect. Only the worker queue touches Metal.
#import <Metal/Metal.h>

typedef struct {
    float time, scale;
    uint32_t width, height, colors[5];
} HBGrainInput;

// Serial worker state. The first pass depends only on the backing dimensions.
static id<MTLDevice> grainDevice;
static id<MTLCommandQueue> grainCommands;
static id<MTLComputePipelineState> grainFieldPass, grainColorPass;
static id<MTLBuffer> grainField;
static uint32_t grainWidth, grainHeight;

static BOOL prepareGrain(void) {
    if (grainFieldPass && grainColorPass) return YES;
    grainDevice = MTLCreateSystemDefaultDevice();
    if (!grainDevice) return NO;
    grainCommands = [grainDevice newCommandQueueWithMaxCommandBufferCount:1];
    NSURL *file = asset(@"auth/Grain.metal");
    NSString *source = [NSString stringWithContentsOfURL:file encoding:NSUTF8StringEncoding error:nil];
    if (!grainCommands || !source.length) return NO;
    MTLCompileOptions *options = [MTLCompileOptions new];
    options.mathMode = MTLMathModeSafe;
    options.mathFloatingPointFunctions = MTLMathFloatingPointFunctionsPrecise;
    id<MTLLibrary> library = [grainDevice newLibraryWithSource:source options:options error:nil];
    id<MTLFunction> field = [library newFunctionWithName:@"skyField"];
    id<MTLFunction> color = [library newFunctionWithName:@"skyShade"];
    if (!field || !color) return NO;
    grainFieldPass = [grainDevice newComputePipelineStateWithFunction:field error:nil];
    grainColorPass = [grainDevice newComputePipelineStateWithFunction:color error:nil];
    return grainFieldPass && grainColorPass;
}

static BOOL encodeGrain(id<MTLCommandBuffer> job, id<MTLComputePipelineState> pipeline,
                        HBGrainInput input, id<MTLBuffer> output) {
    id<MTLComputeCommandEncoder> pass = job.computeCommandEncoder;
    if (!pass) return NO;
    [pass setComputePipelineState:pipeline];
    [pass setBytes:&input length:sizeof input atIndex:0];
    [pass setBuffer:grainField offset:0 atIndex:1];
    if (output) [pass setBuffer:output offset:0 atIndex:2];
    // Both kernels check their bounds. Partial groups cover odd-sized views.
    [pass dispatchThreadgroups:MTLSizeMake((input.width + 15) / 16, (input.height + 7) / 8, 1)
         threadsPerThreadgroup:MTLSizeMake(16, 8, 1)];
    [pass endEncoding];
    return YES;
}

static void releaseGrainPixels(void *context, const void *data, size_t size) {
    (void)data;
    (void)size;
    CFRelease(context);
}

static CGImageRef renderGrain(HBGrainInput input) CF_RETURNS_RETAINED {
    if (!prepareGrain()) return NULL;
    NSUInteger bytes = (NSUInteger)input.width * input.height * 4;
    id<MTLCommandBuffer> job = grainCommands.commandBuffer;
    if (!grainField || grainWidth != input.width || grainHeight != input.height) {
        grainField = nil;
        grainField = [grainDevice newBufferWithLength:bytes options:MTLResourceStorageModePrivate];
        if (!grainField || !encodeGrain(job, grainFieldPass, input, nil)) return NULL;
        grainWidth = input.width;
        grainHeight = input.height;
    }
    id<MTLBuffer> output = [grainDevice newBufferWithLength:bytes options:MTLResourceStorageModeShared];
    if (!output || !encodeGrain(job, grainColorPass, input, output)) return NULL;
    [job commit];
    [job waitUntilCompleted];
    if (job.status != MTLCommandBufferStatusCompleted || !output.contents) return NULL;

    // The image owns the completed output buffer. The GPU never writes it again.
    void *owner = (__bridge_retained void *)output;
    CGDataProviderRef data = CGDataProviderCreateWithData(owner, output.contents, bytes, releaseGrainPixels);
    if (!data) { CFRelease(owner); return NULL; }
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGImageRef image = CGImageCreate(input.width, input.height, 8, 32, input.width * 4, space,
        kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little, data, NULL, false, kCGRenderingIntentDefault);
    CGColorSpaceRelease(space);
    CGDataProviderRelease(data);
    return image;
}

// Main-thread state. One job, one replaceable request and one displayed image.
static dispatch_queue_t grainWorker;
static HBGrainInput grainWanted, grainDisplayed;
static CGImageRef grainImage;
static NSUInteger grainEpoch;
static BOOL grainBusy, grainActive, grainTouched, grainDisabled;

static BOOL grainMatches(HBGrainInput a, HBGrainInput b) {
    return a.width == b.width && a.height == b.height && a.scale == b.scale &&
           !memcmp(a.colors, b.colors, sizeof a.colors);
}

static void clearGrainWorker(void) {
    dispatch_async(grainWorker, ^{
        grainField = nil;
        grainFieldPass = grainColorPass = nil;
        grainCommands = nil;
        grainDevice = nil;
    });
}

static void releaseGrain(void) {
    if (!grainActive) return;
    grainActive = NO;
    grainEpoch++;
    if (grainImage) { CGImageRelease(grainImage); grainImage = NULL; }
    // A busy job owns its cleanup. Rapid transitions cannot queue one
    // teardown per paint while the first pipeline is compiling.
    if (!grainBusy) clearGrainWorker();
}

static void finishGrain(BOOL fullPaint) {
    if (fullPaint && !grainTouched) releaseGrain();
    grainTouched = NO;
}

static void submitGrain(void) {
    if (grainBusy || !grainActive) return;
    if (grainImage && grainMatches(grainDisplayed, grainWanted) && grainDisplayed.time == grainWanted.time) return;
    if (!grainWorker) grainWorker = dispatch_queue_create("app.graphics.grain", DISPATCH_QUEUE_SERIAL);
    HBGrainInput input = grainWanted;
    NSUInteger epoch = grainEpoch;
    grainBusy = YES;
    dispatch_async(grainWorker, ^{ @autoreleasepool {
        CGImageRef image = renderGrain(input);
        dispatch_async(dispatch_get_main_queue(), ^{
            grainBusy = NO;
            if (!grainActive || epoch != grainEpoch) {
                if (image) CGImageRelease(image);
                clearGrainWorker();
                submitGrain();
                return;
            }
            if (!image) {
                BOOL redraw = grainImage != NULL;
                grainDisabled = YES;
                releaseGrain();
                if (redraw) hb_invalidate();
                return;
            }
            if (grainMatches(input, grainWanted) && (grainWanted.time != 0 || input.time == 0)) {
                BOOL first = !grainImage || !grainMatches(grainDisplayed, input);
                if (grainImage) CGImageRelease(grainImage);
                grainImage = image;
                grainDisplayed = input;
                // Motion has its own display clock. Only wake for first use
                // or when the last static frame replaces a moving one.
                if (first || (input.time == 0 && grainWanted.time == 0)) hb_invalidate();
            } else {
                CGImageRelease(image);
            }
            submitGrain();
        });
    }});
}

uint32_t hb_grain(double width, double height, double scale, double seconds, uint32_t base,
                  uint32_t c0, uint32_t c1, uint32_t c2, uint32_t c3) {
    double w = round(width * scale), h = round(height * scale);
    if (grainDisabled || !canvas || !isfinite(scale) || scale <= 0 || scale > FLT_MAX ||
        !isfinite(seconds) || seconds < 0 || seconds > FLT_MAX || !(w >= 1 && h >= 1 && w * h <= 4194304)) {
        releaseGrain();
        return 0;
    }
    grainWanted = (HBGrainInput){seconds, scale, (uint32_t)w, (uint32_t)h, {base, c0, c1, c2, c3}};
    grainActive = grainTouched = YES;
    submitGrain();
    if (!grainImage || !grainMatches(grainDisplayed, grainWanted)) return 0;
    CGContextSaveGState(canvas);
    CGContextTranslateCTM(canvas, 0, height);
    CGContextScaleCTM(canvas, 1, -1);
    CGContextDrawImage(canvas, CGRectMake(0, 0, width, height), grainImage);
    CGContextRestoreGState(canvas);
    return 1;
}
