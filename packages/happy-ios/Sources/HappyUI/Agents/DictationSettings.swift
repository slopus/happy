#if canImport(UIKit)
import HappyCore
import UIKit

extension DictationSettings {
    /// This device's dictation settings, whatever account is signed in:
    /// the pick and the service's address in a defaults suite of their
    /// own, its key in the Keychain (`TranscriptionKeyStore`).
    @MainActor static let shared = DictationSettings(
        storage: UserDefaultsStore(suiteName: "happy-ios.dictation"),
        keys: TranscriptionKeyStore(backend: SecurityKeychainBackend())
    )
}

extension SettingsIndex {
    /// On Agents, this phone's own: where dictation turns speech into text.
    static var dictation: Entry { Entry(id: "dictation", title: Strings.DictationService.title, glyph: "mic-outline", tile: .purple) }
}

/// Settings › Agents › Dictation: on this iPhone (Apple's on-device speech
/// recognition, the default) or a transcription service the person runs
/// or uses, with its address, model and key. The key is written to the
/// Keychain and never shown again. Choosing the service needs an address;
/// nothing is uploaded until it is chosen.
final class DictationSettingsViewController: SettingsPageViewController {
    typealias Text = Strings.DictationService
    private let settings: DictationSettings
    private var testing = false
    /// The last test's answer, for the settings it was made with.
    private var tested: (service: TranscriptionService, works: Bool)?
    /// Shown beside Test Connection while those settings are still the ones set.
    private var testAnswer: String? {
        guard let tested, tested.service == settings.configuredService else { return nil }
        return tested.works ? Text.testWorks : Text.testFailed
    }
    /// One for every probe: a URLSession keeps its delegate.
    private static let probeTransport = NoRedirectURLSessionTransport(requestTimeout: 20)
    /// The pick changed: Agents' row says which one is in use.
    var onChange: (() -> Void)?

    init(settings: DictationSettings = .shared) {
        self.settings = settings
        super.init(title: Text.title)
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Row = SettingsRow
        var backend = Row(id: "dictation-backend", title: Text.backend, value: settings.backend == .service ? Text.service : Text.onDevice, accessory: .none)
        backend.pullDown = { [weak self] in
            guard let self else { return nil }
            return UIMenu(children: DictationBackend.allCases.map { choice in
                UIAction(title: choice == .service ? Text.service : Text.onDevice, state: choice == settings.backend ? .on : .off) { [weak self] _ in
                    self?.choose(choice)
                }
            })
        }
        let host = TranscriptionService.baseURL(settings.serviceURL)?.host
        let service = [
            Row(id: "dictation-url", title: Text.url, value: host ?? Text.urlNotSet, action: { [weak self] in self?.editURL() }),
            Row(id: "dictation-model", title: Text.model, value: settings.model, action: { [weak self] in self?.editModel() }),
            Row(id: "dictation-key", title: Text.key, value: settings.hasKey ? Text.keySet : Text.keyNotSet, action: { [weak self] in self?.editKey() }, dimmed: host == nil),
            Row(id: "dictation-test", title: testing ? Text.testing : Text.test, value: testAnswer, accessory: .none,
                action: { [weak self] in self?.test() }, dimmed: host == nil || testing),
        ]
        let sends = Row(id: "dictation-sends", title: Text.sendsRightAway, accessory: .toggle, isOn: settings.sendsRightAway, toggled: { [weak self] on in
            self?.settings.sendsRightAway = on
        })
        return [
            [backend].withFooter(Text.footer),
            service.withFooter(Text.serviceFooter),
            [sends].withFooter(Text.sendsFooter),
        ]
    }

    private func choose(_ backend: DictationBackend) {
        if backend == .service, settings.configuredService == nil {
            return say(Text.service, Text.needsURL)
        }
        settings.backend = backend
        reload()
        onChange?()
    }

    private func editURL() {
        ask(Text.url, message: Text.urlMessage, text: settings.serviceURL, placeholder: Text.urlPlaceholder, keyboard: .URL) { [weak self] text in
            guard let self else { return }
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard trimmed.isEmpty || TranscriptionService.baseURL(trimmed) != nil else {
                return say(Text.url, Text.urlInvalid)
            }
            settings.serviceURL = trimmed
            // No address, no service: the phone again.
            if trimmed.isEmpty { settings.backend = .device }
            reload()
            onChange?()
        }
    }

    private func editModel() {
        ask(Text.model, message: Text.modelMessage, text: settings.model, placeholder: TranscriptionService.defaultModel, keyboard: .asciiCapable) { [weak self] text in
            self?.settings.model = text
            self?.reload()
        }
    }

    private func editKey() {
        // A key belongs to an address: first the address.
        guard TranscriptionService.baseURL(settings.serviceURL) != nil else { return }
        let alert = UIAlertController(title: Text.key, message: Text.keyMessage, preferredStyle: .alert)
        alert.addTextField { field in
            field.isSecureTextEntry = true
            field.autocorrectionType = .no
            field.autocapitalizationType = .none
            field.textContentType = .password
        }
        alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        if settings.hasKey {
            alert.addAction(UIAlertAction(title: Text.keyRemove, style: .destructive) { [weak self] _ in
                try? self?.settings.setKey(nil)
                self?.reload()
            })
        }
        alert.addAction(UIAlertAction(title: Text.save, style: .default) { [weak self, weak alert] _ in
            guard let self, let key = alert?.textFields?.first?.text, !key.trimmingCharacters(in: .whitespaces).isEmpty else { return }
            do { try settings.setKey(key) } catch { say(Text.key, Text.keyFailed) }
            reload()
        })
        present(alert, animated: true)
    }

    /// Half a second of silence to the service: whether it answers as a
    /// transcription service should, with this key.
    private func test() {
        guard !testing, let service = settings.configuredService else { return }
        testing = true
        reload()
        Task { [weak self] in
            let result: TranscriptionFailure?
            do throws(TranscriptionFailure) {
                try await TranscriptionClient(transport: Self.probeTransport, timeout: .seconds(20)).check(service)
                result = nil
            } catch {
                result = error
            }
            guard let self else { return }
            testing = false
            reload()
            tested = (service, result == nil)
            reload()
            // Edited meanwhile: this answer is for settings no longer shown;
            // an editor or alert up: the row says it, no alert over it.
            guard settings.configuredService == service else {
                if presentedViewController == nil { say(Text.test, Text.testOutdated) }
                return
            }
            if presentedViewController == nil { say(Text.test, result.map(Text.failure) ?? Text.testOK) }
        }
    }

    private func ask(_ title: String, message: String, text: String, placeholder: String, keyboard: UIKeyboardType, done: @escaping (String) -> Void) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addTextField { field in
            field.text = text
            field.placeholder = placeholder
            field.keyboardType = keyboard
            field.autocorrectionType = .no
            field.autocapitalizationType = .none
            field.clearButtonMode = .whileEditing
        }
        alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        alert.addAction(UIAlertAction(title: Text.save, style: .default) { [weak alert] _ in
            done(alert?.textFields?.first?.text ?? "")
        })
        present(alert, animated: true)
    }

    private func say(_ title: String, _ message: String) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
        present(alert, animated: true)
    }
}
#endif
