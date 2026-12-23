import XCTest
@testable import HappyLayout

final class StickerMessageLayoutTests: XCTestCase {
    private let square = CGSize(width: 512, height: 512)
    private let status = MessageStatusLayout(time: CGSize(width: 30, height: 13))

    func testTheReadersOwnEndsWhereTheirBubblesDo() {
        let layout = StickerMessageLayout(width: 402, sizes: [square], own: true, faces: false, delivery: status, top: 4, bottom: 4)
        XCTAssertEqual(layout.stickers, [CGRect(x: 210, y: 6, width: 180, height: 180)])
        XCTAssertEqual(layout.size, CGSize(width: 402, height: 192))
        XCTAssertNil(layout.name)
        XCTAssertNil(layout.face)
        XCTAssertEqual(layout.frame, CGRect(x: 204, y: 0, width: 192, height: 192))
        let pill = status.pill(over: layout.stickers[0])
        XCTAssertEqual(layout.pill, pill.pill)
        XCTAssertEqual(layout.delivery, pill.frame)
    }

    func testAnothersStandsPastTheirFaceUnderTheirName() {
        let layout = StickerMessageLayout(width: 402, sizes: [CGSize(width: 512, height: 256)], own: false, faces: true, name: CGSize(width: 60, height: 18), showsFace: true,
                                          delivery: MessageStatusLayout(time: CGSize(width: 30, height: 13), marks: false), top: 4, bottom: 4)
        XCTAssertEqual(layout.name, CGRect(x: 48, y: 4, width: 60, height: 18))
        XCTAssertEqual(layout.stickers, [CGRect(x: 48, y: 28, width: 180, height: 90)])
        XCTAssertEqual(layout.face, CGRect(x: 12, y: 90, width: 28, height: 28))
        XCTAssertEqual(layout.size.height, 124)
    }

    /// What it answers or was forwarded from is over it, on its side, and lifts with it.
    func testItsQuoteIsInASmallBubbleOverIt() throws {
        func line(_ width: CGFloat) -> Measurable { Measurable { room in CGSize(width: min(width, room), height: 18) } }
        let lead = try XCTUnwrap(MessageLead(forwarded: line(120), quote: .init(author: line(60), words: line(900), showsThumbnail: true)))
        for own in [true, false] {
            let layout = StickerMessageLayout(width: 402, sizes: [square], own: own, faces: false, lead: lead, delivery: status, top: 4, bottom: 4)
            let (box, quote, forwarded) = (try XCTUnwrap(layout.lead), try XCTUnwrap(layout.quote), try XCTUnwrap(layout.forwarded))
            XCTAssertEqual(box.minY, 4)
            XCTAssertEqual(box.width, StickerMetrics.leadWidth)
            XCTAssertEqual(own ? box.maxX : box.minX, own ? layout.stickers[0].maxX : layout.stickers[0].minX)
            XCTAssertEqual(layout.stickers[0].minY, box.maxY + StickerMetrics.leadGap)
            for frame in [quote.box, forwarded, quote.words] { XCTAssertTrue(box.contains(frame), "\(frame) in \(box)") }
            XCTAssertGreaterThanOrEqual(quote.box.minY, forwarded.maxY)
            XCTAssertTrue(layout.frame.contains(box))
        }
        let short = try XCTUnwrap(MessageLead(forwarded: line(50), quote: nil))
        let layout = StickerMessageLayout(width: 402, sizes: [square], own: true, faces: false, lead: short, top: 4, bottom: 4)
        XCTAssertEqual(layout.lead?.size, CGSize(width: 70, height: 30))
        XCTAssertNil(layout.quote)
    }

    func testANarrowOnesPillStaysOnItsSide() throws {
        let layout = StickerMessageLayout(width: 402, sizes: [CGSize(width: 64, height: 512)], own: false, faces: false, delivery: status, top: 4, bottom: 4)
        XCTAssertEqual(layout.stickers[0].size, CGSize(width: 23, height: 180))
        let (pill, delivery) = (try XCTUnwrap(layout.pill), try XCTUnwrap(layout.delivery))
        XCTAssertEqual(pill.minX, 20)
        let plain = status.pill(over: layout.stickers[0])
        XCTAssertEqual(delivery.minX - pill.minX, plain.frame.minX - plain.pill.minX)
        XCTAssertTrue(layout.frame.contains(pill))
    }

    func testAShortOneStillHoldsItsFace() {
        let layout = StickerMessageLayout(width: 402, sizes: [CGSize(width: 512, height: 32)], own: false, faces: true, showsFace: true, top: 1, bottom: 1)
        XCTAssertEqual(layout.stickers[0], CGRect(x: 48, y: 6, width: 180, height: 11))
        XCTAssertEqual(layout.face, CGRect(x: 12, y: 6, width: 28, height: 28))
        XCTAssertEqual(layout.size.height, 40)
        XCTAssertNil(layout.pill)
    }

    /// Nothing of its line or shadow is cut off by the row.
    func testItsDrawingIsInsideTheRow() {
        for own in [false, true] {
            for (top, bottom) in [(1.0, 1.0), (4.0, 4.0)] {
                let layout = StickerMessageLayout(width: 320, sizes: [square, CGSize(width: 300, height: 512)], own: own, faces: true, delivery: status, top: top, bottom: bottom)
                for sticker in layout.stickers {
                    XCTAssertTrue(CGRect(origin: .zero, size: layout.size).contains(StickerLayout.drawing(sticker)))
                }
                XCTAssertEqual(layout.stickers[1].minY - layout.stickers[0].maxY, StickerMetrics.gap)
            }
        }
    }

    func testAnAgentsStandsAtItsColumnsLeft() {
        let layout = MessageLayout.agent(width: 402, parts: [.sticker(square), .sticker(CGSize(width: 512, height: 256))])
        XCTAssertEqual(layout.parts, [.sticker(CGRect(x: 16, y: 8, width: 180, height: 180)), .sticker(CGRect(x: 16, y: 196, width: 180, height: 90))])
        XCTAssertEqual(layout.size.height, 294)
    }
}
