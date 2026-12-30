package com.slopus.happy.ui.genui

import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.slopus.happy.artifacts.ArtifactMedia
import com.slopus.happy.artifacts.ArtifactMediaItem
import com.slopus.happy.connection.whileStarted
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.GenUiActions
import com.slopus.happy.genui.GenUiCapabilities
import com.slopus.happy.genui.GenUiHostKind
import com.slopus.happy.genui.Element
import com.slopus.happy.genui.GenUiMessage
import com.slopus.happy.genui.RenderDocument
import com.slopus.happy.ui.artifacts.ArtifactUi
import com.slopus.happy.ui.components.LocalLinkReturns
import com.slopus.happy.ui.home.copyToClipboard
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth

object GenUiArtifactTags {
    const val SCREEN = "genui.artifact"
}

/**
 * Runs what a Gen UI version's controls ask for, as if the person had done
 * it (desktop's `genUiInlineHostCreate`): `open` opens an https address or a Happy link,
 * `copy` copies, `message` goes to [onMessage] where there is a
 * conversation to send it to (a task's own), `secret` (a Happy Agent computer) and
 * `cluster_secret` (a Happy Cloud one) open [secrets]' form, `plugin`
 * opens [onPlugin], with a token from [results] where the tap is to submit
 * the element once its plugin is set up, `billing` opens [onBilling]
 * (Billing, or Settings where it isn't offered); [results] also mark the secret
 * and plugin elements. Which others may run at all is [GenUiActions.enabled]:
 * the secret actions need the version's origin agent, the secret
 * actions a computer that reports `artifactSecretActions`, `plugin` one
 * that reports `plugins`; `tool` and anything unknown are drawn disabled.
 * Pictures are the version's own files, read through [media]; a tap on
 * one opens the viewer on its group. `handbook_apply` publishes a review
 * card's pages through [results], for a reader who may apply every one
 * ([GenUiActions.mayApply]; see [genUiArtifactDocument]).
 */
@Composable
fun rememberGenUiArtifactHost(
    ui: ArtifactUi.GenUi,
    media: ArtifactMedia,
    onOpenWeb: (String) -> Unit,
    onView: (items: List<ArtifactMediaItem>, index: Int) -> Unit,
    onMessage: ((String) -> Unit)? = null,
    secrets: GenUiSecretForm? = null,
    /**
     * Opens a plugin's page, with the token its page submits the element
     * with (null: nothing is submitted); null where the computer doesn't
     * report `capabilities.plugins`.
     */
    onPlugin: ((plugin: Action.Plugin, submit: String?) -> Unit)? = null,
    /** The version's action results, and where a tapped `plugin` element begins its submission; null where there is no computer. */
    results: GenUiResults? = null,
    /** Opens the connection's Billing (or Settings, where it isn't offered); null where there is no connection. */
    onBilling: (() -> Unit)? = null,
    /** Opens a computer link through its computer, preferring the agent given; null where the server's links are off. */
    onOpenComputer: ((link: com.slopus.happy.links.PlaceLink.Computer, agentId: String?) -> Unit)? = null,
): GenUiHost {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val returns = LocalLinkReturns.current
    val open by rememberUpdatedState(onOpenWeb)
    val view by rememberUpdatedState(onView)
    val message by rememberUpdatedState(onMessage)
    val plugin by rememberUpdatedState(onPlugin)
    val billing by rememberUpdatedState(onBilling)
    val openComputer by rememberUpdatedState(onOpenComputer)
    val links = onOpenComputer != null
    val sends = onMessage != null
    val plugins = onPlugin != null
    val bills = onBilling != null
    return remember(ui, media, sends, secrets, plugins, links, results, bills, lifecycle, returns) {
        GenUiHost(
            onAction = { key, action ->
                when (action) {
                    // A Happy link goes where the screen's links go ([onOpenWeb] tries the app's own first).
                    is Action.Open -> if (isHttps(action.url) || GenUiMessage.happyLink(action.url)) open(action.url)
                    is Action.OpenLink -> openComputer?.invoke(action.link, ui.origin)
                    is Action.Copy -> copyToClipboard(context, action.text)
                    is Action.Message -> message?.invoke(action.text)
                    is Action.Secret -> secrets?.open(key, action)
                    is Action.Plugin -> plugin?.invoke(action, results?.beginPlugin(key, action))
                    is Action.ClusterSecret -> secrets?.open(key, action)
                    is Action.Billing -> billing?.invoke()
                    is Action.HandbookApply -> results?.approveHandbook(key)
                    is Action.Tool, is Action.Submit, is Action.Unsupported -> Unit
                }
            },
            onView = { _, viewer ->
                ui.document.viewerPages(viewer) { ui.pictures[it.file] }?.let { (items, index) -> view(items, index) }
            },
            supports = { action ->
                // Read in composition, so the button enables once the computer's health has said.
                val capabilities = GenUiCapabilities(secretActions = secrets?.served == true, plugins = plugins, links = links)
                // A message goes to the host's conversation, whoever made the version.
                if (action is Action.Message) sends
                else GenUiActions.enabled(action, secrets?.host ?: GenUiHostKind.HappyAgent, origin = ui.origin != null, capabilities) && when (action) {
                    is Action.Open -> isHttps(action.url) || GenUiMessage.happyLink(action.url)
                    is Action.Secret, is Action.ClusterSecret -> secrets != null
                    is Action.Billing -> bills
                    // Held until the reader's rights are read, then only for one who may apply every page.
                    is Action.HandbookApply -> results != null && GenUiActions.mayApply(action.pages, results.api.handbookRights) == true
                    else -> true
                }
            },
            cached = { path -> ui.pictures[path]?.let { media.cached(it.key) } },
            load = { path -> ui.pictures[path]?.let { lifecycle.whileStarted { media.await(it.key, returns) } } },
            key = { path -> ui.pictures[path]?.key },
            mark = { key -> results?.mark(key) },
            handbook = { key -> results?.handbook(key) },
            usesLocalSave = { action -> action is Action.Secret || (action is Action.ClusterSecret && results?.on != true) },
            repeatChoice = { action -> results?.on == true && (action is Action.Plugin || action is Action.ClusterSecret) },
        )
    }
}

/**
 * [ui]'s document as this reader sees it. Everyone sees what a handbook
 * review proposes; only who may apply every page is offered its approval,
 * which is held disabled while their rights are read (`GET /v0/handbook`)
 * and kept once applied. Without an origin agent or [results] it stays,
 * disabled.
 */
@Composable
fun genUiArtifactDocument(ui: ArtifactUi.GenUi, results: GenUiResults?): RenderDocument {
    val approval = remember(ui.document) {
        ui.document.elements.entries.firstNotNullOfOrNull { (key, e) ->
            ((e as? Element.Button)?.action as? Action.HandbookApply ?: (e as? Element.Press)?.action as? Action.HandbookApply)?.let { key to it.pages }
        }
    }
    if (approval == null || results == null || ui.origin == null) return ui.document
    LaunchedEffect(results.api) { results.api.readHandbookRights() }
    val may = GenUiActions.mayApply(approval.second, results.api.handbookRights)
    val hidden = may == false && results.handbook(approval.first) != HandbookPress.Applied
    return remember(ui.document, hidden) { if (hidden) GenUiActions.withoutHandbookApproval(ui.document) else ui.document }
}

/** The model wrote these addresses: only https opens. */
internal fun isHttps(url: String): Boolean = runCatching { Uri.parse(url).scheme.equals("https", ignoreCase = true) }.getOrDefault(false)

/** A Gen UI version on the artifact screen: the block in the reading column, scrolling. */
@Composable
fun GenUiArtifactView(ui: ArtifactUi.GenUi, host: GenUiHost, state: GenUiState, modifier: Modifier = Modifier, document: RenderDocument = ui.document) {
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag(GenUiArtifactTags.SCREEN), horizontalAlignment = Alignment.CenterHorizontally) {
        GenUiView(document, Modifier.contentMaxWidth(LocalWindowLayout.current).fillMaxWidth().padding(vertical = 16.dp), host, state)
        Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars))
    }
}
