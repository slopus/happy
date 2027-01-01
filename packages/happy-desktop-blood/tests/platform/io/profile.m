#include "../../../platform/mac/IO.m"
#include <assert.h>

void hb_invalidate(void) { abort(); }
void hb_receive(uint32_t kind, uint32_t number, uint32_t status, const uint8_t *p, size_t n) {
    (void)kind; (void)number; (void)status; (void)p; (void)n; abort();
}

int main(void) {
    @autoreleasepool {
        assert(getenv("HAPPY_BLOOD_PROFILE"));
        assert(!setenv("HAPPY_BLOOD_QA_ORIGIN", "http://127.0.0.1:12345", 1));
        NSString *url = @"https://studio.happy-clusters.com/v0/profile";
        NSString *version = @"00000000-0000-4000-8000-000000000001";
        NSData *body = utf8(@"{\"name\":\"Fixture\",\"email\":null,\"mutationId\":\"test\"}");
        NSURLRequest *request = profilePatch(url, @"fixture", version, body);
        assert(request && [request.HTTPMethod isEqual:@"PATCH"]);
        assert([request.URL.absoluteString isEqual:@"http://127.0.0.1:12345/s/studio/v0/profile"]);
        assert([[request valueForHTTPHeaderField:@"If-Match"] isEqual:version]);
        assert([[request valueForHTTPHeaderField:@"Authorization"] isEqual:@"Bearer fixture"]);
        assert([[request valueForHTTPHeaderField:@"Content-Type"] isEqual:@"application/json"]);
        assert([request.HTTPBody isEqual:body]);
        for (NSString *bad in @[@"", @"*", @"1", [version stringByAppendingString:@"\n"], @"wrong\r\nHeader: bad"]) {
            assert(!profilePatch(url, @"fixture", bad, body));
        }
        for (NSString *bad in @[@"https://api.happy-clusters.com/v0/profile", @"https://other.invalid/v0/profile",
            @"https://studio.happy-clusters.com:443/v0/profile", @"https://studio.happy-clusters.com/v0/x/../profile",
            [url stringByAppendingString:@"?extra=1"], [url stringByAppendingString:@"/photo"], [url stringByAppendingString:@"#x"]]) {
            assert(!profilePatch(bad, @"fixture", version, body));
        }
        assert(!profilePatch(url, @"", version, body));
        assert(!profilePatch(url, @"bad\nvalue", version, body));
        assert(!profilePatch(url, @"fixture", version, utf8(@"[]")));
        assert(!profilePatch(url, @"fixture", version, utf8(@"{}")));
        assert(!profilePatch(url, @"fixture", version, [NSData data]));
        puts("Mac conditional profile request, revision and exact route checks passed without transport");
    }
}
