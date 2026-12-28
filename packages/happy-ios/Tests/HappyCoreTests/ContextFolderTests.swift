import Foundation
@testable import HappyCore
import XCTest

final class ContextFolderTests: XCTestCase {
    func testOnlySignedInTasksAndSubtasksOfferFiles() async throws {
        let server = FolderServer([])
        let cloud = AgentClient(transport: server, token: "test", signsIn: true)
        let local = AgentClient(transport: server, token: "test")
        for role in HappyShareLink.Role.allCases {
            XCTAssertEqual(cloud.contextFolder(agentId: "a", role: role) != nil, role == .task || role == .subtask)
            XCTAssertNil(local.contextFolder(agentId: "a", role: role))
        }
        XCTAssertNil(cloud.contextFolder(agentId: "a", role: nil))
        let folder = try XCTUnwrap(cloud.contextFolder(agentId: "a", role: .task))
        do {
            _ = try await local.contents(of: folder, cursor: nil)
            XCTFail("A local client cannot read the tree")
        } catch let error as AgentClientError { XCTAssertEqual(error, .invalidResponse) }
        let paths = await server.paths
        XCTAssertTrue(paths.isEmpty)
    }

    func testBrowseSubfoldersAndPageOnTheSameSubtask() async throws {
        let server = FolderServer([
            #"""
            {"path":"/context","entries":[
                {"name":"a b","path":"/context/a b","type":"directory"},
                {"name":"secret","path":"/local/secret","type":"file"},
                {"name":"x","path":"/context/other/x","type":"file"},
                {"name":"..","path":"/context/..","type":"directory"},
                {"name":"x/y","path":"/context/x/y","type":"directory"},
                {"name":"bad","path":"/context/bad","type":"symlink"}
            ],"nextCursor":null}
            """#,
            #"{"path":"/context/a b","entries":[{"name":"%20.pdf","path":"/context/a b/%20.pdf","type":"file","size":3,"modified":55}],"nextCursor":"a&+"}"#,
            #"{"path":"/context/a b","entries":[],"nextCursor":null}"#,
        ])
        let client = AgentClient(transport: server, token: "test", signsIn: true)
        let root = try XCTUnwrap(client.contextFolder(agentId: "child", role: .subtask))
        let listing = try await client.contents(of: root, cursor: nil)
        XCTAssertEqual(listing.entries.count, 1)
        guard case .directory(let folder)? = listing.entries.first else { return XCTFail("No folder") }
        let first = try await client.contents(of: folder, cursor: nil)
        guard case .file(let file, let size)? = first.entries.first else { return XCTFail("No file") }
        XCTAssertEqual(file, ContextFile("/context/a%20b/%2520.pdf", agentId: "child"))
        XCTAssertEqual(size, 3)
        let second = try await client.contents(of: folder, cursor: first.nextCursor)
        XCTAssertTrue(second.entries.isEmpty)
        XCTAssertNil(second.nextCursor)
        let paths = await server.paths
        XCTAssertEqual(paths, [
            "/v0/agents/child/file-tree?path=%2Fcontext&limit=100",
            "/v0/agents/child/file-tree?path=%2Fcontext%2Fa%20b&limit=100",
            "/v0/agents/child/file-tree?path=%2Fcontext%2Fa%20b&cursor=a%26%2B&limit=100",
        ])
    }
}

private actor FolderServer: AgentTransport {
    var paths: [String] = []
    var pages: [String]
    init(_ pages: [String]) { self.pages = pages }
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        paths.append(path)
        XCTAssertEqual(method, "GET")
        XCTAssertEqual(credential, "test")
        guard !pages.isEmpty else { throw AgentClientError.invalidResponse }
        return HTTP1Response(status: 200, body: Data(pages.removeFirst().utf8))
    }
    func close() {}
}
