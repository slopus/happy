#include "../../../platform/mac/IO.m"
#include <assert.h>

static int invalidations;
static BOOL revoked;
void hb_invalidate(void) { assert(NSThread.isMainThread); invalidations++; }
void hb_receive(uint32_t kind, uint32_t number, uint32_t status, const uint8_t *p, size_t len) {
    (void)number; (void)p; (void)len; assert(kind == 18 && status == 1); revoked = YES;
}

static CGContextRef makeBitmap(size_t width, size_t height) CF_RETURNS_RETAINED {
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef result = CGBitmapContextCreate(NULL, width, height, 8, 0, space, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(space);
    assert(result);
    return result;
}

static NSData *testImage(size_t width, size_t height) {
    CGContextRef ctx = makeBitmap(width, height);
    CGContextSetRGBFillColor(ctx, 1, 0, 0, 1);
    CGContextFillRect(ctx, CGRectMake(0, 0, width, height));
    CGContextSetRGBFillColor(ctx, 0, 1, 0, 1);
    CGContextFillRect(ctx, CGRectMake(width / 4, 0, width / 2, height));
    CGImageRef picture = CGBitmapContextCreateImage(ctx);
    NSMutableData *png = [NSMutableData data];
    CGImageDestinationRef sink = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)png, CFSTR("public.png"), 1, NULL);
    CGImageDestinationAddImage(sink, picture, NULL);
    assert(CGImageDestinationFinalize(sink));
    CFRelease(sink);
    CGImageRelease(picture);
    CGContextRelease(ctx);
    return png;
}

static void verifyPaint(uint32_t handle) {
    CGContextRef ctx = makeBitmap(108, 108);
    NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithCGContext:ctx flipped:YES];
    assert(hb_avatar(handle, 0, 0, 108, 28));
    uint8_t *pixels = CGBitmapContextGetData(ctx);
    size_t stride = CGBitmapContextGetBytesPerRow(ctx);
    assert(pixels[3] == 0 && pixels[54 * stride + 4 * 10 + 1] > 240);
    assert(pixels[54 * stride + 4 * 98] < 15 && pixels[54 * stride + 4 * 98 + 3] == 255);
    hb_avatar_release(handle);
    assert(!hb_avatar(handle, 0, 0, 108, 28));
    NSGraphicsContext.currentContext = nil;
    CGContextRelease(ctx);
}

static uint32_t prepare(NSString *url) {
    NSData *bytes = utf8(url);
    return hb_avatar_prepare(bytes.bytes, bytes.length, (const uint8_t *)"fixture", 7);
}

static void checkDensity(NSArray *name) {
    HBAvatar *op = [HBAvatar new];
    id compact = nil;
    NSData *png = testImage(160, 160);
    op.bitmap = CFBridgingRelease(avatarDecode(png, name, &compact));
    op.compact = compact;
    assert(op.bitmap && compact && CGImageGetWidth((__bridge CGImageRef)op.bitmap) == 72);
    assert(CGImageGetWidth((__bridge CGImageRef)compact) == 36);
    avatars = [@{@1:op} mutableCopy];
    for (size_t scale = 1; scale <= 2; scale++) {
        size_t width = 36 * scale;
        CGImageRef expected = (__bridge CGImageRef)(scale == 1 ? compact : op.bitmap);
        NSData *pixels = CFBridgingRelease(CGDataProviderCopyData(CGImageGetDataProvider(expected)));
        assert(pixels.length == width * width * 4);
        CGContextRef ctx = makeBitmap(width, width);
        CGContextTranslateCTM(ctx, 0, width);
        CGContextScaleCTM(ctx, (CGFloat)scale, -(CGFloat)scale);
        NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithCGContext:ctx flipped:YES];
        assert(hb_avatar(1, 0, 0, 36, 0));
        const uint8_t *actual = CGBitmapContextGetData(ctx);
        const uint8_t *source = pixels.bytes;
        for (size_t y = 0; y < width; y++) {
            assert(!memcmp(source + y * width * 4, actual + y * CGBitmapContextGetBytesPerRow(ctx), width * 4));
        }
        assert(actual[0] == 255 && actual[width * 2 + 1] == 255);
        NSGraphicsContext.currentContext = nil;
        CGContextRelease(ctx);
    }
    hb_avatar_release(1);
    assert(!op.compact && !op.bitmap);
    id unscoped = CFBridgingRelease(avatarDecode(png, nil, &compact));
    assert(!compact && unscoped && CGImageGetWidth((__bridge CGImageRef)unscoped) == 108);
    NSArray *member = @[@"A", @"S", @"https://studio.happy-clusters.com/v0/users/u1/photo", @"rev"];
    id profile = CFBridgingRelease(avatarDecode(png, member, &compact));
    assert(!compact && profile && CGImageGetWidth((__bridge CGImageRef)profile) == 108);
    for (NSNumber *number in @[@35, @36, @64, @72, @73, @144, @159, @160, @161]) {
        unsigned width = number.unsignedIntValue;
        id photo = CFBridgingRelease(avatarDecode(testImage(width, width), name, &compact));
        assert(photo && CGImageGetWidth((__bridge CGImageRef)photo) == (width < 36 || width > 160 ? 108 : MIN(width, 72u)));
        assert((compact != nil) == (width > 36 && width <= 160));
    }
}

static void checkThumb(void) {
    NSArray *vectors = @[
        @[@"nvgJPJpwd3eAh4d3d4eAcAj4eA==", @32, @18, @"HyKN0hDTQVnMtRHTYW1ArgRGKzkHzqHMjifRWlyrQJg"],
        @[@"nviFGgxXgIWIzXeAhQioeGd3h4iAiIg=", @13, @32, @"lr81x1oWWCBI0bJsQ6fkzVskXv74F0OMtpwtky6Huvc"],
        @[@"nggKNxpwd4eAh4d3d3d4eHeHCAiHgI8H", @32, @32, @"lIkzD9WW86nJU85-P4b1_o8dQreqa437D6tS_hKeduE"],
    ];
    HBThumbShape shape;
    for (NSArray *v in vectors) {
        NSData *bytes = thumbBytes(v[0], &shape);
        assert(bytes && shape.width == [v[1] unsignedIntValue] && shape.height == [v[2] unsignedIntValue]);
        assert([base64url(sha256(thumbPixels(bytes, shape))) isEqual:v[3]]);
        assert(thumbImage(bytes, shape));
    }
    for (NSString *bad in @[@"", @"AA==", @"!!!!", @"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", @"nvgJPJpwd3eAh4d3d4eAcAj4"]) {
        assert(!thumbBytes(bad, &shape));
    }
    HBAvatar *op = [HBAvatar new];
    op.name = @[@"A", @"S", @"picture", @"v1"];
    op.number = 7;
    avatars = [@{@7:op} mutableCopy];
    activeAvatars = 1;
    NSData *input = utf8(vectors[0][0]);
    assert(hb_avatar_thumb(7, input.bytes, input.length) && !hb_avatar_thumb(7, input.bytes, input.length));
    NSDate *limit = [NSDate dateWithTimeIntervalSinceNow:3];
    while (!op.preview && limit.timeIntervalSinceNow > 0) {
        [NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    }
    assert(invalidations == 1 && op.preview && !op.bitmap && hb_avatar_state(7) == 1);
    CGContextRef ctx = makeBitmap(64, 64);
    NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithCGContext:ctx flipped:YES];
    assert(hb_avatar(7, 0, 0, 64, 12));
    NSGraphicsContext.currentContext = nil;
    CGContextRelease(ctx);
    avatarComplete(op, nil, nil);
    while (!op.complete && limit.timeIntervalSinceNow > 0) {
        [NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    }
    assert(invalidations == 2 && !op.preview && !hb_avatar_state(7) && !hb_avatar(7, 0, 0, 64, 12));
    hb_avatar_release(7);
    puts("All three Mac ThumbHash RGBA vectors and temporary preview failure checks passed");
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        assert(getenv("HAPPY_BLOOD_PROFILE"));
        NSString *url = @"https://studio.happy-clusters.com/v0/node/avatar?size=64&theme=light";
        NSString *version = [@"a" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0];
        NSString *directory = [@"https://api.happy-clusters.com/v1/servers/11111111-1111-4111-8111-111111111111/image?v=" stringByAppendingString:version];
        assert(avatarEndpoint(url) && avatarEndpoint(directory));
        NSString *memberRoot = @"https://studio.happy-clusters.com/v0/users/";
        for (NSString *name in @[@"u1", @"ext_a123"]) {
            NSString *photo = [NSString stringWithFormat:@"%@%@/photo", memberRoot, name];
            assert(avatarEndpoint(photo) && !prepare(photo));
            assert(!avatarEndpoint([photo stringByAppendingString:@"?size=64"]));
        }
        for (NSString *invalid in @[@"ext_", @"u", @"ext_A", @"a%2Fb", @"u1/avatar", @"a-b"]) {
            assert(!avatarEndpoint([NSString stringWithFormat:@"%@%@/photo", memberRoot, invalid]));
        }
        for (NSString *family in @[@"tasks", @"bots", @"messaging/channels", @"sidebar/folders"]) {
            NSString *row = [url stringByReplacingOccurrencesOfString:@"node" withString:[family stringByAppendingString:@"/a12"]];
            assert(avatarEndpoint(row));
            for (NSString *bad in @[@"1a", @"x", @"a/b", @"../t1", @"a%2fb", @"T1", @"task:t1"]) {
                assert(!avatarEndpoint([row stringByReplacingOccurrencesOfString:@"a12" withString:bad]));
            }
        }
        assert(!avatarEndpoint([url stringByAppendingString:@"&extra=1"]));
        assert(!avatarEndpoint([url stringByReplacingOccurrencesOfString:@"studio." withString:@"api."]));
        assert(!avatarEndpoint([url stringByReplacingOccurrencesOfString:@"studio." withString:@"user@studio."]));
        assert(!avatarEndpoint([url stringByAppendingString:@"#fragment"]));
        assert(!avatarEndpoint([directory stringByAppendingString:@"0"]));
        assert(!avatarEndpoint([directory stringByReplacingOccurrencesOfString:@"api." withString:@"studio."]));
        assert(!prepare(@"https://example.invalid/v0/node/avatar?size=64&theme=light"));
        NSArray *name = @[@"A", @"S", url, @"rev"];
        if (argc == 2 && !strcmp(argv[1], "offline")) {
            NSData *u = utf8(url);
            uint32_t h = hb_avatar_prepare_scoped(u.bytes, u.length, NULL, 0, (const uint8_t *)"A", 1,
                (const uint8_t *)"S", 1, (const uint8_t *)"rev", 3, 1);
            assert(h && hb_avatar_state(h) == 1);
            assert(hb_avatar_prepare_scoped(u.bytes, u.length, NULL, 0, (const uint8_t *)"A", 1,
                (const uint8_t *)"S", 1, (const uint8_t *)"other", 5, 1));
            uint32_t miss = hb_avatar_prepare_scoped(u.bytes, u.length, NULL, 0, (const uint8_t *)"B", 1,
                (const uint8_t *)"S", 1, (const uint8_t *)"rev", 3, 1);
            assert(miss && hb_avatar_state(miss) == 1);
            NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:5];
            while (activeAvatars && deadline.timeIntervalSinceNow > 0) {
                [NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
            }
            assert(!activeAvatars && invalidations == 3 && hb_avatar_state(h) == 2 && avatars[@(h)].bitmap);
            assert(hb_avatar_state(miss) == 0 && !hb_avatar(miss, 0, 0, 32, 0));
            assert(hb_local(5, (const uint8_t *)"A", 1, (const uint8_t *)"S", 1, NULL, 0, NULL, 0));
            assert(!avatars[@(h)] && hb_avatar_state(h) == 0);
            while (!revoked && deadline.timeIntervalSinceNow > 0) {
                [NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
            }
            assert(revoked);
            dispatch_sync(localQueue, ^{
                int64_t epoch;
                assert(!localImageRead(name, &epoch) && epoch > 0);
                assert(!localImageStore(name, 0, testImage(32, 32)));
            });
            puts("Mac offline picture restart, revision, account, revocation and stale completion passed");
            return 0;
        }
        if (argc == 2) {
            assert(!strcmp(argv[1], "loopback") && getenv("HAPPY_BLOOD_QA_ORIGIN"));
            uint32_t canceled = prepare(url);
            assert(canceled);
            hb_avatar_release(canceled);
            uint32_t node = prepare(url), account = prepare(directory);
            assert(node && account && node != account && !hb_avatar(node, 0, 0, 50, 1));
            assert(prepare([url stringByReplacingOccurrencesOfString:@"light" withString:@"dark"]));
            NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:6];
            while (activeAvatars && deadline.timeIntervalSinceNow > 0) {
                [NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
            }
            assert(!activeAvatars && invalidations == 3);
            verifyPaint(node);
            verifyPaint(account);
            puts("Mac private avatar fetch, cancellation and both endpoints passed");
            return 0;
        }
        checkThumb();
        checkDensity(name);
        checkDensity(@[@"A", @"S", directory, @"rev"]);
        puts("Mac scoped directory and node source sampling, 1x and 2x bitmap selection and disposal passed");
        NSData *png = testImage(320, 160);
        id compact = nil;
        assert(!avatarDecode([NSMutableData dataWithLength:MiB + 1], name, &compact));
        assert(!avatarDecode(utf8(@"invalid"), name, &compact));
        assert(!avatarDecode(testImage(4097, 2), name, &compact));
        id decoded = CFBridgingRelease(avatarDecode(png, name, &compact));
        assert(!compact);
        localStart();
        dispatch_sync(localQueue, ^{ assert(localOpen() && localImageStore(name, 0, png)); });
        assert(decoded && CGImageGetWidth((__bridge CGImageRef)decoded) == 108 && CGImageGetHeight((__bridge CGImageRef)decoded) == 108);
        HBAvatar *op = [HBAvatar new];
        op.bitmap = decoded;
        avatars = [@{@1:op} mutableCopy];
        verifyPaint(1);
        NSString *tmp = [NSString stringWithUTF8String:getenv("TMPDIR")];
        assert([png writeToFile:[tmp stringByAppendingPathComponent:@"avatar.png"] atomically:YES]);
        puts("Mac avatar scope, size limits, center crop, clipping and release passed");
    }
    return 0;
}
