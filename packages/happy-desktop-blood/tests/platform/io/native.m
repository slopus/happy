#import <Foundation/Foundation.h>
#include "../../../platform/happy.h"
#include <assert.h>

#define S(s) (const uint8_t *)(s), sizeof(s)-1
#define API "https://api.happy-clusters.com"

static uint32_t expected, kind, status, events, heartbeats, opens;
static NSString *text;
static BOOL done, cancelOnFrame;
void hb_invalidate(void) {}

void hb_receive(uint32_t which, uint32_t number, uint32_t code, const uint8_t *p, size_t n) {
    assert([NSThread isMainThread]);
    assert(expected == number && kind == which && !done);
    status = code;
    text = [[NSString alloc] initWithBytes:p length:n encoding:NSUTF8StringEncoding];
    if (which == 13) {
        if (code == 200) { opens++; return; }
        if (code == 2) { heartbeats++; return; }
        if (code == 1) {
            if (cancelOnFrame) {
                hb_cancel(number);
                done = YES;
                return;
            }
            assert(opens == 1 && heartbeats == 1);
            NSString *frame = [NSString stringWithFormat:@"id: %u\ndata: café", events];
            assert([text isEqualToString:frame]);
            events++;
            return;
        }
    }
    done = YES;
}

static void expect(uint32_t number, uint32_t which, uint32_t code) {
    assert(number);
    expected = number;
    kind = which;
    done = NO;
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:12];
    while (!done && deadline.timeIntervalSinceNow > 0) {
        @autoreleasepool {
            [NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.02]];
        }
    }
    assert(done && status == code);
}

static void waitForPreferences(void (^start)(void (^ready)(void))) {
    __block BOOL complete = NO;
    start(^{ assert(NSThread.isMainThread); complete = YES; });
    assert(!complete);
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:5];
    while (!complete && deadline.timeIntervalSinceNow > 0) {
        [NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:deadline];
    }
    assert(complete);
}

static void preload(void) {
    waitForPreferences(^(void (^ready)(void)) { hb_preferences_preload(ready); });
}

static void flush(void) {
    waitForPreferences(^(void (^ready)(void)) { hb_preferences_flush(ready); });
}

static void checkPreferences(const char *phase) {
    NSString *root = [NSString stringWithUTF8String:getenv("HAPPY_BLOOD_PROFILE")];
    NSString *folder = [root stringByAppendingPathComponent:@"io"];
    NSFileManager *files = NSFileManager.defaultManager;
    uint8_t buf[64];
    if (!strcmp(phase, "before-logout")) {
        uint32_t write = hb_secret(1, S("session"), S("synthetic"));
        assert(write);
        hb_cancel(write);
        flush();
        return;
    }
    if (!strcmp(phase, "logout")) {
        expect(hb_secret(0, S("session"), S("")), 15, 1);
        assert([text isEqualToString:@"synthetic"]);
        uint32_t late = hb_secret(1, S("session"), S("refresh"));
        uint32_t remove = hb_secret(2, S("session"), S(""));
        assert(late && remove);
        hb_cancel(late);
        hb_cancel(remove);
        flush();
        return;
    }
    if (!strcmp(phase, "after-logout")) {
        expect(hb_secret(0, S("session"), S("")), 15, 2);
        puts("Mac immediate exit preserves ordered credential removal across fresh processes");
        return;
    }
    if (!strcmp(phase, "seed")) {
        assert(!hb_load(0, S("layout"), buf, sizeof buf));
        const CFAbsoluteTime start = CFAbsoluteTimeGetCurrent();
        for (int i = 0; i < 10000; i++) {
            @autoreleasepool {
                int n = snprintf((char *)buf, sizeof buf, "tab-%d", i);
                assert(hb_store(0, S("layout"), buf, n));
                assert(hb_load(0, S("layout"), buf, sizeof buf) == (uint32_t)n);
            }
        }
        assert([files contentsOfDirectoryAtPath:folder error:nil].count == 0);
        printf("Mac memory cache handled 10000 updates and reads in %.1f ms before any write\n",
               (CFAbsoluteTimeGetCurrent() - start) * 1000);
        waitForPreferences(^(void (^ready)(void)) {
            hb_preferences_flush(ready);
            assert(hb_store(0, S("layout"), S("final-tab")));
        });
        assert([files contentsOfDirectoryAtPath:folder error:nil].count == 1);
    } else if (!strcmp(phase, "restore")) {
        assert(hb_load(0, S("layout"), buf, sizeof buf) == 9 && !memcmp(buf, "final-tab", 9));
        NSString *file = [folder stringByAppendingPathComponent:[files contentsOfDirectoryAtPath:folder error:nil].firstObject];
        NSNumber *inode = [files attributesOfItemAtPath:file error:nil][NSFileSystemFileNumber];
        assert(hb_store(0, S("layout"), S("intermediate")));
        assert(hb_store(0, S("layout"), S("final-tab")));
        flush();
        assert([inode isEqual:[files attributesOfItemAtPath:file error:nil][NSFileSystemFileNumber]]);
        assert([files removeItemAtPath:file error:nil]);
        assert(hb_load(0, S("layout"), buf, sizeof buf) == 9 && !memcmp(buf, "final-tab", 9));
        assert(hb_store(0, S("layout"), S("saved")));
        flush();
        assert([files fileExistsAtPath:file]);
        assert(hb_remove(0, S("layout")));
        assert([files fileExistsAtPath:file]);
        flush();
        assert(![files fileExistsAtPath:file]);
        assert(hb_store(0, S("雪/a/one"), S("one")) && hb_store(0, S("雪/a/two"), S("two")));
        assert(hb_store(0, S("雪/ab/three"), S("three")));
        flush();
    } else if (!strcmp(phase, "purge")) {
        assert(!hb_remove(3, S("")) && !hb_remove(3, S("\xff")));
        assert(hb_load(0, S("雪/a/one"), buf, sizeof buf) == 3);
        assert(hb_remove(3, S("雪/a/")));
        assert(!hb_load(0, S("雪/a/two"), buf, sizeof buf));
        assert(hb_load(0, S("雪/ab/three"), buf, sizeof buf) == 5);
        flush();
    } else if (!strcmp(phase, "purged")) {
        assert(!hb_load(0, S("雪/a/one"), buf, sizeof buf));
        assert(!hb_load(0, S("雪/a/two"), buf, sizeof buf));
        assert(hb_load(0, S("雪/ab/three"), buf, sizeof buf) == 5);
    } else {
        assert(!strcmp(phase, "empty"));
        assert(!hb_load(0, S("layout"), buf, sizeof buf));
    }
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        assert(getenv("HAPPY_BLOOD_PROFILE"));
        assert(!hb_store(0, S("before-ready"), S("denied")));
        preload();
        if (argc == 2) { checkPreferences(argv[1]); return 0; }
        assert(hb_wall_ms() > 1700000000000.0);
        uint8_t a[32] = {0}, b[32] = {0};
        assert(hb_random(a, 32) && hb_random(b, 32) && memcmp(a, b, 32));
        assert(!hb_random(a, 65537));
        assert(!hb_open(S("https://example.invalid/")));
        assert(!hb_open(S("file:///etc/hosts")));
        assert(hb_store(0, S("../pref"), S("café")) == 1);
        a[0] = 0;
        assert(hb_load(0, S("../pref"), a, 2) == 5 && a[0] == 0);
        assert(hb_load(0, S("../pref"), a, 32) == 5 && !memcmp(a, "café", 5));
        assert(!hb_load(1, S("../pref"), a, 32));
        assert(!hb_store(2, S("cloud.login"), S("marker")));
        assert(!hb_load(2, S("cloud.login"), a, 32));
        assert(!hb_remove(2, S("cloud.login")));
        assert(hb_remove(0, S("../pref")) && hb_remove(0, S("../pref")));
        flush();
        expect(hb_secret(1, S("session"), S("synthetic")), 15, 1);
        NSString *profile = [NSString stringWithUTF8String:getenv("HAPPY_BLOOD_PROFILE")];
        assert(!setenv("HAPPY_BLOOD_PROFILE", [profile stringByAppendingString:@"-second"].fileSystemRepresentation, 1));
        expect(hb_secret(0, S("session"), S("")), 15, 2);
        assert(!setenv("HAPPY_BLOOD_PROFILE", "relative", 1));
        expect(hb_secret(0, S("session"), S("")), 15, 0);
        assert(!setenv("HAPPY_BLOOD_PROFILE", profile.fileSystemRepresentation, 1));
        expect(hb_secret(0, S("session"), S("")), 15, 1);
        assert([text isEqualToString:@"synthetic"]);
        hb_cancel(hb_secret(1, S("session"), S("updated")));
        hb_cancel(hb_secret(2, S("session"), S("")));
        expect(hb_secret(0, S("session"), S("")), 15, 2);
        hb_cancel(hb_digest(S("cancel")));
        expect(hb_digest(S("abc")), 14, 1);
        assert([text isEqualToString:@"ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0"]);
        assert(!hb_request(0, S("GET"), S("https://example.invalid/"), S(""), S("")));
        assert(!hb_request(0, S("GET"), S(API "/ok"), S("bad\nvalue"), S("")));
        assert(!hb_request(0, S("GET"), S("http://api.happy-clusters.com/ok"), S(""), S("")));
#if HB_QA
        hb_cancel(hb_request(0, S("GET"), S(API "/delay"), S(""), S("")));
        expect(hb_request(8, S("GET"), S(API "/ok"), S("fixture"), S("")), 9, 200);
        assert([text isEqualToString:@"café"]);
        expect(hb_request(1, S("POST"), S("https://auth.happy.engineering/token"), S(""), S("x=y")), 9, 201);
        expect(hb_request(0, S("DELETE"), S(API "/delete"), S(""), S("")), 9, 204);
        expect(hb_request(0, S("POST"), S(API "/redirect"), S("fixture"), S("{}")), 9, 0);
        expect(hb_request(0, S("GET"), S(API "/malformed"), S(""), S("")), 9, 0);
        expect(hb_request(0, S("GET"), S(API "/body-limit"), S(""), S("")), 9, 0);
        expect(hb_request(2, S("GET"), S(API "/unauthorized"), S(""), S("")), 13, 401);
        cancelOnFrame = YES;
        expect(hb_request(2, S("GET"), S(API "/cancel"), S(""), S("")), 13, 1);
        assert([text isEqualToString:@"data: first"]);
        cancelOnFrame = NO;
        expect(hb_request(2, S("GET"), S(API "/frame-limit"), S(""), S("")), 13, 0);
        assert(opens == 2 && !events);
        opens = 0;
        expect(hb_authorize(S("https://auth.happy.engineering/authorize"), S("happy://oauth/callback")), 12, 1);
        CFAbsoluteTime start = CFAbsoluteTimeGetCurrent();
        expect(hb_request(10, S("GET"), S("https://studio.happy-clusters.com/v0/events"), S("fixture"), S("")), 13, 0);
        assert(opens == 1 && heartbeats == 1 && events == 10000);
        printf("Mac QA passed, %u events in %.0f ms\n", events, (CFAbsoluteTimeGetCurrent() - start) * 1000);
#else
        assert(!hb_request(0, S("GET"), S(API "/ok"), S(""), S("")));
        assert(!hb_authorize(S("https://auth.happy.engineering/authorize"), S("happy://oauth/callback")));
        puts("Mac profile isolation passed");
#endif
    }
    return 0;
}
