package com.slopus.happy.ui.conversation

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.ConfigurationChange
import com.slopus.happy.conversation.ConfigurationChange.Field
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** A run's configuration change: a muted gear line from the column's start, worded per field. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ChangeRowTest {
    @get:Rule val rule = createComposeRule()

    private fun show(change: ConfigurationChange) = rule.setHappyContent {
        val actions = ConversationRowActions(MessageCallbacks(), onRetryFailure = {}, loadMedia = { ByteArray(0) })
        ConversationRowView(ConversationRow.Change("s1:change:${change.field.key}", change), userMessageBubblePalette(null, false), actions)
    }

    @Test fun aChangeIsOneGearLineFromTheStart() {
        show(ConfigurationChange(Field.Model, "GPT-6.2 Sol", "Opus 5.5"))
        val box = rule.node(ConversationRowTags.CHANGE).bounds
        val line = rule.onNodeWithText("Model GPT-6.2 Sol → Opus 5.5").bounds
        assertDp("3, one 18 line, 3", 3 + 18 + 3, box.bottom - box.top)
        assertDp("16 in, the 14 gear, 6", 16 + 14 + 6, line.left - box.left)
    }

    @Test fun eachFieldReadsAsDesktopsDoes() {
        val lines = listOf(
            ConfigurationChange(Field.Account, "Work", "Personal") to "Account Work → Personal",
            ConfigurationChange(Field.Account, null, null) to "Account changed",
            ConfigurationChange(Field.Provider, "OpenAI", "Anthropic") to "Provider selection changed: OpenAI → Anthropic",
            ConfigurationChange(Field.Effort, "Medium", "Extra high") to "Effort Medium → Extra high",
            ConfigurationChange(Field.Permissions, "auto", "full_access") to "Permissions Auto → Full access",
            ConfigurationChange(Field.Speed, null, "fast") to "Speed Default → Fast",
            ConfigurationChange(Field.Speed, "Regular", "flex") to "Speed Regular → flex",
        )
        var shown by mutableStateOf(lines[0].first)
        rule.setHappyContent {
            val actions = ConversationRowActions(MessageCallbacks(), onRetryFailure = {}, loadMedia = { ByteArray(0) })
            ConversationRowView(ConversationRow.Change("s1:change", shown), userMessageBubblePalette(null, false), actions)
        }
        for ((change, text) in lines) {
            shown = change
            rule.waitForIdle()
            rule.onNodeWithText(text).assertExists()
        }
    }
}
