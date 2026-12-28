package com.slopus.happy.ui.stickers

import android.content.Context
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.AgentRequest
import com.slopus.happy.conversation.Block
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.ChannelKind
import com.slopus.happy.messaging.ChannelMember
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelRole
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ChannelVisibility
import com.slopus.happy.messaging.ForwardedFrom
import com.slopus.happy.messaging.JoinedChannel
import com.slopus.happy.messaging.Membership
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.messaging.PendingForward
import com.slopus.happy.messaging.ReadState
import com.slopus.happy.stickers.EmojiKeyboard
import com.slopus.happy.stickers.Sticker
import com.slopus.happy.stickers.StickerArt
import com.slopus.happy.stickers.StickerImage
import com.slopus.happy.stickers.StickerImages
import com.slopus.happy.stickers.StickerLibrary
import com.slopus.happy.stickers.StickerMark
import com.slopus.happy.stickers.StickerPack
import com.slopus.happy.ui.messaging.barPicture
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Stickers as the contract sends them (docs/stickers.md), drawn from the app's own animated pictures: for the fixtures page, the layout tests and shots. */
object StickerFixtures {
    const val NOW = 1_755_400_000_000L
    const val ME = "u-ada"
    /** The server measures one for every sticker, and a presented picture without it is no protocol message. */
    private const val THUMBHASH = "nggKNxpwd4eAh4d3d3d4eHeHCAiHgI8H"

    private fun sticker(raw: Int, name: String, pack: String?, emoji: List<String>, description: String, animated: Boolean = true, side: Int = 384, height: Int = side) =
        Sticker("s-$name", pack, emoji, description, StickerImage("$raw", "/v0/stickers/images/$raw", side, height, animated = animated))

    val robot = sticker(R.raw.state_robot_anim_384, "robot", "p-happy", listOf("👋", "🤖"), "A robot waving hello")
    val wand = sticker(R.raw.state_magic_wand_anim_384, "wand", "p-happy", listOf("✨", "🎉"), "A magic wand throwing sparks")
    val monkey = sticker(R.raw.state_monkey_hear_no_evil_anim_384, "monkey", "p-happy", listOf("🙉"), "A monkey covering its ears")
    val owl = sticker(R.raw.state_owl_anim_90, "owl", "p-zoo", listOf("🦉"), "An owl turning its head", animated = false, side = 90)
    val llama = sticker(R.raw.state_llama_anim_90, "llama", "p-zoo", listOf("🦙", "👋"), "A llama chewing", animated = false, side = 90)
    val alien = sticker(R.raw.state_alien_monster_anim_90, "alien", "p-zoo", listOf("👾"), "An alien monster dancing", side = 90)
    val lock = sticker(R.raw.state_closed_lock_anim_90, "lock", "p-things", listOf("🔒"), "A padlock snapping shut", side = 90)
    val cloud = sticker(R.raw.state_cloud_variation_anim_90, "cloud", "p-things", listOf("☁️"), "A cloud drifting by", animated = false, side = 90)
    val ball = sticker(R.raw.state_mirror_ball_anim_90, "ball", "p-things", listOf("🪩", "🎉"), "A mirror ball spinning", side = 90)
    val hands = sticker(R.raw.state_open_hands_anim_90, "hands", "p-things", listOf("👐"), "Two open hands", side = 90)
    val tickets = sticker(R.raw.state_tickets_anim_90, "tickets", "p-things", listOf("🎟️"), "Two tickets for the show", side = 90)

    val packs = listOf(
        StickerPack("p-happy", "catalog", "Happy", "Happy", listOf(robot, wand, monkey)),
        StickerPack("p-zoo", "catalog", "Zoo", "Grace Hopper", listOf(owl, llama, alien)),
        StickerPack("p-things", "catalog", "Things", "Linus Torvalds", listOf(lock, cloud, ball, hands, tickets)),
    )

    /** A member with no pack of their own. */
    val library = StickerLibrary(packs, recent = listOf(wand, owl, ball, robot), serverRecent = listOf(robot, tickets, llama), available = true)

    /** The stickers' bytes by digest: a picture of this app's. */
    fun art(context: Context, work: kotlinx.coroutines.CoroutineDispatcher = kotlinx.coroutines.Dispatchers.Default.limitedParallelism(2)) = StickerArt(
        StickerImages(null) { path -> context.resources.openRawResource(path.substringAfterLast('/').toInt()).use { it.readBytes() } }, work,
    )

    /** The bytes of a sticker an agent's call presented, as the call's media route answers: a presented item says no digest. */
    fun media(context: Context): suspend (com.slopus.happy.conversation.MediaRef) -> ByteArray = { ref ->
        val sticker = packs.flatMap { it.stickers }.first { it.id == ref.item.sticker?.stickerId }
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { context.resources.openRawResource(sticker.image.digest.toInt()).use { it.readBytes() } }
    }

    fun ui(
        context: Context, library: () -> StickerLibrary? = { StickerFixtures.library }, onSend: (Sticker) -> Unit = {}, onOpenPack: (String) -> Unit = {},
        onOpenAssistant: () -> Unit = {}, failed: () -> Boolean = { false }, onRefresh: () -> Unit = {}, art: StickerArt = art(context),
        available: () -> Boolean = { true },
    ) = StickersUi(library, art, EmojiKeyboard.get(context), onSend, onOpenPack, { "Happy" }, onOpenAssistant, onRefresh, failed, available)

    /** The server as its owners switch all stickers off [after] ms and on again after as long, over and over; as it is where [after] is 0. */
    @androidx.compose.runtime.Composable
    fun switched(after: Long): androidx.compose.runtime.State<Boolean> = androidx.compose.runtime.produceState(true, after) {
        while (after > 0) {
            kotlinx.coroutines.delay(after)
            value = !value
        }
    }

    /** The mark a sent [sticker] of a pack anyone may open carries. */
    private fun sent(sticker: Sticker) = StickerMark(sticker.description, sticker.emoji, sticker.id, sticker.packId)

    val people = mapOf(ME to TeamUser(ME, "Ada Lovelace"), "u-grace" to TeamUser("u-grace", "Grace Hopper"), "u-linus" to TeamUser("u-linus", "Linus Torvalds"))

    private fun message(seq: Long, author: String, text: String = "", sticker: Sticker? = null, minutes: Long, replyTo: String? = null) = ChannelMessage(
        id = "m$seq", channelId = "c-general", seq = seq, authorUserId = author, text = text, createdAt = NOW - minutes * 60_000, version = "1", replyToId = replyTo,
        attachments = listOfNotNull(sticker?.let { MessagingFile.of(it).copy(sticker = sent(it)) }),
    )

    val messages = listOf(
        message(1, "u-grace", "The release is out!", minutes = 9),
        message(2, "u-grace", sticker = wand, minutes = 9),
        message(3, "u-linus", sticker = robot, minutes = 6),
        message(4, "u-linus", "Welcome aboard, everyone.", minutes = 6, replyTo = "m2"),
        message(5, ME, sticker = monkey, minutes = 2),
        message(6, ME, "Too loud for me already.", minutes = 1),
    )

    val channel = ChannelView(
        joined = JoinedChannel(
            Channel("c-general", ChannelKind.Channel, "general", topic = "Company-wide announcements", visibility = ChannelVisibility.Public, createdBy = ME, createdAt = NOW, updatedAt = NOW, lastSeq = 6, lastMessageAt = NOW, memberCount = 3, version = "1"),
            Membership(ChannelRole.Member, NOW, NotifyLevel.All),
            ReadState(readSeq = 6, lastSeq = 6, updatedAt = NOW),
        ),
        messages = messages,
        members = people.keys.map { ChannelMember(it, ChannelRole.Member, NOW) },
        loaded = true,
        hasOlder = false,
    )

    /** Grace's sticker in another channel, waiting to be forwarded. */
    val forward = PendingForward.of(message(5, "u-grace", sticker = wand, minutes = 30).copy(id = "f1", channelId = "c-releases"), public = true)
    val channelNames = mapOf("c-general" to "general", "c-releases" to "releases")

    /** [channel] with a sticker that answers one, and one forwarded here by another member and by the reader. */
    val replies = channel.copy(
        messages = messages + listOf(
            message(7, "u-grace", sticker = llama, minutes = 1, replyTo = "m5"),
            message(8, "u-linus", sticker = robot, minutes = 1).copy(forwardedFrom = ForwardedFrom("u-grace", createdAt = NOW - 90 * 60_000)),
            message(9, ME, sticker = wand, minutes = 0).copy(forwardedFrom = forward.from),
        ),
    )

    /** The bar of [forward] over an agent's composer. */
    internal fun forwarding(onCancel: () -> Unit = {}): com.slopus.happy.ui.conversation.AttachedShown {
        val quote = com.slopus.happy.ui.messaging.replyQuote(forward.message.id, forward.message, { people[it]?.name.orEmpty() }, null, media = ::barPicture)
        return com.slopus.happy.ui.conversation.AttachedShown(com.slopus.happy.ui.messaging.ComposerAttached(com.slopus.happy.ui.messaging.ComposerAttached.Kind.Forward, quote), onCancel = onCancel)
    }

    private fun file(sticker: Sticker) =
        """"name":"sticker.webp","mimeType":"image/webp","kind":"image","width":${sticker.image.width},"height":${sticker.image.height},"thumbhash":"$THUMBHASH","size":1000${if (sticker.image.animated) ""","animated":true""" else ""},"sticker":${sent(sticker).json()}"""

    /** A `file` block with the sticker's flag: a person's sticker. */
    fun block(sticker: Sticker) = """{"type":"file","attachment":"${sticker.image.digest}",${file(sticker)}}"""

    /** A tool call whose `media` presentation holds a sticker: an agent's. */
    fun tool(id: String, sticker: Sticker) =
        """{"type":"tool_call","id":"$id","name":"send_sticker","status":"completed","presentation":{"type":"media","items":[{${file(sticker)}}]}}"""

    private const val FORWARDED = """{"forwarded":{"from":{"authorUserId":"u-grace","agent":null,"createdAt":1755398200000,"channelId":"c-releases","messageId":"f1"},"text":"","blocks":3}}"""

    /** What a forwarded [sticker] is in an agent's conversation: the server's frame round it, then the sender's [comment]. */
    private fun forwarded(sticker: Sticker, comment: String = ""): String {
        fun text(words: String) = """{"type":"text","text":"$words"}"""
        return listOfNotNull(text("[Forwarded message from Grace Hopper]"), block(sticker), text("[End of the forwarded message]"), comment.takeIf { it.isNotEmpty() }?.let(::text)).joinToString(",")
    }

    /** The reader's robot, then a forwarded wand and a forwarded monkey with a comment, as an automaton's conversation holds them. */
    fun sentToAutomaton(at: Long): List<String> = listOf(block(robot) to "{}", forwarded(wand) to FORWARDED, forwarded(monkey, "What does she mean?") to FORWARDED).mapIndexed { index, (content, metadata) ->
        """{"id":"us$index","role":"user","createdAt":${at + index * 1_000},"status":"accepted","delivery":"steer","mode":null,"runId":null,"metadata":$metadata,"content":[$content]}"""
    }

    /** The message a server stores of [sent] when it is a sticker, or [forward] with a comment or without; null for words alone. */
    fun stored(sent: JsonObject): String? {
        val sticker = sent["content"]?.jsonArray?.firstOrNull()?.jsonObject?.get("stickerId")?.jsonPrimitive?.content
        val passed = sent["forward"] != null
        val content = if (passed) forwarded(wand, sent["text"]?.jsonPrimitive?.content.orEmpty())
        else packs.flatMap { it.stickers }.firstOrNull { it.id == sticker }?.let(::block) ?: return null
        return """{"id":"${sent.getValue("id").jsonPrimitive.content}","role":"user","createdAt":${System.currentTimeMillis()},"status":"accepted","delivery":"steer","mode":null,"runId":null,"metadata":${if (passed) FORWARDED else "{}"},"content":[$content]}"""
    }

    /**
     * An agent's conversation with the member's sticker and the agent's own, over a computer in memory that takes
     * stickers, and [forward]; with [forwards], one forwarded alone and one with a comment are there already.
     */
    fun agent(now: Long = NOW, forwards: Boolean = false): AgentRequest {
        val sentHere = HashMap<String, String>()
        fun text(words: String) = """{"type":"text","text":"$words"}"""
        fun user(id: String, at: Long, content: String, metadata: String = "{}") = """{"id":"$id","role":"user","createdAt":$at,"status":"accepted","delivery":"steer","mode":null,"runId":null,"metadata":$metadata,"content":[$content]}"""
        fun said(id: String, at: Long, content: String) = """{"id":"$id","role":"agent","createdAt":$at,"metadata":{},"content":[$content]}"""
        fun run(id: String, at: Long, vararg messages: String) = """{"id":"$id","status":"completed","startedAt":$at,"endedAt":${at + 20_000},"reason":"completed","messages":[${messages.joinToString(",")}]}"""
        val history = listOfNotNull(
            run("r0", now - 600_000, user("u0", now - 600_000, text("Is the release out?")), said("m0", now - 590_000, text("It is, on every store.")), said("m1", now - 589_000, tool("t1", wand))),
            run("r1", now - 300_000, user("u1", now - 300_000, block(robot)), said("m2", now - 290_000, text("Hello to you too!"))),
            if (!forwards) null else run(
                "r2", now - 200_000, user("u2", now - 200_000, forwarded(wand), FORWARDED), said("m3", now - 190_000, text("Someone is happy.")),
                user("u3", now - 180_000, forwarded(monkey, "What does she mean?"), FORWARDED), said("m4", now - 170_000, text("That it was too loud.")),
            ),
        )
        val mode = """{"providerId":"p","modelId":"m","effort":"high","serviceTier":null,"permissionMode":"auto"}"""
        return { method, path, body, _ ->
            val route = path.substringBefore('?')
            val answer = when {
                route.endsWith("/bootstrap") -> """{"agent":{"id":"a1","workspaceId":"w1","status":"idle","title":"Release day"},"mode":$mode,"draft":{"value":null,"updatedAt":null},"pending":[]}"""
                route.endsWith("/messages") && "before=" !in path -> """{"runs":[${history.joinToString(",")}],"hasMore":false}"""
                method == "POST" && route.endsWith("/send") -> {
                    val sent = body as JsonObject
                    val id = sent.getValue("id").jsonPrimitive.content
                    sentHere.getOrPut(id) { """{"message":${stored(sent) ?: user(id, System.currentTimeMillis(), text(sent["text"]?.jsonPrimitive?.content.orEmpty()))}}""" }
                }
                else -> "{}"
            }
            TransportResponse(200, body = answer.toByteArray())
        }
    }

    /** What the reader's file block parses to, for a test that needs the item. */
    fun parsed(sticker: Sticker): Block.File = Block.parse(kotlinx.serialization.json.Json.parseToJsonElement(block(sticker))) as Block.File
}
