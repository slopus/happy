import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Adding inference providers on Happy Cloud (ONBOARDING-API v1): the
/// connections as listed, a key sent once to the right container, and the
/// server's sign-ins followed to their end without a token on the phone.
final class CloudProvidersTests: XCTestCase {
    func testTheListIsIncludedThenTeamThenMine() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/cloud/providers", 200, #"""
        {"providers":[
          {"id":"private","name":"Personal","scope":"private","source":"tenant","vendors":["codex"],"models":["openai/gpt-6.1-terra"],"credentialCount":1,
           "credentials":[{"id":"k1","vendor":"codex","kind":"oauth","label":null,"enabled":true,"state":"ready"}]},
          {"id":"anthropic","name":"Anthropic","scope":"team","source":"tenant","vendors":[],"models":[],"credentialCount":1,"enabled":false},
          {"id":"operator:openai","name":"Happy (free)","scope":"team","source":"operator","vendors":["openai"],"models":["openai/gpt-6.1-terra"],"credentialCount":0}
        ]}
        """#)
        let providers = CloudProvider.sorted(try await AgentClient(transport: server, token: "t").cloudProviders())
        XCTAssertEqual(providers.map(\.id), ["operator:openai", "anthropic", "private"])
        XCTAssertEqual(providers.map(\.section), [.included, .team, .mine])
        XCTAssertEqual(providers.map(\.enabled), [true, false, true], "without `enabled`, a vendor that serves is on")
        XCTAssertEqual(providers[2].credentials?.first?.title, "ChatGPT")
    }

    func testWhatCanBeAddedFollowsTheServersCapabilities() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/cloud/providers", 200, #"""
        {"providers":[],"capabilities":{"apiKeys":true,"claudeSetupToken":false,"codexSignIn":true,"claudeSignIn":false}}
        """#)
        let listing = try await AgentClient(transport: server, token: "t").cloudProviderListing()
        XCTAssertEqual(listing.offer, CloudAddOffer(apiKeys: true, setupToken: false, signIns: [.codex]))
        // Before the field lands: no word, so the caller asks /v0/provider-clis.
        await server.answer("GET /v0/cloud/providers", 200, #"{"providers":[]}"#)
        let older = try await AgentClient(transport: server, token: "t").cloudProviderListing()
        XCTAssertNil(older.offer)
        XCTAssertEqual(CloudAddOffer(), CloudAddOffer(apiKeys: true, setupToken: false, signIns: []), "without word: keys, and no setup token")
    }

    /// A plugin's providers come with the list, each with its models and
    /// those picked; a pick goes out as the server asks, none removing it.
    func testPluginProvidersAreListedAndTheirModelsPicked() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/cloud/providers", 200, #"""
        {"providers":[{"id":"codex","name":"Team","scope":"team","source":"tenant","vendors":["codex"],"models":[],
                       "group":{"id":"subscription:chatgpt","name":"ChatGPT","kind":"subscription"}}],
         "pluginProviders":[
          {"id":"happy-inference","name":"Happy","pluginId":"happy","pluginName":"Happy Inference",
           "models":[{"id":"happy-inference/google/gemini-4-neon","name":"Gemini 4 Neon","contextWindow":1048576}],
           "modelIds":["happy-inference/google/gemini-4-neon"],"canManage":true,"image":{"digest":"d1","mime":"image/png","thumbhash":"t"}},
          {"id":"acme","pluginId":"acme","models":[],"modelIds":[],"canManage":false},
          {"name":"no id"}
         ]}
        """#)
        let client = AgentClient(transport: server, token: "t")
        let listing = try await client.cloudProviderListing()
        XCTAssertEqual(listing.providers.first?.group, ModelCatalog.Group(id: "subscription:chatgpt", name: "ChatGPT", kind: .subscription))
        XCTAssertEqual(listing.plugins.map(\.id), ["happy-inference", "acme"], "an entry without an id is passed over")
        XCTAssertEqual(listing.plugins[0].models, [.init(id: "happy-inference/google/gemini-4-neon", name: "Gemini 4 Neon", contextWindow: 1_048_576)])
        XCTAssertEqual(listing.plugins[0].image, PluginImage(digest: "d1", thumbhash: "t"))
        XCTAssertTrue(listing.plugins[0].added)
        XCTAssertEqual(listing.plugins[1].name, "acme")
        XCTAssertFalse(listing.plugins[1].added)

        await server.answer("PUT /v0/cloud/providers/plugins/happy-inference", 200,
                            #"{"provider":{"id":"happy-inference","name":"Happy","pluginName":"Happy Inference","models":[],"modelIds":[],"canManage":true}}"#)
        let removed = try await client.setPluginProviderModels("happy-inference", modelIds: [])
        XCTAssertFalse(removed.added)
        let sent = await server.rawBodies.last
        XCTAssertEqual(sent, .object(["modelIds": .array([])]))
        await server.answer("GET /v0/cloud/providers", 200, #"{"providers":[]}"#)
        let older = try await client.cloudProviderListing()
        XCTAssertEqual(older.plugins, [], "a server without the field lists none")
    }

    func testTheChooserReadsAsFamiliesWithTheWaysTheServerRuns() {
        let everything = ProviderFamily.offered(CloudAddOffer(apiKeys: true, setupToken: true, signIns: [.codex, .claude], gemini: true), custom: true)
        XCTAssertEqual(everything.map(\.kind), [.chatGPT, .claude, .grok, .gemini, .custom])
        XCTAssertEqual(everything[0].methods, [.signIn, .apiKey(vendor: "openai")])
        XCTAssertEqual(everything[1].methods, [.setupToken, .apiKey(vendor: "anthropic")], "Claude's sign-in has no way on the phone")
        XCTAssertEqual(everything[2].methods, [.apiKey(vendor: "grok")])
        XCTAssertEqual(everything[3].methods, [.apiKey(vendor: "gemini")])
        let signInsOnly = ProviderFamily.offered(CloudAddOffer(apiKeys: false, setupToken: false, signIns: [.codex]), custom: false)
        XCTAssertEqual(signInsOnly, [ProviderFamily(kind: .chatGPT, methods: [.signIn])])
        XCTAssertEqual(ProviderFamily.offered(CloudAddOffer(apiKeys: false), custom: false), [])
    }

    func testThePickersOfferConnectionsAndSendTheirExactIDs() {
        let terra = ModelCatalog.Model(id: "openai/gpt-6.1-terra", name: "GPT-6.1 Terra", efforts: ["low", "medium"], defaultEffort: "medium", serviceTiers: [])
        let base = ModelCatalog(defaultProviderId: "openai", defaultModelId: terra.id, models: [terra],
                                providers: [.init(id: "openai", name: nil, type: "openai", enabled: true, hidden: false, models: [terra])])
        let catalog = base.connections([
            CloudProvider(id: "private", name: "Personal", scope: .private, source: .tenant, vendors: ["codex"], models: [terra.id, "unknown/model"]),
            CloudProvider(id: "operator:openai", name: "Happy (free)", scope: .team, source: .operator, vendors: ["openai"], models: [terra.id]),
        ])
        XCTAssertEqual(catalog.providers.map(\.id), ["private", "operator:openai"], "in the server's order")
        XCTAssertEqual(catalog.providers.map(\.name), ["Personal", "Happy (free)"])
        XCTAssertEqual(catalog.providers[0].models.map(\.id), [terra.id], "a model the configuration doesn't define was offered")
        // The declared default isn't a connection: the first that serves.
        XCTAssertEqual(catalog.defaultMode().providerId, "private")
        XCTAssertEqual(catalog.select(providerId: "private", modelId: terra.id, from: catalog.defaultMode()).providerId, "private")
        XCTAssertEqual(base.connections([]), base)
    }

    func testATeamEndpointsModelsSayTheNameTheyAreSentAs() throws {
        let config = #"""
        {"config":{"defaults":{"providerId":"river-ai","modelId":"river-ai/moonshotai/Kimi-K3.1-Pro"},
          "models":{"river-ai/moonshotai/Kimi-K3.1-Pro":{"name":"Kimi K3.1 Pro","efforts":["medium"],"wire":"moonshotai/Kimi-K3.1-Pro"},
                    "openai/gpt-6.1-terra":{"name":"GPT-6.1 Terra","efforts":["medium"]}},
          "providers":{"river-ai":{"type":"openai_compatible","name":"River AI","enabled":true,"protocol":"openai_responses",
                       "models":[{"id":"river-ai/moonshotai/Kimi-K3.1-Pro","enabled":true,"wire":"moonshotai/Kimi-K3.1-Pro"}]},
                       "openai":{"type":"openai","enabled":true,"models":[{"id":"openai/gpt-6.1-terra","enabled":true}]}}}}
        """#
        let catalog = try XCTUnwrap(ModelCatalog(response: Data(config.utf8)))
        XCTAssertEqual(catalog.provider("river-ai")?.models.first?.wire, "moonshotai/Kimi-K3.1-Pro")
        XCTAssertNil(catalog.provider("openai")?.models.first?.wire)
        // The team's own endpoint stays beside the connections, its wire with it.
        let cloud = catalog.connections([CloudProvider(id: "operator:openai", name: "Happy (free)", scope: .team, source: .operator, vendors: ["openai"], models: ["openai/gpt-6.1-terra"])])
        let menus = ModelMenus(catalog: cloud, selection: cloud.defaultMode())
        let river = menus.services.flatMap(\.accounts).first { $0.id == "river-ai" }
        XCTAssertEqual(river?.models.map(\.wire), ["moonshotai/Kimi-K3.1-Pro"])
    }

    /// On Happy Cloud the picker's sections are the server's groups:
    /// subscriptions, then API keys, then plugins, each in the server's
    /// order, a plugin's provider kept beside the connections.
    func testCloudSectionsAreTheServersGroups() throws {
        let config = #"""
        {"config":{"defaults":{"providerId":"happy-inference","modelId":"happy-inference/google/gemini-4-neon"},
          "models":{"openai/gpt-6.1-terra":{"name":"GPT-6.1 Terra","efforts":["medium"]},
                    "happy-inference/google/gemini-4-neon":{"name":"Gemini 4 Neon","efforts":["auto"],"contextWindow":1048576}},
          "providers":{"happy-inference":{"type":"plugin_inference","name":"Happy","enabled":true,
                         "group":{"id":"plugin:happy","name":"Happy","kind":"plugin","image":{"digest":"d1","mime":"image/png","thumbhash":"t"}},
                         "models":[{"id":"happy-inference/google/gemini-4-neon","enabled":true}]}}}}
        """#
        let catalog = try XCTUnwrap(ModelCatalog(response: Data(config.utf8)))
        let chatGPT = ModelCatalog.Group(id: "subscription:chatgpt", name: "ChatGPT", kind: .subscription)
        let cloud = catalog.connections([
            CloudProvider(id: "openai", name: "OpenAI", scope: .team, source: .tenant, vendors: ["openai"], models: ["openai/gpt-6.1-terra"],
                          group: .init(id: "api:openai", name: "OpenAI", kind: .api)),
            CloudProvider(id: "codex", name: "Team", scope: .team, source: .tenant, vendors: ["codex"], models: ["openai/gpt-6.1-terra"], group: chatGPT),
            CloudProvider(id: "private", name: "Personal", scope: .private, source: .tenant, vendors: ["codex"], models: ["openai/gpt-6.1-terra"], group: chatGPT),
            CloudProvider(id: "old", name: "Older", scope: .team, source: .tenant, vendors: ["grok"], models: ["openai/gpt-6.1-terra"]),
        ])
        let menus = ModelMenus(catalog: cloud, selection: cloud.defaultMode())
        XCTAssertEqual(menus.services.map(\.label), ["ChatGPT", "OpenAI", "Happy", "Older"])
        XCTAssertEqual(menus.services[0].accounts.map(\.label), ["Team", "Personal"])
        XCTAssertEqual(cloud.providers.first { $0.group?.id == "plugin:happy" }?.group?.image, PluginImage(digest: "d1", thumbhash: "t"))
        XCTAssertEqual(menus.selectedService?.id, "plugin:happy")
        XCTAssertEqual(menus.current?.label, "Gemini 4 Neon")
    }

    func testDestinationsFollowTheRole() {
        let both = RoleGate.cloud(Permissions(granted: ["providers.own", "providers.manage"]))
        XCTAssertEqual(CloudProvider.destinations(both), [.mine, .team])
        XCTAssertEqual(CloudProvider.destinations(.cloud(Permissions(granted: ["providers.own"]))), [.mine])
        XCTAssertEqual(CloudProvider.destinations(.cloud(nil)), [])
        XCTAssertEqual(CloudProvider.Destination.team.container(vendor: "anthropic"), "anthropic")
        XCTAssertEqual(CloudProvider.Destination.mine.container(vendor: "anthropic"), "private")
    }

    func testAKeyGoesToItsContainerAndARefusalSaysWhy() async throws {
        let server = ProvidersServer()
        await server.answer("POST /v0/cloud/providers/private/credentials", 201, #"{"providerId":"private","credentialId":"k2","duplicate":false}"#)
        let client = AgentClient(transport: server, token: "t")
        try await client.addCloudCredential(container: "private", vendor: "openai", kind: "api_key", secret: "sk-test")
        let bodies = await server.bodies
        let sent = try XCTUnwrap(bodies.last)
        XCTAssertEqual(sent, ["vendor": "openai", "kind": "api_key", "secret": "sk-test"])

        await server.answer("POST /v0/cloud/providers/anthropic/credentials", 422,
                            #"{"error":{"code":"credential_check_failed","message":"The vendor rejected the credential."}}"#)
        do {
            try await client.addCloudCredential(container: "anthropic", vendor: "anthropic", kind: "api_key", secret: "bad")
            XCTFail("a refused key was taken")
        } catch let refusal as CloudCredentialRefusal {
            XCTAssertEqual(refusal, CloudCredentialRefusal(kind: "credential_check_failed", message: "The vendor rejected the credential."))
        }
    }

    func testTheDeviceSignInIsFollowedToItsEnd() async throws {
        let server = ProvidersServer()
        await server.answer("POST /v0/provider-clis/codex/sign-in", 200, Self.cli("waiting", code: "ABCD-1234"))
        await server.answer("GET /v0/provider-clis/codex", 200, Self.cli("waiting", code: "ABCD-1234"), then: Self.cli("succeeded", code: nil))
        let client = AgentClient(transport: server, token: "t")
        let started = try await client.startCloudSignIn(.codex, container: "private")
        XCTAssertEqual(started.userCode, "ABCD-1234")
        XCTAssertEqual(started.url, URL(string: "https://auth.openai.com/codex/device"))
        XCTAssertFalse(started.ended)
        let bodies = await server.bodies, raw = await server.rawBodies
        let start = try XCTUnwrap(bodies.first)
        XCTAssertEqual(start["method"], "device")
        XCTAssertNotNil(start["mutationId"])
        let target = try XCTUnwrap(raw.first?["target"])
        XCTAssertEqual(target, .object(["scope": .string("private")]))
        let done = try await client.waitForCloudSignIn(started, sleep: { _ in })
        XCTAssertEqual(done.status, .succeeded)
        XCTAssertEqual(done.providerId, "private")
    }

    /// Each family's key is sent as its own vendor's, to the person's own
    /// account or that vendor's team connection.
    func testEachVendorsKeyGoesOutAsItsOwn() async throws {
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "t")
        let vendors = ProviderFamily.offered(CloudAddOffer(gemini: true), custom: true).flatMap(\.methods).compactMap { method -> String? in
            if case .apiKey(let vendor) = method { vendor } else { nil }
        }
        XCTAssertEqual(vendors, ["openai", "anthropic", "grok", "gemini"])
        for vendor in vendors {
            for (destination, expected) in [(CloudProvider.Destination.mine, "private"), (.team, vendor)] {
                await server.answer("POST /v0/cloud/providers/\(expected)/credentials", 201, "{}")
                try await client.addCloudCredential(container: destination.container(vendor: vendor), vendor: vendor, kind: "api_key", secret: "test-key")
                let sent = await server.bodies.last, route = await server.routes.last
                XCTAssertEqual(sent, ["vendor": vendor, "kind": "api_key", "secret": "test-key"])
                XCTAssertEqual(route, "POST /v0/cloud/providers/\(expected)/credentials")
            }
        }
        XCTAssertEqual(CloudProvider.Credential(id: "k", vendor: "grok", kind: "api_key").title, "Grok API key")
        XCTAssertEqual(CloudProvider.Credential(id: "k", vendor: "gemini", kind: "api_key").title, "Gemini API key")
    }

    /// Gemini's key is offered only while the server says `true`; whatever
    /// else it says, or doesn't, the other vendors stay as they were.
    func testGeminiIsOfferedOnlyWhileTheServerSaysSo() async throws {
        let server = ProvidersServer(), client = AgentClient(transport: server, token: "t")
        let others: [ProviderFamily.Kind] = [.chatGPT, .claude, .grok, .custom]
        for (said, on) in [(#""geminiApiKey":true"#, true), (#""geminiApiKey":false"#, false), (#""geminiApiKey":null"#, false), (#""geminiApiKey":"true""#, false),
                           (#""claudeSignIn":false"#, false)] {
            await server.answer("GET /v0/cloud/providers", 200, #"{"providers":[],"capabilities":{"apiKeys":true,\#(said)},"featureFlags":["gemini_api_key"]}"#)
            let listing = try await client.cloudProviderListing()
            let offer = try XCTUnwrap(listing.offer)
            XCTAssertEqual(offer.takesKey(vendor: "gemini"), on, said)
            XCTAssertTrue(["openai", "anthropic", "grok"].allSatisfy(offer.takesKey), said)
            let kinds = ProviderFamily.offered(offer, custom: true).map(\.kind)
            XCTAssertEqual(kinds.contains(.gemini), on, said)
            XCTAssertEqual(kinds.filter { $0 != .gemini }, others, said)
        }
        // No `capabilities`, before the answer, and where every way shows.
        for offer in [CloudAddOffer(), .everything] {
            XCTAssertFalse(offer.takesKey(vendor: "gemini"))
            XCTAssertEqual(ProviderFamily.offered(offer, custom: true).map(\.kind), others)
        }
        let keysOff = try XCTUnwrap(CloudAddOffer(capabilities: .object(["geminiApiKey": .bool(true)])))
        XCTAssertFalse(keysOff.takesKey(vendor: "gemini"), "no API keys at all")
    }

    /// While Gemini is off its connections serve nothing, and its keys are
    /// still listed, each removable by its own vendor; a key of the team's
    /// own endpoint called `gemini` isn't one, nor is any other vendor's.
    func testASavedGeminiKeyStaysListedAndRemovableWhileItIsOff() throws {
        func key(_ id: String, _ vendor: String, _ kind: String = "api_key") -> String {
            #"{"id":"\#(id)","label":"\#(vendor) key","vendor":"\#(vendor)","kind":"\#(kind)","enabled":true,"state":"ready"}"#
        }
        let providers = try XCTUnwrap(CloudProvider.listed(Data(#"""
        {"providers":[
          {"id":"gemini","name":"Google Gemini","scope":"team","source":"tenant","vendors":[],"models":[],"enabled":false,"credentialCount":1,"credentials":[\#(key("default", "gemini"))]},
          {"id":"private","name":"My account","scope":"private","source":"tenant","vendors":["openai"],"models":[],"enabled":true,"credentialCount":3,
           "credentials":[\#(key("mine", "gemini")),\#(key("o1", "openai")),\#(key("s1", "codex", "oauth"))]},
          {"id":"research","name":"Research","scope":"team","source":"tenant","vendors":[],"models":[],"credentialCount":1,"credentials":[\#(key("named", "gemini"))]}
        ]}
        """#.utf8)))
        let groups = CloudAccountGroup.build(providers, usage: [:])
        let rows = groups.flatMap(\.sections).flatMap(\.rows)
        XCTAssertEqual(rows.map(\.id), ["default", "named", "mine", "o1", "s1"])
        let removable = rows.compactMap(\.removal)
        XCTAssertEqual(removable.map(\.connection), ["gemini", "research", "private"])
        XCTAssertEqual(removable.map(\.credential), ["default", "named", "mine"])
        XCTAssertEqual(removable.map(\.kind), [.team, .team, .personal])
        XCTAssertEqual(removable.map(\.title), ["Gemini API key", "Gemini API key", "Gemini API key"], "not the server's English label")
        let mine = CloudProvider.Credential(id: "k", vendor: "gemini", kind: "api_key", label: "Research")
        XCTAssertEqual(CloudAccountGroup.Removal(mine, in: providers[0])?.title, "Research")

        let endpoint = try XCTUnwrap(CloudProvider.listed(Data(#"""
        {"providers":[{"id":"gemini","name":"Our gateway","scope":"team","source":"tenant","vendors":["gemini"],"credentialCount":2,
          "credentials":[\#(key("default", "openai_compatible")),{"id":"bare","kind":"api_key","label":"Gateway"}]}]}
        """#.utf8)))
        let own = CloudAccountGroup.build(endpoint, usage: [:]).flatMap(\.sections).flatMap(\.rows)
        XCTAssertEqual(own.count, 2)
        XCTAssertEqual(own.compactMap(\.removal), [])
    }

    /// Removing names the connection and the credential, and nothing else.
    func testAKeyIsRemovedByItsTwoIDs() async throws {
        let server = ProvidersServer(), client = AgentClient(transport: server, token: "t")
        await server.answer("DELETE /v0/cloud/providers/private/credentials/k1", 200, #"{"providerId":"private","credentialId":"k1","removed":true}"#)
        try await client.removeCloudCredential(connection: "private", credential: "k1")
        await server.answer("DELETE /v0/cloud/providers/gemini/credentials/default", 403, #"{"error":"Ask an owner.","code":"forbidden"}"#)
        do {
            try await client.removeCloudCredential(connection: "gemini", credential: "default")
            XCTFail("a refusal went unsaid")
        } catch AgentClientError.status(let status, _, let message) {
            XCTAssertEqual(status, 403)
            XCTAssertEqual(message, "Ask an owner.")
        }
        let routes = await server.routes, bodies = await server.rawBodies
        XCTAssertEqual(routes, ["DELETE /v0/cloud/providers/private/credentials/k1", "DELETE /v0/cloud/providers/gemini/credentials/default"])
        XCTAssertTrue(bodies.isEmpty)
    }

    /// The pickers offer no Gemini model while it is off, with a key saved or
    /// not, though the catalog still names the models for older chats; the
    /// team's own endpoint `gemini` goes on being offered.
    func testThePickersOfferNoGeminiModelWhileItIsOff() throws {
        func menus(_ gemini: String, connections: String) throws -> [String] {
            let config = #"""
            {"config":{"defaults":{"providerId":"openai","modelId":"openai/m","effort":"low","permissionMode":"auto"},
             "models":{"openai/m":{"name":"M","efforts":["low"]},"google/gemini-4-carbon":{"name":"Gemini 4 Carbon","efforts":["low"],"enabled":false},"gemini/old-model":{"name":"Old","efforts":["low"]}},
             "providers":{"openai":{"type":"openai","enabled":true,"models":[{"id":"openai/m","enabled":true}]},"gemini":\#(gemini)}}}
            """#
            let openai = #"{"id":"openai","name":"OpenAI","scope":"team","vendors":["openai"],"models":["openai/m"],"enabled":true}"#
            let listed = try XCTUnwrap(CloudProvider.listed(Data(#"{"providers":[\#(openai)\#(connections)]}"#.utf8)))
            let catalog = try XCTUnwrap(ModelCatalog(response: Data(config.utf8))).connections(listed)
            return ModelMenus(catalog: catalog, selection: catalog.defaultMode()).services.flatMap(\.accounts).flatMap(\.models).map(\.id)
        }
        let connection = #",{"id":"gemini","name":"Google Gemini","scope":"team","vendors":\#(#"["gemini"]"#),"models":["google/gemini-4-carbon"],"enabled":true}"#
        XCTAssertEqual(try menus(#"{"type":"gemini","enabled":true,"models":[{"id":"google/gemini-4-carbon","enabled":true}]}"#, connections: connection), ["openai/m", "google/gemini-4-carbon"])
        XCTAssertEqual(try menus(#"{"type":"gemini","enabled":false,"models":[]}"#,
                                 connections: #",{"id":"gemini","name":"Google Gemini","scope":"team","vendors":[],"models":[],"enabled":false,"credentialCount":1}"#), ["openai/m"])
        XCTAssertEqual(try menus(#"{"type":"openai_compatible","enabled":true,"models":[{"id":"gemini/old-model","enabled":true}]}"#, connections: ""), ["openai/m", "gemini/old-model"])
    }

    func testJoiningASignInCannotChangeItsDestination() async throws {
        for cli in [CloudSignIn.CLI.codex, .claude] {
            let server = ProvidersServer()
            await server.answer("POST /v0/provider-clis/\(cli.rawValue)/sign-in", 200, Self.cli("waiting", code: "ABCD-1234"))
            do {
                _ = try await AgentClient(transport: server, token: "t").startCloudSignIn(cli, container: "team-connection")
                XCTFail("a sign-in already bound to private was accepted for another connection")
            } catch is CloudSignInDestinationConflict {
            }
        }
    }

    func testClaudesCodeIsPastedBackAndAFailureReadsAsTheServerSays() async throws {
        let server = ProvidersServer()
        await server.answer("POST /v0/provider-clis/claude/sign-in/code", 200, Self.cli("failed", code: nil, error: #"{"code":"sign_in_failed","message":null}"#))
        let client = AgentClient(transport: server, token: "t")
        let result = try await client.finishCloudSignIn(.claude, code: "abc#def")
        XCTAssertEqual(result.status, .failed)
        XCTAssertEqual(result.failureText, "Claude didn’t accept the sign-in. Try again.")
        let bodies = await server.bodies
        XCTAssertEqual(bodies.first?["code"], "abc#def")
    }

    func testANotYetMountedSignInIsHidden() async throws {
        let server = ProvidersServer()
        await server.answer("POST /v0/provider-clis/codex/sign-in", 501, #"{"error":"Not on this server.","code":"machine_local"}"#)
        do {
            _ = try await AgentClient(transport: server, token: "t").startCloudSignIn(.codex, container: "private")
            XCTFail()
        } catch {
            XCTAssertTrue(AgentClient.unavailable(error))
        }
        XCTAssertFalse(AgentClient.unavailable(AgentClientError.status(403, code: "forbidden", message: nil)))
    }

    func testAnOnlyHTTPSPageOpens() {
        XCTAssertNil(CloudSignIn(cli: .codex, .object(["operation": .object([
            "id": .string("o"), "status": .string("waiting"),
            "authorization": .object(["url": .string("javascript:alert(1)")]),
        ])]))?.url)
    }

    func testProviderLinksCarryOnlyTheirChoices() {
        XCTAssertEqual(HappyLink("happy://settings/providers/add")?.target, .settings(.providersAdd))
        let key = HappyLink("happy://settings/providers/add/api-key?vendor=anthropic&to=team")
        XCTAssertEqual(key?.target, .settings(.providersAddAPIKey))
        XCTAssertEqual(key?.providerOptions, .init(vendor: "anthropic", destination: "team"))
        XCTAssertEqual(key?.url, "happy://settings/providers/add/api-key?vendor=anthropic&to=team")
        XCTAssertEqual(HappyLink("happy://settings/providers/add/openai?to=private")?.providerOptions.destination, "private")
        for destination in ["private", "team"] {
            let url = "happy://settings/providers/add/api-key?vendor=grok&to=\(destination)"
            let grok = HappyLink(url)
            XCTAssertEqual(grok?.target, .settings(.providersAddAPIKey))
            XCTAssertEqual(grok?.providerOptions, .init(vendor: "grok", destination: destination))
            XCTAssertEqual(grok?.url, url)
        }
        for url in ["happy://settings/providers/add?code=x", "happy://settings/providers/add/openai?vendor=openai",
                    "happy://settings/providers/add/api-key?vendor=bedrock", "happy://settings/providers/add?to=team&to=private",
                    "happy://settings/providers?to=team"] {
            XCTAssertNil(HappyLink(url), url)
        }
    }

    static func cli(_ status: String, code: String?, error: String = "null") -> String {
        """
        {"providerCli":{"id":"codex","operation":{"id":"q7","kind":"sign_in","status":"\(status)",
          "authorization":{"method":"device","url":"https://auth.openai.com/codex/device","userCode":\(code.map { "\"\($0)\"" } ?? "null"),"acceptsCode":false,"expiresAt":1755400600000},
          "target":{"providerId":"private"},"credentialId":null,"error":\(error)}}}
        """
    }
}

actor ProvidersServer: AgentTransport {
    private var answers: [String: [(Int, String)]] = [:]
    private(set) var rawBodies: [JSONValue] = []
    /// Every request, `METHOD /path`, in order.
    private(set) var routes: [String] = []
    var bodies: [[String: String]] {
        rawBodies.map { ($0.objectValue ?? [:]).compactMapValues(\.stringValue) }
    }

    func answer(_ route: String, _ status: Int, _ body: String, then: String? = nil) {
        answers[route] = [(status, body)] + (then.map { [(status, $0)] } ?? [])
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        if let body { rawBodies.append(try JSONValue.decode(body)) }
        let route = "\(method) \(path)"
        routes.append(route)
        guard var queue = answers[route], let first = queue.first else { return .init(status: 404, body: Data(#"{"error":"Not found.","code":"not_found"}"#.utf8)) }
        if queue.count > 1 { queue.removeFirst(); answers[route] = queue }
        return .init(status: first.0, body: Data(first.1.utf8))
    }

    func close() {}
}
