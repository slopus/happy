#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore

/// Pinned messages on `ClusterServer` (`-pins 1|3`): the capability, and as
/// many pins on every conversation, a channel's and an agent's alike.
enum ClusterPins {
    private static let count: Int? = {
        let arguments = ProcessInfo.processInfo.arguments
        return arguments.firstIndex(of: "-pins").map { arguments.indices.contains($0 + 1) ? Int(arguments[$0 + 1]) ?? 3 : 3 }
    }()
    static let served = count != nil

    static func capable(_ bootstrap: String) -> String {
        guard served else { return bootstrap }
        guard bootstrap.contains(#""capabilities":{"#) else {
            return String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true,"messagePins":true}}}"#
        }
        return bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"messagePins":true,"#)
    }

    static func answer(_ method: String, _ path: String) -> HTTP1Response? {
        guard let count, method == "GET", path.hasSuffix("/pins") else { return nil }
        let words = ["The release checklist: notarize, staple, then upload before the stores close for the holidays", "Launch moves to Friday", "Design review notes"]
        let pins = words.prefix(count).enumerated().map { index, text in
            #"{"messageId":"pin\#(index)","pinnedBy":{"kind":"user","id":"olga"},"pinnedAt":1796413500000,"preview":{"authorKind":"user","authorId":"olga","text":"\#(text)","createdAt":1796413500000}}"#
        }
        return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(#"{"pins":[\#(pins.joined(separator: ","))],"pinsRevision":1}"#.utf8))
    }
}
#endif
