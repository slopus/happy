import XCTest
@testable import HappyLayout

final class CloudAccountSectionLayoutTests: XCTestCase {
    private let name = Measurable.fixed(width: 100, height: 22)
    private let email = Measurable.fixed(width: 140, height: 18)

    func testOneCardHoldsTheOwnerAndItsRowsWithBothActionsReachable() {
        let frames = CloudAccountSectionLayout(width: 320, title: name, detail: email, rowHeights: [76, 98], showsCreate: true)
        XCTAssertEqual(frames.title, CGRect(x: 14, y: 10, width: 218, height: 22))
        XCTAssertEqual(frames.detail, CGRect(x: 14, y: 32, width: 218, height: 18))
        XCTAssertEqual(frames.create, CGRect(x: 232, y: 8, width: 44, height: 44))
        XCTAssertEqual(frames.more, CGRect(x: 276, y: 8, width: 44, height: 44))
        XCTAssertEqual(frames.rows, [CGRect(x: 0, y: 60, width: 320, height: 76), CGRect(x: 0, y: 136, width: 320, height: 98)])
        XCTAssertEqual(frames.separators, [CGRect(x: 14, y: 60, width: 306, height: 1), CGRect(x: 74, y: 136, width: 246, height: 1)])
        XCTAssertEqual(frames.height, 234)
        XCTAssertEqual(frames.status, .zero)
        XCTAssertEqual(frames.note, .zero)
        // ⋯ and a row's chevron share one line down the card's edge.
        XCTAssertEqual(frames.more.midX, CloudServerRowLayout(width: 320, button: CGSize(width: 16, height: 32), minButton: 0).button.midX)
    }

    func testAnOwnerWithoutDetailIsCentredInTheHeader() {
        let frames = CloudAccountSectionLayout(width: 320, title: name, rowHeights: [76], showsCreate: true)
        XCTAssertEqual(frames.title, CGRect(x: 14, y: 17, width: 218, height: 22))
        XCTAssertEqual(frames.detail, .zero)
        XCTAssertEqual(frames.rows, [CGRect(x: 0, y: 56, width: 320, height: 76)])
    }

    func testAFailedSectionSaysWhyOverItsActionAndMirrors() {
        let why = Measurable.fixed(width: 200, height: 40)
        let frames = CloudAccountSectionLayout(width: 280, title: name, rowHeights: [], note: why, status: 44, showsCreate: false, rightToLeft: true)
        XCTAssertEqual(frames.title, CGRect(x: 44, y: 17, width: 222, height: 22))
        XCTAssertEqual(frames.more, CGRect(x: 0, y: 6, width: 44, height: 44))
        XCTAssertEqual(frames.create, .zero)
        XCTAssertEqual(frames.separators, [CGRect(x: 0, y: 56, width: 266, height: 1)])
        XCTAssertEqual(frames.note, CGRect(x: 14, y: 70, width: 252, height: 40))
        XCTAssertEqual(frames.status, CGRect(x: 0, y: 110, width: 280, height: 52))
        XCTAssertEqual(frames.height, 162)
    }

    func testAnAccountInAnEmptyDirectoryIsItsHeadingAlone() {
        let frames = CloudAccountSectionLayout(width: 280, title: name, rowHeights: [], showsCreate: false)
        XCTAssertEqual(frames.height, 56)
        XCTAssertEqual(frames.separators, [])
        XCTAssertEqual(frames.status, .zero)
    }

    func testLargeWordsGrowTheHeaderAndKeepTheActionsCentred() {
        let frames = CloudAccountSectionLayout(width: 272, title: .fixed(width: 160, height: 70), detail: .fixed(width: 160, height: 30), rowHeights: [120], showsCreate: true)
        XCTAssertEqual(frames.title, CGRect(x: 14, y: 10, width: 170, height: 70))
        XCTAssertEqual(frames.more, CGRect(x: 228, y: 38, width: 44, height: 44))
        XCTAssertEqual(frames.rows, [CGRect(x: 0, y: 120, width: 272, height: 120)])
    }

    func testAccountsAreFurtherApartThanTheirRows() {
        let layout = CloudDirectoryLayout(width: 320, headline: nil, sections: [200, 100])
        XCTAssertEqual(layout.sections, [CGRect(x: 0, y: 0, width: 320, height: 200), CGRect(x: 0, y: 220, width: 320, height: 100)])
        XCTAssertEqual(layout.height, 320)
        XCTAssertEqual(layout.art, .zero)
        XCTAssertEqual(layout.headline, .zero)
    }

    func testAnEmptyDirectorySaysSoOnceOverItsAccounts() {
        let layout = CloudDirectoryLayout(width: 320, headline: .fixed(width: 90, height: 22), sections: [56, 56])
        XCTAssertEqual(layout.art, CGRect(x: 104, y: 20, width: 112, height: 112))
        XCTAssertEqual(layout.headline, CGRect(x: 0, y: 144, width: 320, height: 22))
        XCTAssertEqual(layout.sections, [CGRect(x: 0, y: 194, width: 320, height: 56), CGRect(x: 0, y: 258, width: 320, height: 56)])
        XCTAssertEqual(layout.height, 314)
    }
}
