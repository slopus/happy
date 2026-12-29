import Foundation
import XCTest
@testable import HappyCore

/// Shared JSON catalogs as scripts/generate-translations.mjs emits them.
/// Vectors pin named templates, selector cases and plural rules.
final class TranslationCatalogTests: XCTestCase {
    private struct Vector: Decodable {
        var key: String
        var args: [String: Argument]
        var output: String
    }

    private enum Argument: Decodable {
        case text(String)
        case number(Int)
        case flag(Bool)

        init(from decoder: Decoder) throws {
            let container = try decoder.singleValueContainer()
            if let flag = try? container.decode(Bool.self) { self = .flag(flag) }
            else if let number = try? container.decode(Int.self) { self = .number(number) }
            else { self = .text(try container.decode(String.self)) }
        }

        var value: TranslationValue {
            switch self {
            case .text(let text): .text(text)
            case .number(let number): .number(number)
            case .flag(let flag): .flag(flag)
            }
        }
    }

    override func setUp() async throws {
        // Decoding is off-main work; Debug builds stop if it happens on the
        // main thread, where these tests run.
        for language in AppLanguage.supported.map(\.code) { _ = await TranslationCatalog.load(language) }
    }

    private func vectors() throws -> [String: [Vector]] {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "translation-vectors", withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode([String: [Vector]].self, from: Data(contentsOf: url))
    }

    func testEveryFunctionOfEveryCatalogMatchesSharedVectors() throws {
        let all = try vectors()
        XCTAssertEqual(Set(all.keys), Set(AppLanguage.supported.map(\.code)))
        var checked = 0
        for (language, list) in all {
            let catalog = TranslationCatalog.catalog(for: language)
            XCTAssertEqual(catalog.language, language)
            for vector in list {
                let rendered = catalog(vector.key, vector.args.mapValues(\.value))
                XCTAssertEqual(rendered, vector.output, "\(language) \(vector.key) \(vector.args)")
                checked += 1
            }
        }
        XCTAssertEqual(checked, 11739)
    }

    func testEveryCatalogHasEnglishsKeys() {
        let english = Set(TranslationCatalog.english.keys)
        XCTAssertEqual(english.filter { !$0.hasPrefix("native.") }.count, 959)
        for language in AppLanguage.supported.map(\.code) {
            XCTAssertEqual(Set(TranslationCatalog.catalog(for: language).keys), english, language)
        }
    }

    func testSubscriptionPricesAndDatesSurviveInEveryLanguage() {
        for language in AppLanguage.supported.map(\.code) {
            let catalog = TranslationCatalog.catalog(for: language)
            for key in ["terms", "retryTerms", "monthly", "renew", "ends", "ended", "grace", "retryDate", "paid", "starts", "stop"] {
                let output = catalog("native.subscriptions.\(key)", ["value": .text("<value>")])
                XCTAssertEqual(output.components(separatedBy: "<value>").count, 2, "\(language) \(key)")
            }
        }
    }

    func testStringsAreTheCatalogsOwn() {
        XCTAssertEqual(TranslationCatalog.english("common.cancel"), "Cancel")
        XCTAssertEqual(TranslationCatalog.catalog(for: "ru")("common.cancel"), "Отмена")
        XCTAssertEqual(TranslationCatalog.catalog(for: "ja")("settingsLanguage.title"), "言語")
        XCTAssertEqual(TranslationCatalog.catalog(for: "zh-Hant")("settingsLanguage.automatic"), "自動")
        // English is _default.ts, which index.ts serves, not translations/en.ts.
        XCTAssertEqual(TranslationCatalog.english("markdown.copyFailed"), "Copy failed")
    }

    func testAnUnknownLanguageIsEnglishAndAnUnknownKeyIsItself() {
        XCTAssertEqual(TranslationCatalog.catalog(for: "sv").language, "en")
        XCTAssertEqual(TranslationCatalog.catalog(for: "ru")("no.such.key"), "no.such.key")
        XCTAssertTrue(TranslationCatalog.catalog(for: "en") === TranslationCatalog.english, "decoded once")
    }

    func testCountedMessagesUseTheNumberOfTheThingBeingNamed() {
        let en = TranslationCatalog.english
        XCTAssertEqual(en("native.genuiForm.tooLong", ["count": 1]), "At most 1 character")
        XCTAssertEqual(en("native.monitor.activity", ["value": 1]), "1 second of activity")
        let ru = TranslationCatalog.catalog(for: "ru")
        XCTAssertEqual(ru("native.monitor.processes_2", ["total": 21]), "21 процесс")
        XCTAssertEqual(ru("native.monitor.processes_2", ["total": 22]), "22 процесса")
        XCTAssertEqual(ru("native.agentVoice.minutesLeft", ["minutes": 21]), "Осталась 21 мин")
        let pl = TranslationCatalog.catalog(for: "pl")
        XCTAssertEqual(pl("native.agentVoice.minutesLeft", ["minutes": 21]), "Zostało 21 min")
        XCTAssertEqual(pl("native.agentVoice.minutesLeft", ["minutes": 22]), "Zostały 22 min")
        let fr = TranslationCatalog.catalog(for: "fr")
        XCTAssertEqual(fr("native.compute.agents", ["count": 1, "total": 4]), "Agents : 1 sur 4")
        XCTAssertTrue(fr("native.monitor.shown", ["count": 1, "total": 4]).hasPrefix("Échantillon : 1 sur 4"))
        let zh = TranslationCatalog.catalog(for: "zh-Hans")
        XCTAssertEqual(zh("native.chat.typing", ["names": "李", "names2": "2"]), "李和另外 2 人正在输入…")
    }

    func testRussianCountsBeyondItsRule() {
        let ru = TranslationCatalog.catalog(for: "ru")
        // The exact counts first, then the language's CLDR forms: 21 is
        // one, as Russian says it.
        XCTAssertEqual(ru("files.changedFiles", ["count": 1]), "1 изменённый файл")
        XCTAssertEqual(ru("files.changedFiles", ["count": 3]), "3 изменённых файла")
        XCTAssertEqual(ru("files.changedFiles", ["count": 21]), "21 изменённый файл")
        XCTAssertEqual(ru("files.changedFiles", ["count": 123_456]), "123456 изменённых файлов")
        // The helper itself.
        XCTAssertEqual(ru("time.minutesAgo", ["count": 21]), "21 минуту назад")
        XCTAssertEqual(ru("time.minutesAgo", ["count": 1_000_022]), "1000022 минуты назад")
    }

    func testPluralRules() {
        let russian = [0, 1, 2, 5, 11, 12, 21, 22, 25, 111, 112, 121].map(TranslationCatalog.PluralRule.russian.category)
        XCTAssertEqual(russian, ["many", "one", "few", "many", "many", "many", "one", "few", "many", "many", "many", "one"])
        let polish = [0, 1, 2, 5, 11, 12, 21, 22, 25, 112, 122].map(TranslationCatalog.PluralRule.polish.category)
        XCTAssertEqual(polish, ["many", "one", "few", "many", "many", "many", "many", "few", "many", "many", "few"])
    }

    /// `Math.abs(count)` first, as ru.ts and pl.ts do, down to `Int.min`,
    /// whose `abs` would trap; JavaScript's 2^63 ends in 8 as well.
    func testPluralRulesTakeTheMagnitude() {
        let values = [-1, -2, -21, -112, Int.min, Int.max]
        XCTAssertEqual(values.map(TranslationCatalog.PluralRule.russian.category), ["one", "few", "one", "many", "many", "many"])
        XCTAssertEqual(values.map(TranslationCatalog.PluralRule.polish.category), ["one", "few", "many", "many", "many", "many"])
        XCTAssertEqual(values.map(TranslationCatalog.PluralRule.oneOther.category), ["other", "other", "other", "other", "other", "other"])
        let days = TranslationCatalog.catalog(for: "ru")("sessionHistory.daysAgo", ["count": .number(.min)])
        XCTAssertTrue(days.contains(String(Int.min)), days)
    }

    func testChoicesByFlagAndName() {
        let en = TranslationCatalog.english
        XCTAssertEqual(en("settings.featureToggled", ["feature": "Voice", "enabled": false]), "Voice disabled")
        XCTAssertEqual(en("settings.machineStatus", ["name": "mini", "status": "online"]), "mini is online")
        XCTAssertEqual(en("errors.validationError", ["field": "Port", "min": 1, "max": 65535]), "Port must be between 1 and 65535")
        XCTAssertEqual(en("status.lastSeen", [:]), "last seen undefined", "as JavaScript interpolates a missing parameter")
    }

    /// A key no catalog has answers itself. (A language can't lack a key
    /// another has: each is a struct the compiler holds to `AppText`.)
    func testAMissingKeyIsTheKey() {
        XCTAssertEqual(TranslationCatalog.english("no.such.key"), "no.such.key")
        XCTAssertEqual(TranslationCatalog.catalog(for: "ja")("no.such.key"), "no.such.key")
        XCTAssertEqual(TranslationCatalog.english("sessionHistory.daysAgo"), "sessionHistory.daysAgo", "a choosing parameter missing")
    }

    /// text/index.ts: the preferred language, then the device's, Chinese by
    /// script, then English.
    func testTheLanguageTheAppSpeaks() {
        XCTAssertEqual(AppLanguage.resolve(preferred: "ru", deviceLanguages: ["ja-JP"]), "ru")
        XCTAssertEqual(AppLanguage.resolve(preferred: "sv", deviceLanguages: ["ja-JP"]), "ja", "an unknown preference is Automatic")
        XCTAssertEqual(AppLanguage.resolve(preferred: nil, deviceLanguages: ["sv-SE", "pt-BR", "en-US"]), "pt")
        XCTAssertEqual(AppLanguage.resolve(preferred: nil, deviceLanguages: ["zh-Hant-TW"]), "zh-Hant")
        XCTAssertEqual(AppLanguage.resolve(preferred: nil, deviceLanguages: ["zh-Hans-CN"]), "zh-Hans")
        XCTAssertEqual(AppLanguage.resolve(preferred: nil, deviceLanguages: ["zh-TW"]), "zh-Hant", "no script subtag: Taiwan writes Traditional")
        XCTAssertEqual(AppLanguage.resolve(preferred: nil, deviceLanguages: ["zh-CN"]), "zh-Hans")
        XCTAssertEqual(AppLanguage.resolve(preferred: nil, deviceLanguages: ["sv-SE", "zh-Hant-HK", "ru"]), "zh-Hant", "Chinese ends the search")
        XCTAssertEqual(AppLanguage.resolve(preferred: nil, deviceLanguages: ["sv-SE", "nl"]), "en")
        XCTAssertEqual(AppLanguage.resolve(preferred: nil, deviceLanguages: ["fr-CA"]), "fr")
        XCTAssertEqual(AppLanguage.resolve(preferred: nil, deviceLanguages: ["de-AT", "en-US"]), "de")
        XCTAssertEqual(AppLanguage.resolve(preferred: nil, deviceLanguages: ["ko-KR"]), "ko")
        XCTAssertEqual(AppLanguage.resolve(preferred: nil, deviceLanguages: []), "en")
        XCTAssertEqual(AppLanguage.resolve(preferred: "zh-Hant", deviceLanguages: ["en"]), "zh-Hant")
    }

    @MainActor
    func testTheScreensLanguageChangesOnlyWhenItDiffers() async {
        defer { AppLocalization.use(nil) }
        AppLocalization.use(nil)
        XCTAssertNil(AppLocalization.screens, "English is the screens' own words")
        XCTAssertEqual(AppLocalization.language, "en")
        let polish = await TranslationCatalog.load("pl")
        XCTAssertTrue(AppLocalization.use(polish))
        XCTAssertFalse(AppLocalization.use(polish))
        XCTAssertEqual(AppLocalization.language, "pl")
        let english = await TranslationCatalog.load("en")
        XCTAssertTrue(AppLocalization.use(english), "English catalog: back to the screens' own words")
        XCTAssertNil(AppLocalization.screens)
        XCTAssertFalse(AppLocalization.use(nil))
    }

    @MainActor
    func testWhoFollowsTheLanguageHearsEachChangeOnce() async {
        defer { AppLocalization.use(nil) }
        AppLocalization.use(nil)
        AppLocalization.decided()
        XCTAssertEqual(AppLocalization.spoken, "en")
        var changes = AppLocalization.changes().makeAsyncIterator()
        let polish = await TranslationCatalog.load("pl")
        AppLocalization.use(polish)
        XCTAssertEqual(AppLocalization.spoken, "pl")
        let first = await changes.next()
        XCTAssertEqual(first, "pl")
        AppLocalization.use(polish)
        AppLocalization.decided()
        AppLocalization.use(nil)
        let second = await changes.next()
        XCTAssertEqual(second, "en", "the same language again says nothing")
    }

    func testCatalogsAreReadFromAnyThread() async {
        let languages = AppLanguage.supported.map(\.code)
        let answers = await withTaskGroup(of: String.self) { group in
            for index in 0..<64 {
                group.addTask {
                    TranslationCatalog.catalog(for: languages[index % languages.count])("common.cancel")
                }
            }
            var answers: Set<String> = []
            for await answer in group { answers.insert(answer) }
            return answers
        }
        XCTAssertEqual(answers.count, Set(languages.map { TranslationCatalog.catalog(for: $0)("common.cancel") }).count)
    }
}
