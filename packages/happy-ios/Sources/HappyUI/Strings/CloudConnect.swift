import Foundation
import HappyCore

// Happy Cloud's welcome and its steps, as happy-desktop's CloudConnectScreen
// says them (happy-desktop dca9b205, packages/happy-desktop-ui/src/
// CloudConnectScreen.tsx), word for word; Android's are the same. English
// only, as the first screen's are.
extension Strings {
    enum CloudConnect {
        static var appleFailed: String { L.native_cloudConnect_appleFailed }
        /// Desktop's CLOUD_SLIDES: what Happy Cloud is, then what its plan
        /// promises.
        static var slides: [(title: String, body: String)] { [
            ("Happy Cloud", L.native_cloudConnect_text),
            (L.native_cloudConnect_text_2, L.native_cloudConnect_text_3),
            (L.native_cloudConnect_text_4, L.native_cloudConnect_text_5),
            (L.native_cloudConnect_text_6, L.native_cloudConnect_text_7),
            (L.native_cloudConnect_text_8, L.native_cloudConnect_text_9),
            (L.native_cloudConnect_text_10, L.native_cloudConnect_text_11),
        ] }
        static var continueAction: String { L.native_cloudConnect_continueAction }
        /// Over the sign-in buttons when the account's hour-long sign-in
        /// has ended.
        static var expired: String { L.native_cloudConnect_expired }

        /// The welcome's first way in, in the words Apple's guidelines give
        /// its button.
        static var apple: String { L.native_cloudConnect_apple }
        /// The second, under Apple's, in the words Google's branding
        /// guidelines give it.
        static var google: String { L.native_cloudConnect_google }
        /// The third, under Google's.
        static var github: String { L.native_cloudConnect_github }
        /// A test account's sign-in.
        static var signInTitle: String { L.native_cloudConnect_signInTitle }

        /// The way the last sign-in on this phone was made.
        static var lastUsed: String { L.native_cloudConnect_lastUsed }

        /// Your servers, desktop's: one list, the ones in the app first.
        static var serversTitle: String { L.native_cloudConnect_serversTitle }
        static var serversMessage: String { L.native_cloudConnect_serversMessage }
        /// The list's way to an invite on the phone: its code scanned, or
        /// its link pasted.
        static var pasteLinkMessage: String { L.native_cloudConnect_pasteLinkMessage }
        /// The ⋯ menu's title over Use another account.
        static func signedInAs(_ email: String) -> String { L.native_cloudConnect_signedInAs(email: email) }
        static var signedIn: String { L.native_cloudConnect_signedIn }
        static var useAnotherAccount: String { L.native_cloudConnect_useAnotherAccount }
        /// Your servers: the account's private server, its alone, without a
        /// name of its own; and under its name, in place of its generated
        /// `@handle`.
        static var privateServerTitle: String { L.native_cloudConnect_privateServerTitle }
        static var privateServerSubtitle: String { L.native_cloudConnect_privateServerSubtitle }
        /// A server whose onboarding is still open, to VoiceOver: its button says Continue.
        static func continueSetup(_ name: String) -> String { L.native_cloudConnect_continueSetup(name: name) }
        static var join: String { L.native_cloudConnect_join }
        static var joined: String { L.native_cloudConnect_joined }
        /// The bar's +, to VoiceOver.
        static var createServer: String { L.native_cloudConnect_createServer }

        /// Creating a server, desktop's step 0.
        static var createTitle: String { L.native_cloudConnect_createTitle }
        static var createMessage: String { L.native_cloudConnect_createMessage(changeLater: "\(CloudOnboarding.changeLater)") }
        static var createFirstMessage: String { L.native_cloudConnect_createFirstMessage(changeLater: "\(CloudOnboarding.changeLater)") }
        static var createAction: String { L.native_cloudConnect_createAction }
        static var setServerPicture: String { L.native_cloudConnect_setServerPicture }
        static var changeServerPicture: String { L.native_cloudConnect_changeServerPicture }
        static var serverName: String { L.native_cloudConnect_serverName }
        static var namePlaceholder: String { L.native_cloudConnect_namePlaceholder }
        static var checking: String { L.native_cloudConnect_checking }
        static var invalidName: String { L.native_cloudConnect_invalidName }
        static func available(_ name: String) -> String { L.native_cloudConnect_available(name: "\(HappyCore.HappyCloud.handle(name))") }

        static func unavailable(_ availability: CloudAccount.Availability, name: String) -> String? {
            switch availability {
            case .available: return nil
            case .taken: return L.native_cloudConnect_unavailable_taken(name: "\(HappyCore.HappyCloud.handle(name))")
            case .reserved: return L.native_cloudConnect_unavailable_reserved(name: "\(HappyCore.HappyCloud.handle(name))")
            case .invalid: return invalidName
            }
        }

        static var failedTitle: String { L.native_cloudConnect_failedTitle }
        /// A server's sign-in that went on past `CloudScreens.connectLimit`.
        static func timedOut(_ server: String) -> String { L.native_cloudConnect_timedOut(server: server) }
        static var backToServers: String { L.native_cloudConnect_backToServers }

        /// An invite link opened in the app, in desktop's words
        /// (CloudInviteScreen.tsx): while it is asked for, then what it is.
        static var inviteLoadingTitle: String { L.native_cloudConnect_inviteLoadingTitle }
        static var inviteLoading: String { L.native_cloudConnect_inviteLoading }
        static func inviteTitle(_ server: String) -> String { L.native_cloudConnect_inviteTitle(server: server) }
        static func inviteOffer(_ name: String, role: String?) -> String {
            role.map { L.native_cloudConnect_inviteOffer(name: "\(HappyCore.HappyCloud.handle(name))", value: "\($0)") } ?? HappyCore.HappyCloud.handle(name)
        }
        /// An invite that can't be taken, by why, in the words every
        /// Happy client and the web's join page use; and one for another
        /// email.
        static func inviteRefused(_ reason: CloudInviteError) -> String {
            switch reason {
            case .invalid: L.native_cloudConnect_inviteRefused_invalid
            case .expired: L.native_cloudConnect_inviteRefused_expired
            case .revoked: L.native_cloudConnect_inviteRefused_revoked
            case .exhausted: L.native_cloudConnect_inviteRefused_exhausted
            case .accepted: L.native_cloudConnect_inviteRefused_accepted
            case .emailMismatch: inviteOtherEmail
            }
        }
        static var inviteOtherEmail: String { L.native_cloudConnect_inviteOtherEmail }
        static func invitedBy(_ name: String) -> String { L.native_cloudConnect_invitedBy(name: name) }
        /// When it says when it ends.
        static func inviteExpires(_ date: Date) -> String {
            L.native_cloudConnect_inviteExpires(formatted: "\(date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened).locale(AppLocalization.locale)))")
        }
        /// Leaves the invite as it is, as desktop's does.
        static var inviteNotNow: String { L.native_cloudConnect_inviteNotNow }
        static var inviteJoin: String { L.native_cloudConnect_inviteJoin }
        /// Join's words while the account is signed out: the tap signs in
        /// and then joins, without a second one.
        static var inviteSignIn: String { L.native_cloudConnect_inviteSignIn }
        static var inviteShowServers: String { L.native_cloudConnect_inviteShowServers }
        /// A refused invite's one way out while the account is signed out.
        static var inviteClose: String { L.native_cloudConnect_inviteClose }
        /// As the web's join page says it.
        static var inviteOtherAccount: String { L.native_cloudConnect_inviteOtherAccount }
        static var inviteInvalid: String { L.native_cloudConnect_inviteInvalid }
        static var inviteExpired: String { L.native_cloudConnect_inviteExpired }
        static var inviteRevoked: String { L.native_cloudConnect_inviteRevoked }
        static var inviteExhausted: String { L.native_cloudConnect_inviteExhausted }
        static var inviteAccepted: String { L.native_cloudConnect_inviteAccepted }
        static func inviteEmailMismatch(_ hint: String?) -> String {
            hint.map { L.native_cloudConnect_inviteEmailMismatch(hint: $0) } ?? L.native_cloudConnect_inviteEmailMismatchUnknown
        }
        /// In a refusal's toast: the API's own sentence about it. The
        /// app's only where there was none to take (a link without a
        /// token asks nothing), and for another email's, which names the
        /// address the API hinted at.
        static func invite(_ refusal: CloudInviteRefusal) -> String {
            switch refusal.reason {
            case .emailMismatch(let hint): inviteEmailMismatch(hint)
            case .invalid: refusal.message ?? inviteInvalid
            case .expired: refusal.message ?? inviteExpired
            case .revoked: refusal.message ?? inviteRevoked
            case .exhausted: refusal.message ?? inviteExhausted
            case .accepted: refusal.message ?? inviteAccepted
            }
        }

        /// Create your profile, as agreed with desktop: a member's name and
        /// picture before their first server opens.
        static var profileTitle: String { L.native_cloudConnect_profileTitle }
        static func profileMessage(_ server: String) -> String { CloudOnboarding.profileBody(server) }
        static var addPhoto: String { L.native_cloudConnect_addPhoto }
        static var changePhoto: String { L.native_cloudConnect_changePhoto }
        static var profileNamePlaceholder: String { L.native_cloudConnect_profileNamePlaceholder }
        /// Every way saving the name can fail; never the server's words.
        static var nameFailed: String { L.native_cloudConnect_nameFailed }
        /// Said once the person has landed: the picture never holds them up.
        static var photoFailed: String { L.native_cloudConnect_photoFailed }
    }
}

extension CloudServer {
    /// The server's name as the app says it: its display name, and a
    /// private server's generated host label never ("Personal" without
    /// one). The steps and the server list say the same.
    var shownTitle: String { isPrivate == true ? ownDisplayName ?? Strings.CloudConnect.privateServerTitle : title }
}
