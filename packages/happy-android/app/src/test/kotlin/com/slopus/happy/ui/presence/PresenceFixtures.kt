package com.slopus.happy.ui.presence

import com.slopus.happy.agent.AgentProfileState
import com.slopus.happy.agent.WireProfile
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ForwardedFrom
import com.slopus.happy.messaging.ViaAgent
import com.slopus.happy.presence.PersonNow
import com.slopus.happy.presence.Presence
import com.slopus.happy.presence.UserStatus
import com.slopus.happy.stickers.EmojiCategory
import com.slopus.happy.stickers.EmojiKeyboardState
import com.slopus.happy.stickers.PanelTab
import com.slopus.happy.ui.messaging.MessagingFixtures

/** People as presence and statuses show them, and what agents sent as them, for the layout tests and shots. */
internal object PresenceFixtures {
    val vacation = UserStatus("🌴", "On vacation until Monday", 1)
    val online = PersonNow(Presence(true, MessagingFixtures.NOW))
    val away = PersonNow(Presence(false, MessagingFixtures.NOW - 5 * 60_000 - 10_000))
    val profile = AgentProfileState(profile = WireProfile(name = "Ada Lovelace", status = vacation))

    private const val DM = "d-grace"
    private val via = ViaAgent("a1")

    /** Runs of messages agents sent as each of the two, with the plain ones between them; a photo, a forward and a quote of one. */
    val sentWithAi: ChannelView = MessagingFixtures.direct.copy(
        messages = listOf(
            MessagingFixtures.line(DM, 1, "u-grace", "Are you around this week?", 30),
            MessagingFixtures.line(DM, 2, "u-grace", "I moved the design review to Thursday at three.", 29).copy(viaAgent = via),
            MessagingFixtures.line(DM, 3, "u-grace", "The notes are in the usual place.", 28).copy(viaAgent = via),
            MessagingFixtures.line(DM, 4, MessagingFixtures.ME, "Thanks, Thursday works.", 20).copy(viaAgent = via),
            MessagingFixtures.line(DM, 5, MessagingFixtures.ME, "I'll bring the numbers.", 19).copy(viaAgent = via, editedAt = MessagingFixtures.NOW),
            MessagingFixtures.line(DM, 6, "u-grace", "", 12).copy(viaAgent = via, attachments = listOf(MessagingFixtures.photo)),
            MessagingFixtures.line(DM, 7, "u-grace", "The release branch is cut.", 8).copy(forwardedFrom = ForwardedFrom("u-linus", createdAt = 1, viaAgent = via)),
            MessagingFixtures.line(DM, 8, MessagingFixtures.ME, "See you then!", 2).copy(replyToId = "m2"),
        ),
    )

    val emoji = EmojiKeyboardState(
        categories = listOf(
            EmojiCategory("smileys", "😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 🤔 🤗 😴 🤒 🥳 😎 🤓 🧐 😕 😮 😢 😭 😤 🤯 🥶 🥵 🤠".split(" ")),
            EmojiCategory("travel", "🌴 🏖️ ✈️ 🚗 🏠 🏝️ ⛰️ 🚆 🚲 🏕️ 🎡 🗽".split(" ")),
        ),
        recent = "🎧 🌴 🍕 🚀".split(" "),
        tab = PanelTab.Emoji,
    )
}
