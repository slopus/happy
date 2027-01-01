// Windowless, synthetic, no socket or file dependencies. Build with HB_QA=1.
#include "../../../platform/mac/IO.m"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/resource.h>
#include <time.h>
#if !HB_QA
#error Test fixture must run in a private build
#endif

static double nowMs(void) { return (double)clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1e6; }
static double terminal;
static unsigned delivered;
static uint32_t sequence[8], statuses[8];
static size_t sizes[8];

void hb_invalidate(void) {}
void hb_receive(uint32_t kind, uint32_t number, uint32_t status, const uint8_t *data, size_t length) {
    assert(NSThread.isMainThread && kind == Http && delivered < 8);
    assert(!length || data);
    sequence[delivered] = number;
    statuses[delivered] = status;
    sizes[delivered++] = length;
    terminal = nowMs();
}

static HBOperation *body(NSUInteger n) {
    HBOperation *op = begin(Http);
    assert(op);
    op.status = 200;
    op.data = [NSMutableData dataWithLength:n];
    if (n) memset(op.data.mutableBytes, 'a', n);
    return op;
}

static void pump(double start) {
    CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.0001, false);
    assert(nowMs() - start < 3000);
}

static int compareMs(const void *a, const void *b) {
    double x = *(double *)a, y = *(double *)b;
    return x < y ? -1 : x > y ? 1 : 0;
}

enum { trials = 21 };
static void report(const char *mode, const char *phase, BOOL unicode, NSUInteger n, double *samples) {
    int missed = 0, over5 = 0;
    for (int j = 0; j < trials; j++) { over5 += samples[j] >= 5; missed += samples[j] > 25; }
    qsort(samples, trials, sizeof(double), compareMs);
    struct rusage stats = {};
    assert(!getrusage(RUSAGE_SELF, &stats));
    printf("%s,%s,%s,%lu,%d,%.4f,%.4f,%.4f,%d,%d,%ld\n", mode, phase, unicode ? "mixed" : "ascii",
           (unsigned long)n, trials, samples[10], samples[19], samples[20], over5, missed, (long)stats.ru_maxrss);
}

static void measure(NSUInteger n, BOOL unicode, BOOL baseline) {
    double sync[trials], queue[trials], total[trials];
    NSMutableData *payload = [NSMutableData dataWithLength:n];
    uint8_t *p = payload.mutableBytes;
    memset(p, 'a', n);
    if (unicode) for (NSUInteger k = 16; k + 4 < n; k += 113) { p[k] = 0xc3; p[k+1] = 0xa9; }
    for (int i = 0; i < trials; ++i) @autoreleasepool {
        HBOperation *op = begin(Http);
        assert(op);
        op.status = 200;
        op.data = payload;
        __block double reacted = 0;
        CFRunLoopPerformBlock(CFRunLoopGetMain(), kCFRunLoopDefaultMode, ^{ reacted = nowMs(); });
        CFRunLoopWakeUp(CFRunLoopGetMain());
        terminal = delivered = 0;
        double start = nowMs();
        if (baseline) {
            if (!string(op.data.bytes, op.data.length, maxBody)) finish(op, 0, nil);
            else finish(op, op.status, op.data);
        } else finishHTTP(op, NO);
        sync[i] = nowMs() - start;
        while (!reacted || !terminal || validatingHTTP) pump(start);
        assert(delivered == 1 && sequence[0] == op.number && statuses[0] == 200 && sizes[0] == n);
        queue[i] = reacted - start;
        total[i] = terminal - start;
    }
    const char *mode = baseline ? "before" : "after";
    report(mode, "main", unicode, n, sync);
    report(mode, "queued", unicode, n, queue);
    report(mode, "terminal", unicode, n, total);
    fflush(stdout);
}

static void correctness(void) {
    const NSUInteger chunk = 128 * 1024;
    const uint8_t emoji[] = {0xf0, 0x9f, 0x92, 0xa1};
    for (NSUInteger delta = 0; delta <= 4; ++delta) @autoreleasepool {
        HBOperation *op = body(3 * chunk);
        uint8_t *bytes = op.data.mutableBytes;
        memcpy(bytes + chunk - delta, emoji, sizeof(emoji));
        assert(validHTTP(op));
        bytes[chunk - delta + 3] = 0xff;
        assert(!validHTTP(op));
        hb_cancel(op.number);
    }
    HBOperation *large = body(2 * chunk), *small = body(9), *bad = body(chunk + 5);
    HBOperation *canceled = body(chunk), *empty = body(0), *error = body(4);
    ((uint8_t *)bad.data.mutableBytes)[chunk+4] = 0xc3;
    delivered = 0;
    double start = nowMs();
    finishHTTP(large, NO);
    finishHTTP(small, NO);
    finishHTTP(bad, NO);
    finishHTTP(canceled, NO);
    hb_cancel(canceled.number);
    finishHTTP(empty, NO);
    finishHTTP(error, YES);
    while (validatingHTTP) pump(start);
    assert(!pending.count && delivered == 5);
    assert(sequence[0] == large.number && statuses[0] == 200 && sizes[0] == 2 * chunk);
    assert(sequence[1] == small.number && statuses[1] == 200 && sizes[1] == 9);
    assert(sequence[2] == bad.number && !statuses[2] && !sizes[2]);
    assert(sequence[3] == empty.number && statuses[3] == 200 && !sizes[3]);
    assert(sequence[4] == error.number && !statuses[4] && !sizes[4]);
    fprintf(stderr, "Boundary UTF-8, malformed input, cancellation, FIFO, empty and failed bodies passed\n");
}

int main(int argc, const char **argv) { @autoreleasepool {
    BOOL old = argc == 2 && !strcmp(argv[1], "before");
    if (argc == 2 && (old || !strcmp(argv[1], "after"))) {
        const NSUInteger lengths[] = {4096, 128 * 1024, 4 * MiB, 16 * MiB};
        for (size_t i = 0; i < sizeof(lengths)/sizeof(*lengths); ++i) {
            @autoreleasepool { measure(lengths[i], NO, old); }
            @autoreleasepool { measure(lengths[i], YES, old); }
        }
    }
    if (!old) correctness();
    return 0;
} }
