// Controlled replay of synthetic operation-4 batches. This executable never
// starts the GUI, transport, authorization, or any production storage path.
#if !HB_QA
#error This replay tool requires an isolated QA build
#endif
#include "../../../platform/mac/IO.m"
#include <time.h>

static uint32_t expected, result;
static NSString *generation;
void hb_invalidate(void) { abort(); }
void hb_receive(uint32_t kind, uint32_t id, uint32_t status, const uint8_t *value, size_t length) {
    if (kind != 18 || id != expected || !NSThread.isMainThread) abort();
    result = status;
    generation = string(value, length, 32);
    expected = 0;
    CFRunLoopStop(CFRunLoopGetMain());
}

static BOOL submit(uint32_t action, const char *line, size_t n) {
    NSData *key = utf8(generation);
    expected = hb_local(action, (const uint8_t *)"qa", 2, (const uint8_t *)"replay", 6,
                        key.bytes, key.length, (const uint8_t *)line, n);
    if (!expected) return NO;
    uint64_t deadline = clock_gettime_nsec_np(CLOCK_UPTIME_RAW) + 30 * NSEC_PER_SEC;
    while (expected && clock_gettime_nsec_np(CLOCK_UPTIME_RAW) < deadline) {
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.05, false);
    }
    return !expected && generation.length && result == (action == 3 ? 2u : 1u);
}

static int64_t fileBytes(NSString *path) {
    struct stat info;
    return stat(path.fileSystemRepresentation, &info) == 0 ? info.st_size : 0;
}

static int pageWrites(void) {
    __block int written = 0;
    dispatch_sync(localQueue, ^{
        int highwater;
        if (sqlite3_db_status(localDB, SQLITE_DBSTATUS_CACHE_WRITE, &written, &highwater, 0) != SQLITE_OK) abort();
    });
    return written;
}

int main(void) {
    @autoreleasepool {
        const char *raw = getenv("HAPPY_BLOOD_PROFILE");
        if (!raw || raw[0] != '/' || mkdir(raw, 0700) != 0) return 2; // Must be a new directory.
        NSString *root = [NSString stringWithUTF8String:raw];
        NSString *db = [root stringByAppendingPathComponent:@"io/workspace.sqlite3"];
        NSString *wal = [db stringByAppendingString:@"-wal"];
        if (!submit(3, NULL, 0)) return 2;
        __block int64_t pageSize;
        dispatch_sync(localQueue, ^{ pageSize = localNumber("PRAGMA page_size", @[]); });
        const int initial = pageWrites();
        int prior = initial;
        char *line = malloc(localMaxWire + 2);
        if (!line) return 2;
        uint64_t elapsed = 0;
        size_t batch = 0, wire = 0;
        int64_t changed = 0, writes = 0;
        while (fgets(line, localMaxWire + 2, stdin)) {
            @autoreleasepool {
                size_t length = strlen(line);
                if (length && line[length - 1] == '\n') length--;
                else if (!feof(stdin)) { free(line); return 3; }
                if (length && line[length - 1] == '\r') length--;
                if (!length) continue;
                batch++;
                wire += length;
                uint64_t start = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
                if (!submit(4, line, length)) {
                    fprintf(stderr, "Batch %zu failed or exceeded a storage limit\n", batch);
                    free(line);
                    return 4;
                }
                uint64_t ns = clock_gettime_nsec_np(CLOCK_UPTIME_RAW) - start;
                elapsed += ns;
                NSDictionary *counters = hb_local_qa_metrics();
                int now = pageWrites();
                int64_t totalChanged = [counters[@"bytesChanged"] longLongValue];
                int64_t totalWrites = [counters[@"writes"] longLongValue];
                printf("{\"batch\":%zu,\"encodedBytes\":%zu,\"writes\":%lld,\"bytesChanged\":%lld,\"storedBytes\":%lld,"
                       "\"sqlitePageWrites\":%d,\"pageSize\":%lld,\"dbBytes\":%lld,\"walBytes\":%lld,\"ackMs\":%.3f}\n",
                       batch, length, totalWrites - writes, totalChanged - changed, [counters[@"storedBytes"] longLongValue],
                       now - prior, pageSize, fileBytes(db), fileBytes(wal), ns / 1e6);
                prior = now;
                writes = totalWrites;
                changed = totalChanged;
            }
        }
        free(line);
        if (ferror(stdin) || !batch) return 3;
        printf("{\"batches\":%zu,\"encodedBytes\":%zu,\"writes\":%lld,\"bytesChanged\":%lld,\"sqlitePageWrites\":%d,"
               "\"sqlitePageBytes\":%lld,\"dbBytes\":%lld,\"walBytes\":%lld,\"ackMs\":%.3f}\n",
               batch, wire, writes, changed, prior - initial, (prior - initial) * pageSize, fileBytes(db), fileBytes(wal), elapsed / 1e6);
    }
}
