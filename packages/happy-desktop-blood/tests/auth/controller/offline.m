#import <Foundation/Foundation.h>
#include "happy.h"

#if !HB_QA
#error This probe writes synthetic records to a disposable profile only.
#endif

extern uint32_t hb_test_event(uint32_t, uint32_t, uint32_t, uint32_t, uint32_t, const uint8_t *, size_t);
extern uint32_t hb_test_action(uint32_t);

enum { Seed, Switch, Restart, CheckLogout };
enum { SavedStudio = 5116, SavedOrbit = 5126, SignedOut = 1 };
static uint64_t slot;
static uint32_t calls, mode, step, now = 1;
uint64_t hb_slot(uint64_t value) { if (value) slot = value; return slot; }
void hb_wake(uint32_t delay) {}
void hb_invalidate(void) {}
void hb_frame_next(void) {}
void hb_drag(void) {}

// Return the same immediate failure as an unavailable network. No listener is
// opened and the runner never receives a request body or credential.
uint32_t hb_request(uint32_t mode, const uint8_t *method, size_t methodLen, const uint8_t *url,
                    size_t urlLen, const uint8_t *token, size_t tokenLen, const uint8_t *body, size_t bodyLen) {
    calls++;
    return 0;
}

static void check(BOOL ok, int line) {
    if (!ok) {
        fprintf(stderr, "Offline failure at line %d, stage %u, requests %u\n", line, mode, calls);
        exit(1);
    }
}
#define EXPECT(condition) check((condition), __LINE__)

static NSData *json(id value) {
    return [NSJSONSerialization dataWithJSONObject:value options:0 error:nil];
}

static NSDictionary *grant(NSString *name) {
    NSString *audience = [NSString stringWithFormat:@"https://%@.happy-clusters.com/", name];
    NSDictionary *claims = [name isEqual:@"api"]
        ? @{@"sub": @"fixture", @"aud": audience}
        : @{@"sub": @"fixture", @"aud": @[audience, @"https://happy-clusters.com/"], @"happy_server": audience};
    NSString *body = [json(claims) base64EncodedStringWithOptions:0];
    body = [body stringByReplacingOccurrencesOfString:@"+" withString:@"-"];
    body = [body stringByReplacingOccurrencesOfString:@"/" withString:@"_"];
    body = [body stringByReplacingOccurrencesOfString:@"=" withString:@""];
    return @{@"access_token": [NSString stringWithFormat:@"fixture.%@.local", body],
             @"refresh_token": [@"fixture-" stringByAppendingString:name], @"expires_in": @3600};
}

static void seed(void) {
    NSNumber *expires = @((uint64_t)hb_wall_ms() + 3600000);
    NSDictionary *local = @{
        @"version": @1, @"account": @{@"id": @"fixture"}, @"target": @"one",
        @"origin": @"https://studio.happy-clusters.com",
        @"servers": @[@{@"id": @"one", @"name": @"studio"}, @{@"id": @"two", @"name": @"orbit"}]
    };
    NSData *data = json(@{
        @"local": local, @"account_id": @"fixture", @"account": grant(@"api"), @"account_expires": expires,
        @"server_id": @"one", @"server_name": @"studio", @"server": grant(@"studio"), @"server_expires": expires
    });
    const char key[] = "cloud.session.v1";
    EXPECT(hb_secret(1, (const uint8_t *)key, sizeof(key)-1, data.bytes, data.length) != 0);
}

static void tick(uint32_t delay, uint32_t expected) {
    now += delay;
    EXPECT(hb_test_event(0, 0, 0, now, 1, NULL, 0) % 10000 == expected);
}

void hb_receive(uint32_t kind, uint32_t id, uint32_t status, const uint8_t *body, size_t length) {
    if (mode == Seed) { EXPECT(status == 1); exit(0); }
    uint32_t value = hb_test_event(kind, id, status, now, 1, body, length) % 10000;
    if (kind != 15) return;
    if (mode == Switch && step++ == 0) {
        EXPECT(value == SavedStudio && !calls);
        for (int i = 0; i < 1000; i++) tick(1, SavedStudio);
        EXPECT(hb_test_action(18) % 10000 == SavedStudio && !calls);
        EXPECT(hb_test_action(4) % 10000 == SavedOrbit && !calls);
        puts("PASS local restore, 1000 events, stale callback and switch without a network call");
    } else if (mode == Switch) {
        EXPECT(value == SavedOrbit && !calls);
        EXPECT(hb_test_action(9) % 10000 == SavedOrbit && calls == 1);
        EXPECT(hb_test_action(9) % 10000 == SavedOrbit && calls == 1);
        tick(1000, SavedOrbit);
        tick(4000, SavedOrbit);
        tick(15000, SavedOrbit);
        EXPECT(calls == 4);
        puts("PASS local selection survives failed requests at 0, 1, 5 and 20 seconds");
        exit(0);
    } else if (mode == Restart && step++ == 0) {
        EXPECT(value == SavedOrbit && !calls);
        puts("PASS fresh process restores the last server with no grant or directory request");
        EXPECT(hb_test_action(1) % 10000 == 0);
    } else if (mode == Restart) {
        EXPECT(value == SignedOut);
        puts("PASS local logout while offline");
        exit(0);
    } else if (mode == CheckLogout) {
        EXPECT(value == SignedOut && !calls);
        puts("PASS another fresh process finds no saved identity or server");
        exit(0);
    }
}

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 2 || !getenv("HAPPY_BLOOD_PROFILE")) return 2;
        mode = atoi(argv[1]);
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ exit(3); });
        if (mode == Seed) seed();
        else EXPECT(hb_test_event(11, 0, 0, now, 1, NULL, 0) == 0);
        CFRunLoopRun();
        return 4;
    }
}
