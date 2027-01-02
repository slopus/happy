#if !SWIFT_PACKAGE
import Foundation

/// SwiftPM generates this for its own build of these tests. In the Xcode
/// project's (`project.yml`) the fixtures are in the test bundle itself.
extension Bundle {
    static let module = Bundle(for: InTestBundle.self)
}

private final class InTestBundle {}
#endif
