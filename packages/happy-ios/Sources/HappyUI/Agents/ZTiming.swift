#if canImport(UIKit)
import UIKit
@MainActor enum ZTiming {
    static var lines: [String] = []
    static func time<T>(_ name: String, _ work: () -> T) -> T {
        let at = CACurrentMediaTime(); let result = work(); let took = (CACurrentMediaTime() - at) * 1000
        if took > 2 { lines.append(String(format: "%.3f %@ %.1f ms", at, name, took)); try? lines.joined(separator: "\n").write(to: URL.documentsDirectory.appendingPathComponent("timing.txt"), atomically: true, encoding: .utf8) }
        return result
    }
}
#endif
