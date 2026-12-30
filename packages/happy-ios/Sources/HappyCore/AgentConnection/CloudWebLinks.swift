import Foundation
import HappyWire

/// A Happy Cloud server's links: plain addresses in its web app, so they
/// say who they're for and open from any browser.
///
///     https://<name>.<web>/<rest>
///
/// is `happy://<rest>` on the server called `<name>`: the mapping is
/// mechanical, `happy://artifacts/<id>?version=2` ↔
/// `https://acme.<web>/artifacts/<id>?version=2`, with no instance ID.
/// The grammar is `HappyLink`'s: anything it doesn't read exactly, or reads
/// in another spelling, is no link, so a web link only ever opens a
/// canonical Happy link. Local Happy Agent installations keep
/// link.happy.page (`HappyShareLink`).
public enum CloudWebLink {
    /// The link `url` is, its `server` set; nil for anything that is not
    /// exactly one: another host or scheme, a port or userinfo, a name the
    /// accounts service couldn't accept, a path `HappyLink` doesn't read
    /// canonically, an instance link.
    public static func parse(_ url: String) -> HappyLink? {
        guard url.utf16.count <= HappyLink.maxLength, url.hasPrefix(scheme) else { return nil }
        let rest = url.dropFirst(scheme.count)
        guard let slash = rest.firstIndex(of: "/") else { return nil }
        let host = rest[..<slash]
        let suffix = "." + HappyCloud.web
        guard host.hasSuffix(suffix) else { return nil }
        let name = String(host.dropLast(suffix.count))
        guard HappyCloud.isValidName(name) else { return nil }
        let happyURL = "happy:/" + rest[slash...]
        guard var link = HappyLink(happyURL), link.instanceId == nil, link.url == happyURL else { return nil }
        link.server = name
        return link
    }

    /// The web link to `link` on the server called `name`. A vault is written
    /// `surfaces/<id>`, which every app and the web open; `vaults/<id>` is
    /// read too. Nil for a name
    /// no server has, or a link the grammar can't express. An instance or
    /// server the link names is left out: the server is `name`.
    public static func format(_ link: HappyLink, server name: String) -> String? {
        guard HappyCloud.isValidName(name),
              let url = HappyLink(shared(link.target), providerOptions: link.providerOptions, setting: link.setting).url, url.hasPrefix("happy://") else { return nil }
        return scheme + name + "." + HappyCloud.web + "/" + url.dropFirst("happy://".count)
    }

    private static func shared(_ target: HappyLink.Target) -> HappyLink.Target {
        switch target {
        case .reference(var reference) where reference.kind == .vault:
            reference.kind = .surface
            return .reference(reference)
        case .file(var file):
            if case .vault(let id) = file.target { file.target = .surface(id) }
            return .file(file)
        default: return target
        }
    }

    /// Whether `text` may hold one: a quick test before a scan.
    public static func mayHold(_ text: String) -> Bool {
        // Most messages have no link. Don't look up and build the
        // configured host for each reference scan of plain text.
        text.utf8.contains(UInt8(ascii: "/")) && text.contains("." + HappyCloud.web + "/")
    }

    /// Each web link written out bare in `text`, not as a Markdown link's
    /// destination or words: its UTF-16 range, less the sentence's
    /// trailing punctuation, and the address. Only exactly one counts.
    public static func bare(in text: String) -> [(range: NSRange, url: String)] {
        guard mayHold(text) else { return [] }
        let ns = text as NSString
        let host = NSRegularExpression.escapedPattern(for: HappyCloud.web)
        let found = try! NSRegularExpression(pattern: "https://[a-z0-9-]{3,32}\\.\(host)/[A-Za-z0-9\\-._~!$&'*+,;=:@%/?#]+")
        return found.matches(in: text, range: NSRange(location: 0, length: ns.length)).compactMap { match in
            let before = ns.substring(to: match.range.location)
            if before.hasSuffix("](") || before.hasSuffix("[") { return nil }
            var url = Substring(ns.substring(with: match.range))
            while let last = url.last, "?!.,:*_~'".contains(last) { url = url.dropLast() }
            guard parse(String(url)) != nil else { return nil }
            return (NSRange(location: match.range.location, length: url.utf16.count), String(url))
        }
    }

    private static let scheme = "https://"
}
