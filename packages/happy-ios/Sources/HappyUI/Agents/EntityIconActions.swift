#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Edit name and icon… for a task, a Space, a channel, a bot or a folder: one item
/// in its menu, opening one picker for its name, a picture of its own and,
/// where the server has icons for it, its icons and colours; Remove is in
/// the picker. A folder's change shows at once and goes out behind the
/// sidebar's others, whatever the server says or knows of it yet
/// (`SidebarArrangementStore`). The rest is not drawn changed before the server answers: a
/// channel's answer goes to the messaging list at once, a task's comes
/// back as `task.updated`, a bot's as its bot changed, and a Space's screen
/// reads its list again (`changed`). A refusal is said in an alert naming
/// what it was for, with the server's own reason.
@MainActor
final class EntityIconActions {
    typealias Subject = EntityIconPickerViewController.Subject

    private let session: Session
    private weak var controller: UIViewController?
    private var picking: Subject?
    /// The photo picker of the upload under way: a bot's picture is a
    /// person's size, the rest's up to `ProfilePhotoPicker.entityMaxSide`.
    private var picker: ProfilePhotoPicker?
    /// The server's icons and palette, read once the picker first opens.
    private var catalog: EntityIconCatalog?
    /// The server took a change to `target`'s icon.
    var changed: ((EntityIconTarget) -> Void)?

    init(session: Session, controller: UIViewController) {
        self.session = session
        self.controller = controller
    }

    /// Whether the session's server keeps icons of their own, as the
    /// health of its latest bootstrap says (kept offline too): read when a
    /// menu is built, never once per screen, so a bootstrap that lands
    /// late, or a reconnect to an updated server, offers it.
    static func offered(_ session: Session) -> Bool {
        session.snapshot.references.servesEntityAvatars
    }

    /// Whether the server has icons for a task's, Space's or channel's
    /// picker (`capabilities.entityIcons`).
    static func icons(_ session: Session) -> Bool {
        session.snapshot.references.servesEntityIcons
    }

    /// Whether bots wear icons and a Space is renamed
    /// (`capabilities.entityPictures`).
    static func pictures(_ session: Session) -> Bool {
        session.snapshot.references.servesEntityPictures
    }

    /// Whether the server has colour art and emoji for a picker with icons
    /// (`capabilities.entityArt`, `.entityEmoji`).
    static func art(_ session: Session) -> Bool {
        session.snapshot.references.servesEntityArt
    }

    static func emoji(_ session: Session) -> Bool {
        session.snapshot.references.servesEntityEmoji
    }

    /// Whether automata, artifacts, repositories and the server take
    /// icons, art and emoji too (`capabilities.entityAvatarsEverywhere`).
    static func everywhere(_ session: Session) -> Bool {
        session.snapshot.references.servesEntityAvatarsEverywhere
    }

    /// The server's word where it gives one (`capabilities.entityCanEdit`),
    /// missing being no; `fallback`, the app's own guess, from an older server.
    static func may(_ session: Session, _ flag: Bool?, else fallback: Bool) -> Bool {
        session.snapshot.references.servesEntityCanEdit ? flag == true : fallback
    }

    /// Whether Edit opens: it may change the picture or the name.
    static func opens(_ subject: Subject) -> Bool { subject.editable || subject.renamable }

    /// A held row's one item, the same for every kind: Edit, greyed where
    /// the person may change neither its picture nor its name.
    func menuItems(_ subject: Subject) -> [MenuItem] {
        let opens = Self.opens(subject)
        return [MenuItem(title: Strings.EntityIcons.edit, icon: "create-outline", disabled: !opens) { [weak self] in
            guard opens else { return }
            self?.choose(subject)
        }]
    }

    /// The same, for a native menu.
    func menuActions(_ subject: Subject) -> [UIMenuElement] {
        menuItems(subject).map { item in
            UIAction(title: item.title, image: Glyphs.image(item.icon, size: 20), identifier: .init("entity-edit"),
                     attributes: item.disabled ? .disabled : []) { _ in item.run() }
        }
    }

    /// The picker's faces for a kind the server gives every avatar
    /// (`entityAvatarsEverywhere`): `subject` with its icons, art and emoji
    /// where the server has them.
    static func everywhere(_ subject: Subject, session: Session) -> Subject {
        var subject = subject
        subject.icons = icons(session)
        subject.art = art(session)
        subject.emoji = emoji(session)
        return subject
    }

    /// An artifact's Edit: its name, renamed as any rename is, and its
    /// picture, icon, art or emoji, read as the list has it now.
    func editArtifact(_ id: String, name: String? = nil, mark: Row.Mark? = nil, tint: (ink: ColorToken, fill: ColorToken)? = nil,
                      renamed: ((String) -> Void)? = nil) async {
        let artifact = await session.engine.artifacts.current.items.first { $0.id == id }
        let look = artifact.map(ArtifactListItems.tile)
        let worn: Row.Mark? = artifact?.faceMark ?? artifact.flatMap { artifact in artifact.imagePath.map { .image(path: $0, thumbhash: artifact.imageThumbhash) } }
            ?? mark ?? .glyph("doc")
        let intents = session.engine.intents
        // Its picture where the server keeps artifacts' (an older one's a
        // picture alone, `artifactImages`); its icons, art and emoji where
        // it gives every kind an avatar.
        let everywhere = Self.everywhere(session)
        let pictures = everywhere ? true : await ArtifactActions.iconsOffered(session)
        var subject = Self.everywhere(Subject(target: .artifact(id), name: artifact?.title ?? name ?? "",
                                              renamable: Self.may(session, artifact?.canEdit, else: session.gate.allows(.contentWrite)), mark: worn,
                                              markTint: tint ?? look.map { (ink: $0.ink, fill: $0.fill) }, pick: artifact?.pick,
                                              removable: artifact?.face != nil || artifact?.imagePath != nil,
                                              editable: pictures && Self.may(session, artifact?.canEdit, else: session.gate.allows(.contentWrite)),
                                              rename: { title in
                                                  await MainActor.run { renamed?(title) }
                                                  _ = try await intents.enqueue(.rename, target: id, value: .object(["title": .string(title), "kind": .string("artifact")]))
                                              }), session: session)
        if !everywhere { (subject.icons, subject.art, subject.emoji) = (false, false, false) }
        choose(subject)
    }

    /// Whether a Space's menus have Edit: its server keeps its icon.
    static func offersSpace(_ space: SpaceApp, session: Session) -> Bool {
        (space.sharing != nil || space.canEdit != nil) && offered(session)
    }

    /// A Space's Edit, the same wherever it is offered: its name, renamed
    /// over the version it was read at, and its icon.
    static func spaceSubject(_ space: SpaceApp, session: Session) -> Subject {
        let may = may(session, space.canEdit, else: space.sharing != nil)
        // What it wears now: its own face, else the Spaces glyph on its tile.
        return Subject(target: .space(space.id), name: space.title, renamable: may && pictures(session),
                       mark: space.icon ?? .glyph("layers"), markTint: (Palette.tileIndigo, Palette.tileIndigoFill),
                       pick: space.avatar?.pick, removable: space.icon != nil,
                       customColor: space.avatar?.isCustomIcon == true ? space.avatar?.iconColor : nil,
                       icons: icons(session), version: space.version, art: art(session), emoji: emoji(session), editable: may)
    }

    /// A Space's Edit from its row, which knows only its name: the Space is
    /// read first, for its version, its icon and whether the person may.
    func editSpace(_ id: String) async {
        do {
            let subject = Self.spaceSubject(try await session.client.spaceApp(id), session: session)
            guard Self.opens(subject) else {
                if let controller { Alerts.show(Strings.EntityIcons.renameFailed(subject.name), Strings.Members.notAllowedChange, on: controller) }
                return
            }
            choose(subject)
        } catch {
            if let controller { Alerts.show(Strings.EntityIcons.failed(""), Store.describe(error), on: controller) }
        }
    }

    /// What a row's Edit opens: a task's (not a draft's or a subtask's), a
    /// channel's, a bot's (the Chief of Staff's too) and, where the server
    /// gives every kind an avatar (`entityAvatarsEverywhere`), a shared
    /// automaton's. Its name where the person may rename it, its picture
    /// where they may change it and the server keeps one; nil for a row
    /// with no Edit. The picker is the one place any of them is renamed.
    static func subject(_ row: Row, session: Session) -> Subject? {
        guard let id = row.targetId else { return nil }
        if row.targetKind == SidebarArrangementRows.folderKind { return folderSubject(row, session: session) }
        if row.targetKind == "bot" {
            // A bot's picture or icon is its own: Remove Icon takes it away.
            let worn = switch row.mark { case .image, .icon: true; default: false }
            let pictures = Self.pictures(session)
            // Its picture and its name apart, where the server says; else either from its own flags.
            let guess = row.editable || row.canRename
            return Subject(target: .bot(id), name: row.label, renamable: may(session, row.canRename, else: guess), mark: row.mark, markTint: MarkTint.of(row),
                           pick: pictures ? row.avatarPick : nil, removable: worn,
                           customColor: pictures ? row.customIconColor : nil,
                           icons: pictures && icons(session), art: pictures && art(session), emoji: pictures && emoji(session),
                           editable: may(session, row.canEdit, else: guess), restores: row.isHappy)
        }
        // Its picture where the server keeps one; its name either way.
        let pictures = offered(session)
        let faces = (icons: pictures && icons(session), art: pictures && art(session), emoji: pictures && emoji(session))
        if row.targetKind == "task", row.kind == .space, row.depth == 0, !row.isDraft || row.about != nil {
            let may = may(session, row.canEdit, else: session.gate.allows(.contentWrite))
            return Subject(target: .task(id), name: row.label == Strings.untitled || row.about != nil && row.isPlaceholder ? "" : row.label, renamable: may, mark: row.mark, markTint: MarkTint.of(row),
                           pick: row.avatarPick, removable: row.ownIcon, customColor: row.customIconColor,
                           icons: faces.icons, art: faces.art, emoji: faces.emoji, editable: may && pictures)
        }
        if row.isChannel {
            let owner: Bool = switch session.gate {
            case .open: true
            case .cloud(let permissions): permissions?.owner == true
            }
            let may = may(session, row.canEdit, else: owner || row.channelAdmin)
            return Subject(target: .channel(id), name: row.label, renamable: may, mark: row.mark, markTint: MarkTint.of(row),
                           pick: row.avatarPick, removable: row.ownIcon, customColor: row.customIconColor,
                           icons: faces.icons, art: faces.art, emoji: faces.emoji, editable: may && pictures)
        }
        if let projectId = ServerProject.opened(row) {
            guard let project = session.home.serverProjects?.first(where: { $0.id == projectId }) else { return nil }
            return projectSubject(project, session: session)
        }
        guard everywhere(session), row.targetKind == "automaton" else { return nil }
        if let automaton = session.home.automataListed?.first(where: { $0.id == id }) {
            var subject = automatonSubject(automaton, session: session)
            subject.markTint = MarkTint.of(row)
            return subject
        }
        return Subject(target: .automaton(id), name: row.label, renamable: may(session, row.canRename ? true : nil, else: false), mark: row.mark,
                       markTint: MarkTint.of(row), pick: row.avatarPick, removable: row.ownIcon, icons: icons(session), art: art(session), emoji: emoji(session),
                       editable: may(session, row.canEdit, else: session.gate.allows(.contentWrite)))
    }

    /// A server project's Edit (`ServerProject`): its name (`PATCH
    /// /v0/projects/:id`) and its picture, icon, art or emoji, its owner's
    /// alone; nil for anyone else, who sees no Edit.
    static func projectSubject(_ project: ServerProject, session: Session) -> Subject? {
        guard project.owned(by: session.home.userId) else { return nil }
        let client = session.client, engine = session.engine
        var subject = Subject(target: .project(project.id), name: project.name, renamable: true, mark: project.mark, pick: project.avatar?.pick,
                              removable: project.avatar?.isOwn == true, customColor: project.avatar?.isCustomIcon == true ? project.avatar?.iconColor : nil,
                              rename: { name in
                                  try await client.renameServerProject(project.id, name: name)
                                  await engine.refreshServerProjects()
                              })
        subject.icons = icons(session)
        subject.art = art(session)
        subject.emoji = emoji(session)
        return subject
    }

    /// A sidebar folder's Edit: its name, renamed as the sidebar's other
    /// changes are, and its picture, for anyone who has it; nil where the
    /// server keeps no folder's picture. One the server has not named yet
    /// takes both, sent once it has.
    static func folderSubject(_ row: Row, session: Session) -> Subject? {
        guard session.home.serves(SidebarArrangementStore.folderAvatarsCapability),
              let id = row.targetId, let folder = session.home.arrangement?.folders.first(where: { $0.id == id }) else { return nil }
        let store = session.engine.arrangement
        return everywhere(Subject(target: .sidebarFolder(id), name: folder.name, renamable: true, mark: row.mark, markTint: MarkTint.of(row),
                                  pick: folder.avatar?.pick, removable: folder.avatar?.isOwn == true,
                                  customColor: folder.avatar?.isCustomIcon == true ? folder.avatar?.iconColor : nil,
                                  rename: { name in await store.folderRename(id, name: name) }), session: session)
    }

    /// A server project's Edit, from its screen.
    func editProject(_ project: ServerProject) {
        guard let subject = Self.projectSubject(project, session: session) else { return }
        choose(subject)
    }

    /// An automaton's Edit: its picture, icon, art or emoji, and its name
    /// where it may be renamed (`canRename`).
    func editAutomaton(_ automaton: Automaton) {
        choose(Self.automatonSubject(automaton, session: session))
    }

    static func automatonSubject(_ automaton: Automaton, session: Session) -> Subject {
        everywhere(Subject(target: .automaton(automaton.id), name: automaton.name, renamable: automaton.canRename == true, mark: automaton.mark, pick: automaton.pick,
                           removable: automaton.avatarPath != nil, editable: may(session, automaton.canEdit, else: session.gate.allows(.contentWrite))), session: session)
    }

    /// The picker: its icons and colours where the subject takes them
    /// (`Subject.icons`), else its name, Upload image and Remove alone.
    func choose(_ subject: Subject) {
        guard let controller, controller.presentedViewController == nil else { return }
        weak var sheet: UIViewController?
        let picker = EntityIconPickerViewController(subject, images: session.images,
            catalog: { [weak self] in subject.editable && (subject.icons || subject.art || subject.emoji) ? await self?.readCatalog() : nil },
            commit: { [weak self] change in
                guard let self, let host = sheet else { return false }
                return await commit(subject, change, on: host)
            },
            upload: { [weak self] in
                guard let self, let controller = self.controller else { return }
                picking = subject
                let side = if case .bot = subject.target { ProfilePhotoCrop.maxSide } else { ProfilePhotoPicker.entityMaxSide }
                let photos = ProfilePhotoPicker(maxSide: side) { [weak self] in self?.picked($0) }
                self.picker = photos
                photos.present(from: controller)
            },
            remove: { [weak self] in
                guard let self, let host = sheet else { return false }
                return await apply(subject, jpeg: nil, on: host)
            })
        let navigation = UINavigationController(rootViewController: picker)
        navigation.modalPresentationStyle = .pageSheet
        if let presentation = navigation.sheetPresentationController {
            presentation.detents = [.medium(), .large()]
            presentation.prefersGrabberVisible = true
            presentation.prefersScrollingExpandsWhenScrolledToEdge = true
        }
        sheet = navigation
        controller.present(navigation, animated: true)
    }

    private func readCatalog() async -> EntityIconCatalog? {
        if let catalog { return catalog }
        catalog = try? await session.client.entityIconCatalog()
        return catalog
    }

    private func picked(_ image: UIImage) {
        guard let subject = picking else { return }
        picking = nil
        Task { [weak self] in
            guard let jpeg = await ProfilePhotoPicker.jpeg(image), let self, let controller else { return }
            await apply(subject, jpeg: jpeg, on: controller)
        }
    }

    /// The picker's Done: the name first, then the icon; whether both were
    /// taken. A refusal is said over the sheet, which stays.
    private func commit(_ subject: Subject, _ change: EntityIconPickerViewController.Change, on host: UIViewController) async -> Bool {
        if let name = change.name {
            do {
                if let rename = subject.rename { try await rename(name) } else {
                switch subject.target {
                case .task(let id):
                    guard await session.engine.rename(kind: "task", id: id, title: name) != nil else { throw AgentClientError.invalidResponse }
                case .channel(let id):
                    let channel = MessagingRules.finishedName(name)
                    if !channel.isEmpty { _ = try await session.engine.messaging.update(id, .init(name: channel)) }
                case .bot(let id):
                    try await saveBot(id) { $0.name = name }
                case .space(let id):
                    guard let version = subject.version else { break }
                    try await session.client.renameSpace(id, version: version, title: name)
                    await session.engine.recheckOpenedSpace(id)
                    changed?(subject.target)
                case .automaton(let id):
                    try await session.client.renameAutomaton(id, name: name)
                    changed?(subject.target)
                case .artifact(let id):
                    _ = try await session.engine.intents.enqueue(.rename, target: id, value: .object(["title": .string(name), "kind": .string("artifact")]))
                case .repository, .server, .project, .team, .sidebarFolder:
                    break
                }
                }
            } catch {
                Alerts.show(Strings.EntityIcons.renameFailed(Self.shown(subject)), Store.describe(error), on: host)
                return false
            }
        }
        if let pick = change.pick { return await apply(subject, pick: pick, on: host) }
        if let color = change.retint { return await apply(subject, retint: color, on: host) }
        return true
    }

    /// Sets `jpeg` (nil takes the icon away), or an icon, art or emoji
    /// (`pick`), and hands the server's answer on; whether it took it.
    @discardableResult
    private func apply(_ subject: Subject, jpeg: Data? = nil, pick: EntityPick? = nil, retint: String? = nil, on host: UIViewController) async -> Bool {
        if case .bot(let id) = subject.target {
            do {
                if pick != nil || retint != nil {
                    try await setBotIcon(id, pick: pick, retint: retint)
                } else {
                    try await saveBot(id) { edit in
                        if let jpeg { edit.photo = jpeg } else { edit.removesPhoto = true }
                    }
                }
                changed?(subject.target)
                return true
            } catch {
                Alerts.show(Strings.EntityIcons.failed(Self.shown(subject)), Store.describe(error), on: host)
                return false
            }
        }
        if case .sidebarFolder(let id) = subject.target {
            // Shown at once; a refusal puts it back and is said over home.
            let store = session.engine.arrangement
            if let pick {
                let dark: String? = if case .icon(let icon) = pick { catalog?.darkColor(icon.color) } else { nil }
                await store.folderPick(id, pick, darkColor: dark)
            } else if let retint {
                await store.folderRetint(id, color: retint, darkColor: catalog?.darkColor(retint))
            } else {
                await store.folderPhoto(id, jpeg: jpeg)
            }
            changed?(subject.target)
            return true
        }
        do {
            let answer = if let pick { try await session.client.setEntityPick(subject.target, pick) }
                         else if let retint { try await session.client.retintEntityIcon(subject.target, color: retint) }
                         else { try await session.client.setEntityIcon(subject.target, jpeg: jpeg) }
            if case .channel = subject.target, let value = answer["channel"],
               let channel = try? JSONDecoder().decode(MessagingWire.Channel.self, from: JSONEncoder().encode(value)) {
                await session.engine.messaging.changed(channel)
            }
            // A project's list is read again, before its `projects.changed`.
            if case .project = subject.target { await session.engine.refreshServerProjects() }
            // An artifact's answer goes to the list at once, before its event.
            if case .artifact = subject.target, let value = answer["artifact"], let artifact = ArtifactSummary(json: value) {
                await session.engine.artifacts.add(artifact)
            }
            // An open Space's row wears it, without waiting for its event.
            if case .space(let id) = subject.target { await session.engine.recheckOpenedSpace(id) }
            changed?(subject.target)
            return true
        } catch {
            Alerts.show(Strings.EntityIcons.failed(Self.shown(subject)), Store.describe(error), on: host)
            return false
        }
    }

    /// A bot changed as `change` says, over the bot as the server has it now
    /// (`BotEdit`, which names its version and tries once more on a race).
    private func saveBot(_ id: String, _ change: (inout BotEdit) -> Void) async throws {
        var edit = BotEdit(try await session.client.bot(id))
        change(&edit)
        guard edit.isDirty else { return }
        _ = try await edit.save(with: session.client)
    }

    /// A bot's icon or re-tint over its version as the server has it now,
    /// once more over a newer one on a race.
    private func setBotIcon(_ id: String, pick: EntityPick?, retint: String?) async throws {
        let client = session.client
        if try await client.setBotIcon(id, version: client.bot(id).version ?? "", pick: pick, retint: retint) != nil { return }
        guard try await client.setBotIcon(id, version: client.bot(id).version ?? "", pick: pick, retint: retint) != nil else { throw AgentClientError.status(409, code: "version_conflict", message: nil) }
    }

    /// Its name as an alert says it: a channel's with its hash.
    private static func shown(_ subject: Subject) -> String {
        if case .channel = subject.target, !subject.name.isEmpty { return "#" + subject.name }
        return subject.name
    }
}
#endif
