#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A picture that isn't square, cropped to a square before it is uploaded
/// (`SquareCropLayout`): it pans and pinches under the window, always
/// covering it; Choose sends exactly the square it shows, at most 1024
/// pixels a side, and Cancel sends nothing.
final class SquareCropViewController: UIViewController, UIScrollViewDelegate {
    private let picture: UIImage
    private let maxSide: CGFloat
    private let chosen: (UIImage) -> Void
    private let scroll = UIScrollView()
    private let imageView = UIImageView()
    private let dim = CAShapeLayer()
    private let border = CAShapeLayer()
    private let cancel = UIButton(type: .system)
    private let choose = UIButton(type: .system)
    private var placedFor: CGFloat = 0

    /// `picture` is upright, at scale 1: a point is a pixel.
    init(picture: UIImage, maxSide: CGFloat = SquareCropLayout.Metrics.maxSide, chosen: @escaping (UIImage) -> Void) {
        self.picture = picture
        self.maxSide = maxSide
        self.chosen = chosen
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        overrideUserInterfaceStyle = .dark
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var prefersStatusBarHidden: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        view.accessibilityIdentifier = "square-crop"
        scroll.delegate = self
        scroll.clipsToBounds = false
        scroll.showsHorizontalScrollIndicator = false
        scroll.showsVerticalScrollIndicator = false
        scroll.decelerationRate = .fast
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.bouncesZoom = true
        imageView.image = picture
        scroll.addSubview(imageView)
        view.addSubview(scroll)
        dim.fillRule = .evenOdd
        dim.fillColor = UIColor.black.withAlphaComponent(0.6).cgColor
        view.layer.addSublayer(dim)
        border.fillColor = nil
        border.strokeColor = UIColor.white.withAlphaComponent(0.9).cgColor
        border.lineWidth = 1
        view.layer.addSublayer(border)
        for (button, title, identifier, bold) in [(cancel, Strings.PhotoEditor.cancel, "square-crop-cancel", false), (choose, Strings.SquareCrop.choose, "square-crop-choose", true)] {
            button.setTitle(title, for: .normal)
            button.setTitleColor(.white, for: .normal)
            button.titleLabel?.font = .preferredFont(forTextStyle: bold ? .headline : .body)
            button.titleLabel?.adjustsFontForContentSizeCategory = true
            button.accessibilityIdentifier = identifier
            view.addSubview(button)
        }
        cancel.contentHorizontalAlignment = .leading
        choose.contentHorizontalAlignment = .trailing
        cancel.addAction(UIAction { [weak self] _ in self?.dismiss(animated: true) }, for: .primaryActionTriggered)
        choose.addAction(UIAction { [weak self] _ in self?.chooseTapped() }, for: .primaryActionTriggered)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let layout = SquareCropLayout(size: view.bounds.size, safe: LayoutInsets(view.safeAreaInsets))
        cancel.frame = layout.cancel
        choose.frame = layout.choose
        let window = layout.window
        let outside = UIBezierPath(rect: view.bounds)
        outside.append(UIBezierPath(rect: window))
        dim.path = outside.cgPath
        border.path = UIBezierPath(rect: window.insetBy(dx: 0.5, dy: 0.5)).cgPath
        guard window.width > 0, placedFor != window.width else { return }
        // The picture covering the window, centred; again when the window changes size.
        placedFor = window.width
        let size = picture.size
        scroll.frame = window
        scroll.zoomScale = 1
        imageView.frame = CGRect(origin: .zero, size: size)
        scroll.contentSize = size
        let cover = SquareCrop.coverZoom(size, side: window.width)
        scroll.minimumZoomScale = cover
        scroll.maximumZoomScale = cover * SquareCropLayout.Metrics.maxZoom
        scroll.zoomScale = cover
        scroll.contentOffset = SquareCrop.centred(size, side: window.width)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

    /// The square the window shows, in the picture's pixels.
    var visible: CGRect {
        SquareCrop.visible(picture.size, side: scroll.bounds.width, zoom: scroll.zoomScale, offset: scroll.contentOffset)
    }

    private func chooseTapped() {
        let crop = visible
        let picture = picture, side = SquareCrop.output(crop.width, maxSide: maxSide)
        choose.isEnabled = false
        Task { [weak self] in
            let square = await Task.detached { Self.render(picture, crop: crop, side: side) }.value
            guard let self else { return }
            dismiss(animated: true) { [chosen] in chosen(square) }
        }
    }

    /// `crop` of `picture`, drawn `side` pixels square.
    nonisolated static func render(_ picture: UIImage, crop: CGRect, side: CGFloat) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let scale = crop.width > 0 ? side / crop.width : 1
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
            picture.draw(in: CGRect(x: -crop.minX * scale, y: -crop.minY * scale, width: picture.size.width * scale, height: picture.size.height * scale))
        }
    }

    /// A square picture as it goes up: at most `maxSide` pixels a side.
    nonisolated static func shrunk(_ picture: UIImage, maxSide: CGFloat) -> UIImage {
        let side = SquareCrop.output(min(picture.size.width, picture.size.height), maxSide: maxSide)
        guard side < picture.size.width else { return picture }
        return render(picture, crop: CGRect(origin: .zero, size: CGSize(width: picture.size.width, height: picture.size.width)), side: side)
    }
}
#endif
