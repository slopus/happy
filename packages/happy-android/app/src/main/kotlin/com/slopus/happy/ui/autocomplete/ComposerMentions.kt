package com.slopus.happy.ui.autocomplete

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.text.input.OutputTransformation
import androidx.compose.foundation.text.input.TextFieldBuffer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyUrl
import com.slopus.happy.autocomplete.HERE_UNLOCKED
import com.slopus.happy.autocomplete.composerMentions

/**
 * Whether a link locked to a server names the one the composer writes to:
 * its share and web links are chips there, another server's stay as written.
 * Provided by the screens that hold a session.
 */
val LocalLinksHere = compositionLocalOf<(HappyUrl) -> Boolean> { HERE_UNLOCKED }

/** [LocalLinksHere] for [session], new when what names its server is, so the draft is read again. */
@Composable
fun rememberLinksHere(session: AgentSession): (HappyUrl) -> Boolean {
    val accounts by session.connections.accounts.collectAsStateWithLifecycle()
    val account = accounts.firstOrNull { it.id == session.connectionId }
    return remember(session, account?.instanceId, account?.server) { { url: HappyUrl -> session.isHere(url) } }
}

/**
 * The composer's draft as the person reads it (desktop's composerDraftParse
 * and mention tint): each labelled Happy link ([composerMentions]) shows as
 * "@Name", a channel's as "#name", in the strong face a message's mention has,
 * on the ground [composerChips] draws, while the draft itself keeps its
 * Markdown, which is what is sent and saved.
 * The field treats a shown chip as one piece: the caret steps over it,
 * a delete that reaches into it takes it whole and undo brings it back.
 */
class ComposerMentions(private val here: (HappyUrl) -> Boolean) : OutputTransformation {
    override fun TextFieldBuffer.transformOutput() {
        val mentions = composerMentions(asCharSequence().toString(), here)
        if (mentions.isEmpty()) return
        // From the end, so each mention's offsets still hold as the ones after it change.
        for (mention in mentions.asReversed()) replace(mention.start, mention.end, mention.shown)
        var shift = 0
        for (mention in mentions) {
            val start = mention.start + shift
            addStyle(ChipStyle, start, start + mention.shown.length)
            shift += mention.shown.length - (mention.end - mention.start)
        }
    }
}

/** [ComposerMentions] on this composer's server ([LocalLinksHere]). */
@Composable
fun rememberComposerMentions(): ComposerMentions {
    val here = LocalLinksHere.current
    return remember(here) { ComposerMentions(here) }
}

/** A chip's words, and how [chipBounds] knows them: a composer styles nothing else. */
private val ChipStyle = SpanStyle(fontWeight = FontWeight.SemiBold)

/** A chip's measures: its ground reaches a little past its words, inside the line's height. */
object ComposerChipSpec {
    val outset = 3.dp
    val inset = 1.dp
    val corner = 6.dp
    /** A message's mention ground. */
    val ground = Color(0x302BACCC)
}

/** Where [ComposerMentions]' chips sit in [layout], one rectangle a line each runs over, in the layout's own coordinates. */
internal fun chipBounds(layout: TextLayoutResult): List<Rect> {
    val text = layout.layoutInput.text
    return text.spanStyles.filter { it.item == ChipStyle }.flatMap { chip ->
        val end = chip.end.coerceAtMost(text.length)
        (layout.getLineForOffset(chip.start)..layout.getLineForOffset(end)).mapNotNull { line ->
            val from = maxOf(chip.start, layout.getLineStart(line))
            // Without the space a wrapped line ends on.
            val to = minOf(end, layout.getLineEnd(line, visibleEnd = true))
            if (from >= to) return@mapNotNull null
            val across = layout.getPathForRange(from, to).getBounds()
            if (across.width <= 0f) null else Rect(across.left, layout.getLineTop(line), across.right, layout.getLineBottom(line))
        }
    }
}

/**
 * The rounded tint behind each chip of a field drawing [ComposerMentions],
 * as [layout] last laid it out and scrolled by [scroll]. Goes on a box
 * around the field's own words, whose top is the words' top.
 */
fun Modifier.composerChips(layout: () -> TextLayoutResult?, scroll: ScrollState): Modifier =
    drawBehind {
        val chips = layout()?.let { chipBounds(it) }.orEmpty()
        if (chips.isEmpty()) return@drawBehind
        val outset = ComposerChipSpec.outset.toPx()
        val inset = ComposerChipSpec.inset.toPx()
        val corner = CornerRadius(ComposerChipSpec.corner.toPx())
        // Cut where the words are as they scroll, never at their sides.
        clipRect(left = -outset, right = size.width + outset) {
            for (chip in chips) drawRoundRect(
                ComposerChipSpec.ground,
                Offset(chip.left - outset, chip.top - scroll.value + inset),
                Size(chip.width + 2 * outset, chip.height - 2 * inset),
                corner,
            )
        }
    }
