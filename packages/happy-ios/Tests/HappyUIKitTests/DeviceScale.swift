#if canImport(UIKit)
import UIKit

/// The pixels of the screen the tests run on: 3 on an iPhone, 2 on an iPad.
/// UIKit rounds text and frames in a window to these whatever a trait says.
@MainActor var deviceScale: CGFloat { UIScreen.main.scale }
#endif
