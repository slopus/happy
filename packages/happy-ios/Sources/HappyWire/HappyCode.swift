import Foundation

/// Whatever a scanner read or a person pasted, sorted into the codes Happy
/// makes. Every string lands in exactly one case, so a scan can always say
/// what it saw: nothing is dropped for being of the wrong kind.
///
/// The formats, from the code that draws them:
/// - `happy://terminal?<key>`: happy-cli (src/ui/auth.ts:102), Happy
///   Agent's "Link Mobile App" QR (the `authorization.data` of its Happy
///   integration), and the desktop app.
/// - `<webapp>/terminal/connect#key=<key>`: happy-cli's web sign-in
///   (src/api/webAuth.ts:11), when pasted.
/// - `happy:///account?<key>`: happy-app's restore screen
///   (app/(app)/restore/index.tsx:141) and happy-agent (src/auth.ts:38).
/// - `happy://direct?<bundle>`: a computer's direct pairing code, and
///   `https://link.happy.page/#1/direct?<bundle>`, the same code as Happy
///   Desktop's app link (`PairingLink.appLinkPrefix`).
/// - `https://link.happy.page/#1/phone?<code>`: Happy Desktop, signed in
///   to Happy Cloud, offering this phone the same account and server
///   (`PhonePairingLink`).
/// - `https://link.happy.page/#1/sign-in?<publicKey>`: Happy Desktop
///   asking this phone to sign it in to the Happy Cloud server open here
///   (`SignInRequestLink`).
/// - `https://link.happy.page/#1/signin?…`: Happy Desktop's old request for
///   a phone to approve its Happy Cloud sign-in. Retired (`#1/sign-in?`
///   took its place, with another protocol), so it is told apart only to
///   say so (`Problem.retiredDesktopSignIn`).
/// - `https://link.happy.engineering/download`: Happy Desktop's code for
///   getting this app (`HAPPY_MOBILE_DOWNLOAD_URL`), and the App Store and
///   Google Play listings its releases before 2026.12.4 showed instead.
public enum HappyCode: Equatable, Sendable {
    /// A computer asking to be connected to a Happy account.
    case terminal(publicKey: Data)
    /// Another phone or browser asking for this phone's account.
    case account(publicKey: Data)
    /// A computer to pair with directly.
    case agentConnection(PairingLink)
    /// Happy Desktop's offer of its Happy Cloud account and server.
    case phonePairing(PhonePairingLink)
    /// A computer asking this phone to sign it in.
    case signInRequest(SignInRequestLink)
    /// A team server to sign in to, from Happy Desktop's code.
    case server(ServerLink)
    /// A Happy link whose content is broken, expired or from a newer app.
    case invalid(Problem)
    /// Where to download this app, scanned with it already here.
    case download
    /// Not a Happy code at all.
    case notHappy

    public enum Problem: Equatable, Sendable {
        case terminal
        case account
        case agentConnection(PairingError)
        /// A team server's code that isn't well-formed.
        case server
        /// Happy Desktop's phone sign-in code that isn't well-formed.
        case phonePairing
        /// A computer's sign-in request that isn't well-formed.
        case signInRequest
        /// Happy Desktop's retired sign-in approval code: never read past
        /// its prefix, never sent anywhere.
        case retiredDesktopSignIn
    }

    /// Happy Desktop's retired sign-in approval code begins so.
    public static let retiredDesktopSignInPrefix = "https://link.happy.page/#1/signin?"

    public init(_ text: String, now: Date = Date()) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix(PhonePairingLink.prefix) {
            self = PhonePairingLink(text).map(Self.phonePairing) ?? .invalid(.phonePairing)
            return
        }
        if text.hasPrefix(SignInRequestLink.prefix) {
            self = SignInRequestLink(text).map(Self.signInRequest) ?? .invalid(.signInRequest)
            return
        }
        if text.hasPrefix(Self.retiredDesktopSignInPrefix) {
            self = .invalid(.retiredDesktopSignIn)
            return
        }
        if PairingLink.isAgentConnection(text) {
            do {
                self = .agentConnection(try PairingLink(text, now: now))
            } catch {
                self = .invalid(.agentConnection(error as? PairingError ?? .invalidCode))
            }
            return
        }
        if ServerLink.isServerLink(text) {
            self = ServerLink(text).map { .server($0) } ?? .invalid(.server)
            return
        }
        if let link = LegacyPairingLink(text) {
            switch link {
            case .terminal(let key): self = .terminal(publicKey: key)
            case .account(let key): self = .account(publicKey: key)
            }
            return
        }
        if text.hasPrefix(LegacyPairingLink.terminalPrefix) {
            self = .invalid(.terminal)
        } else if text.hasPrefix(LegacyPairingLink.accountPrefix) {
            self = .invalid(.account)
        } else if let key = Self.webTerminalKey(text) {
            self = key.map { .terminal(publicKey: $0) } ?? .invalid(.terminal)
        } else if Self.isDownload(text) {
            self = .download
        } else {
            self = .notHappy
        }
    }

    private static func isDownload(_ text: String) -> Bool {
        [
            #"^https://link\.happy\.engineering/download/?([?#].*)?$"#,
            #"^https://apps\.apple\.com/([^?#]*/)?id6748571505([/?#].*)?$"#,
            #"^https://play\.google\.com/store/apps/details\?([^#]*&)?id=com\.ex3ndr\.happy([&#].*)?$"#,
        ].contains { text.range(of: $0, options: [.regularExpression, .caseInsensitive]) != nil }
    }

    /// The key of happy-cli's web sign-in link; `.some(nil)` when the link
    /// is one but its key is broken, nil when it isn't one.
    private static func webTerminalKey(_ text: String) -> Data?? {
        guard let url = URLComponents(string: text), url.scheme == "https" || url.scheme == "http",
              url.path.hasSuffix("/terminal/connect"), let fragment = url.fragment, fragment.hasPrefix("key=") else { return nil }
        guard case .terminal(let key)? = LegacyPairingLink(LegacyPairingLink.terminalPrefix + fragment.dropFirst(4)) else { return .some(nil) }
        return .some(key)
    }
}
