#import <Foundation/Foundation.h>
#include <time.h>
#include "happy.h"

#if !HB_QA
#error This probe writes synthetic records to a disposable profile only.
#endif

extern uint32_t hb_test_event(uint32_t, uint32_t, uint32_t, uint32_t, uint32_t, const uint8_t *, size_t);
extern uint32_t hb_test_action(uint32_t);
extern uint32_t hb_test_target(const uint8_t *, size_t);
extern uint32_t hb_test_links(uint32_t);

enum { Seed, Switch, Restart, CheckLogout, FirstChoice, LinkedRestart, LastChoice, LastRestart,
       QuitChooser, ResumeChooser, SelectedRestart };
enum { SavedStudio = 5116, SavedOrbit = 5126, SignedOut = 1, Choosing = 7, Studio = 116, Orbit = 126 };
enum { LinkedCount, DirectoryCount, RosterRevision, Adding, AddFailed, WarmGrant, HasWorkspace, LinkAt = 10 };
static uint64_t slot;
static uint32_t calls, mode, step, now = 1;
static uint32_t issued, held, approved;
static uint32_t pictures;
static NSData *accountToken;
static uint64_t launchStart;

static uint64_t mark(void) { return clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW); }
static void timing(const char *name, uint64_t start) {
    printf("TIMING controller %s %.3f ms\n", name, (mark() - start) / 1e6);
}
uint64_t hb_slot(uint64_t value) { if (value) slot = value; return slot; }
void hb_wake(uint32_t delay) {}
void hb_invalidate(void) {}
void hb_frame_next(void) {}
void hb_damage(double x, double y, double w, double h) {}
void hb_drag(void) {}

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

static NSString *syntheticToken(NSDictionary *claims) {
    NSString *body = [json(claims) base64EncodedStringWithOptions:0];
    body = [body stringByReplacingOccurrencesOfString:@"+" withString:@"-"];
    body = [body stringByReplacingOccurrencesOfString:@"/" withString:@"_"];
    body = [body stringByReplacingOccurrencesOfString:@"=" withString:@""];
    return [NSString stringWithFormat:@"fixture.%@.local", body];
}

static NSDictionary *grant(NSString *name) {
    NSString *audience = [NSString stringWithFormat:@"https://%@.happy-clusters.com/", name];
    NSDictionary *claims = [name isEqual:@"api"]
        ? @{@"sub": @"fixture", @"aud": audience}
        : @{@"sub": @"fixture", @"aud": @[audience, @"https://happy-clusters.com/"], @"happy_server": audience};
    return @{@"access_token": syntheticToken(claims),
             @"refresh_token": [@"fixture-" stringByAppendingString:name], @"expires_in": @3600};
}

static NSString *pictureRevision(void) {
    return [@"" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0];
}

static NSString *pictureURL(void) {
    return [@"https://api.happy-clusters.com/v1/servers/one/image?v=" stringByAppendingString:pictureRevision()];
}

static NSArray *directory(void) {
    if (mode == QuitChooser) {
        return @[@{@"id": @"one", @"name": @"studio", @"image": @{@"url": pictureURL()}},
                 @{@"id": @"two", @"name": @"orbit"}];
    }
    return @[@{@"id": @"one", @"name": @"studio"}, @{@"id": @"two", @"name": @"orbit"}];
}

// Neither image import can reach a socket in the disconnected runner.
uint32_t hb_avatar_prepare(const uint8_t *url, size_t n, const uint8_t *token, size_t tn) {
    EXPECT(NO);
    return 0;
}

static BOOL matches(const uint8_t *bytes, size_t length, NSString *expected) {
    return [[[NSString alloc] initWithBytes:bytes length:length encoding:NSUTF8StringEncoding] isEqual:expected];
}

uint32_t hb_avatar_prepare_scoped(const uint8_t *url, size_t n, const uint8_t *token, size_t tn,
                                  const uint8_t *account, size_t an, const uint8_t *scope, size_t sn,
                                  const uint8_t *revision, size_t rn, uint32_t onlyLocal) {
    EXPECT(++pictures == 1 && (mode == QuitChooser || mode == ResumeChooser));
    EXPECT(matches(url, n, pictureURL()) && matches(revision, rn, pictureRevision()));
    EXPECT(matches(account, an, @"fixture") && matches(scope, sn, @"3:onehttps://studio.happy-clusters.com"));
    if (mode == ResumeChooser) EXPECT(onlyLocal == 1 && tn == 0);
    else EXPECT(onlyLocal == 0 && tn > 0);
    return 300000;
}

// Only the synthetic sign-in and explicit choice stages have in-memory replies.
// Every other request fails immediately, without opening a socket or system UI.
static uint32_t reply(uint32_t kind, uint32_t status, NSData *data) {
    static uint32_t serial = 100000;
    uint32_t request = ++serial;
    dispatch_async(dispatch_get_main_queue(), ^{
        hb_receive(kind, request, status, data.bytes, data.length);
    });
    return request;
}

uint32_t hb_authorize(const uint8_t *url, size_t length, const uint8_t *callback, size_t callbackLength) {
    EXPECT((mode == FirstChoice || mode == LastChoice || mode == QuitChooser) && ++approved == 1);
    NSString *value = [[NSString alloc] initWithBytes:url length:length encoding:NSUTF8StringEncoding];
    NSURLComponents *parts = [NSURLComponents componentsWithString:value];
    NSString *state = nil;
    for (NSURLQueryItem *item in parts.queryItems) if ([item.name isEqual:@"state"]) state = item.value;
    EXPECT(state.length == 64);
    NSString *target = [[NSString alloc] initWithBytes:callback length:callbackLength encoding:NSUTF8StringEncoding];
    NSString *code = [@"" stringByPaddingToLength:43 withString:@"A" startingAtIndex:0];
    NSString *result = [NSString stringWithFormat:@"%@?code=%@&state=%@", target, code, state];
    return reply(12, 1, [result dataUsingEncoding:NSUTF8StringEncoding]);
}

uint32_t hb_request(uint32_t format, const uint8_t *method, size_t methodLen, const uint8_t *url,
                    size_t urlLen, const uint8_t *token, size_t tokenLen, const uint8_t *body, size_t bodyLen) {
    calls++;
    if (mode == ResumeChooser) {
        EXPECT(step == 1 && calls == 1 && ++issued == 1);
        EXPECT(matches(method, methodLen, @"POST"));
        EXPECT(matches(url, urlLen, @"https://api.happy-clusters.com/v1/servers/two/token"));
        EXPECT(tokenLen && [accountToken isEqualToData:[NSData dataWithBytes:token length:tokenLen]]);
        return reply(9, 200, json(grant(@"orbit")));
    }
    if (mode != FirstChoice && mode != LastChoice && mode != QuitChooser) return 0;
    NSString *value = [[NSString alloc] initWithBytes:url length:urlLen encoding:NSUTF8StringEncoding];
    NSString *path = [NSURLComponents componentsWithString:value].path;
    if ([path isEqual:@"/token"]) {
        NSString *identity = syntheticToken(@{@"sub": @"fixture", @"aud": @"happy"});
        return reply(9, 200, json(@{@"id_token": identity}));
    }
    if ([path isEqual:@"/v1/session"]) return reply(9, 200, json(grant(@"api")));
    if ([path isEqual:@"/v1/servers"]) {
        NSDictionary *list = @{@"account": @{@"id": @"fixture"}, @"servers": directory()};
        return reply(9, 200, json(list));
    }
    EXPECT(mode != QuitChooser);
    BOOL first = [path isEqual:@"/v1/servers/one/token"];
    EXPECT(first || [path isEqual:@"/v1/servers/two/token"]);
    if (++issued == 1) EXPECT(first == (mode == FirstChoice));
    if (issued == 2) { EXPECT(!first); held = 200000; return held; }
    return reply(9, 200, json(grant(first ? @"studio" : @"orbit")));
}

static void seed(void) {
    NSNumber *expires = @((uint64_t)hb_wall_ms() + 3600000);
    NSDictionary *local = @{
        @"version": @1, @"account": @{@"id": @"fixture"}, @"target": @"one",
        @"origin": @"https://studio.happy-clusters.com",
        @"servers": directory(), @"opened": @[@"one", @"two"]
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

static void rail(uint32_t first, uint32_t second) {
    EXPECT(hb_test_links(DirectoryCount) == 2);
    EXPECT(hb_test_links(LinkedCount) == (second ? 2 : 1));
    EXPECT(hb_test_links(LinkAt) == first && hb_test_links(LinkAt + 1) == second);
}

static uint32_t key(const char *value) {
    return hb_test_event(5, 0, 0, now, 1, (const uint8_t *)value, strlen(value)) % 10000;
}

static void cold(uint32_t kind, uint32_t value) {
    if (value == SignedOut) {
        EXPECT(!step && !calls && !approved);
        EXPECT(key("Enter") == 2);
        return;
    }
    if (value == Choosing) {
        EXPECT(!issued && calls == 3 && approved == 1 && !hb_test_links(LinkedCount));
        if (mode == QuitChooser) {
            EXPECT(!hb_test_links(HasWorkspace) && pictures == 1);
            if (!step++) {
                // Quit as soon as the chooser appears. Use the same drain as
                // the Mac host instead of waiting for an arbitrary delay.
                hb_preferences_flush(^{
                    EXPECT(hb_test_action(0) == Choosing && calls == 3 && !issued);
                    puts("PASS quitting at the chooser drains the account save without opening a server");
                    exit(0);
                });
            }
            return;
        }
        if (mode == LastChoice) EXPECT(key("End") == Choosing && !issued);
        EXPECT(key("Enter") == 3 && issued == 1);
        return;
    }
    // The chooser save can finish while the first server grant is in flight.
    if (kind == 15 && value == 3 && issued == 1 && !step) return;
    if (kind != 15) { EXPECT(value == 2 || value == 3 || value == Orbit); return; }
    if (mode == LastChoice) {
        EXPECT(value == Orbit && issued == 1);
        rail(2, 0);
        puts("PASS End then Enter selects only the last directory member with one grant");
        exit(0);
    }
    switch (step++) {
        case 0: {
            EXPECT(value == Studio && issued == 1 && calls == 4);
            rail(1, 0);
            puts("PASS fresh Enter opens only Studio and requests no grant before choice");
            uint32_t original = hb_test_action(0);
            EXPECT(hb_test_action(4) == original && held && hb_test_links(Adding));
            for (int i = 0; i < 30; i++) EXPECT(hb_test_action(4) == original);
            EXPECT(issued == 2 && hb_test_action(20) == original && !hb_test_links(Adding));
            NSData *late = json(grant(@"orbit"));
            EXPECT(hb_test_event(9, held, 200, now, 1, late.bytes, late.length) == original);
            rail(1, 0);
            puts("PASS canceled addition ignores its held reply after 30 duplicate choices");
            EXPECT(hb_test_action(4) == original && issued == 3 && hb_test_links(Adding));
            break;
        }
        case 1: {
            EXPECT(value == Orbit && !hb_test_links(Adding) && !hb_test_links(AddFailed));
            rail(2, 1);
            uint32_t revision = hb_test_links(RosterRevision);
            uint32_t current = hb_test_action(0);
            EXPECT(hb_test_action(19) == current && hb_test_links(RosterRevision) == revision + 1);
            rail(1, 2);
            puts("PASS fresh links sort Orbit before Studio and moving Studio first keeps Orbit active");
            break;
        }
        case 2:
            EXPECT(value == Orbit && hb_test_target((const uint8_t *)"one", 3) % 10000 == SavedStudio);
            EXPECT(hb_test_links(WarmGrant) && hb_test_action(9) % 10000 == Studio + 100);
            EXPECT(issued == 3 && calls == 6);
            break;
        case 3:
            EXPECT(value == Studio + 100 && issued == 3);
            rail(1, 2);
            puts("PASS return to a linked server needs no further grant and preserves order");
            exit(0);
        default: EXPECT(NO);
    }
}

static void checkUnselectedRecord(const uint8_t *body, size_t length) {
    NSData *data = [NSData dataWithBytes:body length:length];
    NSDictionary *saved = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    EXPECT([saved[@"account_id"] isEqual:@"fixture"]);
    accountToken = [saved[@"account"][@"access_token"] dataUsingEncoding:NSUTF8StringEncoding];
    EXPECT(accountToken.length && [saved[@"account"][@"refresh_token"] length]);
    EXPECT([saved[@"account_expires"] unsignedLongLongValue] > hb_wall_ms());
    EXPECT(![saved[@"server_id"] length] && ![saved[@"server_name"] length]);
    EXPECT(![saved[@"server_expires"] unsignedLongLongValue]);
    EXPECT(![saved[@"server"][@"access_token"] length] && ![saved[@"server"][@"refresh_token"] length]);
    NSDictionary *local = saved[@"local"];
    EXPECT([local[@"version"] isEqual:@1] && [local[@"account"][@"id"] isEqual:@"fixture"]);
    EXPECT(![local[@"opened"] count] && ![local[@"target"] length]);
    EXPECT(![local[@"origin"] length] && ![local[@"signal"] length]);
    NSArray *members = local[@"servers"];
    EXPECT(members.count == 2 && [members[0][@"id"] isEqual:@"one"] && [members[1][@"id"] isEqual:@"two"]);
    puts("PASS saved account has both eligible members and no linked server, workspace or server grant");
}

static void resumeChoice(uint32_t kind, uint32_t value) {
    if (!step) {
        EXPECT(kind == 15 && value == Choosing && !hb_test_links(HasWorkspace));
        for (int i = 0; i < 100; i++) tick(1, Choosing);
        EXPECT(key("End") == Choosing && !hb_test_links(HasWorkspace));
        EXPECT(!calls && !approved && pictures == 1);
        puts("PASS relaunch shows only the chooser with a single local picture read and no provider or network request");
        step = 1;
        EXPECT(key("Enter") == 3 && issued == 1);
        return;
    }
    EXPECT(calls == 1 && issued == 1 && !approved);
    if (kind == 9) { EXPECT(value == 3); return; }
    EXPECT(kind == 15 && value == Orbit);
    rail(2, 0);
    puts("PASS End then Enter uses the restored account for exactly one Orbit grant");
    exit(0);
}

void hb_receive(uint32_t kind, uint32_t id, uint32_t status, const uint8_t *body, size_t length) {
    if (mode == Seed) { EXPECT(status == 1); exit(0); }
    if (mode == ResumeChooser && !step) {
        EXPECT(kind == 15 && status == 1 && length);
        checkUnselectedRecord(body, length);
    }
    uint32_t value = hb_test_event(kind, id, status, now, 1, body, length) % 10000;
    if (mode == FirstChoice || mode == LastChoice || mode == QuitChooser) { cold(kind, value); return; }
    if (mode == ResumeChooser) { resumeChoice(kind, value); return; }
    if (kind != 15) return;
    if (mode == SelectedRestart) {
        EXPECT(value == SavedOrbit && !calls && !approved && !pictures);
        timing("preload to single saved scope paused on Orbit", launchStart);
        rail(2, 0);
        puts("PASS a third process starts offline on Orbit with only that server linked");
        exit(0);
    }
    if (mode == LinkedRestart) {
        EXPECT(value == SavedStudio && !calls);
        timing("preload to reordered saved scope paused on Studio", launchStart);
        rail(1, 2);
        NSData *data = [NSData dataWithBytes:body length:length];
        NSDictionary *saved = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        EXPECT([saved[@"local"][@"placed"] isEqual:@2]);
        puts("PASS fresh process restores Studio then Orbit with both manual positions, Studio active and no requests");
        exit(0);
    }
    if (mode == LastRestart) {
        EXPECT(value == SavedOrbit && !calls);
        rail(2, 0);
        EXPECT(hb_test_target((const uint8_t *)"one", 3) % 10000 == SavedOrbit);
        EXPECT(hb_test_links(AddFailed) && !hb_test_links(Adding) && !calls);
        rail(2, 0);
        puts("PASS unopened directory member cannot displace the only saved link while offline");
        exit(0);
    }
    if (mode == Switch && step++ == 0) {
        EXPECT(value == SavedStudio && !calls);
        for (int i = 0; i < 1000; i++) tick(1, SavedStudio);
        EXPECT(hb_test_action(18) % 10000 == SavedStudio && !calls);
        uint64_t switched = mark();
        EXPECT(hb_test_action(4) % 10000 == SavedOrbit && !calls);
        timing("offline choice to paused Orbit on the main thread", switched);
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
        launchStart = mark();
        if (mode == Seed) seed();
        else hb_preferences_preload(^{ EXPECT(hb_test_event(11, 0, 0, now, 1, NULL, 0) == 0); });
        CFRunLoopRun();
        return 4;
    }
}
