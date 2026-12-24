#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyStore
import HappyWire
import UIKit

/// Settings › Language (app/(app)/settings/language.tsx) in settings'
/// cards: System and every language happy-app ships, the chosen one
/// ticked. The choice is this phone's (`AppLanguage.deviceChoice`) and is
/// synced as the account's, so happy-app on its other devices follows it.
/// The screens are built again from the root in the new language at once.
final class SettingsLanguageViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .settingsLanguage }

    private let session: AccountSession
    private var observation: StoreObservation?
    /// The account's `preferredLanguage`, which a phone that never chose
    /// follows.
    private var account: String?

    init(session: AccountSession) {
        self.session = session
        super.init(title: Strings.SettingsLanguage.title)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        observation = session.store.observeSettings { [weak self] snapshot in
            let preferred = AccountSettings(snapshot).preferredLanguage
            guard let self, preferred != self.account else { return }
            self.account = preferred
            reload()
        }
    }

    private var selection: String? { AppLanguage.preferred(deviceChoice: AppLanguage.deviceChoice(), account: account) }

    override func makeRows() -> [[SettingsRow]] {
        let selection = selection
        let detected = AppLanguage.detectedName(deviceLanguages: Locale.preferredLanguages)
        func row(_ code: String?, _ title: String, icon: (String, SettingsRow.Tile)? = nil, value: String? = nil) -> SettingsRow {
            SettingsRow(id: "app-language:\(code ?? "auto")", title: title, icon: icon, value: code == selection ? "✓" : value, accessory: .none, action: { [weak self] in self?.choose(code) })
        }
        return [
            [row(nil, L.native_language_system, icon: ("language-outline", .green), value: detected)].withFooter(L.native_language_systemFooter(language: detected)),
            AppLanguage.supported.map { row($0.code, $0.nativeName) }.withFooter(L.native_language_description),
        ]
    }

    private func choose(_ code: String?) {
        guard code != selection || AppLanguage.deviceChoice() == nil else { return }
        AppLanguage.setDeviceChoice(code)
        session.updateSettings(["preferredLanguage": code.map(JSONValue.string) ?? .null])
        reload()
        // The window decodes the catalog off the main thread, then builds
        // this account's screens again in it.
        let language = AppLanguage.resolve(preferred: code, deviceLanguages: Locale.preferredLanguages)
        NotificationCenter.default.post(
            name: .screensLanguageChosen,
            object: ScreensLanguageChoice(code: language, account: session)
        )
    }
}
#endif
