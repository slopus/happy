import XCTest
@testable import HappyLayout

/// Meet your Chief of Staff's points: icon, line, one compact centred block.
final class OnboardingPointsLayoutTests: XCTestCase {
    func testOneLinePointsCentreTheirIconsAndTheBlock() {
        let layout = OnboardingPointsLayout(width: 300, words: [.fixed(width: 200, height: 24), .fixed(width: 240, height: 24)], firstLine: 24)
        XCTAssertEqual(layout.points, [
            .init(icon: CGRect(x: 0, y: 0, width: 24, height: 24), text: CGRect(x: 36, y: 0, width: 200, height: 24)),
            .init(icon: CGRect(x: 0, y: 38, width: 24, height: 24), text: CGRect(x: 36, y: 38, width: 240, height: 24)),
        ])
        XCTAssertEqual(layout.size, CGSize(width: 276, height: 62))
        XCTAssertEqual(layout.centred(in: 340, y: 10).map(\.icon.minX), [32, 32])
        XCTAssertEqual(layout.centred(in: 340, y: 10).first?.text, CGRect(x: 68, y: 10, width: 200, height: 24))
    }

    func testLargeTextWrapsUnderItsWordsWithTheIconOnTheFirstLine() {
        let wraps = Measurable { CGSize(width: min($0, 260), height: $0 < 260 ? 80 : 40) }
        let layout = OnboardingPointsLayout(width: 200, words: [wraps, .fixed(width: 100, height: 40)], firstLine: 40)
        XCTAssertEqual(layout.points[0], .init(icon: CGRect(x: 0, y: 8, width: 24, height: 24), text: CGRect(x: 36, y: 0, width: 164, height: 80)))
        XCTAssertEqual(layout.points[1].text.minY, 94)
        XCTAssertEqual(layout.points[1].icon.minY, 102)
        XCTAssertEqual(layout.size, CGSize(width: 200, height: 134))
    }

    func testAShortLineIsLoweredToTheIcon() {
        let layout = OnboardingPointsLayout(width: 300, words: [.fixed(width: 100, height: 18)], firstLine: 18)
        XCTAssertEqual(layout.points, [.init(icon: CGRect(x: 0, y: 0, width: 24, height: 24), text: CGRect(x: 36, y: 3, width: 100, height: 18))])
        XCTAssertEqual(layout.size.height, 24)
        XCTAssertEqual(OnboardingPointsLayout(width: 300, words: [], firstLine: 18).size, .zero)
    }
}

/// Meet your Chief of Staff on an iPhone 17 Pro: its 96 picture sits where
/// a 128 scene's middle is (Add a card's, the notifications ask's), not at
/// the top of the art's slot over a 40 gap, and the picture, title and
/// points block share the screen's centre line.
final class ChiefStageLayoutTests: XCTestCase {
    func testThePictureAndPointsAreCentredLikeTheOtherSteps() {
        let size = CGSize(width: 402, height: 874)
        let safeArea = LayoutInsets(top: 116, left: 0, bottom: 34, right: 0)
        func stage(art: CGFloat) -> CloudStageLayout {
            CloudStageLayout(size: size, safeArea: safeArea, art: art, title: .fixed(width: 300, height: 34), body: .fixed(width: 300, height: 24),
                             content: .fixed(width: 354, height: 100), titleLine: 34, bodyLine: 24, pinsActions: true, header: .raised,
                             scrollsHeader: true, actions: [.init(height: 50)])
        }
        let chief = stage(art: 96)
        let card = stage(art: CloudStageLayout.Metrics.scene)
        XCTAssertEqual(chief.art, CGRect(x: 153, y: 140, width: 96, height: 96))
        XCTAssertEqual(chief.art.midY, card.art.midY)
        XCTAssertEqual(chief.title, card.title)
        XCTAssertEqual(chief.title.minY - chief.art.maxY, card.title.minY - card.art.maxY + 16)
        XCTAssertEqual(chief.art.midX, size.width / 2)
        XCTAssertEqual(chief.title.midX, size.width / 2)

        let points = OnboardingPointsLayout(width: chief.content.width, words: [.fixed(width: 280, height: 24), .fixed(width: 250, height: 24)], firstLine: 24)
        let placed = points.centred(in: chief.content.width).map { $0.icon.offsetBy(dx: chief.content.minX, dy: 0) }
        XCTAssertEqual(placed[0].minX + points.size.width / 2, size.width / 2)
    }
}

final class ChiefAvatarShapeTests: XCTestCase {
    func testTheIntrosPictureIsHomesRoundedSquareScaled() {
        XCTAssertEqual(ChiefAvatarShape.radius(side: Metrics.mark), Metrics.pictureRadius)
        XCTAssertEqual(ChiefAvatarShape.radius(side: 96), 28.8, accuracy: 0.001)
    }
}
