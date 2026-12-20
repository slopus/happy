import Foundation
import XCTest
@testable import HappyCore

/// The onboarding chat's v2 shapes (onboarding-chat-v2-spec.md): options
/// ticked several at a time, pictures, recordings, links and files under
/// the agent's words, and options with a picture. One picture type for all.
final class OnboardingChatAttachmentsTests: XCTestCase {
    private let digest = String(repeating: "ab", count: 32)

    private func item(_ more: String) throws -> OnboardingChatItem {
        try JSONDecoder().decode(OnboardingChatItem.self, from: Data(#"{"id":"3","role":"agent","text":"Pick one","created_at":"2026-12-20T10:00:00Z"\#(more)}"#.utf8))
    }

    private func input(_ json: String) throws -> OnboardingChatInput {
        try JSONDecoder().decode(OnboardingChatInput.self, from: Data(json.utf8))
    }

    // MARK: Pictures

    func testAPictureIsAnAddressOrTheChatsOwnMedia() throws {
        let decode = { (json: String) in try JSONDecoder().decode(OnboardingChatImage.self, from: Data(json.utf8)) }
        XCTAssertEqual(try decode(#"{"url":"https://example.com/a.png"}"#), OnboardingChatImage(.url(URL(string: "https://example.com/a.png")!)))
        XCTAssertEqual(try decode(#"{"media":"\#(digest.uppercased())","mime":"image/png","width":1024,"height":1024}"#),
                       OnboardingChatImage(.media(digest), mime: "image/png", width: 1024, height: 1024))
        // Not https, too long, neither, or not a digest: no picture.
        XCTAssertThrowsError(try decode(#"{"url":"http://example.com/a.png"}"#))
        XCTAssertThrowsError(try decode(#"{"url":"https://example.com/\#(String(repeating: "a", count: 2048))"}"#))
        XCTAssertThrowsError(try decode(#"{"mime":"image/png"}"#))
        XCTAssertThrowsError(try decode(#"{"media":"abc"}"#))
    }

    func testAPictureKeptOnThePhoneReadsBackTheSame() throws {
        let image = OnboardingChatImage(.media(digest), mime: "image/png", width: 512, height: 512)
        XCTAssertEqual(try JSONDecoder().decode(OnboardingChatImage.self, from: JSONEncoder().encode(image)), image)
        let pick = OnboardingChatReply.option(.init(id: "a1", label: "Calm", image: image))
        XCTAssertEqual(try JSONDecoder().decode(OnboardingChatReply.self, from: JSONEncoder().encode(pick)), pick)
    }

    // MARK: Attachments

    func testAnAgentsItemCarriesItsAttachmentsInOrder() throws {
        let read = try item(#"""
        ,"attachments":[
            {"kind":"image","url":"https://example.com/a.png"},
            {"kind":"image","media":"\#(digest)","mime":"image/png","width":1024,"height":768},
            {"kind":"video","url":"https://example.com/a.mp4","title":"Tour"},
            {"kind":"link","url":"https://happy.engineering/terms","title":"Terms of use"},
            {"kind":"file","url":"https://example.com/terms.pdf"}]
        """#)
        XCTAssertEqual(read.attachments, [
            .image(.init(.url(URL(string: "https://example.com/a.png")!))),
            .image(.init(.media(digest), mime: "image/png", width: 1024, height: 768)),
            .video(URL(string: "https://example.com/a.mp4")!, title: "Tour"),
            .link(URL(string: "https://happy.engineering/terms")!, title: "Terms of use"),
            .file(URL(string: "https://example.com/terms.pdf")!, title: nil),
        ])
        XCTAssertEqual(read.attachments.map(\.isVisual), [true, true, true, false, false])
        // Kept as read.
        XCTAssertEqual(try JSONDecoder().decode(OnboardingChatItem.self, from: JSONEncoder().encode(read)), read)
    }

    func testAnAttachmentThisBuildCantShowIsLeftOutAlone() throws {
        let read = try item(#"""
        ,"attachments":[
            {"kind":"audio","url":"https://example.com/a.mp3"},
            {"kind":"link","url":"javascript:alert(1)"},
            {"kind":"video","media":"\#(digest)"},
            {"kind":"link","url":"https://happy.engineering/terms","title":"  "},
            "nonsense"]
        """#)
        XCTAssertEqual(read.attachments, [.link(URL(string: "https://happy.engineering/terms")!, title: nil)])
        // None at all, or not a list: none.
        XCTAssertEqual(try item("").attachments, [])
        XCTAssertEqual(try item(#","attachments":{"kind":"image"}"#).attachments, [])
    }

    // MARK: Options

    func testOptionsMayBeTickedSeveralAtATimeAndCarryAPicture() throws {
        let read = try input(#"""
        {"kind":"options","multiple":true,"options":[
            {"id":"a1","label":"Calm","image":{"media":"\#(digest)","mime":"image/png"}},
            {"id":"a2","label":"Bold","image":{"url":"https://example.com/b.png"}},
            {"id":"a3","label":"Broken","image":{"url":"ftp://example.com/c.png"}},
            {"id":"again","label":"Try again"}],"text":{"placeholder":"Or name one"}}
        """#)
        XCTAssertEqual(read, .options([
            .init(id: "a1", label: "Calm", image: .init(.media(digest), mime: "image/png")),
            .init(id: "a2", label: "Bold", image: .init(.url(URL(string: "https://example.com/b.png")!))),
            // A picture this build can't read leaves the option a pill.
            .init(id: "a3", label: "Broken"),
            .init(id: "again", label: "Try again"),
        ], placeholder: "Or name one", multiple: true))
        // Said by an older server: one pick.
        XCTAssertEqual(try input(#"{"kind":"options","options":[{"id":"a","label":"A"}]}"#), .options([.init(id: "a", label: "A")]))
    }

    func testThePersonsItemSaysTheOptionsItTicked() throws {
        let read = try JSONDecoder().decode(OnboardingChatItem.self, from: Data(#"{"id":"4","role":"user","text":"Research, Writing","option_ids":["a","c"],"reply_to":"3","created_at":"2026-12-20T10:00:01Z"}"#.utf8))
        XCTAssertEqual(read.optionIds, ["a", "c"])
        XCTAssertNil(read.optionId)
    }

    func testTicksGoOutAsTheirIDsAndReadAsTheirLabels() throws {
        let ticked = OnboardingChatReply.options([.init(id: "a", label: "Research"), .init(id: "c", label: "Writing")])
        XCTAssertEqual(ticked.text, "Research, Writing")
        let body = { (reply: OnboardingChatReply) in
            try JSONSerialization.jsonObject(with: JSONEncoder().encode(OnboardingChatAnswerBody(replyTo: "12", reply: reply))) as? NSDictionary
        }
        XCTAssertEqual(try body(ticked), ["reply_to": "12", "option_ids": ["a", "c"]])
        XCTAssertEqual(try body(.option(.init(id: "a", label: "Research"))), ["reply_to": "12", "option_id": "a"])
        XCTAssertEqual(try body(.text("Both")), ["reply_to": "12", "text": "Both"])
    }

    // MARK: The account API

    private actor API: HTTPTransport {
        private(set) var requests: [(line: String, body: Data?, accept: String?)] = []
        let reply: Data

        init(reply: Data) { self.reply = reply }

        func send(_ request: HTTPRequest) async throws -> HTTPResponse {
            requests.append(("\(request.method) \(request.url.path)", request.body, request.headers["Accept"]))
            return HTTPResponse(status: 200, body: reply)
        }
    }

    func testTheChatsMediaIsReadByItsDigestWithTheChatsSignIn() async throws {
        let bytes = Data([0x89, 0x50, 0x4E, 0x47])
        let api = API(reply: bytes)
        let data = try await CloudAccount.preview(token: "account", http: api).onboardingChatMedia("new-abc", digest: digest)
        XCTAssertEqual(data, bytes)
        let requests = await api.requests
        XCTAssertEqual(requests.map(\.line), ["GET /v1/servers/new-abc/onboarding-chat/media/\(digest)"])
        XCTAssertEqual(requests.first?.accept, "*/*")
    }

    func testTicksAreSentAsOptionIDs() async throws {
        let read = #"{"status":"working","items":[],"input":{"kind":"none"},"awaiting":null,"server":{"id":"s1","name":"sam","url":"","role":"owner"},"cursor":"1"}"#
        let api = API(reply: Data(read.utf8))
        _ = try await CloudAccount.preview(token: "account", http: api).sendOnboardingChat("s1", replyTo: "12", reply: .options([.init(id: "a", label: "A"), .init(id: "c", label: "C")]))
        let requests = await api.requests
        XCTAssertEqual(requests.map(\.line), ["POST /v1/servers/s1/onboarding-chat/messages"])
        let sent = try requests.first?.body.map { try JSONSerialization.jsonObject(with: $0) as? NSDictionary }
        XCTAssertEqual(sent, ["reply_to": "12", "option_ids": ["a", "c"]])
    }

    // MARK: The chat

    func testTicksAnswerTheItemTheAgentWaitsOnAndSettleWithItsItem() throws {
        let server = #"{"id":"s1","name":"sam","url":"","role":"owner"}"#
        let asked = try JSONDecoder().decode(OnboardingChatRead.self, from: Data(#"{"status":"waiting","items":[{"id":"3","role":"agent","text":"What for?","created_at":""}],"input":{"kind":"options","multiple":true,"options":[{"id":"a","label":"A"},{"id":"b","label":"B"}]},"awaiting":"3","server":\#(server),"cursor":"1"}"#.utf8))
        var state = OnboardingChatState()
        state.apply(asked)
        XCTAssertEqual(state.shownInput, .options([.init(id: "a", label: "A"), .init(id: "b", label: "B")], multiple: true))
        // No text box beside them unless the server opens one.
        XCTAssertFalse(state.textShown)
        let pending = OnboardingChatPendingStore.Pending(replyTo: "3", reply: .options([.init(id: "a", label: "A"), .init(id: "b", label: "B")]))
        let answered = try JSONDecoder().decode(OnboardingChatRead.self, from: Data(#"{"status":"working","items":[{"id":"4","role":"user","text":"A, B","option_ids":["a","b"],"reply_to":"3","created_at":""}],"input":{"kind":"none"},"awaiting":null,"server":\#(server),"cursor":"2"}"#.utf8))
        XCTAssertTrue(state.settles(pending, by: answered))
    }
}
