@testable import HappyCore
import HappyWire
import XCTest

/// Read only and Workspace write are retired: what an older computer, a
/// stored pick or a draft still says reads as Auto, and is never sent.
final class HappyAgentPermissionTests: XCTestCase {
    private let rig: JSONValue = .object([
        "client": .object(["id": .string("rig")]),
        "rigMetadataVersion": .number(1),
        "currentOperatingModeCode": .string("read_only"),
        "permissionMode": .string("read_only"),
        "lastMode": .object([
            "providerId": .string("claude"), "modelId": .string("opus"), "effort": .string("high"),
            "serviceTier": .null, "permissionMode": .string("workspace_write"),
        ]),
    ])

    func testOnlyAutoAndFullAccessAreOffered() {
        XCTAssertEqual(HappyAgentPermission.modes, ["auto", "full_access"])
    }

    func testARetiredModeIsAutoAndTheRestThemselves() {
        XCTAssertEqual(HappyAgentPermission.normalized("read_only"), "auto")
        XCTAssertEqual(HappyAgentPermission.normalized("workspace_write"), "auto")
        XCTAssertEqual(HappyAgentPermission.normalized("full_access"), "full_access")
        XCTAssertNil(HappyAgentPermission.normalized(nil as String?))
        XCTAssertEqual(HappyAgentPermission.normalized(JSONValue.string("read_only")), .string("auto"))
        XCTAssertEqual(HappyAgentPermission.normalized(JSONValue.null), .null)
        // A connection's own mode: anything but Full access is Auto.
        XCTAssertEqual(["read_only", "workspace_write", "auto", "ask", nil].map(HappyAgentPermission.read), ["auto", "auto", "auto", "auto", "auto"])
        XCTAssertEqual(HappyAgentPermission.read("full_access"), "full_access")
    }

    func testAHappyAgentMessageNeverSendsARetiredMode() throws {
        XCTAssertEqual(try UserMessageEncoder.modeMeta(metadata: rig, composer: .object([:]), settings: nil)["permissionMode"], .string("auto"))
        let picked: JSONValue = .object(["permissionMode": .string("read_only")])
        XCTAssertEqual(try UserMessageEncoder.modeMeta(metadata: rig, composer: picked, settings: nil)["permissionMode"], .string("auto"))
        let full: JSONValue = .object(["permissionMode": .string("full_access")])
        XCTAssertEqual(try UserMessageEncoder.modeMeta(metadata: rig, composer: full, settings: nil)["permissionMode"], .string("full_access"))
    }

    func testAHappyAgentDraftNeverWritesARetiredMode() {
        XCTAssertEqual(RigDraftBuilder.compose(metadata: rig, composer: .object([:]), text: "hi")["permissionMode"], .string("auto"))
    }
}
