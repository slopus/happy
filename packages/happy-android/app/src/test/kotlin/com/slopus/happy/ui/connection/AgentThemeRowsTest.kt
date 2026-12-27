package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.theme.CustomTheme
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemeLevel
import com.slopus.happy.ui.theme.ThemePreference
import com.slopus.happy.ui.theme.ThemeSettings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Appearance's theme rows with the server's library (Happy Theme v1):
 * saved themes after Adaptive, Light and Dark, the active one checked,
 * "Only on this device" and the footer naming the override that decides,
 * all drawn in a dark library theme.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AgentThemeRowsTest {
    @get:Rule val rule = createComposeRule()

    private val gruvbox = CustomTheme(
        "gruvbox-dark", "Gruvbox Dark", dark = true,
        mapOf(
            "groupped-background" to "#1d2021", "surface" to "#282828", "surface-high" to "#32302f",
            "surface-highest" to "#3c3836", "divider" to "#3c3836", "text" to "#ebdbb2", "text-secondary" to "#a89984",
            "text-link" to "#d79921", "header-background" to "#1d2021", "header-tint" to "#ebdbb2",
            "groupped-section-title" to "#a89984", "groupped-chevron" to "#a89984", "switch-track-active" to "#98971a",
        ).mapValues { ThemeSettings.color(it.value)!! },
    )
    private val paper = CustomTheme("paper", "Paper", dark = false, emptyMap())

    private val selected = SemanticsMatcher.expectValue(SemanticsProperties.Selected, true)

    private fun show(level: ThemeLevel, picks: MutableList<String> = mutableListOf(), only: MutableList<Boolean> = mutableListOf()) {
        rule.setContent {
            HappyTheme(custom = gruvbox) {
                AgentAppearanceScreen(
                    ThemePreference.Dark, {}, projectsHidden = false, onProjectsHidden = {}, onBack = {},
                    library = ThemeLibraryRows(listOf(gruvbox, paper), active = "gruvbox-dark", level = level, onPick = { picks += it }, onOnlyThisDevice = { only += it }),
                )
            }
        }
    }

    @Test
    fun savedThemesFollowTheBuiltInOnesAndTheActiveOneIsChecked() {
        val picks = mutableListOf<String>()
        show(ThemeLevel.Default, picks)
        val dark = rule.node(AgentPagesTags.theme(ThemePreference.Dark)).bounds
        val first = rule.node(AgentPagesTags.customTheme("gruvbox-dark")).assert(selected).bounds
        val second = rule.node(AgentPagesTags.customTheme("paper")).bounds
        assertTrue(first.top >= dark.bottom - com.slopus.happy.ui.TOLERANCE && second.top >= first.bottom - com.slopus.happy.ui.TOLERANCE)
        // The base's own row isn't checked while a saved theme shows.
        rule.node(AgentPagesTags.theme(ThemePreference.Dark)).assert(!selected)
        rule.onNodeWithText("Paper").assertIsDisplayed()
        rule.node(AgentPagesTags.customTheme("paper")).performClick()
        assertEquals(listOf("paper"), picks)
    }

    @Test
    fun onlyOnThisDeviceIsOnWhenTheDeviceDecides() {
        val only = mutableListOf<Boolean>()
        show(ThemeLevel.Device, only = only)
        rule.node(AgentPagesTags.THEME_ONLY_DEVICE).assertIsOn().performClick()
        assertEquals(listOf(false), only)
        rule.onNodeWithText("This device keeps its own theme", substring = true).assertIsDisplayed()
    }

    @Test
    fun theFooterNamesAPlatformOverride() {
        show(ThemeLevel.Android)
        rule.node(AgentPagesTags.THEME_ONLY_DEVICE).assertIsOff()
        rule.onNodeWithText("Set for Android", substring = true).assertIsDisplayed()
    }

    @Test
    fun theFooterNamesTheMobileOverride() {
        show(ThemeLevel.Mobile)
        rule.onNodeWithText("Set for phones and tablets", substring = true).assertIsDisplayed()
    }

    @Test
    fun theGeneralChoiceHasNoFooter() {
        show(ThemeLevel.Default)
        rule.onNodeWithText("Set for", substring = true).assertDoesNotExist()
    }

    @Test
    fun thePageIsDrawnInTheTheme() {
        show(ThemeLevel.Android)
        rule.waitForIdle()
        val image = rule.onRoot().captureToImage()
        val pixels = image.asAndroidBitmap()
        // Below the bar, at the page's edge: the theme's surface, as home's page.
        assertEquals(Color(0xFF282828).toArgb(), pixels.getPixel(2, pixels.height - 4))
        System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.let { dir ->
            dir.mkdirs()
            File(dir, "appearance-gruvbox-dark.png").outputStream().use { pixels.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }
}
