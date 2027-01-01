#include "../../../platform/mac/IO.m"
#include <assert.h>

static int invalidations;
void hb_invalidate(void) { assert(NSThread.isMainThread); invalidations++; }
void hb_receive(uint32_t kind, uint32_t number, uint32_t status, const uint8_t *p, size_t len) {
    (void)kind; (void)number; (void)status; (void)p; (void)len; abort();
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

int main(int argc, const char **argv) {
    @autoreleasepool {
        assert(getenv("HAPPY_BLOOD_PROFILE"));
        NSString *url = @"https://studio.happy-clusters.com/v0/node/avatar?size=64&theme=light";
        NSString *version = [@"a" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0];
        NSString *directory = [@"https://api.happy-clusters.com/v1/servers/11111111-1111-4111-8111-111111111111/image?v=" stringByAppendingString:version];
        assert(avatarEndpoint(url) && avatarEndpoint(directory));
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
            assert(!activeAvatars && invalidations == 2);
            verifyPaint(node);
            verifyPaint(account);
            puts("Mac private avatar fetch, cancellation and both endpoints passed");
            return 0;
        }
        NSData *png = testImage(320, 160);
        assert(!avatarDecode([NSMutableData dataWithLength:MiB + 1]));
        assert(!avatarDecode(utf8(@"invalid")));
        assert(!avatarDecode(testImage(4097, 2)));
        id decoded = CFBridgingRelease(avatarDecode(png));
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
