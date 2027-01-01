// Metal worker for Desktop's five generated avatar effects. No user input,
// network access or dynamic source. The assets are fixed bundle resources.
#import <Metal/Metal.h>

enum { HBFaceCount = 200, HBFaceLimit = 32, HBFaceSize = 512, HBFaceAtlas = 2048 };
typedef struct {
    uint16_t index, pixels;
    CGRect rect;
} HBFace;
typedef struct {
    HBFace item[HBFaceLimit];
    unsigned count;
} HBFaceBatch;
typedef struct {
    float color[4][4], layout[4];
    float angle, phase, effect, time;
    float size, grain, originX, originY;
} HBFaceUniforms;

// All mutable GPU objects are confined to a single serial queue.
static HBFaceUniforms facePresets[HBFaceCount];
static id<MTLDevice> faceDevice;
static id<MTLCommandQueue> faceQueue;
static id<MTLRenderPipelineState> facePipeline;
static id<MTLTexture> faceTarget;

static BOOL faceValues(NSArray *values, unsigned count, float *dest) {
    if (![values isKindOfClass:NSArray.class] || values.count != count) return NO;
    for (unsigned i = 0; i < count; i++) {
        if (![values[i] isKindOfClass:NSNumber.class]) return NO;
        dest[i] = [values[i] floatValue];
        if (!isfinite(dest[i])) return NO;
    }
    return YES;
}

static BOOL readFaces(void) {
    NSData *data = [NSData dataWithContentsOfURL:asset(@"avatars/shader/table.json")];
    if (!data.length || data.length > 128 * 1024) return NO;
    NSArray *rows = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![rows isKindOfClass:NSArray.class] || rows.count != HBFaceCount) return NO;
    NSArray *effects = @[@"linear", @"thermal", @"topography", @"plasma", @"radial"];
    for (unsigned i = 0; i < HBFaceCount; i++) {
        HBFaceUniforms *p = facePresets + i;
        NSDictionary *row = rows[i];
        if (![row isKindOfClass:NSDictionary.class] || ![row[@"effect"] isKindOfClass:NSString.class] ||
            ![row[@"phase"] isKindOfClass:NSNumber.class] || ![row[@"angle"] isKindOfClass:NSNumber.class]) return NO;
        NSUInteger effect = [effects indexOfObject:row[@"effect"]];
        NSArray *colors = row[@"colors"];
        if (effect == NSNotFound || ![colors isKindOfClass:NSArray.class] || colors.count != 4 ||
            !faceValues(row[@"layout"], 4, p->layout) || p->layout[3] <= 0) return NO;
        for (unsigned c = 0; c < 4; c++) if (!faceValues(colors[c], 3, p->color[c])) return NO;
        p->angle = [row[@"angle"] floatValue];
        p->phase = [row[@"phase"] floatValue];
        p->effect = effect;
        if (!isfinite(p->angle) || !isfinite(p->phase)) return NO;
    }
    return YES;
}

static void clearFaceRenderer(void) {
    faceTarget = nil;
    facePipeline = nil;
    faceQueue = nil;
    faceDevice = nil;
}

static BOOL prepareFaces(void) {
    if (facePipeline) return YES;
    faceDevice = MTLCreateSystemDefaultDevice();
    if (!faceDevice || !readFaces()) return NO;
    faceQueue = [faceDevice newCommandQueueWithMaxCommandBufferCount:1];
    NSString *code = [NSString stringWithContentsOfURL:asset(@"avatars/shader/Generated.metal")
                                             encoding:NSUTF8StringEncoding error:nil];
    if (!faceQueue || !code.length) return NO;
    MTLCompileOptions *options = [MTLCompileOptions new];
    options.mathMode = MTLMathModeSafe;
    options.mathFloatingPointFunctions = MTLMathFloatingPointFunctionsPrecise;
    NSError *error = nil;
    id<MTLLibrary> library = [faceDevice newLibraryWithSource:code options:options error:&error];
    MTLRenderPipelineDescriptor *desc = [MTLRenderPipelineDescriptor new];
    desc.vertexFunction = [library newFunctionWithName:@"faceVertex"];
    desc.fragmentFunction = [library newFunctionWithName:@"faceFragment"];
    desc.colorAttachments[0].pixelFormat = MTLPixelFormatBGRA8Unorm;
    if (desc.vertexFunction && desc.fragmentFunction) {
        facePipeline = [faceDevice newRenderPipelineStateWithDescriptor:desc error:&error];
    }
#if HB_FACE_TEST
    if (!facePipeline) NSLog(@"Metal error %@", error);
#endif
    return facePipeline != nil;
}

static void freeFaceAtlas(void *info, const void *bytes, size_t length) {
    (void)bytes;
    (void)length;
    CFRelease(info);
}

// Same descending-size shelves as the Desktop worker. A single pass and
// buffer copy service the entire batch, including subpixel-size callers.
static NSArray *renderFaces(HBFaceBatch batch, double seconds) {
    if (!batch.count || batch.count > HBFaceLimit || !prepareFaces()) return nil;
    unsigned x = 0, y = 0, shelf = 0, width = 0;
    CGRect rects[HBFaceLimit];
    for (unsigned i = 0; i < batch.count; i++) {
        HBFace tile = batch.item[i];
        unsigned n = tile.pixels;
        if (!n || n > HBFaceSize || tile.index >= HBFaceCount) return nil;
        if (x + n > HBFaceAtlas) { y += shelf; x = shelf = 0; }
        rects[i] = CGRectMake(x, y, n, n);
        x += n;
        shelf = MAX(shelf, n);
        width = MAX(width, x);
    }
    unsigned height = y + shelf;
    if (width > HBFaceAtlas || height > 4096) return nil;
    if (faceTarget.width != width || faceTarget.height != height) {
        MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm
            width:width height:height mipmapped:NO];
        d.storageMode = MTLStorageModePrivate;
        d.usage = MTLTextureUsageRenderTarget;
        faceTarget = [faceDevice newTextureWithDescriptor:d];
    }
    size_t stride = ((width + 63) & ~63u) * 4, bytes = height * stride;
    id<MTLBuffer> output = [faceDevice newBufferWithLength:bytes options:MTLResourceStorageModeShared];
    id<MTLCommandBuffer> job = faceQueue.commandBuffer;
    if (!faceTarget || !output || !job) return nil;
    MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
    pass.colorAttachments[0].texture = faceTarget;
    pass.colorAttachments[0].loadAction = MTLLoadActionClear;
    pass.colorAttachments[0].storeAction = MTLStoreActionStore;
    id<MTLRenderCommandEncoder> encoder = [job renderCommandEncoderWithDescriptor:pass];
    if (!encoder) return nil;
    [encoder setRenderPipelineState:facePipeline];
    for (unsigned i = 0; i < batch.count; i++) {
        HBFace tile = batch.item[i];
        unsigned n = tile.pixels;
        HBFaceUniforms p = facePresets[tile.index];
        p.originX = rects[i].origin.x;
        p.originY = rects[i].origin.y;
        p.time = p.phase + seconds * (tile.rect.size.width <= 48 ? 1 : 0.75);
        p.size = n;
        p.grain = 0.07 * MIN(1.0, n / 384.0);
        [encoder setViewport:(MTLViewport){p.originX, p.originY, n, n, 0, 1}];
        [encoder setScissorRect:(MTLScissorRect){(NSUInteger)p.originX, (NSUInteger)p.originY, n, n}];
        [encoder setFragmentBytes:&p length:sizeof p atIndex:0];
        [encoder drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
    }
    [encoder endEncoding];
    id<MTLBlitCommandEncoder> copy = job.blitCommandEncoder;
    if (!copy) return nil;
    [copy copyFromTexture:faceTarget sourceSlice:0 sourceLevel:0 sourceOrigin:MTLOriginMake(0, 0, 0)
        sourceSize:MTLSizeMake(width, height, 1) toBuffer:output destinationOffset:0
        destinationBytesPerRow:stride destinationBytesPerImage:bytes];
    [copy endEncoding];
    [job commit];
    [job waitUntilCompleted];
    if (job.status != MTLCommandBufferStatusCompleted || !output.contents) return nil;
#if HB_FACE_TEST
    faceJobMetrics((job.GPUEndTime - job.GPUStartTime) * 1000, bytes);
#endif
    void *owner = (__bridge_retained void *)output;
    CGDataProviderRef data = CGDataProviderCreateWithData(owner, output.contents, bytes, freeFaceAtlas);
    if (!data) { CFRelease(owner); return nil; }
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGImageRef atlas = CGImageCreate(width, height, 8, 32, stride, space,
        kCGBitmapByteOrder32Little | kCGImageAlphaPremultipliedFirst, data, NULL, false, kCGRenderingIntentDefault);
    CGColorSpaceRelease(space);
    CGDataProviderRelease(data);
    if (!atlas) return nil;
    NSMutableArray *images = [NSMutableArray arrayWithCapacity:batch.count];
    for (unsigned i = 0; i < batch.count; i++) {
        CGImageRef image = CGImageCreateWithImageInRect(atlas, rects[i]);
        if (!image) break;
        [images addObject:CFBridgingRelease(image)];
    }
    CGImageRelease(atlas);
    return images.count == batch.count ? images : nil;
}
