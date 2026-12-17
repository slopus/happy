package com.slopus.happy.ui.calls

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.calls.RingingCall
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object IncomingCallTags {
    const val SCREEN = "call.incoming"
    const val NAME = "call.incoming.name"
    const val NOTICE = "call.incoming.notice"
    const val ANSWER = "call.incoming.answer"
    const val DECLINE = "call.incoming.decline"
}

/** The phone's own incoming-call screen, as desktop's HappyCallIncoming says it. */
object IncomingCallSpec {
    /** The caller's name sits this far under the top inset. */
    val top = 96.dp
    val name = happyTextStyle(fontSize = 28, lineHeight = 34)
    val meta = happyTextStyle(fontSize = 15, lineHeight = 20)
    val notice = happyTextStyle(fontSize = 13, lineHeight = 18)
    val button = 72.dp
    val glyph = 32.dp
    /** The two buttons' centres sit this far apart. */
    val buttonsApart = 160.dp
    val bottom = 64.dp
    val labelGap = 8.dp
    val answer = Color(0xFF34C759)
    val decline = Color(0xFFFF3B30)
}

/**
 * A DM's call ringing: the caller's name 28/34 centred 96 under the top
 * inset, "Calling you" (or "Calling you in <place>") 15/20 under it, then the
 * recorded notice 13/18, and "Answering ends your current call." when the
 * phone is in one. At the foot, 64 over the bottom inset, red Decline and
 * green Answer, 72 round with 32 glyphs, their centres 160 apart, each
 * labelled 8 under it.
 */
@Composable
fun IncomingCallScreen(call: RingingCall, busy: Boolean, onAnswer: () -> Unit, onDecline: () -> Unit) {
    val colors = HappyTheme.colors
    Box(
        Modifier
            .fillMaxSize()
            .background(colors.surface)
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .testTag(IncomingCallTags.SCREEN),
    ) {
        Column(
            Modifier.fillMaxWidth().padding(top = IncomingCallSpec.top, start = 24.dp, end = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                call.caller.ifBlank { stringResource(R.string.calls_card_incoming) },
                style = IncomingCallSpec.name, color = colors.text, textAlign = TextAlign.Center,
                modifier = Modifier.testTag(IncomingCallTags.NAME),
            )
            Text(
                call.place?.let { stringResource(R.string.calls_calling_you_in, it) } ?: stringResource(R.string.calls_calling_you),
                style = IncomingCallSpec.meta, color = colors.textSecondary, textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(8.dp))
            Text(
                stringResource(R.string.calls_recorded_notice) + if (busy) "\n" + stringResource(R.string.calls_answer_ends_current) else "",
                style = IncomingCallSpec.notice, color = colors.textSecondary, textAlign = TextAlign.Center,
                modifier = Modifier.testTag(IncomingCallTags.NOTICE),
            )
        }
        Row(
            Modifier.align(Alignment.BottomCenter).padding(bottom = IncomingCallSpec.bottom),
            horizontalArrangement = Arrangement.spacedBy(IncomingCallSpec.buttonsApart - IncomingCallSpec.button),
        ) {
            RingButton(stringResource(R.string.calls_decline), IncomingCallSpec.decline, IncomingCallTags.DECLINE, hangUp = true, onDecline)
            RingButton(stringResource(R.string.calls_answer), IncomingCallSpec.answer, IncomingCallTags.ANSWER, hangUp = false, onAnswer)
        }
    }
}

@Composable
private fun RingButton(label: String, fill: Color, tag: String, hangUp: Boolean, onClick: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(IncomingCallSpec.labelGap)) {
        Box(
            Modifier
                .size(IncomingCallSpec.button)
                .clip(CircleShape)
                .background(fill)
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { contentDescription = label }
                .testTag(tag),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Ionicon.Call, IncomingCallSpec.glyph, Color.White, modifier = if (hangUp) Modifier.rotate(135f) else Modifier)
        }
        Text(label, style = IncomingCallSpec.meta, color = HappyTheme.colors.text)
    }
}
