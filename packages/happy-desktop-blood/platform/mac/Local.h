#pragma once
#include <sqlite3.h>

// Private to IO.m. Every database call, including setup and JSON parsing, runs
// on localQueue. The main queue owns request IDs and termination accounting.
enum { localMaxKeys = 4096, localMaxBytes = 32 * MiB, localMaxWire = 40 * MiB };
static dispatch_queue_t localQueue;
static sqlite3 *localDB;

static void localStart(void) {
    if (!localQueue) localQueue = dispatch_queue_create("engineering.happy.desktop.blood.local", DISPATCH_QUEUE_SERIAL);
}

static BOOL localOpen(void) {
    if (localDB) return YES;
    int dir = privateDirectory();
    if (dir < 0) return NO;
    char base[PATH_MAX];
    int file = openat(dir, "workspace.sqlite3", O_CREAT | O_RDWR | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK, 0600);
    struct stat info;
    BOOL valid = file >= 0 && !fstat(file, &info) && S_ISREG(info.st_mode) && info.st_nlink == 1 &&
        info.st_uid == geteuid() && !(info.st_mode & 0077) && !fcntl(dir, F_GETPATH, base);
    if (file >= 0) close(file);
    close(dir);
    if (!valid) return NO;
    NSString *path = [[NSString stringWithUTF8String:base] stringByAppendingPathComponent:@"workspace.sqlite3"];
    sqlite3 *db = NULL;
    if (sqlite3_open_v2(path.fileSystemRepresentation, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_NOFOLLOW | SQLITE_OPEN_NOMUTEX, NULL) == SQLITE_OK) {
        sqlite3_busy_timeout(db, 2000);
        sqlite3_db_config(db, SQLITE_DBCONFIG_DEFENSIVE, 1, NULL);
        const char *schema =
            "PRAGMA trusted_schema=OFF;PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;PRAGMA temp_store=MEMORY;"
            "CREATE TABLE IF NOT EXISTS records(a TEXT,s TEXT,k TEXT,v BLOB NOT NULL,PRIMARY KEY(a,s,k)) WITHOUT ROWID;"
            "CREATE TABLE IF NOT EXISTS checkpoints(a TEXT,s TEXT,g INTEGER NOT NULL,bytes INTEGER NOT NULL,n INTEGER NOT NULL,PRIMARY KEY(a,s)) WITHOUT ROWID;"
            "CREATE TABLE IF NOT EXISTS revisions(id INTEGER PRIMARY KEY CHECK(id=1),g INTEGER NOT NULL);"
            "CREATE TABLE IF NOT EXISTS revoked(a TEXT,s TEXT,g INTEGER NOT NULL,PRIMARY KEY(a,s)) WITHOUT ROWID;"
            "CREATE TABLE IF NOT EXISTS pictures(id INTEGER PRIMARY KEY,a TEXT,s TEXT,url TEXT,revision TEXT,v BLOB NOT NULL,UNIQUE(a,s,url,revision));"
            "INSERT OR IGNORE INTO revisions VALUES(1,0);";
        if (sqlite3_exec(db, schema, NULL, NULL, NULL) == SQLITE_OK) { localDB = db; return YES; }
    }
    sqlite3_close(db);
    return NO;
}

static sqlite3_stmt *localStatement(const char *sql, NSArray *args) {
    sqlite3_stmt *stmt = NULL;
    if (sqlite3_prepare_v2(localDB, sql, -1, &stmt, NULL) != SQLITE_OK) return NULL;
    int i = 1;
    for (id arg in args) {
        int rc;
        if ([arg isKindOfClass:NSData.class]) {
            NSData *data = arg;
            rc = data.length ? sqlite3_bind_blob(stmt, i, data.bytes, (int)data.length, SQLITE_TRANSIENT)
                             : sqlite3_bind_zeroblob(stmt, i, 0);
        } else if ([arg isKindOfClass:NSNumber.class]) rc = sqlite3_bind_int64(stmt, i, [arg longLongValue]);
        else rc = sqlite3_bind_text(stmt, i, [arg UTF8String], -1, SQLITE_TRANSIENT);
        if (rc != SQLITE_OK) { sqlite3_finalize(stmt); return NULL; }
        i++;
    }
    return stmt;
}

static BOOL localExec(const char *sql, NSArray *args) {
    sqlite3_stmt *stmt = localStatement(sql, args);
    BOOL ok = stmt && sqlite3_step(stmt) == SQLITE_DONE;
    sqlite3_finalize(stmt);
    return ok;
}

static int64_t localNumber(const char *sql, NSArray *args) {
    sqlite3_stmt *stmt = localStatement(sql, args);
    int64_t value = stmt && sqlite3_step(stmt) == SQLITE_ROW ? sqlite3_column_int64(stmt, 0) : -1;
    sqlite3_finalize(stmt);
    return value;
}

static BOOL localKey(NSString *key) {
    if (![key isKindOfClass:NSString.class] || !key.length || key.length > 256) return NO;
    for (NSUInteger i = 0; i < key.length; i++) {
        unichar c = [key characterAtIndex:i];
        if (c < 32 || c > 126) return NO;
    }
    return YES;
}

static BOOL localReadOne(NSArray *args, NSData **output) {
    sqlite3_stmt *stmt = localStatement("SELECT v FROM records WHERE a=? AND s=? AND k=?", args);
    if (!stmt) return NO;
    int rc = sqlite3_step(stmt);
    if (rc == SQLITE_ROW) {
        int n = sqlite3_column_bytes(stmt, 0);
        if (n > maxValue) rc = SQLITE_TOOBIG;
        else *output = [NSData dataWithBytes:sqlite3_column_blob(stmt, 0) length:(NSUInteger)n];
    }
    sqlite3_finalize(stmt);
    return rc == SQLITE_DONE || rc == SQLITE_ROW;
}

typedef struct {
    int64_t reads, writes, bytesRead, bytesChanged;
#if HB_QA
    BOOL actionChanged, actionPresent;
#endif
} HBLocalCounts;
#if HB_QA
static HBLocalCounts localCounters;
static NSUInteger localCommitAttempt, localActionCommits;
static int64_t localCheckpointGeneration;
// Crash-recovery instrumentation is one-shot and opt-in. Use only the private
// profile directory, never an externally supplied marker path. No payloads.
static int localBoundaryArm(BOOL *pauseAfter) {
    const char *phase = getenv("HAPPY_BLOOD_QA_ACTION_BOUNDARY");
    if (!phase || (strcmp(phase, "before") && strcmp(phase, "after"))) return -1;
    *pauseAfter = !strcmp(phase, "after");
    int dir = privateDirectory();
    if (dir < 0) return -1;
    struct stat st;
    if (fstatat(dir, "qa-action-arm", &st, AT_SYMLINK_NOFOLLOW) || !S_ISREG(st.st_mode) ||
        st.st_size || st.st_nlink != 1 || st.st_uid != geteuid() ||
        !fstatat(dir, "qa-action-before", &st, AT_SYMLINK_NOFOLLOW) || errno != ENOENT ||
        !fstatat(dir, "qa-action-after", &st, AT_SYMLINK_NOFOLLOW) || errno != ENOENT ||
        unlinkat(dir, "qa-action-arm", 0)) {
        close(dir);
        return -1;
    }
    return dir;
}

static void localBoundaryMark(int dir, const char *name, BOOL hold) {
    int fd = openat(dir, name, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fd < 0) return;
    close(fd);
    // The QA driver owns termination. If it disappears, resume automatically.
    if (hold) dispatch_semaphore_wait(dispatch_semaphore_create(0), dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC));
}

// Aggregate counts only. No account names, record keys, values or paths.
static NSDictionary *localQASnapshot;
NSDictionary *hb_local_qa_metrics(void) { return localQASnapshot ?: @{}; }
#endif

// The caller is on the serial worker. Wait for one bounded group at a time so
// reads never build up a second full workspace in the main queue.
static BOOL localEmit(HBOperation *op, NSArray<NSData *> *group) {
    __block BOOL active = YES;
    dispatch_sync(dispatch_get_main_queue(), ^{
        for (NSData *line in group) {
            if (pending[@(op.number)] != op) { active = NO; break; }
            hb_receive(18, op.number, 4, line.bytes, line.length);
        }
    });
    return active;
}

static uint32_t localSnapshot(HBOperation *op, NSArray *scope, HBLocalCounts *counts) {
    sqlite3_stmt *stmt = localStatement("SELECT k,v FROM records WHERE a=? AND s=? ORDER BY k", scope);
    if (!stmt) return 0;
    NSMutableArray *group = [NSMutableArray array];
    NSUInteger bytes = 0;
    int rc;
    while ((rc = sqlite3_step(stmt)) == SQLITE_ROW) {
        @autoreleasepool {
            const uint8_t *key = sqlite3_column_text(stmt, 0);
            int n = sqlite3_column_bytes(stmt, 0), length = sqlite3_column_bytes(stmt, 1);
            if (n > 256 || length > maxValue || counts->reads >= localMaxKeys || counts->bytesRead + length > localMaxBytes) {
                rc = SQLITE_TOOBIG;
                break;
            }
#if HB_QA
            if (n == 9 && !memcmp(key, "10002.100", 9)) counts->actionPresent = YES;
#endif
            NSMutableData *line = [NSMutableData dataWithBytes:key length:(NSUInteger)n];
            [line appendBytes:"\n" length:1];
            if (length) [line appendBytes:sqlite3_column_blob(stmt, 1) length:(NSUInteger)length];
            [group addObject:line];
            bytes += line.length;
            counts->reads++;
            counts->bytesRead += length;
            if (group.count >= 4 || bytes >= 128 * 1024) {
                if (!localEmit(op, group)) { rc = SQLITE_ABORT; break; }
                [group removeAllObjects];
                bytes = 0;
            }
        }
    }
    sqlite3_finalize(stmt);
    if (rc != SQLITE_DONE || (group.count && !localEmit(op, group))) return 0;
    return counts->reads ? 1 : 2;
}

static BOOL localChange(NSArray *args, NSData *value, int64_t *total, int64_t *count, HBLocalCounts *metrics) {
    NSData *prior = nil;
    if (!localReadOne(args, &prior)) return NO;
    if ((!prior && !value) || [prior isEqualToData:value]) return YES;
    BOOL ok = value ? localExec("INSERT OR REPLACE INTO records(a,s,k,v) VALUES(?,?,?,?)", [args arrayByAddingObject:value])
                    : localExec("DELETE FROM records WHERE a=? AND s=? AND k=?", args);
    if (ok) {
        *total += (int64_t)value.length - (int64_t)prior.length;
        *count += (value != nil) - (prior != nil);
        metrics->writes++;
        metrics->bytesChanged += value ? value.length : prior.length;
    }
    return ok;
}

static uint32_t localApply(HBOperation *op, uint32_t action, NSString *account, NSString *scope, NSString *key,
                           NSData *value, NSArray *batch, NSData **result, HBLocalCounts *counts) {
    NSArray *identity = @[account, scope];
    if (action == 0) {
        if (!localReadOne(@[account, scope, key], result)) return 0;
        counts->reads = 1;
        counts->bytesRead = (*result).length;
        return *result ? 1 : 2;
    }
    // The empty-scope generation is an account-wide tombstone. It protects
    // previously empty scopes too, including writers still running in old tabs.
    int64_t generation = localNumber("SELECT coalesce(max(g),0) FROM checkpoints WHERE a=? AND s IN (?, '')", identity);
    if (generation < 0) return 0;
    if (action == 3 || action == 4) {
        *result = utf8(@(generation).stringValue);
        if (action == 3) return localSnapshot(op, identity, counts);
        if (![key isEqualToString:@(generation).stringValue]) return 3;
    }
    int64_t total = 0, count = 0;
    if (action >= 5) {
        BOOL all = action == 6;
        NSArray *where = all ? @[account] : identity;
#if HB_QA
        counts->bytesChanged = localNumber(all ? "SELECT coalesce(sum(bytes),0) FROM checkpoints WHERE a=?" :
            "SELECT coalesce(sum(bytes),0) FROM checkpoints WHERE a=? AND s=?", where);
#endif
        if (!localExec(all ? "DELETE FROM records WHERE a=?" : "DELETE FROM records WHERE a=? AND s=?", where)) return 0;
        counts->writes = sqlite3_changes(localDB);
        if (!localExec(all ? "DELETE FROM pictures WHERE a=?" : "DELETE FROM pictures WHERE a=? AND s=?", where)) return 0;
        if (all && !localExec("DELETE FROM revoked WHERE a=?", where)) return 0;
        if (!localExec(all ? "DELETE FROM checkpoints WHERE a=?" : "DELETE FROM checkpoints WHERE a=? AND s=?", where)) return 0;
    } else {
        sqlite3_stmt *info = localStatement("SELECT bytes,n FROM checkpoints WHERE a=? AND s=?", identity);
        if (!info) return 0;
        int rc = sqlite3_step(info);
        if (rc == SQLITE_ROW) { total = sqlite3_column_int64(info, 0); count = sqlite3_column_int64(info, 1); }
        sqlite3_finalize(info);
        if (rc != SQLITE_ROW && rc != SQLITE_DONE) return 0;
        if (action < 3) {
            if (!localChange(@[account, scope, key], action == 1 ? value : nil, &total, &count, counts)) return 0;
        } else {
            NSMutableSet *seen = [NSMutableSet set];
#if HB_QA
            const char *fail = getenv("HAPPY_BLOOD_QA_FAIL_COMMIT");
            localCommitAttempt++;
#endif
            for (NSDictionary *change in batch) {
                @autoreleasepool {
                    if (![change isKindOfClass:NSDictionary.class] || change.count != 3) return 0;
                    NSString *name = change[@"key"], *text = change[@"value"];
                    NSNumber *remove = change[@"remove"];
                    if (!localKey(name) || [seen containsObject:name] || ![text isKindOfClass:NSString.class] || !remove ||
                        CFGetTypeID((__bridge CFTypeRef)remove) != CFBooleanGetTypeID()) return 0;
                    [seen addObject:name];
#if HB_QA
                    int64_t writesBefore = counts->writes;
#endif
                    NSData *data = utf8(text);
                    if (!data || data.length > maxValue || !localChange(@[account, scope, name], remove.boolValue ? nil : data, &total, &count, counts)) return 0;
#if HB_QA
                    if (counts->writes != writesBefore && [name isEqualToString:@"10002.100"]) counts->actionChanged = YES;
                    if (fail && strtoul(fail, NULL, 10) == localCommitAttempt && seen.count == (batch.count + 1) / 2) return 0;
#endif
                }
            }
        }
        if (total < 0 || total > localMaxBytes || count < 0 || count > localMaxKeys) return 0;
        if (!counts->writes) return 1;
    }
    if (!localExec("UPDATE revisions SET g=g+1 WHERE id=1", @[])) return 0;
    int64_t next = localNumber("SELECT g FROM revisions WHERE id=1", @[]);
    if (next <= generation || !localExec("INSERT OR REPLACE INTO checkpoints(a,s,g,bytes,n) VALUES(?,?,?,?,?)",
        @[account, scope, @(next), @(total), @(count)])) return 0;
    if (action >= 5 && !localExec("INSERT OR REPLACE INTO revoked(a,s,g) VALUES(?,?,?)", @[account, scope, @(next)])) return 0;
    if (action == 4) *result = utf8(@(next).stringValue);
    return 1;
}

static uint32_t localRun(HBOperation *op, uint32_t action, NSString *account, NSString *scope, NSString *key,
                         NSData *value, NSData **result, HBLocalCounts *counts) {
    if (!localOpen()) return 0;
    NSArray *batch = nil;
    if (action == 4) {
        batch = [NSJSONSerialization JSONObjectWithData:value options:0 error:nil];
        if (![batch isKindOfClass:NSArray.class] || batch.count > localMaxKeys) return 0;
    } else if (action == 1 && !string(value.bytes, value.length, maxValue)) return 0;
    if (!localExec(action == 0 || action == 3 ? "BEGIN" : "BEGIN IMMEDIATE", @[])) return 0;
    uint32_t status = localApply(op, action, account, scope, key, value, batch, result, counts);
#if HB_QA
    BOOL pauseAfter = NO;
    int boundary = action == 4 && status == 1 && counts->actionChanged ? localBoundaryArm(&pauseAfter) : -1;
    if (boundary >= 0) localBoundaryMark(boundary, "qa-action-before", !pauseAfter);
#endif
    BOOL committed = status && localExec("COMMIT", @[]);
#if HB_QA
    if (boundary >= 0) {
        if (committed) localBoundaryMark(boundary, "qa-action-after", pauseAfter);
        close(boundary);
    }
#endif
    if (committed) return status;
    localExec("ROLLBACK", @[]);
    return 0;
}

uint32_t hb_local(uint32_t action, const uint8_t *ap, size_t an, const uint8_t *sp, size_t sn,
                  const uint8_t *kp, size_t kn, const uint8_t *vp, size_t vn) {
    static NSUInteger bytesQueued, requests;
    NSString *account = string(ap, an, 256), *scope = string(sp, sn, 2048), *key = string(kp, kn, 256);
    if (action > 6 || !account || !scope || !key || (action >= 3) != !!an || (action != 6) != !!sn ||
        ((action < 3 || action == 4) ? !localKey(key) : kn != 0) || (an && memchr(ap, 0, an)) || (sn && memchr(sp, 0, sn)) ||
        (vn && (!vp || (action != 1 && action != 4))) || vn > (action == 4 ? localMaxWire : maxValue) ||
        bytesQueued + vn > 2 * localMaxWire || requests >= 32) return 0;
    HBOperation *predecessor = nil;
    if (action == 4) {
        if ([key hasPrefix:@"@"]) {
            NSString *prior = [key substringFromIndex:1];
            NSNumber *number = @((uint32_t)prior.longLongValue);
            predecessor = pending[number];
            if (![number.stringValue isEqual:prior] || ![predecessor.localAccount isEqual:account] ||
                ![predecessor.localScope isEqual:scope]) return 0;
        } else if (key.longLongValue < 0 || ![@(key.longLongValue).stringValue isEqual:key]) return 0;
    }
    HBOperation *op = begin(18);
    if (!op) return 0;
    if (action == 4) { op.localAccount = account; op.localScope = scope; }
    localStart();
    if (action >= 5) avatarRevoke(account, scope);
    NSData *value = [NSData dataWithBytes:vp length:vn];
    requests++;
    bytesQueued += vn;
    dispatch_group_t work = preferenceWork;
    if (work) dispatch_group_enter(work);
    dispatch_async(localQueue, ^{ @autoreleasepool {
        NSData *result = nil;
        HBLocalCounts delta = {0};
        // Only this queue touches committedRevision. A chained edit still goes
        // through compare-and-swap inside its own transaction.
        NSString *compare = predecessor ? (predecessor.localCanceled ? nil : predecessor.committedRevision) : key;
        uint32_t status = compare ? localRun(op, action, account, scope, compare, value, &result, &delta) : 0;
        if (action == 4 && status == 1) op.committedRevision = string(result.bytes, result.length, 32);
#if HB_QA
        if (status) {
            localCounters.reads += delta.reads;
            localCounters.bytesRead += delta.bytesRead;
            localCounters.writes += delta.writes;
            localCounters.bytesChanged += delta.bytesChanged;
            if (action == 3 || action == 4) localCheckpointGeneration = string(result.bytes, result.length, 32).longLongValue;
            if (action == 3) localCounters.actionPresent = delta.actionPresent;
            if (action == 4 && status == 1 && delta.actionChanged) localActionCommits++;
        }
        int64_t size = localDB ? localNumber("SELECT coalesce(sum(bytes),0) FROM checkpoints", @[]) : 0;
        NSDictionary *snapshot = @{@"reads":@(localCounters.reads), @"writes":@(localCounters.writes), @"bytesRead":@(localCounters.bytesRead),
            @"bytesChanged":@(localCounters.bytesChanged), @"storedBytes":@(size),
            @"checkpointGeneration":@(localCheckpointGeneration), @"actionCommits":@(localActionCommits),
            @"lastReadHasActionRecord":@(localCounters.actionPresent)};
#endif
        dispatch_async(dispatch_get_main_queue(), ^{
            requests--;
            bytesQueued -= vn;
#if HB_QA
            localQASnapshot = snapshot;
#endif
            finish(op, status, status ? result : nil);
            if (work) dispatch_group_leave(work);
        });
    }});
    return op.number;
}

// The deletion epoch changes only on access loss. Ordinary checkpoint edits do
// not make a pending image fetch stale. The serial worker owns all SQLite calls.
static int64_t localImageEpoch(NSArray *identity) {
    return localNumber("SELECT coalesce(max(g),0) FROM revoked WHERE a=? AND s IN (?, '')", identity);
}

static NSData *localImageRead(NSArray *name, int64_t *epoch) {
    *epoch = -1;
    if (!localOpen() || !localExec("BEGIN", @[])) return nil;
    int64_t generation = localImageEpoch(@[name[0], name[1]]);
    sqlite3_stmt *stmt = localStatement("SELECT v FROM pictures WHERE a=? AND s=? AND url=? AND revision=?", name);
    NSData *value = nil;
    if (stmt && sqlite3_step(stmt) == SQLITE_ROW) {
        int n = sqlite3_column_bytes(stmt, 0);
        if (n > 0 && n <= MiB) value = [NSData dataWithBytes:sqlite3_column_blob(stmt, 0) length:(NSUInteger)n];
    }
    sqlite3_finalize(stmt);
    if (generation < 0 || !localExec("COMMIT", @[])) { localExec("ROLLBACK", @[]); return nil; }
    *epoch = generation;
    return value;
}

static BOOL localImageStore(NSArray *name, int64_t epoch, NSData *data) {
    if (epoch < 0 || !data.length || data.length > MiB || !localOpen() || !localExec("BEGIN IMMEDIATE", @[])) return NO;
    NSArray *scope = @[name[0], name[1]];
    BOOL ok = localImageEpoch(scope) == epoch && localExec("INSERT OR REPLACE INTO pictures(a,s,url,revision,v) VALUES(?,?,?,?,?)",
        [name arrayByAddingObject:data]);
    // Evict by insertion order, without turning a cache hit into a write.
    if (ok) {
        int64_t total = localNumber("SELECT coalesce(sum(length(v)),0) FROM pictures", @[]);
        int64_t count = localNumber("SELECT count(*) FROM pictures", @[]);
        ok = total >= 0 && count >= 0;
        while (ok && (total > 128 * MiB || count > 4096)) {
            int64_t n = localNumber("SELECT length(v) FROM pictures ORDER BY id LIMIT 1", @[]);
            ok = n > 0 && localExec("DELETE FROM pictures WHERE id=(SELECT min(id) FROM pictures)", @[]);
            total -= n;
            count--;
        }
    }
    if (ok && localExec("COMMIT", @[])) return YES;
    localExec("ROLLBACK", @[]);
    return NO;
}
