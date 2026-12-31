import XCTest

/// Every onboarding surface, for review, only where `HAPPY_SHOTS_DIR` is set
/// (`TEST_RUNNER_HAPPY_SHOTS_DIR`): the simulator's own picture of each and
/// the frames it drew (`<surface>-<device>-<look>.png` and `.tsv`), and with
/// `testMotion` a line for each display frame of what moves. The harness
/// plays them all (Harness/OnboardingGalleryHarness.swift).
/// `HAPPY_SHOTS_NAME` names the device, `HAPPY_SHOTS_ONLY` keeps the
/// surfaces whose names hold one of its words (comma separated),
/// `HAPPY_SHOTS_LOOKS` the looks (`light,dark,large`).
final class OnboardingGalleryUITests: XCTestCase {
    private struct Shot {
        var name: String
        var arguments: [String]
        var wait: Double = 2.5
        /// The control tapped once it shows, before the picture.
        var tap: String?
        /// Scrolled all the way down before the picture.
        var end = false
        var looks = ["light", "dark"]
    }

    private static func chat(_ scene: String, wait: Double = 2.5, looks: [String] = ["light", "dark"]) -> Shot {
        Shot(name: "chat-" + scene, arguments: ["-screen", "onboardingChat", "-scene", scene], wait: wait, looks: looks)
    }
    private static func cloud(_ screen: String, _ name: String? = nil, wait: Double = 3, tap: String? = nil, _ extra: [String] = []) -> Shot {
        Shot(name: "step-" + (name ?? screen), arguments: ["-screen", "cloud", "-cloudScreen", screen] + extra, wait: wait, tap: tap)
    }
    private static func gate(_ name: String, _ gates: String, _ extra: [String] = []) -> Shot {
        Shot(name: "step-" + name, arguments: ["-screen", "cluster", "-gates", gates] + extra, wait: 4)
    }

    private static let all: [Shot] = {
        let large = ["light", "dark", "large"]
        var shots = [
            chat("working", looks: large), chat("text", looks: large), chat("keyboard", wait: 5, looks: large), chat("typed-long", wait: 5), chat("options", looks: large),
            chat("options-long", looks: large), chat("options-many", looks: large), chat("options-images", looks: large), chat("options-text"), chat("theme", looks: large),
            chat("attachments", looks: large), chat("run"), chat("complete", looks: large), chat("tall", wait: 7), chat("returning", looks: large),
            chat("unreadable", wait: 4), chat("reconnecting", wait: 12),
        ]
        for step in ["computer", "inference", "github", "gitlab", "plugins", "teammates", "profile", "mobileApp", "notifications", "card", "credit", "other"] {
            shots.append(chat("card-" + step, looks: ["teammates", "inference", "computer"].contains(step) ? large : ["light", "dark"]))
        }
        shots.append(chat("card-inference-found", looks: large))
        for state in ["working", "waiting", "done", "skipped", "continued"] {
            shots.append(chat("card-teammates-" + state))
            shots.append(chat("card-computer-" + state))
        }
        shots += [
            cloud("start"), cloud("connect"), cloud("welcome"), cloud("test"), cloud("email"), cloud("code"), cloud("waitlist"), cloud("waitlistTyped"), cloud("waitlistKeyboard", wait: 4),
            cloud("waitlistJoined", wait: 4), cloud("servers"), cloud("serversKinds"), cloud("serversMany"), cloud("create"), cloud("connecting"), cloud("profile"), cloud("invite"), cloud("setupWait"),
            gate("ai", "profile:done,inference"), gate("ai-required", "profile:done,inference:required"), gate("tools", "profile:done,plugins", ["-fresh"]), gate("teammates", "profile:done,teammates"),
            gate("notifications", "profile:done,notifications:required"), gate("card", "profile:done,paymentMethod"), gate("card-plain", "profile:done,paymentMethod", ["-nopromotion"]),
            gate("credit", "profile:done,payment"), gate("profile-required", "profile:required"), gate("chief", "profile:done"),
        ]
        for stage in ["connecting", "asking", "pairing", "failed", "expired"] {
            shots.append(Shot(name: "step-pairing-" + stage, arguments: ["-screen", "pairing", "-pairingStage", stage]))
        }
        for step in ["migration", "migration-direct", "scanner"] {
            shots.append(Shot(name: "step-" + step, arguments: ["-screen", "onboardingChat", "-scene", step]))
        }
        for index in shots.indices where shots[index].name.hasPrefix("step-") { shots[index].looks = large }
        // Lists at the end of their scroll, over their buttons.
        for (name, gates) in [("credit", "profile:done,payment"), ("card", "profile:done,paymentMethod"), ("ai", "profile:done,inference")] {
            shots.append(Shot(name: "end-" + name, arguments: ["-screen", "cluster", "-gates", gates], wait: 4, end: true, looks: large))
        }
        shots.append(Shot(name: "end-serversMany", arguments: ["-screen", "cloud", "-cloudScreen", "serversMany"], wait: 3, end: true, looks: large))
        // Heroes in a window under 600 tall, their art the smaller size.
        let short = ["-galleryHeight", "560"]
        for (name, screen) in [("start", "start"), ("connect", "connect"), ("welcome", "welcome")] {
            shots.append(Shot(name: "short-" + name, arguments: ["-screen", "cloud", "-cloudScreen", screen] + short, wait: 3))
        }
        shots.append(Shot(name: "short-migration", arguments: ["-screen", "onboardingChat", "-scene", "migration"] + short))
        shots.append(chat("answer-tall"))
        return shots
    }()

    private var environment: [String: String] { ProcessInfo.processInfo.environment }

    private func launch(_ arguments: [String], look: String) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = arguments + (look == "dark" ? ["-galleryDark"] : []) + (look == "large" ? ["-galleryText", "large"] : [])
        app.launch()
        return app
    }

    func testPictures() throws {
        guard let dir = environment["HAPPY_SHOTS_DIR"] else { throw XCTSkip("pictures only for review") }
        let device = environment["HAPPY_SHOTS_NAME"] ?? "ios"
        let only = environment["HAPPY_SHOTS_ONLY"]?.split(separator: ",").map(String.init)
        let looks = environment["HAPPY_SHOTS_LOOKS"]?.split(separator: ",").map(String.init)
        for shot in Self.all where only?.contains(where: { shot.name.contains($0) }) ?? true {
            for look in shot.looks where looks?.contains(look) ?? true {
                let path = "\(dir)/\(shot.name)-\(device)-\(look)"
                try? FileManager.default.removeItem(atPath: path + ".tsv")
                let app = launch(shot.arguments + ["-dumpFrames", path + ".tsv"], look: look)
                Thread.sleep(forTimeInterval: shot.wait)
                // A new simulator's keyboard opens on its own tip.
                let tip = app.staticTexts["Speed up your typing by sliding your finger across the letters to compose a word."]
                if tip.exists {
                    app.buttons["Continue"].firstMatch.tap()
                    Thread.sleep(forTimeInterval: 1)
                }
                if let tap = shot.tap { app.descendants(matching: .any)[tap].firstMatch.tap(); Thread.sleep(forTimeInterval: 1.5) }
                if shot.end {
                    for _ in 0..<3 { app.screen.swipeUp(velocity: .fast) }
                    Thread.sleep(forTimeInterval: 1.5)
                }
                try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: path + ".png"))
                FileManager.default.createFile(atPath: path + ".tsv.go", contents: nil)
                let end = Date().addingTimeInterval(10)
                while !FileManager.default.fileExists(atPath: path + ".tsv"), Date() < end { Thread.sleep(forTimeInterval: 0.05) }
                XCTAssertTrue(FileManager.default.fileExists(atPath: path + ".tsv"), path)
            }
        }
    }

    /// What moves, frame by frame: a batch arriving, a card with one, a
    /// tall one, an answer typed and one tapped, one to a batch taller than
    /// the screen, a card turning, and a returning chat opening.
    func testMotion() throws {
        guard let dir = environment["HAPPY_SHOTS_DIR"] else { throw XCTSkip("traces only for review") }
        let device = environment["HAPPY_SHOTS_NAME"] ?? "ios"
        for (scene, wait) in [("arrive", 6.0), ("arrive-card", 6), ("tall", 6), ("send-text", 9), ("options", 3), ("answer-tall", 3), ("card-teammates-turns", 6), ("returning", 2)] {
            let app = launch(["-screen", "onboardingChat", "-scene", scene, "-traceMotion", "\(dir)/motion-\(scene)-\(device).tsv"], look: "light")
            if scene == "options" || scene == "answer-tall" {
                if scene == "answer-tall" { for _ in 0..<3 { app.screen.swipeUp(velocity: .fast) } }
                let option = app.descendants(matching: .any)["cloud-chat-option-1"].firstMatch
                XCTAssertTrue(option.waitForExistence(timeout: 10))
                option.tap()
                Thread.sleep(forTimeInterval: 5)
            }
            Thread.sleep(forTimeInterval: wait)
        }
    }
}
