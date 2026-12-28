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
/// which a colour picked re-tints; `-wornpick art:<name>` or
/// `-wornpick emoji:<code points>` has it wear art or an emoji.
/// `-tab icons|art|emoji` and `-search <text>` drive the sheet's tabs.
/// Colour art and emoji (`entityArt`, `entityEmoji`) are served too: art
/// is the masks in two fixed colours, an emoji the system's glyph; every
/// icon has a lighter tone for `theme=dark`.
enum ClusterEntityIcons {
    static let served = ProcessInfo.processInfo.arguments.contains("-entityicons")
    static let icons = ["rocket", "star", "heart", "bolt", "flame", "house", "briefcase", "folder", "book", "bulb", "chat", "mail", "bell",
                        "megaphone", "phone", "code", "terminal", "bug", "gear", "wrench", "chart", "target", "trophy", "flag", "calendar",
                        "people", "person", "robot", "brain", "eye", "lock", "key", "shield", "globe", "pin", "cloud", "database", "server",
                        "laptop", "smartphone", "camera", "music", "palette", "coffee", "bag", "coin", "card", "box", "plant", "sparkles"]
    static let colors = ["#5f6368", "#d93025", "#e8710a", "#f9ab00", "#188038", "#12858a", "#1a73e8", "#9334e6", "#d01884"]
    static let darkColors = ["#bdc1c6", "#f28b82", "#fcad70", "#fdd663", "#81c995", "#78d9ec", "#8ab4f8", "#c58af9", "#ff8bcb"]
    /// The art: a mask in two colours of its own.
    static let art: [(name: String, mask: String, ink: String, second: String)] = [
        ("launch", "rocket", "#d93025", "#1a73e8"), ("sunrise", "sparkles", "#f9ab00", "#e8710a"), ("ocean", "cloud", "#1a73e8", "#12858a"),
        ("forest", "plant", "#188038", "#f9ab00"), ("berry", "heart", "#d01884", "#9334e6"), ("gold", "trophy", "#f9ab00", "#e8710a"),
        ("brew", "coffee", "#8d5524", "#e8710a"), ("tune", "music", "#9334e6", "#1a73e8"), ("studio", "palette", "#e8710a", "#188038"),
        ("idea", "bulb", "#f9ab00", "#5f6368"), ("world", "globe", "#12858a", "#188038"), ("snap", "camera", "#5f6368", "#1a73e8"),
        ("spark", "bolt", "#f9ab00", "#d93025"), ("home", "house", "#d93025", "#8d5524"), ("guard", "shield", "#1a73e8", "#f9ab00"),
        ("mind", "brain", "#d01884", "#f9ab00")]
    /// A few emoji in each category, as the catalog lists them.
    static let emoji: [(emoji: String, name: String, category: String, keywords: [String])] = [
        ("😀", "grinning face", "smileys", ["happy", "smile"]), ("😂", "face with tears of joy", "smileys", ["laugh"]), ("😍", "heart eyes", "smileys", ["love"]),
        ("🤔", "thinking face", "smileys", ["hmm"]), ("😎", "smiling face with sunglasses", "smileys", ["cool"]), ("🥳", "partying face", "smileys", ["party"]),
        ("😴", "sleeping face", "smileys", ["tired"]), ("🤖", "robot", "smileys", ["bot"]), ("👻", "ghost", "smileys", ["boo"]),
        ("👋", "waving hand", "people", ["hello"]), ("👍", "thumbs up", "people", ["yes"]), ("🙏", "folded hands", "people", ["please"]),
        ("💪", "flexed biceps", "people", ["strong"]), ("🧑‍💻", "technologist", "people", ["coder", "laptop"]), ("👩‍🍳", "woman cook", "people", ["chef"]),
        ("🐶", "dog face", "animals", ["puppy"]), ("🐱", "cat face", "animals", ["kitten"]), ("🦊", "fox", "animals", []), ("🐼", "panda", "animals", []),
        ("🐙", "octopus", "animals", []), ("🌵", "cactus", "animals", ["plant"]), ("🌸", "cherry blossom", "animals", ["flower"]),
        ("🍕", "pizza", "food", []), ("🍔", "hamburger", "food", ["burger"]), ("🍣", "sushi", "food", []), ("☕", "hot beverage", "food", ["coffee"]),
        ("🍩", "doughnut", "food", ["donut"]), ("🥐", "croissant", "food", ["bakery"]),
        ("🚀", "rocket", "travel", ["launch", "space"]), ("✈️", "airplane", "travel", ["flight"]), ("🏝️", "desert island", "travel", ["beach"]),
        ("🌋", "volcano", "travel", []), ("🌙", "crescent moon", "travel", ["night"]), ("⚡", "high voltage", "travel", ["bolt"]),
        ("⚽", "soccer ball", "activities", ["football"]), ("🎮", "video game", "activities", ["game"]), ("🎨", "artist palette", "activities", ["art", "paint"]),
        ("🏆", "trophy", "activities", ["win"]), ("🎉", "party popper", "activities", ["celebrate"]),
        ("💡", "light bulb", "objects", ["idea"]), ("📚", "books", "objects", ["library"]), ("🔧", "wrench", "objects", ["tool"]),
        ("💻", "laptop", "objects", ["computer"]), ("📷", "camera", "objects", ["photo"]), ("🔒", "locked", "objects", ["secure"]),
        ("❤️", "red heart", "symbols", ["love"]), ("✅", "check mark button", "symbols", ["done"]), ("⭐", "star", "symbols", []),
        ("🔥", "fire", "symbols", ["hot"]), ("♻️", "recycling symbol", "symbols", []),
        ("🏁", "chequered flag", "flags", ["finish"]), ("🏳️‍🌈", "rainbow flag", "flags", ["pride"]), ("🇩🇪", "flag: Germany", "flags", []),
        ("🇯🇵", "flag: Japan", "flags", []), ("🇺🇸", "flag: United States", "flags", [])]

    static func dark(_ color: String) -> String? {
        colors.firstIndex(of: color.lowercased()).map { darkColors[$0] }
    }

    /// Art or an emoji #release wears instead (`-wornpick`).
    nonisolated(unsafe) static var wornPick: EntityPick? = value("-wornpick").flatMap { worn in
        let parts = worn.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return nil }
        return parts[0] == "art" ? .art(parts[1]) : parts[0] == "emoji" ? character(parts[1]).map(EntityPick.emoji) : nil
    }

    /// The emoji its code points name (`1f680`, `1f3f3-fe0f-200d-1f308`).
    static func character(_ codepoints: String) -> String? {
        let scalars = codepoints.split(separator: "-").compactMap { UInt32($0, radix: 16).flatMap(Unicode.Scalar.init) }
        return scalars.isEmpty ? nil : String(String.UnicodeScalarView(scalars))
    }

    /// The sidebar's art and emoji (`-iconavatars`): #design in art, #colours an emoji.
    static let dressedPicks: [String: EntityPick] = ProcessInfo.processInfo.arguments.contains("-iconavatars")
        ? ["design": .art("sunrise"), "seven": .emoji("🎨")] : [:]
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
                joined.channel.avatar = AgentWire.Avatar(thumbhash: png.isEmpty ? nil : thumbhash(png), kind: "icon", source: "catalog", name: icon.name, color: icon.color,
                                                         darkColor: dark(icon.color))
            } else if let color = custom[joined.channel.id], let png = render(customArt, color: color) {
                joined.channel.avatar = AgentWire.Avatar(thumbhash: thumbhash(png), kind: "icon", source: "custom", color: color, darkColor: dark(color))
            } else if let pick = dressedPicks[joined.channel.id], let png = render(pick, size: 64) {
                joined.channel.avatar = avatar(pick, thumbhash: thumbhash(png))
            } else if photographed.contains(joined.channel.id) {
                joined.channel.avatar = AgentWire.Avatar(thumbhash: thumbhash(photo), kind: "image")
            }
            return joined
        }
    }

    static func capable(_ bootstrap: String) -> String {
        guard served else { return bootstrap }
        if bootstrap.contains(#""capabilities":{"#) {
            return bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"entityAvatars":true,"entityIcons":true,"entityPictures":true,"entityArt":true,"entityEmoji":true,"#)
        }
        return String(bootstrap.trimmingCharacters(in: .whitespacesAndNewlines).dropLast()) + #","health":{"ready":true,"capabilities":{"vaults":true,"vaultsApi":true,"vaultLinks":true,"entityAvatars":true,"entityIcons":true,"entityPictures":true,"entityArt":true,"entityEmoji":true}}}"#
    }

    /// What the helper bot wears (`-boticon rocket:9334e6`, with
    /// `-botkinds`): set by a PUT too.
    nonisolated(unsafe) static var botIcon: EntityIcon? = value("-boticon").flatMap { worn in
        let parts = worn.split(separator: ":").map(String.init)
        return parts.count == 2 ? EntityIcon(name: parts[0], color: "#" + parts[1]) : nil
    }

    /// The helper bot's `avatar`, as the server says it.
    static var botAvatar: String {
        botIcon.map { #"{"kind":"icon","source":"catalog","name":"\#($0.name)","color":"\#($0.color)","darkColor":"\#(dark($0.color) ?? $0.color)"}"# } ?? "null"
    }

    /// Art or an emoji as the server says it.
    static func avatar(_ pick: EntityPick, thumbhash: String?) -> AgentWire.Avatar {
        switch pick {
        case .icon(let icon): AgentWire.Avatar(thumbhash: thumbhash, kind: "icon", source: "catalog", name: icon.name, color: icon.color, darkColor: dark(icon.color))
        case .art(let name): AgentWire.Avatar(thumbhash: thumbhash, kind: "art", name: name)
        case .emoji(let emoji): AgentWire.Avatar(thumbhash: thumbhash, kind: "emoji", emoji: emoji)
        }
    }

    static func json(_ avatar: AgentWire.Avatar?) -> String {
        avatar.flatMap { try? JSONEncoder().encode($0) }.map { String(decoding: $0, as: UTF8.self) } ?? "null"
    }

    static func answer(_ method: String, _ path: String, sent: JSONValue?) -> HTTP1Response? {
        guard served else { return nil }
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        func png(_ data: Data) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: data) }
        let route = path.split(separator: "?", maxSplits: 1).first.map(String.init) ?? path
        if method == "GET", route == "/v0/entity-icons" {
            func list(_ values: [String]) -> String { "[" + values.map { "\"\($0)\"" }.joined(separator: ",") + "]" }
            let emojis = emoji.map { #"{"emoji":"\#($0.emoji)","name":"\#($0.name)","category":"\#($0.category)","keywords":\#(list($0.keywords))}"# }.joined(separator: ",")
            // `-artsections`: the art as `{name, section}`, in three runs.
            let pieces = ProcessInfo.processInfo.arguments.contains("-artsections")
                ? "[" + art.enumerated().map { #"{"name":"\#($1.name)","section":"\#(["work", "nature", "fun"][$0 % 3])"}"# }.joined(separator: ",") + "]"
                : list(art.map(\.name))
            return ok(#"{"icons":\#(list(icons)),"colors":\#(list(colors)),"darkColors":\#(list(darkColors)),"art":\#(pieces),"emoji":[\#(emojis)]}"#)
        }
        if method == "GET", route.hasPrefix("/v0/entity-icons/art/"), route.hasSuffix(".png") {
            return render(.art(String(route.dropFirst("/v0/entity-icons/art/".count).dropLast(4))), size: size(path)).map(png)
        }
        // No emoji route: the app draws emoji itself, so a read of one fails here.
        if method == "GET", route.hasPrefix("/v0/entity-icons/emoji/") { return HTTP1Response(status: 404, headers: [:], body: Data()) }
        if method == "GET", route.hasPrefix("/v0/entity-icons/"), route.hasSuffix(".png") {
            let name = String(route.dropFirst("/v0/entity-icons/".count).dropLast(4))
            let color = URLComponents(string: path)?.queryItems?.first { $0.name == "color" }?.value ?? colors[0]
            return render(name, color: tone(color, path), size: size(path)).map(png)
        }
        if method == "GET", route.hasPrefix("/v0/messaging/channels/"), route.hasSuffix("/avatar") {
            let id = route.split(separator: "/")[3]
            if let icon = dressed[String(id)] { return late(render(icon.name, color: tone(icon.color, path), size: size(path)).map(png)) }
            if let color = custom[String(id)] { return late(render(customArt, color: tone(color, path), size: size(path)).map(png)) }
            if let pick = dressedPicks[String(id)] {
                if case .emoji = pick { return HTTP1Response(status: 404, headers: [:], body: Data()) }
                return late(render(pick, size: size(path)).map(png))
            }
            if photographed.contains(String(id)) { return late(HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: photo)) }
        }
        if route == "/v0/bots/helper/avatar" {
            if method == "GET" { return botIcon.flatMap { render($0.name, color: tone($0.color, path), size: size(path)) }.map(png) }
            if method == "PUT", let name = sent?["name"]?.stringValue, let color = sent?["color"]?.stringValue {
                botIcon = EntityIcon(name: name, color: color)
                return ok(#"{"bot":{"id":"helper","name":"Release helper","version":"hv1","avatar":\#(botAvatar)}}"#)
            }
            return nil
        }
        if route == "/v0/messaging/channels/stickers/avatar" {
            if method == "GET" {
                if let color = wornCustom { return render(customArt, color: tone(color, path), size: size(path)).map(png) }
                if case .emoji? = wornPick { return HTTP1Response(status: 404, headers: [:], body: Data()) }
                if let wornPick { return render(wornPick, size: size(path)).map(png) }
                return worn.flatMap { render($0.name, color: tone($0.color, path), size: size(path)) }.map(png)
            }
            if method == "PUT" {
                switch sent?["kind"]?.stringValue {
                case "art": if let name = sent?["name"]?.stringValue { (worn, wornCustom, wornPick) = (nil, nil, .art(name)) }
                case "emoji": if let emoji = sent?["emoji"]?.stringValue { (worn, wornCustom, wornPick) = (nil, nil, .emoji(emoji)) }
                default:
                    if let color = sent?["color"]?.stringValue {
                        if let name = sent?["name"]?.stringValue { (worn, wornCustom, wornPick) = (EntityIcon(name: name, color: color), nil, nil) } else if wornCustom != nil { wornCustom = color }
                    }
                }
            }
            if method == "DELETE" { (worn, wornCustom, wornPick) = (nil, nil, nil) }
            let avatar = wornCustom.map { #"{"kind":"icon","source":"custom","color":"\#($0)","darkColor":"\#(dark($0) ?? $0)"}"# }
                ?? wornPick.map { json(avatar($0, thumbhash: nil)) }
                ?? worn.map { json(avatar(.icon($0), thumbhash: nil)) } ?? "null"
            return ok(#"{"channel":{"id":"stickers","kind":"channel","name":"release","visibility":"public","createdBy":"steve","lastSeq":0,"memberCount":4,"version":"preview","avatar":\#(avatar)}}"#)
        }
        return nil
    }

    /// `pick` rendered as an avatar route serves it, at `path`'s size and theme.
    static func picture(_ pick: EntityPick, path: String) -> Data? {
        if case .icon(let icon) = pick { return render(icon.name, color: tone(icon.color, path), size: size(path)) }
        if case .emoji = pick { return nil }
        return render(pick, size: size(path))
    }

    /// `-sloweicons S`: S seconds late.
    private static func late(_ response: HTTP1Response?) -> HTTP1Response? {
        guard let seconds = value("-sloweicons").flatMap(Double.init) else { return response }
        Thread.sleep(forTimeInterval: seconds)
        return response
    }

    /// A stand-in photo: a sunset over a sea.
    static let photo: Data = {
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

    /// `color`, or its lighter tone where `path` asks for `theme=dark`.
    private static func tone(_ color: String, _ path: String) -> String {
        path.contains("theme=dark") ? dark(color) ?? color : color
    }

    /// Art (its mask in its two colours) or an emoji, edge to edge on a
    /// clear square, as the server draws them.
    static func render(_ pick: EntityPick, size: Int = 512) -> Data? {
        let side = CGSize(width: size, height: size)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        switch pick {
        case .icon(let icon):
            return render(icon.name, color: icon.color, size: size)
        case .art(let name):
            guard let piece = art.first(where: { $0.name == name }) else { return nil }
            let folder = value("-iconmasks").map(URL.init(fileURLWithPath:))
            let primary = folder.flatMap { UIImage(contentsOfFile: $0.appendingPathComponent("\(piece.mask).primary.png").path) }
            let secondary = folder.flatMap { UIImage(contentsOfFile: $0.appendingPathComponent("\(piece.mask).secondary.png").path) }
            func ink(_ hex: String) -> UIColor { let rgba = RGBA(hex: hex) ?? .black; return UIColor(red: rgba.red, green: rgba.green, blue: rgba.blue, alpha: 1) }
            return UIGraphicsImageRenderer(size: side, format: format).pngData { _ in
                let bounds = CGRect(origin: .zero, size: side).insetBy(dx: side.width / 16, dy: side.height / 16)
                guard let primary else {
                    ink(piece.ink).setFill()
                    UIBezierPath(ovalIn: bounds).fill()
                    return
                }
                secondary?.withTintColor(ink(piece.second), renderingMode: .alwaysOriginal).draw(in: bounds)
                primary.withTintColor(ink(piece.ink), renderingMode: .alwaysOriginal).draw(in: bounds)
            }
        case .emoji(let emoji):
            return UIGraphicsImageRenderer(size: side, format: format).pngData { _ in
                let text = NSAttributedString(string: emoji, attributes: [.font: UIFont.systemFont(ofSize: CGFloat(size) * 0.8)])
                let measured = text.size()
                text.draw(at: CGPoint(x: (side.width - measured.width) / 2, y: (side.height - measured.height) / 2))
            }
        }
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

    /// Kept while the sheet is up: its actions hold the sheet's callbacks.
    @MainActor private static var actions: EntityIconActions?
    @MainActor static func keep(_ actions: EntityIconActions) { self.actions = actions }

    /// Change Icon… for #release over `host`, as its row's menu opens it.
    @MainActor static func open(session: Session, host: UIViewController) async {
        let actions = EntityIconActions(session: session, controller: host)
        self.actions = actions
        for _ in 0..<40 where !session.snapshot.references.servesEntityIcons { try? await Task.sleep(for: .milliseconds(250)) }
        let path = "/v0/messaging/channels/stickers/avatar"
        let face: EntityFace? = if let color = wornCustom ?? worn?.color { EntityFace(color: color, darkColor: dark(color)) } else if case .emoji(let emoji)? = wornPick { EntityFace(emoji: emoji) } else if wornPick != nil { .neutral } else { nil }
        let mark: Row.Mark = face.map { .icon(path: path, face: $0) } ?? .glyph("hash")
        actions.choose(.init(target: .channel("stickers"), name: "release", renamable: true, mark: mark,
                             markTint: face == nil ? (Palette.tileBlue, Palette.tileBlueFill) : nil, pick: wornPick ?? worn.map(EntityPick.icon),
                             removable: worn != nil || wornCustom != nil || wornPick != nil, customColor: wornCustom, icons: true, art: true, emoji: true))
        try? await Task.sleep(for: .seconds(1.5))
        guard let navigation = host.presentedViewController as? UINavigationController,
              let picker = navigation.viewControllers.first as? EntityIconPickerViewController else { return }
        if value("-detent") == "large" { navigation.sheetPresentationController?.selectedDetentIdentifier = .large }
        if value("-detent") == "large" { try? await Task.sleep(for: .seconds(0.6)) }
        let tab: EntityIconPickerViewController.Tab? = switch value("-tab") { case "icons": .icons; case "art": .art; case "emoji": .emoji; default: nil }
        let pick = value("-tab") == "emoji" ? value("-pick").flatMap(character) : value("-pick")
        picker.drive(tab: tab, pick: pick, color: value("-color").map { "#" + $0 }, search: value("-search"), bottom: ProcessInfo.processInfo.arguments.contains("-bottom"))
    }
}
#endif
