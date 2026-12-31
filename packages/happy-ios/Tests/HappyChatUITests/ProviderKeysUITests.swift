import UIKit
import XCTest

/// Settings › Inference on a Happy Cloud server, end to end over HTTP
/// against scripts/provider-keys-mock: each vendor's key added from the
/// chooser, and what the app really sent for it. Runs only through
/// `scripts/run-mock-test.sh provider-keys-mock`; the key is a made-up one.
@MainActor
final class ProviderKeysUITests: XCTestCase {
    private let app = XCUIApplication()
    private var port = "", token = "", key = ""

    override func setUp() async throws {
        continueAfterFailure = false
        _ = skipsQuiescence
        let environment = ProcessInfo.processInfo.environment
        guard let key = environment["PROVIDER_KEY"], let port = environment["AGENT_PORT"], let token = environment["AGENT_TOKEN"] else {
            throw XCTSkip("no provider keys mock")
        }
        (self.key, self.port, self.token) = (key, port, token)
    }

    private func element(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    private func tap(_ element: XCUIElement, _ what: String) {
        XCTAssertTrue(element.waitForExistence(timeout: 20), "no \(what)\n\(app.debugDescription)")
        element.tap()
    }

    /// Taps until `next` shows: a tap while a list still scrolls or a sheet
    /// still opens can go nowhere.
    private func tap(_ element: XCUIElement, _ what: String, until next: XCUIElement) {
        XCTAssertTrue(element.waitForExistence(timeout: 20), "no \(what)\n\(app.debugDescription)")
        for _ in 0..<5 {
            if element.exists, element.isHittable { element.tap() }
            if next.waitForExistence(timeout: 4) { return }
        }
        XCTFail("\(what) opened nothing\n\(app.debugDescription)")
    }

    @discardableResult
    private func keep(_ name: String) -> UIImage {
        RunLoop.current.run(until: Date().addingTimeInterval(1))
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        return screenshot.image
    }

    /// The picture's mean brightness, 0 black to 1 white.
    private func brightness(_ image: UIImage) throws -> Double {
        var pixel: [UInt8] = [0]
        let context = try XCTUnwrap(CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 1,
                                              space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue))
        context.interpolationQuality = .high
        context.draw(try XCTUnwrap(image.cgImage), in: CGRect(x: 0, y: 0, width: 1, height: 1))
        return Double(try XCTUnwrap(context.data).load(as: UInt8.self)) / 255
    }

    /// The app from its home to Inference, by its own buttons.
    private func openInference(language: String = "en", dark: Bool = false) {
        app.launchArguments = ["-screen", "live", "-api", "http://127.0.0.1:\(port)", "-token", token, "-user", "steve", "-name", "Acme",
                               "-AppleLanguages", "(\(language))"] + (dark ? ["-dark"] : [])
        app.launch()
        // Settings is the drawer's foot, whatever language names it.
        tap(app.buttons["drawer-menu"].firstMatch, "drawer on the home")
        let rows = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row:space:'"))
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 20), "no rows in the drawer")
        rows.allElementsBoundByIndex.max { $0.frame.minY < $1.frame.minY }?.tap()
        let row = element("settings:providers")
        XCTAssertTrue(row.waitForExistence(timeout: 20), "no Inference in Settings")
        for _ in 0..<5 where !row.isHittable { app.swipeUp() }
        tap(row, "Inference in Settings", until: element("settings:providers-add"))
    }

    /// Everything the server was sent, without the keys.
    private func captured() async throws -> [[String: Any]] {
        var request = URLRequest(url: try XCTUnwrap(URL(string: "http://127.0.0.1:\(port)/captured")))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let configuration = URLSessionConfiguration.ephemeral
        configuration.connectionProxyDictionary = [:]
        let (data, _) = try await URLSession(configuration: configuration).data(for: request)
        let attachment = XCTAttachment(string: String(decoding: data, as: UTF8.self))
        attachment.name = "captured-requests"
        attachment.lifetime = .keepAlways
        add(attachment)
        return try XCTUnwrap((JSONSerialization.jsonObject(with: data) as? [String: Any])?["captured"] as? [[String: Any]])
    }

    func testEachVendorsKeyIsSentAsItsOwn() async throws {
        openInference()
        let before = try await captured().count
        let steps: [(family: String, vendor: String, place: String, container: String)] = [
            ("gemini", "gemini", "My account", "private"), ("gemini", "gemini", "Server", "gemini"),
            ("chatgpt", "openai", "Server", "openai"), ("claude", "anthropic", "Server", "anthropic"), ("grok", "grok", "Server", "grok"),
        ]
        for step in steps {
            tap(element("settings:providers-add"), "Add a provider")
            tap(element("settings:provider-family-\(step.family)"), "\(step.family) in the chooser")
            let field = app.secureTextFields[step.family == "chatgpt" ? "provider-sheet-key" : "provider-secret"]
            tap(app.buttons[step.place].firstMatch, "\(step.place) to save to", until: field)
            if step.family == "chatgpt" {
                // ChatGPT's own sheet, on its API key.
                tap(field, "key field")
                field.typeText(key)
                tap(app.buttons["provider-sheet-submit"], "Add key")
                XCTAssertTrue(element("provider-sheet-connected").waitForExistence(timeout: 20), "not connected")
                tap(app.buttons["provider-sheet-close"], "close")
            } else {
                tap(field, "key field")
                field.typeText(key)
                tap(app.alerts.buttons["Connect"], "Connect")
                let done = app.alerts["API key added"]
                XCTAssertTrue(done.waitForExistence(timeout: 20), "the key wasn't added")
                done.buttons.firstMatch.tap()
            }
        }
        let sent = try await captured().dropFirst(before)
        XCTAssertEqual(sent.compactMap { $0["path"] as? String }, steps.map { "/v0/cloud/providers/\($0.container)/credentials" })
        XCTAssertEqual(sent.compactMap { $0["body"] as? [String: String] }, steps.map { ["vendor": $0.vendor, "kind": "api_key"] })
        XCTAssertEqual(sent.compactMap { $0["secretIsTheTestKey"] as? Bool }, steps.map { _ in true })
    }

    /// The chooser and Gemini's key prompt, for review: light, dark and German.
    func testTheChooserAndGeminisPromptForReview() throws {
        for (name, language, dark, mine) in [("light", "en", false, "My account"), ("dark", "en", true, "My account"), ("de", "de", false, "Mein Konto")] {
            openInference(language: language, dark: dark)
            tap(element("settings:providers-add"), "Add a provider")
            let gemini = element("settings:provider-family-gemini")
            XCTAssertTrue(gemini.waitForExistence(timeout: 20), "no Gemini in the chooser")
            let shown = try brightness(keep("chooser-\(name)"))
            XCTAssertEqual(shown < 0.4, dark, "\(name) is drawn at brightness \(shown)")
            gemini.tap()
            tap(app.buttons[mine].firstMatch, "\(mine) to save to", until: app.secureTextFields["provider-secret"])
            keep("key-\(name)")
            app.terminate()
        }
    }
}
