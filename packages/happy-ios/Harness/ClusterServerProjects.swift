#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import HappyCore
import HappyWire

/// A Happy Cloud server's projects on `ClusterServer` (`-serverprojects`):
/// the `projects` flag on in `GET /v0/config`, and three projects, one in
/// a picture, one in an emoji and one with none, as happy-cluster lists
/// them. `-open project:<id>` opens one's screen; `-moveproject <id>`
/// moves one up in the Projects section.
enum ClusterServerProjects {
    static let served = ProcessInfo.processInfo.arguments.contains("-serverprojects")
    static let now = 1_798_000_000_000.0

    static var projects: String {
        #"""
        {"projects":[
          {"id":"prjrelaunch","name":"Website relaunch","avatar":{"kind":"image","thumbhash":"\#(ClusterServer.cardImage.thumbhash)","source":"user"},"ownerUserId":"steve","creatorAgentId":"cos-agent","createdAt":\#(now),"updatedAt":\#(now),"version":1},
          {"id":"prjlaunch","name":"Q1 launch","avatar":{"kind":"emoji","emoji":"🚀"},"ownerUserId":"olga","creatorAgentId":null,"createdAt":\#(now - 60_000),"updatedAt":\#(now - 60_000),"version":1},
          {"id":"prjhiring","name":"Hiring","avatar":null,"ownerUserId":"steve","creatorAgentId":null,"createdAt":\#(now - 120_000),"updatedAt":\#(now - 120_000),"version":1}]}
        """#
    }

    static func answer(_ method: String, _ path: String) -> HTTP1Response? {
        guard served, method == "GET" else { return nil }
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        let path = path.split(separator: "?").first.map(String.init) ?? path
        switch path {
        case "/v0/config": return ok(#"{"config":{},"featureFlags":["projects"]}"#)
        case "/v0/projects": return ok(projects)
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
