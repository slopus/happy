#if canImport(UIKit)
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// The "+" menu's gallery as the picker of every other place: one photo for
/// an avatar, any number of photos and videos for a vault.
///
/// With `HAPPY_PREVIEW_DIR` set, each is kept there as a PNG.
@MainActor
final class HostedLibraryPickerTests: XCTestCase {
    private var window: UIWindow?
    private var root: UIViewController!

    override func tearDown() async throws {
        AttachMenuEnvironment.library = { PhotoKitAttachLibrary() }
        AttachMenuEnvironment.camera = { UIImagePickerController.isSourceTypeAvailable(.camera) }
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    private func open(_ library: FixtureAttachLibrary) async throws {
        AttachMenuEnvironment.library = { library }
        AttachMenuEnvironment.camera = { true }
        root = UIViewController()
        root.view.backgroundColor = .systemBackground
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: root)
    }

    private func views(_ view: UIView) -> [UIView] { [view] + view.subviews.flatMap(views) }

    private func wait(_ seconds: Double = 10, file: StaticString = #filePath, line: UInt = #line, _ condition: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(seconds)
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition(), "never reached the expected state", file: file, line: line)
    }

    private func shown(_ id: String, in root: UIView) -> UIView? {
        views(root).first { view in
            view.accessibilityIdentifier == id && view.window != nil && sequence(first: view, next: \.superview).allSatisfy { !$0.isHidden && $0.alpha > 0.01 }
        }
    }

    private func keep(_ name: String) throws {
        guard let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"], let window else { return }
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try image.pngData()?.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
    }

    /// One photo: no videos, no circles, no Files; the photo tapped is it.
    func testOnePhotoIsChosenWithATap() async throws {
        try await open(FixtureAttachLibrary(access: .authorized, count: 30))
        var chosen: [LibraryChoice] = []
        let sheet = LibraryPicker.present(from: root, options: .init(limit: 1, videos: false)) { chosen += $0 }
        try await wait { sheet.feed.count > 0 && sheet.grid.visibleCells.count > 5 }
        try await Task.sleep(for: .milliseconds(600))
        let cells = sheet.grid.visibleCells.compactMap { $0 as? AttachGridCell }
        XCTAssertTrue(cells.allSatisfy { $0.accessibilityLabel?.hasPrefix("Video") != true }, "a video among photos")
        XCTAssertTrue(cells.allSatisfy { $0.check.isHidden || $0.check.alpha == 0 }, "a circle where one tap picks")
        XCTAssertNil(shown("attach-tab-files", in: sheet.view))
        XCTAssertNotNil(shown("attach-camera", in: sheet.view))
        try keep("single-photo-picker")
        let id = sheet.library.item(at: 0)?.id
        sheet.feed.onOpen?(0)
        try await wait { chosen.count == 1 && self.root.presentedViewController == nil }
        let choice = try XCTUnwrap(chosen.first)
        let pick = await choice()
        XCTAssertEqual(pick?.assetIdentifier, id)
        guard case .image = pick?.media else { return XCTFail("not a photo") }
    }

    /// The camera's first shot is the one photo, both screens gone.
    func testTheFirstShotIsTheOnePhoto() async throws {
        let engine = FixtureCamera()
        AttachMenuEnvironment.cameraEngine = { engine }
        defer { AttachMenuEnvironment.cameraEngine = { CameraEnvironment.engine() } }
        try await open(FixtureAttachLibrary(access: .authorized, count: 6))
        var chosen: [LibraryChoice] = []
        let sheet = LibraryPicker.present(from: root, options: .init(limit: 1, videos: false)) { chosen += $0 }
        try await wait { sheet.cameraTile.live }
        sheet.cameraTile.sendActions(for: .touchUpInside)
        try await wait { (sheet.presentedViewController as? CameraViewController)?.phase == .live }
        (sheet.presentedViewController as? CameraViewController)?.shutter.sendActions(for: .touchUpInside)
        try await wait { chosen.count == 1 && self.root.presentedViewController == nil }
        let choice = try XCTUnwrap(chosen.first)
        let pick = await choice()
        XCTAssertNotNil(pick)
    }

    /// An avatar's photo goes from the picker to the square it is set as.
    func testAProfilePhotoComesBackSquare() async throws {
        try await open(FixtureAttachLibrary(access: .authorized, count: 6))
        var picture: UIImage?
        let picker = ProfilePhotoPicker { picture = $0 }
        picker.present(from: root)
        try await wait { self.root.presentedViewController is AttachSheetViewController }
        let sheet = try XCTUnwrap(root.presentedViewController as? AttachSheetViewController)
        try await wait { sheet.feed.count > 0 }
        sheet.feed.onOpen?(0)
        try await wait { picture != nil || self.root.presentedViewController is PhotoCropViewController }
        if let crop = root.presentedViewController as? PhotoCropViewController {
            try await Task.sleep(for: .milliseconds(500))
            try XCTUnwrap(views(crop.view).compactMap { $0 as? UIControl }.first { $0.accessibilityIdentifier == "photo-crop-done" }).sendActions(for: .touchUpInside)
        }
        try await wait { picture != nil }
        XCTAssertEqual(picture?.size.width, picture?.size.height)
    }

    /// One that isn't square is cropped first, over where it was asked for.
    func testATallProfilePhotoIsCroppedAfterThePicker() async throws {
        let engine = FixtureCamera()
        AttachMenuEnvironment.cameraEngine = { engine }
        defer { AttachMenuEnvironment.cameraEngine = { CameraEnvironment.engine() } }
        try await open(FixtureAttachLibrary(access: .authorized, count: 6))
        var picture: UIImage?
        let picker = ProfilePhotoPicker { picture = $0 }
        picker.present(from: root)
        let sheet = try XCTUnwrap(root.presentedViewController as? AttachSheetViewController)
        try await wait { sheet.feed.count > 0 }
        sheet.edits.add(shot: CameraPhoto(data: FixtureCamera.jpeg, ratio: 16.0 / 9.0)) { id in
            if let id { sheet.edits.onEdited?(id) }
        }
        try await wait { sheet.feed.count > 6 || !sheet.edits.shotsTaken.isEmpty }
        try await wait { sheet.library.item(at: 0)?.id == sheet.edits.shotsTaken.first }
        sheet.feed.onOpen?(0)
        try await wait { self.root.presentedViewController is PhotoCropViewController }
        XCTAssertNil(picture, "set before it was cropped")
        let crop = try XCTUnwrap(root.presentedViewController as? PhotoCropViewController)
        try await Task.sleep(for: .milliseconds(600))
        try keep("profile-crop")
        try XCTUnwrap(views(crop.view).compactMap { $0 as? UIControl }.first { $0.accessibilityIdentifier == "photo-crop-done" }).sendActions(for: .touchUpInside)
        try await wait { picture != nil && self.root.presentedViewController == nil }
        XCTAssertEqual(picture?.size.width, picture?.size.height)
    }

    /// A vault's: photos and videos, as many as wanted, in the order picked.
    func testManyComeInTheOrderPicked() async throws {
        try await open(FixtureAttachLibrary(access: .authorized, count: 30))
        var chosen: [LibraryChoice] = []
        let sheet = LibraryPicker.present(from: root, options: .init(limit: .max)) { chosen += $0 }
        try await wait { sheet.feed.count == 30 }
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertNil(shown("attach-tab-files", in: sheet.view))
        for id in ["fixture-1", "fixture-0"] { XCTAssertTrue(sheet.toggle(id)) }
        try await Task.sleep(for: .milliseconds(500))
        try keep("vault-picker")
        try XCTUnwrap(shown("attach-count", in: sheet.view) as? UIControl).sendActions(for: .touchUpInside)
        try await wait { chosen.count == 2 }
        var ids: [String?] = []
        for choice in chosen {
            let pick = await choice()
            ids.append(pick?.assetIdentifier)
            if let pick { LibraryPicker.discard([pick]) }
        }
        XCTAssertEqual(ids, ["fixture-1", "fixture-0"])
    }
}
#endif
