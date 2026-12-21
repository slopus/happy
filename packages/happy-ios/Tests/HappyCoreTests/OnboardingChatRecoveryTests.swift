import XCTest
@testable import HappyCore

final class OnboardingChatRecoveryTests: XCTestCase {
    func testCompletedOnDesktopStopsReadingAndStillOpens() async throws {
        let api = RecoveryAPI()
        let opened = expectation(description: "opens the named server")
        let chat = OnboardingChat(server: "s", api: api, store: .memory()) { _ in }
        await chat.onCompleted { _ in opened.fulfill() }
        await chat.resume()
        try await wait { await api.reads > 0 }
        await chat.pause()
        await chat.resume()
        try await Task.sleep(for: .milliseconds(50))
        let reads = await api.reads
        XCTAssertEqual(reads, 1)
        await chat.complete()
        await fulfillment(of: [opened], timeout: 2)
        await chat.pause()
    }

    func testHiddenAnswerCannotAcknowledgeTypedWords() {
        var hidden = OnboardingChatItem(id: "h", role: .user, text: "Installed", replyTo: "offer")
        hidden.hidden = true
        let read = OnboardingChatRead(status: .waiting, items: [hidden], input: .none, awaiting: "offer",
                                      server: RecoveryAPI.server, cursor: "2", textOpen: true)
        XCTAssertFalse(OnboardingChatState().settles(.init(replyTo: "offer", reply: .text("My answer")), by: read))
    }

    private func wait(_ satisfied: () async -> Bool) async throws {
        for _ in 0..<300 {
            if await satisfied() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("Expected chat transition")
    }
}

private actor RecoveryAPI: OnboardingChatAPI {
    static let server = CloudServer(id: "s", name: "test", url: "", role: .owner)
    var reads = 0

    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        reads += 1
        if reads > 10 { throw CloudAccountError.invalidResponse }
        return .init(status: .completed, items: [], input: .none, awaiting: nil, server: Self.server, cursor: "3")
    }

    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead {
        throw CloudAccountError.invalidResponse
    }
    func completeOnboardingChat(_ server: String) async throws -> CloudServer { Self.server }
    func createOnboardingChat(idempotencyKey: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func onboardingChatMedia(_ server: String, digest: String) async throws -> Data { throw CloudAccountError.invalidResponse }
}
