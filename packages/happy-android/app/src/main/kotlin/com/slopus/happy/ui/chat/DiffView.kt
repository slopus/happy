package com.slopus.happy.ui.chat

import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import com.slopus.happy.diff.DiffLineType
import com.slopus.happy.diff.FileChangeKind
import com.slopus.happy.ui.diff.DiffFileSummary
import com.slopus.happy.ui.diff.DiffTags as SharedDiffTags
import com.slopus.happy.ui.diff.DiffChunk as SharedDiffChunk
import com.slopus.happy.ui.diff.DiffFileHeader as SharedDiffFileHeader
import com.slopus.happy.diff.DiffSource as SharedDiffSource

// The chat's seam onto the shared diff renderer (ui/diff): every tool view
// draws its diffs through [DiffChunk] and [DiffFileHeader] here.

object DiffTags {
    const val CHUNK = SharedDiffTags.CHUNK
    const val FILE = SharedDiffTags.FILE
    const val GUTTER = SharedDiffTags.GUTTER
    const val LINE = SharedDiffTags.LINE
    const val HUNK = SharedDiffTags.HUNK
    const val MESSAGE = SharedDiffTags.MESSAGE
    const val SHOW_MORE = SharedDiffTags.SHOW_MORE
    const val HEADER = SharedDiffTags.HEADER
}

/** DiffPalette.ts over theme.ts `diff.*`. */
@Immutable
data class DiffPalette(
    val rowAdd: Color,
    val rowDel: Color,
    val gutterAdd: Color,
    val gutterDel: Color,
    val lineNumber: Color,
    val markerAdd: Color,
    val markerDel: Color,
    val hunkBg: Color,
    val hunkText: Color,
    val sectionText: Color,
    val plain: Color,
) {
    fun rowBg(type: DiffLineType) = when (type) {
        DiffLineType.Add -> rowAdd
        DiffLineType.Del -> rowDel
        DiffLineType.Ctx -> Color.Transparent
    }

    fun gutterBg(type: DiffLineType) = when (type) {
        DiffLineType.Add -> gutterAdd
        DiffLineType.Del -> gutterDel
        DiffLineType.Ctx -> Color.Transparent
    }

    fun marker(type: DiffLineType) = when (type) {
        DiffLineType.Add -> markerAdd
        DiffLineType.Del -> markerDel
        DiffLineType.Ctx -> lineNumber
    }
}

private fun c(hex: Long) = Color(hex or 0xFF000000)

/** The chat's patch palette: the renderer's colours ([com.slopus.happy.ui.diff.DiffTokens]) in [colors]. */
fun chatDiffPalette(colors: com.slopus.happy.ui.theme.HappyColors): DiffPalette {
    val tokens = com.slopus.happy.ui.diff.DiffTokens
    return DiffPalette(
        rowAdd = tokens.rowAdd.of(colors), rowDel = tokens.rowDel.of(colors),
        gutterAdd = if (colors.dark) c(0x1B4721) else c(0xCCFFD8), gutterDel = if (colors.dark) c(0x78191B) else c(0xFFD7D5),
        lineNumber = tokens.lineNumber.of(colors), markerAdd = tokens.markerAdd.of(colors), markerDel = tokens.markerDel.of(colors),
        hunkBg = tokens.hunkBg.of(colors), hunkText = tokens.hunkText.of(colors), sectionText = tokens.sectionText.of(colors),
        plain = if (colors.dark) c(0xE6EDF3) else c(0x1F2328),
    )
}

val LightDiffPalette = chatDiffPalette(com.slopus.happy.ui.theme.LightColors)

val DarkDiffPalette = chatDiffPalette(com.slopus.happy.ui.theme.DarkColors)

/** What a diff is drawn from: a unified patch, or a before/after pair. */
@Immutable
sealed interface DiffSource {
    data class Patch(val patch: String) : DiffSource
    data class Contents(val path: String, val oldText: String, val newText: String) : DiffSource

    val size: Int get() = when (this) {
        is Patch -> patch.length
        is Contents -> oldText.length + newText.length
    }
}

private fun DiffSource.shared(): SharedDiffSource = when (this) {
    is DiffSource.Patch -> SharedDiffSource.Patch(patch)
    is DiffSource.Contents -> SharedDiffSource.Contents(path, oldText, newText)
}

/**
 * The chat-sized diff (DiffChunk.tsx), drawn by the shared renderer: every
 * file of [source], 3 lines of context, collapsed after 80 rows, `@@` bars
 * only when a file has more than one hunk, syntax colour and word emphasis.
 * Nothing when there are no files.
 */
@Composable
fun DiffChunk(source: DiffSource, showLineNumbers: Boolean, modifier: Modifier = Modifier, newFile: Boolean = false) {
    SharedDiffChunk(source.shared(), modifier, showLineNumbers = showLineNumbers, newFile = newFile)
}

/** DiffFileHeader.tsx, drawn by the shared renderer: icon, folder and name, change badge, +N −N, then [right]. */
@Composable
fun DiffFileHeader(
    path: String,
    kind: FileChangeKind,
    additions: Int,
    deletions: Int,
    modifier: Modifier = Modifier,
    right: (@Composable RowScope.() -> Unit)? = null,
) {
    SharedDiffFileHeader(DiffFileSummary(path, kind, additions, deletions), modifier, right = right)
}
