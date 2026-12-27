package com.slopus.happy.ui.content

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalResources
import com.slopus.happy.R
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.content.ContentKind
import com.slopus.happy.conversation.NewTask
import com.slopus.happy.text.errorText
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Makes a task with an empty content of a kind, one at a time however fast it
 * is asked, and tells [onCreated] its agent. What couldn't be made is said,
 * and asked again keeps its IDs, so a lost answer never makes two.
 */
@Composable
internal fun rememberContentCreation(session: AgentSession, onCreated: (agentId: String) -> Unit): (ContentKind) -> Unit {
    val scope = rememberCoroutineScope()
    val resources = LocalResources.current
    val created by rememberUpdatedState(onCreated)
    var failed by remember { mutableStateOf<Alert?>(null) }
    val ids = remember(session) { HashMap<ContentKind, NewTask>() }
    var making by remember { mutableStateOf(false) }
    failed?.let { HappyAlert(it) { failed = null } }
    return remember(session, resources) {
        { kind ->
            if (!making) {
                making = true
                scope.launch(Dispatchers.Main.immediate) {
                    val made = try {
                        session.createContent(kind, ids.getOrPut(kind) { NewTask(AgentClient.newId(), AgentClient.newId(), AgentClient.newId(), AgentClient.newId()) })
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        failed = Alert(resources.getString(R.string.content_create_failed), resources.errorText(e), listOf(AlertButton(resources.getString(R.string.common_ok))))
                        null
                    } finally {
                        making = false
                    }
                    if (made != null) {
                        ids.remove(kind)
                        created(made)
                    }
                }
            }
        }
    }
}
