import Foundation
import HappyWire

/// The personal browser's wire (happy-agent `API.md`, "Browser", protocol
/// 1): the owner's own Chrome, run headless by the daemon and drawn by its
/// viewers. These are the shapes the daemon sends and takes, read leniently:
/// a field this app doesn't know is skipped, one it needs and can't read
/// makes the message unreadable, never a crash.
public struct PersonalBrowserState: Equatable, Sendable {
    public enum Status: String, Equatable, Sendable {
        case stopped, starting, running, window, stopping, unavailable
    }

    public struct Application: Equatable, Sendable {
        public var name: String
        public var version: String
    }

    public struct Tab: Equatable, Sendable {
        public var id: String
        public var url: String
        public var title: String
        public var loading: Bool
        public var faviconUrl: String?
        public var canGoBack: Bool
        public var canGoForward: Bool
        public var openerId: String?

        public init(id: String, url: String = "", title: String = "", loading: Bool = false, faviconUrl: String? = nil,
                    canGoBack: Bool = false, canGoForward: Bool = false, openerId: String? = nil) {
            self.id = id; self.url = url; self.title = title; self.loading = loading; self.faviconUrl = faviconUrl
            self.canGoBack = canGoBack; self.canGoForward = canGoForward; self.openerId = openerId
        }
    }

    public struct Viewer: Equatable, Sendable {
        public var id: String
        public var name: String?
        public var controlling: Bool

        public init(id: String, name: String?, controlling: Bool) { self.id = id; self.name = name; self.controlling = controlling }
    }

    public struct Crash: Equatable, Sendable {
        public var message: String
        public var at: Double
        public var restarting: Bool
    }

    public struct Download: Equatable, Sendable {
        public enum State: String, Equatable, Sendable { case inProgress, completed, canceled }
        public var id: String
        public var fileName: String
        public var state: State
    }

    /// Unknown when the daemon names one this app doesn't know: shown as
    /// starting, never as running.
    public var status: Status?
    public var application: Application?
    public var message: String?
    public var revision: Int
    public var activeTabId: String?
    public var tabs: [Tab]
    public var viewers: [Viewer]
    public var controllerId: String?
    public var prompts: [PersonalBrowserPrompt]
    public var downloads: [Download]
    public var crash: Crash?

    public init(status: Status?, application: Application? = nil, message: String? = nil, revision: Int = 0, activeTabId: String? = nil,
                tabs: [Tab] = [], viewers: [Viewer] = [], controllerId: String? = nil, prompts: [PersonalBrowserPrompt] = [],
                downloads: [Download] = [], crash: Crash? = nil) {
        self.status = status; self.application = application; self.message = message; self.revision = revision
        self.activeTabId = activeTabId; self.tabs = tabs; self.viewers = viewers; self.controllerId = controllerId
        self.prompts = prompts; self.downloads = downloads; self.crash = crash
    }

    public var activeTab: Tab? { tabs.first { $0.id == activeTabId } }

    /// The viewer in control, if any.
    public var controller: Viewer? {
        viewers.first { $0.id == controllerId } ?? viewers.first { $0.controlling }
    }

    /// `{ "browser": … }`'s value, or nil when it can't be read.
    public init?(json: JSONValue) {
        guard json.objectValue != nil, let revision = json["revision"]?.numberValue else { return nil }
        status = json["status"]?.stringValue.flatMap(Status.init(rawValue:))
        application = json["application"].flatMap { value in
            guard let name = value["name"]?.stringValue else { return nil }
            return Application(name: name, version: value["version"]?.stringValue ?? "")
        }
        message = json["message"]?.stringValue
        self.revision = Int(revision)
        activeTabId = json["activeTabId"]?.stringValue
        tabs = (json["tabs"]?.arrayValue ?? []).compactMap { tab in
            guard let id = tab["id"]?.stringValue else { return nil }
            return Tab(id: id, url: tab["url"]?.stringValue ?? "", title: tab["title"]?.stringValue ?? "",
                       loading: tab["loading"]?.boolValue ?? false, faviconUrl: tab["faviconUrl"]?.stringValue,
                       canGoBack: tab["canGoBack"]?.boolValue ?? false, canGoForward: tab["canGoForward"]?.boolValue ?? false,
                       openerId: tab["openerId"]?.stringValue)
        }
        viewers = (json["viewers"]?.arrayValue ?? []).compactMap { viewer in
            guard let id = viewer["id"]?.stringValue else { return nil }
            return Viewer(id: id, name: viewer["name"]?.stringValue, controlling: viewer["controlling"]?.boolValue ?? false)
        }
        controllerId = json["controllerId"]?.stringValue
        prompts = (json["prompts"]?.arrayValue ?? []).compactMap(PersonalBrowserPrompt.init(json:))
        downloads = (json["downloads"]?.arrayValue ?? []).compactMap { download in
            guard let id = download["id"]?.stringValue, let state = download["state"]?.stringValue.flatMap(Download.State.init(rawValue:)) else { return nil }
            return Download(id: id, fileName: download["fileName"]?.stringValue ?? "", state: state)
        }
        crash = json["crash"].flatMap { crash in
            guard let message = crash["message"]?.stringValue else { return nil }
            return Crash(message: message, at: crash["at"]?.numberValue ?? 0, restarting: crash["restarting"]?.boolValue ?? false)
        }
    }
}

/// Native browser UI a viewer can't see in the picture, offered to it
/// instead (API.md, "Prompts").
public struct PersonalBrowserPrompt: Equatable, Sendable, Identifiable {
    public enum Dialog: String, Equatable, Sendable { case alert, confirm, prompt, beforeunload }

    public struct Option: Equatable, Sendable {
        public var index: Int
        public var label: String
        public var disabled: Bool
        public var group: String?

        public init(index: Int, label: String, disabled: Bool = false, group: String? = nil) {
            self.index = index; self.label = label; self.disabled = disabled; self.group = group
        }
    }

    public enum Kind: Equatable, Sendable {
        case dialog(Dialog, message: String, defaultPrompt: String?, url: String)
        case select(options: [Option], selectedIndex: Int)
        case file(multiple: Bool, accept: String?)
    }

    public var id: String
    public var tabId: String
    public var kind: Kind

    public init(id: String, tabId: String, kind: Kind) { self.id = id; self.tabId = tabId; self.kind = kind }

    init?(json: JSONValue) {
        guard let id = json["id"]?.stringValue, let type = json["type"]?.stringValue else { return nil }
        self.id = id
        tabId = json["tabId"]?.stringValue ?? ""
        switch type {
        case "dialog":
            guard let dialog = json["dialog"]?.stringValue.flatMap(Dialog.init(rawValue:)) else { return nil }
            kind = .dialog(dialog, message: json["message"]?.stringValue ?? "", defaultPrompt: json["defaultPrompt"]?.stringValue, url: json["url"]?.stringValue ?? "")
        case "select":
            let options = (json["options"]?.arrayValue ?? []).compactMap { option -> Option? in
                guard let index = option["index"]?.numberValue else { return nil }
                return Option(index: Int(index), label: option["label"]?.stringValue ?? "", disabled: option["disabled"]?.boolValue ?? false, group: option["group"]?.stringValue)
            }
            kind = .select(options: options, selectedIndex: json["selectedIndex"]?.numberValue.map { Int($0) } ?? -1)
        case "file":
            kind = .file(multiple: json["multiple"]?.boolValue ?? false, accept: json["accept"]?.stringValue)
        default:
            return nil
        }
    }
}

/// Where typing goes now (`focus`): whether a field takes it, and what
/// kind of field, so the phone raises the keyboard that field wants.
public struct PersonalBrowserFocus: Equatable, Sendable {
    public var tabId: String?
    public var editable: Bool
    public var inputType: String?
    public var inputMode: String?
    public var autocomplete: String?
    public var origin: String?

    public init(tabId: String? = nil, editable: Bool, inputType: String? = nil, inputMode: String? = nil, autocomplete: String? = nil, origin: String? = nil) {
        self.tabId = tabId; self.editable = editable; self.inputType = inputType; self.inputMode = inputMode
        self.autocomplete = autocomplete; self.origin = origin
    }

    /// A password field: typed unseen, never corrected or suggested.
    public var secure: Bool { editable && inputType?.lowercased() == "password" }
}

/// One message from the daemon on a viewer stream.
public enum PersonalBrowserDaemonMessage: Equatable, Sendable {
    case hello(viewerId: String, protocol: Int, browser: PersonalBrowserState)
    case browser(PersonalBrowserState)
    case focus(PersonalBrowserFocus)
    case clipboard(requestId: String, text: String)
    case error(code: String, message: String)
    case ping
    /// A type this app doesn't know, skipped.
    case unknown(String)

    public enum DecodeError: Error, Equatable { case malformed }

    public static func decode(_ data: Data) throws -> Self {
        guard let json = try? JSONValue.decode(data), let type = json["type"]?.stringValue else { throw DecodeError.malformed }
        switch type {
        case "hello":
            guard let viewerId = json["viewerId"]?.stringValue, let browser = json["browser"].flatMap(PersonalBrowserState.init(json:)) else { throw DecodeError.malformed }
            return .hello(viewerId: viewerId, protocol: json["protocol"]?.numberValue.map { Int($0) } ?? 1, browser: browser)
        case "browser":
            guard let browser = json["browser"].flatMap(PersonalBrowserState.init(json:)) else { throw DecodeError.malformed }
            return .browser(browser)
        case "focus":
            return .focus(PersonalBrowserFocus(tabId: json["tabId"]?.stringValue, editable: json["editable"]?.boolValue ?? false,
                                               inputType: json["inputType"]?.stringValue, inputMode: json["inputMode"]?.stringValue,
                                               autocomplete: json["autocomplete"]?.stringValue, origin: json["origin"]?.stringValue))
        case "clipboard":
            return .clipboard(requestId: json["requestId"]?.stringValue ?? "", text: json["text"]?.stringValue ?? "")
        case "error":
            return .error(code: json["code"]?.stringValue ?? "", message: json["message"]?.stringValue ?? "")
        case "ping":
            return .ping
        default:
            return .unknown(type)
        }
    }
}

/// The daemon's modifier bits.
public struct PersonalBrowserModifiers: OptionSet, Equatable, Sendable {
    public let rawValue: Int
    public init(rawValue: Int) { self.rawValue = rawValue }
    public static let alt = Self(rawValue: 1)
    public static let control = Self(rawValue: 2)
    public static let meta = Self(rawValue: 4)
    public static let shift = Self(rawValue: 8)
}

/// One key as the page sees it: DOM `key` and `code`, and the Windows
/// virtual key code Chrome's editing reads.
public struct PersonalBrowserKey: Equatable, Sendable {
    public var key: String
    public var code: String
    public var keyCode: Int
    public var text: String?
    public var modifiers: PersonalBrowserModifiers

    public init(key: String, code: String, keyCode: Int, text: String? = nil, modifiers: PersonalBrowserModifiers = []) {
        self.key = key; self.code = code; self.keyCode = keyCode; self.text = text; self.modifiers = modifiers
    }

    public static let backspace = Self(key: "Backspace", code: "Backspace", keyCode: 8)
    public static let enter = Self(key: "Enter", code: "Enter", keyCode: 13, text: "\r")
    public static let tab = Self(key: "Tab", code: "Tab", keyCode: 9)
    public static let shiftTab = Self(key: "Tab", code: "Tab", keyCode: 9, modifiers: .shift)
    /// ⌘A: the daemon derives `selectAll` from it on macOS.
    public static let selectAll = Self(key: "a", code: "KeyA", keyCode: 65, modifiers: .meta)
}

/// One message a viewer sends.
public enum PersonalBrowserViewerMessage: Equatable, Sendable {
    public enum MouseAction: String, Sendable { case down, up, move }
    public enum MouseButton: String, Sendable { case left, middle, right, none }
    public enum KeyAction: String, Sendable { case down, up }

    case viewport(width: Int, height: Int, deviceScaleFactor: Double)
    case ack(frameId: Int)
    case control
    case mouse(MouseAction, x: Double, y: Double, button: MouseButton, clickCount: Int = 1, modifiers: PersonalBrowserModifiers = [])
    case wheel(x: Double, y: Double, deltaX: Double, deltaY: Double, modifiers: PersonalBrowserModifiers = [])
    case key(KeyAction, PersonalBrowserKey)
    case text(String)
    case copy(requestId: String)
    case cut(requestId: String)
    case paste(String)

    /// Whether the daemon makes its sender the controller for it: every
    /// message but `viewport` and `ack`.
    public var takesControl: Bool {
        switch self {
        case .viewport, .ack: false
        default: true
        }
    }

    public var json: JSONValue {
        func number(_ value: Double) -> JSONValue { .number(value) }
        switch self {
        case .viewport(let width, let height, let scale):
            return .object(["type": .string("viewport"), "width": number(Double(width)), "height": number(Double(height)), "deviceScaleFactor": number(scale)])
        case .ack(let frameId):
            return .object(["type": .string("ack"), "frameId": number(Double(frameId))])
        case .control:
            return .object(["type": .string("control")])
        case .mouse(let action, let x, let y, let button, let clickCount, let modifiers):
            return .object(["type": .string("mouse"), "action": .string(action.rawValue), "x": number(x), "y": number(y), "button": .string(button.rawValue),
                            "clickCount": number(Double(clickCount)), "modifiers": number(Double(modifiers.rawValue))])
        case .wheel(let x, let y, let deltaX, let deltaY, let modifiers):
            return .object(["type": .string("wheel"), "x": number(x), "y": number(y), "deltaX": number(deltaX), "deltaY": number(deltaY), "modifiers": number(Double(modifiers.rawValue))])
        case .key(let action, let key):
            var object: [String: JSONValue] = ["type": .string("key"), "action": .string(action.rawValue), "key": .string(key.key), "code": .string(key.code),
                                               "keyCode": number(Double(key.keyCode)), "modifiers": number(Double(key.modifiers.rawValue))]
            // What the key types goes with its press only.
            if action == .down, let text = key.text { object["text"] = .string(text) }
            return .object(object)
        case .text(let text):
            return .object(["type": .string("text"), "text": .string(text)])
        case .copy(let requestId):
            return .object(["type": .string("copy"), "requestId": .string(requestId)])
        case .cut(let requestId):
            return .object(["type": .string("cut"), "requestId": .string(requestId)])
        case .paste(let text):
            return .object(["type": .string("paste"), "text": .string(text)])
        }
    }

    /// The message's text, as one WebSocket text message carries it.
    public func encoded() -> Data { (try? json.encoded()) ?? Data() }
}

/// One frame packet: `[u32 BE header length][header JSON][JPEG]`.
public struct PersonalBrowserFrame: Equatable, Sendable {
    public struct Header: Equatable, Sendable {
        public var frameId: Int
        public var tabId: String
        /// The JPEG's pixels.
        public var width: Int
        public var height: Int
        /// The CSS pixels of the page area the picture shows.
        public var viewportWidth: Double
        public var viewportHeight: Double
        public var timestamp: Double

        public init(frameId: Int, tabId: String, width: Int, height: Int, viewportWidth: Double, viewportHeight: Double, timestamp: Double = 0) {
            self.frameId = frameId; self.tabId = tabId; self.width = width; self.height = height
            self.viewportWidth = viewportWidth; self.viewportHeight = viewportHeight; self.timestamp = timestamp
        }
    }

    public var header: Header
    public var jpeg: Data

    public init(header: Header, jpeg: Data) { self.header = header; self.jpeg = jpeg }

    public enum DecodeError: Error, Equatable { case malformed }

    /// Headers are a few hundred bytes; anything far past that is not one.
    static let maximumHeader = 64 * 1024

    public static func decode(_ packet: Data) throws -> Self {
        guard packet.count >= 4 else { throw DecodeError.malformed }
        let start = packet.startIndex
        let length = Int(packet[start]) << 24 | Int(packet[start + 1]) << 16 | Int(packet[start + 2]) << 8 | Int(packet[start + 3])
        guard length > 0, length <= maximumHeader, packet.count - 4 >= length else { throw DecodeError.malformed }
        let headerBytes = packet[(start + 4)..<(start + 4 + length)]
        guard let json = try? JSONValue.decode(Data(headerBytes)),
              let frameId = json["frameId"]?.numberValue,
              let viewportWidth = json["viewportWidth"]?.numberValue, let viewportHeight = json["viewportHeight"]?.numberValue,
              viewportWidth > 0, viewportHeight > 0 else { throw DecodeError.malformed }
        let header = Header(frameId: Int(frameId), tabId: json["tabId"]?.stringValue ?? "",
                            width: Int(json["width"]?.numberValue ?? 0), height: Int(json["height"]?.numberValue ?? 0),
                            viewportWidth: viewportWidth, viewportHeight: viewportHeight,
                            timestamp: json["timestamp"]?.numberValue ?? 0)
        return Self(header: header, jpeg: Data(packet[(start + 4 + length)...]))
    }

    /// A packet as the daemon writes one (tests, the fake daemon).
    public static func encode(_ header: Header, jpeg: Data) -> Data {
        let json: JSONValue = .object([
            "frameId": .number(Double(header.frameId)), "tabId": .string(header.tabId),
            "width": .number(Double(header.width)), "height": .number(Double(header.height)),
            "viewportWidth": .number(header.viewportWidth), "viewportHeight": .number(header.viewportHeight),
            "timestamp": .number(header.timestamp),
        ])
        let headerBytes = (try? json.encoded()) ?? Data()
        let length = UInt32(headerBytes.count)
        var packet = Data([UInt8(length >> 24 & 0xFF), UInt8(length >> 16 & 0xFF), UInt8(length >> 8 & 0xFF), UInt8(length & 0xFF)])
        packet.append(headerBytes)
        packet.append(jpeg)
        return packet
    }
}
