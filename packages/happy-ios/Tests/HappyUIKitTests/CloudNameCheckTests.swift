#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// The answers a name check waits for, each released by the test.
@MainActor
private final class Checks {
    private(set) var asked: [String] = []
    private var waiting: [String: CheckedContinuation<CloudAccount.Availability, any Error>] = [:]

    func check(_ name: String) async throws -> CloudAccount.Availability {
        asked.append(name)
        return try await withCheckedThrowingContinuation { waiting[name] = $0 }
    }

    func answer(_ name: String, _ result: Result<CloudAccount.Availability, any Error>) {
        waiting.removeValue(forKey: name)?.resume(with: result)
    }

    var outstanding: Bool { !waiting.isEmpty }
}

/// The name check as the person types, on both name forms: "Checking"
/// only while a check is under way, and an older check never speaks over
/// a newer one.
@MainActor
final class CloudNameCheckTests: XCTestCase {
    private var window: UIWindow?

    override func tearDown() {
        window?.endEditing(true)
        window?.isHidden = true
        window = nil
        CloudScreens.account = nil
        super.tearDown()
    }

    private func context() -> AppContext {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        return AppContext(account: account, variant: .preview, version: "test")
    }

    private func show(_ screen: UIViewController) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UINavigationController(rootViewController: screen)
        window.makeKeyAndVisible()
        self.window = window
        screen.view.layoutIfNeeded()
    }

    private func settle(_ what: String, until done: () -> Bool) async {
        for _ in 0..<300 {
            if done() { return }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("never: \(what)")
    }

    /// Past the pause a check waits for, and a little more.
    private func paused() async {
        try? await Task.sleep(for: CloudScreens.nameCheckDelay + .milliseconds(300))
    }

    private func waitlist(_ availability: ((String) async throws -> CloudAccount.Availability)?) -> CloudWaitlistViewController {
        let form = CloudWaitlistViewController(context: context(), email: nil)
        form.availability = availability
        show(form)
        return form
    }

    private func type(_ name: String, into form: CloudWaitlistViewController) {
        form.field.text.text = name
        form.edited()
    }

    /// Nobody to ask (no account, no stand-in): nothing is checked, and
    /// nothing says "Checking", on either form.
    func testANameWithNobodyToAskIsNeverLeftChecking() async {
        CloudScreens.account = nil
        let form = waitlist(nil)
        type("hello", into: form)
        await paused()
        // However slow the simulator, it comes to rest saying nothing.
        await settle("nothing said") { form.status.string == "" }
        XCTAssertEqual(form.status.string, "", "\"\(form.status.string)\" with no check under way")
        XCTAssertFalse(form.primary.isEnabled)

        let create = CloudCreateViewController(context: context())
        show(create)
        create.field.text.text = "hello"
        create.edited()
        await paused()
        await settle("nothing said") { create.status.string != Strings.CloudConnect.checking }
        XCTAssertNotEqual(create.status.string, Strings.CloudConnect.checking, "Checking with no check under way")
        XCTAssertFalse(create.primary.isEnabled)
    }

    /// A check that finds the session ended says nothing more: never
    /// "Checking" once it is over.
    func testAnEndedCheckIsNotLeftChecking() async {
        let checks = Checks()
        let form = waitlist { try await checks.check($0) }
        type("hello", into: form)
        XCTAssertEqual(form.status.string, Strings.CloudWaitlist.checking(HappyCloud.handle("hello")))
        await settle("asked") { checks.asked == ["hello"] }
        XCTAssertEqual(form.status.string, Strings.CloudWaitlist.checking(HappyCloud.handle("hello")), "said while it is asked")
        checks.answer("hello", .failure(CloudAccountError.signInRequired))
        await settle("answered") { form.status.string != Strings.CloudWaitlist.checking(HappyCloud.handle("hello")) }
        XCTAssertEqual(form.status.string, "")
        XCTAssertFalse(checks.outstanding)
    }

    /// The person types one name, then another while the first is still
    /// being checked: the newer answer is the one said, and the older,
    /// coming last, changes nothing.
    func testAnOlderChecksAnswerNeverReplacesANewerOnes() async {
        let checks = Checks()
        let form = waitlist { try await checks.check($0) }
        type("alpha", into: form)
        await settle("alpha asked") { checks.asked == ["alpha"] }
        type("bravo", into: form)
        await settle("bravo asked") { checks.asked == ["alpha", "bravo"] }
        checks.answer("bravo", .success(.available))
        await settle("bravo answered") { form.status.string == Strings.CloudWaitlist.available(HappyCloud.handle("bravo")) }
        XCTAssertTrue(form.primary.isEnabled)

        checks.answer("alpha", .success(.taken))
        try? await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(form.status.string, Strings.CloudWaitlist.available(HappyCloud.handle("bravo")), "the older answer spoke over the newer")
        XCTAssertTrue(form.primary.isEnabled)
    }
}
#endif
