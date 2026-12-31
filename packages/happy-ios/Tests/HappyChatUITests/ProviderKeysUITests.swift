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

    private func ask(_ path: String, _ body: [String: Any]? = nil) async throws -> Data {
        var request = URLRequest(url: try XCTUnwrap(URL(string: "http://127.0.0.1:\(port)\(path)")))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpMethod = "POST"
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.connectionProxyDictionary = [:]
        let (data, response) = try await URLSession(configuration: configuration).data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200, path)
        return data
    }

    /// What the server says of Gemini, the Gemini keys it has, and what a removal answers.
    private func set(gemini: Any = true, saved: [String] = [], removal: String = "ok") async throws {
        _ = try await ask("/state", ["gemini": gemini, "saved": saved, "removal": removal])
    }

    /// Everything the server was sent, without the keys.
    private func captured() async throws -> [[String: Any]] {
        let data = try await ask("/captured")
        let attachment = XCTAttachment(string: String(decoding: data, as: UTF8.self))
        attachment.name = "captured-requests"
        attachment.lifetime = .keepAlways
        add(attachment)
        return try XCTUnwrap((JSONSerialization.jsonObject(with: data) as? [String: Any])?["captured"] as? [[String: Any]])
    }

    func testEachVendorsKeyIsSentAsItsOwn() async throws {
        try await set()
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

    /// Gemini in the chooser only while the server says it is on; the rest always.
    func testTheChooserFollowsTheServersSwitch() async throws {
        for (name, gemini) in [("on", true), ("off", false), ("missing", "missing"), ("none", "none")] as [(String, Any)] {
            try await set(gemini: gemini)
            openInference()
            tap(element("settings:providers-add"), "Add a provider", until: element("settings:provider-family-custom"))
            for family in ["chatgpt", "claude", "grok", "custom"] {
                XCTAssertTrue(element("settings:provider-family-\(family)").exists, "\(name): no \(family)")
            }
            XCTAssertEqual(element("settings:provider-family-gemini").exists, name == "on", name)
            keep("switch-\(name)")
            app.terminate()
        }
    }

    /// Off with keys saved: listed, kept on Cancel and on a refusal, and
    /// each removed once confirmed, by its connection's ID and its own.
    func testASavedKeyIsRemovedWhileGeminiIsOff() async throws {
        let mine = element("settings:cloud-account-mine"), team = element("settings:cloud-account-default")
        let removeMine = element("settings:cloud-remove-private/mine"), removeTeam = element("settings:cloud-remove-gemini/default")
        let confirm = app.alerts.buttons["Remove key"]
        let before = try await captured().count
        try await set(gemini: false, saved: ["gemini", "private"], removal: "refused")
        openInference()
        XCTAssertTrue(mine.waitForExistence(timeout: 20) && team.exists, "a saved key isn't listed")
        keep("saved-off")
        tap(removeMine, "Remove", until: confirm)
        keep("remove-confirm")
        app.alerts.buttons["Cancel"].tap()
        XCTAssertTrue(confirm.waitForNonExistence(timeout: 10))
        let cancelled = try await captured().count
        XCTAssertEqual(cancelled, before, "Cancel sent something")
        XCTAssertTrue(mine.exists)

        tap(removeMine, "Remove", until: confirm)
        confirm.tap()
        let refused = app.alerts["Couldn’t remove the key"]
        XCTAssertTrue(refused.waitForExistence(timeout: 20), "the refusal went unsaid")
        XCTAssertTrue(refused.staticTexts["The server could not remove it."].exists)
        keep("remove-refused")
        refused.buttons.firstMatch.tap()
        XCTAssertTrue(refused.waitForNonExistence(timeout: 10))
        XCTAssertTrue(mine.exists && team.exists, "a key the server kept left the list")

        try await set(gemini: false, saved: ["gemini", "private"])
        tap(removeMine, "Remove", until: confirm)
        confirm.tap()
        XCTAssertTrue(mine.waitForNonExistence(timeout: 20), "the removed key is still listed")
        XCTAssertTrue(team.exists)
        keep("removed-mine")
        // The server's, which someone else removed a moment earlier.
        try await set(gemini: false, saved: ["gemini"], removal: "gone")
        tap(removeTeam, "Remove", until: confirm)
        confirm.tap()
        XCTAssertTrue(team.waitForNonExistence(timeout: 20), "a key that is gone is still listed")
        XCTAssertEqual(app.alerts.count, 0)
        // And one it removes itself.
        try await set(gemini: false, saved: ["gemini"])
        app.terminate()
        openInference()
        tap(removeTeam, "Remove", until: confirm)
        confirm.tap()
        XCTAssertTrue(team.waitForNonExistence(timeout: 20), "the removed key is still listed")
        keep("removed-all")
        let sent = try await captured().dropFirst(before)
        let ownKey = "DELETE /v0/cloud/providers/private/credentials/mine", serverKey = "DELETE /v0/cloud/providers/gemini/credentials/default"
        XCTAssertEqual(sent.map { "\($0["method"] ?? "") \($0["path"] ?? "")" }, [ownKey, ownKey, serverKey, serverKey])
    }

    /// The chooser and Gemini's key prompt, for review: light, dark and German.
    func testTheChooserAndGeminisPromptForReview() async throws {
        try await set()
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
