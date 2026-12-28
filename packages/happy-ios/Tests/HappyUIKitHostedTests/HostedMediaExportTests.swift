#if canImport(UIKit)
import AVFoundation
@testable import HappyUI
import Photos
import UIKit
import XCTest

/// Save to Photos against the real library: Photos runs the change block on
/// its own queue, where a main-actor isolated one crashes the app. Run on a
/// throwaway simulator with full Photos access granted to the UIKit test host.
@MainActor
final class HostedMediaExportTests: XCTestCase {
    func testSavesAPhoto() async throws {
        let url = try file("png")
        let image = UIGraphicsImageRenderer(size: CGSize(width: 32, height: 32)).image { context in
            UIColor.systemBlue.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 32, height: 32))
        }
        try XCTUnwrap(image.pngData()).write(to: url)
        try await assertSaves(url, as: .image)
    }

    func testSavesAVideo() async throws {
        let url = try file("mov")
        try await makeVideo(at: url)
        try await assertSaves(url, as: .video)
    }

    private func assertSaves(_ url: URL, as type: PHAssetMediaType) async throws {
        try XCTSkipUnless(PHPhotoLibrary.authorizationStatus(for: .readWrite) == .authorized,
            "Grant full Photos access to the test host on a throwaway simulator")
        let host = UIViewController()
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: host)
        defer { window.isHidden = true }
        let before = PHAsset.fetchAssets(with: type, options: nil).count
        await MediaExport.perform(.saveToPhotos, url: url, host: host, source: host.view, rect: host.view.bounds)
        XCTAssertNil(host.presentedViewController, "Saving showed an error")
        XCTAssertEqual(PHAsset.fetchAssets(with: type, options: nil).count, before + 1)
    }

    private func file(_ ext: String) throws -> URL {
        let url = TestScratch.directory.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func makeVideo(at url: URL) async throws {
        let writer = try AVAssetWriter(outputURL: url, fileType: .mov)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 32, AVVideoHeightKey: 32])
        let buffers = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input,
            sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
        writer.add(input)
        XCTAssertTrue(writer.startWriting())
        writer.startSession(atSourceTime: .zero)
        var buffer: CVPixelBuffer?
        XCTAssertEqual(CVPixelBufferCreate(kCFAllocatorDefault, 32, 32, kCVPixelFormatType_32BGRA, nil, &buffer), kCVReturnSuccess)
        let deadline = ContinuousClock.now + .seconds(15)
        while !input.isReadyForMoreMediaData, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(25)) }
        XCTAssertTrue(buffers.append(try XCTUnwrap(buffer), withPresentationTime: .zero))
        writer.endSession(atSourceTime: CMTime(value: 1, timescale: 1))
        input.markAsFinished()
        await writer.finishWriting()
        XCTAssertEqual(writer.status, .completed, "\(String(describing: writer.error))")
    }
}
#endif
