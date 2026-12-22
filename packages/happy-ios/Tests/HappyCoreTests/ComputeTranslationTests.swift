import Foundation
import XCTest
@testable import HappyCore

/// Settings › Compute's words in the languages the app speaks. That every
/// language has every word, with English's placeholders and its CLDR
/// plural forms, the compiler holds each `AppText` struct to.
final class ComputeTranslationTests: XCTestCase {
    /// "N of C agents" takes the form `C` asks for in the language.
    func testAgentCountsAgreeWithTheConcurrency() {
        func agents(_ language: String, _ count: Int, of total: Int) -> String {
            appText(for: language).native_compute_agents(count: count, total: total)
        }
        XCTAssertEqual(agents("en", 0, of: 1), "0 of 1 agent")
        XCTAssertEqual(agents("en", 2, of: 8), "2 of 8 agents")
        XCTAssertEqual(agents("ru", 1, of: 1), "1 из 1 агента")
        XCTAssertEqual(agents("ru", 2, of: 3), "2 из 3 агентов")
        XCTAssertEqual(agents("ru", 3, of: 21), "3 из 21 агента")
        XCTAssertEqual(agents("pl", 2, of: 8), "2 z 8 agentów")
        XCTAssertEqual(agents("ja", 2, of: 8), "2 / 8 エージェント")
        XCTAssertEqual(agents("zh-Hans", 1, of: 1), "1 / 1 个智能体")
        XCTAssertEqual(TranslationCatalog.catalog(for: "es")("native.compute.removeTitle", ["name": "Fix login"]), "¿Quitar «Fix login»?")
    }

}
