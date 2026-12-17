package com.slopus.happy.ui.connection

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.slopus.happy.agent.AccountDevice
import com.slopus.happy.agent.AccountDevicesRead
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Instant

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class AccountDevicesTest {
    @get:Rule val rule = createComposeRule()

    private val now = Instant.parse("2026-12-15T12:00:00Z").toEpochMilli()
    private val resources get() = InstrumentationRegistry.getInstrumentation().targetContext.resources

    private val devices = AccountDevice.parse(
        Json.parseToJsonElement(
            """{"devices":[
             {"id":"i-pixel","current":true,"name":"Pixel 9","kind":"phone","platform":"android","model":"Pixel 9","osVersion":"16","appVersion":"1.9.0","servers":[{"id":"a","name":"acme"}],"account":true,"lastUsedAt":"2026-12-15T12:00:00.000Z"},
             {"id":"i-mac","current":false,"name":"Studio","kind":"desktop","platform":"macos","model":"MacBook Pro","osVersion":"15.2","appVersion":"1.9.0","servers":[{"id":"a","name":"acme"},{"id":"b","name":"beta"}],"account":false,"lastUsedAt":"2026-12-15T11:50:00.000Z"},
             {"id":"f-web","current":false,"name":null,"kind":"web","platform":null,"model":null,"osVersion":null,"appVersion":null,"servers":[],"account":true,"lastUsedAt":"2026-12-14T10:00:00.000Z"},
             {"id":"f-old","kind":"robot","servers":[],"account":false,"lastUsedAt":"2026-12-01T10:00:00.000Z"}
            ]}""",
        ).jsonObject,
    )!!

    @Test fun readsTheAnswerInOrder() {
        assertEquals(listOf("i-pixel", "i-mac", "f-web", "f-old"), devices.map { it.id })
        assertEquals(listOf("acme", "beta"), devices[1].servers)
        assertNull(devices[3].kind)
    }

    @Test fun rowsAreNamedAndDescribedAsOnDesktop() {
        assertEquals(listOf("Pixel 9", "Studio", "Browser", "Unknown device"), devices.map { it.title(resources) })
        // The model only when it differs from the name; "Account" only without servers.
        assertEquals("Android 16 · Happy 1.9.0 · acme", devices[0].subtitle(resources))
        assertEquals("MacBook Pro · macOS 15.2 · Happy 1.9.0 · acme, beta", devices[1].subtitle(resources))
        assertEquals("Account", devices[2].subtitle(resources))
        assertNull(devices[3].subtitle(resources))
    }

    @Test fun lastUseReadsToTheServersFifteenMinutes() {
        fun ago(minutes: Long) = lastUsed(resources, now - minutes * 60_000, now)
        assertEquals("Active now", ago(0))
        assertEquals("Active now", ago(14))
        assertEquals("15 min ago", ago(15))
        assertEquals("3 h ago", ago(3 * 60))
        assertEquals("Yesterday", ago(30 * 60))
        assertEquals("4 days ago", ago(4 * 24 * 60))
    }

    @Test fun showsEveryDeviceWithThisOneMarked() {
        rule.setHappyContent { AccountDevicesScreen(AccountDevicesState.Read(AccountDevicesRead.Loaded(devices)), now, onBack = {}) }
        rule.onNodeWithText("This device").assertIsDisplayed()
        rule.onNodeWithText("Active now").assertIsDisplayed()
        rule.onNodeWithText("Yesterday").assertIsDisplayed()
        for (device in devices) rule.onNodeWithTag(AccountDevicesTags.device(device.id), useUnmergedTree = true).assertExists()
        // One card: the rows share its width and follow each other with no gap, newest first.
        val rows = devices.map { rule.node(AccountDevicesTags.device(it.id)).bounds }
        for ((above, below) in rows.zipWithNext()) {
            assertDp("left", above.left, below.left)
            assertDp("width", above.width, below.width)
            assertDp("stacked", above.bottom, below.top)
        }
    }

    @Test fun aServerThatCantListThemSaysSo() {
        rule.setHappyContent { AccountDevicesScreen(AccountDevicesState.Read(AccountDevicesRead.Unavailable), now, onBack = {}) }
        rule.onNodeWithTag(AccountDevicesTags.FAILED).assertExists()
        rule.onNodeWithText("This server doesn't list devices.").assertIsDisplayed()
        rule.onNodeWithTag(AccountDevicesTags.EMPTY).assertDoesNotExist()
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp-xxhdpi")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun aLargeStatusLeavesTheDeviceIdentityWhole() {
        rule.setHappyContent {
            CompositionLocalProvider(LocalDensity provides Density(3f, fontScale = 2f)) {
                AccountDevicesScreen(AccountDevicesState.Read(AccountDevicesRead.Loaded(devices)), now, onBack = {})
            }
        }
        val device = devices.first()
        val words = listOf(device.title(resources), device.subtitle(resources)!!, "This device")
        val lines = words.map { label ->
            val node = rule.onNodeWithText(label, useUnmergedTree = true)
            val layouts = mutableListOf<TextLayoutResult>()
            node.performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
            val text = layouts.single()
            val last = text.lineCount - 1
            assertEquals("all characters laid out", label.length, text.getLineEnd(last, visibleEnd = true))
            assertTrue("last line fits", text.getLineBottom(last) <= text.size.height + 1)
            for (line in 0..last) {
                assertFalse("$label ellipsized", text.isLineEllipsized(line))
                assertTrue("line fits $label", text.getLineRight(line) <= text.size.width + 1)
            }
            node.bounds
        }
        for ((first, second) in lines.zipWithNext()) {
            assertDp("same column", first.left, second.left)
            assertTrue("no overlap", first.bottom <= second.top)
        }
    }
}
