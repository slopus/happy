import Foundation
import HappyCore
import XCTest

/// What the RN app's expo-notifications config plugin adds to every variant
/// (`withNotificationsIOS`, `enableBackgroundRemoteNotifications: true`):
/// `aps-environment` "development" in the entitlements and the
/// `remote-notification` background mode. Happy Calls adds `voip`, for
/// PushKit's ringing, and `audio`, so a call keeps its voice in the background.
final class PushConfigurationTests: XCTestCase {
    let packageDirectory = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .appendingPathComponent("../..")
        .standardizedFileURL

    func plist(_ path: String) throws -> [String: Any] {
        let data = try Data(contentsOf: packageDirectory.appendingPathComponent(path))
        return try XCTUnwrap(PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any])
    }

    func testEveryVariantHasTheRemoteNotificationAndCallBackgroundModes() throws {
        for name in ["Info-Development", "Info-Preview", "Info-Production"] {
            XCTAssertEqual(try plist("App/\(name).plist")["UIBackgroundModes"] as? [String], ["audio", "remote-notification", "voip"], name)
        }
    }

    func testEntitlementsAskForAPNsLikeTheRNApp() throws {
        // Every variant opens Happy Cloud's invite links (https://join.happy.engineering/#<token>,
        // https://happybases.com/join#<token>) and its servers' links (https://<name>.happybases.com/…),
        // and signs in to Happy Cloud with Apple.
        let cloud = ["applinks:happybases.com", "applinks:*.happybases.com", "applinks:join.happy.engineering"]
        XCTAssertEqual(try plist("App/Happy.entitlements") as NSDictionary,
                       ["aps-environment": "development", "com.apple.developer.usernotifications.time-sensitive": true, "com.apple.developer.applesignin": ["Default"],
                        "com.apple.developer.associated-domains": cloud] as NSDictionary)
        let production = try plist("App/Happy-Production.entitlements")
        XCTAssertEqual(production["aps-environment"] as? String, "development")
        // Production TestFlight signs from its own file; Preview working isn't enough.
        XCTAssertEqual(production["com.apple.developer.applesignin"] as? [String], ["Default"])
        // Share links open production alone, as app.happy.engineering does: the AASA on
        // link.happy.page names 466DQWDR8C.com.ex3ndr.happy only.
        XCTAssertEqual(production["com.apple.developer.associated-domains"] as? [String],
                       ["applinks:app.happy.engineering"] + cloud + ["applinks:link.happy.page"])
        // The claims are the hosts the app parses invite and server links on.
        XCTAssertEqual(HappyCloud.web, "happybases.com")
        XCTAssertEqual(HappyCloud.join, "join.happy.engineering")
    }

    func testTimeSensitiveIsOnTheFullAppOnlyIncludingSigningOverlays() throws {
        let key = "com.apple.developer.usernotifications.time-sensitive"
        for variant in ["App/Happy", "App/Happy-Production", "Share/App", "Share/App-Production", "AppClip/FullApp", "AppClip/Preview-Parent"] {
            XCTAssertEqual(try plist("\(variant).entitlements")[key] as? Bool, true, variant)
        }
        for other in ["Share/Share", "AppClip/Clip", "AppClip/Preview-Clip", "AppClip/Host", "Mac/HappyMac"] {
            XCTAssertNil(try plist("\(other).entitlements")[key], other)
        }
    }

    func testBuildFilesSignWithTheEntitlements() throws {
        let xtool = try String(contentsOf: packageDirectory.appendingPathComponent("xtool.yml"), encoding: .utf8)
        XCTAssertTrue(xtool.contains("entitlementsPath: App/Happy.entitlements"))
        let project = try String(contentsOf: packageDirectory.appendingPathComponent("project.yml"), encoding: .utf8)
        XCTAssertEqual(project.components(separatedBy: "CODE_SIGN_ENTITLEMENTS: App/Happy.entitlements").count - 1, 2)
        XCTAssertTrue(project.contains("CODE_SIGN_ENTITLEMENTS: App/Happy-Production.entitlements"))
    }
}
