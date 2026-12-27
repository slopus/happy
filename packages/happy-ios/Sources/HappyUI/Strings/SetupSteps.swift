import Foundation
import HappyCore

// The onboarding chat's setup step cards. English only, as the rest of
// Happy Cloud's steps are. Plain words, no cheer: a card says what the step
// is for, what one tap does, and what it came to.
extension Strings {
    enum SetupSteps {
        struct Words: Equatable {
            var title: String
            /// What the one tap does: three lines at most on a small phone; the agent's own, however many.
            var body: String
            /// The agent's own `body` in Markdown, drawn in its place; nil: `body` is plain text.
            var markdown: String? = nil
            var primary: String
            /// Beside the spinner while the step works: one short word, so it never truncates.
            var busy: String
            /// Beside the primary while the step is open; nil: none.
            var secondary: String?
            /// What the secondary asks for.
            var secondaryAction: SetupStepAction
            /// A second quiet word after the secondary while the step is open (Skip beside the AI step's
            /// Other); it always skips. Nil: none.
            var tertiary: String? = nil
            /// Under the title.
            var status: String
            /// The foot once the step is over.
            var result: String
        }

        static var optional: String { L.native_setupSteps_optional }
        static var required: String { L.native_setupSteps_required }
        static var done: String { L.native_setupSteps_done }
        static var skipped: String { L.native_setupSteps_skipped }
        static var skip: String { L.native_setupSteps_skip }
        static var later: String { L.native_setupSteps_later }
        static var cancel: String { L.native_setupSteps_cancel }
        static var continued: String { L.native_setupSteps_continued }
        /// The computer's step while the computer takes the sign-in approved for it.
        static func waitingFor(_ computer: String) -> String { L.native_setupSteps_waitingFor(computer: computer) }
        /// …and once Happy Desktop has signed in with it, until it is linked.
        static func connecting(_ computer: String) -> String { L.native_setupSteps_connecting(computer: computer) }

        /// A found sign-in's name (`Claude Max`, `ChatGPT sign-in`, `OpenAI API key`).
        static func found(_ found: OnboardingGate.Found) -> String {
            switch found.kind {
            case .apiKey: return L.native_setupSteps_found_apiKey(service: "\(found.service)")
            case .oauth:
                guard let plan = found.plan, !plan.isEmpty else { return L.native_setupSteps_plan(service: "\(found.service)") }
                return "\(found.service) \(plan.prefix(1).uppercased() + plan.dropFirst())"
            }
        }
        /// Where it was found (`on Ann's Mac`).
        static func foundOn(_ found: OnboardingGate.Found) -> String { L.native_setupSteps_foundOn + (found.computer ?? L.native_setupSteps_foundOn_2) }
        /// A found sign-in's action, and what became of it.
        static var use: String { L.native_setupSteps_use }
        static var imported: String { L.native_setupSteps_imported }
        static var retry: String { L.native_setupSteps_retry }
        /// Its row read out as one.
        static func foundAccessibility(_ row: FoundSignIn) -> String {
            let state = switch row.state {
            case .available: ""
            case .importing: L.native_setupSteps_state_importing
            case .imported: L.native_setupSteps_state_imported
            case .failed: L.native_setupSteps_state_failed
            }
            return found(row.found) + " " + foundOn(row.found) + state
        }
        /// The AI step while what it imported signs in.
        static func checking(_ found: OnboardingGate.Found) -> String { L.native_setupSteps_checking + Self.found(found) + "…" }
        /// The AI step's name for what it imported before the chat says more.
        static func importedResult(_ found: OnboardingGate.Found) -> String { L.native_setupSteps_importedResult + Self.found(found) }

        static var appOnThisPhone: String { L.native_setupSteps_appOnThisPhone }
        /// The person's name saved.
        static func named(_ name: String) -> String { L.native_setupSteps_named(name: name) }
        /// Their name, asked over the chat.
        static var nameTitle: String { L.native_setupSteps_nameTitle }
        static var nameMessage: String { L.native_setupSteps_nameMessage }
        static var namePlaceholder: String { L.native_setupSteps_namePlaceholder }
        static var save: String { L.native_setupSteps_save }
        static var nameFailed: String { L.native_setupSteps_nameFailed }

        static func words(_ card: SetupStepCard) -> Words {
            var name: String, body: String, primary: String, busy: String, waiting: String, skippedResult: String
            var also: String?
            // Every card can be skipped, required or not, so its controls are the same from its first draw
            // to its last: nothing waits on the server's gates to appear or go (Steve, 2026-12-21).
            var other: (String, SetupStepAction)? = (skip, .skip)
            switch card.kind {
            case .computer:
                // A handoff to the computer: Continue on desktop opens the screen that says what to do there
                // (`ComputerHandoffViewController`), as Happy Desktop's Continue on the phone does.
                name = ComputerSignIn.handoffCardTitle
                body = ComputerSignIn.handoffCardBody
                primary = ComputerSignIn.handoffContinue
                busy = L.native_setupSteps_words
                waiting = L.native_setupSteps_words_2
                // Not skipped, to the person: the setup goes on here.
                skippedResult = ComputerSignIn.handoffMobileResult
                other = (ComputerSignIn.handoffMobile, .skip)
            case .inference:
                name = L.native_setupSteps_words_3
                // The provider the person named leads (Import where its sign-in was found, else
                // its own sign-in); what else was found is a tap away above it, Other under it.
                let vendor = card.focusService ?? "ChatGPT"
                if let lead = card.lead {
                    body = L.native_setupSteps_vendor(found: "\(found(lead.found))", foundOn: "\(foundOn(lead.found))")
                    primary = L.native_setupSteps_vendor_2 + found(lead.found)
                    busy = L.native_setupSteps_vendor_3
                    waiting = L.native_setupSteps_vendor_4
                } else {
                    body = card.found.isEmpty ? L.native_setupSteps_words_4(vendor: "\(vendor)")
                        : L.native_setupSteps_words_5(vendor: "\(vendor)")
                    primary = L.native_setupSteps_words_6 + vendor
                    busy = L.native_setupSteps_words_7
                    waiting = L.native_setupSteps_words_8 + vendor
                }
                skippedResult = L.native_setupSteps_words_9
                other = (L.native_setupSteps_words_10, .more)
                also = skip
            case .github:
                name = "GitHub"
                body = L.native_setupSteps_words_11
                primary = L.native_setupSteps_words_12
                busy = L.native_setupSteps_words_13
                waiting = L.native_setupSteps_words_14
                skippedResult = L.native_setupSteps_words_15
            case .gitlab:
                name = "GitLab"
                body = L.native_setupSteps_words_16
                primary = L.native_setupSteps_words_17
                busy = L.native_setupSteps_words_18
                waiting = L.native_setupSteps_words_19
                skippedResult = L.native_setupSteps_words_20
            case .plugins:
                name = L.native_setupSteps_words_21
                body = L.native_setupSteps_words_22
                primary = L.native_setupSteps_words_23
                busy = L.native_setupSteps_words_24
                waiting = L.native_setupSteps_words_25
                skippedResult = L.native_setupSteps_words_26
            case .teammates:
                name = L.native_setupSteps_words_27
                body = L.native_setupSteps_words_28
                primary = L.native_setupSteps_words_29
                busy = L.native_setupSteps_words_30
                waiting = L.native_setupSteps_words_31
                skippedResult = L.native_setupSteps_words_32
            case .profile:
                name = L.native_setupSteps_words_33
                body = L.native_setupSteps_words_34
                primary = L.native_setupSteps_words_35
                busy = L.native_setupSteps_words_36
                waiting = L.native_setupSteps_words_37
                skippedResult = L.native_setupSteps_words_38
            case .mobileApp:
                // The app is on this phone, so the step is done here (`ClientStepHost`): what it came to, in its foot.
                name = L.native_cloudOnboarding_step_mobileApp
                body = ""
                primary = ""
                busy = ""
                waiting = ""
                skippedResult = L.native_setupSteps_words_55
            case .notifications:
                name = L.native_setupSteps_words_39
                // The same words on every platform's card (Steve, 2026-12-21).
                body = L.native_cloudOnboarding_notificationsBody
                primary = L.native_setupSteps_words_41
                busy = L.native_setupSteps_words_42
                waiting = L.native_setupSteps_words_43
                skippedResult = L.native_setupSteps_words_44
            case .paymentMethod:
                name = CloudOnboarding.cardTitle
                body = L.native_setupSteps_words_45
                primary = CloudOnboarding.addCard
                busy = L.native_setupSteps_words_46
                waiting = L.native_setupSteps_words_47
                skippedResult = L.native_setupSteps_words_48
            case .payment:
                name = CloudOnboarding.creditTitle
                body = L.native_setupSteps_words_49
                primary = card.price.map { CloudOnboarding.addCredit($0) } ?? CloudOnboarding.creditTitle
                busy = L.native_setupSteps_words_50
                waiting = L.native_setupSteps_words_51
                skippedResult = L.native_setupSteps_words_52
            case .other(let id):
                name = id.prefix(1).uppercased() + id.dropFirst()
                body = L.native_setupSteps_words_53
                primary = ""
                busy = ""
                waiting = L.native_setupSteps_words_54
                skippedResult = L.native_setupSteps_words_55
            }
            // The agent's own words over the app's, each where it wrote one (`offers_copy`). Never an amount:
            // Add credit's price stays the server's, beside the agent's words for it.
            // The computer's step went on there, whatever the server calls the pairing.
            let computer = card.kind == .computer
            var finished = computer ? ComputerSignIn.handoffDone(card.subject) : done
            var markdown: String?
            if let custom = card.custom {
                name = custom.title ?? name
                body = custom.body ?? body
                markdown = custom.bodyMarkdown
                if !primary.isEmpty, let label = custom.primaryLabel {
                    primary = card.kind == .payment ? card.price.map { label + " · " + CloudOnboarding.amountText($0) } ?? label : label
                }
                skippedResult = custom.skippedText ?? skippedResult
                finished = custom.doneText ?? finished
                if let label = custom.skipLabel {
                    if other?.1 == .skip { other = (label, .skip) }
                    if also != nil { also = label }
                }
            }
            switch card.phase {
            case .pending:
                return Words(title: name, body: body, markdown: markdown, primary: primary, busy: busy, secondary: other?.0, secondaryAction: other?.1 ?? .skip,
                             tertiary: also, status: optional, result: "")
            case .waiting:
                // Their part is done: the foot says what it waits on (only the computer's step waits, and it has no status line).
                return Words(title: name, body: body, markdown: markdown, primary: primary, busy: busy, secondary: nil, secondaryAction: .skip, status: "", result: card.note ?? waiting + "…")
            case .working:
                return Words(title: name, body: body, markdown: markdown, primary: primary, busy: busy, secondary: cancel, secondaryAction: .cancel, status: waiting, result: "")
            case .done(let label):
                return Words(title: name, body: body, markdown: markdown, primary: primary, busy: busy, secondary: nil, secondaryAction: .skip, status: computer ? CloudOnboarding.connected : done,
                             result: computer || label.isEmpty ? finished : label)
            case .skipped:
                return Words(title: name, body: body, markdown: markdown, primary: primary, busy: busy, secondary: nil, secondaryAction: .skip, status: computer ? ComputerSignIn.handoffMobileResult : skipped, result: skippedResult)
            case .continued:
                // The earlier of two cards for one step: what it is, and where it went on.
                return Words(title: name, body: body, markdown: markdown, primary: primary, busy: busy, secondary: nil, secondaryAction: .skip,
                             status: optional, result: continued)
            }
        }
    }
}
