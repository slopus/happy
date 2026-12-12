package com.slopus.happy.ui.conversation

import android.content.Context
import android.net.Uri
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import com.slopus.happy.R
import com.slopus.happy.conversation.AgentRequest
import com.slopus.happy.conversation.DevPreview
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch

internal val LocalPreviews = staticCompositionLocalOf<PreviewOpener?> { null }

/** One launch at a time across the chat, cancelled as soon as its page loses focus. */
internal class PreviewOpener(
    private val scope: CoroutineScope,
    private val request: AgentRequest,
    private val current: () -> Boolean,
    private val browse: (String) -> Unit,
) {
    private var job: Job? = null
    var opening by mutableStateOf<String?>(null)
        private set
    var failure by mutableStateOf<Pair<String, DevPreview.Problem>?>(null)
        private set

    fun open(key: String, preview: DevPreview) {
        if (opening != null || !current()) return
        opening = key
        failure = null
        job = scope.launch {
            val problem = try {
                preview.open(request, current, browse)
            } catch (e: CancellationException) {
                ensureActive()
                DevPreview.Problem.Unavailable
            } catch (_: Exception) {
                // Neither a transport error nor a failed intent may echo a credential.
                DevPreview.Problem.Unavailable
            }
            ensureActive()
            if (problem != null && current()) failure = key to problem
            opening = null
        }
    }

    fun pause() {
        job?.cancel()
        job = null
        opening = null
    }
}

/** A full-width 50dp pill below the tool line, with the chat's 16dp sides and 6dp vertical insets. */
@Composable
internal fun PreviewAction(key: String, preview: DevPreview, opener: PreviewOpener, modifier: Modifier) {
    Column(modifier.padding(horizontal = ConversationRowSpec.marginHorizontal, vertical = ConversationRowSpec.marginVertical)) {
        RoundButton(
            stringResource(R.string.conversation_preview_open, preview.port.toString()),
            onClick = { opener.open(key, preview) },
            modifier = Modifier.testTag("conversation.preview"),
            loading = opener.opening == key,
            enabled = opener.opening == null || opener.opening == key,
            loadingTitle = stringResource(R.string.conversation_media_reading),
        )
        opener.failure?.takeIf { it.first == key }?.let { (_, problem) ->
            val message = when (problem) {
                DevPreview.Problem.Offline -> R.string.conversation_preview_offline
                DevPreview.Problem.Upgrade -> R.string.conversation_preview_upgrade
                DevPreview.Problem.NoComputer -> R.string.conversation_preview_no_computer
                DevPreview.Problem.Unavailable -> R.string.conversation_preview_unavailable
            }
            Text(stringResource(message), color = HappyTheme.colors.textDestructive, style = ConversationRowSpec.body)
        }
    }
}

/** Never send the fragment to a deep-link handler or the agent's proxy browser. */
internal fun openPreviewTab(context: Context, url: String, dark: Boolean) {
    val browser = checkNotNull(CustomTabsClient.getPackageName(context, listOf("com.android.chrome")))
    val tab = CustomTabsIntent.Builder()
        .setEphemeralBrowsingEnabled(true)
        .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
        .setColorScheme(if (dark) CustomTabsIntent.COLOR_SCHEME_DARK else CustomTabsIntent.COLOR_SCHEME_LIGHT)
        .build()
    tab.intent.setPackage(browser)
    tab.launchUrl(context, Uri.parse(url))
}
