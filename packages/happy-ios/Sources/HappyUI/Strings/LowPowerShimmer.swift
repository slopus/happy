import Foundation
import HappyCore

extension Strings {
    /// Settings › Appearance › Shimmer in Low Power Mode (`LowPowerShimmer`).
    /// Not in happy-app's catalogs: every language's are in
    /// `TranslationCatalog.nativeSources` (`lowPowerShimmerSources`).
    enum LowPowerShimmer {
        static var title: String { L.native_lowPowerShimmer_title }
        static var description: String {
            L.native_lowPowerShimmer_description
        }
    }
}
