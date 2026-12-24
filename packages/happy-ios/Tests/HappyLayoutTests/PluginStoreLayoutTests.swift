import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// The Plugin Store on a 393-point phone: the listing's rows, cards and
/// shelves, and a plugin's page.
final class PluginStoreLayoutTests: XCTestCase {
    func testThePillHoldsItsLabelAtLeastItsMinimumWide() {
        let small = PluginPillLayout(label: CGSize(width: 40, height: 18))
        assertSize(small.size, CGSize(width: 74, height: 30))
        assertFrame(small.label, rect(17, 6, 40, 18))
        let wide = PluginPillLayout(label: CGSize(width: 72, height: 20), large: true)
        assertSize(wide.size, CGSize(width: 104, height: 34))
        assertFrame(wide.label, rect(16, 7, 72, 20))
    }

    /// Icon, name over a two-line tagline, pill at the end, all centred on
    /// the row; the hairline starts under the name.
    func testARowCentresIconWordsAndPill() {
        let row = PluginRowLayout(width: 393, title: text("GitHub", lineHeight: 22),
                                  tagline: text("Pull requests, issues and CI for your repos", lineHeight: 20, maxLines: 2),
                                  pill: CGSize(width: 74, height: 30), separator: true, hairline: 0.5)
        assertSize(row.size, CGSize(width: 393, height: 88))
        assertFrame(row.icon, rect(20, 14, 60, 60))
        assertFrame(row.title, rect(92, 12, 195, 22))
        assertFrame(row.tagline, rect(92, 36, 195, 40))
        assertFrame(row.pill, rect(299, 29, 74, 30))
        assertFrame(row.separator, rect(92, 87.5, 301, 0.5))
    }

    func testARowWithoutATaglineIsTheIconsHeight() {
        let row = PluginRowLayout(width: 393, title: text("Linear", lineHeight: 22), tagline: nil, pill: CGSize(width: 74, height: 30), separator: false)
        assertSize(row.size, CGSize(width: 393, height: 84))
        assertFrame(row.title, rect(92, 31, 195, 22))
        XCTAssertNil(row.tagline)
        XCTAssertNil(row.separator)
    }

    func testFeaturedCardsPeekAtTheNextOne() {
        let two = PluginFeaturedCardLayout.strip(width: 393, count: 2)
        XCTAssertEqual(two.cards, [rect(20, 0, 337, 300), rect(369, 0, 337, 300)])
        XCTAssertEqual(two.contentWidth, 726)
        let one = PluginFeaturedCardLayout.strip(width: 393, count: 1)
        XCTAssertEqual(one.cards, [rect(20, 0, 353, 300)])
    }

    func testAFeaturedCardPutsItsWordsOverThePictureAndItsRowInTheBar() {
        let card = PluginFeaturedCardLayout(width: 337, eyebrow: fixed(100, 16), headline: text("Pictures, made right in the chat", lineHeight: 30),
                                            title: fixed(50, 20), tagline: fixed(150, 18), pill: CGSize(width: 74, height: 30))
        assertSize(card.size, CGSize(width: 337, height: 300))
        assertFrame(card.eyebrow, rect(20, 20, 297, 16))
        assertFrame(card.headline, rect(20, 42, 297, 30))
        assertFrame(card.picture, rect(0, 0, 337, 300))
        assertFrame(card.bar, rect(0, 224, 337, 76))
        assertFrame(card.icon, rect(20, 240, 44, 44))
        assertFrame(card.pill, rect(243, 247, 74, 30))
        assertFrame(card.title, rect(76, 243, 155, 20))
        assertFrame(card.tagline, rect(76, 263, 155, 18))
    }

    func testTheListingStacksTabsCardsAndShelves() {
        let layout = PluginStoreListLayout(width: 393, featured: true, shelves: [
            .init(title: text("Installed", lineHeight: 28), rows: [88, 88]),
            .init(title: text("Create", lineHeight: 28), rows: [88]),
        ], empty: nil)
        assertFrame(layout.segments, rect(20, 8, 353, 32))
        assertFrame(layout.featured, rect(0, 60, 393, 300))
        XCTAssertEqual(layout.shelves[0].title, rect(20, 392, 353, 28))
        XCTAssertEqual(layout.shelves[0].rows, [rect(0, 424, 393, 88), rect(0, 512, 393, 88)])
        XCTAssertEqual(layout.shelves[1].title, rect(20, 620, 353, 28))
        XCTAssertEqual(layout.shelves[1].rows, [rect(0, 652, 393, 88)])
        XCTAssertNil(layout.empty)
        XCTAssertEqual(layout.contentHeight, 764)
    }

    func testAnEmptyTabSaysSoUnderTheTabs() {
        let layout = PluginStoreListLayout(width: 393, featured: false, shelves: [], empty: fixed(80, 20))
        XCTAssertNil(layout.featured)
        assertFrame(layout.empty, rect(157, 108, 80, 20))
        XCTAssertEqual(layout.contentHeight, 152)
    }

    /// The button keeps to the icon's foot unless the words run past it:
    /// here a two-line tagline pushes it down.
    func testThePageHeadPutsTheButtonUnderItsWords() {
        let head = PluginHeaderLayout(width: 393, title: text("GitHub", lineHeight: 30),
                                      tagline: text("Pull requests, issues and CI for your repos", lineHeight: 20, maxLines: 2),
                                      maker: text("Happy", lineHeight: 20), button: CGSize(width: 104, height: 34), more: true,
                                      note: text("Installed for the whole team.", lineHeight: 18))
        assertFrame(head.icon, rect(20, 12, 118, 118))
        assertFrame(head.title, rect(154, 12, 219, 30))
        assertFrame(head.tagline, rect(154, 44, 219, 40))
        assertFrame(head.maker, rect(154, 86, 219, 20))
        assertFrame(head.button, rect(154, 114, 104, 34))
        assertFrame(head.more, rect(343, 116, 30, 30))
        assertFrame(head.note, rect(20, 160, 353, 18))
        assertSize(head.size, CGSize(width: 393, height: 194))
    }

    func testAShortHeadSitsTheButtonOnTheIconsFoot() {
        let head = PluginHeaderLayout(width: 393, title: text("Image", lineHeight: 30), tagline: nil, maker: text("Happy", lineHeight: 20),
                                      button: CGSize(width: 96, height: 34), more: false, note: nil)
        assertFrame(head.button, rect(154, 96, 96, 34))
        XCTAssertNil(head.more)
        XCTAssertNil(head.note)
        assertSize(head.size, CGSize(width: 393, height: 146))
    }

    func testTheBannerWrapsBesideItsGlyph() {
        let banner = PluginBannerLayout(width: 393, text: text("One step left. Connect a GitHub account.", lineHeight: 20))
        assertFrame(banner.card, rect(20, 0, 353, 68))
        assertFrame(banner.glyph, rect(14, 15, 20, 20))
        assertFrame(banner.text, rect(44, 14, 288, 40))
        assertSize(banner.size, CGSize(width: 393, height: 68))
    }

    /// Four facts overflow the screen and scroll, each 116 wide, its words
    /// centred, a hairline between cells.
    func testFactsScrollSidewaysInEqualCells() {
        let cell = PluginFactsLayout.Cell(caption: fixed(60, 13), value: fixed(50, 24), detail: fixed(90, 16))
        let facts = PluginFactsLayout(width: 393, cells: Array(repeating: cell, count: 4), hairline: 0.5)
        XCTAssertEqual(facts.height, 85)
        XCTAssertEqual(facts.cells.map(\.frame), [rect(20, 0, 116, 85), rect(136, 0, 116, 85), rect(252, 0, 116, 85), rect(368, 0, 116, 85)])
        assertFrame(facts.cells[0].caption, rect(48, 12, 60, 13))
        assertFrame(facts.cells[0].value, rect(53, 29, 50, 24))
        assertFrame(facts.cells[0].detail, rect(33, 57, 90, 16))
        XCTAssertEqual(facts.dividers.first, rect(136, 16, 0.5, 53))
        XCTAssertEqual(facts.dividers.count, 3)
        XCTAssertEqual(facts.contentWidth, 504)
        XCTAssertEqual(facts.top, rect(20, 0, 353, 0.5))
        XCTAssertEqual(facts.bottom, rect(20, 84.5, 353, 0.5))
    }

    func testTheGroupsCardStacksItsRowsInsideTheMargins() {
        let groups = PluginToolGroupsLayout(width: 393, rows: [96, 70])
        XCTAssertEqual(PluginToolGroupsLayout.rowWidth(393), 353)
        XCTAssertEqual(groups.card, rect(20, 0, 353, 166))
        XCTAssertEqual(groups.rows, [rect(0, 0, 353, 96), rect(0, 96, 353, 70)])
    }

    func testFewFactsShareTheWidth() {
        let cell = PluginFactsLayout.Cell(caption: fixed(60, 13), value: fixed(50, 24), detail: fixed(90, 16))
        let facts = PluginFactsLayout(width: 393, cells: [cell, cell])
        XCTAssertEqual(facts.cells.map(\.frame.width), [176, 176])
        XCTAssertEqual(facts.contentWidth, 392)
    }

    func testPhonePreviewsAreOneHeightAndScroll() {
        let strip = PluginPreviewStripLayout(width: 393, aspects: [0.5, 0.5])
        XCTAssertEqual(strip.previews, [rect(20, 0, 230, 460), rect(260, 0, 230, 460)])
        XCTAssertEqual(strip.height, 460)
        XCTAssertEqual(strip.contentWidth, 510)
        let none = PluginPreviewStripLayout(width: 393, aspects: [])
        XCTAssertEqual(none.height, 0)
        XCTAssertEqual(none.contentWidth, 0)
    }

    func testALandscapePreviewKeepsToTheScreen() {
        let strip = PluginPreviewStripLayout(width: 393, aspects: [1.6])
        XCTAssertEqual(strip.previews, [rect(20, 0, 353, 221)])
        XCTAssertEqual(strip.height, 221)
    }

    func testChipsWrapWhenTheLineIsFull() {
        let flow = ChipFlowLayout(width: 200, labels: [CGSize(width: 80, height: 16), CGSize(width: 60, height: 16), CGSize(width: 70, height: 16)])
        XCTAssertEqual(flow.chips, [rect(0, 0, 100, 26), rect(106, 0, 80, 26), rect(0, 32, 90, 26)])
        XCTAssertEqual(flow.labels[0], rect(10, 5, 80, 16))
        assertSize(flow.size, CGSize(width: 200, height: 58))
    }

    func testAToolGroupPutsItsCountOnTheTitlesLine() {
        let group = PluginToolGroupLayout(width: 353, title: text("Pull requests", lineHeight: 22), count: CGSize(width: 64, height: 18),
                                          description: text(String(repeating: "d", count: 60), lineHeight: 20), chips: nil, separator: true, hairline: 0.5)
        assertFrame(group.tile, rect(16, 16, 36, 36))
        assertFrame(group.title, rect(64, 16, 104, 22))
        assertFrame(group.count, rect(257, 18, 64, 18))
        assertFrame(group.chevron, rect(325, 18, 12, 18))
        assertFrame(group.description, rect(64, 40, 273, 40))
        XCTAssertNil(group.chips)
        assertFrame(group.separator, rect(64, 95.5, 289, 0.5))
        assertSize(group.size, CGSize(width: 353, height: 96))
    }

    func testAnOpenToolGroupShowsItsToolsUnderTheDescription() {
        let group = PluginToolGroupLayout(width: 353, title: text("Issues", lineHeight: 22), count: CGSize(width: 64, height: 18),
                                          description: text("File and answer issues.", lineHeight: 20),
                                          chips: [CGSize(width: 80, height: 16), CGSize(width: 60, height: 16)], separator: false)
        XCTAssertEqual(group.chipsOrigin, CGPoint(x: 64, y: 70))
        XCTAssertEqual(group.chips?.chips, [rect(0, 0, 100, 26), rect(106, 0, 80, 26)])
        assertSize(group.size, CGSize(width: 353, height: 112))
    }

    func testThePageStacksItsSections() {
        let page = PluginPageLayout(width: 393, sections: [
            .init(title: nil, height: 194),
            .init(title: nil, height: 85, gapBefore: 0),
            .init(title: text("Preview", lineHeight: 28), height: 460),
        ])
        XCTAssertEqual(page.sections[0].block, rect(0, 0, 393, 194))
        XCTAssertEqual(page.sections[1].block, rect(0, 194, 393, 85))
        XCTAssertEqual(page.sections[2].title, rect(20, 307, 353, 28))
        XCTAssertEqual(page.sections[2].block, rect(0, 345, 393, 460))
        XCTAssertEqual(page.sections[2].column, rect(20, 345, 353, 460))
        XCTAssertEqual(page.contentHeight, 837)
    }

    /// Every row's name, status and chevron keep their columns, in both groups.
    func testInstallationsLineUpInTheirGroups() {
        let layout = PluginInstallationsLayout(width: 393, groups: [
            .init(heading: fixed(80, 18), rows: [.init(name: fixed(60, 20), detail: fixed(100, 18), status: fixed(40, 16))]),
            .init(heading: fixed(50, 18), rows: [.init(name: fixed(90, 20), detail: fixed(120, 36), status: fixed(70, 16)),
                                                 .init(name: fixed(50, 20), detail: nil, status: fixed(40, 16))]),
        ], hairline: 0.5)
        XCTAssertEqual(layout.groups[0].heading, rect(20, 0, 353, 18))
        let team = layout.groups[0].rows[0]
        XCTAssertEqual(team.frame, rect(0, 20, 393, 59))
        XCTAssertEqual(team.name.minX, 68)
        XCTAssertEqual(team.status, rect(313, 22, 40, 16))
        XCTAssertNil(team.separator)
        let people = layout.groups[1]
        XCTAssertEqual(people.heading, rect(20, 97, 353, 18))
        XCTAssertEqual(people.rows.map(\.name.minX), [68, 68])
        XCTAssertEqual(people.rows.map(\.status.maxX), [353, 353])
        XCTAssertEqual(people.rows.map(\.chevron.minX), [357, 357])
        XCTAssertEqual(people.rows.map(\.frame), [rect(0, 117, 393, 77), rect(0, 194, 393, 56)])
        XCTAssertEqual(people.rows[0].separator, rect(68, 76.5, 325, 0.5))
        assertSize(layout.size, CGSize(width: 393, height: 250))
        XCTAssertNil(people.face)

        // A person's face leads their group's heading, centred on it.
        let person = PluginInstallationsLayout(width: 393, groups: [
            .init(heading: fixed(80, 18), hasFace: true, rows: [.init(name: fixed(60, 20), detail: nil, status: fixed(40, 16))]),
        ], hairline: 0.5).groups[0]
        XCTAssertEqual(person.face, rect(20, 0, 22, 22))
        XCTAssertEqual(person.heading, rect(50, 2, 323, 18))
        XCTAssertEqual(person.rows[0].frame.minY, 24)
    }

    func testInformationPutsLabelsLeftAndValuesRight() {
        let info = PluginInfoLayout(width: 393, rows: [(fixed(60, 20), fixed(80, 20)), (fixed(70, 20), fixed(40, 20))], hairline: 0.5)
        XCTAssertEqual(info.labels, [rect(20, 11, 60, 20), rect(20, 53, 70, 20)])
        XCTAssertEqual(info.values, [rect(293, 11, 80, 20), rect(333, 53, 40, 20)])
        XCTAssertEqual(info.separators, [rect(20, 41.5, 353, 0.5)])
        assertSize(info.size, CGSize(width: 393, height: 84))
    }

    func testAGuideStacksItsLinkTextAndPicturesInTheColumn() {
        let guide = PluginGuideLayout(width: 393, items: [.button(CGSize(width: 180, height: 34)), .text(text("Create a token", lineHeight: 22)), .picture(aspect: 1200.0 / 640)])
        XCTAssertEqual(guide.frames, [rect(20, 16, 180, 34), rect(20, 66, 353, 22), rect(20, 104, 353, 188)])
        XCTAssertEqual(guide.contentHeight, 324)
    }
}
