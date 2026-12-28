import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// The Plugin Store (happy-cluster's "Plugin Store API contract"): each
/// plugin's store page and install state as the server sends them, and
/// the buttons, shelves and facts the phone shows from them.
final class PluginStoreTests: XCTestCase {
    /// Those made on the server: known by their installation, listed with
    /// the team's, one from before `installationId` left out.
    func testCustomPluginsAreListedWithTheTeams() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/plugins", 200, #"""
        {"plugins":[{"id":"image","kind":"integration","name":"Image","store":{"tagline":"Pictures","category":{"id":"create","title":"Create","order":0},"publisher":{"name":"Happy","builtIn":true}}}],
         "customPlugins":[
          {"id":"image","installationId":"c2","name":"Office lights","description":"Turns the lights on and off.","owner":"team","image":{"digest":"d1","mime":"image/png","thumbhash":null}},
          {"id":"image","installationId":"c1","name":"Coffee","description":"Makes a cup.","owner":"me","image":null},
          {"id":"old","name":"Before IDs","owner":"team"},{"id":"blank","installationId":"","name":"Blank"}]}
        """#)
        await server.answer("GET /v0/plugins/installations", 200, #"{"installations":[],"canManage":false}"#)
        let catalog = try await AgentClient(transport: server, token: "t").pluginCatalog()
        XCTAssertEqual(catalog.custom, [
            CustomPlugin(id: "c1", pluginId: "image", name: "Coffee", description: "Makes a cup.", isPrivate: true),
            CustomPlugin(id: "c2", pluginId: "image", name: "Office lights", description: "Turns the lights on and off.", image: PluginImage(digest: "d1")),
        ])
        XCTAssertEqual(catalog.custom("c2")?.name, "Office lights")
        XCTAssertNil(catalog.custom("image"))
        XCTAssertEqual(catalog.plugin("image")?.name, "Image", "the catalog's own keeps its ID")
        XCTAssertEqual(catalog.teamCount, 2)
        XCTAssertEqual(catalog.shelves(.team).map { $0.custom.map(\.id) }, [["c1", "c2"]])
        XCTAssertEqual(catalog.shelves(.team, query: " LIGHTS ").map { $0.custom.map(\.id) }, [["c2"]])
        XCTAssertTrue(catalog.shelves(.team, query: "nothing").isEmpty)
        XCTAssertTrue(catalog.shelves(.discover).allSatisfy(\.custom.isEmpty))
        await server.answer("GET /v0/plugins", 200, #"{"plugins":[]}"#)
        let older = try await AgentClient(transport: server, token: "t").pluginCatalog()
        XCTAssertTrue(older.custom.isEmpty)
    }

    static let catalog = #"""
    {"plugins":[
      {"id":"image","kind":"integration","name":"Image","description":"Generate and edit images with fal.","version":"1",
       "image":{"digest":"img","mime":"image/png","thumbhash":null},
       "auth":{"required":false,"methods":[]},
       "tools":[{"name":"generate_image","summary":"…"},{"name":"edit_image","summary":"…"}],
       "install":{"state":"notInstalled","installationId":null},
       "store":{
         "tagline":"Make and edit pictures right in the chat",
         "category":{"id":"create","title":"Create","order":0},
         "publisher":{"name":"Happy","url":"https://happy.engineering","builtIn":true},
         "pricing":{"kind":"payPerUse","note":"Varies by model and size"},
         "about":"Ask for a picture and get it in the conversation.",
         "facts":[{"label":"Models","value":"3","detail":"Nano Banana, Seedream"}],
         "previews":[
           {"platform":"desktop","caption":"Ask for a picture, get four",
            "image":{"name":"desktop-1.webp","kind":"image","digest":"d1","mime":"image/webp","thumbhash":"x","width":1600,"height":1000,"poster":null}},
           {"platform":"phone","caption":null,
            "image":{"name":"phone-1.webp","kind":"image","digest":"p1","mime":"image/webp","thumbhash":"y","width":780,"height":1688,"poster":null}},
           {"platform":"watch","caption":null,"image":{"name":"w","kind":"image","digest":"w1","mime":"image/webp","thumbhash":"","width":1,"height":1,"poster":null}}],
         "featured":{"eyebrow":"NEW THIS WEEK","headline":"Pictures, made right in the chat",
            "image":{"name":"featured.webp","kind":"image","digest":"f1","mime":"image/webp","thumbhash":"z","width":1200,"height":800,"poster":null}},
         "toolGroups":[
           {"id":"create","title":"Create images","icon":"sparkles-outline","description":"Describe what you want.",
            "tools":[{"name":"generate_image","title":"Make images from a description","description":null},
                     {"name":"list_image_models","title":"Compare models","description":null}]},
           {"id":"edit","title":"Edit images","icon":"brush-outline","description":"Change a picture.",
            "tools":[{"name":"edit_image","title":"Edit or combine pictures","description":null}]}],
         "methods":[]}},
      {"id":"github","kind":"integration","name":"GitHub","description":"Repositories.","version":"1",
       "auth":{"required":true,"methods":[
         {"id":"token","label":"Personal token","type":"fields","fields":[{"key":"token","label":"Token","required":true,"secret":true}]},
         {"id":"install","label":"GitHub App","type":"oauth","scopes":[]}]},
       "tools":[],
       "install":{"state":"needsSetup","installationId":"i2"},
       "store":{
         "tagline":"Code, pull requests and issues, worked on by your agents",
         "category":{"id":"developer","title":"Developer tools","order":1},
         "publisher":{"name":"Happy","url":null,"builtIn":true},
         "pricing":{"kind":"free","note":"Uses your GitHub plan"},
         "about":"Connect your organizations.","facts":[],"previews":[],"featured":null,
         "toolGroups":[{"id":"code","title":"Read and change code","icon":"code-slash-outline","description":"Browse files.",
           "tools":[{"name":"get_contents","title":"Read files and folders","description":null}]}],
         "methods":[
           {"id":"install","summary":"Pick which organizations and repositories it may see.","recommended":true,"setupGuide":null},
           {"id":"token","summary":"Paste a token from your GitHub account. It acts as you.","recommended":false,
            "setupGuide":{"markdown":"## Create a personal access token\n\nGitHub calls it a **fine-grained token**.\n\n1. Open **Settings**.\n\n![Generate new token](token-1.webp)\n\n2. Name it.\n\n![gone](missing.webp)\n\n![Watch](https://example.com/x.png)",
              "link":{"label":"Open GitHub settings","url":"https://github.com/settings/personal-access-tokens/new"},
              "assets":[{"name":"token-1.webp","kind":"image","digest":"t1","mime":"image/webp","thumbhash":"q","width":1200,"height":640,"poster":null}]}}]}},
      {"id":"deploy","kind":"integration","name":"Deploy","description":"Our own deploys.\nSecond line.","version":"0.1",
       "auth":{"required":false,"methods":[]},"tools":[{"name":"ship","summary":"Ships it."}],
       "install":{"state":"ready","installationId":"i9"},
       "store":{"tagline":"Ship from the chat","category":{"id":"cloud","title":"Cloud","order":2},
         "publisher":{"name":"Acme","url":null,"builtIn":false},"pricing":{"kind":"ownAccount","note":null},
         "about":"","facts":[],"previews":[],"featured":null,"toolGroups":[],"methods":[]}},
      {"id":"legacy","kind":"integration","name":"Legacy","description":"No store page yet.","version":"0.1",
       "auth":{"required":false,"methods":[]},"tools":[{"name":"ping","summary":"Pings."}],"store":null},
      {"id":"memory","kind":"feature","name":"Memory","description":"A shared memory.","version":"1",
       "auth":{"required":false,"methods":[]},"tools":[],"install":{"state":"ready","installationId":"memory"},"store":null}
    ]}
    """#

    static let installations = [
        PluginInstallation(id: "i2", pluginId: "github", pluginName: "GitHub", status: .notConfigured),
        PluginInstallation(id: "i9", pluginId: "deploy", pluginName: "Deploy", status: .active),
    ]

    private func plugins() throws -> [Plugin] {
        struct Catalog: Decodable { var plugins: [Plugin] }
        return try JSONDecoder().decode(Catalog.self, from: Data(Self.catalog.utf8)).plugins
    }

    private func catalog(canManage: Bool = true) throws -> PluginCatalog {
        PluginCatalog(plugins: try plugins(), installations: Self.installations, canManage: canManage)
    }

    func testTheStorePageDecodesAsTheContractSendsIt() throws {
        let catalog = try catalog()
        let image = try XCTUnwrap(catalog.plugin("image"))
        let store = try XCTUnwrap(image.store)
        XCTAssertEqual(image.tagline, "Make and edit pictures right in the chat")
        XCTAssertEqual(store.category, PluginCategory(id: "create", title: "Create", order: 0))
        XCTAssertEqual(store.publisher, PluginPublisher(name: "Happy", url: "https://happy.engineering", builtIn: true))
        XCTAssertEqual(store.pricing, PluginPricing(kind: .payPerUse, note: "Varies by model and size"))
        XCTAssertEqual(store.previews.map(\.platform), [.desktop, .phone], "a platform this app doesn't know is dropped")
        XCTAssertEqual(image.phonePreviews.map(\.image.digest), ["p1"], "a phone shows only the phone previews")
        XCTAssertEqual(image.phonePreviews.first?.image.aspect ?? 0, 780.0 / 1688, accuracy: 0.0001)
        XCTAssertEqual(store.featured?.image.image.path, "/v0/plugins/images/f1")
        XCTAssertEqual(image.toolGroups.map(\.id), ["create", "edit"])
        XCTAssertEqual(image.toolGroups[0].tools.map(\.title), ["Make images from a description", "Compare models"])
        XCTAssertEqual(image.actionCount, 3)
        XCTAssertEqual(image.install, PluginInstallState(state: .notInstalled))
    }

    func testAPluginWithoutAStorePageFallsBackToWhatItHad() throws {
        let legacy = try XCTUnwrap(try catalog().plugin("legacy"))
        XCTAssertNil(legacy.store)
        XCTAssertNil(legacy.install)
        XCTAssertEqual(legacy.tagline, "No store page yet.")
        XCTAssertEqual(legacy.toolGroups, [PluginToolGroup(id: "tools", title: "Legacy", description: "No store page yet.",
                                                           tools: [.init(name: "ping", title: "ping", description: "Pings.")])])
        XCTAssertEqual(legacy.publisher, PluginPublisher(name: "Happy"))
        XCTAssertEqual(try catalog().plugin("deploy")?.tagline, "Ship from the chat")
    }

    func testTheRecommendedWayInComesFirstWithItsGuide() throws {
        let github = try XCTUnwrap(try catalog().plugin("github"))
        XCTAssertEqual(github.orderedMethods.map(\.id), ["install", "token"])
        XCTAssertNil(github.methodStore(github.orderedMethods[0]).setupGuide, "no guide, no link")
        let token = github.methodStore(github.orderedMethods[1])
        XCTAssertEqual(token.summary, "Paste a token from your GitHub account. It acts as you.")
        XCTAssertEqual(token.setupGuide?.link?.label, "Open GitHub settings")
    }

    /// A picture the Markdown names by `name` is its own block; a name with
    /// no asset is dropped; an absolute URL stays text.
    func testAGuideSplitsAroundItsPictures() throws {
        let github = try XCTUnwrap(try catalog().plugin("github"))
        let guide = try XCTUnwrap(github.store?.methods.first { $0.id == "token" }?.setupGuide)
        let blocks = guide.blocks
        XCTAssertEqual(blocks.count, 3)
        XCTAssertEqual(blocks[0], .text("## Create a personal access token\n\nGitHub calls it a **fine-grained token**.\n\n1. Open **Settings**."))
        guard case .asset(let asset, let alt) = blocks[1] else { return XCTFail("\(blocks[1])") }
        XCTAssertEqual(asset.digest, "t1")
        XCTAssertEqual(alt, "Generate new token")
        XCTAssertEqual(blocks[2], .text("2. Name it.\n\n\n![Watch](https://example.com/x.png)"))
    }

    func testTheButtonFollowsTheServersInstallState() throws {
        let catalog = try catalog()
        func action(_ id: String) throws -> PluginStoreAction { catalog.action(try XCTUnwrap(catalog.plugin(id))) }
        XCTAssertEqual(try action("image"), .install)
        XCTAssertEqual(try action("github"), .configure)
        XCTAssertEqual(try action("deploy"), .open)
        XCTAssertEqual(try action("memory"), .open)
        XCTAssertEqual(try action("legacy"), .install, "no install state: read off the installations")
        XCTAssertEqual(catalog.action(try XCTUnwrap(catalog.plugin("image")), busy: true), .working)
        XCTAssertEqual(catalog.installation(for: try XCTUnwrap(catalog.plugin("github")))?.id, "i2")
    }

    func testAMemberWhoCantManageOnlyViews() throws {
        let catalog = try catalog(canManage: false)
        XCTAssertEqual(catalog.action(try XCTUnwrap(catalog.plugin("image"))), .view)
        XCTAssertEqual(catalog.action(try XCTUnwrap(catalog.plugin("github"))), .view)
        XCTAssertEqual(catalog.action(try XCTUnwrap(catalog.plugin("deploy"))), .open)
        XCTAssertEqual(catalog.action(try XCTUnwrap(catalog.plugin("memory"))), .open, "a feature is each person's own")
    }

    /// Discover is the whole catalogue: one installed may be installed
    /// again, so it keeps its place, its card and its search result.
    func testDiscoverKeepsWhatIsInstalled() throws {
        let catalog = try catalog()
        let shelves = catalog.shelves(.discover)
        XCTAssertEqual(shelves.map(\.id), ["category-create", "category-developer", "category-cloud", "more"])
        XCTAssertEqual(shelves.map { $0.plugins.map(\.id) }, [["image"], ["github"], ["deploy"], ["legacy", "memory"]])
        var plugins = try plugins()
        for index in plugins.indices { plugins[index].install = PluginInstallState(state: .ready, installationId: "i-\(plugins[index].id)") }
        let full = PluginCatalog(plugins: plugins, installations: nil, canManage: true)
        XCTAssertEqual(full.featured.map(\.id), ["image"])
        XCTAssertEqual(full.shelves(.discover).map(\.id), shelves.map(\.id))
    }

    /// Whose each installation is, what it is connected to whatever its
    /// label says, and who else has one of their own.
    func testInstallationsSayWhoseTheyAreAndWhatTheyAreConnectedTo() throws {
        let read = try JSONDecoder().decode([PluginInstallation].self, from: Data(#"""
        [{"id":"a","plugin":"mcp","pluginName":"Remote MCP","ordinal":1,"label":"Peec AI","status":"active","available":true,"presentation":{"name":"AppTweak"},"ownerUserId":"me"},
         {"id":"b","plugin":"mcp","pluginName":"Remote MCP","ordinal":2,"label":null,"status":"active","available":true,"presentation":{"name":"Peec AI MCP"},"ownerUserId":null,"enabled":false,"connectedTo":["mcp.peec.ai"],"connectedBy":{"userId":"me","name":"Kai"}},
         {"id":"c","plugin":"mcp","pluginName":"Remote MCP","ordinal":3,"label":"Linear","status":"not_configured","available":true,"ownerUserId":"me"}]
        """#.utf8))
        XCTAssertEqual(read.map(\.connectedName), ["AppTweak", "Peec AI MCP", "Remote MCP"])
        XCTAssertEqual(read.map(\.title), ["AppTweak · Peec AI", "Peec AI MCP", "Remote MCP · Linear"])
        XCTAssertEqual(read.map(\.integrationName), ["AppTweak", "Peec AI MCP", "Linear"], "its label says the most until it is connected")
        XCTAssertEqual(read.map(\.connectedTo), [[], ["mcp.peec.ai"], []])
        XCTAssertEqual(read.map(\.connectedBy), [nil, .init(userId: "me", name: "Kai"), nil])
        XCTAssertEqual(read.map(\.enabled), [true, false, true])
        let others = [PluginMemberInstallation(pluginId: "mcp", userId: "t", name: "Tom"), PluginMemberInstallation(pluginId: "mcp", userId: "x"),
                      PluginMemberInstallation(pluginId: "mcp", userId: "a", name: "ana"), PluginMemberInstallation(pluginId: "mcp", userId: "a", name: "ana", status: .notConfigured),
                      PluginMemberInstallation(pluginId: "other", userId: "a", name: "ana")]
        let plugin = Plugin(id: "mcp", name: "Remote MCP", sharing: .private)
        let catalog = PluginCatalog(plugins: [plugin], installations: read, canManage: true, memberInstallations: others)
        let groups = catalog.installationGroups(of: "mcp")
        XCTAssertEqual(groups.team.map(\.id), ["b"])
        XCTAssertEqual(groups.mine.map(\.id), ["a", "c"])
        XCTAssertEqual(groups.others.map(\.userId), ["a", "t", "x"], "a group for each person, by name, one without a name last")
        XCTAssertEqual(groups.others.map(\.installations.count), [2, 1, 1])
        XCTAssertEqual(catalog.installationCount(of: "mcp"), 7)
        XCTAssertTrue(catalog.isSetUp("mcp"))
        XCTAssertTrue(catalog.isSetUp("mcp", installationId: "a"))
        XCTAssertFalse(catalog.isSetUp("mcp", installationId: "c"), "another one being ready doesn't make this one so")
    }

    /// Who manages plugins is told what others' own are connected to; an older server says only that they exist.
    func testOthersOwnSayWhatTheyAreConnectedTo() throws {
        let read = try JSONDecoder().decode([PluginMemberInstallation].self, from: Data(#"""
        [{"plugin":"mcp","userId":"a","name":"Ana","status":"active","enabled":false,"label":"Work","presentation":{"name":"Linear"},"connectedTo":["mcp.linear.app"]},
         {"plugin":"mcp","userId":"t","name":null,"status":"not_configured"}]
        """#.utf8))
        XCTAssertEqual(read, [PluginMemberInstallation(pluginId: "mcp", userId: "a", name: "Ana", enabled: false, label: "Work", presentedName: "Linear", connectedTo: ["mcp.linear.app"]),
                              PluginMemberInstallation(pluginId: "mcp", userId: "t", status: .notConfigured)])
    }

    func testWhoMayInstallAndWhetherItAsksWhose() {
        func rights(_ sharing: PluginSharing?, manage: Bool) -> (Bool, Bool, Bool?) {
            let plugin = Plugin(id: "p", name: "P", sharing: sharing)
            let catalog = PluginCatalog(plugins: [plugin], installations: [], canManage: manage)
            return (catalog.mayInstall(plugin), catalog.asksWhose(plugin), catalog.installsPrivately(plugin))
        }
        XCTAssert(rights(.private, manage: true) == (true, true, nil))
        XCTAssert(rights(.team, manage: true) == (true, true, nil))
        XCTAssert(rights(.teamOnly, manage: true) == (true, false, nil))
        XCTAssert(rights(nil, manage: true) == (true, false, nil), "a server that doesn't say is sent nothing")
        XCTAssert(rights(.team, manage: false) == (true, false, true), "a member can only make their own")
        XCTAssert(rights(.privateOnly, manage: false) == (true, false, true))
        XCTAssert(rights(.teamOnly, manage: false) == (false, false, nil))
        XCTAssert(rights(nil, manage: false) == (false, false, nil))
    }

    func testAMemberSetsUpTheirOwnInstallation() {
        let plugin = Plugin(id: "mcp", name: "Remote MCP", install: PluginInstallState(state: .needsSetup, installationId: "a"), sharing: .private)
        func action(_ owner: String?) -> PluginStoreAction {
            PluginCatalog(plugins: [plugin], installations: [PluginInstallation(id: "a", pluginId: "mcp", status: .notConfigured, ownerUserId: owner)], canManage: false).action(plugin)
        }
        XCTAssertEqual(action("me"), .configure)
        XCTAssertEqual(action(nil), .view, "the team's is a manager's to set up")
    }

    func testTheOtherTabsAndSearch() throws {
        let catalog = try catalog()
        XCTAssertEqual(catalog.shelves(.installed).flatMap(\.plugins).map(\.id), ["github", "deploy", "memory"])
        XCTAssertEqual(catalog.shelves(.team).flatMap(\.plugins).map(\.id), ["deploy"])
        XCTAssertEqual(catalog.installedCount, 3)
        XCTAssertEqual(catalog.teamCount, 1)
        XCTAssertEqual(catalog.shelves(.discover, query: "pull REQUESTS").flatMap(\.plugins).map(\.id), ["github"], "installed, and still found")
        XCTAssertEqual(catalog.shelves(.installed, query: "pull REQUESTS").flatMap(\.plugins).map(\.id), ["github"])
        XCTAssertEqual(catalog.shelves(.discover, query: "edit images").map(\.id), ["results"], "a group's title is searched")
        XCTAssertEqual(catalog.shelves(.team, query: "image"), [])
    }

    func testFactsAreTypedAndNeverAPrice() throws {
        let catalog = try catalog()
        let image = catalog.facts(try XCTUnwrap(catalog.plugin("image")))
        XCTAssertEqual(image, [
            PluginFact(caption: "ABILITIES", value: "2", detail: "groups, 3 actions"),
            PluginFact(caption: "SETUP", value: "None", detail: "works right away", tone: .success),
            PluginFact(caption: "PRICING", value: "Pay per use", detail: "Varies by model and size"),
            PluginFact(caption: "MADE BY", value: "Happy", detail: "built in"),
            PluginFact(caption: "MODELS", value: "3", detail: "Nano Banana, Seedream"),
        ])
        let github = catalog.facts(try XCTUnwrap(catalog.plugin("github")))
        XCTAssertEqual(github[1], PluginFact(caption: "STATUS", value: "Needs setup", detail: "not connected yet", tone: .warning))
        XCTAssertEqual(github[2].detail, "Uses your GitHub plan")
        let deploy = catalog.facts(try XCTUnwrap(catalog.plugin("deploy")))
        XCTAssertEqual(deploy.map(\.value), ["1", "Ready", "Your plan", "Acme"])
        XCTAssertEqual(deploy.last?.detail, "your team")
    }

    func testAnInstallationThatIsStillInstallingSpins() throws {
        var plugins = try plugins()
        let index = try XCTUnwrap(plugins.firstIndex { $0.id == "github" })
        plugins[index].install = PluginInstallState(state: .needsSetup, installationId: "i3")
        let catalog = PluginCatalog(plugins: plugins, installations: [PluginInstallation(id: "i3", pluginId: "github", status: .installing)], canManage: true)
        XCTAssertEqual(catalog.action(plugins[index]), .working)
    }

    func testAnInstallationReadsInstallingAndFailed() throws {
        let json = #"[{"id":"a","plugin":"x","status":"installing"},{"id":"b","plugin":"x","status":"failed"},{"id":"c","plugin":"x","status":"not_configured","reason":"method_unavailable"}]"#
        let read = try JSONDecoder().decode([PluginInstallation].self, from: Data(json.utf8))
        XCTAssertEqual(read.map(\.status), [.installing, .failed, .methodUnavailable])
    }
}
