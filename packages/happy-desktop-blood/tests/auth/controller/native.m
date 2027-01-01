#import <Foundation/Foundation.h>
#include <stdio.h>
#include <stdlib.h>
#include "happy.h"

#if !HB_QA
#error The session probe requires isolated QA storage and local routing.
#endif

extern uint32_t hb_test_action(uint32_t op);
extern uint32_t hb_test_links(uint32_t field);
extern uint32_t hb_test_target(const uint8_t *text, size_t length);
extern uint32_t hb_test_event(uint32_t kind, uint32_t id, uint32_t status, uint32_t now,
                              uint32_t native, const uint8_t *text, size_t length);
extern uint32_t blood_last_trap_code(void);
static uint64_t slot;
static uint32_t now = 1;
static BOOL holdSecret;
static uint32_t heldId;
static uint32_t barrierId;
static BOOL deferGrant;
static NSData *delayedGrant;
static uint32_t delayedId;

uint64_t hb_slot(uint64_t value) { if (value) slot = value; return slot; }
void hb_wake(uint32_t delay) {}
void hb_invalidate(void) {}
void hb_frame_next(void) {}
void hb_damage(double x, double y, double w, double h) {}
void hb_drag(void) {}

static void report(uint32_t value) {
    if (blood_last_trap_code()) exit(10);
    printf("%u\n", value);
    fflush(stdout);
}

void hb_receive(uint32_t kind, uint32_t id, uint32_t status, const uint8_t *text, size_t length) {
    if (!NSThread.isMainThread) exit(11);
    if (deferGrant && kind == 9 && status == 200 && length) {
        NSData *data = [NSData dataWithBytes:text length:length];
        NSDictionary *json = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if ([json isKindOfClass:NSDictionary.class] && json[@"access_token"]) {
            deferGrant = NO;
            delayedId = id;
            delayedGrant = data;
            report(9002);
            return;
        }
    }
    if (kind == 15 && id == barrierId && barrierId) {
        if (status != 2) exit(12);
        barrierId = 0;
        report(9001);
        return;
    }
    if (holdSecret && kind == 15 && status == 1 && length == 0) {
        holdSecret = NO;
        heldId = id;
        report(9000);
        return;
    }
    uint32_t value = hb_test_event(kind, id, status, now, 1, text, length);
    // Detached cache-clear callbacks have no session phase of their own.
    if (kind != 18) report(value);
}

static void command(uint32_t op) {
    if (op == 10) hb_receive(11, 0, 0, NULL, 0);
    else if (op == 11) hb_receive(5, 0, 0, (const uint8_t *)"Enter", 5);
    else if (op == 21) hb_receive(5, 0, 0, (const uint8_t *)"End", 3);
    else if (op == 22) {
        // This fixture has at most two entries. Encode the directory size,
        // linked count and two one-based indices in the reserved 6000s.
        report(6000 + hb_test_links(1) * 100 + hb_test_links(0) * 10 + hb_test_links(10));
        report(7000 + hb_test_links(11));
    }
    else if (op == 23) report(8000 + hb_test_links(3));
    else if (op == 12) holdSecret = YES;
    else if (op == 16) deferGrant = YES;
    else if (op == 17 && delayedGrant) {
        hb_receive(9, delayedId, 200, delayedGrant.bytes, delayedGrant.length);
        delayedGrant = nil;
        delayedId = 0;
    }
    else if (op == 14) {
        // A read of a nonexistent QA key is ordered behind all previous writes.
        const char key[] = "qa.barrier";
        barrierId = hb_secret(0, (const uint8_t *)key, sizeof(key)-1, NULL, 0);
        if (!barrierId) exit(13);
    }
    else if (op == 13 && heldId) {
        hb_receive(15, heldId, 1, NULL, 0);
        heldId = 0;
    } else if (op >= 1000) {
        now += op;
        hb_receive(0, 0, 0, NULL, 0);
    } else report(hb_test_action(op));
}

int main(void) {
    @autoreleasepool {
        if (!getenv("HAPPY_BLOOD_QA_ORIGIN") || !getenv("HAPPY_BLOOD_PROFILE")) return 4;
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
            uint32_t op;
            while (scanf("%u", &op) == 1) {
                if (op == 15) {
                    char id[129];
                    if (scanf("%128s", id) != 1) exit(14);
                    NSData *server = [NSData dataWithBytes:id length:strlen(id)];
                    dispatch_async(dispatch_get_main_queue(), ^{ report(hb_test_target(server.bytes, server.length)); });
                    continue;
                }
                uint32_t value = op;
                dispatch_async(dispatch_get_main_queue(), ^{ command(value); });
            }
            dispatch_async(dispatch_get_main_queue(), ^{ exit(0); });
        });
        // std.hot boxes belong to the thread that opened them. Deliver UI
        // commands and actual URLSession callbacks on that same thread.
        CFRunLoopRun();
    }
}
