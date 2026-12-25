#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import HappyUI

/// A conversation the team's prepaid Happy credits ran out in, and the
/// team's payments, on `ClusterServer`: `-open chat -creditsspent`.
/// `-cardonfile`: a card already there. `-capped`: credit left, the monthly
/// cap reached; `-cappedspent`: no credit left either. `-stripe <how>`: Stripe's page sends the person back after
/// four seconds, `done` (paid), `pending` (done, and never confirmed),
/// `late` (done, confirmed eight seconds later) or `canceled`; without it
/// the page stays until it is closed, unpaid. No money and no Stripe
/// account is behind any of it. `-usagelimit`: an ordinary usage limit.
struct ClusterCredits {
    private static var arguments: [String] { ProcessInfo.processInfo.arguments }
    static var served: Bool { arguments.contains("-creditsspent") }
    static var ordinary: Bool { arguments.contains("-usagelimit") }
    private static var stripe: String? { arguments.firstIndex(of: "-stripe").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } }

    private struct TopUp {
        var id: String
        var key: String
        var minor: Int
        var paid = false
    }

    private var card = arguments.contains("-cardonfile")
    private var available = arguments.contains("-capped") ? 1240 : 0
    private var topUps: [TopUp] = []
    /// When Stripe's page, opened last, was paid.
    private var paidAt: Date?

    mutating func topUp(_ minor: Int, key: String) -> String {
        if !topUps.contains(where: { $0.key == key }) {
            topUps.append(TopUp(id: "t\(topUps.count + 1)", key: key, minor: minor))
            paidAt = Self.comeBack()
        }
        let top = topUps.first { $0.key == key }!
        let url = top.paid ? "null" : #""https://checkout.stripe.com/c/pay/cs_test_topup""#
        return #"{"topUp":{"id":"\#(top.id)","amount":{"minor":\#(top.minor),"currency":"usd"},"state":"\#(top.paid ? "paid" : "open")","mode":"test","createdAt":0},"url":\#(url)}"#
    }

    /// The server asks Stripe: what was paid by now is, and its card is kept.
    mutating func sync() {
        if let paidAt, paidAt <= Date(), let last = topUps.indices.last, !topUps[last].paid {
            topUps[last].paid = true
            available += topUps[last].minor
            card = true
        }
    }

    var account: String {
        let method = card ? #"{"type":"card","brand":"visa","last4":"4242","expMonth":4,"expYear":2030}"# : "null"
        let cap = Self.arguments.contains("-capped") || Self.arguments.contains("-cappedspent") ? #"{"limit":{"minor":20000,"currency":"usd"},"period":"month","remaining":{"minor":0,"currency":"usd"},"resetsAt":1798761600000}"# : "null"
        let pending = topUps.filter { !$0.paid }.map { #"{"id":"\#($0.id)","amount":{"minor":\#($0.minor),"currency":"usd"},"createdAt":1765000000000}"# }.joined(separator: ",")
        let money = #"{"minor":\#(available),"currency":"usd"}"#
        return #"{"enabled":true,"mode":"test","currency":"usd","paymentMethod":\#(method),"balance":\#(money),"held":{"minor":0,"currency":"usd"},"available":\#(money),"spentThisPeriod":{"minor":0,"currency":"usd"},"cap":\#(cap),"standing":{"hasPaymentMethod":\#(card),"paidUp":true,"hasCredit":\#(available > 0)},"pendingTopUps":[\#(pending)],"updatedAt":1765000000000}"#
    }

    /// Stripe's page goes back to the app by itself, as `-stripe` says;
    /// when what was done there is known to the server, nil: never.
    private static func comeBack() -> Date? {
        guard let stripe else { return nil }
        let back = Date().addingTimeInterval(4)
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(4))
            StripePageWatch.returned(URL(string: "happy://payments/\(stripe == "canceled" ? "canceled" : "done")?kind=top_up")!)
        }
        return switch stripe {
        case "done": back
        case "late": back.addingTimeInterval(8)
        default: nil
        }
    }

    static var runs: [[String: Any]] {
        let at = (Date().timeIntervalSince1970 * 1000).rounded() - 4 * 60 * 1000
        func text(_ text: String) -> [[String: Any]] { [["type": "text", "text": text]] }
        func person(_ id: String, _ words: String, run: String, at: Double) -> [String: Any] {
            ["id": id, "role": "user", "createdAt": at, "status": "accepted", "delivery": "queue", "mode": NSNull(), "runId": run, "metadata": [:] as [String: Any], "content": text(words)]
        }
        // As happy-cluster sends it (`hc_core::failure`): `creditsSpent` is left out when false.
        let words = served ? "The team's Happy credits have run out. Add credit in Billing, then retry." : "The provider account's usage limit has been reached."
        let provider: [String: Any] = served
            ? ["id": "happy", "type": "openai", "vendorName": "Happy", "label": "Happy Inference"]
            : ["id": "codex", "type": "codex", "vendorName": "Codex", "label": "Codex"]
        var failure: [String: Any] = ["kind": "usage_limit", "message": words, "fallbackProviders": [] as [Any], "provider": provider, "resetsAt": served ? NSNull() : at + 5 * 3600 * 1000 as Any]
        if served { failure["creditsSpent"] = true }
        let service: [String: Any] = [
            "id": "spent", "role": "service", "createdAt": at + 3000, "metadata": [:] as [String: Any], "content": text(words), "failure": failure,
            "error": ["code": "out_of_tokens", "credentialSource": NSNull(), "mode": NSNull(),
                      "recovery": ["steps": [served ? "Add credit in Settings › Billing, then retry." : "Wait for the limit to reset, or switch to another account."], "actions": [] as [Any]] as [String: Any]] as [String: Any],
        ]
        return [
            ["id": "c1", "status": "completed", "startedAt": at - 60_000, "endedAt": at - 50_000, "reason": "completed", "messages": [
                person("c1-ask", "What is left before we ship the release?", run: "c1", at: at - 60_000),
                ["id": "c1-reply", "role": "agent", "createdAt": at - 50_000, "metadata": [:] as [String: Any], "content": text("Two things: the changelog and the store screenshots. I can start with the changelog.")],
            ]],
            ["id": "c2", "status": "failed", "startedAt": at, "endedAt": at + 3000, "reason": "failed", "messages": [
                person("c2-ask", "Yes, write the changelog now.", run: "c2", at: at), service,
            ]],
        ]
    }
}
#endif
