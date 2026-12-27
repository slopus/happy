package com.slopus.happy.ui.presence

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.presence.UserStatus
import com.slopus.happy.stickers.EmojiKeyboard
import com.slopus.happy.stickers.EmojiKeyboardState
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.components.HappyTextField
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.stickers.EmojiPane
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object StatusEditorTags {
    const val SHEET = "statusEditor"
    const val EMOJI = "statusEditor.emoji"
    const val TEXT = "statusEditor.text"
    const val SAVE = "statusEditor.save"
    const val CLEAR = "statusEditor.clear"
}

/** The icon picker's form measures: 24 inset, its 44 field and button; the emoji 320 high under them. */
object StatusEditorSpec {
    val inset = 24.dp
    val field = 44.dp
    val radius = 10.dp
    val gap = 12.dp
    val grid = 320.dp
    val title = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    val text = happyTextStyle(fontSize = 17, lineHeight = 22)
    val glyph = happyTextStyle(fontSize = 24, lineHeight = 30)
    val action = happyTextStyle(fontSize = 16, lineHeight = 21, weight = FontWeight.SemiBold)
}

/** The person's own status in a sheet: [onSave] gets the new one, or null to clear it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun StatusEditor(status: UserStatus?, onSave: (UserStatus?) -> Unit, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val keyboard = remember(context) { EmojiKeyboard.get(context) }
    LaunchedEffect(keyboard) { keyboard.load() }
    val emoji by keyboard.state.collectAsStateWithLifecycle()
    TrackOverlay(true, onDismiss)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetMaxWidth = ContentTokens.sheetMaxWidth,
        containerColor = HappyTheme.colors.surface,
        modifier = Modifier.testTag(StatusEditorTags.SHEET),
    ) {
        SheetStatusIcons()
        StatusEditorForm(status, emoji, onUsed = keyboard::used, onSave = { onSave(it); onDismiss() })
    }
}

/**
 * [StatusEditor]'s content, apart from its sheet. Spec: "Status" (17/22
 * semibold) with Save at the end; under it a 44 square with the emoji
 * chosen, or a smiley, which a tap takes off, 12 from a one-line field of
 * at most 100 characters; "Clear status" while there is one; then the
 * phone's own emoji, as the composer's panel lays them out, 320 high.
 * Saving with neither clears the status.
 */
@Composable
internal fun StatusEditorForm(status: UserStatus?, keyboard: EmojiKeyboardState, onUsed: (String) -> Unit, onSave: (UserStatus?) -> Unit) {
    val colors = HappyTheme.colors
    var emoji by rememberSaveable { mutableStateOf(status?.emoji) }
    var text by rememberSaveable { mutableStateOf(status?.text.orEmpty()) }
    val words = text.trim()
    val empty = emoji == null && words.isEmpty()
    val ready = if (empty) status != null else emoji != status?.emoji || words != status?.text.orEmpty()
    fun save() {
        if (!ready) return
        onSave(if (empty) null else UserStatus(emoji, words))
    }
    Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding()) {
        Row(Modifier.fillMaxWidth().padding(start = StatusEditorSpec.inset, end = StatusEditorSpec.inset - 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.profile_status), style = StatusEditorSpec.title, color = colors.text, modifier = Modifier.weight(1f))
            Text(
                stringResource(R.string.common_save),
                style = StatusEditorSpec.action,
                color = if (ready) colors.textLink else colors.textSecondary,
                modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(enabled = ready, role = Role.Button, onClick = ::save)
                    .heightIn(min = 44.dp).padding(horizontal = 8.dp, vertical = 11.dp).testTag(StatusEditorTags.SAVE),
            )
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = StatusEditorSpec.inset, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(StatusEditorSpec.gap),
        ) {
            val shown = emoji
            val label = if (shown == null) stringResource(R.string.presence_status_choose_emoji) else "$shown, " + stringResource(R.string.presence_status_remove_emoji)
            Box(
                Modifier.size(StatusEditorSpec.field).clip(RoundedCornerShape(StatusEditorSpec.radius)).background(colors.surfaceHigh)
                    .clickable(enabled = shown != null, role = Role.Button) { emoji = null }
                    .semantics { contentDescription = label }
                    .testTag(StatusEditorTags.EMOJI),
                contentAlignment = Alignment.Center,
            ) {
                if (shown == null) Icon(Ionicon.HappyOutline, 22.dp, colors.textSecondary)
                else Text(shown, style = StatusEditorSpec.glyph, color = colors.text, maxLines = 1, softWrap = false)
            }
            HappyTextField(
                value = text,
                onValueChange = { text = UserStatus.typed(it) },
                placeholder = stringResource(R.string.presence_status_placeholder),
                textStyle = StatusEditorSpec.text,
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                minHeight = StatusEditorSpec.field,
                cornerRadius = StatusEditorSpec.radius,
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { save() }),
                modifier = Modifier.weight(1f).testTag(StatusEditorTags.TEXT),
            )
        }
        if (status != null) Text(
            stringResource(R.string.presence_status_clear),
            style = StatusEditorSpec.action,
            color = colors.textDestructive,
            modifier = Modifier.padding(horizontal = StatusEditorSpec.inset - 8.dp).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { onSave(null) }
                .heightIn(min = 44.dp).padding(horizontal = 8.dp, vertical = 11.dp).testTag(StatusEditorTags.CLEAR),
        )
        Box(Modifier.fillMaxWidth().height(StatusEditorSpec.grid)) {
            EmojiPane(keyboard) { picked ->
                emoji = picked
                onUsed(picked)
            }
        }
    }
}
