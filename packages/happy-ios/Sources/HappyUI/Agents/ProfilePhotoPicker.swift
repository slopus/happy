#if canImport(UIKit)
import HappyCore
import HappyLayout
import ImageIO
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The system's photo picker for a picture of a person, a bot, a task, a
/// Space, a channel or an artifact: one image, decoded off the main
/// thread; one that isn't square is cropped by the person first
/// (`SquareCropViewController`), never cut for them. What `picked` gets is
/// square, at most `maxSide` pixels a side.
final class ProfilePhotoPicker: NSObject, PHPickerViewControllerDelegate {
    private let picked: (UIImage) -> Void
    private let maxSide: CGFloat
    private weak var host: UIViewController?

    /// `maxSide`: a person's picture is 512 (`ProfilePhotoCrop`); a task's,
    /// Space's, channel's or artifact's up to 1024.
    init(maxSide: CGFloat = ProfilePhotoCrop.maxSide, picked: @escaping (UIImage) -> Void) {
        self.maxSide = maxSide
        self.picked = picked
    }

    func present(from controller: UIViewController) {
        guard controller.presentedViewController == nil else { return }
        host = controller
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        configuration.selectionLimit = 1
        configuration.preferredAssetRepresentationMode = .current
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        controller.present(picker, animated: true)
    }

    nonisolated func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        let item = results.first.map { PickedPhoto(provider: $0.itemProvider) }
        MainActor.assumeIsolated {
            picker.dismiss(animated: true)
            guard let item else { return }
            Task { [weak self] in
                guard let image = await Self.load(item) else { return }
                self?.take(image)
            }
        }
    }

    /// A square one goes as it is; another is cropped first, over the
    /// screen it was chosen from, once the picker has gone.
    private func take(_ image: UIImage) {
        let maxSide = maxSide
        guard !SquareCrop.isSquare(image.size) else {
            Task { [weak self] in
                let square = await Task.detached { SquareCropViewController.shrunk(image, maxSide: maxSide) }.value
                self?.picked(square)
            }
            return
        }
        guard let host else { return }
        let crop = SquareCropViewController(picture: image, maxSide: maxSide) { [weak self] in self?.picked($0) }
        Task { @MainActor in
            // The picker's own dismissal ends first.
            for _ in 0..<40 where host.presentedViewController != nil { try? await Task.sleep(for: .milliseconds(50)) }
            host.present(crop, animated: true)
        }
    }

    /// The picker's file only lives inside its callback, so it is decoded
    /// upright there, off the main thread, at most 2048 pixels a side.
    private nonisolated static func load(_ item: PickedPhoto) async -> UIImage? {
        await withCheckedContinuation { continuation in
            _ = item.provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { @Sendable url, _ in
                guard let url, let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return continuation.resume(returning: nil) }
                let options: [CFString: Any] = [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: 2048,
                ]
                guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return continuation.resume(returning: nil) }
                continuation.resume(returning: UIImage(cgImage: image))
            }
        }
    }

    /// A picture as it is sent: JPEG, made off the main thread.
    static func jpeg(_ image: UIImage) async -> Data? {
        await Task.detached { image.jpegData(compressionQuality: 0.85) }.value
    }
}

/// The picker's item. NSItemProvider is safe to hand across threads (its
/// loads call back on their own queues), but this SDK doesn't mark it
/// Sendable.
private struct PickedPhoto: @unchecked Sendable {
    let provider: NSItemProvider
}
#endif
