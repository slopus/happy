#if canImport(UIKit)
import HappyCore
import UIKit

/// The Chief of Staff's conversation, opened with an ask already typed in
/// for the person: Settings' "Change agent name" and "Change agent avatar"
/// are a sentence the Chief of Staff can answer, so they are asked for in
/// the conversation rather than in a form.
///
/// The words are unsent. The person finishes the sentence, or deletes it,
/// and sends it themselves (`ChatPrefill`).
@MainActor
enum ChiefOfStaffAsk {
    /// The conversation to push, or nil where this account has no Chief of
    /// Staff to be found: the active `chief_of_staff` bot's, else the
    /// sidebar's or home's Happy row's. Without `ask`, nothing is typed in.
    static func chat(session: Session, snapshot: Snapshot, ask: ChatPrefill? = nil) -> UIViewController? {
        guard let agentId = agentId(session: session, snapshot: snapshot) else { return nil }
        let home = session.home.allRows
        let row = snapshot.rows.first { $0.agentId == agentId } ?? snapshot.allRows.first { $0.agentId == agentId } ?? home.first { $0.agentId == agentId }
        session.warm.tap(agentId)
        return ChatViewController(
            session: session,
            agentId: agentId,
            title: row?.label ?? session.chiefName,
            spaceId: row?.spaceId,
            intro: nil,
            prefill: ask
        )
    }

    /// The Chief of Staff's conversation's ID, or nil where none is to be found.
    private static func agentId(session: Session, snapshot: Snapshot) -> String? {
        let happy = snapshot.rows.first { $0.isHappy && $0.agentId != nil } ?? snapshot.allRows.first { $0.isHappy && $0.agentId != nil }
            ?? session.home.allRows.first { $0.isHappy && $0.agentId != nil }
        return snapshot.happyAgentId ?? happy?.agentId
    }

    /// A bot's asks: a new picture and a new name, said of the bot (the
    /// Chief of Staff's own say "your"). Empty for any other row, for a
    /// person who may not write to the Chief of Staff, and where there is
    /// none to ask: a bot's ask never falls back to a new task.
    static func botAsks(_ row: Row, session: Session) -> [(id: String, title: String, glyph: String, ask: ChatPrefill)] {
        guard row.targetKind == "bot", let agentId = row.agentId, session.gate.allowsSending(toChiefOfStaff: true),
              Self.agentId(session: session, snapshot: session.snapshot) != nil else { return [] }
        return [
            ("bot-ask-picture", Strings.BotAsks.picture(chief: session.chiefName), "image-outline", row.isHappy ? .agentAvatar : .botPicture(agentId: agentId, name: row.label)),
            ("bot-ask-rename", Strings.BotAsks.rename(chief: session.chiefName), "pencil", row.isHappy ? .agentName : .botRename(agentId: agentId, name: row.label)),
        ]
    }

    /// Pushes the Chief of Staff's conversation over `controller` with
    /// `ask` typed in. With none to be found, the same words open a new
    /// task instead, as home's compose opens it.
    /// `admin`: the ask is an admin's work (`bots.manage`); a widget's isn't.
    static func open(_ ask: ChatPrefill, session: Session, from controller: UIViewController, admin: Bool = true) {
        guard !opening, let navigation = controller.navigationController else { return }
        // Nothing typed into a conversation the person's role can't write to.
        guard session.gate.allowsSending(toChiefOfStaff: admin) else { return }
        if let chat = chat(session: session, snapshot: session.snapshot, ask: ask) {
            navigation.pushViewController(chat, animated: true)
            return
        }
        opening = true
        let store = session.store
        Task { @MainActor in
            defer { opening = false }
            let task = await store.newTask(drafts: session.drafts)
            // Gone from the screen meanwhile: nothing is pushed over another.
            guard navigation.topViewController === controller else { return }
            Haptics.play(.newWork)
            navigation.pushViewController(NewWork.chat(session, task: task, prefill: ask), animated: true)
        }
    }

    /// A new task on its way for an ask: a second tap meanwhile opens none.
    private static var opening = false
}
#endif
