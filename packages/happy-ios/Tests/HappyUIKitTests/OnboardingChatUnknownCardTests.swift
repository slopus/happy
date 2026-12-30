#if canImport(UIKit)
@testable import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// A chat that waits on `step`, and keeps what it is sent.
private actor StepChat: OnboardingChatAPI {
    private let step: String
    private let server = CloudServer(id: "s", name: "s", url: HappyCloud.server(named: "s") + "/", role: .owner)
    private(set) var sent: [OnboardingChatPendingStore.Pending] = []
    init(step: String) { self.step = step }

    private func read(_ status: OnboardingChatStatus, _ items: [OnboardingChatItem]) -> OnboardingChatRead {
        .init(status: status, items: items, input: status == .waiting ? .step(id: step, focus: nil) : .none,
              awaiting: status == .waiting ? "a" : nil, server: server, cursor: "1", textOpen: false)
    }
    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        if wait > 0, cursor != nil { try await Task.sleep(for: .seconds(30)) }
        return read(.waiting, cursor == nil ? [.init(id: "a", role: .agent, text: "One more thing.", offersStep: step)] : [])
    }
    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead {
        sent.append(.init(replyTo: replyTo, reply: reply))
        return read(.working, [.init(id: "u", role: .user, text: reply.text, replyTo: replyTo)])
    }
    func completeOnboardingChat(_ server: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func createOnboardingChat(idempotencyKey: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func onboardingChatMedia(_ server: String, digest: String) async throws -> Data { throw CloudAccountError.invalidResponse }
}

/// A step this app has no card for: the person can write to the agent at once. A card it has gets no text box.
@MainActor
final class OnboardingChatUnknownCardTests: XCTestCase {
    private func until(_ what: String, line: UInt = #line, _ condition: () async -> Bool) async throws {
        let end = ContinuousClock.now + .seconds(8)
        while ContinuousClock.now < end {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("never: \(what)", line: line)
        throw CancellationError()
    }

    func testAnUnknownCardTakesWordsAtOnceAndAKnownOneNever() async throws {
        for step in ["a step of a later app", "computer"] {
            let api = StepChat(step: step)
            let context = AppContext(account: AccountController(
                serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
                credentialStore: InMemoryCredentialStore(), storeDirectory: nil), variant: .development, version: "test")
            let screen = CloudOnboardingChatViewController(context: context, api: api, store: .memory())
            let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
            window.rootViewController = UINavigationController(rootViewController: screen)
            window.makeKeyAndVisible()
            defer { window.isHidden = true; window.rootViewController = nil }
            screen.show(server: CloudServer(id: "s", name: "s", url: HappyCloud.server(named: "s") + "/", role: .owner), offersBack: false)
            try await until("the chat waits") { screen.state.status == .waiting }
            let bar = try XCTUnwrap(screen.text.superview)
            XCTAssertEqual(screen.state.textReplyTo, step == "computer" ? nil : "a", step)
            guard step != "computer" else {
                try await Task.sleep(for: .milliseconds(600))
                XCTAssertEqual(bar.alpha, 0, "a card that works has no text box")
                continue
            }
            try await until("the text box") { bar.alpha == 1 }
            screen.text.text = " I'm stuck "
            _ = screen.textView(screen.text, shouldChangeTextIn: NSRange(), replacementText: "\n")
            try await until("the words sent") { await api.sent == [.init(replyTo: "a", reply: .text("I'm stuck"))] }
            try await until("the box gone, the agent at work") { screen.state.status == .working && screen.state.textReplyTo == nil }
        }
    }
}
#endif
