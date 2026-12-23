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
/// `-iconavatars` dresses the sidebar's channels: #general (pinned with
/// `-sidebar`) and #launch in icons, #humans in a photo, the rest as they
/// are; each with a ThumbHash of its picture, and `-sloweicons S` serves
/// them S seconds late, to see the placeholder.
/// `-open iconpicker` puts Change Icon…'s sheet up for #release;
/// `-pick <name>` and `-color <hex>` tap a tile and a colour in it,
/// `-detent large` raises it, `-bottom` scrolls to Upload and Remove;
/// `-worncustom <hex>` has #release wear a custom icon in that colour,
/// which a colour picked re-tints. `-open squarecrop` puts the crop up
/// for a wide photo.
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

    /// The custom icon's colour #release wears instead, if it does.
    nonisolated(unsafe) static var wornCustom: String? = value("-worncustom").map { "#" + $0 }

    /// The sidebar's channels in their own icons (`-iconavatars`): two
    /// catalog ones, and #media a custom one (its artwork stands in as a
    /// leaf, `-custom <hex>` its colour).
    static let dressed: [String: EntityIcon] = ProcessInfo.processInfo.arguments.contains("-iconavatars")
        ? ["general": EntityIcon(name: "rocket", color: "#1a73e8"), "launch": EntityIcon(name: "flame", color: "#e8710a")] : [:]
    nonisolated(unsafe) static var custom: [String: String] = ProcessInfo.processInfo.arguments.contains("-iconavatars")
        ? ["jump": "#" + (value("-custom") ?? "12858a")] : [:]
    static let customArt = "plant"
    static let photographed: Set<String> = ProcessInfo.processInfo.arguments.contains("-iconavatars") ? ["humans"] : []

    /// `channels` wearing what `-iconavatars` gives them.
    static func dress(_ channels: [MessagingWire.JoinedChannel]) -> [MessagingWire.JoinedChannel] {
        channels.map { joined in
            var joined = joined
            if let icon = dressed[joined.channel.id], let png = render(icon.name, color: icon.color) {
                joined.channel.avatar = AgentWire.Avatar(thumbhash: png.isEmpty ? nil : thumbhash(png), kind: "icon", source: "catalog", name: icon.name, color: icon.color)
            } else if let color = custom[joined.channel.id], let png = render(customArt, color: color) {
                joined.channel.avatar = AgentWire.Avatar(thumbhash: thumbhash(png), kind: "icon", source: "custom", color: color)
            } else if photographed.contains(joined.channel.id) {
                joined.channel.avatar = AgentWire.Avatar(thumbhash: thumbhash(photo), kind: "image")
            }
            return joined
        }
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
            return render(name, color: color, size: size(path)).map(png)
        }
        if method == "GET", route.hasPrefix("/v0/messaging/channels/"), route.hasSuffix("/avatar") {
            let id = route.split(separator: "/")[3]
            if let icon = dressed[String(id)] { return late(render(icon.name, color: icon.color, size: size(path)).map(png)) }
            if let color = custom[String(id)] { return late(render(customArt, color: color, size: size(path)).map(png)) }
            if photographed.contains(String(id)) { return late(HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: photo)) }
        }
        if route == "/v0/messaging/channels/stickers/avatar" {
            if method == "GET" {
                if let color = wornCustom { return render(customArt, color: color, size: size(path)).map(png) }
                return worn.flatMap { render($0.name, color: $0.color, size: size(path)) }.map(png)
            }
            if method == "PUT", let color = sent?["color"]?.stringValue {
                if let name = sent?["name"]?.stringValue { (worn, wornCustom) = (EntityIcon(name: name, color: color), nil) } else if wornCustom != nil { wornCustom = color }
            }
            if method == "DELETE" { (worn, wornCustom) = (nil, nil) }
            let avatar = wornCustom.map { #"{"kind":"icon","source":"custom","color":"\#($0)"}"# }
                ?? worn.map { #"{"kind":"icon","source":"catalog","name":"\#($0.name)","color":"\#($0.color)"}"# } ?? "null"
            return ok(#"{"channel":{"id":"stickers","kind":"channel","name":"release","visibility":"public","createdBy":"steve","lastSeq":0,"memberCount":4,"version":"preview","avatar":\#(avatar)}}"#)
        }
        return nil
    }

    /// `-sloweicons S`: S seconds late.
    private static func late(_ response: HTTP1Response?) -> HTTP1Response? {
        guard let seconds = value("-sloweicons").flatMap(Double.init) else { return response }
        Thread.sleep(forTimeInterval: seconds)
        return response
    }

    /// A stand-in photo: a sunset over a sea.
    private static let photo: Data = {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: 160, height: 160), format: format).pngData { context in
            let colors = [UIColor(red: 0.98, green: 0.62, blue: 0.29, alpha: 1).cgColor, UIColor(red: 0.85, green: 0.32, blue: 0.45, alpha: 1).cgColor,
                          UIColor(red: 0.16, green: 0.29, blue: 0.55, alpha: 1).cgColor]
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray, locations: [0, 0.55, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 0, y: 160), options: [])
            UIColor(red: 1, green: 0.9, blue: 0.6, alpha: 1).setFill()
            UIBezierPath(ovalIn: CGRect(x: 56, y: 52, width: 48, height: 48)).fill()
            UIColor(red: 0.1, green: 0.2, blue: 0.4, alpha: 1).setFill()
            UIRectFill(CGRect(x: 0, y: 100, width: 160, height: 60))
        }
    }()

    /// ThumbHash's encoder (github.com/evanw/thumbhash, MIT,
    /// `rgbaToThumbHash`), as the server makes one for each avatar.
    static func thumbhash(_ data: Data) -> String? {
        guard let image = UIImage(data: data)?.cgImage else { return nil }
        let w = 32, h = 32
        var pixels = [UInt8](repeating: 0, count: w * h * 4)
        guard let context = CGContext(data: &pixels, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        // Straight alpha, as the encoder takes it.
        var rgba = pixels.map(Double.init)
        for j in stride(from: 0, to: rgba.count, by: 4) where rgba[j + 3] > 0 {
            for k in 0..<3 { rgba[j + k] = min(255, rgba[j + k] * 255 / rgba[j + 3]) }
        }
        var avgR = 0.0, avgG = 0.0, avgB = 0.0, avgA = 0.0
        for j in stride(from: 0, to: rgba.count, by: 4) {
            let alpha = rgba[j + 3] / 255
            avgR += alpha / 255 * rgba[j]; avgG += alpha / 255 * rgba[j + 1]; avgB += alpha / 255 * rgba[j + 2]; avgA += alpha
        }
        if avgA > 0 { avgR /= avgA; avgG /= avgA; avgB /= avgA }
        let hasAlpha = avgA < Double(w * h)
        let limit = hasAlpha ? 5.0 : 7.0
        let lx = max(1, Int((limit * Double(w) / Double(max(w, h))).rounded()))
        let ly = max(1, Int((limit * Double(h) / Double(max(w, h))).rounded()))
        var l = [Double](), p = [Double](), q = [Double](), a = [Double]()
        for j in stride(from: 0, to: rgba.count, by: 4) {
            let alpha = rgba[j + 3] / 255
            let r = avgR * (1 - alpha) + alpha / 255 * rgba[j], g = avgG * (1 - alpha) + alpha / 255 * rgba[j + 1], b = avgB * (1 - alpha) + alpha / 255 * rgba[j + 2]
            l.append((r + g + b) / 3); p.append((r + g) / 2 - b); q.append(r - g); a.append(alpha)
        }
        func channel(_ values: [Double], _ nx: Int, _ ny: Int) -> (dc: Double, ac: [Double], scale: Double) {
            var dc = 0.0, ac: [Double] = [], scale = 0.0
            for cy in 0..<ny {
                var cx = 0
                while cx * ny < nx * (ny - cy) {
                    var f = 0.0
                    let fx = (0..<w).map { cos(Double.pi / Double(w) * Double(cx) * (Double($0) + 0.5)) }
                    for y in 0..<h {
                        let fy = cos(Double.pi / Double(h) * Double(cy) * (Double(y) + 0.5))
                        for x in 0..<w { f += values[x + y * w] * fx[x] * fy }
                    }
                    f /= Double(w * h)
                    if cx > 0 || cy > 0 { ac.append(f); scale = max(scale, abs(f)) } else { dc = f }
                    cx += 1
                }
            }
            if scale > 0 { ac = ac.map { 0.5 + 0.5 / scale * $0 } }
            return (dc, ac, scale)
        }
        let lc = channel(l, max(3, lx), max(3, ly)), pc = channel(p, 3, 3), qc = channel(q, 3, 3)
        let ac = hasAlpha ? channel(a, 5, 5) : (dc: 1.0, ac: [], scale: 0.0)
        func round(_ value: Double) -> Int { Int(value.rounded()) }
        let header24 = round(63 * lc.dc) | (round(31.5 + 31.5 * pc.dc) << 6) | (round(31.5 + 31.5 * qc.dc) << 12) | (round(31 * lc.scale) << 18) | ((hasAlpha ? 1 : 0) << 23)
        let header16 = (w > h ? ly : lx) | (round(63 * pc.scale) << 3) | (round(63 * qc.scale) << 9) | ((w > h ? 1 : 0) << 15)
        var hash: [UInt8] = [UInt8(header24 & 255), UInt8((header24 >> 8) & 255), UInt8(header24 >> 16), UInt8(header16 & 255), UInt8(header16 >> 8)]
        if hasAlpha { hash.append(UInt8(round(15 * ac.dc) | (round(15 * ac.scale) << 4))) }
        let start = hasAlpha ? 6 : 5
        var index = 0
        for values in hasAlpha ? [lc.ac, pc.ac, qc.ac, ac.ac] : [lc.ac, pc.ac, qc.ac] {
            for f in values {
                let at = start + (index >> 1)
                while hash.count <= at { hash.append(0) }
                hash[at] |= UInt8(round(15 * f) << ((index & 1) << 2))
                index += 1
            }
        }
        return Data(hash).base64EncodedString()
    }

    /// `?size=N` as the server takes it: the smallest of 64, 128, 256 and
    /// 512 that is at least N; 512 without one.
    private static func size(_ path: String) -> Int {
        let asked = URLComponents(string: path)?.queryItems?.first { $0.name == "size" }?.value.flatMap(Int.init)
        return asked.map(EntityIcon.size) ?? 512
    }

    /// The icon in `color`, `size` pixels square, as the server draws it:
    /// a sixth of each side left clear.
    private static func render(_ name: String, color: String, size: Int = 512) -> Data? {
        let rgba = RGBA(hex: color) ?? .black
        let ink = UIColor(red: rgba.red, green: rgba.green, blue: rgba.blue, alpha: 1)
        let side = CGSize(width: size, height: size)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let folder = value("-iconmasks").map(URL.init(fileURLWithPath:))
        let primary = folder.flatMap { UIImage(contentsOfFile: $0.appendingPathComponent("\(name).primary.png").path) }
        let secondary = folder.flatMap { UIImage(contentsOfFile: $0.appendingPathComponent("\(name).secondary.png").path) }
        return UIGraphicsImageRenderer(size: side, format: format).pngData { _ in
            let bounds = CGRect(origin: .zero, size: side).insetBy(dx: side.width / 6, dy: side.height / 6)
            guard let primary else {
                ink.setFill()
                UIBezierPath(ovalIn: bounds).fill()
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

    /// The crop over `host`, for a wide photo, as Upload image puts it up.
    @MainActor static func crop(host: UIViewController) {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let size = CGSize(width: 1600, height: 1000)
        let wide = UIGraphicsImageRenderer(size: size, format: format).image { context in
            let colors = [UIColor(red: 0.98, green: 0.62, blue: 0.29, alpha: 1).cgColor, UIColor(red: 0.85, green: 0.32, blue: 0.45, alpha: 1).cgColor,
                          UIColor(red: 0.16, green: 0.29, blue: 0.55, alpha: 1).cgColor]
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray, locations: [0, 0.55, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 0, y: 620), options: [])
            UIColor(red: 1, green: 0.9, blue: 0.6, alpha: 1).setFill()
            UIBezierPath(ovalIn: CGRect(x: 1080, y: 380, width: 240, height: 240)).fill()
            UIColor(red: 0.1, green: 0.2, blue: 0.4, alpha: 1).setFill()
            UIRectFill(CGRect(x: 0, y: 620, width: 1600, height: 380))
            UIColor(red: 0.12, green: 0.14, blue: 0.18, alpha: 1).setFill()
            UIBezierPath(rect: CGRect(x: 220, y: 380, width: 60, height: 240)).fill()
            UIBezierPath(ovalIn: CGRect(x: 130, y: 220, width: 240, height: 220)).fill()
        }
        host.present(SquareCropViewController(picture: wide) { _ in }, animated: false)
    }

    /// Kept while the sheet is up: its actions hold the sheet's callbacks.
    @MainActor private static var actions: EntityIconActions?

    /// Change Icon… for #release over `host`, as its row's menu opens it.
    @MainActor static func open(session: Session, host: UIViewController) async {
        let actions = EntityIconActions(session: session, controller: host)
        self.actions = actions
        for _ in 0..<40 where !session.snapshot.references.servesEntityIcons { try? await Task.sleep(for: .milliseconds(250)) }
        let mark: Row.Mark = wornCustom.map { .icon(path: "/v0/messaging/channels/stickers/avatar", color: $0) } ?? .glyph("hash")
        actions.choose(.init(target: .channel("stickers"), name: "release", renamable: true, mark: mark, icon: worn,
                             removable: worn != nil || wornCustom != nil, customColor: wornCustom))
        try? await Task.sleep(for: .seconds(1.5))
        guard let navigation = host.presentedViewController as? UINavigationController,
              let picker = navigation.viewControllers.first as? EntityIconPickerViewController else { return }
        if value("-detent") == "large" { navigation.sheetPresentationController?.selectedDetentIdentifier = .large }
        if value("-detent") == "large" { try? await Task.sleep(for: .seconds(0.6)) }
        picker.drive(pick: value("-pick"), color: value("-color").map { "#" + $0 }, bottom: ProcessInfo.processInfo.arguments.contains("-bottom"))
    }
}
#endif
