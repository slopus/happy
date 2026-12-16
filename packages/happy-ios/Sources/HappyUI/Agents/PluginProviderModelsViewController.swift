#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// A plugin's provider on a Happy Cloud server (`pluginProviders[]`, such
/// as Happy Inference): the models everyone on the server may use, picked
/// here by someone who manages its providers. Not yet added, it is added
/// with the models picked ("Add provider", once one is); added, the pick is
/// saved, or the provider removed from the pickers, the plugin staying
/// installed (`PUT /v0/cloud/providers/plugins/{id}`).
final class PluginProviderModelsViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .providerModels }

    private let session: Session
    private var provider: PluginProvider
    private var picked: Set<String>
    private var saving = false
    private let finished: (PluginProvider) -> Void
    private lazy var art = PluginArt(session: session) { [weak self] in self?.reload() }

    /// `finished` gets the provider as the server now has it, and closes the page.
    init(session: Session, provider: PluginProvider, finished: @escaping (PluginProvider) -> Void) {
        self.session = session
        self.provider = provider
        self.picked = Set(provider.modelIds)
        self.finished = finished
        super.init(title: provider.added ? Strings.Providers.manageModels : provider.name)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "plugin-provider-\(provider.id)"
        let title = provider.added ? Strings.Providers.save : Strings.Providers.addProvider
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: title, primaryAction: UIAction(title: title) { [weak self] _ in self?.save(self?.chosen ?? []) })
        navigationItem.rightBarButtonItem?.accessibilityIdentifier = "plugin-provider-save"
        updateSave()
    }

    /// The picked models in the provider's order.
    private var chosen: [String] { provider.models.map(\.id).filter(picked.contains) }

    private func updateSave() {
        // Adding needs a model; saving needs a change. None is Remove's to do.
        let changed = provider.added ? Set(chosen) != Set(provider.modelIds) : true
        navigationItem.rightBarButtonItem?.isEnabled = !saving && !picked.isEmpty && changed
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Text = Strings.Providers
        var head = SettingsRow(id: "plugin-provider-head", title: provider.name, icon: ("plugin", .blue), accessory: .none)
        head.subtitle = provider.pluginName == provider.name ? nil : provider.pluginName
        if let image = art.image(provider.image, points: SettingsLayout.Metrics.tile, scale: traitCollection.displayScale) {
            head.image = image
            head.squareImage = true
        }
        head.footer = Text.pluginNote(provider.pluginName)
        var models = provider.models.map { model in
            SettingsRow(id: "plugin-model-\(model.id)", title: model.name, accessory: .toggle, isOn: picked.contains(model.id), toggled: { [weak self] on in
                guard let self else { return }
                if on { picked.insert(model.id) } else { picked.remove(model.id) }
                updateSave()
            })
        }
        if !models.isEmpty { models[0].header = Text.models }
        var cards = [[head], models]
        if provider.added {
            cards.append([SettingsRow(id: "plugin-provider-remove", title: Text.removeProvider, accessory: .none, destructive: true, action: { [weak self] in self?.confirmRemove() })])
        }
        return cards
    }

    private func confirmRemove() {
        typealias Text = Strings.Providers
        let alert = UIAlertController(title: Text.removeTitle(provider.name), message: Text.removeDetail, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        alert.addAction(UIAlertAction(title: Text.removeProvider, style: .destructive) { [weak self] _ in self?.save([]) })
        present(alert, animated: true)
    }

    private func save(_ modelIds: [String]) {
        guard !saving else { return }
        saving = true
        updateSave()
        let client = session.client
        let id = provider.id
        Task { @MainActor [weak self] in
            do {
                let saved = try await SettingsAnalytics.change(.providerModelsChange, on: .providerModels) {
                    try await client.setPluginProviderModels(id, modelIds: modelIds)
                }
                guard let self else { return }
                provider = saved
                finished(saved)
            } catch {
                guard let self else { return }
                saving = false
                updateSave()
                Alerts.show(Strings.Providers.saveFailed, Strings.Plugins.words(error), on: self)
            }
        }
    }
}
#endif
