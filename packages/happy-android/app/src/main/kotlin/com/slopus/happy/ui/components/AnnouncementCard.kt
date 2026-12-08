package com.slopus.happy.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.theme.HappyTheme

/** A flat Home card with an optional leading mark, 12 dp spacing, and an independent 48 dp dismissal target. */
@Composable
fun AnnouncementCard(
    title: String,
    body: String,
    onAction: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    mark: (@Composable () -> Unit)? = null,
) {
    val colors = HappyTheme.colors
    Row(
        modifier = modifier.fillMaxWidth()
            .semantics { liveRegion = LiveRegionMode.Polite }
            .clip(RoundedCornerShape(HomeCardSpec.radius))
            .background(colors.surfaceHigh),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.weight(1f).clickable(role = Role.Button, onClick = onAction).padding(start = 12.dp, top = 12.dp, bottom = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            mark?.invoke()
            Column(Modifier.weight(1f)) {
                Text(title, color = colors.text, style = MaterialTheme.typography.titleSmall)
                Text(body, color = colors.textLink, style = MaterialTheme.typography.bodyMedium)
            }
        }
        Box(Modifier.size(48.dp).clickable(role = Role.Button, onClick = onDismiss), contentAlignment = Alignment.Center) {
            Icon(Ionicon.Close, 28.dp, colors.textSecondary, contentDescription = stringResource(R.string.agent_question_dismiss))
        }
    }
}
