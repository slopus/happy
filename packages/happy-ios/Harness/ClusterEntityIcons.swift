#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyLayout
import HappyWire
import UIKit

/// Built-in icons on `ClusterServer` (`-entityicons`, with `-messaging`):
/// both capabilities, the catalog, and each icon rendered as the server
/// renders it, Material's two-tone, its second layer in the colour at 30%.
/// The artwork is read from `-iconmasks <dir>` (`<name>.primary.png`,
/// `<name>.secondary.png`); without it a tile is a plain dot.
/// `-open iconpicker` puts Change Icon…'s sheet up for #release;
/// `-pick <name>` and `-color <hex>` tap a tile and a colour in it,
/// `-detent large` raises it, `-bottom` scrolls to Upload and Remove.
enum ClusterEntityIcons {
    static let served = ProcessInfo.processInfo.arguments.contains("-entityicons")
    static let icons = ["rocket", "star", "heart", "bolt", "flame", "house", "briefcase", "folder", "book", "bulb", "chat", "mail", "bell",
                        "megaphone", "phone", "code", "terminal", "bug", "gear", "wrench", "chart", "target", "trophy", "flag", "calendar",
                        "people", "person", "robot", "brain", "eye", "lock", "key", "shield", "globe", "pin", "cloud", "database", "server",
                        "laptop", "smartphone", "camera", "music", "palette", "coffee", "bag", "coin", "card", "box", "plant", "sparkles"]
    static let colors = ["#5f6368", "#d93025", "#e8710a", "#f9ab00", "#188038", "#12858a", "#1a73e8", "#9334e6", "#d01884"]
    /// What #release wears: set by a PUT, as the server keeps it;
    /// `-worn rocket:188038` to start with one.
    nonisolated(unsafe) static var worn: EntityIcon? = value("-worn").flatMap { worn in
        let parts = worn.split(separator: ":").map(String.init)
        return parts.count == 2 ? EntityIcon(name: parts[0], color: "#" + parts[1]) : nil
    }

    static func capable(_ bootstrap: String) -> String {
        guard served else { return bootstrap }
        if bootstrap.contains(#""capabilities":{"#) {
            return bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"entityAvatars":true,"entityIcons":true,"#)
        }
        return String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"capabilities":{"vaults":true,"entityAvatars":true,"entityIcons":true}}}"#
    }

    static func answer(_ method: String, _ path: String, sent: JSONValue?) -> HTTP1Response? {
        guard served else { return nil }
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        func png(_ data: Data) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: data) }
        let route = path.split(separator: "?", maxSplits: 1).first.map(String.init) ?? path
        if method == "GET", route == "/v0/entity-icons" {
            let names = icons.map { "\"\($0)\"" }.joined(separator: ","), hues = colors.map { "\"\($0)\"" }.joined(separator: ",")
            return ok(#"{"icons":[\#(names)],"colors":[\#(hues)]}"#)
        }
        if method == "GET", route.hasPrefix("/v0/entity-icons/"), route.hasSuffix(".png") {
            let name = String(route.dropFirst("/v0/entity-icons/".count).dropLast(4))
            let color = URLComponents(string: path)?.queryItems?.first { $0.name == "color" }?.value ?? colors[0]
            return render(name, color: color).map(png)
        }
        if route == "/v0/messaging/channels/stickers/avatar" {
            if method == "GET" { return worn.flatMap { render($0.name, color: $0.color) }.map(png) }
            if method == "PUT", let name = sent?["name"]?.stringValue, let color = sent?["color"]?.stringValue { worn = EntityIcon(name: name, color: color) }
            if method == "DELETE" { worn = nil }
            let avatar = worn.map { #"{"kind":"icon","name":"\#($0.name)","color":"\#($0.color)"}"# } ?? "null"
            return ok(#"{"channel":{"id":"stickers","kind":"channel","name":"release","visibility":"public","createdBy":"steve","lastSeq":0,"memberCount":4,"version":"preview","avatar":\#(avatar)}}"#)
        }
        return nil
    }

    /// The icon in `color`, as the server draws it.
    private static func render(_ name: String, color: String) -> Data? {
        let rgba = RGBA(hex: color) ?? .black
        let ink = UIColor(red: rgba.red, green: rgba.green, blue: rgba.blue, alpha: 1)
        let side = CGSize(width: 160, height: 160)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let folder = value("-iconmasks").map(URL.init(fileURLWithPath:))
        let primary = folder.flatMap { UIImage(contentsOfFile: $0.appendingPathComponent("\(name).primary.png").path) }
        let secondary = folder.flatMap { UIImage(contentsOfFile: $0.appendingPathComponent("\(name).secondary.png").path) }
        return UIGraphicsImageRenderer(size: side, format: format).pngData { _ in
            let bounds = CGRect(origin: .zero, size: side)
            guard let primary else {
                ink.setFill()
                UIBezierPath(ovalIn: bounds.insetBy(dx: 40, dy: 40)).fill()
                return
            }
            secondary?.withTintColor(ink.withAlphaComponent(0.3), renderingMode: .alwaysOriginal).draw(in: bounds)
            primary.withTintColor(ink, renderingMode: .alwaysOriginal).draw(in: bounds)
        }
    }

    private static func value(_ flag: String) -> String? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: flag), arguments.indices.contains(index + 1) else { return nil }
        return arguments[index + 1]
    }

    /// Kept while the sheet is up: its actions hold the sheet's callbacks.
    @MainActor private static var actions: EntityIconActions?

    /// Change Icon… for #release over `host`, as its row's menu opens it.
    @MainActor static func open(session: Session, host: UIViewController) async {
        let actions = EntityIconActions(session: session, controller: host)
        self.actions = actions
        for _ in 0..<40 where !session.snapshot.references.servesEntityIcons { try? await Task.sleep(for: .milliseconds(250)) }
        actions.choose(.init(target: .channel("stickers"), name: "release", renamable: true, mark: .glyph("hash"), icon: worn, removable: worn != nil))
        try? await Task.sleep(for: .seconds(1.5))
        guard let navigation = host.presentedViewController as? UINavigationController,
              let picker = navigation.viewControllers.first as? EntityIconPickerViewController else { return }
        if value("-detent") == "large" { navigation.sheetPresentationController?.selectedDetentIdentifier = .large }
        if value("-detent") == "large" { try? await Task.sleep(for: .seconds(0.6)) }
        picker.drive(pick: value("-pick"), color: value("-color").map { "#" + $0 }, bottom: ProcessInfo.processInfo.arguments.contains("-bottom"))
    }
}
#endif
