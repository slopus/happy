package com.slopus.happy.ui.connection

import android.media.MediaDataSource
import android.util.LruCache
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import com.slopus.happy.R
import com.slopus.happy.analytics.Control
import com.slopus.happy.artifacts.RangedSource
import com.slopus.happy.artifacts.VideoProbe
import com.slopus.happy.artifacts.formatDuration
import com.slopus.happy.connection.ChatAttachment
import com.slopus.happy.connection.ChatImage
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.MediaFlow
import com.slopus.happy.conversation.ViewerItem
import com.slopus.happy.conversation.pictureSize
import com.slopus.happy.ui.browser.openCustomTab
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.PageDialog
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.conversation.MediaFlowLayout
import com.slopus.happy.ui.conversation.MediaTile
import com.slopus.happy.ui.conversation.PictureViewer
import com.slopus.happy.ui.conversation.VideoPoster
import com.slopus.happy.ui.conversation.ViewerSource
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import com.slopus.happy.ui.vaults.VaultPdfView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit

/** What the chat shows besides words: an agent item's attachments, and option tiles with a picture. */
internal object ChatMediaSpec {
    /** A link or file row: the cards' ground at the options' radius, its glyph on a tile. */
    val rowGlyphTile = 36.dp
    val rowGlyph = 20.dp
    val rowGap = 12.dp
    val rowTitle = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold)
    val rowHost = happyTextStyle(fontSize = 13, lineHeight = 18)
    /** Picture options: up to this many tiles a row, square, their label under each. */
    const val TILES_PER_ROW = 3
    val tileRadius = 14.dp
    val tileGap = 10.dp
    /** The theme picker's ring, on the picked tile. */
    val ring = SetupStepCardSpec.ring
    val tick = 22.dp
}

object ChatMediaTags {
    const val ATTACHMENTS = "onboarding-chat-attachments"
    const val LINK = "onboarding-chat-link"
    const val TILES = "onboarding-chat-tiles"
    const val CONTINUE = "onboarding-chat-continue"
    const val PDF = "onboarding-chat-pdf"

    fun tile(id: String) = "onboarding-chat-tile-$id"

    fun option(id: String) = "onboarding-chat-option-$id"
}

/** One picture or recording of the chat as the viewer pages through them: its [image] (a recording's source too). */
internal data class ChatViewerEntry(val item: ViewerItem, val image: ChatImage)

/** A document the chat opened in the app's own preview, read from [url]. */
internal data class ChatDocument(val title: String, val file: File, val url: String)

/**
 * The chat's pictures, recordings and documents: [load] reads the chat's own media by digest with the chat's auth
 * ([com.slopus.happy.connection.OnboardingChatApi.media]); a public URL is read without any Happy header, a recording
 * by range. Kept while memory allows, as a conversation's media store keeps its own. It also holds the viewer and the
 * document preview the chat has open.
 */
@Stable
internal class ChatMedia(
    private val load: suspend (ChatImage) -> ByteArray?,
    private val fetch: suspend (String) -> ByteArray? = ::download,
    private val range: (String, LongRange) -> TransportResponse = ::ranged,
    /** A recording's size, length and first frame, read from its source. */
    private val probe: (MediaDataSource) -> VideoProbe.Info? = { VideoProbe.read(it, POSTER_PIXELS) },
) {
    private val bytes = object : LruCache<String, ByteArray>(24 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ByteArray) = value.size
    }
    private val posters = LruCache<String, VideoPoster>(16)

    /** Every picture and recording of the transcript, oldest first: what the viewer pages through. */
    var entries: List<ChatViewerEntry> = emptyList()

    /** The page the viewer is open on, if it is. */
    var viewing by mutableStateOf<Int?>(null)

    /** The YouTube videos whose player failed, by attachment key: each shows as its link instead. */
    val youtubeFailed = androidx.compose.runtime.mutableStateListOf<String>()

    /** The document shown in the app's preview, and the address being read for it. */
    var document by mutableStateOf<ChatDocument?>(null)
    var reading by mutableStateOf<String?>(null)

    fun cached(image: ChatImage): ByteArray? = bytes.get(image.key)

    /** A picture's bytes; null when they can't be had. */
    suspend fun bytes(image: ChatImage): ByteArray? {
        bytes.get(image.key)?.let { return it }
        val read = try {
            image.media?.let { load(image) } ?: image.url?.let { fetch(it) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
        return read?.also { bytes.put(image.key, it) }
    }

    /** A recording, read as the player asks: a URL a range at a time, the chat's own media whole once. */
    fun video(image: ChatImage): MediaDataSource? {
        val url = image.url
        return when {
            image.media != null -> RangedSource(-1) { _, _ -> runBlocking { bytes(image) }?.let { TransportResponse(200, body = it) } ?: TransportResponse(404) }
            url != null -> RangedSource(-1) { start, end -> range(url, start..end) }
            else -> null
        }
    }

    /** A recording's first frame, size and length; null when none could be read. */
    suspend fun poster(image: ChatImage): VideoPoster? {
        posters.get(image.key)?.let { return it }
        val source = video(image) ?: return null
        val info = withContext(Dispatchers.IO) { probe(source) } ?: return null
        return VideoPoster(info.poster, info.size?.width?.toFloat(), info.size?.height?.toFloat(), info.seconds).also { posters.put(image.key, it) }
    }

    /** Opens the viewer on [key], among the transcript's. */
    fun open(key: String) {
        val index = entries.indexOfFirst { it.item.key == key }
        if (index >= 0) viewing = index
    }

    /** A document's bytes as a file under [directory], for the preview; null when they can't be had. */
    suspend fun document(url: String, directory: File): File? = try {
        fetch(url)?.let { read ->
            withContext(Dispatchers.IO) {
                directory.mkdirs()
                File(directory, "${Integer.toHexString(url.hashCode())}.pdf").apply { writeBytes(read) }
            }
        }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    companion object {
        const val POSTER_PIXELS = 1080

        /** Public addresses only, with no Happy header: they are anyone's. */
        private val http by lazy { OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).build() }

        /** The most a picture or a document read whole may be. */
        private const val MAX_BYTES = 16L * 1024 * 1024

        suspend fun download(url: String): ByteArray? = withContext(Dispatchers.IO) {
            if (!url.startsWith("https://", ignoreCase = true)) return@withContext null
            try {
                http.newCall(Request.Builder().url(url).build()).execute().use { response ->
                    if (!response.isSuccessful || response.body.contentLength() > MAX_BYTES) null else response.body.bytes().takeIf { it.size <= MAX_BYTES }
                }
            } catch (_: java.io.IOException) {
                null
            } catch (_: IllegalArgumentException) {
                null
            }
        }

        fun ranged(url: String, range: LongRange): TransportResponse = try {
            http.newCall(Request.Builder().url(url).header("Range", "bytes=${range.first}-${range.last}").build()).execute().use { response ->
                TransportResponse(response.code, response.headers.associate { (name, value) -> name.lowercase() to value }, response.body.bytes())
            }
        } catch (_: java.io.IOException) {
            TransportResponse(0)
        }
    }
}

/** The chat's media where its screen provides it; without, pictures at public addresses only. */
internal val LocalChatMedia = staticCompositionLocalOf<ChatMedia?> { null }

/** The viewer's pages for [items]: each agent item's pictures and recordings, in order, keyed by item and place. */
internal fun chatViewerEntries(items: List<ChatItem>, pictureLabel: String, videoLabel: String): List<ChatViewerEntry> = items.flatMap { item ->
    item.attachments.mapIndexedNotNull { index, attachment ->
        val key = attachmentKey(item.id, index)
        when (attachment) {
            is ChatAttachment.Image -> ChatViewerEntry(
                ViewerItem(key, pictureLabel, width = attachment.image.width?.toFloat(), height = attachment.image.height?.toFloat()),
                attachment.image,
            )
            // A YouTube video plays only in YouTube's own player, in its message: never in the viewer's.
            is ChatAttachment.Video -> if (attachment.youtube != null) null else ChatViewerEntry(ViewerItem(key, attachment.title ?: videoLabel, isVideo = true), attachment.source)
            is ChatAttachment.Link -> null
        }
    }
}

/** An attachment's key: the viewer's page and the tile it opens out of. */
internal fun attachmentKey(item: String, index: Int) = "onboarding-chat/$item/$index"

/** The viewer over the chat, while it is open: the conversation's own ([PictureViewer]), paging through the chat's pictures and recordings. */
@Composable
internal fun ChatViewerHost(media: ChatMedia) {
    val index = media.viewing ?: return
    val entries = media.entries
    val source = remember(entries, media) {
        val byKey = entries.associateBy { it.item.key }
        object : ViewerSource {
            override fun cached(key: String) = byKey[key]?.image?.let(media::cached)
            override suspend fun bytes(key: String) = byKey[key]?.image?.let { media.bytes(it) }
            override fun video(key: String) = byKey[key]?.image?.let(media::video)
        }
    }
    PictureViewer(remember(entries) { entries.map { it.item } }, index, source, onClose = { media.viewing = null })
}

/** The document the chat opened, in the app's own PDF preview over everything, with a ✕; one it can't show opens in a Custom Tab. */
@Composable
internal fun ChatDocumentHost(media: ChatMedia) {
    val shown = media.document ?: return
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    val close = { media.document = null }
    PageDialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Screen(header = { StackHeader(shown.title, close, closes = true) }, modifier = Modifier.testTag(ChatMediaTags.PDF)) {
            VaultPdfView(shown.file) {
                close()
                openCustomTab(context, shown.url, dark)
            }
        }
    }
}

/** A picture's bytes and the size its header gives, read once while shown; null until they come. */
@Composable
private fun rememberChatPicture(image: ChatImage): Result<Pair<ByteArray, MediaFlow.Image>>? {
    val media = LocalChatMedia.current
    val read by produceState<Result<Pair<ByteArray, MediaFlow.Image>>?>(null, image.key, media) {
        val bytes = media?.bytes(image) ?: image.url?.let { ChatMedia.download(it) }
        value = if (bytes == null) Result.failure(IllegalStateException("unavailable")) else Result.success(bytes to withContext(Dispatchers.Default) { pictureSize(bytes) })
    }
    return read
}

/**
 * The chat's one picture view, wherever it shows one (an attachment, an option's tile): the conversation's own tile
 * ([MediaTile]: its ground until the picture lands, the picture fitted or, with [crop], covering it, a quiet glyph
 * where it can't be had). [onClick] opens it; null where its row does something else with a tap.
 */
@Composable
internal fun ChatImageView(image: ChatImage, cacheKey: String, label: String?, modifier: Modifier = Modifier, crop: Boolean = false, onClick: (() -> Unit)? = null) {
    val read = rememberChatPicture(image)
    MediaTile(
        bytes = read?.getOrNull()?.first,
        cacheKey = cacheKey,
        contentDescription = label,
        failed = read?.isFailure == true,
        onClick = onClick?.takeIf { read?.isSuccess == true },
        crop = crop,
        modifier = modifier,
    )
}

/**
 * An agent item's attachments, under its words on its side, at most [max] wide: its pictures and recordings flowing
 * together as a conversation's message's do ([MediaFlowLayout], [MediaTile]; a tap opens the viewer), then each link
 * or file as a row ([ChatLinkRow]) that opens in the app.
 */
@Composable
internal fun ChatAttachments(item: String, attachments: List<ChatAttachment>, max: Dp, ink: Color) {
    val media = LocalChatMedia.current
    // A YouTube video whose player failed is its link, with the others.
    fun failed(index: Int) = media != null && attachmentKey(item, index) in media.youtubeFailed
    val visual = attachments.withIndex().filter { (index, it) -> it !is ChatAttachment.Link && !(it is ChatAttachment.Video && it.youtube != null && failed(index)) }
    val links = attachments.withIndex().mapNotNull { (index, it) ->
        when {
            it is ChatAttachment.Link -> it
            it is ChatAttachment.Video && it.youtube != null && failed(index) -> it.source.url?.let { url -> ChatAttachment.Link(url, it.title ?: "YouTube") }
            else -> null
        }
    }
    val pictureLabel = stringResource(R.string.conversation_picture)
    val videoLabel = stringResource(R.string.artifact_video)
    Column(Modifier.widthIn(max = max).fillMaxWidth().testTag(ChatMediaTags.ATTACHMENTS), verticalArrangement = Arrangement.spacedBy(MediaFlow.GAP.dp)) {
        if (visual.isNotEmpty()) {
            val pictures = visual.map { (index, attachment) -> key(index) { (attachment as? ChatAttachment.Image)?.let { rememberChatPicture(it.image) } } }
            val posters = visual.map { (index, attachment) ->
                key(index) {
                    // Nothing of a YouTube video is read but YouTube's player's own.
                    val video = (attachment as? ChatAttachment.Video)?.takeIf { it.youtube == null }
                    produceState<VideoPoster?>(null, video?.source?.key, media) { value = video?.let { media?.poster(it.source) } }.value
                }
            }
            // As stated, else as read: the flow plans each tile's shape before its bytes come.
            val items = visual.mapIndexed { at, (_, attachment) ->
                when (attachment) {
                    is ChatAttachment.Image -> MediaFlow.Item(
                        false,
                        attachment.image.width?.let { MediaFlow.Image(it.toFloat(), attachment.image.height?.toFloat()) } ?: pictures[at]?.getOrNull()?.second ?: MediaFlow.Image(),
                    )
                    // YouTube's player is 16:9, a lone one the message's width, as any recording of that shape.
                    is ChatAttachment.Video -> if (attachment.youtube != null) MediaFlow.Item(true, MediaFlow.Image(YOUTUBE_WIDTH, YOUTUBE_HEIGHT))
                    else MediaFlow.Item(true, MediaFlow.Image(posters[at]?.width, posters[at]?.height))
                    is ChatAttachment.Link -> MediaFlow.Item(false, MediaFlow.Image())
                }
            }
            MediaFlowLayout(items = items, limits = MediaFlow.message) { at ->
                val (index, attachment) = visual[at]
                val key = attachmentKey(item, index)
                when (attachment) {
                    is ChatAttachment.Image -> ChatImageView(attachment.image, key, pictureLabel, Modifier.fillMaxSize(), onClick = { chatControl(Control.Open); media?.open(key) })
                    is ChatAttachment.Video -> if (attachment.youtube != null) {
                        ChatYouTubeEmbed(attachment, attachment.youtube, onFailed = { media?.youtubeFailed?.let { if (key !in it) it += key } }, modifier = Modifier.fillMaxSize())
                    } else {
                        val poster = posters[at]
                        val still = remember(poster) { poster?.frame?.asImageBitmap() }
                        MediaTile(
                            bytes = null,
                            cacheKey = key,
                            contentDescription = attachment.title ?: videoLabel,
                            failed = false,
                            onClick = { chatControl(Control.ChatPlayVideo); media?.open(key) },
                            still = still,
                            video = true,
                            duration = poster?.seconds?.let(::formatDuration),
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    is ChatAttachment.Link -> Unit
                }
            }
        }
        links.forEach { link -> ChatLinkRow(link, ink) }
    }
}

/** The box YouTube's player is planned at: 16:9, wider than any message, so it takes the message's width. */
private const val YOUTUBE_WIDTH = 1280f
private const val YOUTUBE_HEIGHT = 720f

/** A link's host, as a row names it under its title. */
internal fun hostOf(url: String): String = runCatching { java.net.URI(url).host }.getOrNull()?.removePrefix("www.")?.takeIf { it.isNotEmpty() } ?: url

/** Whether a file opens in the app's own PDF preview: by its address's name. */
internal fun isPdf(url: String): Boolean = runCatching { java.net.URI(url).path }.getOrNull().orEmpty().endsWith(".pdf", ignoreCase = true)

/**
 * A link or a file, compact: on the cards' ground at the options' radius, its glyph (a link's, a document's) on a tile,
 * the title (else the host) over the host. A tap opens it in the app, never another app: a page in a Custom Tab, a
 * PDF in the app's own preview ([ChatDocumentHost]), the row spinning while it is read.
 */
@Composable
internal fun ChatLinkRow(link: ChatAttachment.Link, ink: Color) {
    val spec = ChatMediaSpec
    val context = LocalContext.current
    val media = LocalChatMedia.current
    val dark = HappyTheme.colors.dark
    val scope = rememberCoroutineScope()
    val host = hostOf(link.url)
    val reading = media?.reading == link.url
    val shape = RoundedCornerShape(CloudSpec.rowRadius)
    Row(
        Modifier
            .fillMaxWidth()
            .agentBubble(shape, ink)
            .clickable(role = Role.Button, enabled = !reading) {
                chatControl(Control.ChatOpenLink)
                if (link.file && isPdf(link.url) && media != null) {
                    media.reading = link.url
                    scope.launch {
                        val file = media.document(link.url, File(context.cacheDir, "onboarding-chat"))
                        media.reading = null
                        if (file != null) media.document = ChatDocument(link.title ?: host, file, link.url) else openCustomTab(context, link.url, dark)
                    }
                } else {
                    openCustomTab(context, link.url, dark)
                }
            }
            .padding(horizontal = 12.dp, vertical = 10.dp)
            .testTag(ChatMediaTags.LINK),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(spec.rowGap),
    ) {
        Box(
            Modifier.size(spec.rowGlyphTile).clip(RoundedCornerShape(SetupStepCardSpec.tileRadius)).background(ink.copy(alpha = if (dark) 0.14f else 0.07f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(if (link.file) Ionicon.DocumentTextOutline else Ionicon.LinkOutline, spec.rowGlyph, ink)
        }
        Column(Modifier.weight(1f)) {
            Text(link.title ?: host, style = spec.rowTitle, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(host, style = spec.rowHost, color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (reading) {
            CircularProgressIndicator(color = ink, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
        } else {
            Icon(Ionicon.ChevronForward, 18.dp, ink.copy(alpha = 0.45f))
        }
    }
}

/**
 * What an options input offers: options with a picture as square tiles in a row on the cards' ground, the label under
 * each, styled as the theme picker's looks ([ChatImageTiles]); the rest as rows ([OptionRow]). One pick: a tap sends
 * it. [ChatInput.Options.multiple]: a tap ticks or unticks (a tile ringed in the ink, as the look on now is, a row's
 * circle filled), and Continue under them, on once one is ticked, sends them together. [live]: false while it fades.
 */
@Composable
internal fun ChatOptions(input: ChatInput.Options, replyTo: String?, ink: Color, live: Boolean, onPick: (ChatOption) -> Unit, onPickAll: (List<String>) -> Unit) {
    var ticked by rememberSaveable(replyTo) { mutableStateOf(emptyList<String>()) }
    fun toggle(option: ChatOption) {
        ticked = if (option.id in ticked) ticked - option.id else ticked + option.id
    }
    val tiles = input.options.filter { it.image != null }
    val rows = input.options.filter { it.image == null }
    Column(Modifier.fillMaxWidth().testTag(OnboardingChatTags.OPTIONS), verticalArrangement = Arrangement.spacedBy(OnboardingChatSpec.optionGap)) {
        if (tiles.isNotEmpty()) {
            ChatImageTiles(tiles, ink, ticked = if (input.multiple) ticked else null, enabled = live) { option ->
                if (input.multiple) toggle(option) else onPick(option)
            }
        }
        rows.forEach { option ->
            OptionRow(
                option.label, ink, enabled = live, ticked = if (input.multiple) option.id in ticked else null,
                modifier = Modifier.testTag(ChatMediaTags.option(option.id)),
            ) { if (input.multiple) toggle(option) else onPick(option) }
        }
        if (input.multiple) {
            RoundButton(
                title = stringResource(R.string.common_continue),
                onClick = { onPickAll(input.options.map { it.id }.filter { it in ticked }) },
                enabled = live && ticked.isNotEmpty(),
                modifier = Modifier.fillMaxWidth().testTag(ChatMediaTags.CONTINUE),
            )
        }
    }
}

/**
 * Options with a picture: on the cards' ground ([agentBubble]) at the options' radius, [ChatMediaSpec.TILES_PER_ROW]
 * equal cells a row, each a square picture ([ChatImageView], cropped, radius 14) with its label under it in the theme
 * picker's 14/19, the ticked ones ([ticked], with several to pick) ringed in the ink 3 thick and 3 off and their label
 * semibold, as the theme picker's look on now.
 */
@Composable
private fun ChatImageTiles(options: List<ChatOption>, ink: Color, ticked: List<String>?, enabled: Boolean, onTap: (ChatOption) -> Unit) {
    val spec = ChatMediaSpec
    Column(
        Modifier
            .fillMaxWidth()
            .agentBubble(RoundedCornerShape(CloudSpec.rowRadius), ink)
            .padding(SetupStepCardSpec.lookPadding)
            .testTag(ChatMediaTags.TILES),
        verticalArrangement = Arrangement.spacedBy(spec.tileGap),
    ) {
        options.chunked(spec.TILES_PER_ROW).forEach { line ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(spec.tileGap)) {
                line.forEach { option ->
                    val on = ticked != null && option.id in ticked
                    val ring by animateDpAsState(if (on) spec.ring else 0.dp, tween(180), label = "ring")
                    val tap = if (ticked != null) {
                        Modifier.toggleable(value = on, enabled = enabled, role = Role.Checkbox) { onTap(option) }
                    } else {
                        Modifier.clickable(enabled = enabled, role = Role.Button) { onTap(option) }
                    }
                    Column(Modifier.weight(1f).then(tap).testTag(ChatMediaTags.tile(option.id)), horizontalAlignment = Alignment.CenterHorizontally) {
                        Box(Modifier.fillMaxWidth().aspectRatio(1f), contentAlignment = Alignment.Center) {
                            if (ring > 0.dp) Box(Modifier.fillMaxSize().border(ring, ink, RoundedCornerShape(spec.tileRadius + spec.ring * 2)))
                            val image = option.image ?: return@Box
                            ChatImageView(
                                image, "onboarding-chat/option/${option.id}/${image.key}", option.label,
                                Modifier.padding(spec.ring * 2).fillMaxSize().clip(RoundedCornerShape(spec.tileRadius)), crop = true,
                            )
                            if (on) {
                                Box(
                                    Modifier.align(Alignment.TopEnd).padding(spec.ring * 2 + 6.dp).size(spec.tick).clip(CircleShape).background(ink),
                                    contentAlignment = Alignment.Center,
                                ) { Icon(Ionicon.Checkmark, 14.dp, inverseInk(ink)) }
                            }
                        }
                        Spacer(Modifier.height(SetupStepCardSpec.nameGap))
                        Text(
                            option.label, style = SetupStepCardSpec.name.copy(fontWeight = if (on) FontWeight.SemiBold else FontWeight.Normal),
                            color = ink.copy(alpha = if (on || ticked == null) 1f else StartSpec.SECONDARY_ALPHA), maxLines = 1, overflow = TextOverflow.Ellipsis,
                            textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
                // A short last row keeps its cells the others' width.
                repeat(spec.TILES_PER_ROW - line.size) { Spacer(Modifier.weight(1f).heightIn(min = 1.dp)) }
            }
        }
    }
}

/** What stands on the ink: the gradient's other end. */
internal fun inverseInk(ink: Color): Color = if (ink == StartSpec.darkText) StartSpec.lightText else StartSpec.darkText
