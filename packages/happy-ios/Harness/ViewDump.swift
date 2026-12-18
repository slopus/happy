import CoreText
@testable import HappyLayout
@testable import HappyUI
import UIKit
import UltraList

/// `-dumpViews <name>`: six seconds after launch, every view and layer
/// under the window as JSON in Documents/views-<name>.json, for rebuilding
/// a screen elsewhere: class, frame in window points, corners, colours
/// resolved for the view's own traits, alpha, text and its faces. Home's
/// rows and the chat's messages draw bitmaps rather than subviews, so
/// their drawings (`SidebarItemDrawing`, `ChatRowPlan`) are reflected
/// too, their frames from `origin`.
@MainActor
enum ViewDump {
    static func schedule(window: UIWindow, arguments: [String]) {
        guard let index = arguments.firstIndex(of: "-dumpViews"), arguments.indices.contains(index + 1) else { return }
        let name = arguments[index + 1]
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(6))
            let dump: [String: Any] = ["window": rect(window.bounds), "scale": window.screen.scale, "root": view(window, in: window)]
            let url = URL.documentsDirectory.appendingPathComponent("views-\(name).json")
            if let data = try? JSONSerialization.data(withJSONObject: dump, options: [.prettyPrinted, .sortedKeys]) { try? data.write(to: url) }
            print("VIEW_DUMP \(url.path)")
        }
    }

    private static func view(_ view: UIView, in window: UIWindow) -> [String: Any] {
        let traits = view.traitCollection
        var out: [String: Any] = [
            "class": String(describing: type(of: view)),
            "frame": rect(view.convert(view.bounds, to: window)),
            "alpha": view.alpha,
        ]
        if view.isHidden { out["hidden"] = true }
        if view.clipsToBounds { out["clips"] = true }
        out.merge(layer(view.layer, traits: traits)) { a, _ in a }
        if let color = view.backgroundColor { out["backgroundColor"] = hex(color, traits) }
        if view.tintColor != nil, !(view is UIWindow) { out["tintColor"] = hex(view.tintColor, traits) }
        switch view {
        case let label as UILabel:
            out["text"] = label.text ?? ""
            out["font"] = font(label.font)
            out["textColor"] = hex(label.textColor, traits)
            out["numberOfLines"] = label.numberOfLines
            out["textAlignment"] = label.textAlignment.rawValue
            if let attributed = label.attributedText { out["attributed"] = runs(attributed, traits) }
        case let text as UITextView:
            out["text"] = text.text ?? ""
            if let font = text.font { out["font"] = Self.font(font) }
            if let color = text.textColor { out["textColor"] = hex(color, traits) }
            out["textContainerInset"] = [text.textContainerInset.top, text.textContainerInset.left, text.textContainerInset.bottom, text.textContainerInset.right]
            out["attributed"] = runs(text.attributedText, traits)
        case let field as UITextField:
            out["text"] = field.text ?? ""
            out["placeholder"] = field.placeholder ?? ""
            if let font = field.font { out["font"] = Self.font(font) }
        case let image as UIImageView:
            if let picture = image.image {
                out["image"] = ["size": [picture.size.width, picture.size.height], "scale": picture.scale, "template": picture.renderingMode == .alwaysTemplate]
            }
            out["contentMode"] = image.contentMode.rawValue
        default:
            break
        }
        // What a bitmap row draws, as its values.
        let mirror = Mirror(reflecting: view)
        for child in allChildren(mirror) {
            let origin = point(view.convert(CGPoint.zero, to: window))
            if let item = child.value as? SidebarItem {
                let drawing = item.entry.drawing
                var drawn: [String: Any] = ["origin": origin, "entry": reflect(item.entry, traits: traits, depth: 0)]
                // The faces and inks it draws with, resolved for its appearance.
                UITraitCollection.appearance(dark: drawing.dark, theme: drawing.theme).performAsCurrent {
                    let current = UITraitCollection.current
                    drawn["title"] = runs(drawing.title, current)
                    drawn["sectionHeading"] = ["font": font(RowView.groupedHeadingFont), "kern": GroupedSidebarMetrics.headingSize * RowView.groupedHeadingTracking,
                                               "uppercased": true, "color": hex(UIColor(Palette.settingsSecondary), current)]
                    drawn["separatorColor"] = hex(UIColor(Palette.groupedSeparator), current)
                    drawn["detailFont"] = font(Fonts.ui(.regular, size: GroupedSidebarMetrics.detailSize))
                }
                out["drawing"] = drawn
            }
            var held: Any? = child.value
            if let optional = Mirror(reflecting: child.value).children.first, Mirror(reflecting: child.value).displayStyle == .optional { held = optional.value }
            if let plan = held as? ChatRowPlan {
                out["plan"] = ["origin": origin, "size": [plan.size.width, plan.size.height], "alpha": plan.alpha, "items": plan.items.map { reflect($0, traits: traits, depth: 0) }]
            }
            if let text = held as? ChatTextLayout, out["textLayout"] == nil {
                out["textLayout"] = ["origin": origin, "layout": textLayout(text, traits)]
            }
        }
        if let list = view as? UltraListView {
            var rows: [[String: Any]] = []
            for index in list.loadedIndexRange {
                guard let row = list.items[index] as? ChatUltraRow, let shown = list.loadedItemView(at: index) else { continue }
                rows.append(["identity": row.identity, "origin": point(shown.convert(CGPoint.zero, to: window)), "size": [row.plan.size.width, row.plan.size.height],
                             "alpha": row.plan.alpha, "items": row.plan.items.map { reflect($0, traits: shown.traitCollection, depth: 0) }])
            }
            out["chatRows"] = rows
        }
        let sublayers = (view.layer.sublayers ?? []).filter { layer in !view.subviews.contains { $0.layer === layer } }
        if !sublayers.isEmpty { out["layers"] = sublayers.map { Self.sublayer($0, traits: traits, window: window) } }
        if !view.subviews.isEmpty { out["subviews"] = view.subviews.map { Self.view($0, in: window) } }
        return out
    }

    private static func layer(_ layer: CALayer, traits: UITraitCollection) -> [String: Any] {
        var out: [String: Any] = [:]
        if layer.cornerRadius > 0 { out["cornerRadius"] = layer.cornerRadius; out["cornerCurve"] = layer.cornerCurve.rawValue; out["maskedCorners"] = layer.maskedCorners.rawValue }
        if layer.borderWidth > 0 { out["borderWidth"] = layer.borderWidth; out["borderColor"] = layer.borderColor.map { cg($0) } ?? "none" }
        if layer.shadowOpacity > 0 {
            out["shadow"] = ["opacity": layer.shadowOpacity, "radius": layer.shadowRadius, "offset": [layer.shadowOffset.width, layer.shadowOffset.height], "color": layer.shadowColor.map { cg($0) } ?? "none"]
        }
        if layer.opacity != 1 { out["layerOpacity"] = layer.opacity }
        if !layer.filters.isNilOrEmpty { out["filters"] = (layer.filters ?? []).map { String(describing: $0) } }
        if layer.compositingFilter != nil { out["compositingFilter"] = String(describing: layer.compositingFilter!) }
        if layer.contents != nil { out["hasContents"] = true }
        return out
    }

    private static func sublayer(_ layer: CALayer, traits: UITraitCollection, window: UIWindow) -> [String: Any] {
        var out = Self.layer(layer, traits: traits)
        out["class"] = String(describing: type(of: layer))
        out["frame"] = rect(layer.convert(layer.bounds, to: window.layer))
        if let color = layer.backgroundColor { out["backgroundColor"] = cg(color) }
        if layer.isHidden { out["hidden"] = true }
        if let shape = layer as? CAShapeLayer {
            out["fillColor"] = shape.fillColor.map { cg($0) } ?? "none"
            out["strokeColor"] = shape.strokeColor.map { cg($0) } ?? "none"
            out["lineWidth"] = shape.lineWidth
            if let path = shape.path { out["pathBounds"] = rect(path.boundingBox) }
        }
        if let gradient = layer as? CAGradientLayer {
            out["gradient"] = ["colors": (gradient.colors ?? []).map { cg($0 as! CGColor) }, "locations": gradient.locations ?? [], "start": point(gradient.startPoint), "end": point(gradient.endPoint)]
        }
        if let text = layer as? CATextLayer { out["text"] = String(describing: text.string ?? "") }
        if let sub = layer.sublayers, !sub.isEmpty { out["layers"] = sub.map { sublayer($0, traits: traits, window: window) } }
        return out
    }

    /// A value as JSON: rects as [x, y, w, h], colours resolved, attributed
    /// strings as runs, structs and enums by their fields.
    private static func reflect(_ value: Any, traits: UITraitCollection, depth: Int) -> Any {
        switch value {
        case let v as CGRect: return rect(v)
        case let v as CGPoint: return point(v)
        case let v as CGSize: return [finite(Double(v.width)), finite(Double(v.height))]
        case let v as CGFloat: return finite(Double(v))
        case let v as Double: return finite(v)
        case let v as Float: return finite(Double(v))
        case let v as Int: return v
        case let v as UInt64: return v
        case let v as UInt: return v
        case let v as CACornerMask: return v.rawValue
        case let v as ChatTextLayout: return textLayout(v, traits)
        case let v as ChatRowPlan: return ["size": [v.size.width, v.size.height], "alpha": v.alpha, "items": v.items.map { reflect($0, traits: traits, depth: depth + 1) }]
        case let v as Bool: return v
        case let v as String: return v
        case let v as UIColor: return hex(v, traits)
        case let v as ColorToken: return ["resolved": hex(UIColor(v), traits), "role": v.role.map { String(describing: $0) } ?? "none"]
        case let v as UIFont: return font(v)
        case let v as NSAttributedString: return runs(v, traits)
        case let v as NSLayoutManager: return lines(v)
        case is UIImage, is CGImage, is NSTextStorage, is NSTextContainer: return String(describing: type(of: value))
        default: break
        }
        guard depth < 8 else { return String(describing: type(of: value)) }
        let mirror = Mirror(reflecting: value)
        if mirror.displayStyle == .optional { return mirror.children.first.map { reflect($0.value, traits: traits, depth: depth) } ?? NSNull() }
        if mirror.displayStyle == .collection || mirror.displayStyle == .set {
            return mirror.children.prefix(300).map { reflect($0.value, traits: traits, depth: depth + 1) }
        }
        if mirror.displayStyle == .enum {
            guard let child = mirror.children.first else { return String(describing: value) }
            return [child.label ?? "case": reflect(child.value, traits: traits, depth: depth + 1)]
        }
        let children = allChildren(mirror)
        if children.isEmpty { return String(describing: value) }
        if mirror.displayStyle == .tuple { return children.map { reflect($0.value, traits: traits, depth: depth + 1) } }
        var out: [String: Any] = ["_type": String(describing: type(of: value))]
        for child in children {
            guard let label = child.label else { continue }
            if String(describing: type(of: child.value)).contains("->") { continue }
            out[label] = reflect(child.value, traits: traits, depth: depth + 1)
        }
        return out
    }

    /// A chat text: its runs, size and where each line sits, from its top-left.
    private static func textLayout(_ text: ChatTextLayout, _ traits: UITraitCollection) -> [String: Any] {
        var out: [String: Any] = ["width": finite(Double(text.width)), "maxLines": text.maxLines, "size": [text.size.width, text.size.height], "leading": text.leading, "runs": runs(text.string, traits)]
        if let manager = Mirror(reflecting: text).descendant("manager") as? NSLayoutManager { out["lines"] = lines(manager) }
        return out
    }

    private static func allChildren(_ mirror: Mirror) -> [Mirror.Child] {
        var children = Array(mirror.children)
        var superclass = mirror.superclassMirror
        while let next = superclass, children.count < 400 {
            children += next.children
            superclass = next.superclassMirror
        }
        return children
    }

    /// Where each laid-out line sits, and its words.
    private static func lines(_ manager: NSLayoutManager) -> [[String: Any]] {
        guard let storage = manager.textStorage else { return [] }
        var out: [[String: Any]] = []
        manager.enumerateLineFragments(forGlyphRange: manager.glyphRange(for: manager.textContainers.first ?? NSTextContainer())) { lineRect, used, _, glyphs, _ in
            let characters = manager.characterRange(forGlyphRange: glyphs, actualGlyphRange: nil)
            let location = manager.location(forGlyphAt: glyphs.location)
            out.append(["rect": rect(lineRect), "used": rect(used), "baseline": location.y, "text": (storage.string as NSString).substring(with: characters)])
        }
        return out
    }

    private static func runs(_ string: NSAttributedString, _ traits: UITraitCollection) -> [[String: Any]] {
        var out: [[String: Any]] = []
        string.enumerateAttributes(in: NSRange(location: 0, length: string.length)) { attributes, range, _ in
            var run: [String: Any] = ["text": (string.string as NSString).substring(with: range)]
            if let font = attributes[.font] as? UIFont { run["font"] = Self.font(font) }
            if let color = attributes[.foregroundColor] as? UIColor { run["color"] = hex(color, traits) }
            if let color = attributes[.backgroundColor] as? UIColor { run["background"] = hex(color, traits) }
            if let kern = attributes[.kern] as? NSNumber { run["kern"] = kern.doubleValue }
            if let tracking = attributes[.tracking] as? NSNumber { run["tracking"] = tracking.doubleValue }
            if let offset = attributes[.baselineOffset] as? NSNumber { run["baselineOffset"] = offset.doubleValue }
            if let underline = attributes[.underlineStyle] as? NSNumber { run["underline"] = underline.intValue }
            if let color = attributes[.underlineColor] as? UIColor { run["underlineColor"] = hex(color, traits) }
            if attributes[.link] != nil { run["link"] = String(describing: attributes[.link]!) }
            if let paragraph = attributes[.paragraphStyle] as? NSParagraphStyle {
                run["paragraph"] = ["minimumLineHeight": paragraph.minimumLineHeight, "maximumLineHeight": paragraph.maximumLineHeight, "lineSpacing": paragraph.lineSpacing,
                                    "lineHeightMultiple": paragraph.lineHeightMultiple, "paragraphSpacing": paragraph.paragraphSpacing, "paragraphSpacingBefore": paragraph.paragraphSpacingBefore,
                                    "alignment": paragraph.alignment.rawValue, "firstLineHeadIndent": paragraph.firstLineHeadIndent, "headIndent": paragraph.headIndent,
                                    "lineBreakMode": paragraph.lineBreakMode.rawValue]
            }
            out.append(run)
        }
        return out
    }

    private static func font(_ font: UIFont) -> [String: Any] {
        ["name": font.fontName, "family": font.familyName, "pointSize": font.pointSize, "ascender": font.ascender, "descender": font.descender,
         "lineHeight": font.lineHeight, "capHeight": font.capHeight, "xHeight": font.xHeight]
    }

    private static func rect(_ r: CGRect) -> [Any] { [r.origin.x, r.origin.y, r.size.width, r.size.height].map { finite(Double($0)) } }
    private static func point(_ p: CGPoint) -> [Any] { [p.x, p.y].map { finite(Double($0)) } }
    /// JSON holds no infinity: an unbounded width reads as a string.
    private static func finite(_ v: Double) -> Any { v.isFinite ? v : (v.isNaN ? "nan" : (v > 0 ? "inf" : "-inf")) }

    private static func hex(_ color: UIColor, _ traits: UITraitCollection) -> String {
        cg(color.resolvedColor(with: traits).cgColor)
    }

    private static func cg(_ color: CGColor) -> String {
        guard let srgb = CGColorSpace(name: CGColorSpace.sRGB), let converted = color.converted(to: srgb, intent: .defaultIntent, options: nil),
              let c = converted.components, c.count >= 3 else {
            let c = color.components ?? []
            return c.count == 2 ? String(format: "#%02x%02x%02x%02x", Int((c[0] * 255).rounded()), Int((c[0] * 255).rounded()), Int((c[0] * 255).rounded()), Int((c[1] * 255).rounded())) : "?"
        }
        func byte(_ v: CGFloat) -> Int { Int((min(max(v, 0), 1) * 255).rounded()) }
        return String(format: "#%02x%02x%02x%02x", byte(c[0]), byte(c[1]), byte(c[2]), byte(c.count > 3 ? c[3] : 1))
    }
}

private extension Optional where Wrapped: Collection {
    var isNilOrEmpty: Bool { self?.isEmpty ?? true }
}
