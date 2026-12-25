#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import HappyCore
import HappyWire

/// A Happy Cloud server's projects on `ClusterServer` (`-serverprojects`):
/// the `projects` flag on in `GET /v0/config`, and three projects, one in
/// a picture, one in an emoji and one with none, as happy-cluster lists
/// them. `-open project:<id>` opens one's screen; `-moveproject <id>`
/// moves one up in the Projects section. Search is served (`POST
/// /v0/search`): the projects whose names hold the query, as `project`
/// results; `-find <query>` types it into home's search. With `-open
/// project:<id> -edit`, its owner's Edit opens the picker.
enum ClusterServerProjects {
    static let served = ProcessInfo.processInfo.arguments.contains("-serverprojects")
    /// `-projectlate`: the first list is read before the agent's new
    /// project (`prjrelaunch`) is in it, while the sidebar already places it.
    static let late = ProcessInfo.processInfo.arguments.contains("-projectlate")
    nonisolated(unsafe) static var listsRead = 0
    static let now = 1_798_000_000_000.0

    static var projects: String {
        #"""
        {"projects":[
          {"id":"prjrelaunch","name":"Website relaunch","avatar":{"kind":"image","thumbhash":"\#(ClusterServer.cardImage.thumbhash)","source":"user"},"ownerUserId":"steve","creatorAgentId":"cos-agent","createdAt":\#(now),"updatedAt":\#(now),"version":1},
          {"id":"prjlaunch","name":"Q1 launch","avatar":{"kind":"emoji","emoji":"🚀"},"ownerUserId":"olga","creatorAgentId":null,"createdAt":\#(now - 60_000),"updatedAt":\#(now - 60_000),"version":1},
          {"id":"prjhiring","name":"Hiring","avatar":null,"ownerUserId":"steve","creatorAgentId":null,"createdAt":\#(now - 120_000),"updatedAt":\#(now - 120_000),"version":1}]}
        """#
    }

    static func answer(_ method: String, _ path: String, sent: JSONValue? = nil) -> HTTP1Response? {
        guard served else { return nil }
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        if method == "POST", path == "/v0/search" {
            let asked = sent?["q"]?.stringValue?.lowercased() ?? ""
            let all = (try? JSONValue.decode(Data(projects.utf8)))?["projects"]?.arrayValue ?? []
            let found = all.filter { !asked.isEmpty && ($0["name"]?.stringValue?.lowercased().contains(asked) ?? false) }.enumerated().map { index, project -> JSONValue in
                .object(["type": .string("project"), "key": .string("project:" + (project["id"]?.stringValue ?? "")), "rank": .number(Double(index + 1)),
                         "id": project["id"] ?? .null, "name": project["name"] ?? .null, "avatar": project["avatar"] ?? .null,
                         "ownerUserId": project["ownerUserId"] ?? .null, "match": .string("name")])
            }
            guard let body = try? JSONEncoder().encode(JSONValue.object(["results": .array(found), "truncated": .bool(false), "partial": .bool(false)])) else { return nil }
            return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: body)
        }
        // A rename or an icon set, as the server takes them: the project as it was.
        if method == "PATCH" || method == "PUT" || method == "DELETE", path.hasPrefix("/v0/projects/") {
            let id = path.split(separator: "/").dropFirst(2).first.map(String.init) ?? ""
            return answer("GET", "/v0/projects/" + id)
        }
        guard method == "GET" else { return nil }
        let path = path.split(separator: "?").first.map(String.init) ?? path
        switch path {
        case "/v0/config": return ok(#"{"config":{},"featureFlags":["projects"]}"#)
        case "/v0/projects":
            listsRead += 1
            guard late, listsRead == 1, let value = try? JSONValue.decode(Data(projects.utf8)),
                  let body = try? JSONEncoder().encode(JSONValue.object(["projects": .array((value["projects"]?.arrayValue ?? []).filter { $0["id"]?.stringValue != "prjrelaunch" })])) else { return ok(projects) }
            return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: body)
        case "/v0/projects/prjrelaunch/avatar": return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: ClusterServer.cardImage.png)
        default:
            guard path.hasPrefix("/v0/projects/"), let value = try? JSONValue.decode(Data(projects.utf8)),
                  let project = value["projects"]?.arrayValue?.first(where: { "/v0/projects/" + ($0["id"]?.stringValue ?? "") == path }),
                  let body = try? JSONEncoder().encode(JSONValue.object(["project": project])) else { return nil }
            return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: body)
        }
    }
}
#endif
