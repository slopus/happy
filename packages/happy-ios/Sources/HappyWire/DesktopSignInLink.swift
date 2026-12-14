import Foundation

/// Happy Desktop asking a signed-in phone to approve its Happy Cloud
/// sign-in: `https://link.happy.page/#1/signin?<requestId>.<qrSecret>`,
/// each part 43 characters of canonical unpadded base64url (32 bytes).
/// A capability, never a navigation URL: its two values are posted only
/// to the phone's own Happy Cloud server (`DesktopSignIn`), never to a
/// host from the code. No URL escapes or parameters are decoded, and it is
/// never logged.
public struct DesktopSignInLink: Equatable, Sendable, Encodable, CustomStringConvertible {
    public static let prefix = "https://link.happy.page/#1/signin?"
    private let requestId: String
    private let qrSecret: String

    public var description: String { "DesktopSignInLink(redacted)" }

    public init?(_ text: String) {
        guard text.utf8.count == Self.prefix.utf8.count + 87, text.hasPrefix(Self.prefix) else { return nil }
        let parts = text.dropFirst(Self.prefix.count).split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 2, parts.allSatisfy({ $0.utf8.count == 43 && CanonicalBase64URL.decode(String($0))?.count == 32 }) else { return nil }
        requestId = String(parts[0])
        qrSecret = String(parts[1])
    }
}
