// Test-only host. All workspace requests go through the app's QA build of IO.m.
#import <Foundation/Foundation.h>
#include <mach/mach.h>
#include <time.h>
#include "store.h"

#if !HB_QA
#error The workspace test host requires isolated I/O
#endif

static uint64_t slot, nextWake = UINT64_MAX;
static unsigned long ticks, frames, replies, calls;
static double totalMs, maxMs;

uint64_t hb_slot(uint64_t value) {
    if (value) slot = value;
    return slot;
}

void hb_invalidate(void) {}
void hb_frame_next(void) {}
void hb_drag(void) {}
void hb_damage(double x, double y, double w, double h) {}

void hb_test_report(const uint8_t *p, size_t n) {
    fwrite(p, 1, n, stdout);
    putchar('\n');
    fflush(stdout);
}

static uint64_t nanos(void) {
    return clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW);
}

void hb_receive(uint32_t kind, uint32_t id, uint32_t status, const uint8_t *text, size_t len) {
    if (![NSThread isMainThread]) exit(73);
    uint64_t start = nanos();
    hb_test_step(kind, id, status, start / 1e6, 1, text, len);
    if (blood_last_trap_code()) exit(70);
    if (kind == 100) return;
    double elapsed = (nanos() - start) / 1e6;
    totalMs += elapsed;
    maxMs = fmax(maxMs, elapsed);
    calls++;
    if (kind == 0) ticks++;
    if (kind == 9) replies++;
    if (kind == 13 && status == 1) frames++;
}

void hb_wake(uint32_t delay) {
    uint64_t dt = delay * NSEC_PER_MSEC;
    uint64_t at = nanos() + dt;
    if (at >= nextWake) return;
    nextWake = at;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, dt), dispatch_get_main_queue(), ^{
        if (at != nextWake) return;
        nextWake = UINT64_MAX;
        hb_receive(0, 0, 0, NULL, 0);
    });
}

static void metrics(void) {
    mach_task_basic_info_data_t info;
    mach_msg_type_number_t count = MACH_TASK_BASIC_INFO_COUNT;
    if (task_info(mach_task_self(), MACH_TASK_BASIC_INFO, (task_info_t)&info, &count) != KERN_SUCCESS) exit(71);
    printf("{\"rssBytes\":%llu,\"updateCount\":%lu,\"ticks\":%lu,\"httpResponses\":%lu,\"streamFrames\":%lu,"
           "\"updateMs\":%.6f,\"maxUpdateMs\":%.6f}\n", (unsigned long long)info.resident_size, calls,
           ticks, replies, frames, totalMs, maxMs);
    fflush(stdout);
}

int main(void) {
    if (!getenv("HAPPY_BLOOD_PROFILE") || !getenv("HAPPY_BLOOD_QA_ORIGIN")) return 72;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
        char *line = NULL;
        size_t capacity = 0;
        ssize_t length;
        while ((length = getline(&line, &capacity, stdin)) > 0) {
            dispatch_sync(dispatch_get_main_queue(), ^{
                @autoreleasepool {
                    if (!strcmp(line, "metrics\n")) metrics();
                    else hb_receive(100, 0, 0, (const uint8_t *)line, (size_t)length);
                }
            });
        }
        free(line);
        exit(0);
    });
    // Like AppKit, keep the physical main thread alive for Blood's thread-local slot.
    @autoreleasepool {
        [NSTimer scheduledTimerWithTimeInterval:3600 repeats:NO block:^(NSTimer *timer) { exit(74); }];
        CFRunLoopRun();
    }
    return 75;
}
