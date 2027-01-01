#pragma once
#import <ImageIO/ImageIO.h>

// Private to IO.m. The caller owns the handle and the association between a
// validated server or account credential and the exact endpoint it supplies.
static BOOL avatarEndpoint(NSString *input) {
    if (!input || input.length > 1024) return NO;
    static NSRegularExpression *allowed;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSString *node = @"(?!api\\.)[a-z0-9][a-z0-9-]{1,30}[a-z0-9]\\.happy-clusters\\.com/v0/(?:node|(?:tasks|bots|sidebar/folders|messaging/channels)/[a-z][a-z0-9]{1,95})/avatar\\?size=64&theme=(?:light|dark)";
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

@interface HBAvatar : NSObject <NSURLSessionDataDelegate>
@property (nonatomic) uint32_t number;
@property (nonatomic, strong) NSURLRequest *request;
@property (atomic, strong) NSURLSessionDataTask *task;
@property (atomic) BOOL canceled;
@property (nonatomic, strong) NSMutableData *data;
@property (nonatomic, strong) id bitmap;
@end

static NSMutableDictionary<NSNumber *, HBAvatar *> *avatars;
static NSMutableArray<HBAvatar *> *waitingAvatars;
static NSUInteger activeAvatars;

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
        [queue addOperationWithBlock:^{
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
    _data = nil;
    dispatch_async(dispatch_get_main_queue(), ^{
        activeAvatars--;
        if (image && avatars[@(self.number)] == self) {
            self.bitmap = image;
            hb_invalidate();
        }
        startAvatars();
    });
}
@end

uint32_t hb_avatar_prepare(const uint8_t *up, size_t un, const uint8_t *tp, size_t tn) {
    NSString *input = string(up, un, 1024);
    if (!avatarEndpoint(input) || !tp || !tn || tn > 65536 || avatars.count >= 192) return 0;
    for (size_t i = 0; i < tn; i++) if (tp[i] < 33 || tp[i] > 126) return 0;
    NSURL *url = [NSURL URLWithString:input];
#if HB_QA
    url = fixture(url);
    if (!url) return 0;
#else
    if (isolated()) return 0;
#endif
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
    request.HTTPMethod = @"GET";
    [request setValue:[@"Bearer " stringByAppendingString:string(tp, tn, 65536)] forHTTPHeaderField:@"Authorization"];
    [request setValue:@"image/png,image/jpeg,image/webp" forHTTPHeaderField:@"Accept"];
    [request setValue:@"identity" forHTTPHeaderField:@"Accept-Encoding"];
    if (!avatars) {
        avatars = [NSMutableDictionary dictionary];
        waitingAvatars = [NSMutableArray array];
    }
    static uint32_t sequence;
    do { sequence++; } while (!sequence || avatars[@(sequence)]);
    HBAvatar *op = [HBAvatar new];
    op.number = sequence;
    op.request = request;
    avatars[@(sequence)] = op;
    [waitingAvatars addObject:op];
    startAvatars();
    return sequence;
}

void hb_avatar_release(uint32_t number) {
    HBAvatar *op = avatars[@(number)];
    if (!op) return;
    [avatars removeObjectForKey:@(number)];
    [waitingAvatars removeObjectIdenticalTo:op];
    op.bitmap = nil;
    op.canceled = YES;
    [op.task cancel];
}

uint32_t hb_avatar(uint32_t number, double x, double y, double size, double radius) {
    id bitmap = avatars[@(number)].bitmap;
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
    CGContextDrawImage(ctx, rect, (__bridge CGImageRef)bitmap);
    CGContextRestoreGState(ctx);
    return 1;
}
