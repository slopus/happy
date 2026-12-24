package com.slopus.happy.ui.messaging

import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ForwardedFrom
import com.slopus.happy.messaging.ForwardedOrigin
import com.slopus.happy.messaging.MessageAgent
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.messaging.OutgoingMessage

/** Replies and forwards as a channel shows them, for the layout tests and shots. */
object RepliesFixtures {
    private const val ID = "c-general"
    private val pdf = MessagingFile("sha256:pdf", "Budget.pdf", "application/pdf", 84_000, MessagingFileKind.Document)
    private fun line(seq: Long, author: String, text: String, minutes: Long, replyTo: String? = null) =
        MessagingFixtures.line(ID, seq, author, text, minutes).copy(replyToId = replyTo)

    /** Not in the history: what came beside the replies ([ChannelView.referenced]), one of them a photo with no words, one gone. */
    val originals: Map<String, ChannelMessage> = listOf(
        line(1, "u-linus", "Shall we launch on Monday? The checklist has everything we still need before then.", 5_000).copy(id = "old-text"),
        line(2, "u-grace", "", 4_000).copy(id = "old-photo", attachments = listOf(MessagingFixtures.photo)),
        line(3, "u-grace", "", 3_000).copy(id = "old-gone", deleted = true),
        line(4, "u-margaret", "", 2_000).copy(id = "old-file", attachments = listOf(pdf)),
    ).associateBy { it.id }

    val replies = ChannelView(
        joined = MessagingFixtures.joined(MessagingFixtures.channel(ID, "general", "Company-wide announcements", lastSeq = 30)),
        messages = listOf(
            line(21, "u-grace", "Monday works for me.", 60, "old-text"),
            line(22, MessagingFixtures.ME, "Love this one!", 50, "old-photo"),
            line(23, "u-linus", "Agreed.", 40, "old-gone"),
            line(24, "u-grace", "The numbers look right.", 30, "old-file"),
            line(25, "u-linus", "Same here.", 20, "never-read"),
        ),
        pending = listOf(OutgoingMessage("o1", "mu1", "Then Monday it is.", emptyList(), MessagingFixtures.NOW, replyToId = "m21")),
        members = MessagingFixtures.general.members,
        loaded = true, hasOlder = true, referenced = originals,
    )

    /** A public channel's message the reader can open, a private one's, an agent's, a photo alone, and the reader's own forward. */
    val forwards = replies.copy(
        messages = listOf(
            line(21, "u-grace", "The release branch is cut.", 60).copy(forwardedFrom = ForwardedFrom("u-linus", createdAt = 1, channelId = "c-releases", messageId = "m-rel")),
            line(22, "u-margaret", "Dinner at eight?", 50).copy(forwardedFrom = ForwardedFrom("u-grace", createdAt = 1)),
            line(23, "u-linus", "Three things are left before Thursday.", 40).copy(forwardedFrom = ForwardedFrom("u-grace", MessageAgent("a-grace", "u-grace"), 1, "c-hidden", "m-h")),
            line(24, "u-grace", "", 30).copy(attachments = listOf(MessagingFixtures.photo), forwardedFrom = ForwardedFrom("u-linus", createdAt = 1)),
            line(25, MessagingFixtures.ME, "Tests are green on CI.", 20).copy(forwardedFrom = ForwardedFrom("u-grace", createdAt = 1)),
        ),
        pending = emptyList(), referenced = emptyMap(),
    )

    /** From a task the reader can open, one they can't, a person's words in the first, a private channel and a DM. */
    val fromPlaces = forwards.copy(
        messages = listOf(
            line(21, "u-grace", "The login works again.", 60).copy(forwardedFrom = ForwardedFrom("u-grace", MessageAgent(null, "u-grace"), 1, origin = ForwardedOrigin(ForwardedOrigin.Type.Task, "a-login", "m-done"))),
            line(22, "u-grace", "The offer is out.", 50).copy(forwardedFrom = ForwardedFrom("u-grace", MessageAgent(null, "u-grace"), 1, origin = ForwardedOrigin(ForwardedOrigin.Type.Task, "a-offer", "m-sent"))),
            line(23, "u-grace", "It fails for me.", 40).copy(forwardedFrom = ForwardedFrom("u-linus", createdAt = 1, origin = ForwardedOrigin(ForwardedOrigin.Type.Task, "a-login", "m-asked"))),
            line(24, "u-grace", "We raise in May.", 30).copy(forwardedFrom = ForwardedFrom("u-linus", createdAt = 1, origin = ForwardedOrigin(ForwardedOrigin.Type.Channel, "c-founders", "m-may"))),
            line(25, "u-grace", "Lunch?", 20).copy(forwardedFrom = ForwardedFrom("u-linus", createdAt = 1, origin = ForwardedOrigin(ForwardedOrigin.Type.Channel, "c-dm", "m-lunch"))),
            line(26, "u-grace", "Not for you.", 10).copy(forwardedFrom = ForwardedFrom("u-linus", createdAt = 1, origin = ForwardedOrigin(ForwardedOrigin.Type.Channel, "c-other", "m-no"))),
        ),
    )

    val channelNames = mapOf(ID to "general", "c-releases" to "releases")

    /** Grace's photo, from a direct message, waiting over the composer. */
    val forwarding = MessagingFixtures.general.copy(forward = com.slopus.happy.messaging.PendingForward.of(originals.getValue("old-photo").copy(channelId = "d-grace"), public = false))

    private val branch = com.slopus.happy.messaging.PendingForward.of(MessagingFixtures.line("c-releases", 5, "u-linus", "The release branch is cut.", 90), public = true)
    /** Linus's words, forwarded again from Grace's forward of them; and what Grace's agent said, from Linus's. */
    val forwardingAgain = listOf("m21", "m23").map { id ->
        MessagingFixtures.general.copy(forward = com.slopus.happy.messaging.PendingForward.of(forwards.messages.first { it.id == id }, public = true))
    }
    /** Words over the composer's bar, before Send. */
    val forwardingWords = MessagingFixtures.general.copy(forward = branch)
    /** The comment there, its forward on its way under it. */
    val forwardSending = replies.copy(
        messages = replies.messages.take(2) + line(26, MessagingFixtures.ME, "Worth a look before Monday.", 1),
        pending = listOf(OutgoingMessage("o2", "mu2", branch.message.text, emptyList(), MessagingFixtures.NOW, forward = branch)),
    )

    /** The channel's files, its quoted originals' too. */
    internal fun media(view: ChannelView) = MessagingFixtures.media(view.copy(messages = view.messages + view.referenced.values))
}
