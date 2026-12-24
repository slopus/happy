import HappyCore

extension Strings {
    /// Signing a computer in from this phone (`ComputerSignInViewController`)
    /// and onboarding's Continue on your computer
    /// (`OnboardingComputerViewController`).
    enum ComputerSignIn {
        static var title: String { L.native_computerSignIn_title }
        static var body: String { L.native_computerSignIn_body }
        static var match: String { L.native_computerSignIn_match }
        static var noMatch: String { L.native_computerSignIn_noMatch }
        static var cancel: String { L.native_computerSignIn_cancel }
        static var close: String { L.native_computerSignIn_close }
        static var done: String { L.native_computerSignIn_done }
        static var emojiLabel: String { L.native_computerSignIn_emojiLabel }
        static var approving: String { L.native_computerSignIn_approving }
        static var doneTitle: String { L.native_computerSignIn_doneTitle }
        static func doneBody(_ server: String) -> String {
            L.native_computerSignIn_doneBody(server: server)
        }
        static func server(_ name: String) -> String { L.native_computerSignIn_server(server: name) }
        static var chooseServer: String { L.native_computerSignIn_chooseServer }
        static var unlistedServer: String { L.native_computerSignIn_unlistedServer }
        /// `name`, the account open here, where others read the same.
        static func openAccount(_ name: String) -> String { L.native_computerSignIn_openAccount(server: name) }
        /// Accounts that read the same, none of them open.
        static var openFirst: String { L.native_computerSignIn_openFirst }
        static var rejectedTitle: String { L.native_computerSignIn_rejectedTitle }
        static var rejected: String { L.native_computerSignIn_rejected }
        static var failedTitle: String { L.native_computerSignIn_failedTitle }
        static var noServer: String { L.native_computerSignIn_noServer }

        /// The computer and what it runs, as its request names them.
        static func computer(_ computer: HappyCore.ComputerSignIn.Computer) -> String {
            "\(computer.name) · \(platform(computer.platform))"
        }

        static func platform(_ platform: HappyCore.ComputerSignIn.Platform) -> String {
            switch platform {
            case .macos: "macOS"
            case .windows: "Windows"
            case .linux: "Linux"
            case .ios: "iOS"
            case .android: "Android"
            }
        }

        static func failed(_ failure: HappyCore.ComputerSignIn.Failure, server: String) -> String {
            switch failure {
            case .claimed: L.native_computerSignIn_failed_claimed
            case .expired: L.native_computerSignIn_failed_expired
            case .cancelled: L.native_computerSignIn_failed_cancelled
            case .notFound: L.native_computerSignIn_failed_notFound
            case .invalid: L.native_computerSignIn_failed_invalid
            case .unverified: L.native_computerSignIn_failed_unverified
            case .busy: L.native_computerSignIn_failed_busy
            case .offline: L.native_computerSignIn_failed_offline
            case .unauthorized: L.native_computerSignIn_failed_unauthorized(server: server)
            case .alreadyApproved: L.native_computerSignIn_failed_alreadyApproved
            case .forbidden: L.native_computerSignIn_failed_forbidden(server: server)
            case .ineligible: L.native_computerSignIn_failed_ineligible
            }
        }

        // MARK: Continue on your computer

        static var stepTitle: String { L.native_computerSignIn_stepTitle }
        /// With AI already linked the step is optional (Steve, 2026-12-14).
        static var stepTitleOptional: String { L.native_computerSignIn_stepTitleOptional }
        /// The server's name is drawn bold. The same words as Android's.
        static func stepBody(_ server: String) -> String { L.native_computerSignIn_stepBody(server: server) }
        /// With nothing linked for AI: the computer sets it up.
        static func stepBodyRequired(_ server: String) -> String { L.native_computerSignIn_stepBodyRequired(server: "\(stepBody(server))") }
        // Highlight the same captions we insert into the instructions.
        private static let cloud = "Happy Cloud"
        static var steps: [String] { [
            L.native_computerSignIn_text,
            L.computerStep_switch(cloud: cloud, desktopButton: L.computerStep_desktopButton),
            L.native_computerSignIn_text_3(scan: scan),
        ] }
        static var stepControls: [String] { [cloud, L.computerStep_desktopButton, scan] }
        /// The chat's computer step: a handoff to the computer (Steve, 2026-12-21), the mirror of
        /// Happy Desktop's Continue on the phone.
        static var handoffCardTitle: String { L.native_computerHandoff_cardTitle }
        static var handoffCardBody: String { L.native_computerHandoff_cardBody }
        static var handoffContinue: String { L.native_computerHandoff_continue }
        /// The card's other way on, and the screen's: this phone.
        static var handoffMobile: String { L.native_computerHandoff_mobile }
        /// What the card came to: that way taken, or the computer connected.
        static var handoffMobileResult: String { L.native_computerHandoff_mobileResult }
        static func handoffDone(_ computer: String?) -> String {
            computer.map { L.native_computerHandoff_doneNamed(computer: $0) } ?? L.native_computerHandoff_done
        }
        static var handoffTitle: String { L.native_computerHandoff_screenTitle }
        static var handoffWaitingTitle: String { L.native_computerHandoff_waitingTitle }
        static var handoffWaitingBody: String { L.native_computerHandoff_waitingBody }
        static var scan: String { Strings.Onboarding.scanButton }
        static var notASignInCode: String { L.native_computerSignIn_notASignInCode }
    }
}
