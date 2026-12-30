package com.slopus.happy.ui.connection

import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.search.SearchScope
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object SearchScopeTags {
    const val ROW = "searchScopes"
    fun scope(scope: SearchScope) = "searchScopes.${scope.name}"
    /** The part of it that is drawn, inside its 48 target. */
    fun pill(scope: SearchScope) = "searchScopes.${scope.name}.pill"
}

object SearchScopeSpec {
    /** What a finger gets; the pill inside is [pill]. */
    val target = 48.dp
    val pill = 32.dp
    val pillPadding = 14.dp
    private val textRoom = 6.dp
    /** How much of its neighbour shows beside the one scrolled into view, so there is seen to be more. */
    val peek = 40.dp
    val text = happyTextStyle(fontSize = 14, lineHeight = 20, weight = FontWeight.Medium)

    private fun pillHeight(density: Density): Dp = with(density) { maxOf(pill, text.fontSize.toDp() * (text.lineHeight.value / text.fontSize.value) + textRoom * 2) }

    @Composable
    fun pillHeight(): Dp = pillHeight(LocalDensity.current)

    /** The row's height: a finger's 48, more where large text needs it. */
    @Composable
    fun height(): Dp = pillHeight() + (target - pill)
}

/**
 * What the open search looks in, right under its field (desktop's palette
 * tabs, in its order and words): [scope] on a quiet pill, the others plain
 * words, in one row that scrolls sideways where they don't fit. Its first
 * pill starts where the field does. Each is 48 high to the finger; the
 * one picked comes wholly into view with a little of what is beside it.
 * Picking never takes the focus, so the query and the keyboard stay.
 */
@Composable
fun SearchScopeRow(scope: SearchScope, onScope: (SearchScope) -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val label = stringResource(R.string.search_scope_label)
    val haptics = LocalHapticFeedback.current
    Box(
        // Its own ground, touches included: nothing under it is seen or tapped through it.
        modifier.fillMaxWidth().height(SearchScopeSpec.height()).background(HappyTheme.colors.surface).pointerInput(Unit) {}.testTag(SearchScopeTags.ROW),
        contentAlignment = Alignment.TopCenter,
    ) {
        Row(
            Modifier
                .contentMaxWidth(LocalWindowLayout.current)
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = HomeSearchSpec.side)
                .selectableGroup()
                .semantics { contentDescription = label },
        ) {
            for (each in SearchScope.entries) {
                ScopeTab(each, picked = each == scope, enabled = enabled) {
                    if (each != scope) {
                        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                        onScope(each)
                    }
                }
            }
        }
    }
}

@Composable
private fun ScopeTab(scope: SearchScope, picked: Boolean, enabled: Boolean, onPick: () -> Unit) {
    val colors = HappyTheme.colors
    val interactions = remember { MutableInteractionSource() }
    val view = remember { BringIntoViewRequester() }
    var size by remember { mutableStateOf(IntSize.Zero) }
    val peek = with(LocalDensity.current) { SearchScopeSpec.peek.toPx() }
    // Once it is laid out, and again as its words grow.
    LaunchedEffect(picked, size, peek) {
        if (picked && size != IntSize.Zero) view.bringIntoView(Rect(-peek, 0f, size.width + peek, size.height.toFloat()))
    }
    Box(
        Modifier
            .bringIntoViewRequester(view)
            .onSizeChanged { size = it }
            .height(SearchScopeSpec.height())
            .widthIn(min = SearchScopeSpec.target)
            .selectable(selected = picked, interactionSource = interactions, indication = null, enabled = enabled, role = Role.Tab, onClick = onPick)
            .testTag(SearchScopeTags.scope(scope)),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .testTag(SearchScopeTags.pill(scope))
                .height(SearchScopeSpec.pillHeight())
                .widthIn(min = SearchScopeSpec.target)
                .clip(CircleShape)
                .background(if (picked) colors.surfaceSelected else Color.Transparent)
                .indication(interactions, LocalIndication.current)
                .padding(horizontal = SearchScopeSpec.pillPadding),
            contentAlignment = Alignment.Center,
        ) {
            Text(stringResource(scope.label), style = SearchScopeSpec.text, color = if (picked) colors.text else colors.textSecondary, maxLines = 1, softWrap = false)
        }
    }
}

private val SearchScope.label: Int
    get() = when (this) {
        SearchScope.Everything -> R.string.search_scope_everything
        SearchScope.Channels -> R.string.search_scope_channels
        SearchScope.People -> R.string.search_scope_people
        SearchScope.Agents -> R.string.search_scope_agents
        SearchScope.Artifacts -> R.string.search_scope_artifacts
    }
