import HappyCore

/// Where the App Store subscription's monthly credits go, on Support Happy
/// and in its picker. Only a server's answer is put in words.
extension Strings {
    enum SubscriptionLink {
        static var which: String { L.native_subscriptionLink_which }
        static var choose: String { L.native_subscriptionLink_choose }
        static var change: String { L.native_subscriptionLink_change }
        static var elsewhere: String { L.native_subscriptionLink_elsewhere }
        static var later: String { L.native_subscriptionLink_later }
        static var future: String { L.native_subscriptionLink_future }
        static var failed: String { L.native_subscriptionLink_failed }

        /// Support Happy's one line; nil where there is nothing to say. A
        /// month's credits are promised only while the subscription goes on.
        static func line(_ state: HappyCore.SubscriptionLink.State) -> String? {
            switch state {
            case .elsewhere: return elsewhere
            case .linked(let linked):
                if linked.subscription.needsServer { return linked.servers.isEmpty ? nil : which }
                guard linked.subscription.status == .active || linked.subscription.status == .grace,
                      let server = linked.target, linked.subscription.credits.minor > 0 else { return nil }
                return L.native_subscriptionLink_monthly(amount: Payments.text(linked.subscription.credits), server: server.name)
            }
        }
    }
}
