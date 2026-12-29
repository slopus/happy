import Foundation

/// The language the screens speak: text/index.ts's `currentLanguage`, which
/// happy-app fixes at launch from the signed-in account's
/// `preferredLanguage` and the device, and changes only by reloading.
///
/// For the main thread only. It is set, with a catalog already decoded off
/// the main thread, before an account's screens are built, and again before
/// they are rebuilt for another account or language. Work off the main
/// thread never reads it: a screen puts its language in its derivation's
/// input when it is built, so what a derivation says belongs to that
/// screen's account and language even while this changes.
public enum AppLocalization {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var catalog: TranslationCatalog?
    nonisolated(unsafe) private static var words: any AppText = EnglishText()
    nonisolated(unsafe) private static var currentLocale: Locale = locale(for: "en")
    /// Whether the screens' language has been decided since launch.
    nonisolated(unsafe) private static var isDecided = false
    nonisolated(unsafe) private static var followers: [UUID: AsyncStream<String>.Continuation] = [:]

    /// The screens' words as typed members (`Strings` reads them), English
    /// included. Any thread may read it; what it says changes with `use`.
    public static var text: any AppText {
        lock.withLock { words }
    }

    /// The screens' catalog, or nil while they speak English, whose words
    /// the screens hold themselves. Main thread only: Debug builds stop
    /// when it is read anywhere else.
    public static var screens: TranslationCatalog? {
        #if DEBUG
        dispatchPrecondition(condition: .onQueue(.main))
        #endif
        return lock.withLock { catalog }
    }

    /// The screens' language code; main thread only, as `screens`.
    public static var language: String {
        screens?.language ?? "en"
    }

    /// Speaks `catalog` from now on (nil or English: the screens' own
    /// English). Says whether that changed the language, so the caller
    /// knows the screens need building again.
    @discardableResult
    public static func use(_ catalog: TranslationCatalog?) -> Bool {
        let next = catalog?.language == "en" ? nil : catalog
        let changed = lock.withLock {
            guard next?.language != self.catalog?.language else { return false }
            self.catalog = next
            words = next?.text ?? EnglishText()
            currentLocale = locale(for: next?.language ?? "en")
            isDecided = true
            return true
        }
        if changed { tell() }
        return changed
    }

    /// The screens' language is decided, whether or not that changed it.
    /// Until the first time, `spoken` is nil: at launch the screens hold
    /// English only because nothing has been decided yet.
    public static func decided() {
        let first = lock.withLock {
            defer { isDecided = true }
            return !isDecided
        }
        if first { tell() }
    }

    /// The screens' language code once it is decided, for what asks a
    /// server for words in it. Any thread; it changes with `use`, so
    /// whoever keeps what it asked for follows `changes` too.
    public static var spoken: String? {
        lock.withLock { isDecided ? catalog?.language ?? "en" : nil }
    }

    /// Each language `spoken` becomes from now on, the first decision
    /// included; the newest alone where several came before it was read.
    public static func changes() -> AsyncStream<String> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: String.self, bufferingPolicy: .bufferingNewest(1))
        lock.withLock { followers[id] = continuation }
        continuation.onTermination = { _ in lock.withLock { followers[id] = nil } }
        return stream
    }

    private static func tell() {
        let (language, all) = lock.withLock { (catalog?.language ?? "en", Array(followers.values)) }
        for follower in all { follower.yield(language) }
    }

    /// The screens' locale, for every date, number, list and name shown to
    /// people: the device's own (its region, its 24-hour clock) while it
    /// speaks the screens' language, else that language's. Any thread.
    /// Machine formats (ISO dates, wire numbers) keep `en_US_POSIX`.
    public static var locale: Locale {
        lock.withLock { currentLocale }
    }

    /// `language`'s locale, as `locale` describes.
    public static func locale(for language: String, device: Locale = .current) -> Locale {
        if AppLanguage.resolve(preferred: nil, deviceLanguages: [device.identifier(.bcp47)]) == language { return device }
        return Locale(identifier: language)
    }

    /// The week's short day names in the screens' language, Sunday first
    /// or Monday first.
    public static func weekdaySymbols(mondayFirst: Bool) -> [String] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = locale
        let symbols = calendar.shortStandaloneWeekdaySymbols
        return mondayFirst ? Array(symbols[1...] + symbols[..<1]) : symbols
    }
}

/// The screens' words, as `AppLocalization.text` says them: any thread.
var L: any AppText { AppLocalization.text }
