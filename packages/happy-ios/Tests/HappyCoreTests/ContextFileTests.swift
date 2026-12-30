import Foundation
@testable import HappyCore
import HappyTestSupport
import XCTest

final class ContextFileTests: XCTestCase {
    private var chat: References {
        var references = References()
        references.contextAgentId = "subtask"
        return references
    }

    func testMarkdownOpensInTheSignedInConversationOnly() throws {
        let destination = "/context/path/report%20one.pdf"
        let markdown = HappyReferences.markdown("[Report](\(destination))", view: chat.view)
        guard case .text(let spans)? = ChatMarkdown.parse(markdown, joiningSoftBreaks: true).first else {
            return XCTFail("Expected a paragraph")
        }
        XCTAssertEqual(spans, [MarkdownSpan(text: "Report", url: destination)])
        let url = try XCTUnwrap(spans.first?.url)
        guard case .contextFile(let file) = ChatLinks.kind(url, references: chat) else { return XCTFail("No file link") }
        XCTAssertEqual(file.agentId, "subtask")
        XCTAssertEqual(file.path, "/context/path/report one.pdf")
        XCTAssertEqual(file.name, "report one.pdf")
        XCTAssertTrue(ChatLinks.opens(url, references: chat, server: nil))
        XCTAssertEqual(ChatLinks.kind(url, references: References()), .words)
        XCTAssertFalse(ChatLinks.drawn(url))
        XCTAssertEqual(ChatLinks.kind("https://example.org/context/report.pdf", references: chat), .web)
    }

    func testUnrelatedRootsAndMalformedPathsStayInert() {
        for url in ["/local/private", "/computer/id/file", "/context-other/a", "//context/a", "context/a", "file:///context/a",
                    "/context", "/context/", "/context//a", "/context/a/", "/context/./a", "/context/../local/a",
                    "/context/x/%2e%2E/a", "/context/a%2fb", "/context/a%5Cb", "/context/a\\b", "/context/%00",
                    "/context/%0D%0A", "/context/%ZZ", "/context/%FF", "/context/a?computerId=x", "/context/a#b"] {
            XCTAssertEqual(ChatLinks.kind(url, references: chat), .words, url)
        }
    }

    func testSignedInDownloadStreamsBytesAndEscapesTheDecodedPathOnce() async throws {
        let bytes = Data([0, 255, 10, 45, 99])
        let server = FileServer([Data("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\n".utf8), bytes])
        let client = AgentClient(transport: server, token: "stored", signsIn: true)
        let file = try XCTUnwrap(ContextFile("/context/path/r%C3%A9sum%C3%A9%20%2520%23%3F%26%2B.pdf", agentId: "subtask"))
        let target = TestScratch.directory.appendingPathComponent(file.name)
        try await client.download(file, to: target)
        XCTAssertEqual(file.name, "résumé %20#?&+.pdf")
        XCTAssertEqual(try Data(contentsOf: target), bytes)
        let writes = await server.writes
        XCTAssertEqual(writes.count, 1)
        let request = try XCTUnwrap(writes.first)
        XCTAssertTrue(request.hasPrefix("GET /v0/agents/subtask/file?path=%2Fcontext%2Fpath%2Fr%C3%A9sum%C3%A9%20%2520%23%3F%26%2B.pdf&download=true HTTP/1.1\r\n"))
        XCTAssertTrue(request.contains("\r\nAuthorization: Bearer current\r\n"))
        XCTAssertFalse(request.contains("computerId"))
    }

    func testLocalClientAndRedirectCannotSendCredentialsElsewhere() async throws {
        let file = try XCTUnwrap(ContextFile("/context/output.pdf", agentId: "task"))
        let target = TestScratch.directory.appendingPathComponent(file.name)
        let server = FileServer([Data("HTTP/1.1 302 Found\r\nLocation: https://example.org/\r\nContent-Length: 0\r\n\r\n".utf8)])
        for signedIn in [false, true] {
            let client = AgentClient(transport: server, token: "stored", signsIn: signedIn)
            do {
                try await client.download(file, to: target)
                XCTFail("Unexpected download")
            } catch let error as AgentClientError {
                XCTAssertEqual(error, signedIn ? .status(302, code: nil, message: nil) : .invalidResponse)
            }
            let writes = await server.writes
            XCTAssertEqual(writes.count, signedIn ? 1 : 0)
            XCTAssertFalse(FileManager.default.fileExists(atPath: target.path))
        }
    }
}

private actor FileServer: AgentTransport, BrowserStream {
    var writes: [String] = []
    var response: [Data]
    init(_ response: [Data]) { self.response = response }
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        XCTFail("Unexpected request for \(path)")
        throw AgentClientError.invalidResponse
    }
    func browserConnection() async throws -> any BrowserStream { self }
    func bearer(_ credential: String) async throws -> String { "current" }
    func write(_ data: Data) { writes.append(String(decoding: data, as: UTF8.self)) }
    func read(maximumBytes: Int) -> Data { response.isEmpty ? Data() : response.removeFirst() }
    func close() {}
}
