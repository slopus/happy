import Foundation
import HappyCrypto
import HappyWire

/// Both messages are anonymous, uncached POSTs. Neither the scanner nor
/// the selected account provides any part of the destination.
private enum PrismRelay {
    static let transport = NoRedirectURLSessionTransport()

    static func post<T: Encodable>(_ fields: [String: T], wake: Bool, http: any HTTPTransport) async -> HTTPResponse? {
        let path = wake ? "/v2/auth/sign-in-request/prism/wake" : "/v2/auth/sign-in-request/prism"
        guard !Task.isCancelled, let url = URL(string: HappyCloud.accounts + path),
              url.scheme == "https", let body = try? JSONEncoder().encode(fields) else { return nil }
        let headers = ["Content-Type": "application/json", "Accept": "application/json", "Cache-Control": "no-store"]
        return try? await http.send(HTTPRequest(method: "POST", url: url, headers: headers, body: body))
    }
}

/// A stable page zero can ask Desktop to start moving. The answer is
/// ignored, even if it contains a key.
public struct PrismFace: Equatable, Sendable, CustomStringConvertible {
    private let value: Int

    public var description: String { "PrismFace(redacted)" }

    public init?(_ value: Int) {
        guard (0...524287).contains(value) else { return nil }
        self.value = value
    }

    public func wake() async { await wake(http: PrismRelay.transport) }
    func wake(http: any HTTPTransport) async {
        _ = await PrismRelay.post(["face": value], wake: true, http: http)
    }
}

/// The four pages of Happy Desktop's animated H, once the decoder checked
/// their CRC. Only a lookup hint. The ordinary signed request and the
/// person's approval are still required by `ComputerSignIn`.
public struct PrismPrefix: Equatable, Sendable, CustomStringConvertible {
    private let value: String

    public var description: String { "PrismPrefix(redacted)" }

    public init?(_ value: String) {
        // This is the first 60 bits, so the last character can use all
        // six bits even though a standalone base64url string couldn't.
        guard value.utf8.count == 10, value.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }) else { return nil }
        self.value = value
    }

    public func resolve() async -> SignInRequestLink? { await resolve(http: PrismRelay.transport) }

    /// One anonymous, uncached POST to the build's identity relay. A
    /// missing or ambiguous result, or a key that doesn't reproduce the
    /// scanned prefix, leaves the scanner open for the original QR.
    func resolve(http: any HTTPTransport) async -> SignInRequestLink? {
        guard let response = await PrismRelay.post(["prefix": value], wake: false, http: http), !Task.isCancelled, response.status == 200,
              let fields = try? JSONDecoder().decode([String: String].self, from: response.body), fields.count == 1,
              let key = fields["publicKey"], let link = SignInRequestLink(encodedPublicKey: key) else { return nil }
        let digest = Hashing.sha256(Data("happy-prism:v1\n".utf8) + link.publicKey)
        guard CanonicalBase64URL.encode(digest).prefix(10) == value else { return nil }
        return link
    }
}
