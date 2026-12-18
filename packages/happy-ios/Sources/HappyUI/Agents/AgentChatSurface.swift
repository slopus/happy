#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The production agent screen’s chrome and transcript. The account interview has no
/// Session yet, so it supplies its own feed and delegate to these same views.
@MainActor
final class AgentChatSurface {
    let header = ChatHeaderView()
    let list = AgentChatUltraList()
    let top = HeaderScrimView()
    let bottom = HeaderScrimView(edge: .bottom)
    let card = AgentInputCardView(configuration: .init(placeholder: Strings.Composer.inputPlaceholder))

    func installTitle(_ title: String, on item: UINavigationItem) {
        header.titleView.text = title
        header.resize()
        item.titleView = header
    }

    func status(_ state: LinkState, activity: HappyCore.Activity?, loaded: Bool) {
        header.status = Strings.HeaderStatus.text(state, activity: activity, loaded: loaded)
        header.statusSpins = Strings.HeaderStatus.spins(state) || (state == .online && !loaded)
        header.statusShimmers = state == .online && loaded && ChatJumpButton.spins(activity)
    }
}
#endif
