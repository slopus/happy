import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The wire uses bearer tokens, not cookies. Default clients retain neither
/// responses nor cookies in process-wide or disk stores between accounts.
enum NetworkSession {
    /// Race QUIC on the first connection to a Cloud API. URLSession still
    /// negotiates a TCP fallback when UDP is unavailable.
    static func request(for url: URL) -> URLRequest {
        var request = URLRequest(url: url)
        #if !canImport(FoundationNetworking)
        if url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
           url.port == nil || url.port == 443, let host = url.host?.lowercased() {
            let origin = "https://\(host)"
            if origin == HappyCloud.api || HappyCloud.isCloud(origin) {
                request.assumesHTTP3Capable = true
            }
        }
        #endif
        return request
    }

    static func make() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        return URLSession(configuration: configuration)
    }
}