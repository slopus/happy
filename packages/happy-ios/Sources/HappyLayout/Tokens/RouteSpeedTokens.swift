import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

extension PickerMetrics {
    /// The effort list with its Harness section or the line saying Fast
    /// isn't offered: a route's name and its speeds side by side, as wide
    /// as a phone allows less its margins.
    public static let harnessMaxWidth: CGFloat = 340
}
