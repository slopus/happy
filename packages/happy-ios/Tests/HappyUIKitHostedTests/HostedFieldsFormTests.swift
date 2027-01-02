#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// A team endpoint whose models are read, and which is refused once when saved.
private actor EndpointServer: AgentTransport {
    private(set) var reads: [JSONValue] = []
    private(set) var saves: [JSONValue] = []

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        let sent = body.flatMap { try? JSONValue.decode($0) } ?? .null
        if (method, path) == ("POST", "/v0/providers/models") {
            reads.append(sent)
            return .init(status: 200, body: Data(#"{"ok":true,"models":[{"id":"glm-5"},{"id":"kimi-k3","contextWindow":200000}]}"#.utf8))
        }
        if method == "PUT", path.hasPrefix("/v0/providers/") {
            saves.append(sent)
            return saves.count == 1 ? .init(status: 502, body: Data(#"{"error":"The endpoint didn’t answer.","code":"provider_unavailable"}"#.utf8)) : .init(status: 200, body: Data("{}".utf8))
        }
        return .init(status: 404, body: Data("{}".utf8))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

/// The shared form (`FieldsFormViewController`) where every field is typed.
@MainActor
final class HostedFieldsFormTests: XCTestCase {
    private struct Refused: FieldsRefusal { var fields: [String: String] }

    func testTheCustomProviderFormReadsModelsAndSendsWhatIsPicked() async throws {
        let server = EndpointServer()
        var added = 0
        let form = ProviderFlows.customForm(client: AgentClient(transport: server, token: "t"), added: { added += 1 })
        let navigation = try await host(form)
        try await until("the first field has the keyboard") { self.input("name", form)?.isFirstResponder == true }
        XCTAssertEqual(["name", "baseUrl", "apiKey", "model"].map { input($0, form)?.isHidden }, [false, false, false, false])
        XCTAssertEqual(["name", "baseUrl", "apiKey", "model"].map { input($0, form)?.returnKeyType }, [.next, .next, .next, .done])
        XCTAssertEqual(input("apiKey", form)?.isSecureTextEntry, true)

        type("River", "name", form)
        for (from, to) in [("name", "baseUrl"), ("baseUrl", "apiKey")] {
            _ = form.textFieldShouldReturn(try XCTUnwrap(input(from, form)))
            XCTAssertEqual(input(to, form)?.isFirstResponder, true, "Next from \(from)")
            type(to == "apiKey" ? "rk-1" : "https://api.river.ai/v1", to, form)
        }
        XCTAssertEqual(form.navigationItem.rightBarButtonItem?.isEnabled, false, "a model is needed")
        // The key's editing ending reads the models by itself.
        _ = form.textFieldShouldReturn(try XCTUnwrap(input("apiKey", form)))
        try await until("the models") { form.shownRow("choice-kimi-k3") != nil }
        form.tapRow("choice-kimi-k3")
        XCTAssertEqual(form.picked, ["kimi-k3"])
        XCTAssertEqual(form.navigationItem.rightBarButtonItem?.isEnabled, true, "a pick is enough")

        form.connect()
        try await until("the failure is said") { form.presentedViewController is UIAlertController }
        XCTAssertEqual((form.presentedViewController as? UIAlertController)?.message, "The endpoint didn’t answer.")
        await withCheckedContinuation { done in form.dismiss(animated: false) { done.resume() } }
        XCTAssertEqual(["name", "baseUrl", "apiKey"].map { input($0, form)?.text }, ["River", "https://api.river.ai/v1", "rk-1"])
        XCTAssertEqual(form.picked, ["kimi-k3"])
        XCTAssertEqual(added, 0)

        form.connect()
        try await until("saved, and gone back") { added == 1 && navigation.topViewController !== form }
        let (saves, reads) = (await server.saves, await server.reads)
        XCTAssertEqual(saves.count, 2)
        XCTAssertEqual(saves.first, saves.last, "the same again")
        XCTAssertEqual(saves.last, CustomProvider(name: "River", baseUrl: "https://api.river.ai/v1", models: [EndpointModel(id: "kimi-k3", contextWindow: 200_000)], apiKey: "rk-1").body)
        XCTAssertEqual(reads.count, 1, "an unchanged key isn't read with again")
    }

    func testARefusedFieldIsSaidUnderItAndTypedAgain() async throws {
        var sent: [[String: String]] = []
        let form = FieldsFormViewController(title: "Sentry", fields: [.init(key: "org", label: "Organization"), .init(key: "token", label: "Token", secret: true)],
                                            action: "Connect", failure: "Failed", words: { "\($0)" }) { values in
            sent.append(values)
            throw Refused(fields: ["token": "Not accepted."])
        }
        _ = try await host(form)
        type(" acme ", "org", form)
        type("bad", "token", form)
        form.connect()
        try await until("refused") { form.shownRow("field-token")?.subtitle == "Not accepted." }
        XCTAssertEqual(sent, [["org": "acme", "token": "bad"]])
        XCTAssertEqual(input("org", form)?.text, " acme ")
        XCTAssertEqual(input("token", form)?.text, "", "a refused secret is typed again")
        XCTAssertEqual(input("token", form)?.isFirstResponder, true)
        XCTAssertEqual(form.navigationItem.rightBarButtonItem?.isEnabled, false)
        type("good", "token", form)
        XCTAssertNil(form.shownRow("field-token")?.subtitle, "typed into again, its refusal goes")
        XCTAssertEqual(form.navigationItem.rightBarButtonItem?.isEnabled, true)
    }

    // MARK: Helpers

    private func input(_ key: String, _ form: FieldsFormViewController) -> UITextField? {
        form.scroll.subviews.compactMap { $0 as? UITextField }.first { $0.accessibilityIdentifier == "form-field-\(key)" }
    }

    private func type(_ text: String, _ key: String, _ form: FieldsFormViewController) {
        input(key, form)?.text = text
        input(key, form)?.sendActions(for: .editingChanged)
    }

    private func host(_ form: FieldsFormViewController) async throws -> UINavigationController {
        let navigation = UINavigationController(rootViewController: UIViewController())
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in
            window.isHidden = true
            previous?.makeKey()
        }
        navigation.pushViewController(form, animated: false)
        window.layoutIfNeeded()
        return navigation
    }

    private func until(_ what: String, seconds: Int = 10, _ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(seconds)
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(30)) }
        XCTAssertTrue(condition(), what, file: file, line: line)
    }
}
#endif
