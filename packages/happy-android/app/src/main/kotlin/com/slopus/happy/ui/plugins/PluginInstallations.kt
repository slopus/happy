package com.slopus.happy.ui.plugins

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.Plugin
import com.slopus.happy.plugins.PluginInstallation
import com.slopus.happy.plugins.PluginSharing
import com.slopus.happy.plugins.PluginsSnapshot
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.PersonMark
import com.slopus.happy.ui.theme.HappyTheme

/** Sizes of the installations card on a plugin's page. */
object InstallationsSpec {
    val mark = 40.dp
    /** The face heading a person's group. */
    val face = 24.dp
    val gap = 12.dp
    val rowHeight = 64.dp
    val dot = 8.dp
    /** The most of a row its status takes. */
    val status = 128.dp
}

/**
 * Every installation of [plugin] the person knows of: the team's, then a
 * group for each person with their own, the reader's first as "Name (you)".
 * A row leads with what the integration is; who connected it is under it, or
 * heads the group when it is a person's own. Others' own are only told to
 * people who manage plugins. A row the person may change opens it ([onOpen]).
 */
@Composable
internal fun Installations(plugin: Plugin, snapshot: PluginsSnapshot, people: Map<String, TeamUser>, onOpen: (PluginInstallation) -> Unit) {
    val (team, mine, others) = snapshot.groupsOf(plugin.key)
    if (team.isNotEmpty()) {
        GroupHeading(stringResource(R.string.plugins_whole_team))
        team.forEachIndexed { index, installation ->
            InstallationRow(
                plugin, installation, connectorWords(installation, mine.firstOrNull()?.ownerUserId, people), last = index == team.lastIndex,
                onClick = if (snapshot.mayChange(installation)) ({ onOpen(installation) }) else null,
            )
        }
    }
    if (mine.isNotEmpty()) {
        val userId = mine.first().ownerUserId.orEmpty()
        val me = people[userId]
        if (team.isNotEmpty()) Divider(0.dp)
        GroupHeading(me?.name?.takeIf { it.isNotBlank() }?.let { stringResource(R.string.cloud_members_you, it) } ?: stringResource(R.string.messaging_you)) {
            PersonMark(userId, me?.photo, InstallationsSpec.face)
        }
        mine.forEachIndexed { index, installation -> InstallationRow(plugin, installation, null, last = index == mine.lastIndex) { onOpen(installation) } }
    }
    others.forEachIndexed { at, person ->
        if (at > 0 || team.isNotEmpty() || mine.isNotEmpty()) Divider(0.dp)
        GroupHeading(person.name ?: stringResource(R.string.plugins_some_member)) {
            PersonMark(person.userId, people[person.userId]?.photo, InstallationsSpec.face)
        }
        person.installations.forEachIndexed { index, other ->
            val shown = PluginInstallation(
                id = "${other.userId}.$index", pluginKey = other.pluginKey, name = plugin.name, ordinal = 1, label = other.label, status = other.status,
                authMethod = null, image = null, available = true, presentedName = other.presentedName, ownerUserId = other.userId, enabled = other.enabled,
                connectedTo = other.connectedTo,
            )
            InstallationRow(plugin, shown, null, last = index == person.installations.lastIndex, onClick = null)
        }
    }
}

/** Who connected the team's installation, or added it while it has no connection. */
@Composable
private fun connectorWords(installation: PluginInstallation, me: String?, people: Map<String, TeamUser>): String? {
    val by = installation.connectedBy ?: return null
    val known = people[by.userId]?.name?.takeIf { it.isNotBlank() } ?: by.name
    val name = if (by.userId == me) stringResource(R.string.cloud_members_you, known) else known
    val connected = installation.status == InstallationStatus.Active && installation.connectedTo.isNotEmpty()
    return stringResource(if (connected) R.string.plugins_connected_by else R.string.plugins_added_by, name)
}

@Composable
private fun statusDot(status: InstallationStatus, on: Boolean): Color {
    val colors = HappyTheme.colors
    return when {
        !on || status == InstallationStatus.Installing -> colors.textSecondary
        status == InstallationStatus.Active -> colors.success
        status is InstallationStatus.Failed -> colors.textDestructive
        else -> attentionColors().ink
    }
}

/** Whose the rows under it are, led by the person's face for one person's own. */
@Composable
private fun GroupHeading(text: String, face: (@Composable () -> Unit)? = null) {
    Row(Modifier.padding(horizontal = 16.dp).padding(top = 14.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        if (face != null) {
            face()
            Spacer(Modifier.width(8.dp))
        }
        Text(
            text,
            style = StoreSpec.groupCount,
            color = HappyTheme.colors.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.semantics { heading() },
        )
    }
}

/** What one installation is, who connected it ([by]) and to where, and where it stands. */
@Composable
private fun InstallationRow(plugin: Plugin, installation: PluginInstallation, by: String?, last: Boolean, onClick: (() -> Unit)?) {
    val colors = HappyTheme.colors
    val name = installation.integrationName
    val details = listOfNotNull(
        listOfNotNull(installation.label.takeIf { it != name }, by).joinToString(" · ").takeIf { it.isNotEmpty() },
        installation.connectedTo.joinToString(", ").takeIf { it.isNotEmpty() }
            ?: if (installation.status == InstallationStatus.Active) null else stringResource(R.string.plugins_not_connected_yet),
    )
    Row(
        Modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier.semantics(mergeDescendants = true) {})
            .heightIn(min = InstallationsSpec.rowHeight)
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .testTag(PluginsTags.installation(installation.id)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PluginIcon(plugin.image, InstallationsSpec.mark)
        Spacer(Modifier.width(InstallationsSpec.gap))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(name, style = StoreSpec.groupTitle, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            details.forEach { Text(it, style = StoreSpec.groupCount, color = colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
        Spacer(Modifier.width(InstallationsSpec.gap))
        Row(Modifier.widthIn(max = InstallationsSpec.status), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(InstallationsSpec.dot).clip(RoundedCornerShape(50)).background(statusDot(installation.status, installation.enabled && installation.available)))
            Spacer(Modifier.width(6.dp))
            Text(
                if (installation.enabled) statusWords(installation) else stringResource(R.string.plugins_off),
                style = StoreSpec.groupCount, color = colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
        }
        // Every row keeps the chevron's room, so the states line up.
        Box(Modifier.padding(start = 4.dp).size(16.dp)) {
            if (onClick != null) Icon(Ionicon.ChevronForward, 16.dp, colors.textSecondary)
        }
    }
    if (!last) Divider(16.dp + InstallationsSpec.mark + InstallationsSpec.gap)
}

/** Who a plugin's installations are for, before one is made. */
@Composable
internal fun whoWords(plugin: Plugin): String = stringResource(
    when (plugin.sharing) {
        PluginSharing.Team -> R.string.plugins_note_team
        PluginSharing.Private -> R.string.plugins_note_private
        PluginSharing.PrivateOnly -> R.string.plugins_note_private_only
        PluginSharing.TeamOnly, null -> R.string.plugins_note_install
    },
)

/** Whose account agents will act as, said before anyone signs in. */
@Composable
internal fun setupWords(installation: PluginInstallation): String = stringResource(if (installation.own) R.string.plugins_setup_mine else R.string.plugins_setup_team)

/**
 * Whose a new installation is, asked where the plugin leaves it open and
 * the person may make either: just theirs, or the team's, whose agents
 * then all act as the account signed in with. The plugin's own default first.
 */
@Composable
internal fun whoseAlert(plugin: Plugin, onPick: (own: Boolean) -> Unit): Alert {
    val mine = Triple(stringResource(R.string.plugins_just_for_me), stringResource(R.string.plugins_just_for_me_summary), true)
    val team = Triple(stringResource(R.string.plugins_for_the_team), stringResource(R.string.plugins_for_the_team_summary), false)
    val choices = if (plugin.sharing == PluginSharing.Private) listOf(mine, team) else listOf(team, mine)
    return Alert(
        stringResource(R.string.plugins_who_for),
        choices.joinToString("\n\n") { (title, summary, _) -> "$title: $summary" },
        listOf(AlertButton(stringResource(R.string.common_cancel))) + choices.map { (title, _, own) -> AlertButton(title) { onPick(own) } },
    )
}
