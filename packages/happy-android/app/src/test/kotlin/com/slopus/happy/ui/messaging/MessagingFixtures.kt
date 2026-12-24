package com.slopus.happy.ui.messaging

import com.slopus.happy.agent.TeamUser
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.ChannelKind
import com.slopus.happy.messaging.ChannelMember
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelRole
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ChannelVisibility
import com.slopus.happy.messaging.JoinedChannel
import com.slopus.happy.messaging.Membership
import com.slopus.happy.messaging.MessagingList
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.messaging.OutgoingMessage
import com.slopus.happy.messaging.ReadState
import com.slopus.happy.messaging.ServiceMessage

/** Happy Messaging as the contract sends it, for the layout tests and shots: Ada reads, Grace and Linus write. */
object MessagingFixtures {
    const val ME = "u-ada"
    const val NOW = 1_755_400_000_000L

    val people = mapOf(
        ME to TeamUser(ME, "Ada Lovelace"),
        "u-grace" to TeamUser("u-grace", "Grace Hopper", role = "Compilers"),
        "u-linus" to TeamUser("u-linus", "Linus Torvalds"),
        "u-margaret" to TeamUser("u-margaret", "Margaret Hamilton"),
    )

    fun channel(id: String, name: String, topic: String = "", private: Boolean = false, lastSeq: Long = 10, members: Int = 4) = Channel(
        id = id, kind = ChannelKind.Channel, name = name, topic = topic,
        visibility = if (private) ChannelVisibility.Private else ChannelVisibility.Public,
        createdBy = ME, createdAt = NOW - 86_400_000, updatedAt = NOW, lastSeq = lastSeq, lastMessageAt = NOW, memberCount = members, version = "3",
    )

    fun dm(id: String, vararg others: String, lastAt: Long = NOW) = Channel(
        id = id, kind = ChannelKind.Dm, name = null, dmUserIds = (others.toList() + ME).sorted(),
        createdAt = NOW - 3_600_000, updatedAt = NOW, lastSeq = 5, lastMessageAt = lastAt, memberCount = others.size + 1, version = "1",
    )

    fun joined(channel: Channel, unread: Int = 0, mentions: Int = 0, marked: Boolean = false, admin: Boolean = false, notify: NotifyLevel? = null) = JoinedChannel(
        channel,
        Membership(if (admin) ChannelRole.Admin else ChannelRole.Member, NOW, notify ?: if (channel.isDm) NotifyLevel.All else NotifyLevel.Mentions),
        ReadState(readSeq = channel.lastSeq - unread, lastSeq = channel.lastSeq, unread = unread, mentions = mentions, markedUnread = marked, updatedAt = NOW),
    )

    val list = MessagingList(
        available = true,
        loaded = true,
        channels = listOf(
            joined(channel("c-general", "general", "Company-wide announcements"), unread = 3),
            joined(channel("c-design", "design", private = true), unread = 150, mentions = 2),
            joined(channel("c-random", "random"), marked = true),
            joined(channel("c-releases", "releases")),
            joined(dm("d-grace", "u-grace"), unread = 1, mentions = 1),
            joined(dm("d-group", "u-grace", "u-linus", "u-margaret", lastAt = NOW - 60_000)),
        ),
    )

    private fun message(seq: Long, author: String, text: String, minutes: Long, mentions: List<String> = emptyList(), edited: Boolean = false, deleted: Boolean = false) = ChannelMessage(
        id = "m$seq", channelId = "c-general", seq = seq, authorUserId = author, text = if (deleted) "" else text, mentions = mentions,
        deleted = deleted, createdAt = NOW - minutes * 60_000, editedAt = if (edited) NOW else null, version = "1",
    )

    val messages = listOf(
        message(1, "u-grace", "Morning! The release branch is cut.", 90),
        message(2, "u-grace", "Tests are green on CI.", 89),
        message(3, ME, "Great, I'll write the notes.", 60),
        message(4, "u-linus", "Can someone look at the flaky upload test?", 30, edited = true),
        message(5, "u-linus", "", 29, deleted = true),
        message(6, "u-grace", "@Ada Lovelace can you take the notes? @Linus Torvalds has the test.", 10, mentions = listOf(ME, "u-linus")),
        message(7, "u-margaret", "Shipping at five.", 2),
    )

    val general = ChannelView(
        joined = joined(channel("c-general", "general", "Company-wide announcements", lastSeq = 7), unread = 2, mentions = 1),
        messages = messages,
        pending = listOf(OutgoingMessage("o1", "mu1", "On it!", emptyList(), NOW)),
        members = people.keys.map { ChannelMember(it, if (it == ME) ChannelRole.Admin else ChannelRole.Member, NOW) },
        loaded = true,
        hasOlder = false,
        dividerSeq = 6,
    )

    /** The server's own lines in `humans` ([ServiceMessage]), as each phone says them. */
    private fun service(seq: Long, type: String?, userId: String?, text: String, minutes: Long) = ChannelMessage(
        id = "s$seq", channelId = "c-humans", seq = seq, authorUserId = userId ?: ServiceMessage.SYSTEM, text = text,
        createdAt = NOW - minutes * 60_000, version = "1", service = ServiceMessage(type, userId),
    )

    /**
     * `humans` with service messages between people's: Margaret joined
     * (said with her name now), Linus left, a generic line about nobody,
     * someone this phone doesn't know joined and a type it doesn't know
     * (both in the server's words), each standing alone between runs.
     */
    val humans = ChannelView(
        joined = joined(channel("c-humans", "humans", "Everyone on the server", lastSeq = 9), admin = true),
        messages = listOf(
            service(1, ServiceMessage.JOINED, "u-margaret", "Maggie H. joined the server.", 120),
            message(2, "u-grace", "Welcome, Margaret!", 118).copy(channelId = "c-humans"),
            message(3, "u-grace", "The notes are in #general.", 117).copy(channelId = "c-humans"),
            service(4, ServiceMessage.LEFT, "u-linus", "Linus T. left the server.", 90),
            service(5, null, null, "The server moved to a new region.", 60),
            message(6, ME, "Thanks for the heads-up.", 58).copy(channelId = "c-humans"),
            service(7, ServiceMessage.JOINED, "u-unknown", "Ann Lee joined the server.", 30),
            service(8, "server.renamed", "u-grace", "Grace Hopper renamed the server to Acme.", 20),
            message(9, "u-margaret", "Hi everyone!", 5).copy(channelId = "c-humans"),
        ),
        members = people.keys.map { ChannelMember(it, ChannelRole.Member, NOW) },
        loaded = true,
        hasOlder = false,
    )

    val groupDm = ChannelView(
        joined = joined(dm("d-group", "u-grace", "u-linus")),
        messages = listOf(message(1, "u-grace", "Lunch?", 5).copy(channelId = "d-group")),
        members = listOf(ME, "u-grace", "u-linus").map { ChannelMember(it, ChannelRole.Member, NOW) },
        loaded = true,
    )

    /** A DM with one other person. */
    val direct = ChannelView(
        joined = joined(dm("d-grace", "u-grace")),
        messages = listOf(
            message(1, "u-grace", "Lunch?", 5).copy(channelId = "d-grace"),
            message(2, "u-grace", "The usual place.", 4).copy(channelId = "d-grace"),
            message(3, ME, "Give me ten minutes.", 2).copy(channelId = "d-grace"),
        ),
        members = listOf(ME, "u-grace").map { ChannelMember(it, ChannelRole.Member, NOW) },
        loaded = true,
    )

    fun line(view: String, seq: Long, author: String, text: String, minutes: Long) = message(seq, author, text, minutes).copy(channelId = view)

    private const val LONG = "The upload test fails only when the runner is cold: the first chunk times out after thirty seconds, the retry lands on a second worker, and the two halves never meet. I can reproduce it locally by throttling the disk."

    /** Three people's runs and the reader's own, short messages and long: what the bubbles are judged on. */
    val bubbles = ChannelView(
        joined = joined(channel("c-general", "general", "Company-wide announcements", lastSeq = 12)),
        messages = listOf(
            line("c-general", 1, "u-grace", "Morning!", 60 + 24 * 60),
            line("c-general", 2, "u-grace", "The release branch is cut and the tests are green on CI.", 59 + 24 * 60),
            line("c-general", 3, "u-grace", "Notes by noon?", 58 + 24 * 60),
            line("c-general", 4, ME, "Yes.", 50),
            line("c-general", 5, ME, "I'll write them up after stand-up and post the draft here for everyone to read.", 49),
            line("c-general", 6, ME, "Anything else?", 48),
            line("c-general", 7, "u-linus", LONG, 30),
            line("c-general", 8, "u-linus", "Fix is up.", 29),
            line("c-general", 9, "u-margaret", "Shipping at five.", 10),
            line("c-general", 10, ME, "On it!", 8),
            line("c-general", 11, "u-margaret", "Thanks!", 2),
        ),
        members = people.keys.map { ChannelMember(it, ChannelRole.Member, NOW) },
        loaded = true,
        hasOlder = false,
    )

    /** A DM with one other person, in runs. */
    val directRuns = ChannelView(
        joined = joined(dm("d-grace", "u-grace")),
        messages = listOf(
            line("d-grace", 1, "u-grace", "Lunch?", 30),
            line("d-grace", 2, "u-grace", "The usual place, unless you would rather try the new one by the station that everybody keeps talking about.", 29),
            line("d-grace", 3, "u-grace", "My treat.", 28),
            line("d-grace", 4, ME, "Yes!", 20),
            line("d-grace", 5, ME, "Give me ten minutes, I am finishing the release notes and then I am all yours.", 19),
            line("d-grace", 6, "u-grace", "Deal.", 5),
            line("d-grace", 7, ME, "Leaving now.", 1),
        ),
        members = listOf(ME, "u-grace").map { ChannelMember(it, ChannelRole.Member, NOW) },
        loaded = true,
    )

    val photo = com.slopus.happy.messaging.MessagingFile("sha256:abc", "Sketch.jpg", "image/jpeg", 34_000, com.slopus.happy.messaging.MessagingFileKind.Photo, width = 700, height = 520)

    /** Photos in runs: another person's with and without words, the reader's own. */
    val photos = ChannelView(
        joined = joined(channel("c-general", "general", "Company-wide announcements", lastSeq = 6)),
        messages = listOf(
            line("c-general", 1, "u-linus", "", 40).copy(attachments = listOf(photo.copy(digest = "sha256:wide", width = 800, height = 400))),
            line("c-general", 2, "u-grace", "Two takes of the board:", 30),
            line("c-general", 3, "u-grace", "", 29).copy(attachments = listOf(photo)),
            line("c-general", 4, "u-grace", "Which one?", 28),
            line("c-general", 5, ME, "", 20).copy(attachments = listOf(photo.copy(digest = "sha256:own", width = 640, height = 400))),
            line("c-general", 6, ME, "Mine, from the other side.", 19),
        ),
        members = people.keys.map { ChannelMember(it, ChannelRole.Member, NOW) },
        loaded = true,
        hasOlder = false,
    )

    val document = com.slopus.happy.messaging.MessagingFile("sha256:pdf", "Release notes.pdf", "application/pdf", 104_000, com.slopus.happy.messaging.MessagingFileKind.Document, pages = 8)

    /**
     * The reader's own messages of every kind after one of another's, in
     * [base]'s conversation: what their end edge is judged on. [attached],
     * the ones with pictures and files; else the ones of words alone, the
     * last still being sent.
     */
    fun ownEdge(base: ChannelView, attached: Boolean): ChannelView {
        val id = base.channel!!.id
        val own = photo.copy(digest = "sha256:own", width = 640, height = 400)
        val messages = if (attached) listOf(
            line(id, 1, "u-grace", "Send them over.", 40),
            line(id, 2, ME, "Ok", 30),
            line(id, 3, ME, "", 29).copy(attachments = listOf(own)),
            line(id, 4, ME, "", 28).copy(attachments = listOf(document)),
            line(id, 5, ME, "The board, and the notes:", 27).copy(attachments = listOf(own.copy(digest = "sha256:own2"), document)),
            line(id, 6, ME, "Done.", 26),
        ) else listOf(
            line(id, 1, "u-grace", "Notes by noon?", 40),
            line(id, 2, ME, "Ok", 30),
            line(id, 3, ME, "\uD83D\uDC4D", 29),
            line(id, 4, ME, "I'll write the notes after stand-up.", 28),
            line(id, 5, ME, "I'll write them up after stand-up and post the draft here for everyone to read.", 27),
            line(id, 6, ME, LONG, 26),
            message(7, ME, "Moved it to three.", 25, edited = true).copy(channelId = id),
            line(id, 8, ME, "Still to do:\n\n- the notes\n- the changelog", 24),
            line(id, 9, ME, "Draft: https://example.com/release/notes", 23),
        )
        return base.copy(
            messages = messages, dividerSeq = null,
            pending = if (attached) emptyList() else listOf(OutgoingMessage("o1", "mu1", "On it!", emptyList(), NOW)),
        )
    }

    /** One-bubble specimens the words' place in a bubble is judged on ([BubbleInkTest]), by what each is. */
    val inkSpecimens = listOf(
        "Ok" to "Ok",
        "hello" to "hello",
        "descenders" to "gypsy jumped",
        "caps" to "HELLO",
        "two lines" to "The release branch is cut and the tests are green on CI.",
        "five lines" to "The upload test fails only when the runner is cold: the first chunk times out after thirty seconds, the retry lands on a second worker, and the two halves never meet. I can reproduce it locally.",
        "emoji" to "\uD83D\uDC4D",
        "edited" to "Moved it to three.",
        "time on its own line" to "I'll write them up after stand-up and post the draft here for everyone to read.",
    )

    /** [inkSpecimens], each a run of its own in a DM with one person: the reader's [own], or the other's. */
    fun ink(own: Boolean): ChannelView = direct.copy(
        messages = inkSpecimens.mapIndexed { i, (what, text) ->
            message(i + 1L, if (own) ME else "u-grace", text, 200L - i * 10, edited = what == "edited").copy(channelId = "d-grace")
        },
    )

    /** A bubble that opens with its author's name. */
    val inkNamed: ChannelView = general.copy(messages = listOf(message(1, "u-grace", "hello", 30)), pending = emptyList(), dividerSeq = null)

    /** A picture [width] by [height], painted so it reads as one. */
    fun picture(width: Int, height: Int): ByteArray {
        val bitmap = android.graphics.Bitmap.createBitmap(width, height, android.graphics.Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bitmap)
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        paint.shader = android.graphics.LinearGradient(0f, 0f, width.toFloat(), height.toFloat(), 0xFF2F6FED.toInt(), 0xFFF2A65A.toInt(), android.graphics.Shader.TileMode.CLAMP)
        canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), paint)
        paint.shader = null
        paint.color = 0xFFFFF3D6.toInt()
        canvas.drawCircle(width * .7f, height * .32f, minOf(width, height) * .16f, paint)
        paint.color = 0xFF1F3A5F.toInt()
        canvas.drawRect(0f, height * .72f, width.toFloat(), height.toFloat(), paint)
        return java.io.ByteArrayOutputStream().also { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    /** The channel's files, read from here: every photo is [picture] at its own size. */
    internal fun media(view: ChannelView): MessagingMediaAccess {
        val files = view.messages.flatMap { it.attachments }.associateBy { it.digest }
        return MessagingMediaAccess(view.channel?.id.orEmpty(), "test") { digest, _, _ ->
            val file = files.getValue(digest)
            com.slopus.happy.connection.TransportResponse(200, body = picture(file.width ?: 64, file.height ?: 64))
        }
    }
}
