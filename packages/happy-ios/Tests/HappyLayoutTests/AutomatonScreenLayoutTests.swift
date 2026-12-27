#if canImport(CoreGraphics)
import CoreGraphics
#endif
import HappyLayout
import XCTest

/// The automaton's card, its widgets' chrome, the canvas's buttons and
/// arrow labels, the widget layer's transform and the camera's glide, and
/// a reply's signature in its chat.
final class AutomatonScreenLayoutTests: XCTestCase {
    private func line(_ height: CGFloat) -> Measurable { .fixed(width: 100, height: height) }

    func testTheCardPlacesItsHeaderAndLog() {
        let card = AutomatonCardLayout(size: CGSize(width: 288, height: 384), name: line(20), pill: CGSize(width: 80, height: 20),
                                       title: line(22), summary: line(36), heading: line(16), log: [line(18), line(18), line(36)])
        XCTAssertEqual(card.avatar, CGRect(x: 16, y: 16, width: 48, height: 48))
        // Name and pill (44 tall) centred on the 48-point face.
        XCTAssertEqual(card.name, CGRect(x: 76, y: 18, width: 196, height: 20))
        XCTAssertEqual(card.pill, CGRect(x: 76, y: 42, width: 80, height: 20))
        XCTAssertEqual(card.title, CGRect(x: 16, y: 80, width: 256, height: 22))
        XCTAssertEqual(card.summary, CGRect(x: 16, y: 106, width: 256, height: 36))
        XCTAssertEqual(card.divider, CGRect(x: 16, y: 156, width: 256, height: 1))
        XCTAssertEqual(card.heading, CGRect(x: 16, y: 171, width: 256, height: 16))
        XCTAssertEqual(card.log, [CGRect(x: 16, y: 195, width: 256, height: 18), CGRect(x: 16, y: 219, width: 256, height: 18),
                                  CGRect(x: 16, y: 243, width: 256, height: 36)])
    }

    /// Too many lines for the card: the newest that fit, in order.
    func testTheCardDropsTheOldestLines() {
        let card = AutomatonCardLayout(size: CGSize(width: 288, height: 260), name: line(20), pill: CGSize(width: 80, height: 20),
                                       title: line(22), summary: line(36), heading: line(16), log: [line(18), line(18), line(18), line(18)])
        // From 195 to the floor at 244: two lines (18 + 6 + 18).
        XCTAssertEqual(card.log, [nil, nil, CGRect(x: 16, y: 195, width: 256, height: 18), CGRect(x: 16, y: 219, width: 256, height: 18)])
    }

    func testACardWithoutALogHasNoHeading() {
        let card = AutomatonCardLayout(size: CGSize(width: 288, height: 384), name: line(20), pill: CGSize(width: 300, height: 20),
                                       title: line(0), summary: line(18), heading: line(16), log: [])
        XCTAssertNil(card.divider)
        XCTAssertNil(card.heading)
        XCTAssertEqual(card.pill.width, 196, "never wider than the text column")
        XCTAssertEqual(card.summary, CGRect(x: 16, y: 80, width: 256, height: 18), "no gap for an empty title")
    }

    func testAWidgetWithACaptionABadgeAndAnAccessory() {
        let widget = AutomatonWidgetLayout(size: CGSize(width: 288, height: 216), caption: line(18), accessory: CGSize(width: 70, height: 20),
                                           needsInput: true, padding: 12)
        XCTAssertEqual(widget.badge, CGRect(x: 276, y: 8, width: 8, height: 8))
        XCTAssertEqual(widget.accessory, CGRect(x: 198, y: 2, width: 70, height: 20))
        XCTAssertEqual(widget.caption, CGRect(x: 4, y: 3, width: 186, height: 18))
        XCTAssertEqual(widget.body, CGRect(x: 0, y: 24, width: 288, height: 192))
        XCTAssertEqual(widget.content, CGRect(x: 12, y: 36, width: 264, height: 168))
    }

    func testAWidgetWithoutACaptionIsAllBody() {
        let widget = AutomatonWidgetLayout(size: CGSize(width: 240, height: 144), caption: nil, needsInput: true, padding: 0)
        XCTAssertNil(widget.caption)
        XCTAssertEqual(widget.body, CGRect(x: 0, y: 0, width: 240, height: 144))
        XCTAssertEqual(widget.content, widget.body)
        XCTAssertEqual(widget.badge, CGRect(x: 220, y: 12, width: 8, height: 8))
    }

    func testTheCanvasChrome() {
        let safe = LayoutInsets(top: 103, left: 0, bottom: 34, right: 0)
        XCTAssertEqual(AutomatonCanvasChrome.recenter(size: CGSize(width: 402, height: 874), safeArea: safe), CGRect(x: 342, y: 780, width: 44, height: 44))
        XCTAssertEqual(AutomatonCanvasChrome.viewport(safeArea: safe), LayoutInsets(top: 103, left: 0, bottom: 78, right: 0))
        let label = AutomatonCanvasChrome.label(middle: CGPoint(x: 100, y: 50), text: CGSize(width: 40, height: 16))
        XCTAssertEqual(label.pill, CGRect(x: 74, y: 40, width: 52, height: 20))
        XCTAssertEqual(label.text, CGRect(x: 80, y: 42, width: 40, height: 16))
    }

    /// The layer's own point `p` lands where the camera puts `p`.
    func testTheLayerTransformMatchesTheCamera() {
        let camera = CanvasCamera(scale: 0.5, offset: CGPoint(x: 40, y: -20))
        let origin = CGPoint(x: -336, y: -48)
        let transform = CanvasLayerTransform(camera: camera, origin: origin)
        XCTAssertEqual(transform, CanvasLayerTransform(camera: camera, origin: origin))
        XCTAssertEqual(transform.scale, 0.5)
        XCTAssertEqual(transform.tx, -128)
        XCTAssertEqual(transform.ty, -44)
        // A point 100 right of the layer's origin: (p - origin) * s + t.
        let p = CGPoint(x: -236, y: 52)
        XCTAssertEqual(CGPoint(x: (p.x - origin.x) * transform.scale + transform.tx, y: (p.y - origin.y) * transform.scale + transform.ty), camera.screen(p))
    }

    func testAGlideZoomsInRatioAndMovesTheCentreInALine() {
        let from = CanvasCamera(scale: 0.25, offset: CGPoint(x: 0, y: 0))
        let to = CanvasCamera(scale: 1, offset: CGPoint(x: -400, y: -200))
        let centre = CGPoint(x: 200, y: 400)
        XCTAssertEqual(CanvasCamera.blend(from: from, to: to, t: 0, centre: centre), from)
        XCTAssertEqual(CanvasCamera.blend(from: from, to: to, t: 1, centre: centre), to)
        let half = CanvasCamera.blend(from: from, to: to, t: 0.5, centre: centre)
        XCTAssertEqual(half.scale, 0.5, accuracy: 0.0001)
        // Under the centre: (800, 1600) at the start, (600, 600) at the end.
        let under = half.canvas(centre)
        XCTAssertEqual(under.x, 700, accuracy: 0.001)
        XCTAssertEqual(under.y, 1100, accuracy: 0.001)
        XCTAssertEqual(CanvasCamera.ease(0), 0)
        XCTAssertEqual(CanvasCamera.ease(0.5), 0.875)
        XCTAssertEqual(CanvasCamera.ease(2), 1)
    }

    func testAReplySignatureInTheAgentColumn() {
        let signature = AutomatonReplySignature(width: 402, name: line(20))
        XCTAssertEqual(signature.face, CGRect(x: 16, y: 8, width: 24, height: 24))
        XCTAssertEqual(signature.name, CGRect(x: 48, y: 10, width: 338, height: 20))
        XCTAssertEqual(signature.top, 38)
        let wide = AutomatonReplySignature(width: 1000, maxContentWidth: 700, name: line(20))
        XCTAssertEqual(wide.face.minX, 166)
    }
}

final class AutomatonCanvasPiecesTests: XCTestCase {
    func testAPillWithAndWithoutItsGlyph() {
        let pill = AutomatonPillLayout(label: CGSize(width: 50, height: 16), icon: true)
        XCTAssertEqual(pill.size, CGSize(width: 82, height: 22))
        XCTAssertEqual(pill.icon, CGRect(x: 8, y: 5, width: 12, height: 12))
        XCTAssertEqual(pill.label, CGRect(x: 24, y: 3, width: 50, height: 16))
        let bare = AutomatonPillLayout(label: CGSize(width: 50, height: 16), icon: false)
        XCTAssertNil(bare.icon)
        XCTAssertEqual(bare.label, CGRect(x: 8, y: 3, width: 50, height: 16))
        XCTAssertEqual(bare.size.width, 66)
    }

    func testAFileCardAcrossTheMiddle() {
        XCTAssertEqual(AutomatonWidgetLayout.fileCard(in: CGRect(x: 12, y: 36, width: 264, height: 108), height: 68), CGRect(x: 12, y: 56, width: 264, height: 68))
        XCTAssertEqual(AutomatonWidgetLayout.fileCard(in: CGRect(x: 0, y: 0, width: 100, height: 40), height: 68), CGRect(x: 0, y: 0, width: 100, height: 40))
    }

    func testGridDotsCoverTheScreen() {
        // At 100% a dot every 24 points, the first at or left of the screen's edge.
        let dots = CanvasGridDots(camera: CanvasCamera(scale: 1, offset: CGPoint(x: 30, y: -10)), size: CGSize(width: 100, height: 50))
        XCTAssertEqual(dots.first, CGPoint(x: -18, y: -10))
        XCTAssertEqual(dots.step, 24)
        XCTAssertEqual(dots.columns, 6)
        XCTAssertEqual(dots.rows, 4)
        // At 25% the pitch doubles once: 48 canvas points, 12 on screen.
        let far = CanvasGridDots(camera: CanvasCamera(scale: 0.25, offset: .zero), size: CGSize(width: 100, height: 50))
        XCTAssertEqual(far.step, 12)
        XCTAssertEqual(far.first, .zero)
    }
}
