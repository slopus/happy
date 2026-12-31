#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import XCTest

@MainActor
final class HostedKeyHealthTests: XCTestCase {
    func testKeyUsageAndSpendFallbacks() throws {
        let listing = #"""
        {"providers":[{"id":"private","scope":"private","credentials":[
          {"id":"tiny","kind":"api_key","state":"cooling","reason":"usage_limit","spend30d":{"usd":0.002,"partial":false}},
          {"id":"zero","kind":"aws_keys","state":"ready","lastUsedAt":1700000000000,"lastErrorAt":1700000010000,"spend30d":{"usd":0,"partial":false}},
          {"id":"absent","kind":"api_key","state":"cooling","spend30d":{"usd":1}},
          {"id":"old","kind":"api_key"},
          {"id":"subscription","kind":"oauth","state":"ready","lastErrorAt":1700000000000}
        ]}]}
        """#
        let providers = try XCTUnwrap(CloudProvider.listed(Data(listing.utf8)))
        let usage = CloudAccountUsage(providerId: "private", accounts: [.init(id: "subscription", plan: "pro", windows: [.init(id: .weekly, utilization: 25)])])
        let group = try XCTUnwrap(CloudAccountGroup.build(providers, usage: ["private": usage]).first)
        let rows = ProvidersViewController.cards(group, now: Date()).flatMap { $0 }
        func row(_ id: String) throws -> SettingsRow { try XCTUnwrap(rows.first { $0.id == "cloud-account-\(id)" }) }
        XCTAssertEqual(try row("tiny").value, "Usage limit")
        XCTAssertTrue(try XCTUnwrap(row("tiny").subtitle).contains("<$0.01 reported via Happy · 30 days"))
        XCTAssertTrue(try XCTUnwrap(row("zero").subtitle).hasSuffix("$0.00 reported via Happy · 30 days"))
        XCTAssertEqual(providers.first?.credentials?[1].lastUsedAt, Date(timeIntervalSince1970: 1_700_000_000))
        XCTAssertEqual(providers.first?.credentials?[1].lastErrorAt, Date(timeIntervalSince1970: 1_700_000_010))
        XCTAssertEqual(try row("absent").value, "Cooling down")
        XCTAssertEqual(try row("absent").subtitle, "API key")
        XCTAssertEqual(try row("old").value, "No quota · billed per use")
        XCTAssertNil(try row("subscription").value)
        let subtitle = try XCTUnwrap(row("subscription").subtitle)
        XCTAssertTrue(subtitle.hasPrefix("Pro · Sign-in\nWeekly 75% left"))
        XCTAssertFalse(subtitle.contains("provider error"))
    }
}
#endif
