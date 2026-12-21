import Foundation
import HappyCore
import XCTest

final class LiteralTranslationTests: XCTestCase {
    /// An extension-only getter bypasses custom implementations through
    /// `any AppText`, generics and key paths. Check the requirement list
    /// without making every test build compile another full conformer.
    func testAppTextRequiresOnlyLanguageAndEveryCatalogMember() throws {
        let url = LocalizationSources.package.appendingPathComponent("Sources/HappyCore/Localization/Generated/AppText.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        let start = try XCTUnwrap(source.range(of: "public protocol AppText:")).upperBound
        let end = try XCTUnwrap(source[start...].range(of: "\n}")).lowerBound
        let pattern = try NSRegularExpression(pattern: #"(?m)^\s*(?:var|func) (\w+)"#)
        let matches = pattern.matches(in: source, range: NSRange(start..<end, in: source))
        let string = source as NSString
        let members = Set(matches.map { string.substring(with: $0.range(at: 1)) })
        let names = TranslationCatalog.english.keys.map { key in
            key.replacingOccurrences(of: ".", with: "_").replacingOccurrences(of: "-", with: "_")
        }
        XCTAssertEqual(members.symmetricDifference(names + ["language"]), [])
    }

    /// The dynamic index calls each typed getter. Compare every language
    /// case with its source, independently of the Swift generator.
    func testEveryPlainStringMatchesItsCatalog() throws {
        // English defines the signature. A plural may have no placeholders
        // in its text and still require a count to choose a form.
        let literals = try LocalizationSources.nativeEntries("en").filter { key, value in
            let fields = value as? [String: Any]
            guard !key.hasPrefix("native.guest."), fields?["params"] == nil,
                  let text = value as? String ?? fields?["t"] as? String else { return false }
            return !text.contains("${")
        }
        for (code, json) in LocalizationSources.shared {
            let source = try JSONSerialization.jsonObject(with: Data(json.utf8))
            let shared = try XCTUnwrap((source as? [String: Any])?["entries"] as? [String: Any])
            let native = try XCTUnwrap(LocalizationSources.native[code])
            let catalog = TranslationCatalog.catalog(for: code)
            let keys = Set(shared.keys).union(native.keys.filter { !$0.hasPrefix("native.guest.") })
            XCTAssertEqual(Set(catalog.keys), keys, code)
            for (key, value) in shared {
                guard let text = value as? String else { continue }
                XCTAssertEqual(catalog(key), text, "\(code) \(key)")
            }
            for key in literals.keys {
                XCTAssertEqual(catalog(key), native[key], "\(code) \(key)")
            }
        }
    }
}
