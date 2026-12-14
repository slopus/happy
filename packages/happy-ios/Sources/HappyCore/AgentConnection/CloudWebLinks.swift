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
    ///
    /// The web page's Open in Happy writes the same link as
    /// `happy://cloud/servers/<name>/<rest>`, read exactly as the web link
    /// `https://<name>.<web>/<rest>` is; `happy://cloud/servers/<name>`
    /// alone is the server (`CloudLink.server`), not this.
    public static func parse(_ url: String) -> HappyLink? {
        if let web = appLinkWeb(url) { return parse(web) }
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

    /// The web link to `link` on the server called `name`; nil for a name
    /// no server has, or a link the grammar can't express. An instance or
    /// server the link names is left out: the server is `name`.
    public static func format(_ link: HappyLink, server name: String) -> String? {
        guard HappyCloud.isValidName(name),
              let url = HappyLink(link.target, providerOptions: link.providerOptions).url, url.hasPrefix("happy://") else { return nil }
        return scheme + name + "." + HappyCloud.web + "/" + url.dropFirst("happy://".count)
    }

    /// Whether `text` may hold one: a quick test before a scan.
    public static func mayHold(_ text: String) -> Bool {
        text.contains("." + HappyCloud.web + "/")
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
    private static let appPrefix = "happy://cloud/servers/"

    /// `happy://cloud/servers/<name>/<rest>` as its web link; nil for
    /// anything else. The scheme and host in any case, as `CloudLink` reads
    /// them; the rest as written.
    private static func appLinkWeb(_ url: String) -> String? {
        guard url.utf8.count > appPrefix.utf8.count,
              url.utf8.prefix(appPrefix.utf8.count).allSatisfy({ $0 < 128 }),
              url.prefix(appPrefix.count).lowercased() == appPrefix else { return nil }
        let rest = url.dropFirst(appPrefix.count)
        guard let slash = rest.firstIndex(of: "/") else { return nil }
        let name = rest[..<slash]
        guard HappyCloud.isValidName(String(name)) else { return nil }
        return scheme + name + "." + HappyCloud.web + rest[slash...]
    }
}
