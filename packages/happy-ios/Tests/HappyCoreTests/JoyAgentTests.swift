import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// A server that answers nothing: what the store knows comes from the
/// bootstrap it is handed.
private struct SilentServer: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        HTTP1Response(status: 404, body: Data("{}".utf8))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw AgentClientError.invalidResponse }
    func close() async {}
}

/// Your Joy, where a phone's join ends, found among the bots a Happy Cloud
/// server's bootstrap gives (`Store.externalDirectory`).
final class JoyAgentTests: XCTestCase {
    private static func bot(_ id: String, systemKey: String, agent: String, status: String = "active") -> JSONValue {
        .object(["id": .string(id), "name": .string(id), "systemKey": .string(systemKey), "status": .string(status),
                 "agent": .object(["id": .string(agent), "workspaceId": .string("w"), "status": .string("idle")])])
    }

    func testTheBootstrapsJoyIsYourJoy() async throws {
        let store = Store(client: AgentClient(transport: SilentServer(), token: "t"))
        await store.externalDirectory(owners: [Self.bot("cos", systemKey: "chief_of_staff", agent: "a-cos"), Self.bot("joy", systemKey: "joy", agent: "a-joy")],
                                      surfaces: [])
        let joy = await withTaskGroup(of: String?.self) { group in
            group.addTask {
                for await snapshot in store.updates where snapshot.joyAgentId != nil { return snapshot.joyAgentId }
                return nil
            }
            group.addTask {
                try? await Task.sleep(for: .seconds(5))
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
        XCTAssertEqual(joy, "a-joy")
        await store.stop()
    }

    func testAnArchivedJoyIsNone() {
        XCTAssertNil(Store.joyAgentId(in: [Self.bot("joy", systemKey: "joy", agent: "a-joy", status: "archived")]))
        XCTAssertNil(Store.joyAgentId(in: nil))
        XCTAssertEqual(Store.joyAgentId(in: [Self.bot("joy", systemKey: "joy", agent: "a-joy")]), "a-joy")
    }
}
