import Foundation
import HappyCore
import HappyWire
import XCTest

/// Where each code goes from each scan, signed in or not. No code goes
/// nowhere: the wrong kind is a problem the person is told about.
final class ScanRouteTests: XCTestCase {
    private let key = Data(repeating: 9, count: 32)
    private var keyText: String { CanonicalBase64URL.encode(key) }

    private func route(_ text: String, _ intent: ScanIntent, account: Bool) -> ScanRoute {
        ScanRoute.route(HappyCode(text), intent: intent, hasAccount: account)
    }

    /// Happy Desktop's code for this phone goes to its own step from
    /// every scan, signed in or not; a malformed one says so.
    func testPhonePairingAlwaysGoesToItsOwnStep() throws {
        let text = PhonePairingLink.prefix + keyText
        let link = try XCTUnwrap(PhonePairingLink(text))
        XCTAssertEqual(link.code, keyText)
        XCTAssertEqual("\(link)", "PhonePairingLink(redacted)", "never logged")
        for intent in [ScanIntent.addAccount, .migrate, .connect] {
            for account in [true, false] {
                XCTAssertEqual(route(text, intent, account: account), .phonePairing(link))
                XCTAssertEqual(route("  " + text + "\n", intent, account: account), .phonePairing(link))
                for broken in [text + "=", text + "A", String(text.dropLast()), PhonePairingLink.prefix + String(repeating: "+", count: 43),
                               PhonePairingLink.prefix + keyText + "." + keyText] {
                    XCTAssertEqual(route(broken, intent, account: account), .problem(.invalidPhonePairing), broken)
                }
            }
        }
        // The contract's sample.
        XCTAssertNotNil(PhonePairingLink("https://link.happy.page/#1/phone?q2X8yR0pLkV3m9TfWc1nZb7Ha4Ue6sJdGo5iBtNwPxE"))
    }

    /// A computer's request to be signed in goes to its approval from
    /// every scan, signed in or not (the approval says when no server is
    /// open); a malformed one says so, and never becomes another code.
    func testSignInRequestAlwaysGoesToItsApproval() throws {
        let text = SignInRequestLink.prefix + keyText
        let link = try XCTUnwrap(SignInRequestLink(text))
        XCTAssertEqual(link.publicKey, key)
        for intent in [ScanIntent.addAccount, .migrate, .connect] {
            for account in [true, false] {
                XCTAssertEqual(route(text, intent, account: account), .approveSignIn(link))
                XCTAssertEqual(route("  " + text + "\n", intent, account: account), .approveSignIn(link))
                for broken in [text + "=", text + "A", String(text.dropLast()), SignInRequestLink.prefix + String(repeating: "+", count: 43),
                               SignInRequestLink.prefix + keyText + "." + keyText, SignInRequestLink.prefix] {
                    XCTAssertEqual(route(broken, intent, account: account), .problem(.invalidSignInRequest), broken)
                }
            }
        }
        // Told apart from the retired code, which differs by its hyphen.
        XCTAssertEqual(route(HappyCode.retiredDesktopSignInPrefix + keyText, .connect, account: true), .problem(.retiredDesktopSignIn))
    }

    /// Happy Desktop's retired code for approving its sign-in here is told
    /// apart only to say it is no longer used; nothing reads it.
    func testTheRetiredDesktopSignInCodeIsRefusedSafely() {
        let text = HappyCode.retiredDesktopSignInPrefix + keyText + "." + keyText
        for intent in [ScanIntent.addAccount, .migrate, .connect] {
            for account in [true, false] {
                XCTAssertEqual(route(text, intent, account: account), .problem(.retiredDesktopSignIn))
                XCTAssertEqual(route(text + "=", intent, account: account), .problem(.retiredDesktopSignIn))
            }
        }
    }

    private func direct() throws -> String {
        let bundle: [String: Any] = ["v": 1, "a": "tcAddress", "p": 24781, "t": CanonicalBase64URL.encode(Data(repeating: 3, count: 32)), "n": "Mac", "e": 2_000_000_000_000.0]
        return PairingLink.prefix + CanonicalBase64URL.encode(try JSONSerialization.data(withJSONObject: bundle))
    }

    /// Link New Device used to ignore a computer's code, and Pair computer
    /// another device's: both now do what the code asks.
    func testConnectingTakesEitherKindOfRelayCode() {
        XCTAssertEqual(route("happy://terminal?" + keyText, .connect, account: true), .connectComputer(publicKey: key))
        XCTAssertEqual(route("happy:///account?" + keyText, .connect, account: true), .linkDevice(publicKey: key))
    }

    /// A link opened or a code scanned to connect while an agent connection
    /// is shown: the Happy account used last takes the computer, shown
    /// first; with none here, a new one is made. Add account still makes
    /// one, and the migration screen's scan is unchanged.
    func testWithAnAgentConnectionShownTheAccountUsedLastTakesAComputer() {
        let code = HappyCode("happy://terminal?" + keyText)
        XCTAssertEqual(ScanRoute.route(code, intent: .connect, hasAccount: false, lastAccount: "a1"), .connectComputerSwitching(account: "a1", publicKey: key))
        XCTAssertEqual(ScanRoute.route(code, intent: .connect, hasAccount: false, lastAccount: nil), .newAccountForComputer(publicKey: key))
        XCTAssertEqual(ScanRoute.route(code, intent: .addAccount, hasAccount: false, lastAccount: "a1"), .newAccountForComputer(publicKey: key))
        XCTAssertEqual(ScanRoute.route(code, intent: .migrate, hasAccount: false, lastAccount: "a1"), .newAccountForComputer(publicKey: key))
        // Another device's code still needs the account in use.
        XCTAssertEqual(ScanRoute.route(HappyCode("happy:///account?" + keyText), intent: .connect, hasAccount: false, lastAccount: "a1"), .problem(.deviceNeedsAccount))
    }

    /// Add account with a computer's code: a new account for that computer,
    /// beside the one in use.
    func testAddingAnAccountMakesOneForTheComputer() {
        XCTAssertEqual(route("happy://terminal?" + keyText, .addAccount, account: true), .newAccountForComputer(publicKey: key))
        XCTAssertEqual(route("happy://terminal?" + keyText, .connect, account: false), .newAccountForComputer(publicKey: key))
        XCTAssertEqual(route("happy://terminal?" + keyText, .addAccount, account: false), .newAccountForComputer(publicKey: key))
    }

    func testAnotherDevicesCodeNeedsAnAccountHere() {
        XCTAssertEqual(route("happy:///account?" + keyText, .addAccount, account: true), .linkDevice(publicKey: key))
        XCTAssertEqual(route("happy:///account?" + keyText, .connect, account: false), .problem(.deviceNeedsAccount))
    }

    /// An account made for a computer never hands its secret to another
    /// device: only a legacy one can be linked, and the scan says why not.
    func testOnlyALegacyAccountIsLinkedToAnotherDevice() {
        for intent in [ScanIntent.connect, .addAccount] {
            XCTAssertEqual(ScanRoute.route(HappyCode("happy:///account?" + keyText), intent: intent, hasAccount: true, canShareAccount: false), .problem(.accountNotShareable))
            XCTAssertEqual(ScanRoute.route(HappyCode("happy:///account?" + keyText), intent: intent, hasAccount: true, canShareAccount: true), .linkDevice(publicKey: key))
            // A computer's code is unaffected.
            XCTAssertEqual(ScanRoute.route(HappyCode("happy://terminal?" + keyText), intent: intent, hasAccount: true, canShareAccount: false),
                           intent == .connect ? .connectComputer(publicKey: key) : .newAccountForComputer(publicKey: key))
        }
    }

    /// The migration screen's scan: a Happy server code beside a Happy
    /// account asks first, then links that account; with none here it
    /// makes one, as Add account does. Other codes go as from Add account.
    func testMigratingAsksBeforeLinkingAHappyServerCode() throws {
        XCTAssertEqual(route("happy://terminal?" + keyText, .migrate, account: true), .confirmConnectComputer(publicKey: key))
        XCTAssertEqual(route("happy://terminal?" + keyText, .migrate, account: false), .newAccountForComputer(publicKey: key))
        XCTAssertEqual(route("happy:///account?" + keyText, .migrate, account: true), .linkDevice(publicKey: key))
    }

    /// A direct code from the migration screen pairs at once, nothing asked.
    func testMigratingPairsADirectCodeWithoutAsking() throws {
        for account in [true, false] {
            guard case .connectAgent = route(try direct(), .migrate, account: account) else { return XCTFail("\(account)") }
        }
    }

    func testAnAgentPairingCodePairsFromAnywhere() throws {
        let code = try direct()
        // Happy Desktop's app link carries the same code.
        let link = "https://link.happy.page/#1/direct?" + code.dropFirst(PairingLink.prefix.count)
        for text in [code, link] {
            for intent in [ScanIntent.connect, .addAccount, .migrate] {
                for account in [true, false] {
                    XCTAssertEqual(route(text, intent, account: account), route(code, intent, account: account))
                    guard case .connectAgent = route(text, intent, account: account) else { return XCTFail("\(intent) \(account)") }
                }
            }
        }
    }

    /// Happy Desktop's server code signs in from any scan; a broken one
    /// says so.
    func testAServerCodeSignsInFromAnywhere() throws {
        let text = "happy://k3x9q2m7p0a4b8c1d5e6f7g2/server?url=https%3A%2F%2Fhappy.acme.example%2F"
        let link = try XCTUnwrap(ServerLink(text))
        for intent in [ScanIntent.connect, .addAccount] {
            for account in [true, false] {
                XCTAssertEqual(route(text, intent, account: account), .signInToServer(link))
                XCTAssertEqual(route("happy://k3x9q2m7p0a4b8c1d5e6f7g2/server?url=http%3A%2F%2Fhappy.acme.example%2F", intent, account: account), .problem(.invalidServer))
            }
        }
    }

    func testEveryWrongCodeIsAProblem() {
        for intent in [ScanIntent.connect, .addAccount] {
            for account in [true, false] {
                XCTAssertEqual(route("garbage", intent, account: account), .problem(.notHappy))
                XCTAssertEqual(route("https://link.happy.engineering/download", intent, account: account), .problem(.downloadCode))
                XCTAssertEqual(route("happy://terminal?xx", intent, account: account), .problem(.invalidTerminal))
                XCTAssertEqual(route("happy:///account?xx", intent, account: account), .problem(.invalidAccount))
                XCTAssertEqual(route("happy://direct?bad", intent, account: account), .problem(.agentConnection(.invalidCode)))
            }
        }
    }
}
