#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Adding one provider to `destination` (ONBOARDING-API §2–5). A key or a
/// setup token is typed into a secure field, sent once, and kept nowhere
/// here; a sign-in is the server's, and the phone only shows its code and
/// page and follows it to the end.
@MainActor
struct ProviderFlows {
    let client: AgentClient
    let destination: CloudProvider.Destination
    weak var host: UIViewController?
    let unavailable: (CloudSignIn.CLI) -> Void
    /// The list, read again once something was added.
    let added: () -> Void

    init(client: AgentClient, destination: CloudProvider.Destination, host: UIViewController, unavailable: @escaping (CloudSignIn.CLI) -> Void = { _ in }, added: @escaping () -> Void) {
        self.client = client; self.destination = destination; self.host = host; self.added = added
        self.unavailable = unavailable
    }

    /// An API key for `vendor` (`openai`, `anthropic`, `grok`,
    /// `gemini`), sent as that vendor's. Where `keyPage` has one, the prompt
    /// opens the vendor's page to make a key, and is there on the way back.
    func addKey(vendor: String) {
        let name = CloudVendor.name(vendor)
        let page = Strings.Providers.keyPage(vendor).map { page in
            UIAlertAction(title: page.title, style: .default) { _ in
                UIApplication.shared.open(page.url)
                addKey(vendor: vendor)
            }
        }
        ask(title: Strings.Providers.addAPIKey, message: name, placeholder: Strings.Providers.apiKey, other: page) { secret in
            store(vendor: vendor, kind: "api_key", secret: secret, done: Strings.Providers.keyAdded) { addKey(vendor: vendor) }
        }
    }

    /// The team's own provider: an endpoint speaking OpenAI's Responses
    /// API, the key, and its models, on a form pushed over `host`. Once the
    /// address and key are in, the endpoint's own list is read (as an edit
    /// ends, or on Load models) to pick from; typing a name stays the way
    /// in, and a name is sent exactly as it reads.
    func addCustom() {
        host?.navigationController?.pushViewController(Self.customForm(client: client, added: added), animated: true)
    }

    static func customForm(client: AgentClient, added: @escaping () -> Void) -> FieldsFormViewController {
        typealias Text = Strings.Providers
        /// The windows the last list said, by model, sent with a pick.
        final class Listed { var windows: [String: Int] = [:] }
        let listed = Listed()
        let choices = FieldsFormViewController.Choices(
            key: "model", header: Text.customModels, load: Text.loadModels, loading: Text.loadingModels, footer: Text.customModelsFooter,
            needs: ["baseUrl", "apiKey"], readsOnEnd: ["baseUrl", "apiKey"]
        ) { values in
            do {
                switch try await client.endpointModels(baseUrl: values["baseUrl"], apiKey: values["apiKey"]) {
                case .models(let models) where models.isEmpty:
                    return .refused(Text.noModels)
                case .models(let models):
                    listed.windows = Dictionary(models.compactMap { model in model.contextWindow.map { (model.id, $0) } }, uniquingKeysWith: { first, _ in first })
                    return .choices(models.map { ($0.id, $0.contextWindow.map(Text.contextWindow)) })
                case .refused(_, let message):
                    return .refused(message)
                }
            } catch {
                return .refused(words(error))
            }
        }
        return FieldsFormViewController(title: Text.custom, fields: [
            .init(key: "name", label: Text.customName, placeholder: Text.customNamePlaceholder),
            .init(key: "baseUrl", label: Text.customBaseUrl, help: Text.customBaseUrlHelp, keyboard: .URL, placeholder: "https://api.example.com/v1"),
            .init(key: "apiKey", label: Text.apiKey, secret: true),
            .init(key: "model", label: Text.customModel, placeholder: Text.customModelPlaceholder),
        ], footer: Text.customFooter, choices: choices, action: Text.addAction, failure: Text.customFailed, words: Self.words) { values in
            // What was typed, then each pick, one a line.
            let models = (values["model"] ?? "").split(separator: "\n").map { EndpointModel(id: String($0), contextWindow: listed.windows[String($0)]) }
            try await client.putCustomProvider(CustomProvider(name: values["name"] ?? "", baseUrl: values["baseUrl"] ?? "", models: models, apiKey: values["apiKey"] ?? ""))
            added()
        }
    }

    /// Claude's setup token, from `claude setup-token`.
    func addSetupToken(then finished: @escaping () -> Void = {}) {
        ask(title: Strings.Providers.setupToken, message: Strings.Providers.setupTokenHint, placeholder: Strings.Providers.setupToken) { secret in
            store(vendor: "claude-code", kind: "oauth_token", secret: secret.filter { !$0.isWhitespace }, done: Strings.Providers.claudeConnected) { addSetupToken(then: finished) }
            finished()
        }
    }

    private func ask(title: String, message: String, placeholder: String, other: UIAlertAction? = nil, then: @escaping (String) -> Void) {
        guard let host else { return }
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addTextField { field in
            field.placeholder = placeholder
            field.isSecureTextEntry = true
            field.autocapitalizationType = .none
            field.autocorrectionType = .no
            field.spellCheckingType = .no
            field.textContentType = .password
            field.accessibilityIdentifier = "provider-secret"
        }
        alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
        alert.addAction(UIAlertAction(title: Strings.Providers.connect, style: .default) { [weak alert] _ in
            let secret = (alert?.textFields?.first?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !secret.isEmpty else { return }
            then(secret)
        })
        if let other { alert.addAction(other) }
        host.present(alert, animated: true)
    }

    private func store(vendor: String, kind: String, secret: String, done: String, again: @escaping () -> Void) {
        guard let host else { return }
        let checking = UIAlertController(title: Strings.Providers.checking, message: nil, preferredStyle: .alert)
        host.present(checking, animated: true)
        let container = destination.container(vendor: vendor)
        Task { @MainActor in
            let result: Result<Void, any Error>
            do { try await client.addCloudCredential(container: container, vendor: vendor, kind: kind, secret: secret); result = .success(()) }
            catch { result = .failure(error) }
            checking.dismiss(animated: true) {
                switch result {
                case .success:
                    added()
                    Alerts.show(done, nil, on: host)
                case .failure(let error):
                    let alert = UIAlertController(title: Strings.Providers.couldNotAddKey, message: Self.words(error), preferredStyle: .alert)
                    alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
                    alert.addAction(UIAlertAction(title: Strings.Providers.tryAgain, style: .default) { _ in again() })
                    host.present(alert, animated: true)
                }
            }
        }
    }

    static func words(_ error: any Error) -> String {
        switch error {
        case let refusal as CloudCredentialRefusal: refusal.message
        case AgentClientError.status(_, _, let message?): message
        default: error.localizedDescription
        }
    }
}

/// The pieces a sign-in screen is made of: a column of text and
/// buttons, read top to bottom.
@MainActor
class ProviderSignInViewController: UIViewController {
    let flows: ProviderFlows
    let stack = UIStackView()

    init(flows: ProviderFlows, title: String) {
        self.flows = flows
        super.init(nibName: nil, bundle: nil)
        self.title = title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.settingsGround)
        navigationItem.largeTitleDisplayMode = .never
        stack.axis = .vertical
        stack.spacing = 18
        stack.alignment = .fill
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 32),
            stack.leadingAnchor.constraint(equalTo: view.readableContentGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.readableContentGuide.trailingAnchor),
        ])
    }

    func label(_ text: String, style: UIFont.TextStyle = .body, mono: Bool = false) -> UILabel {
        let label = UILabel()
        label.text = text
        label.numberOfLines = 0
        label.textAlignment = .center
        label.adjustsFontForContentSizeCategory = true
        label.font = mono ? .monospacedSystemFont(ofSize: 34, weight: .semibold) : .preferredFont(forTextStyle: style)
        return label
    }

    func button(_ title: String, prominent: Bool = false, id: String, action: @escaping () -> Void) -> UIButton {
        let button = UIButton(configuration: prominent ? .prominentGlass() : .glass())
        button.configuration?.title = title
        button.accessibilityIdentifier = id
        button.addAction(UIAction { _ in action() }, for: .touchUpInside)
        return button
    }
}

/// Claude's setup token from `claude setup-token` (§3), its only way in:
/// no browser sign-in, whatever the server offers.
final class ClaudeSignInViewController: ProviderSignInViewController {
    init(flows: ProviderFlows) {
        super.init(flows: flows, title: Strings.Providers.claudeSetupToken)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "provider-claude"
        let token = button(Strings.Providers.addSetupToken, prominent: true, id: "provider-claude-token") { [weak self] in
            self?.flows.addSetupToken()
        }
        stack.addArrangedSubview(label(Strings.Providers.setupTokenHint))
        stack.addArrangedSubview(token)
    }
}
#endif
