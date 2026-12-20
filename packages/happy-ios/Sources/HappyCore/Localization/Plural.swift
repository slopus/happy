import Foundation

/// Each language's plural forms for a whole number, by CLDR's cardinal
/// rules (unicode.org/cldr, plurals.xml). A language's function takes every
/// form its rules have as a required argument, so a generated catalog that
/// leaves one out doesn't compile. `other` is the form CLDR keeps for
/// fractions where whole numbers never reach it (Russian, Polish): the
/// catalogs still say it, as a fraction would read.
public enum Plural {
    /// one: 1.
    public static func english(_ count: Int, one: @autoclosure () -> String, other: @autoclosure () -> String) -> String {
        count == 1 ? one() : other()
    }

    /// one: …1 but not …11; few: …2-4 but not …12-14; many: the rest.
    public static func russian(_ count: Int, one: @autoclosure () -> String, few: @autoclosure () -> String, many: @autoclosure () -> String, other: @autoclosure () -> String) -> String {
        switch slavic(count, oneIsExactlyOne: false) {
        case .one: one()
        case .few: few()
        default: many()
        }
    }

    /// one: 1; few: …2-4 but not …12-14; many: the rest.
    public static func polish(_ count: Int, one: @autoclosure () -> String, few: @autoclosure () -> String, many: @autoclosure () -> String, other: @autoclosure () -> String) -> String {
        switch slavic(count, oneIsExactlyOne: true) {
        case .one: one()
        case .few: few()
        default: many()
        }
    }

    /// one: 1; many: a whole million (1 000 000, 2 000 000, …).
    public static func spanish(_ count: Int, one: @autoclosure () -> String, many: @autoclosure () -> String, other: @autoclosure () -> String) -> String {
        count == 1 ? one() : isMillions(count) ? many() : other()
    }

    /// one: 1; many: a whole million.
    public static func italian(_ count: Int, one: @autoclosure () -> String, many: @autoclosure () -> String, other: @autoclosure () -> String) -> String {
        count == 1 ? one() : isMillions(count) ? many() : other()
    }

    /// Brazilian Portuguese (CLDR `pt`): one: 0 and 1; many: a whole million.
    public static func portuguese(_ count: Int, one: @autoclosure () -> String, many: @autoclosure () -> String, other: @autoclosure () -> String) -> String {
        count == 0 || count == 1 ? one() : isMillions(count) ? many() : other()
    }

    /// one: 1; many: a whole million.
    public static func catalan(_ count: Int, one: @autoclosure () -> String, many: @autoclosure () -> String, other: @autoclosure () -> String) -> String {
        count == 1 ? one() : isMillions(count) ? many() : other()
    }

    /// one: 1.
    public static func german(_ count: Int, one: @autoclosure () -> String, other: @autoclosure () -> String) -> String {
        count == 1 ? one() : other()
    }

    /// one: 0 and 1; many: a whole million ("1 000 000 de fichiers").
    public static func french(_ count: Int, one: @autoclosure () -> String, many: @autoclosure () -> String, other: @autoclosure () -> String) -> String {
        count == 0 || count == 1 ? one() : isMillions(count) ? many() : other()
    }

    /// One form.
    public static func korean(_ count: Int, other: @autoclosure () -> String) -> String { other() }

    /// One form.
    public static func chinese(_ count: Int, other: @autoclosure () -> String) -> String { other() }

    /// One form.
    public static func japanese(_ count: Int, other: @autoclosure () -> String) -> String { other() }

    /// happy-app's own helpers, for its shared catalogs (`PluralRule`).
    static func shared(_ rule: TranslationCatalog.PluralRule, _ count: Int, one: @autoclosure () -> String, other: @autoclosure () -> String) -> String {
        rule.category(count) == "one" ? one() : other()
    }

    static func shared(_ rule: TranslationCatalog.PluralRule, _ count: Int, one: @autoclosure () -> String, many: @autoclosure () -> String, other: @autoclosure () -> String) -> String {
        switch rule.category(count) {
        case "one": one()
        case "many": many()
        default: other()
        }
    }

    static func shared(_ rule: TranslationCatalog.PluralRule, _ count: Int, one: @autoclosure () -> String, few: @autoclosure () -> String, many: @autoclosure () -> String) -> String {
        switch rule.category(count) {
        case "one": one()
        case "few": few()
        default: many()
        }
    }

    /// `count`'s CLDR form in `language`.
    public static func category(language: String, _ count: Int) -> String {
        switch language {
        case "ru": slavic(count, oneIsExactlyOne: false).rawValue
        case "pl": slavic(count, oneIsExactlyOne: true).rawValue
        case "es", "it", "ca": count == 1 ? "one" : isMillions(count) ? "many" : "other"
        case "pt", "fr": count == 0 || count == 1 ? "one" : isMillions(count) ? "many" : "other"
        case "ja", "ko", "zh-Hans", "zh-Hant": "other"
        default: count == 1 ? "one" : "other"
        }
    }

    private enum Form: String { case one, few, many }

    /// A magnitude, so negative counts read as their number does and
    /// `Int.min` doesn't trap.
    private static func slavic(_ count: Int, oneIsExactlyOne: Bool) -> Form {
        let n = count.magnitude, n10 = n % 10, n100 = n % 100
        if oneIsExactlyOne ? n == 1 : (n10 == 1 && n100 != 11) { return .one }
        if (2...4).contains(n10) && !(12...14).contains(n100) { return .few }
        return .many
    }

    private static func isMillions(_ count: Int) -> Bool {
        count != 0 && count % 1_000_000 == 0
    }
}

/// A whole number in a catalog's text, written as its language writes
/// numbers (`1,234`, `1 234`, `1.234`).
public enum TextNumber {
    public static func format(_ value: Int, _ language: String) -> String {
        value.formatted(styles[language] ?? styles["en"]!)
    }

    private static let styles: [String: IntegerFormatStyle<Int>] = Dictionary(
        uniqueKeysWithValues: AppLanguage.supported.map { ($0.code, IntegerFormatStyle<Int>.number.locale(Locale(identifier: $0.code))) }
    )
}
