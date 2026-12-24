#if canImport(UIKit)
import HappyCore
import HappyLayout
import ImageIO
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The system's photo picker for an avatar, wherever one is set (a
/// profile, a bot, a task, Space, channel or artifact, a new server): one
/// image, decoded off the main thread, then the crop held square
/// (`PhotoCropViewController`) for the person to choose its square; what
/// they chose, at most `maxSide` pixels, is handed to `picked`. A picture
/// already square skips the crop. Cancelling the crop sets nothing.
final class ProfilePhotoPicker: NSObject, PHPickerViewControllerDelegate {
    private let picked: (UIImage) -> Void
    private let maxSide: CGFloat
    /// What the picker was opened from, where the crop opens after it.
    private weak var controller: UIViewController?
    /// The picker is still going away: a picture read by then waits for it.
    private var closing = false
    private var pending: UIImage?

    /// A task's, Space's, channel's or artifact's picture goes up at up to
    /// 1024 pixels; a person's or a bot's at `ProfilePhotoCrop.maxSide`.
    static let entityMaxSide: CGFloat = 1024

    init(maxSide: CGFloat = ProfilePhotoCrop.maxSide, picked: @escaping (UIImage) -> Void) {
        self.maxSide = maxSide
        self.picked = picked
    }

    func present(from controller: UIViewController) {
        guard controller.presentedViewController == nil else { return }
        self.controller = controller
        pending = nil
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
            closing = true
            picker.dismiss(animated: true) { [weak self] in self?.closed() }
            guard let item else { return }
            Task { [weak self] in
                guard let image = await Self.load(item) else { return }
                self?.loaded(image)
            }
        }
    }

    private func closed() {
        closing = false
        if let pending {
            self.pending = nil
            crop(pending)
        }
    }

    private func loaded(_ image: UIImage) {
        if closing { pending = image } else { crop(image) }
    }

    /// The crop, held square, over what the picker opened from; its square,
    /// rendered and shrunk off the main thread, is what is picked.
    private func crop(_ image: UIImage) {
        let edit = PhotoEdit(canvas: PhotoEdit.canvas(for: image))
        // Already square: nothing to choose.
        guard image.size.width.rounded() != image.size.height.rounded() else { return finish(image, edit) }
        guard let controller, controller.presentedViewController == nil else { return }
        let crop = PhotoCropViewController(picture: image, edit: edit, locked: .square)
        crop.onDone = { [weak self, weak crop] chosen in
            crop?.dismiss(animated: true)
            var cropped = edit
            cropped.crop = chosen
            self?.finish(image, cropped)
        }
        crop.onCancel = { [weak crop] in crop?.dismiss(animated: true) }
        controller.present(crop, animated: true)
    }

    /// The square chosen, rendered and shrunk off the main thread, picked.
    private func finish(_ image: UIImage, _ edit: PhotoEdit) {
        let maxSide = maxSide
        Task { [weak self] in
            let square = await Task.detached(priority: .userInitiated) {
                let rendered = PhotoEditRenderer.render(image, edit, maxPixels: maxSide)
                return maxSide > ProfilePhotoCrop.maxSide ? rendered : ProfileSource.prepare(rendered)
            }.value
            self?.picked(square)
        }
    }

    /// The picker's file only lives inside its callback, so it is decoded
    /// there, upright and at most 2048 pixels, off the main thread.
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

    /// A picture as it is sent: JPEG, made off the main thread. The crop
    /// has made it square; should anything hand over one that is not, it
    /// goes up as its middle square all the same (`ProfileSource.prepare`).
    static func jpeg(_ image: UIImage) async -> Data? {
        await Task.detached {
            let square = image.size.width == image.size.height ? image : ProfileSource.prepare(image)
            return square.jpegData(compressionQuality: 0.85)
        }.value
    }
}

/// The picker's item. NSItemProvider is safe to hand across threads (its
/// loads call back on their own queues), but this SDK doesn't mark it
/// Sendable.
private struct PickedPhoto: @unchecked Sendable {
    let provider: NSItemProvider
}
#endif
