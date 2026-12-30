import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// An access policy's page and the plugin page's rows into it, on a 393-point phone.
final class PolicyPageLayoutTests: XCTestCase {
    func testTheCardsStackWithTheJSONFolded() {
        let page = PolicyPageLayout(width: 393, notice: fixed(100, 20), description: fixed(300, 40),
                                    facts: [(label: fixed(60, 16), value: fixed(80, 22)), (label: fixed(90, 16), value: fixed(200, 44))],
                                    json: .init(toggle: fixed(90, 22), copy: fixed(90, 22)), hairline: 0.5)
        assertFrame(page.notice, rect(32, 8, 329, 20))
        assertFrame(page.descriptionCard, rect(16, 48, 361, 68))
        assertFrame(page.description, rect(32, 62, 329, 40))
        assertFrame(page.factsCard, rect(16, 136, 361, 142))
        assertFrame(page.facts[0].label, rect(32, 146, 329, 16))
        assertFrame(page.facts[0].value, rect(32, 164, 329, 22))
        assertFrame(page.facts[0].separator, rect(32, 195.5, 345, 0.5))
        assertFrame(page.facts[1].label, rect(32, 206, 329, 16))
        assertFrame(page.facts[1].value, rect(32, 224, 329, 44))
        XCTAssertNil(page.facts[1].separator)
        assertFrame(page.json?.card, rect(16, 298, 361, 44))
        assertFrame(page.json?.toggle, rect(16, 298, 361, 44))
        assertFrame(page.json?.toggleLabel, rect(32, 309, 305, 22))
        assertFrame(page.json?.chevron, rect(345, 312, 16, 16))
        XCTAssertNil(page.json?.text)
        XCTAssertNil(page.json?.copy)
        XCTAssertEqual(page.json?.separators, [])
        XCTAssertEqual(page.contentHeight, 366)
    }

    func testTheJSONOpensUnderItsRowWithCopyBelow() {
        let page = PolicyPageLayout(width: 393, description: fixed(300, 20), facts: [],
                                    json: .init(toggle: fixed(90, 22), copy: fixed(90, 22), textHeight: 200), hairline: 0.5)
        XCTAssertNil(page.notice)
        assertFrame(page.descriptionCard, rect(16, 8, 361, 48))
        assertFrame(page.description, rect(32, 22, 329, 20))
        XCTAssertNil(page.factsCard)
        assertFrame(page.json?.card, rect(16, 76, 361, 316))
        assertFrame(page.json?.text, rect(32, 134, 329, 200))
        assertFrame(page.json?.copy, rect(16, 348, 361, 44))
        assertFrame(page.json?.copyLabel, rect(32, 359, 329, 22))
        XCTAssertEqual(page.json?.separators.count, 2)
        assertFrame(page.json?.separators.first, rect(32, 119.5, 345, 0.5))
        assertFrame(page.json?.separators.last, rect(32, 347.5, 345, 0.5))
        XCTAssertEqual(page.contentHeight, 416)
        XCTAssertEqual(PolicyPageLayout.textWidth(393), 329)
    }

    /// An older server sends no JSON: no card for it.
    func testAPageWithoutJSONEndsAtItsFacts() {
        let page = PolicyPageLayout(width: 393, description: fixed(300, 20), facts: [(label: fixed(60, 16), value: fixed(80, 22))], hairline: 0.5)
        XCTAssertNil(page.json)
        assertFrame(page.factsCard, rect(16, 76, 361, 60))
        XCTAssertEqual(page.contentHeight, 160)
    }

    func testACustomPluginsPage() {
        let page = CustomPluginPageLayout(width: 393, title: fixed(150, 30), paragraphs: [fixed(300, 40), fixed(200, 20)], linksHeight: 48)
        assertFrame(page.icon, rect(20, 12, 118, 118))
        assertFrame(page.title, rect(154, 56, 219, 30))
        assertFrame(page.paragraphs[0], rect(20, 146, 353, 40))
        assertFrame(page.paragraphs[1], rect(20, 202, 353, 20))
        assertFrame(page.links, rect(0, 242, 393, 48))
        XCTAssertEqual(page.contentHeight, 314)
        let tall = CustomPluginPageLayout(width: 393, title: fixed(219, 158), paragraphs: [], linksHeight: 48)
        assertFrame(tall.icon, rect(20, 32, 118, 118))
        assertFrame(tall.title, rect(154, 12, 219, 158))
        assertFrame(tall.links, rect(0, 190, 393, 48))
    }

    /// Nothing to install: the words run to the margin.
    func testAStoreRowWithoutAPill() {
        let row = PluginRowLayout(width: 393, title: fixed(100, 22), tagline: fixed(281, 40), pill: nil, separator: false)
        XCTAssertNil(row.pill)
        assertFrame(row.title, rect(92, 12, 281, 22))
        assertFrame(row.tagline, rect(92, 36, 281, 40))
        assertSize(row.size, CGSize(width: 393, height: 88))
    }

    func testAPluginsRowsCentreTheirWordsAndGrowWithThem() {
        let links = PluginLinksLayout(width: 393, titles: [fixed(120, 22), fixed(331, 44)], hairline: 0.5)
        assertFrame(links.rows[0].frame, rect(0, 0, 393, 48))
        assertFrame(links.rows[0].title, rect(20, 13, 331, 22))
        assertFrame(links.rows[0].chevron, rect(359, 17, 14, 14))
        assertFrame(links.rows[0].separator, rect(20, 47.5, 353, 0.5))
        assertFrame(links.rows[1].frame, rect(0, 48, 393, 68))
        assertFrame(links.rows[1].title, rect(20, 12, 331, 44))
        assertFrame(links.rows[1].chevron, rect(359, 27, 14, 14))
        XCTAssertNil(links.rows[1].separator)
        XCTAssertEqual(links.height, 116)
    }
}
