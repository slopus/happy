#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import XCTest

@MainActor
final class HostedKeyHealthTests: XCTestCase {
    func testOnlySafeErrorLabelsAppearAndSubscriptionsKeepTheirWindows() throws {
        let listing = #"""
        {"providers":[{"id":"private","scope":"private","credentials":[
          {"id":"limit","kind":"api_key","state":"cooling","reason":"usage_limit"},
          {"id":"temporary","kind":"aws_keys","state":"ready","lastErrorAt":1700000010000,"lastErrorKind":"transient"},
          {"id":"bad","kind":"api_key","state":"ready","lastErrorAt":1700000010000,"lastErrorKind":"invalid_response"},
          {"id":"unknown","kind":"api_key","state":"ready","lastErrorAt":1700000010000,"lastErrorKind":"unexpected upstream text"},
          {"id":"missing","kind":"api_key","state":"ready","lastErrorAt":1700000010000},
          {"id":"noDate","kind":"api_key","state":"ready","lastErrorKind":"network"},
          {"id":"cooling","kind":"api_key","state":"cooling"},
          {"id":"old","kind":"api_key"},
          {"id":"subscription","kind":"oauth","state":"ready","lastErrorAt":1700000000000}
        ]}]}
        """#
        let providers = try XCTUnwrap(CloudProvider.listed(Data(listing.utf8)))
        let usage = CloudAccountUsage(providerId: "private", accounts: ["subscription", "noDate"].map {
            .init(id: $0, plan: "pro", windows: [.init(id: .weekly, utilization: 25)])
        })
        let group = try XCTUnwrap(CloudAccountGroup.build(providers, usage: ["private": usage]).first)
        let rows = ProvidersViewController.cards(group, now: Date()).flatMap { $0 }
        func row(_ id: String) throws -> SettingsRow { try XCTUnwrap(rows.first { $0.id == "cloud-account-\(id)" }) }
        XCTAssertEqual(try row("limit").value, "Usage limit")
        XCTAssertEqual(providers.first?.credentials?[1].lastErrorAt, Date(timeIntervalSince1970: 1_700_000_010))
        XCTAssertTrue(try XCTUnwrap(row("temporary").subtitle).contains("Temporary provider error · "))
        XCTAssertTrue(try XCTUnwrap(row("bad").subtitle).contains("Invalid response · "))
        XCTAssertEqual(try row("unknown").subtitle, try row("missing").subtitle)
        XCTAssertTrue(try XCTUnwrap(row("unknown").subtitle).hasPrefix("API key\nProvider error · "))
        XCTAssertEqual(try row("noDate").subtitle, "API key")
        XCTAssertEqual(try row("cooling").value, "Cooling down")
        XCTAssertNil(try row("old").value)
        XCTAssertNil(try row("subscription").value)
        let subtitle = try XCTUnwrap(row("subscription").subtitle)
        XCTAssertTrue(subtitle.hasPrefix("Pro · Sign-in\nWeekly 75% left"))
        XCTAssertFalse(subtitle.contains("error"))
    }
}
#endif
