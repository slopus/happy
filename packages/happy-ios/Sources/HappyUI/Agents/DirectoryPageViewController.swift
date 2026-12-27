#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A page about a Happy Cloud server's people: Members, one member, Teams,
/// one team, Invites. It reads its `TeamDirectory` page while it is shown,
/// again on the server's team, member and invite events, and draws
/// people's faces as their rows wear them elsewhere: their picture over
/// its ThumbHash, else the placeholder their user ID picks.
class DirectoryPageViewController: SettingsPageViewController {
    let session: Session
    let directory: TeamDirectory
    private var events: Task<Void, Never>?
    private var accessWatch: Watch?
    private var visible = false
    private(set) lazy var faces: Faces = {
        let faces = Faces(images: session.images)
        faces.changed = { [weak self] in self?.reload() }
        return faces
    }()

    init(session: Session, page: TeamDirectory.Page, title: String) {
        self.session = session
        directory = TeamDirectory(client: session.client, page: page)
        super.init(title: title)
        directory.changed = { [weak self] in self?.changed() }
    }

    deinit { events?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        accessWatch = session.watchAccess { [weak self] in self?.accessChanged() }
        updateBar()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        visible = true
        session.refreshPermissions()
        directory.appear()
        let store = session.store
        // A cancelled interactive pop can announce another appearance
        // without disappearing first: one subscription, always.
        events?.cancel()
        events = Task { [weak self] in
            for await _ in await store.events(matching: TeamDirectory.refreshEvents) {
                guard !Task.isCancelled, let self, visible else { return }
                directory.refresh()
            }
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        visible = false
        events?.cancel(); events = nil
        directory.disappear()
    }

    /// What was read, or what the reader may do, changed.
    func changed() {
        reload()
        updateBar()
    }

    /// What the reader may do changed (their permissions were read).
    func accessChanged() {
        directory.retry()
        changed()
    }

    /// The page's bar buttons, as what it shows and allows says.
    func updateBar() {}

    // MARK: What the reader may do

    var isOwner: Bool { session.permissions?.owner == true }
    /// Invites and taking people off the server.
    var managesMembers: Bool { session.gate.allows(.membersManage) }
    /// Making, renaming and deleting teams, and who is in them.
    var managesTeams: Bool { session.gate.allows(.teamsManage) }
    /// Whether the reader may put someone in `team` or take them out: it
    /// gives nothing they don't hold.
    func mayGive(_ team: Team, among teams: [Team]) -> Bool { session.permissions?.mayGive(team.id, in: teams) == true }
    /// The reader's user ID.
    var me: String? { session.home.userId ?? session.context?.account.agentConnections.userId(for: session.accountID) }

    // MARK: Pieces

    /// Loading, or why nothing (or something old) is shown: one card, a
    /// tap on a failed read reading again. Nil once read and current.
    func statusCard(loading: String, failed: String, notAllowed: String, missing: String = Strings.Teams.missing) -> [SettingsRow]? {
        guard let failure = directory.failure else {
            guard !directory.loaded else { return nil }
            var row = SettingsRow(id: "directory-status", title: loading, accessory: .none)
            row.valueView = Self.spinner()
            row.dimmed = true
            return [row]
        }
        let message = switch failure {
        case .forbidden: notAllowed
        case .missing: missing
        case .signedOut: Strings.ServerSignIn.needsSignIn
        case .unavailable: failed
        }
        var row = SettingsRow(id: "directory-status", title: message, accessory: .none)
        if failure == .unavailable {
            row.action = { [weak self] in self?.directory.refresh() }
            if directory.loaded { row.subtitle = Strings.Members.stale; row.subtitleLines = 0 }
        }
        return [row]
    }

    /// A row for someone: their face, their name ("(you)" for the reader).
    func personRow(id: String, userId: String?, seed: String, name: String?, me isMe: Bool = false) -> SettingsRow {
        // A shared bot or an automaton wears its own face (`GET /v0/members`).
        Self.personRow(id: id, userId: userId, seed: seed, name: name, me: isMe, users: directory.users, faces: faces,
                       mark: (userId.flatMap { directory.faces[$0] }) ?? directory.faces[seed])
    }

    static func personRow(id: String, userId: String?, seed: String, name: String?, me isMe: Bool, users: [String: TeamUser], faces: Faces, mark: Row.Mark? = nil) -> SettingsRow {
        let user = userId.flatMap { users[$0] }
        let shown = [user?.name, name].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty } ?? Strings.Members.noName
        var row = SettingsRow(id: id, title: isMe ? Strings.Members.yourself(shown) : shown, accessory: .none)
        row.avatar = true
        row.image = mark.flatMap { faces.face($0, seed: userId ?? seed) } ?? faces.face(userId: userId, seed: userId ?? seed, thumbhash: user?.photo?.thumbhash)
        return row
    }

    /// Their profile, where the server has one for them.
    func openProfile(userId: String, name: String?) {
        let user = directory.users[userId] ?? TeamUser(id: userId, name: name ?? "")
        navigationController?.pushViewController(UserProfileViewController(session: session, user: user), animated: true)
    }

    /// Whether the page is on screen: what a write answers after the
    /// reader left is said nowhere, and nothing is pushed or popped.
    var onScreen: Bool { viewIfLoaded?.window != nil }

    /// A refusal, said where the page is still on screen.
    func refused(_ title: String, _ error: any Error, missing: String = Strings.Members.gone) {
        guard onScreen else { return }
        Alerts.show(title, Self.words(error, missing: missing), on: self)
    }

    /// Off the stack, what was before it showing, as when what it shows
    /// was deleted; nothing where the reader already left it.
    func leave() {
        guard let navigation = navigationController, let index = navigation.viewControllers.firstIndex(of: self), index > 0 else { return }
        navigation.popToViewController(navigation.viewControllers[index - 1], animated: true)
    }

    /// An action sheet pointing at row `id`, as on iPad it must.
    func present(sheet: UIAlertController, at id: String) {
        sheet.popoverPresentationController?.sourceView = scroll
        sheet.popoverPresentationController?.sourceRect = titleFrame(id) ?? CGRect(x: scroll.bounds.midX, y: scroll.bounds.midY, width: 0, height: 0)
        present(sheet, animated: true)
    }

    static func spinner() -> UIView {
        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.startAnimating()
        return spinner
    }

    static func checkmark() -> UIView {
        let glyph = UIImageView(image: Glyphs.image("checkmark", size: 20))
        glyph.tintColor = UIColor(Palette.settingsPrimary)
        glyph.sizeToFit()
        return glyph
    }

    /// The server's words for a refusal, or ours where it gave none.
    static func words(_ error: any Error, missing: String = Strings.Members.gone) -> String {
        switch error {
        case TeamChangeRefusal.changed: return Strings.Members.changed
        case TeamChangeRefusal.builtIn: return Strings.Teams.builtInNote
        case TeamChangeRefusal.lastOwner: return Strings.Members.lastOwner
        case TeamChangeRefusal.notAllowed(let message): return message ?? Strings.Members.notAllowedChange
        case TeamChangeRefusal.refused(let message?): return message
        case TeamChangeRefusal.notFound: return missing
        case TeamInviteRefusal.emailNotConfigured: return Strings.Invites.noEmail
        case TeamInviteRefusal.refused(let message?): return message
        case TeamInviteRefusal.unsupported: return Strings.CloudOnboarding.invitesOnWeb
        default: return ComputeViewController.words(error)
        }
    }

    /// A team's mark: its colour's tile.
    static func teamIcon(_ team: Team) -> (glyph: String, tile: SettingsRow.Tile) {
        ("people-outline", CloudMetadataViewController.tile(team.color))
    }

    /// `row` wearing `team`'s own picture, over its glyph until it is read.
    static func wearing(_ team: Team?, _ row: SettingsRow, faces: Faces) -> SettingsRow {
        guard let team, let mark = team.mark else { return row }
        var row = row
        row.image = faces.picture(mark)
        row.squareImage = row.image != nil
        return row
    }
}
/// People's faces on a page, as their rows wear them elsewhere: their
/// picture over its ThumbHash, else the placeholder their user ID picks.
/// Each is read once; `changed` is called as each arrives.
@MainActor
final class Faces {
    private let images: Images
    private var pictures: [String: UIImage] = [:]
    private var asked: Set<String> = []
    var changed: (() -> Void)?

    init(images: Images) { self.images = images }

    /// Someone's face, `seed` picking their placeholder: what is at hand
    /// now, and their picture once it is read.
    func face(userId: String?, seed: String, thumbhash: String?) -> UIImage? {
        let key = "\(userId ?? seed)#\(thumbhash ?? "")"
        if let picture = pictures[key] { return picture }
        let side = SettingsLayout.Metrics.tile
        if asked.insert(key).inserted {
            let images = images
            Task { [weak self] in
                var picture: UIImage?
                if let userId, let thumbhash {
                    picture = await images.picture(TeamUser.photoPath(userId), thumbhash: thumbhash, pixels: Int(side * 3))
                }
                if picture == nil { picture = await AvatarPlaceholderImages.image(seed: seed, side: side) }
                guard let self, let picture else { return }
                pictures[key] = picture
                changed?()
            }
        }
        return ThumbHashImages.image(thumbhash) ?? AvatarPlaceholderImages.cached(seed: seed, side: side)
    }

    /// A picture alone (a team's): nil until it is read, never a placeholder.
    func picture(_ mark: Row.Mark) -> UIImage? {
        guard case .image(let path, let thumbhash) = mark else { return nil }
        let drawn = face(mark, seed: path)
        return pictures["\(path)#\(thumbhash ?? "")"] == nil ? nil : drawn
    }

    /// A shared bot's or automaton's face (`Row.Mark`): an icon, art or
    /// emoji on its tile, a picture over its ThumbHash, else its
    /// placeholder. Nil for a mark it doesn't draw.
    func face(_ mark: Row.Mark, seed: String) -> UIImage? {
        let side = SettingsLayout.Metrics.tile
        switch mark {
        case .icon(let path, let face):
            let dark = UITraitCollection.current.userInterfaceStyle == .dark
            let key = "\(path)#\(face.color ?? "")#\(face.emoji ?? "")#\(dark)"
            if let picture = pictures[key] { return picture }
            if let emoji = face.emoji {
                let drawn = ProfilePictures.faced(face, glyph: EmojiFace.image(emoji, points: side, scale: 3), side: side)
                pictures[key] = drawn
                return drawn
            }
            if asked.insert(key).inserted {
                let images = images, pixels = Int(side * 3)
                let asked = EntityIcon.themed(EntityIcon.sized(path, pixels: pixels), dark: dark && face.themed)
                Task { [weak self] in
                    let glyph = await images.picture(asked, thumbhash: nil, pixels: pixels)
                    guard let self, let glyph, let drawn = ProfilePictures.faced(face, glyph: glyph, side: side) else { return }
                    pictures[key] = drawn
                    changed?()
                }
            }
            return ProfilePictures.faced(face, glyph: nil, side: side)
        case .image(let path, let thumbhash):
            let key = "\(path)#\(thumbhash ?? "")"
            if let picture = pictures[key] { return picture }
            if asked.insert(key).inserted {
                let images = images
                Task { [weak self] in
                    let picture = await images.picture(path, thumbhash: thumbhash, pixels: Int(side * 3))
                    guard let self, let picture else { return }
                    pictures[key] = picture
                    changed?()
                }
            }
            return ThumbHashImages.image(thumbhash) ?? AvatarPlaceholderImages.cached(seed: seed, side: side)
        case .placeholder(let placeholderSeed):
            return face(userId: nil, seed: placeholderSeed, thumbhash: nil)
        default:
            return nil
        }
    }
}
#endif
