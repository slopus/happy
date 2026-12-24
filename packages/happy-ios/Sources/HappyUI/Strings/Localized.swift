import Foundation
import HappyCore

/// The screens' words as typed members (`AppText`), in the language they
/// speak, English included: every language has every member, or the app
/// doesn't compile (scripts/generate-translations.mjs). `Strings` reads
/// them; screens read `Strings`, never a literal of their own
/// (scripts/check-localization.sh). Work off the main thread that must say
/// its words in its input's language reads that language's
/// `TranslationCatalog.text` instead.
var L: any AppText { AppLocalization.text }

extension Notification.Name {
    /// The Language page's choice (a `ScreensLanguageChoice`): the window
    /// builds the screens again from the root in it, where happy-app
    /// reloads, unless they are another account's by now.
    static let screensLanguageChosen = Notification.Name("HappyScreensLanguageChosen")
}
