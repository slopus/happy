#import <AppKit/AppKit.h>
#import <AuthenticationServices/AuthenticationServices.h>
#import <CommonCrypto/CommonDigest.h>
#import <Security/Security.h>
#include <dirent.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#include "../happy.h"

static NSString *const service = @"engineering.happy.desktop.blood";
enum { MiB = 1024 * 1024, maxBody = 16 * MiB, maxFrame = 2 * MiB, maxValue = MiB };
enum { Http = 9, Auth = 12, Stream = 13, Digest = 14, Secret = 15 };

static NSString *string(const uint8_t *p, size_t n, size_t limit) {
    if (n > limit || (n && !p)) return nil;
    return [[NSString alloc] initWithBytes:p length:n encoding:NSUTF8StringEncoding];
}

static NSData *utf8(NSString *text) {
    return [text dataUsingEncoding:NSUTF8StringEncoding];
}

static NSString *base64url(NSData *data) {
    NSString *raw = [data base64EncodedStringWithOptions:0];
    return [[[raw stringByReplacingOccurrencesOfString:@"/" withString:@"_"]
            stringByReplacingOccurrencesOfString:@"+" withString:@"-"]
            stringByReplacingOccurrencesOfString:@"=" withString:@""];
}

static NSData *sha256(NSData *data) {
    uint8_t out[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, out);
    return [NSData dataWithBytes:out length:sizeof(out)];
}

static BOOL isolated(void) {
#if HB_QA
    return YES;
#else
    // The presence of an override (even an invalid value) precludes all Keychain access.
    return getenv("HAPPY_BLOOD_PROFILE") != NULL;
#endif
}

static int privateDirectory(void) {
    NSString *root;
    if (isolated()) {
        const char *profile = getenv("HAPPY_BLOOD_PROFILE");
        if (!profile) return -1;
        root = [NSString stringWithUTF8String:profile];
        if (![root hasPrefix:@"/"] || root.length < 2 || [root.pathComponents containsObject:@".."]) return -1;
    } else {
        NSURL *base = [NSFileManager.defaultManager URLForDirectory:NSApplicationSupportDirectory
            inDomain:NSUserDomainMask appropriateForURL:nil create:YES error:nil];
        root = [base.path stringByAppendingPathComponent:service];
    }
    if (!root) return -1;
    if (mkdir(root.fileSystemRepresentation, 0700) && errno != EEXIST) return -1;
    int parent = open(root.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
    struct stat info;
    if (parent < 0) return -1;
    int dir = -1;
    if (!fstat(parent, &info) && info.st_uid == geteuid() && !(info.st_mode & 0022) &&
        (!mkdirat(parent, "io", 0700) || errno == EEXIST)) {
        dir = openat(parent, "io", O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
        if (dir >= 0 && (fstat(dir, &info) || info.st_uid != geteuid() || (info.st_mode & 0077))) {
            close(dir);
            dir = -1;
        }
    }
    close(parent);
    return dir;
}

// File names contain no externally supplied path segments. All file operations are
// relative to an owned, private directory descriptor, including the atomic replace.
static uint32_t readValue(int dir, const char *path, NSUInteger limit, NSData **output) {
    int fd = openat(dir, path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0) return errno == ENOENT ? 2 : 0;
    struct stat info;
    uint32_t result = 0;
    if (!fstat(fd, &info) && S_ISREG(info.st_mode) && info.st_nlink == 1 && info.st_uid == geteuid() &&
        info.st_size >= 0 && (NSUInteger)info.st_size <= limit) {
        NSMutableData *data = [NSMutableData dataWithLength:(NSUInteger)info.st_size];
        if (!data.length || read(fd, data.mutableBytes, data.length) == info.st_size) {
            *output = data;
            result = 1;
        }
    }
    close(fd);
    return result;
}

static BOOL replaceValue(int dir, const char *path, NSData *value) {
    if (!value) return !unlinkat(dir, path, 0) || errno == ENOENT;
    NSString *tmp = NSUUID.UUID.UUIDString;
    int fd = openat(dir, tmp.UTF8String, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
    if (fd < 0) return NO;
    BOOL ok = !value.length || write(fd, value.bytes, value.length) == (ssize_t)value.length;
    if (!close(fd) && ok && !renameat(dir, tmp.UTF8String, dir, path)) return YES;
    unlinkat(dir, tmp.UTF8String, 0);
    return NO;
}

static uint32_t secretValue(uint32_t op, NSString *key, NSData *value, NSData **output) {
    if (isolated()) {
        int dir = privateDirectory();
        if (dir < 0) return 0;
        NSString *name = [@"s-" stringByAppendingString:base64url(sha256(utf8(key)))];
        uint32_t result = op == 2 ? replaceValue(dir, name.UTF8String, nil)
                                 : readValue(dir, name.UTF8String, maxValue, output);
        if (op == 1 && result && ![value isEqualToData:*output]) result = replaceValue(dir, name.UTF8String, value);
        close(dir);
        return result;
    }
#if HB_QA
    return 0;
#else
    NSDictionary *item = @{(__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService:service, (__bridge id)kSecAttrAccount:key};
    if (op == 2) {
        OSStatus status = SecItemDelete((__bridge CFDictionaryRef)item);
        return status == errSecSuccess || status == errSecItemNotFound;
    }
    NSMutableDictionary *query = [item mutableCopy];
    query[(__bridge id)kSecReturnData] = @YES;
    CFTypeRef ref = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &ref);
    NSData *current = CFBridgingRelease(ref);
    if (status != errSecItemNotFound && status != errSecSuccess) return 0;
    if (op == 0) {
        if (status == errSecItemNotFound) return 2;
        if (!current || current.length > maxValue) return 0;
        *output = current;
        return 1;
    }
    if ([current isEqualToData:value]) return 1;
    NSDictionary *changes = @{(__bridge id)kSecValueData:value};
    if (status == errSecItemNotFound) {
        NSMutableDictionary *attributes = [item mutableCopy];
        [attributes addEntriesFromDictionary:changes];
        attributes[(__bridge id)kSecAttrAccessible] = (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly;
        return SecItemAdd((__bridge CFDictionaryRef)attributes, NULL) == errSecSuccess;
    }
    return SecItemUpdate((__bridge CFDictionaryRef)item, (__bridge CFDictionaryRef)changes) == errSecSuccess;
#endif
}

// Main owns the live map. The serial queue owns the private directory and durable
// snapshot. Only immutable values cross between them, never credentials or Blood buffers.
enum { maxPreferences = 256, maxPreferenceBytes = 4 * MiB };
static NSMutableDictionary<NSString *, NSData *> *preferences;
static NSMutableDictionary<NSString *, NSData *> *preferenceNames, *savedNames;
static NSUInteger preferenceBytes;
static dispatch_queue_t preferenceQueue;
static dispatch_group_t preferenceWork;
static BOOL scheduled, saving, changed;
static int preferenceDir = -1;
static NSMutableDictionary<NSString *, NSData *> *persisted;

static void preloadPreferences(void) {
    preferenceDir = privateDirectory();
    if (preferenceDir < 0) return;
    int scan = dup(preferenceDir);
    if (scan < 0) return;
    DIR *dir = fdopendir(scan);
    if (!dir) { close(scan); return; }
    persisted = [NSMutableDictionary dictionary];
    savedNames = [NSMutableDictionary dictionary];
    NSUInteger total = 0;
    for (unsigned i = 0; i < 1024 && persisted.count < maxPreferences; i++) {
        struct dirent *entry = readdir(dir);
        if (!entry) break;
        const char *name = entry->d_name;
        if (entry->d_namlen != 45 || strncmp(name, "v-", 2) ||
            strspn(name + 2, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_") != 43) continue;
        NSData *value = nil;
        NSUInteger budget = MIN(maxValue, maxPreferenceBytes - total);
        if (readValue(preferenceDir, name, budget + 1027, &value) != 1) continue;
        // Legacy values are raw UTF-8. A leading 0xff unambiguously identifies
        // a record with its private logical name and value written together.
        const uint8_t *bytes = value.bytes;
        if (value.length >= 3 && bytes[0] == 0xff) {
            NSUInteger n = ((NSUInteger)bytes[1] << 8) | bytes[2];
            if (!n || n > 1024 || 3 + n > value.length || value.length - n - 3 > budget) continue;
            NSData *key = [value subdataWithRange:NSMakeRange(3, n)];
            if (![[@"v-" stringByAppendingString:base64url(sha256(key))] isEqualToString:@(name)]) continue;
            savedNames[@(name)] = key;
            value = [value subdataWithRange:NSMakeRange(3 + n, value.length - n - 3)];
        }
        if (value.length > budget) continue;
        persisted[@(name)] = value;
        total += value.length;
    }
    closedir(dir);
}

void hb_preferences_preload(void (^ready)(void)) {
    if (!preferenceQueue) {
        preferenceQueue = dispatch_queue_create("engineering.happy.desktop.blood.preferences", DISPATCH_QUEUE_SERIAL);
        preferenceWork = dispatch_group_create();
        dispatch_group_enter(preferenceWork);
        dispatch_async(preferenceQueue, ^{
            preloadPreferences();
            NSMutableDictionary *values = [persisted mutableCopy], *names = [savedNames mutableCopy];
            dispatch_async(dispatch_get_main_queue(), ^{
                preferences = values;
                preferenceNames = names;
                for (NSData *data in values.allValues) preferenceBytes += data.length;
                dispatch_group_leave(preferenceWork);
            });
        });
    }
    dispatch_group_notify(preferenceWork, dispatch_get_main_queue(), ready);
}

static void savePreferences(void) {
    if (saving || !changed) return;
    saving = YES;
    changed = NO;
    NSDictionary<NSString *, NSData *> *snapshot = [preferences copy], *names = [preferenceNames copy];
    dispatch_group_enter(preferenceWork);
    dispatch_async(preferenceQueue, ^{
        for (NSString *name in persisted.allKeys) {
            if (!snapshot[name] && replaceValue(preferenceDir, name.UTF8String, nil)) {
                [persisted removeObjectForKey:name];
                [savedNames removeObjectForKey:name];
            }
        }
        for (NSString *name in snapshot) {
            NSData *data = snapshot[name];
            NSData *key = names[name];
            if (!key || (savedNames[name] && [data isEqualToData:persisted[name]])) continue;
            const uint8_t header[] = {0xff, (uint8_t)(key.length >> 8), (uint8_t)key.length};
            NSMutableData *record = [NSMutableData dataWithBytes:header length:sizeof(header)];
            [record appendData:key];
            [record appendData:data];
            if (replaceValue(preferenceDir, name.UTF8String, record)) {
                persisted[name] = data;
                savedNames[name] = key;
            }
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            saving = NO;
            // A change during a write joins this flush before termination can complete.
            if (changed) savePreferences();
            dispatch_group_leave(preferenceWork);
        });
    });
}

void hb_preferences_flush(void (^done)(void)) {
    if (!preferenceWork) { dispatch_async(dispatch_get_main_queue(), done); return; }
    savePreferences();
    dispatch_group_notify(preferenceWork, dispatch_get_main_queue(), done);
}

static void markPreferencesChanged(void) {
    changed = YES;
    if (scheduled || saving) return;
    scheduled = YES;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        scheduled = NO;
        savePreferences();
    });
}

static NSString *preferenceKey(uint32_t secret, const uint8_t *key, size_t n) {
    if (secret || !preferences || !key || !n || n > 1024) return nil;
    return [@"v-" stringByAppendingString:base64url(sha256([NSData dataWithBytes:key length:n]))];
}

uint32_t hb_load(uint32_t secret, const uint8_t *key, size_t n, uint8_t *out, size_t capacity) {
    NSString *name = preferenceKey(secret, key, n);
    if (!name) return 0;
    NSData *data = preferences[name];
    if (data && !preferenceNames[name]) {
        preferenceNames[name] = [NSData dataWithBytes:key length:n];
        markPreferencesChanged();
    }
    if (data.length <= capacity && data.length && out) memcpy(out, data.bytes, data.length);
    return (uint32_t)data.length;
}

uint32_t hb_store(uint32_t secret, const uint8_t *key, size_t n, const uint8_t *value, size_t length) {
    NSString *name = preferenceKey(secret, key, n);
    if (!name || length > maxValue || (length && !value)) return 0;
    NSData *old = preferences[name];
    if (old && preferenceNames[name] && old.length == length && (!length || !memcmp(old.bytes, value, length))) return 1;
    if ((!old && preferences.count >= maxPreferences) || preferenceBytes - old.length + length > maxPreferenceBytes) return 0;
    preferenceBytes = preferenceBytes - old.length + length;
    preferenceNames[name] = [NSData dataWithBytes:key length:n];
    preferences[name] = [NSData dataWithBytes:value length:length];
    markPreferencesChanged();
    return 1;
}

static void removePreference(NSString *name) {
    NSData *old = preferences[name];
    if (!old) return;
    preferenceBytes -= old.length;
    [preferences removeObjectForKey:name];
    [preferenceNames removeObjectForKey:name];
    markPreferencesChanged();
}

uint32_t hb_remove(uint32_t mode, const uint8_t *key, size_t n) {
    if (mode == 3) {
        if (!preferences || !n || !string(key, n, 1024)) return 0;
        for (NSString *name in preferenceNames.allKeys) {
            NSData *raw = preferenceNames[name];
            if (raw.length >= n && !memcmp(raw.bytes, key, n)) removePreference(name);
        }
        return 1;
    }
    NSString *name = preferenceKey(mode, key, n);
    if (!name) return 0;
    removePreference(name);
    return 1;
}

uint32_t hb_random(uint8_t *out, size_t length) {
    return out && length && length <= 65536 && SecRandomCopyBytes(kSecRandomDefault, length, out) == errSecSuccess;
}

double hb_wall_ms(void) { return floor(NSDate.date.timeIntervalSince1970 * 1000); }
// Native sessions use scoped bearers. Only web may bind a cookie marker.
uint32_t hb_bind_signal(const uint8_t *value, size_t len) { (void)value; return len == 0; }
uint32_t hb_origin(uint8_t *out, size_t capacity) { (void)out; (void)capacity; return 0; }
uint32_t hb_navigate(const uint8_t *p, size_t n) { (void)p; (void)n; return 0; }

static NSURL *secureURL(NSString *text) {
    if (!text || [text rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound ||
        [text containsString:@"\\"] || [text containsString:@" "]) return nil;
    NSURL *url = [NSURL URLWithString:text];
    if (![url.scheme.lowercaseString isEqualToString:@"https"] || !url.host.length || url.user || url.password) return nil;
    return url;
}

uint32_t hb_open(const uint8_t *p, size_t n) {
#if HB_QA
    (void)p; (void)n;
    return 0;
#else
    NSURL *url = secureURL(string(p, n, 16384));
    return !isolated() && url && [NSWorkspace.sharedWorkspace openURL:url];
#endif
}

@interface HBOperation : NSObject
#if !HB_QA
<ASWebAuthenticationPresentationContextProviding>
@property (nonatomic, strong) ASWebAuthenticationSession *auth;
#endif
@property uint32_t number, kind, status;
@property (nonatomic, strong) NSURLSessionDataTask *task;
@property (nonatomic, copy) NSString *callback;
@property (nonatomic, copy) NSString *localAccount, *localScope, *committedRevision;
@property (atomic) BOOL localCanceled;
@property (nonatomic, strong) NSTimer *timeout;
@property (nonatomic, strong) NSMutableData *data;
@property NSUInteger offset, start, line;
@property BOOL cr, scheduled, ended, paused, first;
@end

// The registry and all event delivery are confined to the application's main queue.
static NSMutableDictionary<NSNumber *, HBOperation *> *pending;
static NSUInteger validatingHTTP;
static HBOperation *begin(uint32_t kind) {
    static uint32_t sequence;
    if (pending.count >= 32 || (kind == Http && validatingHTTP >= 32)) return nil;
    if (!pending) pending = [NSMutableDictionary dictionary];
    do { sequence++; } while (!sequence || pending[@(sequence)]);
    HBOperation *op = [HBOperation new];
    op.number = sequence;
    op.kind = kind;
    op.first = YES;
    pending[@(sequence)] = op;
    return op;
}

static void finish(HBOperation *op, uint32_t status, NSData *data) {
    if (!op || pending[@(op.number)] != op) return;
    [pending removeObjectForKey:@(op.number)];
    [op.timeout invalidate];
    hb_receive(op.kind, op.number, status, data.bytes, data.length);
}

void hb_cancel(uint32_t number) {
    HBOperation *op = pending[@(number)];
    [pending removeObjectForKey:@(number)];
    op.localCanceled = YES;
    [op.timeout invalidate];
    [op.task cancel];
#if !HB_QA
    [op.auth cancel];
#endif
}

uint32_t hb_secret(uint32_t action, const uint8_t *key, size_t n, const uint8_t *value, size_t length) {
    static NSUInteger queued;
    NSString *name = string(key, n, 1024);
    if (action > 2 || !name.length || length > maxValue || (length && (!value || action != 1)) || queued >= 32) return 0;
    HBOperation *op = begin(Secret);
    if (!op) return 0;
    NSData *input = [NSData dataWithBytes:value length:length];
    static dispatch_queue_t queue;
    if (!queue) queue = dispatch_queue_create("engineering.happy.desktop.blood.credentials", DISPATCH_QUEUE_SERIAL);
    // Mutations run to completion in request order. Canceling only suppresses delivery,
    // so an older write cannot resurrect a credential after a later sign-out.
    queued++;
    dispatch_group_t mutations = action ? preferenceWork : nil;
    if (mutations) dispatch_group_enter(mutations);
    dispatch_async(queue, ^{
        NSData *output = nil;
        uint32_t result = secretValue(action, name, input, &output);
        if (action != 0) output = nil;
        dispatch_async(dispatch_get_main_queue(), ^{
            queued--;
            finish(op, result, output);
            if (mutations) dispatch_group_leave(mutations);
        });
    });
    return op.number;
}

uint32_t hb_digest(const uint8_t *p, size_t n) {
    if (n > 65536) return 0;
    HBOperation *op = begin(Digest);
    if (!op) return 0;
    NSData *value = [NSData dataWithBytes:p length:n];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSData *result = utf8(base64url(sha256(value)));
        dispatch_async(dispatch_get_main_queue(), ^{ finish(op, 1, result); });
    });
    return op.number;
}

#if !HB_QA
static NSWindow *presentationWindow(void) {
    NSWindow *active = NSApp.keyWindow ?: NSApp.mainWindow;
    if (active) return active;
    for (NSWindow *window in NSApp.windows) {
        if (window.isVisible && (window.styleMask & NSWindowStyleMaskTitled)) return window;
    }
    return nil;
}
#endif

@implementation HBOperation
#if !HB_QA
- (ASPresentationAnchor)presentationAnchorForWebAuthenticationSession:(ASWebAuthenticationSession *)session {
    return presentationWindow();
}
#endif

- (void)fail {
    [_task cancel];
    finish(self, 0, nil);
}

// Parsing advances monotonically even when a line spans multiple network packets.
// Limit each main-loop turn, and yield before asking Blood to process the next batch.
- (void)drain {
    if (_scheduled || pending[@(_number)] != self) return;
    NSUInteger delivered = 0;
    CFAbsoluteTime startTime = CFAbsoluteTimeGetCurrent();
    const uint8_t *bytes = _data.bytes;
    while (_offset < _data.length) {
        uint8_t c = bytes[_offset++];
        if (_offset - _start > maxFrame + 4) { [self fail]; return; }
        if (_cr && c == '\n') {
            _cr = NO;
            if (_start == _line) _start = _offset;
            _line = _offset;
            continue;
        }
        _cr = c == '\r';
        if (!_cr && c != '\n') continue;
        if (_offset - 1 == _line) {
            if (_line > _start) {
                NSUInteger end = _line - 1;
                if (end > _start && bytes[end] == '\n' && bytes[end - 1] == '\r') end--;
                if (_first && end - _start >= 3 && !memcmp(bytes + _start, "\xef\xbb\xbf", 3)) _start += 3;
                _first = NO;
                NSString *frame = string(bytes + _start, end - _start, maxFrame);
                if (!frame) { [self fail]; return; }
                if ([frame containsString:@"\r"]) frame = [[frame stringByReplacingOccurrencesOfString:@"\r\n" withString:@"\n"]
                    stringByReplacingOccurrencesOfString:@"\r" withString:@"\n"];
                BOOL heartbeat = [frame hasPrefix:@":"];
                if (heartbeat && [frame containsString:@"\n"]) {
                    for (NSString *line in [frame componentsSeparatedByString:@"\n"]) {
                        if (![line hasPrefix:@":"]) { heartbeat = NO; break; }
                    }
                }
                NSData *event = heartbeat ? nil : utf8(frame);
                hb_receive(Stream, _number, heartbeat ? 2 : 1, event.bytes, event.length);
                if (pending[@(_number)] != self) return;
                delivered++;
            }
            _start = _offset;
        }
        _line = _offset;
        if (delivered >= 64 || CFAbsoluteTimeGetCurrent() - startTime >= 0.004) break;
    }
    if (_start && (_start == _data.length || _start >= 65536)) {
        [_data replaceBytesInRange:NSMakeRange(0, _start) withBytes:NULL length:0];
        _offset -= _start;
        _line -= _start;
        _start = 0;
    }
    if (_offset < _data.length) {
        _scheduled = YES;
        CFRunLoopPerformBlock(CFRunLoopGetMain(), kCFRunLoopCommonModes, ^{
            self.scheduled = NO;
            [self drain];
        });
        CFRunLoopWakeUp(CFRunLoopGetMain());
    } else if (_ended) finish(self, 0, nil);
    else if (_paused) { _paused = NO; [_task resume]; }
}
@end

@interface HBTransport : NSObject <NSURLSessionDataDelegate>
@end

static HBOperation *lookup(NSURLSessionTask *task) {
    HBOperation *op = pending[@(task.taskDescription.longLongValue)];
    return op.task == task ? op : nil;
}

// Large UTF-8 bodies can take longer than an entire frame to validate. Keep
// Foundation's strict decoder, but bound its temporary UTF-16 allocation and
// check cancellation between slices. Never split a UTF-8 sequence.
static BOOL validHTTP(HBOperation *op) {
    NSData *data = op.data;
    const uint8_t *p = data.bytes;
    NSUInteger left = data.length;
    if (left > maxBody) return NO;
    while (left) {
        if (op.localCanceled) return NO;
        NSUInteger length = MIN(left, 128 * 1024);
        if (length < left) {
            const NSUInteger limit = length - 3;
            while (length > limit && (p[length] & 0xc0) == 0x80) length--;
            if ((p[length] & 0xc0) == 0x80) return NO;
        }
        @autoreleasepool { if (!string(p, length, length)) return NO; }
        p += length;
        left -= length;
    }
    return YES;
}

// Called after the last data callback. The receive buffer is now immutable.
// Small responses can complete immediately only when nothing precedes them.
// Serial validation and FIFO dispatch preserve terminal HTTP arrival order.
static void finishHTTP(HBOperation *op, BOOL failed) {
    if (!validatingHTTP && (failed || op.data.length < 128 * 1024)) {
        if (failed || !validHTTP(op)) finish(op, 0, nil);
        else finish(op, op.status, op.data);
        return;
    }
    static dispatch_queue_t validation;
    if (!validation) validation = dispatch_queue_create("engineering.happy.desktop.blood.http-validation",
        dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL, QOS_CLASS_USER_INITIATED, 0));
    validatingHTTP++;
    __weak HBOperation *ticket = op;
    dispatch_async(validation, ^{
        HBOperation *target = ticket;
        BOOL valid = target && !failed && validHTTP(target);
        dispatch_async(dispatch_get_main_queue(), ^{
            validatingHTTP--;
            HBOperation *current = ticket;
            if (!current || current.localCanceled || pending[@(current.number)] != current) return;
            finish(current, valid ? current.status : 0, valid ? current.data : nil);
        });
    });
}

@implementation HBTransport
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
    completionHandler:(void (^)(NSURLRequest *))completionHandler {
    completionHandler(nil);
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task
    didReceiveResponse:(NSURLResponse *)response completionHandler:(void (^)(NSURLSessionResponseDisposition))reply {
    HBOperation *op = lookup(task);
    NSHTTPURLResponse *http = (NSHTTPURLResponse *)response;
    uint32_t status = (uint32_t)http.statusCode;
    if (!op || (status >= 300 && status < 400)) {
        reply(NSURLSessionResponseCancel);
        finish(op, 0, nil);
        return;
    }
    op.status = status;
    if (op.kind == Stream) {
        if (status != 200 || ![http.MIMEType.lowercaseString isEqualToString:@"text/event-stream"]) {
            reply(NSURLSessionResponseCancel);
            finish(op, status >= 400 ? status : 0, nil);
            return;
        }
        hb_receive(Stream, op.number, 200, NULL, 0);
    }
    reply(NSURLSessionResponseAllow);
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data {
    HBOperation *op = lookup(task);
    if (!op) return;
    NSUInteger limit = op.kind == Stream ? 4 * MiB : op.kind == Auth ? 16384 : maxBody;
    if (data.length > limit - op.data.length) { [op fail]; return; }
    [op.data appendData:data];
    if (op.kind == Stream) {
        if (!op.paused && op.data.length - op.offset > MiB) { op.paused = YES; [task suspend]; }
        [op drain];
    }
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    HBOperation *op = lookup(task);
    if (!op) return;
    if (op.kind == Stream) {
        op.ended = YES;
        [op drain];
    } else if (op.kind == Http) {
        finishHTTP(op, error != nil);
    } else if (error || !string(op.data.bytes, op.data.length, maxBody)) {
        finish(op, 0, nil);
    } else if (op.kind == Auth) {
        NSString *reply = string(op.data.bytes, op.data.length, 16384);
        BOOL valid = op.status == 200 && [reply hasPrefix:[op.callback stringByAppendingString:@"?"]];
        finish(op, valid ? 1 : 0, valid ? op.data : nil);
    } else finish(op, op.status, op.data);
}
@end

static uint32_t startRequest(NSMutableURLRequest *request, uint32_t kind, NSString *callback) {
    static NSURLSession *session;
    if (!session) {
        NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
        config.HTTPCookieStorage = nil;
        config.HTTPShouldSetCookies = NO;
        config.URLCredentialStorage = nil;
        config.URLCache = nil;
        config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
        session = [NSURLSession sessionWithConfiguration:config delegate:[HBTransport new]
            delegateQueue:NSOperationQueue.mainQueue];
    }
    HBOperation *op = begin(kind);
    if (!op) return 0;
    request.timeoutInterval = kind == Stream ? 45 : 30;
    op.data = [NSMutableData data];
    op.task = [session dataTaskWithRequest:request];
    op.task.taskDescription = @(op.number).stringValue;
    op.callback = callback;
    if (kind != Stream) {
        __weak HBOperation *weak = op;
        op.timeout = [NSTimer scheduledTimerWithTimeInterval:30 repeats:NO block:^(__unused NSTimer *timer) { [weak fail]; }];
    }
    [op.task resume];
    return op.number;
}

#if HB_QA
static NSURL *fixture(NSURL *url) {
    const char *raw = getenv("HAPPY_BLOOD_QA_ORIGIN");
    if (!raw) return nil;
    NSString *origin = [NSString stringWithUTF8String:raw];
    NSURL *root = [NSURL URLWithString:origin];
    NSInteger port = root.port.integerValue;
    if (port <= 0 || port > 65535 || ![origin isEqualToString:[NSString stringWithFormat:@"http://127.0.0.1:%ld", (long)port]]) return nil;
    int dir = privateDirectory();
    if (dir < 0) return nil;
    close(dir);
    if (!url) return [NSURL URLWithString:[origin stringByAppendingString:@"/qa/authorize"]];
    NSURLComponents *parts = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    if (parts.port || parts.fragment) return nil;
    NSString *path = parts.percentEncodedPath;
    if ([parts.host isEqualToString:@"auth.happy.engineering"] && [path isEqualToString:@"/token"]) path = @"/idp/token";
    else if (![parts.host isEqualToString:@"api.happy-clusters.com"]) {
        NSString *slug = [parts.host componentsSeparatedByString:@"."].firstObject;
        BOOL scale = [slug rangeOfString:@"^scale(0[1-9]|[1-4][0-9]|50)$" options:NSRegularExpressionSearch].location != NSNotFound;
        if ((!scale && ![@[@"studio", @"orbit", @"harbor"] containsObject:slug]) || ![path hasPrefix:@"/v0/"] ||
            ![parts.host isEqualToString:[slug stringByAppendingString:@".happy-clusters.com"]]) return nil;
        path = [NSString stringWithFormat:@"/s/%@%@", slug, path];
    }
    NSURLComponents *target = [NSURLComponents componentsWithURL:root resolvingAgainstBaseURL:NO];
    target.percentEncodedPath = path;
    target.percentEncodedQuery = parts.percentEncodedQuery;
    return target.URL;
}
#endif

static void avatarRevoke(NSString *account, NSString *scope);
#include "Local.h"
#include "Avatar.h"

uint32_t hb_request(uint32_t mode, const uint8_t *mp, size_t mn, const uint8_t *up, size_t un,
                    const uint8_t *tp, size_t tn, const uint8_t *bp, size_t bn) {
    NSString *method = string(mp, mn, 8);
    NSURL *url = secureURL(string(up, un, 16384));
    NSString *token = string(tp, tn, 65536);
    BOOL images = mode & 8;
    mode &= ~8u;
    BOOL get = [method isEqualToString:@"GET"];
    if (!url || !method || !token || mode > 2 || bn > maxBody || (get && bn) || (mode == 2 && !get) ||
        ![@[@"GET", @"POST", @"PUT", @"PATCH", @"DELETE"] containsObject:method]) return 0;
    for (size_t i = 0; i < tn; i++) if (tp[i] < 33 || tp[i] > 126) return 0;
#if HB_QA
    url = fixture(url);
    if (!url) return 0;
#else
    if (isolated()) return 0;
#endif
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
    request.HTTPMethod = method;
    if (bn) request.HTTPBody = [NSData dataWithBytes:bp length:bn];
    if (tn) [request setValue:[@"Bearer " stringByAppendingString:token] forHTTPHeaderField:@"Authorization"];
    if (images) [request setValue:@"1" forHTTPHeaderField:@"X-Happy-Image-Refs"];
    [request setValue:mode == 2 ? @"text/event-stream" : @"application/json" forHTTPHeaderField:@"Accept"];
    if (!get) [request setValue:mode == 1 ? @"application/x-www-form-urlencoded" : @"application/json"
        forHTTPHeaderField:@"Content-Type"];
    return startRequest(request, mode == 2 ? Stream : Http, nil);
}

// The sole conditional write allowed by this ABI. No caller-provided method,
// arbitrary headers, alternate origin or redirect destination is accepted.
static NSMutableURLRequest *profilePatch(NSString *input, NSString *token, NSString *version, NSData *body) {
    if (!input || !version || !token.length || !body.length || body.length > 65536 ||
        [input rangeOfString:@"\\Ahttps://(?!api\\.)[a-z0-9][a-z0-9-]{1,30}[a-z0-9]\\.happy-clusters\\.com/v0/profile\\z"
                      options:NSRegularExpressionSearch].location == NSNotFound ||
        [version rangeOfString:@"\\A[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\\z"
                        options:NSRegularExpressionSearch].location == NSNotFound) return nil;
    for (NSUInteger i = 0; i < token.length; i++) {
        unichar c = [token characterAtIndex:i];
        if (c < 33 || c > 126) return nil;
    }
    NSDictionary *object = [NSJSONSerialization JSONObjectWithData:body options:0 error:nil];
    if (![object isKindOfClass:NSDictionary.class] || !object.count) return nil;
    NSURL *url = secureURL(input);
    if (!url) return nil;
#if HB_QA
    url = fixture(url);
    if (!url) return nil;
#else
    if (isolated()) return nil;
#endif
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
    request.HTTPMethod = @"PATCH";
    request.HTTPBody = body;
    [request setValue:[@"Bearer " stringByAppendingString:token] forHTTPHeaderField:@"Authorization"];
    [request setValue:version forHTTPHeaderField:@"If-Match"];
    [request setValue:@"application/json" forHTTPHeaderField:@"Accept"];
    [request setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
    return request;
}

uint32_t hb_profile_patch(const uint8_t *up, size_t un, const uint8_t *tp, size_t tn,
                          const uint8_t *vp, size_t vn, const uint8_t *bp, size_t bn) {
    if (!bp || !bn || bn > 65536 || !string(bp, bn, 65536)) return 0;
    NSMutableURLRequest *request = profilePatch(string(up, un, 1024), string(tp, tn, 65536), string(vp, vn, 36),
                                        [NSData dataWithBytes:bp length:bn]);
    return request ? startRequest(request, Http, nil) : 0;
}

uint32_t hb_authorize(const uint8_t *p, size_t n, const uint8_t *cp, size_t cn) {
    NSURL *url = secureURL(string(p, n, 16384));
    NSString *callback = string(cp, cn, 2048);
    NSURL *target = callback ? [NSURL URLWithString:callback] : nil;
    if (!url || !target.scheme.length || !target.host.length || target.query || target.fragment || target.user || target.password) return 0;
#if HB_QA
    NSURL *local = fixture(nil);
    if (!local || ![callback isEqualToString:@"happy://oauth/callback"]) return 0;
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:local];
    request.HTTPMethod = @"POST";
    request.HTTPBody = [NSJSONSerialization dataWithJSONObject:@{@"url":url.absoluteString, @"callback":callback} options:0 error:nil];
    [request setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
    return startRequest(request, Auth, callback);
#else
    if (isolated() || !presentationWindow()) return 0;
    HBOperation *op = begin(Auth);
    if (!op) return 0;
    __weak HBOperation *weak = op;
    ASWebAuthenticationSessionCompletionHandler completed = ^(NSURL *result, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            NSString *reply = result.absoluteString;
            BOOL valid = !error && reply.length <= 16384 && [reply hasPrefix:[callback stringByAppendingString:@"?"]];
            finish(weak, valid ? 1 : 0, valid ? utf8(reply) : nil);
        });
    };
    if (@available(macOS 14.4, *)) {
        op.auth = [[ASWebAuthenticationSession alloc] initWithURL:url
            callback:[ASWebAuthenticationSessionCallback callbackWithCustomScheme:target.scheme] completionHandler:completed];
    } else {
        op.auth = [[ASWebAuthenticationSession alloc] initWithURL:url callbackURLScheme:target.scheme completionHandler:completed];
    }
    op.auth.presentationContextProvider = op;
    op.auth.prefersEphemeralWebBrowserSession = YES;
    if (![op.auth start]) { hb_cancel(op.number); return 0; }
    return op.number;
#endif
}
