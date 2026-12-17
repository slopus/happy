import Foundation

/// A computer asking this phone to sign it in to the Happy Cloud server
/// open here: `https://link.happy.page/#1/sign-in?<publicKey>`, the key 43
/// characters of canonical unpadded base64url (an Ed25519 public key, 32
/// bytes) and nothing else. A capability, never a URL to open: nothing is
/// fetched from its host, and its key goes nowhere but the relay's own API
/// (`ComputerSignIn`). It is never logged.
public struct SignInRequestLink: Equatable, Sendable, CustomStringConvertible {
    public static let prefix = "https://link.happy.page/#1/sign-in?"
    public let publicKey: Data

    public var description: String { "SignInRequestLink(redacted)" }

    public init?(_ text: String) {
        guard text.utf8.count == Self.prefix.utf8.count + 43, text.hasPrefix(Self.prefix) else { return nil }
        self.init(encodedPublicKey: String(text.dropFirst(Self.prefix.count)))
    }

    /// The animated H resolves to the same key without constructing a URL.
    public init?(encodedPublicKey: String) {
        guard encodedPublicKey.utf8.count == 43, let key = CanonicalBase64URL.decode(encodedPublicKey), key.count == 32 else { return nil }
        publicKey = key
    }
}
