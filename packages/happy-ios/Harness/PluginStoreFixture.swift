import Foundation
import UIKit

/// The Plugin Store as happy-cluster's store contract answers it, for
/// screenshots before the server ships it: nine plugins on five shelves,
/// two featured, phone previews, GitHub's two ways in with a token guide,
/// tool groups whose switches the server keeps. Icons are the plugins' real
/// plugin.png (`plugin-<id>.png` beside this file); other pictures are drawn here.
enum PluginStoreFixture {
    struct Entry {
        var id: String
        var name: String
        var tagline: String
        var category: (id: String, title: String, order: Int)
        var publisher = ("Happy", true)
        var pricing: (kind: String, note: String?)
        var about: String
        var facts: [(String, String, String?)] = []
        var previews = 0
        var featured: (eyebrow: String, headline: String)?
        var groups: [(id: String, title: String, icon: String, description: String, tools: [String])]
        var auth: String = #"{"required":false,"methods":[]}"#
        var methods: String = "[]"
    }

    /// Which endpoints Prometheus's setup may pick (`-endpoints <mode>`),
    /// which lists Prometheus too: `all` (each kind of row), `many` (enough
    /// to search), `empty`, `fail`, `slow` (never answers) or `none` (a
    /// server without the list).
    static let endpoints: String? = {
        let arguments = ProcessInfo.processInfo.arguments
        return arguments.firstIndex(of: "-endpoints").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
    }()

    static var endpointOptions: String {
        func option(_ id: String, _ name: String, _ host: String, port: Int = 443, tunnel: (String, Bool)? = nil, reason: String? = nil) -> String {
            let through = tunnel.map { #"{"id":"t-\#($0.0)","name":"\#($0.0)","online":\#($0.1)}"# } ?? "null"
            return #"{"secretId":"\#(id)","name":"\#(name)","host":"\#(host)","port":\#(port),"owner":"team","tunnel":\#(through),"usable":\#(reason == nil),"reason":\#(quoted(reason))}"#
        }
        var options: [String] = []
        if endpoints != "empty" {
            options = [
                option("s-cloud", "Grafana Cloud", "prometheus-prod-13.grafana.net"),
                option("s-lab", "Lab Prometheus", "lab.tunnel", port: 9090, tunnel: ("Lab", false)),
                option("s-office", "Office Prometheus", "prometheus.tunnel", tunnel: ("Office", true)),
                option("s-wide", "All of example.com", "*.example.com", reason: "several_hosts"),
                option("s-mine", "My Prometheus", "metrics.example.net", reason: "personal"),
                option("s-old", "Old data center", "old.tunnel", reason: "tunnel_removed"),
            ]
        }
        if endpoints == "many" { options = (1...12).map { option("s-\($0)", "Cluster \($0)", "prometheus-\($0).tunnel", tunnel: ("Region \($0 % 3 + 1)", $0 % 4 != 0)) } + options }
        return #"{"options":[\#(options.joined(separator: ","))]}"#
    }

    static let entries: [Entry] = base + (endpoints == nil ? [] : [
        // Its two ways in, as the plugin itself words them.
        Entry(id: "prometheus", name: "Prometheus", tagline: "Ask your own Prometheus, even a private one", category: ("cloud", "Cloud", 2),
              pricing: ("ownAccount", "Uses your own Prometheus"), about: "Agents query your metrics with PromQL, find the metric that answers a question, see which scrape targets are down, and explain what fires and why.",
              groups: [("query", "Queries", "stats-chart-outline", "Run PromQL now, at a moment or over a time range.", ["Run a PromQL query", "Query a time range"]),
                       ("explore", "Metrics and labels", "search-outline", "Find what there is to query: metrics, their meaning, labels and series.", ["List label values", "List label names", "List series"]),
                       ("status", "Targets, rules and alerts", "notifications-outline", "See which targets are down, and which rules fire.", ["List scrape targets", "List rules", "List alerts"])],
              auth: #"{"required":true,"methods":[{"id":"url","label":"Public HTTPS address","type":"fields","fields":[{"key":"url","label":"Prometheus URL","help":"Its public HTTPS address, with its subpath if it has one. No credentials in it.","required":true,"secret":false,"multiline":false},{"key":"token","label":"Bearer token","help":"Sent as Authorization: Bearer. Leave it empty to use a username and password.","required":false,"secret":true,"multiline":false},{"key":"username","label":"Username","help":"For basic authentication, with the password.","required":false,"secret":false,"multiline":false},{"key":"password","label":"Password","help":"For basic authentication, with the username.","required":false,"secret":true,"multiline":false}]},{"id":"endpoint","label":"Private network or saved endpoint","type":"fields","fields":[{"key":"secret_id","label":"Endpoint","help":"The Happy tunnel route or endpoint secret that reaches Prometheus.","required":true,"secret":false,"multiline":false,"kind":"endpoint"},{"key":"base_path","label":"Base path","help":"Only if Prometheus is served under a subpath, such as /prometheus.","required":false,"secret":false,"multiline":false}]}]}"#,
              methods: ###"[{"id":"url","summary":"For a Prometheus with a public HTTPS address. Enter it with a token or password.","recommended":false,"setupGuide":{"markdown":"## Connect a public Prometheus\n\n1. Copy the address your Prometheus opens at, such as `https://prometheus.example.com`.\n2. Get the credential the proxy or service in front of it expects.\n3. Enter them here.","link":null,"assets":[]}},{"id":"endpoint","summary":"For a Prometheus in a private network, through a Happy tunnel, or one whose credential is already saved as an endpoint.","recommended":false,"setupGuide":{"markdown":"## Connect through a Happy tunnel\n\n1. Open **Settings → Tunnels** and add a tunnel on a machine that reaches Prometheus.\n2. Add a route to it.\n3. Pick the route here.","link":null,"assets":[]}}]"###),
    ])

    private static let base: [Entry] = [
        Entry(id: "image", name: "Image", tagline: "Make and edit pictures right in the chat", category: ("create", "Create", 0),
              pricing: ("payPerUse", "Varies by model and size"),
              about: "Ask for a picture and get it in the conversation, four at a time. Edit one by **saying what to change**: restyle it, swap the background, fix one detail.",
              facts: [("Models", "3", "Nano Banana, Seedream")], previews: 3, featured: ("New this week", "Pictures, made right in the chat"),
              groups: [("create", "Create images", "sparkles-outline", "Describe what you want and get up to four pictures back.", ["Make images from a description", "Compare models"]),
                       ("edit", "Edit images", "brush-outline", "Change a picture you send or one it made.", ["Edit or combine pictures"])]),
        Entry(id: "video", name: "Video", tagline: "Turn a sentence or a photo into a clip", category: ("create", "Create", 0),
              pricing: ("payPerUse", nil), about: "Videos from text or from a picture, with Veo, Kling and more.", previews: 2,
              groups: [("generate", "Make videos", "videocam-outline", "From a sentence, or from a picture you send.", ["Make a video from text", "Animate a picture"])]),
        Entry(id: "audio", name: "Audio", tagline: "Voiceovers, music, sound effects and transcripts", category: ("create", "Create", 0),
              pricing: ("payPerUse", nil), about: "Speech, music and sound effects, and transcripts with speakers.",
              groups: [("speech", "Speak", "mic-outline", "Turn text into speech in many voices.", ["Read text aloud", "List voices"]),
                       ("music", "Compose", "musical-notes-outline", "Music and sound effects from a description.", ["Compose music", "Make a sound effect"])]),
        Entry(id: "github", name: "GitHub", tagline: "Code, pull requests and issues, worked on by your agents", category: ("developer", "Developer tools", 1),
              pricing: ("ownAccount", "Uses your GitHub plan"),
              about: "Connect your organizations and repositories: agents open pull requests, read why CI failed, answer issues and ship releases, all through your team's connection, so no one pastes tokens into chat.",
              previews: 3, featured: ("Essential for coding", "Your agents open the pull request"),
              groups: [("pulls", "Pull requests", "git-pull-request-outline", "Open pull requests, review the changes, leave comments and merge when checks pass.",
                        ["Open a pull request", "Review changes", "Comment on a line", "Merge", "See changed files"]),
                       ("issues", "Issues", "bug-outline", "File, label, assign and answer issues.", ["File an issue", "Label", "Assign", "Answer"]),
                       ("actions", "Actions and CI", "play-outline", "Start workflows, read failing job logs, rerun or cancel runs.", ["Read a job's log", "Rerun", "Cancel a run"]),
                       ("code", "Code and branches", "code-slash-outline", "Read files, compare commits, create and clean up branches.", ["Read files and folders", "Compare commits", "Create a branch"]),
                       ("releases", "Releases", "rocket-outline", "Draft releases with notes and tags.", ["Draft a release"]),
                       ("repos", "Repositories and access", "people-outline", "Create repositories, manage teams, collaborators and branch rules.", ["Create a repository", "Add a collaborator"])],
              auth: #"{"required":true,"methods":[{"id":"token","label":"Personal token","type":"fields","fields":[{"key":"token","label":"Personal access token","help":"","required":true,"secret":true,"multiline":false}]},{"id":"install","label":"GitHub App","type":"oauth","scopes":["contents:read"]}]}"#,
              methods: ###"[{"id":"install","summary":"Pick which organizations and repositories it may see. Nothing to copy.","recommended":true,"setupGuide":null},{"id":"token","summary":"Paste a token from your GitHub account. It acts as you.","recommended":false,"setupGuide":{"markdown":"## Create a personal access token\n\nGitHub calls it a **fine-grained token**. Give it only the repositories your agents should work in.\n\n![Watch: creating a token](token-video.mp4)\n\n1. On GitHub, open **Settings → Developer settings → Personal access tokens → Fine-grained tokens** and click **Generate new token**.\n\n![Generate new token](token-1.png)\n\n2. Name it `Happy`, pick an expiry, and under **Repository access** choose the repositories agents may use.\n\n3. Under **Permissions**, set *Contents* and *Pull requests* to **Read and write**.","link":{"label":"Open GitHub settings","url":"https://github.com/settings/personal-access-tokens/new"},"assets":[{"name":"token-1.png","kind":"image","digest":"guide-token-1","mime":"image/png","thumbhash":null,"width":1200,"height":640,"poster":null},{"name":"token-video.mp4","kind":"video","digest":"guide-video","mime":"video/mp4","thumbhash":null,"width":1280,"height":720,"poster":{"digest":"guide-poster","mime":"image/png","thumbhash":null}}]}}]"###),
        Entry(id: "linear", name: "Linear", tagline: "Issues, projects and cycles your agents keep up to date", category: ("developer", "Developer tools", 1),
              pricing: ("ownAccount", nil), about: "Issues, projects and cycles.",
              groups: [("issues", "Issues", "list-outline", "Find, file and update issues.", ["Search issues", "File an issue"])]),
        Entry(id: "sentry", name: "Sentry", tagline: "Errors from production, read and triaged by agents", category: ("developer", "Developer tools", 1),
              pricing: ("ownAccount", nil), about: "Errors and performance from production.",
              groups: [("issues", "Errors", "warning-outline", "Read unresolved errors and their traces.", ["List unresolved errors", "Read a trace"])],
              auth: #"{"required":true,"methods":[{"id":"key","label":"Auth token","type":"fields","fields":[{"key":"token","label":"Auth token","help":"From Settings › Auth Tokens.","required":true,"secret":true,"multiline":false},{"key":"org","label":"Organization slug","help":"","required":true,"secret":false,"multiline":false}]}]}"#),
        Entry(id: "appstore", name: "App Store Connect", tagline: "Builds, TestFlight and reviews for your iOS apps", category: ("apps", "Ship your app", 3),
              pricing: ("ownAccount", "Uses your Apple developer account"), about: "Apps, builds, TestFlight and App Store versions.",
              groups: [("builds", "Builds and TestFlight", "cloud-upload-outline", "Upload builds and send them to testers.", ["Upload a build", "Add testers"])]),
        Entry(id: "googleplay", name: "Google Play", tagline: "Releases, rollouts and store listings", category: ("apps", "Ship your app", 3),
              pricing: ("ownAccount", nil), about: "Releases Android apps on Google Play.",
              groups: [("releases", "Releases", "rocket-outline", "Upload bundles and roll them out.", ["Upload a bundle", "Start a rollout"])]),
        Entry(id: "deploy", name: "Deploy", tagline: "Ship our services from the chat", category: ("cloud", "Cloud", 2), publisher: ("Acme platform team", false),
              pricing: ("free", nil), about: "Our own deploys, made by the platform team.",
              groups: [("deploy", "Deploy", "rocket-outline", "Roll a service out, or back.", ["Deploy a service", "Roll back"])]),
    ]

    static let names = Dictionary(uniqueKeysWithValues: entries.map { ($0.id, $0.name) })

    private static func quoted(_ text: String?) -> String {
        guard let text else { return "null" }
        let data = try! JSONSerialization.data(withJSONObject: [text])
        return String(String(decoding: data, as: UTF8.self).dropFirst().dropLast())
    }

    private static func asset(_ name: String, digest: String, width: Int, height: Int) -> String {
        #"{"name":"\#(name)","kind":"image","digest":"\#(digest)","mime":"image/png","thumbhash":null,"width":\#(width),"height":\#(height),"poster":null}"#
    }

    /// The listing, each plugin's `install` as the installations say.
    static func catalog(install: (String) -> String) -> String {
        let plugins = entries.map { entry -> String in
            let tools = entry.groups.flatMap { group in group.tools.enumerated().map { "\(group.id)_\($0.offset)" } }
            let groups = entry.groups.map { group in
                let tools = group.tools.enumerated().map { #"{"name":"\#(group.id)_\#($0.offset)","title":\#(quoted($0.element)),"description":null}"# }
                return #"{"id":"\#(group.id)","title":\#(quoted(group.title)),"description":\#(quoted(group.description)),"icon":"\#(group.icon)","tools":[\#(tools.joined(separator: ","))]}"#
            }
            let previews = (0..<entry.previews).map { #"{"platform":"phone","caption":null,"image":\#(asset("phone-\($0).png", digest: "phone-\(entry.id)-\($0)", width: 780, height: 1688))}"# }
                + [#"{"platform":"desktop","caption":null,"image":\#(asset("desktop.png", digest: "desktop-\(entry.id)", width: 1600, height: 1000))}"#]
            let featured = entry.featured.map { #"{"eyebrow":\#(quoted($0.eyebrow)),"headline":\#(quoted($0.headline)),"image":\#(asset("featured.png", digest: "featured-\(entry.id)", width: 1200, height: 800))}"# } ?? "null"
            let facts = entry.facts.map { #"{"label":\#(quoted($0.0)),"value":\#(quoted($0.1)),"detail":\#(quoted($0.2))}"# }
            let store = #"{"tagline":\#(quoted(entry.tagline)),"category":{"id":"\#(entry.category.id)","title":\#(quoted(entry.category.title)),"order":\#(entry.category.order)},"publisher":{"name":\#(quoted(entry.publisher.0)),"url":null,"builtIn":\#(entry.publisher.1)},"pricing":{"kind":"\#(entry.pricing.kind)","note":\#(quoted(entry.pricing.note))},"about":\#(quoted(entry.about)),"facts":[\#(facts.joined(separator: ","))],"previews":[\#(previews.joined(separator: ","))],"featured":\#(featured),"toolGroups":[\#(groups.joined(separator: ","))],"methods":\#(entry.methods)}"#
            return #"{"id":"\#(entry.id)","kind":"integration","name":\#(quoted(entry.name)),"description":\#(quoted(entry.about)),"version":"2026.12.1","image":{"digest":"\#(entry.id)","mime":"image/png","thumbhash":null},"tools":[\#(tools.map { #"{"name":"\#($0)","summary":""}"# }.joined(separator: ","))],"auth":\#(entry.auth),"install":\#(install(entry.id)),"store":\#(store)}"#
        }
        return #"{"plugins":[\#(plugins.joined(separator: ","))]}"#
    }

    // MARK: Pictures

    private static let colors: [String: (UIColor, UIColor, String)] = [
        "image": (UIColor(red: 0.98, green: 0.45, blue: 0.45, alpha: 1), UIColor(red: 0.55, green: 0.27, blue: 0.95, alpha: 1), "photo.on.rectangle.angled"),
        "video": (UIColor(red: 0.25, green: 0.45, blue: 0.98, alpha: 1), UIColor(red: 0.15, green: 0.2, blue: 0.7, alpha: 1), "play.rectangle.fill"),
        "audio": (UIColor(red: 1, green: 0.42, blue: 0.5, alpha: 1), UIColor(red: 0.85, green: 0.15, blue: 0.35, alpha: 1), "waveform"),
        "github": (UIColor(red: 0.14, green: 0.16, blue: 0.2, alpha: 1), UIColor(red: 0.05, green: 0.06, blue: 0.08, alpha: 1), "chevron.left.forwardslash.chevron.right"),
        "linear": (UIColor(red: 0.45, green: 0.5, blue: 0.95, alpha: 1), UIColor(red: 0.3, green: 0.33, blue: 0.75, alpha: 1), "line.3.horizontal.decrease"),
        "sentry": (UIColor(red: 0.36, green: 0.26, blue: 0.48, alpha: 1), UIColor(red: 0.2, green: 0.13, blue: 0.3, alpha: 1), "exclamationmark.triangle.fill"),
        "appstore": (UIColor(red: 0.2, green: 0.7, blue: 1, alpha: 1), UIColor(red: 0.05, green: 0.4, blue: 0.95, alpha: 1), "app.badge.fill"),
        "googleplay": (UIColor(red: 0.2, green: 0.8, blue: 0.5, alpha: 1), UIColor(red: 0.1, green: 0.5, blue: 0.85, alpha: 1), "play.fill"),
        "deploy": (UIColor(red: 1, green: 0.6, blue: 0.2, alpha: 1), UIColor(red: 0.95, green: 0.35, blue: 0.15, alpha: 1), "shippingbox.fill"),
    ]

    /// Each plugin's own preview headlines, so one never shows another's.
    private static let previewHeadlines: [String: [String]] = [
        "image": ["Ask for it.\nGet it in the chat.", "Change it\nwith words.", "Four at a time,\nyou pick."],
        "github": ["Agents open\nthe pull request.", "Read why\nCI failed.", "Issues,\nanswered."],
        "video": ["A sentence\nbecomes a clip.", "Bring a\nphoto to life."],
    ]

    private static func gradient(_ context: CGContext, _ size: CGSize, _ a: UIColor, _ b: UIColor) {
        let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [a.cgColor, b.cgColor] as CFArray, locations: [0, 1])!
        context.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: size.width, y: size.height), options: [])
    }

    private static func png(_ size: CGSize, _ draw: (CGContext) -> Void) -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).pngData { draw($0.cgContext) }
    }

    private static func symbol(_ name: String, side: CGFloat, color: UIColor = .white) -> UIImage? {
        UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: side, weight: .semibold))?.withTintColor(color, renderingMode: .alwaysOriginal)
    }

    /// A plugin's real icon, its plugin.png as the server has it, bundled
    /// beside the harness as `plugin-<id>.png`; nil for one we draw.
    private static func icon(_ id: String) -> Data? {
        let file = ["appstore": "app-store", "googleplay": "google-play"][id] ?? id
        return Bundle.main.url(forResource: "plugin-\(file)", withExtension: "png").flatMap { try? Data(contentsOf: $0) }
    }

    /// The real icon at `side` points, else the drawn glyph.
    private static func mark(_ id: String, _ glyph: String, side: CGFloat, color: UIColor = .white) -> UIImage? {
        guard let data = icon(id), let image = UIImage(data: data) else { return symbol(glyph, side: side, color: color) }
        let size = CGSize(width: side * 1.4, height: side * 1.4)
        return UIGraphicsImageRenderer(size: size).image { _ in
            UIBezierPath(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: size.width * 0.225).addClip()
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }

    /// A picture by digest: an icon, a phone preview, a featured card's art,
    /// a guide's screenshot or a video's poster; nil for one it doesn't know.
    static func picture(_ digest: String) -> Data? {
        if let data = icon(digest) { return data }
        if let (a, b, glyph) = colors[digest] {
            let size = CGSize(width: 240, height: 240)
            return png(size) { context in
                gradient(context, size, a, b)
                if let image = symbol(glyph, side: 96) {
                    image.draw(at: CGPoint(x: (size.width - image.size.width) / 2, y: (size.height - image.size.height) / 2))
                }
            }
        }
        let parts = digest.split(separator: "-").map(String.init)
        if parts.first == "phone", parts.count == 3, let (a, b, glyph) = colors[parts[1]] {
            let index = Int(parts[2]) ?? 0
            let headlines = previewHeadlines[parts[1]] ?? ["Ask for it.\nGet it in the chat.", "Everything,\nin one place.", "Your team,\none setup."]
            let size = CGSize(width: 780, height: 1688)
            return png(size) { context in
                gradient(context, size, index % 2 == 0 ? a : b, index % 2 == 0 ? b : a)
                let title = NSAttributedString(string: headlines[index % 3], attributes: [.font: UIFont.systemFont(ofSize: 72, weight: .heavy), .foregroundColor: UIColor.white])
                title.draw(in: CGRect(x: 64, y: 120, width: 652, height: 220))
                let phone = UIBezierPath(roundedRect: CGRect(x: 80, y: 420, width: 620, height: 1340), cornerRadius: 72)
                UIColor.white.setFill()
                phone.fill()
                for row in 0..<5 {
                    let mine = row % 2 == 0
                    let bubble = UIBezierPath(roundedRect: CGRect(x: mine ? 300 : 130, y: 520 + CGFloat(row) * 210, width: 340, height: 150), cornerRadius: 40)
                    (mine ? b.withAlphaComponent(0.85) : UIColor(white: 0.93, alpha: 1)).setFill()
                    bubble.fill()
                }
                if let image = mark(parts[1], glyph, side: 120, color: a) { image.draw(at: CGPoint(x: 330, y: 1580 - image.size.height)) }
            }
        }
        if parts.first == "featured", parts.count == 2, let (a, b, glyph) = colors[parts[1]] {
            let size = CGSize(width: 1200, height: 800)
            return png(size) { context in
                gradient(context, size, b, a)
                for (index, offset) in [CGFloat(0), 260, 520].enumerated() {
                    let card = UIBezierPath(roundedRect: CGRect(x: 520 + offset, y: 140 + CGFloat(index) * 30, width: 220, height: 300), cornerRadius: 36)
                    UIColor(white: 1, alpha: 0.25 + 0.15 * CGFloat(index)).setFill()
                    card.fill()
                }
                if let image = mark(parts[1], glyph, side: 140) { image.draw(at: CGPoint(x: 900 - image.size.width / 2, y: 260)) }
            }
        }
        if digest.hasPrefix("desktop-") {
            return png(CGSize(width: 1600, height: 1000)) { context in gradient(context, CGSize(width: 1600, height: 1000), .darkGray, .black) }
        }
        if digest == "guide-token-1" || digest == "guide-poster" {
            let size = digest == "guide-poster" ? CGSize(width: 1280, height: 720) : CGSize(width: 1200, height: 640)
            return png(size) { context in
                UIColor(white: digest == "guide-poster" ? 0.12 : 0.97, alpha: 1).setFill()
                context.fill(CGRect(origin: .zero, size: size))
                let words = digest == "guide-poster" ? "Watch: creating a token" : "Fine-grained personal access tokens"
                let color: UIColor = digest == "guide-poster" ? .white : .black
                NSAttributedString(string: words, attributes: [.font: UIFont.systemFont(ofSize: 48, weight: .bold), .foregroundColor: color])
                    .draw(at: CGPoint(x: 60, y: 60))
                if digest == "guide-token-1" {
                    let button = UIBezierPath(roundedRect: CGRect(x: 60, y: 200, width: 420, height: 90), cornerRadius: 14)
                    UIColor(red: 0.16, green: 0.6, blue: 0.27, alpha: 1).setFill()
                    button.fill()
                    UIColor.orange.setStroke()
                    let ring = UIBezierPath(roundedRect: CGRect(x: 48, y: 188, width: 444, height: 114), cornerRadius: 20)
                    ring.lineWidth = 8
                    ring.stroke()
                    NSAttributedString(string: "Generate new token", attributes: [.font: UIFont.systemFont(ofSize: 38, weight: .semibold), .foregroundColor: UIColor.white])
                        .draw(at: CGPoint(x: 92, y: 222))
                }
            }
        }
        return nil
    }
}
