import Foundation
import HappyWire
import XCTest
@testable import HappyCore

final class CloudPushStatusTests: XCTestCase {
    private let route = "PUT /v0/cloud/push/status"

    func testPayloadKeepsEachAuthorizationAndOnlyTheRegistrationUUID() {
        let id = UUID()
        for state: PushPermission.SystemStatus in [.notDetermined, .authorized, .provisional, .ephemeral, .denied, .unknown] {
            for sensitive: CloudPushStatus.TimeSensitive in [.enabled, .disabled, .unsupported, .unknown] {
                let status = CloudPushStatus(authorization: state, timeSensitive: sensitive)
                XCTAssertEqual(status.payload(registrationId: id.uuidString), .object([
                    "platform": .string("ios"), "authorization": .string(state.rawValue), "timeSensitive": .string(sensitive.rawValue),
                    "registrationId": .string(id.uuidString.lowercased()),
                ]))
                XCTAssertNil(status.payload(registrationId: "invalid")["registrationId"])
            }
        }
    }

    private actor Settings {
        var current = CloudPushStatus(authorization: .notDetermined, timeSensitive: .unsupported)
        func set(_ auth: PushPermission.SystemStatus, _ sensitive: CloudPushStatus.TimeSensitive) {
            current = .init(authorization: auth, timeSensitive: sensitive)
        }
    }

    private func makePush(_ settings: Settings, ids: CloudPushIDs) -> CloudPush {
        var source = CloudPushTests.source(relay: .init(CloudPushTests.token), permission: .init(.denied))
        source.ids = ids
        source.status = { await settings.current }
        source.permission = { PushPermission(system: await settings.current.authorization) }
        source.requestPermission = { XCTFail("no prompt"); return PushPermission(system: .denied) }
        return CloudPush(source: source)
    }

    func testReturnFromSettingsAndSwitchAccounts() async throws {
        let ids = CloudPushIDs(store: InMemoryKeyValueStore())
        let settings = Settings()
        let push = makePush(settings, ids: ids)
        let one = ProvidersServer(), two = ProvidersServer()
        let first = AgentClient(transport: one, token: "one"), second = AgentClient(transport: two, token: "two")
        let registration = "PUT /v0/cloud/push/registrations/\(ids.registration(for: "a"))"
        await one.answer(registration, 200, CloudPushTests.registration)
        await one.answer(route, 200, #"{"reportedAt":1900000000000}"#)
        func activate(_ id: String, _ client: AgentClient) async throws {
            _ = try await push.register(connection: id, client: client, ask: false, cloud: true)
            await push.waitForStatus(id)
        }
        try await activate("a", first)
        await settings.set(.authorized, .enabled)
        try await activate("a", first)
        await settings.set(.authorized, .disabled)
        try await activate("a", first)
        await settings.set(.denied, .disabled)
        try await activate("b", second)
        try await activate("a", first)
        let routes = await one.routes, bodies = await one.bodies
        XCTAssertEqual(routes, [route, registration, route, route, route])
        XCTAssertEqual(bodies[0], ["platform": "ios", "authorization": "notDetermined", "timeSensitive": "unsupported"])
        XCTAssertEqual(bodies[2]["registrationId"], ids.registration(for: "a"))
        XCTAssertEqual(bodies[2]["timeSensitive"], "enabled")
        XCTAssertEqual(bodies[3]["timeSensitive"], "disabled")
        XCTAssertEqual(bodies[4], ["platform": "ios", "authorization": "denied", "timeSensitive": "disabled"])
        let other = await two.bodies
        XCTAssertEqual(other, [bodies[4]])
    }

    func testOldServerUpgradesThenConflictsRenewAndRetryOnlyOnce() async throws {
        let ids = CloudPushIDs(store: InMemoryKeyValueStore())
        let settings = Settings()
        await settings.set(.authorized, .enabled)
        let push = makePush(settings, ids: ids)
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "test")
        let registration = "PUT /v0/cloud/push/registrations/\(ids.registration(for: "a"))"
        ids.registered("a", version: "old")
        await server.answer(registration, 200, CloudPushTests.registration)
        // Status 404 until the server upgrades.
        _ = try await push.register(connection: "a", client: client, ask: false, cloud: true)
        await push.waitForStatus("a")
        await server.answer(route, 409, "{}")
        let outcome = try await push.register(connection: "a", client: client, ask: false, cloud: true)
        XCTAssertEqual(outcome, .current)
        await push.waitForStatus("a")
        let routes = await server.routes
        XCTAssertEqual(routes, [registration, route, route, registration, route])
        await server.answer(route, 200, "{}")
        _ = try await push.register(connection: "a", client: client, ask: false, cloud: true)
        await push.waitForStatus("a")
        let final = await server.routes
        XCTAssertEqual(final, routes + [route])
    }
}
