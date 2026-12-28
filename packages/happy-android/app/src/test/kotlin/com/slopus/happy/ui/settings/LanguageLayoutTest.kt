package com.slopus.happy.ui.settings

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.material3.Text
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.components.ItemTags
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.Locale

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LanguageLayoutTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun choosingALanguageAppliesAtOnce() {
        val selected = mutableListOf<String?>()
        rule.setHappyContent { LanguageScreen(preferredLanguage = null, detectedLanguageName = "English", onSelect = { selected += it }, onBack = {}) }
        rule.onNodeWithText("System").assertIsDisplayed()
        rule.onNodeWithText("日本語").performScrollTo().performClick()
        assertEquals(listOf<String?>("ja"), selected)
    }

    @Test
    fun theCurrentChoiceDoesNothing() {
        val selected = mutableListOf<String?>()
        rule.setHappyContent { LanguageScreen(preferredLanguage = "ru", detectedLanguageName = "English", onSelect = { selected += it }, onBack = {}) }
        rule.onNodeWithText("Русский").performScrollTo().performClick()
        rule.onNodeWithText("System").performClick()
        assertEquals(listOf<String?>(null), selected)
    }

    @Test
    fun rowsAreStandardItems() {
        rule.setHappyContent { LanguageScreen(preferredLanguage = "en", detectedLanguageName = "English", onSelect = {}, onBack = {}) }
        // System's subtitle names the detected language too: English's own row, by its tag.
        val english = LanguageTags.row("en")
        val row = rule.onNode(hasTestTag(english) and hasText("English")).performScrollTo()
        assertDp("title-only row: 16 + 32 icon + 16", 64, rule.node(english).bounds.let { it.bottom - it.top })
        row.assertIsDisplayed()
    }

    @Test
    fun localizedContentSwitchesTheResources() {
        rule.setHappyContent {
            LocalizedContent(Locale.forLanguageTag("ru")) { Text(stringResource(R.string.common_cancel)) }
        }
        rule.onNodeWithText("Отмена").assertIsDisplayed()
    }

    /** What pages are told and widgets are read in: the screens' language, in a dialog's window too. */
    @Test
    fun theLanguageOnScreenIsKnownInDialogsToo() {
        var locale by androidx.compose.runtime.mutableStateOf(Locale.forLanguageTag("zh-Hant-TW"))
        var shown = ""
        var inDialog = ""
        rule.setHappyContent {
            LocalizedContent(locale) {
                shown = LocalAppLanguage.current
                androidx.compose.ui.window.Dialog({}) { inDialog = LocalAppLanguage.current }
            }
        }
        rule.runOnIdle { assertEquals("zh-Hant" to "zh-Hant", shown to inDialog) }
        rule.runOnIdle { locale = Locale.forLanguageTag("pt-BR") }
        rule.runOnIdle { assertEquals("pt" to "pt", shown to inDialog) }
    }
}
