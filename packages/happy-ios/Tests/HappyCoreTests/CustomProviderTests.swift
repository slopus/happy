import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A team's own provider (happy-cluster `PUT /v0/providers/:id`): its ID
/// made from its name, and one request carrying the endpoint, its model
/// and the key.
final class CustomProviderTests: XCTestCase {
    func testTheIDComesFromTheName() {
        func id(_ name: String) -> String { CustomProvider(name: name, baseUrl: "", model: "", apiKey: "").id }
        XCTAssertEqual(id("Together AI"), "together-ai")
        XCTAssertEqual(id("  My  Llama (prod) "), "my-llama-prod")
        XCTAssertEqual(id("42 Labs"), "labs", "an ID starts with a letter")
        XCTAssertEqual(id("OpenAI"), "openai-custom", "a built-in provider's ID was taken")
        XCTAssertEqual(id("Ω"), "custom")
        XCTAssertEqual(id("x"), "custom-x")
        XCTAssertLessThanOrEqual(id(String(repeating: "abc ", count: 20)).count, 32)
        XCTAssertFalse(id(String(repeating: "abc ", count: 20)).hasSuffix("-"))
    }

    func testOnlyAnHttpsEndpointWithEveryPartIsComplete() {
        XCTAssertTrue(CustomProvider(name: "Together", baseUrl: "https://api.together.xyz/v1", model: "llama-4", apiKey: "k").isComplete)
        XCTAssertFalse(CustomProvider(name: "Together", baseUrl: "http://api.together.xyz/v1", model: "llama-4", apiKey: "k").isComplete)
        XCTAssertFalse(CustomProvider(name: "Together", baseUrl: "https://api.together.xyz/v1", model: " ", apiKey: "k").isComplete)
        XCTAssertFalse(CustomProvider(name: "Together", baseUrl: "https://api.together.xyz/v1", model: "llama-4", apiKey: "").isComplete)
    }

    func testItIsPutWithItsModelAndKey() async throws {
        let server = ProvidersServer()
        await server.answer("PUT /v0/providers/together", 200, #"{"providerId":"together","credentials":"available"}"#)
        try await AgentClient(transport: server, token: "t")
            .addCustomProvider(CustomProvider(name: " Together ", baseUrl: "https://api.together.xyz/v1 ", model: "llama-4", apiKey: "sk-1 "))
        let bodies = await server.rawBodies
        XCTAssertEqual(bodies.last, .object([
            "name": .string("Together"), "baseUrl": .string("https://api.together.xyz/v1"), "protocol": .string("openai_responses"),
            "models": .array([.object(["id": .string("llama-4"), "name": .string("llama-4"), "inputTypes": .array([.string("text")])])]),
            "apiKey": .string("sk-1"),
        ]))
    }

    /// PUT replaces, so it is sent only once the server says the ID is free.
    func testATakenNameIsRefusedAndNothingIsReplaced() async throws {
        func provider(_ name: String) -> CustomProvider { CustomProvider(name: name, baseUrl: "https://api.river.ai/v1", model: "m", apiKey: "k") }
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "t")
        await server.answer("PUT /v0/providers/river-ai", 200, "{}")
        try await client.addCustomProvider(provider("River AI"))
        var routes = await server.routes
        XCTAssertEqual(routes, ["GET /v0/providers/river-ai", "PUT /v0/providers/river-ai"])

        // Another name that makes the same ID.
        await server.answer("GET /v0/providers/river-ai", 200, #"{"provider":{"name":"River AI"}}"#)
        do {
            try await client.addCustomProvider(provider("river-ai!"))
            XCTFail("a taken ID was replaced")
        } catch is CustomProviderNameTaken {}
        // A check that fails says why.
        await server.answer("GET /v0/providers/river-ai", 503, #"{"error":"Down.","code":"unavailable"}"#)
        do {
            try await client.addCustomProvider(provider("River AI"))
            XCTFail("it was added without knowing whether its ID is taken")
        } catch let error as AgentClientError { XCTAssertEqual(error.status, 503) }
        routes = await server.routes
        XCTAssertEqual(routes.filter { $0.hasPrefix("PUT") }.count, 1)
    }

    func testEveryPickedModelGoesAsListedWithItsWindow() async throws {
        let server = ProvidersServer()
        await server.answer("PUT /v0/providers/river-ai", 200, #"{"providerId":"river-ai"}"#)
        let models = [EndpointModel(id: "moonshotai/Kimi-K3.1-Pro", contextWindow: 262_144), EndpointModel(id: " GLM-5.3 "), EndpointModel(id: ""), EndpointModel(id: "GLM-5.3")]
        let provider = CustomProvider(name: "River AI", baseUrl: "https://api.river.ai/v1", models: models, apiKey: "rk-1")
        XCTAssertTrue(provider.isComplete)
        try await AgentClient(transport: server, token: "t").addCustomProvider(provider)
        let bodies = await server.rawBodies
        XCTAssertEqual(bodies.last?["models"], .array([
            .object(["id": .string("moonshotai/Kimi-K3.1-Pro"), "name": .string("moonshotai/Kimi-K3.1-Pro"), "inputTypes": .array([.string("text")]), "contextWindow": .number(262_144)]),
            .object(["id": .string("GLM-5.3"), "name": .string("GLM-5.3"), "inputTypes": .array([.string("text")])]),
        ]), "a model's name is sent as it reads, trimmed, once")
        XCTAssertFalse(CustomProvider(name: "River AI", baseUrl: "https://api.river.ai/v1", models: [EndpointModel(id: " ")], apiKey: "rk-1").isComplete)
    }

    func testTheEndpointsModelsAreReadByTheServer() async throws {
        let server = ProvidersServer()
        await server.answer("POST /v0/providers/models", 200, #"""
        {"ok":true,"models":[{"id":"GLM-5.3"},{"id":"moonshotai/Kimi-K3.1-Pro","contextWindow":262144}]}
        """#)
        let client = AgentClient(transport: server, token: "t")
        let list = try await client.endpointModels(baseUrl: " https://api.river.ai/v1 ", apiKey: "rk-1")
        XCTAssertEqual(list, .models([EndpointModel(id: "GLM-5.3"), EndpointModel(id: "moonshotai/Kimi-K3.1-Pro", contextWindow: 262_144)]))
        var bodies = await server.rawBodies
        XCTAssertEqual(bodies.last, .object(["baseUrl": .string("https://api.river.ai/v1"), "apiKey": .string("rk-1")]))

        await server.answer("POST /v0/providers/models", 200, #"""
        {"ok":false,"error":{"kind":"unauthorized","message":"The endpoint refused the key (HTTP 401)."}}
        """#)
        let refused = try await client.endpointModels(baseUrl: nil, apiKey: nil, providerId: "river-ai")
        XCTAssertEqual(refused, .refused(kind: "unauthorized", message: "The endpoint refused the key (HTTP 401)."))
        bodies = await server.rawBodies
        XCTAssertEqual(bodies.last, .object(["providerId": .string("river-ai")]), "a saved provider's own address and key are used")
    }
}
