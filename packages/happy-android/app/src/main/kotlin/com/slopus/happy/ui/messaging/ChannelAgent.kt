package com.slopus.happy.ui.messaging

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.Dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.messaging.HappyAgent
import com.slopus.happy.ui.connection.chiefFace

/**
 * What members' @happy agents are called and wear in a channel: the server's
 * Chief of Staff's [name] and [icon], live; without an icon, its built-in
 * picture. Only what is shown: [HappyAgent.TOKEN] summons it whatever it is called.
 */
@Immutable
data class ChannelAgent(val name: String = HappyAgent.NAME, val icon: EntityIcon? = null) {
    companion object {
        fun of(name: String?, catalog: AgentCatalog): ChannelAgent =
            ChannelAgent(name?.trim()?.ifEmpty { null } ?: HappyAgent.NAME, catalog.chiefOfStaffIcon())
    }
}

/** The [ChannelAgent] of the server the page is on. */
val LocalChannelAgent = compositionLocalOf { ChannelAgent() }

@Composable
fun rememberChannelAgent(session: AgentSession): ChannelAgent {
    val name by session.chiefOfStaffName.collectAsStateWithLifecycle()
    val catalog by session.catalog.collectAsStateWithLifecycle()
    return remember(name, catalog) { ChannelAgent.of(name, catalog) }
}

/** The agent's face, round, [size] wide. */
@Composable
internal fun ChannelAgentFace(size: Dp) = chiefFace(LocalChannelAgent.current.icon)(size)
