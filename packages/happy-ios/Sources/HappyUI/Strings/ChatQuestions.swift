import Foundation

// The question banner and answer sheet's copy (AgentQuestionBanner.tsx,
// AgentQuestionModal.tsx), read from the screens' catalog under happy-app's
// `agentQuestion` keys; main thread only.

extension Strings {
    public enum AgentQuestion {
        public static var title: String { L.agentQuestion_title }
        public static var submit: String { L.agentQuestion_submit }
        public static var chooseMultiple: String { L.agentQuestion_chooseMultiple }
        public static var ownAnswer: String { L.agentQuestion_ownAnswer }
        public static var ownAnswerPlaceholder: String { L.agentQuestion_ownAnswerPlaceholder }
        public static var submitFailed: String { L.agentQuestion_submitFailed }
        public static var dismiss: String { L.agentQuestion_dismiss }
        public static var unsupportedTitle: String { L.agentQuestion_unsupportedTitle }
        /// _default.ts quotes the kind with straight quotes (translations/en.ts,
        /// which the app does not load, with «»).
        public static func unsupportedDescription(_ kind: String) -> String {
            L.agentQuestion_unsupportedDescription(kind: kind)
        }
        public static func moreQuestions(_ count: Int) -> String {
            L.agentQuestion_moreQuestions(count: count)
        }
    }
}
