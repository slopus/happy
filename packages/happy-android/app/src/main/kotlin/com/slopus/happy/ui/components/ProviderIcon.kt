package com.slopus.happy.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.model.ProviderIconKind
import com.slopus.happy.ui.theme.HappyTheme

/** Claude's own orange, as desktop's AssistantMark wears it. */
private val ClaudeOrange = Color(0xFFD97757)

/**
 * ProviderIcon.tsx: [size] square (14 by default). Codex, Claude and Grok
 * are their marks, desktop's vectors at one size (Claude in its orange, the
 * others in the secondary text colour); Kimi a moon, anything else
 * sparkles, in the secondary text colour.
 */
@Composable
fun ProviderIcon(kind: ProviderIconKind?, modifier: Modifier = Modifier, size: Dp = 14.dp) {
    val colors = HappyTheme.colors
    when (kind ?: ProviderIconKind.Generic) {
        ProviderIconKind.Codex, ProviderIconKind.Claude, ProviderIconKind.Grok -> Image(
            painter = painterResource(
                when (kind) {
                    ProviderIconKind.Codex -> R.drawable.ai_mark_openai
                    ProviderIconKind.Claude -> R.drawable.ai_mark_claude
                    else -> R.drawable.ai_mark_grok
                },
            ),
            contentDescription = null,
            contentScale = ContentScale.Fit,
            colorFilter = ColorFilter.tint(if (kind == ProviderIconKind.Claude) ClaudeOrange else colors.textSecondary),
            modifier = modifier.size(size),
        )
        ProviderIconKind.Kimi -> Icon(Ionicon.MoonOutline, size, colors.textSecondary, modifier)
        ProviderIconKind.Generic -> Icon(Ionicon.SparklesOutline, size, colors.textSecondary, modifier)
    }
}
