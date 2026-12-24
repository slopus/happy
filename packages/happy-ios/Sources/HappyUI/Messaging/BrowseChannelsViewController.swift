#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// The public channels the person isn't in, by name, each with its topic
/// and how many are in it; a tap joins it and opens it. Read when the page
/// opens; its header's button reads them again.
final class BrowseChannelsViewController: SettingsPageViewController {
    private let session: Session
    private var channels: [MessagingWire.Channel]?
    private var failed = false
    private var joining: String?

    init(session: Session) {
        self.session = session
        super.init(title: Strings.Messaging.browseChannels)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "browse-channels"
        let reload = UIBarButtonItem(image: Glyphs.image("refresh", size: 20), style: .plain, target: self, action: #selector(read))
        reload.accessibilityLabel = L.native_messaging_reload
        navigationItem.rightBarButtonItem = reload
        read()
    }

    @objc private func read() {
        let library = session.engine.messaging
        Task { @MainActor [weak self] in
            do {
                let list = try await library.browse()
                self?.channels = list.filter { $0.archivedAt == nil }.sorted { ($0.name ?? "") < ($1.name ?? "") }
                self?.failed = false
            } catch {
                self?.failed = true
                if self?.channels == nil { self?.channels = [] }
            }
            self?.reload()
        }
    }

    override func makeRows() -> [[SettingsRow]] {
        guard let channels else { return [[SettingsRow(id: "loading", title: Strings.Messaging.loadingChannels, accessory: .none, dimmed: true)]] }
        guard !channels.isEmpty else {
            return [[SettingsRow(id: "empty", title: failed ? Strings.Messaging.browseFailed : Strings.Messaging.browseEmpty, accessory: .none, dimmed: true)]]
        }
        return [channels.map { channel in
            let about = [channel.topic.isEmpty ? nil : channel.topic, Strings.Messaging.memberCount(channel.memberCount)].compactMap { $0 }.joined(separator: " · ")
            return SettingsRow(id: "channel-\(channel.id)", title: channel.name ?? "", icon: ("hash", .gray), value: joining == channel.id ? "…" : Strings.Messaging.join,
                               subtitle: about, subtitleCutsTail: true, action: { [weak self] in self?.join(channel) })
        }]
    }

    private func join(_ channel: MessagingWire.Channel) {
        guard joining == nil else { return }
        joining = channel.id
        reload()
        let library = session.engine.messaging
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let joined = try await library.join(channel.id)
                joining = nil
                MessagingScreens.replace(self, with: ChannelViewController(session: session, channelId: joined.id))
            } catch {
                joining = nil
                reload()
                Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self)
            }
        }
    }
}
#endif
