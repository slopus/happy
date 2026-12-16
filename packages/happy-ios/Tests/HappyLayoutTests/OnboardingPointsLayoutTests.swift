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

final class ChiefAvatarShapeTests: XCTestCase {
    func testTheIntrosPictureIsHomesRoundedSquareScaled() {
        XCTAssertEqual(ChiefAvatarShape.radius(side: Metrics.mark), Metrics.pictureRadius)
        XCTAssertEqual(ChiefAvatarShape.radius(side: 96), 28.8, accuracy: 0.001)
    }
}
