package com.slopus.happy.ui.home

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.layout.onVisibilityChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.slopus.happy.R
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.ui.components.DialogWindowMotion
import com.slopus.happy.ui.components.PageDialog
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

/** 342dp card, 167dp illustration and a 54dp minimum action. Long translations wrap and the card scrolls. */
@Composable
internal fun ReviewDialog(
    onDismiss: () -> Unit,
    onRate: () -> Unit,
    generation: () -> Long? = Analytics::generation,
    record: (AnalyticsEvent) -> Unit = { Analytics.record(it) },
) {
    val dark = HappyTheme.colors.dark
    val ink = if (dark) Color(0xFFFFFAF3) else Color(0xFF271E2D)
    val muted = if (dark) Color(0xFFE1D8E1) else Color(0xFF5E5362)
    val surface = if (dark) Color(0xFF241F29) else Color.White
    val peach = if (dark) Color(0xFF623C36) else Color(0xFFFFE4B3)
    val blush = if (dark) Color(0xFF4D3049) else Color(0xFFFFDEE5)
    val purple = if (dark) Color(0xFFCDBAFF) else Color(0xFF6842D6)
    var plays by rememberSaveable { mutableIntStateOf(1) }
    // A dialog is itself a tracked overlay, so the page's onSeen would always consider it hidden.
    // A rotation keeps this presentation. A new consent generation cannot inherit its impression.
    var seen by rememberSaveable { mutableStateOf<Long?>(null) }
    var clicked by rememberSaveable { mutableStateOf(false) }
    fun impression(active: Long) {
        if (seen == active) return
        seen = active
        clicked = false
        record(AnalyticsEvent.RatingLinkShown)
    }
    fun rate() {
        generation()?.let { active ->
            // A quick tap or an accessibility action can precede the visibility callback.
            impression(active)
            if (!clicked) {
                clicked = true
                record(AnalyticsEvent.RatingLinkClicked)
            }
        }
        onRate()
    }
    PageDialog(onDismiss, DialogProperties(usePlatformDefaultWidth = false)) {
        DialogWindowMotion()
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        var buttonVisible by remember { mutableStateOf(false) }
        LaunchedEffect(lifecycle, buttonVisible) {
            if (buttonVisible) lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                generation()?.let(::impression)
            }
        }
        Column(
            Modifier.padding(20.dp).width(342.dp).testTag("review.card").clip(RoundedCornerShape(30.dp))
                .background(surface).verticalScroll(rememberScrollState()),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                Modifier.fillMaxWidth().height(167.dp).background(Brush.verticalGradient(listOf(peach, blush, surface))),
                contentAlignment = Alignment.Center,
            ) {
                ReviewSparkles()
                SceneAnimation(R.raw.state_boba, plays, { plays = it + 1 }, Modifier.offset(y = 4.dp), size = 146.dp)
            }
            Text(stringResource(R.string.agent_voice_support_title), Modifier.padding(horizontal = 16.dp), color = ink,
                style = happyTextStyle(25, 32, weight = FontWeight.Bold), textAlign = TextAlign.Center)
            Spacer(Modifier.height(9.dp))
            Text(stringResource(R.string.review_help_developers), Modifier.padding(horizontal = 22.dp), color = muted,
                style = happyTextStyle(17, 23).copy(lineBreak = LineBreak.Heading), textAlign = TextAlign.Center)
            Spacer(Modifier.height(24.dp))
            Box(
                Modifier.padding(horizontal = 22.dp).fillMaxWidth().heightIn(min = 54.dp).testTag("review.rate")
                    .onVisibilityChanged(minFractionVisible = 0.5f) { buttonVisible = it }
                    .clip(RoundedCornerShape(50)).background(purple).clickable(role = Role.Button, onClick = ::rate)
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(stringResource(R.string.review_rate_play), color = if (dark) Color(0xFF291853) else Color.White,
                    style = happyTextStyle(17, 23, weight = FontWeight.SemiBold), textAlign = TextAlign.Center)
            }
            Box(
                Modifier.fillMaxWidth().heightIn(min = 63.dp).clickable(role = Role.Button, onClick = onDismiss)
                    .padding(start = 20.dp, end = 20.dp, top = 10.dp, bottom = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(stringResource(R.string.cloud_invite_not_now), color = muted,
                    style = happyTextStyle(16, 22, weight = FontWeight.Medium), textAlign = TextAlign.Center)
            }
        }
    }
}

@Composable
private fun ReviewSparkles() {
    Canvas(Modifier.fillMaxSize()) {
        fun sparkle(x: Float, y: Float, radius: Float, color: Long) {
            val cx = x * size.width / 342f
            val cy = y.dp.toPx()
            val r = radius.dp.toPx()
            val path = Path().apply {
                moveTo(cx, cy - r)
                quadraticTo(cx + .13f * r, cy - .13f * r, cx + .81f * r, cy)
                quadraticTo(cx + .13f * r, cy + .13f * r, cx, cy + r)
                quadraticTo(cx - .13f * r, cy + .13f * r, cx - .81f * r, cy)
                quadraticTo(cx - .13f * r, cy - .13f * r, cx, cy - r)
            }
            drawPath(path, Color(color))
        }
        sparkle(90f, 61f, 13f, 0xFFFF8A35)
        sparkle(68f, 105f, 6f, 0xFFC178EA)
        sparkle(249f, 95f, 14f, 0xFF9F77FF)
        sparkle(270f, 65f, 6f, 0xFFFF739A)
        sparkle(116f, 125f, 5f, 0xFFFF7186)
        sparkle(227f, 44f, 7f, 0xFFFFAE32)
    }
}
