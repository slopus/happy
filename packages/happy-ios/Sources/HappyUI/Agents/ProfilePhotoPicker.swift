#if canImport(UIKit)
import HappyCore
import HappyLayout
import ImageIO
import UIKit

/// The app's photo picker (`LibraryPicker`) for an avatar, wherever one is
/// set (a profile, a bot, a task, Space, channel or artifact, a new
/// server): one photo, decoded off the main thread, then the crop held square
/// (`PhotoCropViewController`) for the person to choose its square; what
/// they chose, at most `maxSide` pixels, is handed to `picked`. A picture
/// already square skips the crop. Cancelling the crop sets nothing.
@MainActor
final class ProfilePhotoPicker {
    private let picked: (UIImage) -> Void
    private let maxSide: CGFloat
    /// What the picker was opened from, where the crop opens after it.
    private weak var controller: UIViewController?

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
        LibraryPicker.present(from: controller, options: .init(limit: 1, videos: false)) { [weak self] choices in
            guard let choice = choices.first else { return }
            Task { [weak self] in
                guard let pick = await choice(), case .image(let data, _) = pick.media, let image = await Self.decode(data) else {
                    self?.unreadable()
                    return
                }
                self?.crop(image)
            }
        }
    }

    private func unreadable() {
        guard let controller, controller.presentedViewController == nil else { return }
        Alerts.show(Strings.Common.error, Strings.Library.couldntRead, on: controller)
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

    /// The photo upright and at most 2048 pixels, off the main thread.
    private static func decode(_ data: Data) async -> UIImage? {
        await Task.detached(priority: .userInitiated) {
            guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 2048,
            ]
            return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary).map { UIImage(cgImage: $0) }
        }.value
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
#endif
