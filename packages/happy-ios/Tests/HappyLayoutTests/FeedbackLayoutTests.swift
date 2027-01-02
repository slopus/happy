import Foundation
import HappyLayout
import XCTest

final class FeedbackLayoutTests: XCTestCase {
    private let safe = LayoutInsets(top: 60, bottom: 34)
    private let link = Measurable.fixed(width: 260, height: 20)

    private func form(width: CGFloat = 390, visible: CGFloat = 700, scale: CGFloat = 1, problem: Measurable? = nil, send: CGSize = CGSize(width: 75.2, height: 44)) -> FeedbackLayout {
        FeedbackLayout(width: width, safeArea: safe, visible: visible, scale: scale, lead: .fixed(width: 300, height: 44), line: 22, note: .fixed(width: 350, height: 54),
                       problem: problem, send: .fixed(send), links: [link, link])
    }

    func testTheFormOnAPhone() throws {
        let layout = form()
        let form = try XCTUnwrap(layout.form)
        XCTAssertNil(layout.thanks)
        XCTAssertEqual(form.lead, CGRect(x: 20, y: 8, width: 350, height: 44))
        // Five lines and its padding.
        XCTAssertEqual(form.field, CGRect(x: 20, y: 68, width: 350, height: 138))
        XCTAssertEqual(form.note, CGRect(x: 20, y: 218, width: 350, height: 54))
        XCTAssertEqual(form.send, CGRect(x: 294, y: 288, width: 76, height: 44))
        XCTAssertNil(form.problem)
        XCTAssertEqual(layout.divider, CGRect(x: 20, y: 352, width: 350, height: 1))
        XCTAssertEqual(layout.links, [CGRect(x: 20, y: 361, width: 350, height: 44), CGRect(x: 20, y: 405, width: 350, height: 44)])
        XCTAssertEqual(layout.contentHeight, 469)
    }

    func testAProblemStandsBesideSendAndMovesNothing() throws {
        let plain = form(), layout = form(problem: .fixed(width: 250, height: 36))
        let form = try XCTUnwrap(layout.form)
        XCTAssertEqual(form.problem, CGRect(x: 20, y: 292, width: 258, height: 36))
        XCTAssertEqual(form.send, plain.form?.send)
        XCTAssertEqual(layout.divider, plain.divider)
        // Too many lines for Send's height: Send stays, what is under moves down.
        let long = self.form(problem: .fixed(width: 250, height: 72))
        XCTAssertEqual(long.form?.problem, CGRect(x: 20, y: 288, width: 258, height: 72))
        XCTAssertEqual(long.form?.send, plain.form?.send)
        XCTAssertEqual(long.divider.minY, 380)
    }

    /// The largest text sizes: Send leaves a problem no room beside it.
    func testAProblemStandsOverAWideSend() throws {
        let form = try XCTUnwrap(form(problem: .fixed(width: 350, height: 90), send: CGSize(width: 220, height: 60)).form)
        XCTAssertEqual(form.problem, CGRect(x: 20, y: 288, width: 350, height: 90))
        XCTAssertEqual(form.send, CGRect(x: 150, y: 390, width: 220, height: 60))
        // And where its own words are large.
        XCTAssertEqual(self.form(scale: 2, problem: .fixed(width: 350, height: 90)).form?.problem?.width, 350)
    }

    func testTheFieldLeavesRoomUnderItOnAShortScreen() {
        XCTAssertEqual(form(visible: 200).form?.field.height, 120)
        XCTAssertEqual(form(visible: 100).form?.field.height, 96)
    }

    func testTheColumnIsHeldAndCentredInAWideSheet() {
        XCTAssertEqual(form(width: 704).form?.lead, CGRect(x: 92, y: 8, width: 520, height: 44))
    }

    func testTheThankYouTakesTheFormsPlace() throws {
        let layout = FeedbackLayout(width: 390, safeArea: safe, title: .fixed(width: 110, height: 28), detail: .fixed(width: 260, height: 22),
                                    another: .fixed(width: 130, height: 44), links: [link, .fixed(width: 260, height: 40)])
        let thanks = try XCTUnwrap(layout.thanks)
        XCTAssertNil(layout.form)
        XCTAssertEqual(thanks.scene, CGRect(x: 147, y: 24, width: 96, height: 96))
        XCTAssertEqual(thanks.title, CGRect(x: 20, y: 136, width: 350, height: 28))
        XCTAssertEqual(thanks.detail, CGRect(x: 20, y: 168, width: 350, height: 22))
        XCTAssertEqual(thanks.another, CGRect(x: 130, y: 210, width: 130, height: 44))
        XCTAssertEqual(layout.divider.minY, 274)
        // Words over two lines make their link taller.
        XCTAssertEqual(layout.links.map(\.height), [44, 60])
        XCTAssertEqual(layout.contentHeight, 407)
    }
}
