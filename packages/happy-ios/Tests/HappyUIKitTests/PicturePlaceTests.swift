#if canImport(UIKit)
import HappyCore
@testable import HappyDrawing
import UIKit
import XCTest

/// Which pictures `PictureQueue` reads first: the ones the person can see.
@MainActor
final class PicturePlaceTests: XCTestCase {
    private func window() -> (UIWindow, UIScrollView) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
        let list = UIScrollView(frame: window.bounds)
        list.contentSize = CGSize(width: 400, height: 4000)
        window.addSubview(list)
        window.isHidden = false
        return (window, list)
    }

    func testAViewScrolledIntoTheWindowIsVisible() {
        let (window, list) = window()
        defer { window.isHidden = true }
        let near = UIImageView(frame: CGRect(x: 10, y: 100, width: 40, height: 40))
        let far = UIImageView(frame: CGRect(x: 10, y: 2000, width: 40, height: 40))
        list.addSubview(near)
        list.addSubview(far)
        XCTAssertEqual(Images.place(of: near), .visible)
        XCTAssertEqual(Images.place(of: far), .nearby)
        // The queue asks again when a place frees up: scrolling changes the answer.
        list.contentOffset.y = 1800
        XCTAssertEqual(Images.place(of: near), .nearby)
        XCTAssertEqual(Images.place(of: far), .visible)
    }

    func testAViewNobodySeesIsNearby() {
        XCTAssertEqual(Images.place(of: nil), .nearby)
        XCTAssertEqual(Images.place(of: UIImageView(frame: CGRect(x: 0, y: 0, width: 40, height: 40))), .nearby)
        let (window, list) = window()
        defer { window.isHidden = true }
        let view = UIImageView(frame: CGRect(x: 10, y: 100, width: 40, height: 40))
        list.addSubview(view)
        list.isHidden = true
        XCTAssertEqual(Images.place(of: view), .nearby)
    }

    func testAViewNotLaidOutYetCountsWhereItStands() {
        let (window, list) = window()
        defer { window.isHidden = true }
        let view = UIImageView()
        list.addSubview(view)
        XCTAssertEqual(Images.place(of: view), .visible)
    }
}
#endif
