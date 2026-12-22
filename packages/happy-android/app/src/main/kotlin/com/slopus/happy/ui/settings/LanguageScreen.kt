package com.slopus.happy.ui.settings

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.model.settings.Languages
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.revealRow

object LanguageTags {
    /** The row of [code], or System's for null. */
    fun row(code: String?) = "language.${code ?: "auto"}"
}

/**
 * Settings > Appearance > Language: System (subtitle names the language the
 * device's locales give), then every supported language by its native name.
 * Each row has the 29 language icon in blue and, when selected, a 20 blue
 * checkmark; no chevrons. A tap [onSelect]s the language at once (null for
 * the system's): it is Android's per-app language, the same choice the
 * system's App info page offers on Android 13+, so nothing restarts.
 */
@Composable
fun LanguageScreen(
    preferredLanguage: String?,
    detectedLanguageName: String,
    onSelect: (String?) -> Unit,
    onBack: () -> Unit,
) {
    val current = Languages.byCode(preferredLanguage)?.code

    @Composable
    fun Row(code: String?, title: String, subtitle: String?) {
        Item(
            title = title,
            subtitle = subtitle,
            icon = { ItemIcon(Ionicon.LanguageOutline, SettingsSpec.blue) },
            rightElement = if (current == code) {
                { Icon(Ionicon.Checkmark, 20.dp, SettingsSpec.blue) }
            } else {
                null
            },
            onClick = { if (code != current) onSelect(code) },
            showChevron = false,
            modifier = Modifier.revealRow(LanguageTags.row(code)),
        )
    }

    Screen(header = { StackHeader(stringResource(R.string.settings_language_title), onBack) }) {
        ItemList {
            ItemGroup(title = stringResource(R.string.settings_language_current_language), footer = stringResource(R.string.settings_language_device_footer)) {
                Row(null, stringResource(R.string.settings_language_system), detectedLanguageName)
                for (language in Languages.supported) Row(language.code, language.nativeName, null)
            }
        }
    }
}

/** Language's rows as Settings' search finds them: System, then every language by its own name. */
@Composable
fun languagePageEntries(preferredLanguage: String?, detectedLanguageName: String, open: (row: String) -> Unit): List<SettingsEntry> {
    val current = Languages.byCode(preferredLanguage)?.code
    fun row(code: String?, title: String, subtitle: String?) = SettingsEntry(
        id = LanguageTags.row(code),
        control = com.slopus.happy.analytics.Control.SettingLanguage,
        title = title,
        subtitle = subtitle,
        icon = { ItemIcon(Ionicon.LanguageOutline, SettingsSpec.blue) },
        checked = current == code,
        onClick = { open(LanguageTags.row(code)) },
        page = true,
    )
    return listOf(row(null, stringResource(R.string.settings_language_system), detectedLanguageName)) +
        Languages.supported.map { row(it.code, it.nativeName, null) }
}
