import XCTest
import UIKit

/// A hand on the phone for an agent watching a real run: it reads one
/// command at a time from `TEST_RUNNER_DRIVER_DIR` (`cmd-<n>.json`),
/// does it to the app or SpringBoard, and answers in `out-<n>.json`.
/// It is for recording flows end to end against a live server, where no
/// script can know in advance what the server says next. Runs only with
/// `TEST_RUNNER_DRIVER_DIR` set; `{"op":"quit"}` ends it.
///
/// Commands (`op`): `launch` (`args`), `tap` (`id`, `label` or `text`,
/// `index`; or `x`/`y` in points), `type` (`text`, into the focused field),
/// `typeInto` (`id`/`label`, `text`), `paste` (`text` onto the pasteboard),
/// `swipe` (`dir`), `wait` (`id`/`label`/`text`, `timeout`), `tree`,
/// `alert` (`label`: a SpringBoard alert's button), `sleep` (`seconds`).
@MainActor
final class RemoteDriverUITests: XCTestCase {
    private let app = XCUIApplication()
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    func testDrive() throws {
        guard let dir = ProcessInfo.processInfo.environment["DRIVER_DIR"] else {
            throw XCTSkip("set TEST_RUNNER_DRIVER_DIR")
        }
        continueAfterFailure = true
        executionTimeAllowance = 6 * 60 * 60
        var n = 1
        while true {
            let command = URL(fileURLWithPath: "\(dir)/cmd-\(n).json")
            guard let data = try? Data(contentsOf: command),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                Thread.sleep(forTimeInterval: 0.1)
                continue
            }
            let op = json["op"] as? String ?? ""
            if op == "quit" {
                write(["ok": true], to: "\(dir)/out-\(n).json")
                return
            }
            var answer: [String: Any]
            answer = perform(op, json)
            write(answer, to: "\(dir)/out-\(n).json")
            n += 1
        }
    }

    private func write(_ answer: [String: Any], to path: String) {
        let data = (try? JSONSerialization.data(withJSONObject: answer, options: [.prettyPrinted])) ?? Data()
        let temp = path + ".part"
        FileManager.default.createFile(atPath: temp, contents: data)
        _ = try? FileManager.default.replaceItemAt(URL(fileURLWithPath: path), withItemAt: URL(fileURLWithPath: temp))
        if !FileManager.default.fileExists(atPath: path) { try? FileManager.default.moveItem(atPath: temp, toPath: path) }
    }

    private func target(_ json: [String: Any], in root: XCUIApplication) -> XCUIElement? {
        let index = json["index"] as? Int ?? 0
        if let id = json["id"] as? String {
            return root.descendants(matching: .any).matching(identifier: id).element(boundBy: index)
        }
        if let label = json["label"] as? String {
            let query = root.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label))
            return query.element(boundBy: index)
        }
        if let text = json["text"] as? String {
            let query = root.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@ OR value CONTAINS[c] %@", text, text))
            return query.element(boundBy: index)
        }
        return nil
    }

    private func perform(_ op: String, _ json: [String: Any]) -> [String: Any] {
        let root = (json["springboard"] as? Bool ?? false) ? springboard : app
        switch op {
        case "launch":
            app.launchArguments = json["args"] as? [String] ?? []
            app.launch()
            return ["ok": true]
        case "activate":
            app.activate()
            return ["ok": true]
        case "tap":
            if let x = json["x"] as? Double, let y = json["y"] as? Double {
                root.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y)).tap()
                return ["ok": true]
            }
            guard let element = target(json, in: root) else { return ["ok": false, "error": "no target"] }
            guard element.waitForExistence(timeout: json["timeout"] as? Double ?? 5) else { return ["ok": false, "error": "not found"] }
            let frame = element.frame
            element.tap()
            return ["ok": true, "frame": [frame.minX, frame.minY, frame.width, frame.height], "enabled": element.isEnabled]
        case "type":
            app.typeText(json["text"] as? String ?? "")
            return ["ok": true]
        case "typeInto":
            guard let element = target(json, in: root), element.waitForExistence(timeout: 5) else { return ["ok": false, "error": "not found"] }
            element.tap()
            element.typeText(json["text"] as? String ?? "")
            return ["ok": true]
        case "paste":
            UIPasteboard.general.string = json["text"] as? String ?? ""
            return ["ok": true]
        case "swipe":
            let element = target(json, in: root) ?? root
            switch json["dir"] as? String ?? "up" {
            case "down": element.swipeDown()
            case "left": element.swipeLeft()
            case "right": element.swipeRight()
            default: element.swipeUp()
            }
            return ["ok": true]
        case "wait":
            guard let element = target(json, in: root) else { return ["ok": false, "error": "no target"] }
            let found = element.waitForExistence(timeout: json["timeout"] as? Double ?? 10)
            return ["ok": found, "enabled": found ? element.isEnabled : false]
        case "exists":
            guard let element = target(json, in: root) else { return ["ok": false, "error": "no target"] }
            return ["ok": element.exists, "enabled": element.exists ? element.isEnabled : false,
                    "hittable": element.exists ? element.isHittable : false]
        case "tree":
            return ["ok": true, "tree": root.debugDescription]
        case "alert":
            let button = springboard.alerts.buttons[json["label"] as? String ?? "Allow"]
            guard button.waitForExistence(timeout: json["timeout"] as? Double ?? 5) else { return ["ok": false, "error": "no alert"] }
            button.tap()
            return ["ok": true]
        case "sleep":
            Thread.sleep(forTimeInterval: json["seconds"] as? Double ?? 1)
            return ["ok": true]
        default:
            return ["ok": false, "error": "unknown op \(op)"]
        }
    }
}
