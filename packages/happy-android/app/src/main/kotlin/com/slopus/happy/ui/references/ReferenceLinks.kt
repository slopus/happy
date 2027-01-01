package com.slopus.happy.ui.references

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.R
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.references.ReferenceReader
import com.slopus.happy.references.ReferenceWords
import com.slopus.happy.references.References
import com.slopus.happy.ui.artifacts.ArtifactRoute
import com.slopus.happy.ui.chat.BusyLinks
import com.slopus.happy.ui.chat.LocalBusyLinks
import com.slopus.happy.ui.connection.HappyLinks
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.messaging.openChannel

/**
 * Where the app's own links in a connection's screens go (iOS
 * ChatViewController's `open(link:)`), read from the link's own address: a
 * Happy URL or a share link naming what this connection holds opens it, an
 * artifact at the version it pinned, a vault, a computer, a repository, a channel, and a conversation as its
 * row would; an agent the reader has no access to says so and opens
 * nothing; a mention opens nothing; any other Happy URL or share link goes
 * to [HappyLinks], which says when its server isn't connected. Anything else
 * is the caller's.
 */
class ReferenceOpener(
    private val nav: NavHostController,
    private val connectionId: String,
    private val reader: ReferenceReader?,
    private val happyLinks: HappyLinks?,
    /** Whether the server a locked link names is this connection: it reads as one of its own. */
    private val here: (com.slopus.happy.agent.HappyUrl) -> Boolean = { false },
) {
    /** True when [url] was the app's, opened or not; false for any other address. */
    fun open(url: String): Boolean {
        resolve(url)?.let {
            open(it)
            return true
        }
        if (HappyReferences.mention(url)) return true
        return happyLinks?.open(url, connectionId) ?: HappyReferences.opensInApp(url)
    }

    /** Whether a tap on [url] opens anything here: an address that isn't the app's does; a Happy URL or share link as [HappyLinks.opens] says. */
    fun opens(url: String): Boolean = when {
        HappyReferences.mention(url) -> false
        resolve(url) != null -> true
        HappyReferences.opensInApp(url) -> happyLinks?.opens(url, connectionId) == true
        else -> true
    }

    /** The reference [url] names when this connection holds it ([References.resolve]): an in-app link. */
    fun resolve(url: String): HappyReferences.Reference? = (reader?.references?.value ?: References()).resolve(url, here)

    /** Whether [url] names a conversation of this connection's whose work runs now ([References.busy]). */
    fun busy(url: String, references: References, busy: Set<String>): Boolean = references.busy(url, here, busy)

    /** What [reference] names, over this screen. */
    fun open(reference: HappyReferences.Reference) {
        val references = reader?.references?.value ?: References()
        if (reference.kind == "artifact") {
            // Still being read, the viewer reads it itself.
            val known = when (val read = references.artifacts[reference.id]) {
                is References.Artifact.Active -> read
                null -> {
                    reader?.readArtifacts(listOf(reference.id))
                    References.Artifact.Active("", "", 1)
                }
                else -> return
            }
            nav.navigate(
                ArtifactRoute(
                    connectionId, reference.id,
                    version = reference.version ?: known.latestVersion,
                    type = known.type,
                    title = known.title,
                    followsLatest = reference.version == null,
                    pinned = reference.version != null,
                ),
            )
            return
        }
        if (reference.kind == "channel") {
            if (reference.id in references.channels) nav.openChannel(connectionId, reference.id)
            return
        }
        if (reference.kind == "quest") {
            if (references.quest(reference.id) != null) nav.openConversation(connectionId, reference.id)
            return
        }
        if (reference.kind == "vault" || reference.kind == "surface" && references.cloud) {
            // Under an old link's ID may be a channel or DM the reader is in, or the artifact a document became.
            if (reference.kind == "surface" && reference.id in references.surfaces) return nav.openChannel(connectionId, reference.id)
            if (reference.kind == "surface" && references.artifacts[reference.id] is References.Artifact.Active) return open(reference.copy(kind = "artifact"))
            val name = references.vaults[reference.id] ?: return
            nav.navigate(com.slopus.happy.ui.vaults.VaultRoute(connectionId, reference.id, name))
            return
        }
        if (reference.kind == "computer" || reference.kind == "repository") {
            // Pages of the server's settings, which [HappyLinks] opens.
            val kind = if (reference.kind == "computer") HappyReferenceKind.Computer else HappyReferenceKind.Repository
            happyLinks?.open(HappyUrls.format(HappyLink.Reference(kind, reference.id)), connectionId)
            return
        }
        if (reference.kind == "surface") {
            val name = references.surfaces[reference.id] ?: return
            nav.navigate(com.slopus.happy.ui.surfaces.SurfaceRoute(connectionId, reference.id, name))
            return
        }
        if (reference.kind == "agent" && references.agentTitles[reference.id] == References.AgentTitle.Private) {
            android.widget.Toast.makeText(nav.context, R.string.reference_no_access_agent_note, android.widget.Toast.LENGTH_SHORT).show()
            return
        }
        val entity = references.entity(reference) ?: return
        nav.openConversation(connectionId, entity.agentId)
    }
}

/** The words references read as where nothing names them, in the app's language. */
@Composable
fun rememberReferenceWords(): ReferenceWords {
    val resources = androidx.compose.ui.platform.LocalResources.current
    val configuration = androidx.compose.ui.platform.LocalConfiguration.current
    return remember(resources, configuration) { referenceWords(resources) }
}

/** [rememberReferenceWords] outside a composition: a notification's. */
fun referenceWords(resources: android.content.res.Resources): ReferenceWords {
    val kinds = mapOf(
        "artifact" to resources.getString(R.string.reference_unavailable_artifact),
        "agent" to resources.getString(R.string.reference_unavailable_agent),
        "workspace" to resources.getString(R.string.reference_unavailable_workspace),
        "project" to resources.getString(R.string.reference_unavailable_project),
        "quest" to resources.getString(R.string.reference_unavailable_quest),
        "service" to resources.getString(R.string.reference_unavailable_service),
        "user" to resources.getString(R.string.reference_unavailable_user),
        "surface" to resources.getString(R.string.reference_unavailable_surface),
        "vault" to resources.getString(R.string.reference_unavailable_vault),
        "channel" to resources.getString(R.string.reference_unavailable_channel),
        "computer" to resources.getString(R.string.reference_unavailable_computer),
        "repository" to resources.getString(R.string.reference_unavailable_repository),
    )
    return ReferenceWords(
        artifact = resources.getString(R.string.reference_artifact),
        untitledArtifact = resources.getString(R.string.artifact_untitled),
        untitledAgent = resources.getString(R.string.reference_untitled_agent),
        untitledWorkspace = resources.getString(R.string.reference_untitled_workspace),
        subagent = resources.getString(R.string.agent_page_subagent),
        unavailableKinds = kinds,
        unavailableReference = resources.getString(R.string.reference_unavailable),
        untitledSurface = resources.getString(R.string.document_untitled),
        noAccessAgent = resources.getString(R.string.reference_no_access_agent),
        reading = mapOf("computer" to resources.getString(R.string.reference_computer), "repository" to resources.getString(R.string.reference_repository)),
    )
}

/**
 * Links under [content] to a conversation of [opener]'s connection that
 * works now shimmer ([LocalBusyLinks]), following [reader] as turns start
 * and end.
 */
@Composable
fun ProvideBusyLinks(opener: ReferenceOpener, reader: ReferenceReader, content: @Composable () -> Unit) {
    val references by reader.references.collectAsStateWithLifecycle()
    val busy by reader.busy.collectAsStateWithLifecycle()
    val links = remember(opener, references, busy) { BusyLinks { url -> opener.busy(url, references, busy) } }
    CompositionLocalProvider(LocalBusyLinks provides links, content = content)
}

/** Gives [reader] the app's words, before the rows that read them are built, and again when the language changes. */
@Composable
fun ProvideReferenceWords(reader: ReferenceReader) {
    val words = rememberReferenceWords()
    SideEffect { reader.setWords(words) }
}
