#include "../../../platform/mac/IO.m"
#include <assert.h>

static NSMutableArray<NSString *> *rows;
static NSString *result;
static uint32_t expected, status;
static BOOL completed;
static NSMutableDictionary *chain;
static NSString *const scope = @"6:studiohttps://studio.happy-clusters.com";
static NSString *const seed = @"[{\"key\":\"z\",\"value\":\"one\\nline\",\"remove\":false},{\"key\":\"a\",\"value\":\"two\",\"remove\":false}]";
static NSString *const edit = @"[{\"key\":\"a\",\"value\":\"new\",\"remove\":false},{\"key\":\"z\",\"value\":\"\",\"remove\":true}]";
void hb_invalidate(void) { abort(); }
void hb_receive(uint32_t kind, uint32_t number, uint32_t code, const uint8_t *p, size_t len) {
    assert(NSThread.isMainThread && kind == 18);
    if (chain) { chain[@(number)] = @(code); return; }
    assert(expected == number && !completed);
    NSString *value = string(p, len, maxValue + 257);
    assert(value);
    if (code == 4) [rows addObject:value];
    else { result = value; status = code; completed = YES; }
}

static void waitFor(BOOL (^done)(void)) {
    NSDate *limit = [NSDate dateWithTimeIntervalSinceNow:10];
    while (!done() && limit.timeIntervalSinceNow > 0) {
        [NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    }
    assert(done());
}

static uint32_t call(uint32_t action, NSString *a, NSString *s, NSString *k, NSString *v) {
    NSData *account = utf8(a), *space = utf8(s), *key = utf8(k), *value = utf8(v);
    return hb_local(action, account.bytes, account.length, space.bytes, space.length, key.bytes, key.length, value.bytes, value.length);
}

static NSString *check(uint32_t action, NSString *a, NSString *s, NSString *k, NSString *v, uint32_t want) {
    completed = NO;
    rows = [NSMutableArray array];
    expected = call(action, a, s, k, v);
    assert(expected && !completed);
    waitFor(^BOOL{ return completed; });
    if (status != want) fprintf(stderr, "Unexpected local response for op %u, got %u expected %u\n", action, status, want);
    assert(status == want);
    return result;
}

static NSString *checkSeed(void) {
    NSString *version = check(3, @"A", scope, @"", @"", 1);
    assert(([rows isEqual:@[@"a\ntwo", @"z\none\nline"]]));
    return version;
}

static void checkChain(NSString *account, BOOL clear, BOOL invalid) {
    chain = [NSMutableDictionary dictionary];
    uint32_t first = call(4, account, scope, @"0", invalid ? @"[{}]" : seed);
    NSString *reference = [NSString stringWithFormat:@"@%u", first];
    assert(first && !call(4, @"other", scope, reference, edit));
    assert(!call(4, account, @"other", reference, edit));
    if (clear) assert(call(5, account, scope, @"", @""));
    uint32_t second = call(4, account, scope, reference, edit);
    assert(second);
    waitFor(^BOOL{ return chain[@(second)] != nil; });
    assert([chain[@(first)] intValue] == (invalid ? 0 : 1));
    assert([chain[@(second)] intValue] == (invalid ? 0 : clear ? 3 : 1));
    assert(!call(4, account, scope, reference, edit));
    chain = nil;
    check(3, account, scope, @"", @"", clear || invalid ? 2 : 1);
    if (!clear && !invalid) assert(rows.count == 1 && [rows[0] isEqual:@"a\nnew"]);
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        assert(argc == 2 && getenv("HAPPY_BLOOD_PROFILE"));
        __block BOOL ready = NO;
        hb_preferences_preload(^{ ready = YES; });
        waitFor(^BOOL{ return ready; });
        assert(!call(0, @"A", scope, @"profile", @""));
        assert(!call(3, @"", scope, @"", @""));
        assert(!call(6, @"", @"", @"", @""));
        assert(!call(4, @"A", @"", @"0", @"[]"));
        if (!strncmp(argv[1], "boundary-", 9)) {
            NSString *initial = @"[{\"key\":\"10002.100\",\"value\":\"old\",\"remove\":false},{\"key\":\"cursor\",\"value\":\"old\",\"remove\":false}]";
            NSString *update = @"[{\"key\":\"10002.100\",\"value\":\"new\",\"remove\":false},{\"key\":\"cursor\",\"value\":\"new\",\"remove\":false}]";
            if (!strcmp(argv[1], "boundary-seed")) {
                check(4, @"A", scope, @"0", initial, 1);
                assert([hb_local_qa_metrics()[@"actionCommits"] intValue] == 1);
                assert([hb_local_qa_metrics()[@"checkpointGeneration"] intValue] == 1);
            } else if (!strcmp(argv[1], "boundary-edit")) {
                NSString *g = check(3, @"A", scope, @"", @"", 1);
                check(4, @"A", scope, @"0", update, 3);
                check(4, @"A", scope, g, initial, 1);
                check(4, @"A", scope, g, @"[{\"key\":\"10002.100\",\"value\":\"bad\",\"remove\":false},{}]", 0);
                g = check(4, @"A", scope, g, @"[{\"key\":\"10002.1000\",\"value\":\"neighbor\",\"remove\":false}]", 1);
                check(4, @"A", scope, g, update, 1);
            } else {
                BOOL after = !strcmp(argv[1], "boundary-after");
                assert(after || !strcmp(argv[1], "boundary-before"));
                NSString *g = check(3, @"A", scope, @"", @"", 1);
                assert([g isEqual:after ? @"3" : @"2"]);
                assert([hb_local_qa_metrics()[@"checkpointGeneration"] intValue] == g.intValue);
                assert([hb_local_qa_metrics()[@"lastReadHasActionRecord"] boolValue]);
                assert([hb_local_qa_metrics()[@"actionCommits"] intValue] == 0);
                assert(rows.count == 3 && [rows[1] isEqual:@"10002.1000\nneighbor"]);
                assert([rows[0] isEqual:after ? @"10002.100\nnew" : @"10002.100\nold"]);
                assert([rows[2] isEqual:after ? @"cursor\nnew" : @"cursor\nold"]);
            }
            return 0;
        }
        if (!strcmp(argv[1], "empty")) {
            assert([check(3, @"A", scope, @"", @"", 2) isEqual:@"0"]);
            check(0, @"", @"auth", @"profile", @"", 2);
        } else if (!strcmp(argv[1], "seed")) {
            check(1, @"", @"auth", @"profile", @"fixture", 1);
            expected = call(4, @"A", scope, @"0", seed);
            completed = NO;
            __block BOOL flushed = NO;
            hb_preferences_flush(^{ flushed = YES; });
            waitFor(^BOOL{ return flushed; });
            assert(completed && status == 1 && [result integerValue] > 0);
        } else if (!strcmp(argv[1], "fault")) {
            NSString *version = checkSeed();
            check(4, @"A", scope, version, edit, 0);
            assert([checkSeed() isEqual:version]);
            assert([hb_local_qa_metrics()[@"writes"] intValue] == 0);
        } else {
            assert(!strcmp(argv[1], "restore"));
            NSString *version = checkSeed();
            assert([check(0, @"", @"auth", @"profile", @"", 1) isEqual:@"fixture"]);
            assert([check(4, @"A", scope, version, seed, 1) isEqual:version]);
            assert([check(4, @"A", scope, @"0", edit, 3) isEqual:version]);
            assert([hb_local_qa_metrics()[@"writes"] intValue] == 0);
            check(4, @"A", scope, version, @"[{\"key\":\"a\",\"value\":\"changed\",\"remove\":false},{}]", 0);
            assert([checkSeed() isEqual:version]);
            NSString *changed = check(4, @"A", scope, version, edit, 1);
            assert(![changed isEqual:version]);
            assert([hb_local_qa_metrics()[@"writes"] intValue] == 2 && [hb_local_qa_metrics()[@"bytesChanged"] intValue] == 11);
            assert([hb_local_qa_metrics()[@"storedBytes"] intValue] == 10);
            uint32_t cancel = call(3, @"A", scope, @"", @"");
            assert(cancel);
            hb_cancel(cancel);
            check(3, @"A", scope, @"", @"", 1);
            assert(rows.count == 1 && [rows[0] isEqual:@"a\nnew"]);
            check(4, @"B", scope, @"0", seed, 1);
            check(5, @"A", scope, @"", @"", 1);
            NSString *tombstone = check(3, @"A", scope, @"", @"", 2);
            assert([check(4, @"A", scope, changed, seed, 3) isEqual:tombstone]);
            check(6, @"A", @"", @"", @"", 1);
            check(4, @"A", scope, tombstone, seed, 3);
            check(4, @"A", @"unseen", @"0", seed, 3);
            check(3, @"B", scope, @"", @"", 1);
            assert(rows.count == 2);
            check(2, @"", @"auth", @"profile", @"", 1);
            check(0, @"", @"auth", @"profile", @"", 2);
            assert([hb_local_qa_metrics()[@"storedBytes"] intValue] == 11);
            assert(!call(4, @"A", scope, @"@9000", seed));
            checkChain(@"C", NO, NO);
            checkChain(@"D", YES, NO);
            checkChain(@"E", NO, YES);
            uint32_t canceled = call(4, @"F", scope, @"0", seed);
            assert(canceled);
            hb_cancel(canceled);
            assert(!call(4, @"F", scope, [NSString stringWithFormat:@"@%u", canceled], edit));
            check(3, @"F", scope, @"", @"", 1);
            assert(rows.count == 2);
            puts("SQLite predecessor chaining, clear race, failed dependency and scope checks passed");
            puts("SQLite restart, flush, profile separation, ordered reads, conflict, rollback, cancellation and tombstones passed");
        }
    }
}
