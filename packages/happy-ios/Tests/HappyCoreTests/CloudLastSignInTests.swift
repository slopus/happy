import Foundation
import XCTest
@testable import HappyCore

/// The last Happy Cloud sign-in's label: an email and a way, kept until
/// Forget, never a session.
final class CloudLastSignInTests: XCTestCase {
    private func defaults() -> UserDefaults {
        let name = "CloudLastSignInTests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defaults.removePersistentDomain(forName: name)
        return defaults
    }

    func testTheNewestSignInIsKeptUntilForgotten() {
        let defaults = defaults()
        XCTAssertNil(CloudLastSignIn.load(defaults: defaults))
        CloudLastSignIn.remember(email: " ada@example.com ", method: .google, defaults: defaults)
        XCTAssertEqual(CloudLastSignIn.load(defaults: defaults), CloudLastSignIn(email: "ada@example.com", method: .google))
        CloudLastSignIn.remember(email: "bo@example.com", method: .email, defaults: defaults)
        XCTAssertEqual(CloudLastSignIn.load(defaults: defaults), CloudLastSignIn(email: "bo@example.com", method: .email))
        CloudLastSignIn.forget(defaults: defaults)
        XCTAssertNil(CloudLastSignIn.load(defaults: defaults))
    }

    /// A test account's password keeps the email alone; an email the API
    /// didn't give keeps the way; neither keeps nothing.
    func testWhatIsKnownIsKept() {
        let defaults = defaults()
        CloudLastSignIn.remember(email: "qa@example.com", method: nil, defaults: defaults)
        XCTAssertEqual(CloudLastSignIn.load(defaults: defaults), CloudLastSignIn(email: "qa@example.com", method: nil))
        CloudLastSignIn.remember(email: "", method: .apple, defaults: defaults)
        XCTAssertEqual(CloudLastSignIn.load(defaults: defaults), CloudLastSignIn(email: nil, method: .apple))
        CloudLastSignIn.remember(email: nil, method: nil, defaults: defaults)
        XCTAssertEqual(CloudLastSignIn.load(defaults: defaults), CloudLastSignIn(email: nil, method: .apple), "nothing to say leaves the label as it was")
    }
}
