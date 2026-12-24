import Foundation

/// Happy Desktop's offer to sign this phone in to the Happy Cloud account
/// and server it is signed in to: `https://link.happy.page/#1/phone?<code>`,
/// the code 43 characters of canonical unpadded base64url (32 bytes) and
/// nothing else. A capability, never a URL to open: nothing is fetched
/// from its host, and its code goes nowhere but Happy Cloud's own API
/// (`PhonePairing`). It is never logged.
public struct PhonePairingLink: Equatable, Sendable, CustomStringConvertible {
    public static let prefix = "https://link.happy.page/#1/phone?"
    public let code: String

    public var description: String { "PhonePairingLink(redacted)" }

    public init?(_ text: String) {
        guard text.utf8.count == Self.prefix.utf8.count + 43, text.hasPrefix(Self.prefix) else { return nil }
        let code = String(text.dropFirst(Self.prefix.count))
        guard CanonicalBase64URL.decode(code)?.count == 32 else { return nil }
        self.code = code
    }
}
