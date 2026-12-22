import Foundation
import HappyCore

// Happy Cloud's sign-in by a code sent by email: this app's own words.
// English only, as the rest of Happy Cloud's are.
extension Strings {
    enum CloudEmail {
        /// The welcome's third way in, under GitHub's.
        static var action: String { L.native_cloudEmail_action }

        static var emailTitle: String { L.native_cloudEmail_emailTitle }
        static var emailMessage: String { L.native_cloudEmail_emailMessage }
        static let emailPlaceholder = "you@example.com"
        static var send: String { L.native_cloudEmail_send }
        static var emailMissing: String { L.native_cloudEmail_emailMissing }

        static var codeTitle: String { L.native_cloudEmail_codeTitle }
        static func codeMessage(_ email: String) -> String { L.native_cloudEmail_codeMessage(email: email) }
        static var codePlaceholder: String { L.native_cloudEmail_codePlaceholder }
        static var verify: String { L.native_cloudEmail_verify }
        static var resend: String { L.native_cloudEmail_resend }
        /// Told to VoiceOver; on screen Resend code's countdown starting again says it.
        static var resent: String { L.native_cloudEmail_resent }
        static var changeEmail: String { L.native_cloudEmail_changeEmail }

        static func send(in seconds: TimeInterval) -> String { L.native_cloudEmail_send_2(seconds: "\(clock(seconds))") }
        static func verify(in seconds: TimeInterval) -> String { L.native_cloudEmail_verify_2(seconds: "\(clock(seconds))") }
        static func resend(in seconds: TimeInterval) -> String { L.native_cloudEmail_resend_2(seconds: "\(clock(seconds))") }

        static var invalidEmail: String { L.native_cloudEmail_invalidEmail }
        static var invalidCode: String { L.native_cloudEmail_invalidCode }
        static var unsupported: String { L.native_cloudEmail_unsupported }
        static var unavailable: String { L.native_cloudEmail_unavailable }
        static var rateLimited: String { L.native_cloudEmail_rateLimited }

        /// Why sending or checking a code failed. Email sign-in not set up
        /// on the accounts service says so in the app's words; the rest
        /// are the service's own, or ours when it gives none.
        static func failure(_ error: any Error) -> String {
            switch error {
            case CloudAccountError.refused(_, "unsupported_provider", _): return unsupported
            case CloudAccountError.rateLimited(_, let message): return message ?? rateLimited
            case CloudAccountError.refused(_, "invalid_code", nil): return invalidCode
            case CloudAccountError.refused(_, "invalid_email", nil): return invalidEmail
            case CloudAccountError.refused(_, "unavailable", nil): return unavailable
            default: return HappyCloud.failure(error)
            }
        }

        /// A wait as minutes and seconds, `0:42`, rounded up.
        static func clock(_ seconds: TimeInterval) -> String {
            let whole = max(0, Int(seconds.rounded(.up)))
            return "\(whole / 60):" + String(format: "%02d", whole % 60)
        }
    }
}
