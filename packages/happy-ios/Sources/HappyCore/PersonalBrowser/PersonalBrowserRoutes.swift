import Foundation
import HappyWire

/// How a prompt was answered (`POST /v0/browser/prompts/:id`).
public enum PersonalBrowserAnswer: Equatable, Sendable {
    /// `text` only for a `prompt` dialog.
    case dialog(accept: Bool, text: String?)
    /// nil leaves the choice as it was.
    case select(index: Int?)
    /// Upload IDs from `POST /v0/browser/uploads`; empty chooses nothing.
    case file(uploadIds: [String])

    var json: JSONValue {
        switch self {
        case .dialog(let accept, let text):
            var object: [String: JSONValue] = ["accept": .bool(accept)]
            if let text { object["promptText"] = .string(text) }
            return .object(object)
        case .select(let index):
            return .object(["index": index.map { .number(Double($0)) } ?? .null])
        case .file(let ids):
            return .object(["uploadIds": .array(ids.map(JSONValue.string))])
        }
    }
}

/// The browser's JSON routes (API.md, "Lifecycle routes", "Tabs",
/// "Prompts"). Each answers `{ "browser": Browser }`.
public enum PersonalBrowserRoute: Equatable, Sendable {
    case start
    case stop
    /// Reopens the profile as an ordinary Chrome window on the computer.
    case window
    case newTab(url: String?)
    case closeTab(String)
    case activate(String)
    case navigate(String, url: String)
    case back(String)
    case forward(String)
    case reload(String)
    /// Stops the tab loading.
    case stopLoading(String)
    case answer(promptId: String, PersonalBrowserAnswer)

    public var method: String {
        if case .closeTab = self { return "DELETE" }
        return "POST"
    }

    public var path: String {
        func tab(_ id: String, _ action: String) -> String { "/v0/browser/tabs/\(AgentClient.escape(id))/\(action)" }
        switch self {
        case .start: return "/v0/browser/start"
        case .stop: return "/v0/browser/stop"
        case .window: return "/v0/browser/window"
        case .newTab: return "/v0/browser/tabs"
        case .closeTab(let id): return "/v0/browser/tabs/\(AgentClient.escape(id))"
        case .activate(let id): return tab(id, "activate")
        case .navigate(let id, _): return tab(id, "navigate")
        case .back(let id): return tab(id, "back")
        case .forward(let id): return tab(id, "forward")
        case .reload(let id): return tab(id, "reload")
        case .stopLoading(let id): return tab(id, "stop")
        case .answer(let id, _): return "/v0/browser/prompts/\(AgentClient.escape(id))"
        }
    }

    /// nil for a DELETE, which has none.
    public var body: JSONValue? {
        switch self {
        case .closeTab: return nil
        case .newTab(let url):
            var object: [String: JSONValue] = ["activate": .bool(true)]
            if let url { object["url"] = .string(url) }
            return .object(object)
        case .navigate(_, let url): return .object(["url": .string(url)])
        case .answer(_, let answer): return answer.json
        default: return .object([:])
        }
    }
}

/// A route the daemon refused, in its own words.
public struct PersonalBrowserRefusal: Error, Equatable, Sendable {
    public var status: Int
    public var code: String?
    public var message: String?

    public init(status: Int, code: String?, message: String?) { self.status = status; self.code = code; self.message = message }
}

/// What the client asks of the daemon besides its stream.
public protocol PersonalBrowserService: Sendable {
    /// The viewer stream, open and past its `101`.
    func attachPersonalBrowser(name: String) async throws -> any PersonalBrowserChannel
    /// The route's answer's browser, when it carries one.
    func personalBrowser(_ route: PersonalBrowserRoute) async throws -> PersonalBrowserState?
    /// Hands a file to the browser for a file chooser; its upload ID.
    func uploadToPersonalBrowser(name: String, data: Data) async throws -> String
}

extension AgentClient: PersonalBrowserService {
    /// `GET /v0/browser/attach` upgraded on a browser connection: a Tailcat
    /// flow to the daemon, or TLS to its public address.
    public func attachPersonalBrowser(name: String) async throws -> any PersonalBrowserChannel {
        let stream = try await transport.browserConnection()
        do {
            let credential = try await transport.bearer(token)
            return try await PersonalBrowserSocket.open(stream, path: "/v0/browser/attach?name=\(Self.escape(name))", credential: credential)
        } catch {
            await stream.close()
            throw error
        }
    }

    public func personalBrowser(_ route: PersonalBrowserRoute) async throws -> PersonalBrowserState? {
        do {
            let response = try await send(route.method, route.path, json: route.body)
            return (try? JSONValue.decode(response.body))?["browser"].flatMap(PersonalBrowserState.init(json:))
        } catch AgentClientError.status(let status, let code, let message) {
            throw PersonalBrowserRefusal(status: status, code: code, message: message)
        }
    }

    public func uploadToPersonalBrowser(name: String, data: Data) async throws -> String {
        do {
            let response = try await send("POST", "/v0/browser/uploads?name=\(Self.escape(name))", raw: data,
                                          headers: ["Content-Type": "application/octet-stream"], category: .file)
            guard let id = (try? JSONValue.decode(response.body))?["upload"]?["id"]?.stringValue else { throw AgentClientError.invalidResponse }
            return id
        } catch AgentClientError.status(let status, let code, let message) {
            throw PersonalBrowserRefusal(status: status, code: code, message: message)
        }
    }
}
