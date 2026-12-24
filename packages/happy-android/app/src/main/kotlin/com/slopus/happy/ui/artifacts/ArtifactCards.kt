package com.slopus.happy.ui.artifacts

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import com.slopus.happy.R
import com.slopus.happy.artifacts.CollaborativeType

/**
 * An artifact card's detail (iOS's `Strings.artifactDetail`): a creation's
 * card names its kind, a change's also the version it made.
 */
@Composable
fun artifactCardDetail(type: String, version: Int): String {
    val kind = artifactCardKind(type)
    return if (version == 1) kind else stringResource(R.string.artifact_card_version, kind, version)
}

@Composable
private fun artifactCardKind(type: String): String =
    when (type) {
        "markdown" -> stringResource(R.string.artifact_card_kind_markdown)
        "html" -> stringResource(R.string.artifact_kind_html)
        "image" -> stringResource(R.string.artifact_kind_image)
        "image_series" -> stringResource(R.string.artifact_card_kind_image_series)
        "video" -> stringResource(R.string.artifact_kind_video)
        "document" -> stringResource(R.string.artifact_card_kind_document)
        "gen_ui" -> stringResource(R.string.artifact_kind_gen_ui)
        "model" -> stringResource(R.string.artifact_kind_model)
        CollaborativeType.DOCUMENT -> stringResource(R.string.agent_search_kind_document)
        CollaborativeType.TODO -> stringResource(R.string.agent_search_kind_todo)
        CollaborativeType.CALENDAR -> stringResource(R.string.agent_search_kind_calendar)
        // A type this build doesn't know is an artifact all the same.
        else -> stringResource(R.string.artifact_kind_unknown)
    }

/** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` (a cover's background, checked as read) as a colour. */
internal fun cssColor(hex: String): Color? {
    val digits = hex.removePrefix("#")
    val full = when (digits.length) {
        3, 4 -> digits.map { "$it$it" }.joinToString("")
        6, 8 -> digits
        else -> return null
    }
    val value = full.toLongOrNull(16) ?: return null
    return if (full.length == 6) Color(0xFF000000 or value) else Color(((value and 0xFF) shl 24) or (value shr 8))
}
