import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Happy Cloud's mark: a cloud with the Happy H cut out of it, as Happy
/// Desktop draws it on Resume mobile onboarding and as the liquid metal
/// cloud's outline (`Resources/LiquidMetal/cloud.svg`). Filled even-odd,
/// in the ink of the words beside it.
public enum HappyCloudMark {
    public static let viewBox = CGRect(x: 0, y: 0, width: 1000, height: 1000)
    public static let path = (try? VectorPath(svg: data)) ?? VectorPath()

    static let data = "M217.20 786.40L755.35 786.40A219.65 219.65 0 0 0 801.54 352.00A63.15 63.15 0 0 1 754.98 310.44A295.16 295.16 0 0 0 182.64 366.29A63.15 63.15 0 0 1 144.06 416.46A192.20 192.20 0 0 0 217.20 786.40ZM393.40 378.18L459.39 378.18L459.39 459.39L540.61 459.39L540.61 378.18L606.60 378.18A15.23 15.23 0 0 1 621.83 393.40L621.83 606.60A15.23 15.23 0 0 1 606.60 621.83L540.61 621.83L540.61 540.61L459.39 540.61L459.39 621.83L393.40 621.83A15.23 15.23 0 0 1 378.18 606.60L378.18 393.40A15.23 15.23 0 0 1 393.40 378.18Z"
}
