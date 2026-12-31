#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// A server with one provider of the team's own, `river-ai`.
private actor OneCustomProvider: AgentTransport {
    private(set) var puts: [String] = []

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func answer(_ status: Int, _ text: String) -> HTTP1Response { .init(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        switch (method, path) {
        case ("POST", "/v0/providers/models"): return answer(200, #"{"ok":true,"models":[]}"#)
        case ("GET", "/v0/providers/river-ai"): return answer(200, #"{"provider":{"name":"River AI"}}"#)
        case ("PUT", _):
            puts.append(path)
            return answer(200, "{}")
        default: return answer(404, #"{"error":"Not found.","code":"not_found"}"#)
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

@MainActor
final class HostedCustomProviderNameTests: XCTestCase {
    /// The form says the name is taken under it, sends nothing and keeps
    /// what was typed; with another name it is added.
    func testATakenNameIsSaidUnderItAndNothingIsReplaced() async throws {
        let server = OneCustomProvider()
        var added = 0
        let form = ProviderFlows.customForm(client: AgentClient(transport: server, token: "t"), added: { added += 1 })
        let navigation = UINavigationController(rootViewController: UIViewController())
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in
            window.isHidden = true
            hostWindow?.makeKey()
        }
        navigation.pushViewController(form, animated: false)
        window.layoutIfNeeded()

        // Another name for the same ID.
        let typed = ["name": "river-ai!", "baseUrl": "https://other.example.com/v1", "apiKey": "test-key", "model": "m-1"]
        for (key, text) in typed { try fill(form, key, text) }
        form.connect()
        try await until { form.shownRow("field-name")?.subtitle != nil }
        XCTAssertEqual(form.shownRow("field-name")?.subtitle, "A provider already uses this name or one too similar. Choose another name.")
        XCTAssertTrue(navigation.topViewController === form)
        for (key, text) in typed { XCTAssertEqual(try field(form, key).text, text, key) }
        var puts = await server.puts
        XCTAssertEqual(puts, [])
        XCTAssertEqual(added, 0)
        capture(window, "custom-provider-name-taken")

        try fill(form, "name", "Lake AI")
        XCTAssertNil(form.shownRow("field-name")?.subtitle, "typed into again, the refusal goes")
        form.connect()
        try await until { added == 1 }
        puts = await server.puts
        XCTAssertEqual(puts, ["/v0/providers/lake-ai"])
    }

    private func field(_ form: UIViewController, _ key: String) throws -> UITextField {
        func find(_ view: UIView) -> UITextField? {
            if let field = view as? UITextField, field.accessibilityIdentifier == "form-field-\(key)" { return field }
            return view.subviews.lazy.compactMap(find).first
        }
        return try XCTUnwrap(find(form.view), "no \(key) field")
    }

    private func fill(_ form: UIViewController, _ key: String, _ text: String) throws {
        let field = try field(form, key)
        field.text = text
        field.sendActions(for: .editingChanged)
    }

    private func until(_ done: () -> Bool) async throws {
        let deadline = Date().addingTimeInterval(5)
        while !done(), Date() < deadline { try await Task.sleep(for: .milliseconds(25)) }
        XCTAssertTrue(done(), "timed out")
    }

    private func capture(_ window: UIWindow, _ name: String) {
        window.layoutIfNeeded()
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] {
            try? image.pngData()?.write(to: URL(fileURLWithPath: "\(dir)/ios-\(name).png"))
        }
    }
}
#endif
