#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit

/// A Happy Cloud server that reads a team endpoint's models as
/// happy-cluster's `POST /v0/providers/models` does: River AI's real list
/// (no windows), or with `refused` the endpoint turning the key away.
/// Nothing is saved.
private actor CustomProviderServer: AgentTransport {
    let refused: Bool

    init(refused: Bool) { self.refused = refused }

    static let river = ["GLM-5.3", "Qwen/Qwen3.5-9B", "Qwen/Qwen3.8-27B-FP8", "deepseek-ai/DeepSeek-V4.1-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017",
                        "moonshotai/Kimi-K3", "moonshotai/Kimi-K3.1-Pro", "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4", "zai-org/GLM-5.3-Flash"]

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        guard method == "POST", path == "/v0/providers/models" else { return HTTP1Response(status: 404, body: Data(#"{"error":"Not found.","code":"not_found"}"#.utf8)) }
        try? await Task.sleep(for: .milliseconds(600))
        let value: JSONValue = refused
            ? .object(["ok": .bool(false), "error": .object(["kind": .string("unauthorized"), "message": .string("The endpoint refused the API key (HTTP 401). Check the key and try again.")])])
            : .object(["ok": .bool(true), "models": .array(Self.river.map { .object(["id": .string($0)]) })])
        return HTTP1Response(status: 200, body: try JSONEncoder().encode(value))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

/// Settings › Inference's custom provider form (`-screen customProvider`),
/// filled in as River AI's owner would: its name, address and key, then
/// the endpoint's models read and `moonshotai/Kimi-K3.1-Pro` picked.
/// `-refused` has the endpoint turn the key away; `-empty` leaves the form
/// as it opens; `-bottom` scrolls to the list's end.
@MainActor
final class CustomProviderHarness {
    init(window: HarnessWindow, arguments: [String]) {
        if arguments.contains("-dark") { window.overrideUserInterfaceStyle = .dark }
        let client = AgentClient(transport: CustomProviderServer(refused: arguments.contains("-refused")), token: "harness")
        let form = ProviderFlows.customForm(client: client, added: {})
        let navigation = UINavigationController(rootViewController: UIViewController())
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        window.rootViewController = navigation
        navigation.pushViewController(form, animated: false)
        window.layoutIfNeeded()
        guard !arguments.contains("-empty") else { return }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(1))
            @MainActor func fill(_ key: String, _ text: String) {
                guard let field = Self.field(in: form.view, id: "form-field-\(key)") else { return }
                field.text = text
                field.sendActions(for: .editingChanged)
            }
            fill("name", "River AI")
            fill("baseUrl", "https://api.river.ai/v1")
            fill("apiKey", "rk-live-0000000000000000")
            form.view.endEditing(true)
            form.readChoices()
            try? await Task.sleep(for: .seconds(1.5))
            if !arguments.contains("-refused") { form.tapRow("choice-moonshotai/Kimi-K3.1-Pro") }
            // `-bottom`: down to the list's end, the pick checked.
            if arguments.contains("-bottom") {
                form.view.layoutIfNeeded()
                let scroll = form.scroll
                scroll.setContentOffset(CGPoint(x: 0, y: max(-scroll.adjustedContentInset.top, scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom)), animated: false)
            }
            print("CUSTOM-PROVIDER ready")
        }
    }

    private static func field(in view: UIView, id: String) -> UITextField? {
        if let field = view as? UITextField, field.accessibilityIdentifier == id { return field }
        for child in view.subviews { if let found = field(in: child, id: id) { return found } }
        return nil
    }
}
#endif
