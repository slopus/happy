package com.slopus.happy.ui.automata

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.automata.Automaton
import com.slopus.happy.ui.components.avatar.PlaceholderAvatar
import com.slopus.happy.ui.connection.AgentPicture
import com.slopus.happy.ui.conversation.ConversationRowSpec
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.delay

/** Whose an automaton's chat is: its replies are signed with this name and face ([AutomatonSignature]). */
@Immutable
data class AutomatonSign(val name: String, val picture: String?, val thumbhash: String?, val seed: String) {
    companion object {
        fun of(automaton: Automaton) = AutomatonSign(automaton.name, automaton.picture, automaton.avatarThumbhash, automaton.id)
    }
}

/** The automaton whose chat this is; null in every other chat, where no signature shows. */
val LocalAutomatonSign = staticCompositionLocalOf<AutomatonSign?> { null }

object AutomatonChatSpec {
    val face = 20.dp
    val faceRadius = 6.dp
    val gap = 8.dp
    val top = 10.dp
}

object AutomatonChatTags {
    const val SIGNATURE = "automaton.signature"
}

/** An automaton's picture, or the placeholder its ID picks, at [size]. */
@Composable
fun AutomatonFace(sign: AutomatonSign, size: Dp, radius: Dp = size * 0.3f) {
    val picture = sign.picture
    if (picture != null) AgentPicture(picture, sign.thumbhash, size, radius)
    else PlaceholderAvatar(sign.seed, size, shape = RoundedCornerShape(radius))
}

/** The automaton's face and name over its replies, where they begin after a person's. */
@Composable
fun AutomatonSignature(modifier: Modifier = Modifier) {
    val sign = LocalAutomatonSign.current ?: return
    Row(
        modifier
            .fillMaxWidth()
            .padding(start = ConversationRowSpec.marginHorizontal, end = ConversationRowSpec.marginHorizontal, top = AutomatonChatSpec.top)
            .testTag(AutomatonChatTags.SIGNATURE),
        horizontalArrangement = Arrangement.spacedBy(AutomatonChatSpec.gap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AutomatonFace(sign, AutomatonChatSpec.face, AutomatonChatSpec.faceRadius)
        Text(sign.name, style = ConversationRowSpec.label, color = HappyTheme.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Whole seconds since [since] (ms since 1970), ticking once a second while shown. */
@Composable
fun rememberElapsedSeconds(since: Long): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(since) {
        while (true) {
            now = System.currentTimeMillis()
            delay(1_000 - (now - since).mod(1_000L))
        }
    }
    return maxOf(0L, (now - since) / 1_000)
}

/** [seconds] as the Thinking line says it: "12s", "3m 4s", "1h 2m". */
fun elapsedWords(seconds: Long): String = when {
    seconds < 60 -> "${seconds}s"
    seconds < 3_600 -> "${seconds / 60}m ${seconds % 60}s"
    else -> "${seconds / 3_600}h ${(seconds % 3_600) / 60}m"
}

/** The bar's Thinking line while an automaton's reply is pending: how long since [since]. */
@Composable
fun thinkingLabel(since: Long): String =
    androidx.compose.ui.res.stringResource(com.slopus.happy.R.string.automaton_thinking_for, elapsedWords(rememberElapsedSeconds(since)))
