import Foundation

extension BrowserHTTPHead {
    /// WebKit's CONNECT is authenticated by the page's private proxy and
    /// fenced to a fresh host. Inside that tunnel a sandboxed file has an
    /// opaque origin. CORS is answered *here*, never on the signed-in host.
    static let spaceHeaders: Set<String> = [
        "accept", "accept-language", "accept-encoding", "content-type", "content-length", "range",
        "if-match", "if-none-match", "if-modified-since", "if-range", "last-event-id", "cache-control"
    ]

    func checkSpaceMethod(_ method: String, path: String) throws {
        let methods = path.hasPrefix("/api/v1/") ? ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] : ["GET", "HEAD"]
        guard methods.contains(method), value("Upgrade") == nil else { throw BrowserError.forbidden }
    }

    func spacePreflight(files: BrowserFiles, authority: BrowserPolicy.Authority) throws -> BrowserHTTPHead? {
        let parts = line.split(separator: " ")
        guard parts.count == 3, parts[2] == "HTTP/1.1", case .space = files,
              let host = value("Host"), host == authority.host || host == "\(authority.host):\(authority.port)",
              value("Origin") == nil || value("Origin") == "null" else { throw BrowserError.forbidden }
        let path = String(parts[1])
        _ = try BrowserPolicy.path(target: path, files: files)
        guard parts[0] == "OPTIONS" else {
            try checkSpaceMethod(String(parts[0]), path: path)
            return nil
        }
        guard value("Origin") == "null", let method = value("Access-Control-Request-Method") else { throw BrowserError.forbidden }
        try checkSpaceMethod(method, path: path)
        let headers = (value("Access-Control-Request-Headers") ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
        guard headers.allSatisfy(Self.spaceHeaders.contains) else { throw BrowserError.forbidden }
        return BrowserHTTPHead(line: "HTTP/1.1 204 No Content", fields: [
            ("Access-Control-Allow-Origin", "null"), ("Access-Control-Allow-Methods", method),
            ("Access-Control-Allow-Headers", headers.joined(separator: ", ")), ("Connection", "close")
        ])
    }

    /// Preserve the server’s CSP and its opaque sandbox.
    /// Refuse upgrades, redirects and cookies. An API response navigated
    /// to as HTML must also be sandboxed, even if it came from an edge.
    func spaceResponse(host: String) throws -> BrowserHTTPHead {
        guard let status = Int(line.split(separator: " ").dropFirst().first ?? ""), status >= 200,
              !(300..<400).contains(status) || status == 304 else { throw BrowserError.forbidden }
        let safe: Set<String> = ["content-security-policy", "content-type", "content-length", "content-encoding", "transfer-encoding",
                                 "content-range", "accept-ranges", "content-disposition", "etag", "last-modified", "retry-after"]
        var result = self
        result.fields = fields.filter { safe.contains($0.0.lowercased()) }
        result.fields += [
            ("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-modals allow-downloads; default-src 'none'; base-uri 'self'; form-action 'self'; script-src 'self' 'unsafe-inline' data: blob:; style-src 'self' 'unsafe-inline' data:; img-src 'self' data: blob:; font-src 'self' data: blob:; media-src 'self' data: blob:; frame-src 'self' data: blob:; worker-src 'self' data: blob:; manifest-src 'self' data:; connect-src 'self' data: blob:"),
            ("Access-Control-Allow-Origin", "null"), ("Access-Control-Expose-Headers", "ETag, Content-Range"),
            ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "no-referrer"),
            ("Cache-Control", "no-store"), ("Connection", "close")
        ]
        // On an opaque sandbox WebKit resolves 'self' to an opaque origin
        // for connect-src. Spell out that one synthetic origin instead.
        guard host.hasSuffix(".happy-artifact.invalid"), host.utf8.allSatisfy({ (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 46 }) else { throw BrowserError.forbidden }
        result.fields = result.fields.map { name, value in
            guard name.lowercased() == "content-security-policy" else { return (name, value) }
            return (name, value.replacingOccurrences(of: "'self'", with: "http://" + host))
        }
        return result
    }
}
