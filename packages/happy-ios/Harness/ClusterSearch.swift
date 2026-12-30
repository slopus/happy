#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import HappyCore
import HappyWire
import UIKit

/// Search on `ClusterServer` (`-search`, with `-messaging`), as happy-cluster
/// answers it (`POST /v0/search`): a few things of every kind whose names or
/// words hold the query, of the `types` asked for, at most `limit`;
/// `-searchv1` serves no `searchV2`, and every kind it knew then whatever is
/// asked. `-searchslow` answers a search for everything three seconds late.
/// `-find <query>` opens home's search and types it (`-` types
/// nothing), `-scope <channels|people|agents|artifacts>` then picks one.
enum ClusterSearch {
    static let served = ProcessInfo.processInfo.arguments.contains("-search")
    private static let v1 = ProcessInfo.processInfo.arguments.contains("-searchv1")
    static let capabilities = v1 ? ["\"search\":true"] : ["\"search\":true", "\"searchV2\":true"]
    private static let at = 1_796_414_100_000.0

    private static let all = #"""
    [{"type":"channel","key":"channel:general","channelId":"general","kind":"channel","name":"general","joined":true,"archived":false},
     {"type":"channel","key":"channel:launch","channelId":"launch","kind":"channel","name":"launch","joined":true,"archived":false},
     {"type":"channel","key":"channel:launchpad","channelId":"launchpad","kind":"channel","name":"launch-partners","joined":false,"archived":false},
     {"type":"message","key":"message:msgone","agentId":null,"channelId":"general","messageId":"msgone","authorUserId":"steve","snippet":"I’ve started a checklist for Friday’s launch.","createdAt":\#(at)},
     {"type":"message","key":"message:msgfour","agentId":null,"channelId":"general","messageId":"msgfour","authorUserId":"sam","snippet":"And the release checklist for the launch.","createdAt":\#(at)},
     {"type":"message","key":"message:said1","agentId":"t1-agent","messageId":"said1","role":"agent","snippet":"The launch moves to Friday, once the screenshots are in.","createdAt":\#(at),"workspaceId":"w1","projectId":null},
     {"type":"task","key":"task:t7","taskId":"t7","agentId":"t7-agent","title":"Launch retro","joined":false,"left":false,"archived":false,"draft":false,"inFolder":false},
     {"type":"bot","key":"bot:lb","botId":"lb","name":"Launch bot","username":"launch","avatar":null,"archived":false,"agentId":"lb-agent"},
     {"type":"user","key":"user:olga","userId":"olga","name":"Olga"},
     {"type":"user","key":"user:ada","userId":"ada","name":"Ada Lovelace"},
     {"type":"artifact","key":"artifact:site","artifactId":"site","artifactType":"html","title":"Launch site","match":"name"},
     {"type":"document","key":"document:faq","artifactId":"faq","surfaceId":"faq","name":"Launch FAQ","match":"name","line":null,"snippet":null},
     {"type":"todo","key":"todo:x1","artifactId":"list","surfaceId":"list","todoId":"x1","text":"Book the launch venue","status":"active"},
     {"type":"calendar_event","key":"calendar_event:e1","artifactId":"cal","eventId":"e1","title":"Launch day","allDay":true,"start":1794787200000,"match":"name","snippet":null}]
    """#

    static func answer(_ method: String, _ path: String, sent: JSONValue?) async -> HTTP1Response? {
        guard served, method == "POST", path == "/v0/search" else { return nil }
        if ProcessInfo.processInfo.arguments.contains("-searchslow"), (sent?["types"]?.arrayValue?.count ?? 0) > 5 {
            // Answered all the same once nobody waits, as a server does.
            await Task.detached { try? await Task.sleep(for: .seconds(3)) }.value
        }
        let asked = sent?["q"]?.stringValue?.lowercased() ?? ""
        let types = v1 ? nil : sent?["types"]?.arrayValue?.compactMap(\.stringValue)
        let words = ["name", "title", "text", "snippet"]
        let found = ((try? JSONValue.decode(Data(all.utf8)))?.arrayValue ?? []).filter { one in
            (types?.contains(one["type"]?.stringValue ?? "") ?? true) && words.contains { one[$0]?.stringValue?.lowercased().contains(asked) ?? false }
        }.prefix(Int(sent?["limit"]?.numberValue ?? 20)).enumerated().map { index, one -> JSONValue in
            var fields = one.objectValue ?? [:]
            fields["rank"] = .number(Double(index + 1))
            return .object(fields)
        }
        guard let body = try? JSONEncoder().encode(JSONValue.object(["results": .array(found), "truncated": .bool(false), "partial": .bool(false)])) else { return nil }
        return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: body)
    }

    /// The bootstrap of a server that searches, with the team it sends.
    static func capable(_ bootstrap: String) -> String {
        guard served else { return bootstrap }
        var bootstrap = bootstrap.trimmingCharacters(in: .whitespacesAndNewlines)
        if !bootstrap.contains(#""capabilities":{"#) { bootstrap = String(bootstrap.dropLast()) + #","health":{"ready":true,"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true}}}"# }
        bootstrap = bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{\#(capabilities.joined(separator: ",")),"#)
        return String(bootstrap.dropLast()) + #","teammates":[{"id":"steve","name":"Steve"},{"id":"olga","name":"Olga"},{"id":"sam","name":"Sam"},{"id":"ada","name":"Ada Lovelace"}]}"#
    }

    /// Taps `-scope`'s under the open field, as a finger does.
    @MainActor static func pick(_ name: String, in window: UIWindow) {
        func find(_ view: UIView) -> UIControl? {
            if view.accessibilityIdentifier == "search-scope-\(name)" { return view as? UIControl }
            return view.subviews.lazy.compactMap(find).first
        }
        find(window)?.sendActions(for: .touchUpInside)
    }
}
#endif
