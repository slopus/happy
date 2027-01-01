#pragma once
#import <ImageIO/ImageIO.h>

// Private to IO.m. The caller owns the handle and the association between a
// validated server or account credential and the exact endpoint it supplies.
static BOOL avatarEndpoint(NSString *input) {
    if (!input || input.length > 1024) return NO;
    static NSRegularExpression *allowed;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSString *node = @"(?!api\\.)[a-z0-9][a-z0-9-]{1,30}[a-z0-9]\\.happy-clusters\\.com/v0/(?:(?:node|(?:tasks|bots|sidebar/folders|messaging/channels)/[a-z][a-z0-9]{1,95})/avatar\\?size=64&theme=(?:light|dark)|users/(?:[a-z][a-z0-9]{1,95}|ext_[a-z0-9]{1,64})/photo)";
        NSString *account = @"api\\.happy-clusters\\.com/v1/servers/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/image\\?v=[0-9a-f]{64}";
        allowed = [NSRegularExpression regularExpressionWithPattern:
            [NSString stringWithFormat:@"\\Ahttps://(?:%@|%@)\\z", node, account] options:0 error:nil];
    });
    return [allowed firstMatchInString:input options:0 range:NSMakeRange(0, input.length)] != nil;
}

static CGImageRef avatarDecode(NSData *data) CF_RETURNS_RETAINED {
    if (!data.length || data.length > MiB) return NULL;
    NSDictionary *options = @{(__bridge id)kCGImageSourceShouldCache:@NO};
    CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)data, (__bridge CFDictionaryRef)options);
    if (!source) return NULL;
    NSString *type = (__bridge NSString *)CGImageSourceGetType(source);
    CGImageRef thumbnail = NULL;
    if (type && [@[@"public.png", @"public.jpeg", @"org.webmproject.webp"] containsObject:type] &&
        CGImageSourceGetStatus(source) == kCGImageStatusComplete) {
        NSDictionary *meta = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, NULL));
        NSUInteger w = [meta[(__bridge id)kCGImagePropertyPixelWidth] unsignedIntegerValue];
        NSUInteger h = [meta[(__bridge id)kCGImagePropertyPixelHeight] unsignedIntegerValue];
        if (w && h && w <= 4096 && h <= 4096 && w * h <= 4 * MiB) {
            size_t edge = MIN(MAX(w, h), (NSUInteger)ceil(108.0 * MAX(w, h) / MIN(w, h)));
            NSDictionary *thumb = @{(__bridge id)kCGImageSourceCreateThumbnailFromImageAlways:@YES,
                (__bridge id)kCGImageSourceCreateThumbnailWithTransform:@YES,
                (__bridge id)kCGImageSourceThumbnailMaxPixelSize:@(edge),
                (__bridge id)kCGImageSourceShouldCacheImmediately:@YES};
            thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)thumb);
        }
    }
    CFRelease(source);
    if (!thumbnail) return NULL;
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef bitmap = CGBitmapContextCreate(NULL, 108, 108, 8, 0, space, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(space);
    CGImageRef result = NULL;
    if (bitmap) {
        double w = CGImageGetWidth(thumbnail), h = CGImageGetHeight(thumbnail);
        double scale = 108 / MIN(w, h);
        CGContextSetInterpolationQuality(bitmap, kCGInterpolationHigh);
        CGContextDrawImage(bitmap, CGRectMake((108 - w * scale) / 2, (108 - h * scale) / 2, w * scale, h * scale), thumbnail);
        result = CGBitmapContextCreateImage(bitmap);
        CGContextRelease(bitmap);
    }
    CGImageRelease(thumbnail);
    return result;
}

// Loading previews follow the ThumbHash coefficients and channel truncation
// used by HappyCore. Only the pending handle may hold the resulting image.
typedef struct { unsigned nx, ny, width, height; BOOL alpha; } HBThumbShape;
static unsigned thumbTerms(unsigned nx, unsigned ny) {
    unsigned count = 0;
    for (unsigned y = 0; y < ny; y++) {
        for (unsigned x = y == 0; x * ny < nx * (ny - y); x++) count++;
    }
    return count;
}

static NSData *thumbBytes(NSString *base64, HBThumbShape *shape) {
    if (!base64.length || base64.length > 36) return nil;
    NSString *normalized = [[base64 stringByReplacingOccurrencesOfString:@"-" withString:@"+"]
                              stringByReplacingOccurrencesOfString:@"_" withString:@"/"];
    if (normalized.length % 4 && [normalized containsString:@"="]) return nil;
    while (normalized.length % 4) normalized = [normalized stringByAppendingString:@"="];
    NSData *bytes = [[NSData alloc] initWithBase64EncodedString:normalized options:0];
    if (bytes.length < 6 || ![[bytes base64EncodedStringWithOptions:0] isEqual:normalized]) return nil;
    const uint8_t *b = bytes.bytes;
    BOOL alpha = (b[2] & 128) != 0, landscape = (b[4] & 128) != 0;
    unsigned shortAxis = b[3] & 7, longAxis = alpha ? 5 : 7;
    if (!shortAxis || shortAxis > longAxis) return nil;
    unsigned w = landscape ? longAxis : shortAxis, h = landscape ? shortAxis : longAxis;
    unsigned nx = MAX(w, 3u), ny = MAX(h, 3u);
    unsigned terms = thumbTerms(nx, ny) + 10 + (alpha ? 14 : 0);
    if (bytes.length != 5u + alpha + (terms + 1) / 2) return nil;
    *shape = (HBThumbShape){nx, ny, (unsigned)round(32.0 * w / longAxis), (unsigned)round(32.0 * h / longAxis), alpha};
    return bytes;
}

static NSData *thumbPixels(NSData *bytes, HBThumbShape shape) {
    const uint8_t *b = bytes.bytes;
    unsigned head = b[0] | b[1] << 8 | b[2] << 16, color = b[3] | b[4] << 8;
    double dc[] = {(head & 63) / 63.0, ((head >> 6) & 63) / 31.5 - 1,
                   ((head >> 12) & 63) / 31.5 - 1, shape.alpha ? (b[5] & 15) / 15.0 : 1};
    double scale[] = {((head >> 18) & 31) / 31.0, ((color >> 3) & 63) / 63.0 * 1.25,
                      ((color >> 9) & 63) / 63.0 * 1.25, (b[5] >> 4) / 15.0};
    unsigned nx[] = {shape.nx, 3, 3, 5}, ny[] = {shape.ny, 3, 3, 5};
    struct { double amplitude; unsigned channel, x, y; } ac[48];
    unsigned count = 0;
    for (unsigned c = 0; c < (shape.alpha ? 4u : 3u); c++) {
        for (unsigned y = 0; y < ny[c]; y++) for (unsigned x = y == 0; x * ny[c] < nx[c] * (ny[c] - y); x++) {
            unsigned index = 5 + shape.alpha + count / 2;
            if (index >= bytes.length || count >= 48) return nil;
            unsigned n = (b[index] >> ((count & 1) * 4)) & 15;
            ac[count++] = (typeof(ac[0])){(n / 7.5 - 1) * scale[c], c, x, y};
        }
    }
    double fx[32][7], fy[32][7];
    for (unsigned k = 0; k < 7; k++) {
        for (unsigned x = 0; x < shape.width; x++) fx[x][k] = cos(M_PI / shape.width * (x + 0.5) * k);
        for (unsigned y = 0; y < shape.height; y++) fy[y][k] = 2 * cos(M_PI / shape.height * (y + 0.5) * k);
    }
    NSMutableData *result = [NSMutableData dataWithLength:4 * shape.width * shape.height];
    uint8_t *pixel = result.mutableBytes;
    for (unsigned y = 0; y < shape.height; y++) for (unsigned x = 0; x < shape.width; x++) {
        double value[4];
        memcpy(value, dc, sizeof(value));
        for (unsigned j = 0; j < count; j++) {
            value[ac[j].channel] += ac[j].amplitude * fx[x][ac[j].x] * fy[y][ac[j].y];
        }
        double blue = value[0] - 2.0 / 3.0 * value[1], red = (3 * value[0] - blue + value[2]) / 2;
        double rgba[] = {red, red - value[2], blue, value[3]};
        for (unsigned k = 0; k < 4; k++) *pixel++ = (uint8_t)(255 * fmin(1, fmax(0, rgba[k])));
    }
    return result;
}

static id thumbImage(NSData *bytes, HBThumbShape shape) {
    NSData *pixels = thumbPixels(bytes, shape);
    if (!pixels) return nil;
    CGDataProviderRef source = CGDataProviderCreateWithCFData((__bridge CFDataRef)pixels);
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGImageRef image = CGImageCreate(shape.width, shape.height, 8, 32, shape.width * 4, space,
        (CGBitmapInfo)kCGImageAlphaLast, source, NULL, YES, kCGRenderingIntentDefault);
    CGDataProviderRelease(source);
    CGColorSpaceRelease(space);
    return CFBridgingRelease(image);
}

@interface HBAvatar : NSObject <NSURLSessionDataDelegate>
@property (nonatomic) uint32_t number;
@property (nonatomic) BOOL complete, thumbRequested;
@property (nonatomic, strong) id preview;
@property (nonatomic, strong) NSURLRequest *request;
@property (atomic, strong) NSURLSessionDataTask *task;
@property (atomic) BOOL canceled;
@property (nonatomic, strong) NSMutableData *data;
@property (nonatomic, strong) id bitmap;
@property (nonatomic, copy) NSArray *name;
@property (nonatomic) int64_t epoch;
@end

static NSMutableDictionary<NSNumber *, HBAvatar *> *avatars;
static NSMutableArray<HBAvatar *> *waitingAvatars;
static NSUInteger activeAvatars;

static void startAvatars(void);
static void avatarComplete(HBAvatar *op, id image) {
    dispatch_async(dispatch_get_main_queue(), ^{
        activeAvatars--;
        if (avatars[@(op.number)] == op && !op.complete) {
            op.complete = YES;
            op.preview = nil;
            op.bitmap = image;
            hb_invalidate();
        }
        startAvatars();
    });
}

// Session setup, response streaming, and ImageIO all run on a private serial
// queue. Never block the UI or the general HTTP delegate on image decoding.
static void startAvatars(void) {
    static NSOperationQueue *queue;
    if (!queue) {
        queue = [NSOperationQueue new];
        queue.maxConcurrentOperationCount = 1;
        queue.qualityOfService = NSQualityOfServiceUtility;
    }
    while (activeAvatars < 3 && waitingAvatars.count) {
        HBAvatar *op = waitingAvatars.firstObject;
        [waitingAvatars removeObjectAtIndex:0];
        activeAvatars++;
        void (^prepare)(NSData *) = ^(NSData *cached) {
            [queue addOperationWithBlock:^{
                id image = cached && !op.canceled ? CFBridgingRelease(avatarDecode(cached)) : nil;
                if (image || op.canceled || !op.request) {
                    op.request = nil;
                    avatarComplete(op, image);
                    return;
                }
                NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
                config.HTTPCookieStorage = nil;
                config.HTTPShouldSetCookies = NO;
                config.URLCredentialStorage = nil;
                config.URLCache = nil;
                config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
                config.timeoutIntervalForResource = 20;
                NSURLSession *session = [NSURLSession sessionWithConfiguration:config delegate:op delegateQueue:queue];
                op.task = [session dataTaskWithRequest:op.request];
                op.request = nil;
                if (op.canceled) [op.task cancel];
                else [op.task resume];
                [session finishTasksAndInvalidate];
            }];
        };
        if (op.name) {
            dispatch_async(localQueue, ^{ @autoreleasepool {
                int64_t epoch = -1;
                NSData *cached = op.canceled ? nil : localImageRead(op.name, &epoch);
                op.epoch = epoch;
                prepare(cached);
            }});
        } else prepare(nil);
    }
}

@implementation HBAvatar
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
    completionHandler:(void (^)(NSURLRequest *))reply {
    reply(nil);
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task
    didReceiveResponse:(NSURLResponse *)response completionHandler:(void (^)(NSURLSessionResponseDisposition))reply {
    if (!self.canceled && [(NSHTTPURLResponse *)response statusCode] == 200 && response.expectedContentLength <= MiB &&
        [@[@"image/png", @"image/jpeg", @"image/webp"] containsObject:response.MIMEType.lowercaseString]) {
        _data = [NSMutableData data];
        reply(NSURLSessionResponseAllow);
    } else reply(NSURLSessionResponseCancel);
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data {
    if (self.canceled || data.length > MiB - _data.length) {
        _data = nil;
        [task cancel];
    } else [_data appendData:data];
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    self.task = nil;
    id image = !error && !self.canceled ? CFBridgingRelease(avatarDecode(_data)) : nil;
    NSData *bytes = _data;
    _data = nil;
    if (!image || !self.name || self.epoch < 0) { avatarComplete(self, image); return; }
    dispatch_async(localQueue, ^{ @autoreleasepool {
        if (!self.canceled) localImageStore(self.name, self.epoch, bytes);
        avatarComplete(self, image);
    }});
}
@end

static uint32_t prepareAvatar(NSString *input, const uint8_t *tp, size_t tn, NSArray *name, BOOL onlyLocal) {
    if (!avatarEndpoint(input) || (!name && [input hasSuffix:@"/photo"]) || avatars.count >= 192 || tn > 65536 || (onlyLocal ? tn != 0 : !tn || !tp)) return 0;
    NSMutableURLRequest *request = nil;
    if (!onlyLocal) {
        for (size_t i = 0; i < tn; i++) if (tp[i] < 33 || tp[i] > 126) return 0;
        NSURL *url = [NSURL URLWithString:input];
#if HB_QA
        url = fixture(url);
        if (!url) return 0;
#else
        if (isolated()) return 0;
#endif
        request = [NSMutableURLRequest requestWithURL:url];
        request.HTTPMethod = @"GET";
        [request setValue:[@"Bearer " stringByAppendingString:string(tp, tn, 65536)] forHTTPHeaderField:@"Authorization"];
        [request setValue:@"image/png,image/jpeg,image/webp" forHTTPHeaderField:@"Accept"];
        [request setValue:@"identity" forHTTPHeaderField:@"Accept-Encoding"];
    }
    if (!avatars) {
        avatars = [NSMutableDictionary dictionary];
        waitingAvatars = [NSMutableArray array];
    }
    static uint32_t sequence;
    do { sequence++; } while (!sequence || avatars[@(sequence)]);
    HBAvatar *op = [HBAvatar new];
    op.number = sequence;
    op.request = request;
    op.name = name;
    if (name) localStart();
    avatars[@(sequence)] = op;
    [waitingAvatars addObject:op];
    startAvatars();
    return sequence;
}

uint32_t hb_avatar_prepare(const uint8_t *up, size_t un, const uint8_t *tp, size_t tn) {
    return prepareAvatar(string(up, un, 1024), tp, tn, nil, NO);
}

uint32_t hb_avatar_prepare_scoped(const uint8_t *up, size_t un, const uint8_t *tp, size_t tn,
                                  const uint8_t *ap, size_t an, const uint8_t *sp, size_t sn,
                                  const uint8_t *rp, size_t rn, uint32_t onlyLocal) {
    NSString *input = string(up, un, 1024), *account = string(ap, an, 256), *scope = string(sp, sn, 2048), *revision = string(rp, rn, 1024);
    if (!input || !account.length || !scope.length || !revision.length || onlyLocal > 1 ||
        memchr(ap, 0, an) || memchr(sp, 0, sn) || memchr(rp, 0, rn)) return 0;
    return prepareAvatar(input, tp, tn, @[account, scope, input, revision], onlyLocal);
}

static void avatarRevoke(NSString *account, NSString *scope) {
    for (HBAvatar *op in avatars.allValues) {
        if ([op.name[0] isEqual:account] && (!scope.length || [op.name[1] isEqual:scope])) hb_avatar_release(op.number);
    }
}

void hb_avatar_release(uint32_t number) {
    HBAvatar *op = avatars[@(number)];
    if (!op) return;
    [avatars removeObjectForKey:@(number)];
    [waitingAvatars removeObjectIdenticalTo:op];
    op.bitmap = nil;
    op.preview = nil;
    op.canceled = YES;
    [op.task cancel];
}

uint32_t hb_avatar_thumb(uint32_t number, const uint8_t *p, size_t n) {
    HBAvatar *op = avatars[@(number)];
    if (!op.name || op.complete || op.thumbRequested) return 0;
    HBThumbShape shape;
    NSData *bytes = thumbBytes(string(p, n, 36), &shape);
    if (!bytes) return 0;
    op.thumbRequested = YES;
    static dispatch_queue_t queue;
    if (!queue) queue = dispatch_queue_create("engineering.happy.desktop.blood.thumb", DISPATCH_QUEUE_SERIAL);
    dispatch_async(queue, ^{ @autoreleasepool {
        if (op.canceled) return;
        id preview = thumbImage(bytes, shape);
        dispatch_async(dispatch_get_main_queue(), ^{
            if (preview && avatars[@(number)] == op && !op.complete) {
                op.preview = preview;
                hb_invalidate();
            }
        });
    }});
    return 1;
}

uint32_t hb_avatar_state(uint32_t number) {
    HBAvatar *op = avatars[@(number)];
    return op.bitmap ? 2 : op && !op.complete ? 1 : 0;
}

uint32_t hb_avatar(uint32_t number, double x, double y, double size, double radius) {
    HBAvatar *op = avatars[@(number)];
    id bitmap = op.bitmap ?: op.preview;
    if (!bitmap || !isfinite(size) || size <= 0 || !isfinite(x) || !isfinite(y) || !isfinite(radius)) return 0;
    CGContextRef ctx = NSGraphicsContext.currentContext.CGContext;
    if (!ctx) return 0;
    CGFloat r = MIN(MAX(radius, 0), size / 2);
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, x, y + size);
    CGContextScaleCTM(ctx, 1, -1);
    CGRect rect = CGRectMake(0, 0, size, size);
    CGPathRef clip = CGPathCreateWithRoundedRect(rect, r, r, NULL);
    CGContextAddPath(ctx, clip);
    CGPathRelease(clip);
    CGContextClip(ctx);
    CGImageRef image = (__bridge CGImageRef)bitmap;
    double width = CGImageGetWidth(image), height = CGImageGetHeight(image);
    double scale = size / MIN(width, height);
    CGContextDrawImage(ctx, CGRectMake((size - width * scale) / 2, (size - height * scale) / 2,
                                      width * scale, height * scale), image);
    CGContextRestoreGState(ctx);
    return 1;
}
