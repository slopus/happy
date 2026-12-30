import HappyCore

/// Where the App Store subscription's monthly credits go, on Support Happy
/// and in its picker. Only a server's answer is put in words.
extension Strings {
    enum SubscriptionLink {
        static var which: String { L.native_subscriptionLink_which }
        static var choose: String { L.native_subscriptionLink_choose }
        static var change: String { L.native_subscriptionLink_change }
        static var elsewhere: String { L.native_subscriptionLink_elsewhere }
        static var title: String { L.native_subscriptionLink_title }
        static var message: String { L.native_subscriptionLink_message }
        static var messageChange: String { L.native_subscriptionLink_messageChange }
        static var failed: String { L.native_subscriptionLink_failed }

        /// Support Happy's one line; nil where there is nothing to say.
        static func line(_ state: HappyCore.SubscriptionLink.State) -> String? {
            switch state {
            case .elsewhere: return elsewhere
            case .linked(let linked):
                guard linked.isSaid else { return nil }
                if linked.subscription.needsServer { return which }
                guard let server = linked.target else { return nil }
                return L.native_subscriptionLink_monthly(amount: Payments.text(linked.subscription.credits), server: server.name)
            }
        }
    }
}
