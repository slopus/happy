package com.slopus.happy.ui.genui

import androidx.compose.runtime.Stable
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.artifacts.ArtifactFile
import com.slopus.happy.artifacts.ArtifactMedia
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.artifacts.ArtifactVersion
import com.slopus.happy.artifacts.Extent
import com.slopus.happy.conversation.HeldConversations
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.Element
import com.slopus.happy.genui.GenUi
import com.slopus.happy.ui.artifacts.ArtifactUi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext

/** API.md: a render document is at most 4 MiB. */
private const val RENDER_LIMIT = 4L * 1024 * 1024

/**
 * [version]'s render document, read from [render] and parsed off the main
 * thread, and every picture it names that the version holds, sized from the
 * document so the viewer opens at its shape. A picture the version lacks
 * keeps its placeholder.
 */
suspend fun readGenUi(
    files: ArtifactClient,
    version: ArtifactVersion,
    render: ArtifactFile,
    media: ArtifactMedia,
    label: (path: String) -> String,
): ArtifactUi.GenUi {
    val body = files.bytes(media.source, version.number, render.path, limit = RENDER_LIMIT)
    val document = withContext(Dispatchers.Default) { GenUi.parse(String(body, Charsets.UTF_8)) }
    val named = document.elements.values.filterIsInstance<Element.Image>().map { Triple(it.file, it.alt, Extent(it.width.toDouble(), it.height.toDouble())) } +
        document.viewers.values.flatten().map { Triple(it.file, it.caption ?: it.alt, Extent(it.width.toDouble(), it.height.toDouble())) }
    val pictures = named.mapNotNull { (path, alt, size) ->
        val file = version.file(path)?.takeIf { it.isVisual && !it.isVideo } ?: return@mapNotNull null
        val item = media.media(file, alt.ifEmpty { label(path) })
        if (size.width > 0 && size.height > 0 && item.key !in media.sizes) media.sizes[item.key] = size
        path to item
    }.toMap()
    // What is done on a task's card is its own agent's, whichever agent wrote the version: its readers may not see that one.
    val origin = when (val source = media.source) {
        is ArtifactSource.Task -> source.id
        is ArtifactSource.Catalog -> version.origin
    }
    return ArtifactUi.GenUi(version.number, document, pictures, origin)
}

/**
 * What a conversation's `gen_ui` tool results act through
 * ([GenUiMessageBlock]): the person's next message, a web address, a
 * plugin's page, Billing, and the action results the computer reports.
 */
@Stable
class GenUiInline(
    private val client: AgentClient,
    /** The conversation's agent. */
    val agentId: String,
    /** Sends words as the person's next message in this conversation. */
    val onMessage: (String) -> Unit,
    /** An https address a block opened. */
    val onOpenWeb: (String) -> Unit,
    /** Whether the computer reports `capabilities.plugins`, so a `plugin` button runs. */
    val plugins: StateFlow<Boolean> = MutableStateFlow(false),
    /** Opens a plugin's page, with the token its page submits the element with (null: none). */
    val onOpenPlugin: (plugin: Action.Plugin, submit: String?) -> Unit = { _, _ -> },
    /** Opens the connection's Billing (or Settings, where it isn't offered); null leaves `billing` disabled. */
    val onOpenBilling: (() -> Unit)? = null,
    /** The connection's loaded conversations: an action's result shows at once in its origin agent's. */
    conversations: HeldConversations? = null,
    /** Opens a Happy link a block opened, as the chat's own links open; false where it opens nothing here. */
    val onOpenLink: (String) -> Boolean = { false },
    /** Whether [onOpenLink] opens [url] at all; a block draws a Happy link it doesn't open disabled. */
    val opensLink: (String) -> Boolean = { false },
    /** Whether the server's links are on, so an `open_link` button runs. */
    val links: StateFlow<Boolean> = MutableStateFlow(false),
    /** Opens a computer link a block opened, through its computer. */
    val onOpenComputer: (com.slopus.happy.links.PlaceLink.Computer) -> Unit = {},
) {
    /** Choice state scoped to this connection, conversation and tool result; no artifact is read. */
    fun messageState(identity: String): GenUiState = GenUiState.message(client, agentId, identity)

    /** Where action results are read. */
    val actions = GenUiActionApi(client, conversations)

    /** Where a recorded inline card's secret form saves (`request_secret`'s). */
    val secrets = GenUiSecretApi(client)

    /** Where a `gen_ui` call's form is sent (FORMS.md). */
    val forms = GenUiFormApi(client)
}
