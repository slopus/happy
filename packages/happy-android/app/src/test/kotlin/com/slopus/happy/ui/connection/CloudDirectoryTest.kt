package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.CloudProfile
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.TOLERANCE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.awaitCancellation
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Your servers across every saved account: its measures in each state, and (with HAPPY_SHOTS_DIR) its pictures. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudDirectoryTest {
    @get:Rule val rule = createComposeRule()

    private val ada = CloudProfile(CloudMe("ada", "Ada", "ada@example.org", "ada"), "cloud", 1L)
    private val sam = CloudProfile(CloudMe("sam", "Sam", "sam@example.org", "sam"), "cloud", 2L)
    private val studio = CloudServer("shared", "studio", "https://studio.example.org", displayName = "Studio")
    private fun personal(id: String) = CloudServer("home-$id", "home-$id", "https://home-$id.example.org", isPrivate = true)
    private val both = { profile: CloudProfile -> listOf(personal(profile.me.id), studio) }

    private val opened = mutableListOf<Pair<String, String?>>()
    private var chosen: String? = null
    private var scans = 0

    private fun show(
        profiles: List<CloudProfile> = listOf(ada, sam),
        dark: Boolean = false,
        fontScale: Float = 1f,
        busy: Boolean = false,
        load: suspend (CloudProfile) -> List<CloudServer>,
    ) = rule.setHappyContent(dark) {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
            CloudAccounts(
                profiles, busy = busy, failed = false, onChoose = { chosen = it.me.id }, onAdd = {}, onRemove = {}, onBack = null,
                directory = ServerDirectory(
                    load = { CloudHome(waitlist = false, servers = load(it), account = Unit) }, image = { _, _ -> null }, here = emptySet(),
                    open = { owner, _, server -> opened += owner.me.id to server?.id }, scan = { scans++ }, setup = {},
                ),
            )
        }
    }

    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        // The placeholders are drawn off the main thread.
        repeat(20) { rule.waitForIdle(); Thread.sleep(50) }
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun assertFixed() {
        assertDp("title top", CloudSpec.barHeight + CloudSpec.raisedLead, rule.node(CloudTags.TITLE).bounds.top)
        assertDp("scan bottom", 891 - 48, rule.node(CloudTags.PRIMARY).bounds.bottom)
    }

    @Test fun rowsStayTogetherUnderTheirAccountAndLineUpWithIt() {
        show(load = both)
        assertFixed()
        val heading = rule.node("cloud.account.ada").bounds
        val first = rule.node("cloud.row.ada.home-ada").bounds
        val second = rule.node("cloud.row.ada.shared").bounds
        val card = rule.node("cloud.section.ada").bounds
        val next = rule.node("cloud.section.sam").bounds
        val hairline = (1f / 3).dp
        assertDp("heading at the card's top", card.top, heading.top)
        assertDp("heading height", ServerDirectorySpec.headingHeight, heading.height)
        assertDp("heading to rows", hairline, first.top - heading.bottom)
        assertDp("rows fill the card", card.width, first.width)
        assertDp("the card ends with its last row", second.bottom, card.bottom)
        assertDp("row height", CloudServersSpec.rowHeight, first.height)
        assertDp("row to row", hairline, second.top - first.bottom)
        assertDp("account to account", ServerDirectorySpec.sectionGap, next.top - card.bottom)
        assertDp("words on the pictures' edge", first.left + ServerDirectorySpec.inset, rule.onNodeWithText("ada@example.org", useUnmergedTree = true).bounds.left)
        val menu = rule.node("cloud.account.menu.ada").bounds
        assertDp("menu target", 48, menu.height)
        assertDp("menu target's width", 48, menu.width)
        assertTrue("the menu's whole target is on the card", menu.right <= card.right + TOLERANCE)
        assertDp("menu over the chevrons", first.right - ServerDirectorySpec.inset - CloudServersSpec.rowTrailing / 2, menu.left + menu.width / 2)
        shot("grouped")
    }

    @Test fun theSameServerIsReadAndOpenedAsItsOwnAccount() {
        show(load = both)
        rule.onNode(hasContentDescription("@ada, Studio, @studio")).assertExists()
        rule.onNode(hasContentDescription("@sam, Studio, @studio")).performScrollTo().performClick()
        rule.node("cloud.create.ada").performClick()
        rule.runOnIdle { assertEquals(listOf("sam" to "shared", "ada" to null), opened) }
    }

    @Test fun emptyIsSaidOnceAndPointsAtDesktop() {
        show { emptyList() }
        assertFixed()
        rule.onAllNodesWithText("No servers yet").assertCountEquals(1)
        rule.onAllNodesWithText("Open Happy Desktop and scan the QR code it shows.").assertCountEquals(1)
        val art = rule.node(CloudTags.ART).assertIsDisplayed().bounds
        val line = rule.onNodeWithText("Open Happy Desktop and scan the QR code it shows.").bounds
        val account = rule.node("cloud.section.ada").bounds
        assertTrue("the title, the scene, its line, then the accounts", rule.onNodeWithText("No servers yet").bounds.bottom < art.top && art.bottom < line.top && line.bottom < account.top)
        assertDp("an account is its heading alone", ServerDirectorySpec.headingHeight, account.height)
        assertDp("headings together", ServerDirectorySpec.headingsGap, rule.node("cloud.section.sam").bounds.top - account.bottom)
        rule.node(CloudTags.LEAD).assertDoesNotExist()
        rule.node(CloudTags.ADD_ACCOUNT).assertDoesNotExist()
        rule.node("cloud.create.ada").assertDoesNotExist()
        rule.node("cloud.account.menu.ada").assertIsDisplayed()
        rule.node("cloud.account.menu.sam").assertIsDisplayed()
        shot("empty")
        rule.node(CloudTags.PRIMARY).performClick()
        rule.runOnIdle { assertEquals(1, scans) }
    }

    /** Loading, failed and signed out are never called empty, and each keeps its own way on. */
    @Test fun everyOtherStateIsItsOwn() {
        val lee = CloudProfile(CloudMe("lee", "Lee", "lee@example.org", "lee"), "cloud", null)
        val kim = CloudProfile(CloudMe("kim", "Kim", "kim@example.org", "kim"), "cloud", 3L)
        show(listOf(ada, sam, lee, kim)) {
            when (it.me.id) {
                "ada" -> awaitCancellation()
                "sam" -> throw CloudException(CloudException.Reason.Failed)
                else -> emptyList()
            }
        }
        rule.waitUntil { rule.onAllNodesWithText("No servers yet").fetchSemanticsNodes().size == 1 }
        assertFixed()
        rule.onNodeWithText("Open any server your account is on.").assertIsDisplayed()
        // One account is still being read: nothing is said about setting up yet.
        rule.node(CloudTags.LEAD).assertDoesNotExist()
        rule.node("cloud.retry.sam").assertIsDisplayed()
        shot("states")
        rule.node("cloud.signIn.lee").performScrollTo().performClick()
        rule.runOnIdle { assertEquals("lee", chosen) }
        rule.node("cloud.empty.kim").assertExists()
    }

    @Test fun aFailedAccountIsNotEmptyAndBusyMovesNothing() {
        show(listOf(ada), busy = true) { throw CloudException(CloudException.Reason.Failed) }
        assertFixed()
        rule.onNodeWithText("No servers yet").assertDoesNotExist()
        rule.node(CloudTags.LEAD).assertDoesNotExist()
        rule.node("cloud.retry.ada").assertIsDisplayed()
    }

    /** One account empty and another failed: still nothing but scanning to set up, said over the button. */
    @Test fun someEmptyAndNoServerPointsAtDesktopOverTheButton() {
        show { if (it.me.id == "ada") emptyList() else throw CloudException(CloudException.Reason.Failed) }
        assertFixed()
        rule.node(CloudTags.LEAD).assertIsDisplayed()
        rule.node(CloudTags.ART).assertDoesNotExist()
        rule.node("cloud.empty.ada").assertIsDisplayed()
        rule.node("cloud.retry.sam").assertIsDisplayed()
        shot("mixed")
    }

    /** An invite's choice of account: the same cards, each its heading alone and one tap. */
    @Test fun choosingAnAccountIsTheSameCards() {
        val lee = CloudProfile(CloudMe("lee", "Lee", "lee@example.org", "lee"), "cloud", null)
        rule.setHappyContent {
            CloudAccounts(listOf(ada, lee), busy = false, failed = false, onChoose = { chosen = it.me.id }, onAdd = {}, onRemove = {}, onBack = {})
        }
        assertDp("card height", ServerDirectorySpec.headingHeight, rule.node("cloud.section.ada").bounds.height)
        rule.onNodeWithText("Sign in again").assertIsDisplayed()
        shot("choose")
        rule.node("cloud.account.ada").performClick()
        rule.runOnIdle { assertEquals("ada", chosen) }
    }

    @Test fun groupedDark() { show(dark = true, load = both); assertFixed(); shot("grouped-dark") }

    @Test fun emptyDark() { show(dark = true) { emptyList() }; assertFixed(); shot("empty-dark") }

    private val long = CloudProfile(CloudMe("long", "Long", "a.very.long.address.for.an.account@engineering.example.org"), "cloud", 4L)
    private val longServers = { _: CloudProfile ->
        listOf(personal("long"), CloudServer("s2", "international-design-studio", "https://s2.example.org", displayName = "International Design and Engineering Studio"), studio)
    }

    private fun assertReachable() {
        val width = rule.onRoot().bounds.width
        for (tag in listOf(CloudTags.PRIMARY, "cloud.account.menu.long", "cloud.account.long")) {
            val box = rule.node(tag).bounds
            assertTrue("$tag is within the window: $box", box.left >= 0.dp && box.right <= width)
        }
        rule.node(CloudTags.PRIMARY).assertIsDisplayed()
    }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi")
    fun groupedSmall() { show(listOf(long, sam), load = longServers); assertReachable(); shot("grouped-small") }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi")
    fun emptySmallAndLarge() {
        show(listOf(long, sam), fontScale = 2f) { emptyList() }
        assertReachable()
        // Where the code is comes first, in view before anything scrolls.
        rule.onNodeWithText("Open Happy Desktop and scan the QR code it shows.").assertIsDisplayed()
        shot("empty-small-large-text")
        rule.node("cloud.account.menu.sam").performScrollTo().assertIsDisplayed()
    }

    @Test fun groupedLargeText() {
        show(listOf(long, sam), fontScale = 2f, load = longServers)
        assertReachable()
        shot("grouped-large-text")
        rule.node("cloud.row.sam.shared").performScrollTo().assertIsDisplayed()
        shot("grouped-large-text-end")
    }

    @Test fun emptyLargeText() { show(listOf(long, sam), dark = true, fontScale = 2f) { emptyList() }; assertReachable(); shot("empty-large-text") }

    private val alike = listOf(
        CloudServer("a1", "northwind-product-design-berlin", "https://a1.example.org", displayName = "Northwind Product Design Berlin"),
        CloudServer("a2", "northwind-product-design-boston", "https://a2.example.org", displayName = "Northwind Product Design Boston"),
        // Alike past both lines of the name: the handle, which no two servers share, tells them apart.
        CloudServer("a3", "northwind-archive-emea", "https://a3.example.org", displayName = "Northwind International Product Design and Engineering Archive for Europe"),
        CloudServer("a4", "northwind-archive-apac", "https://a4.example.org", displayName = "Northwind International Product Design and Engineering Archive for Asia"),
    )

    /** What a row's words show, an ellipsis standing for what it leaves out. */
    private fun visible(text: String): String {
        val results = mutableListOf<TextLayoutResult>()
        rule.onNodeWithText(text, useUnmergedTree = true).performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(results) }
        val laid = results.single()
        return (0 until laid.lineCount).joinToString("") { text.substring(laid.getLineStart(it), laid.getLineEnd(it, visibleEnd = true)) }
    }

    private fun assertToldApart() {
        val shown = alike.map { visible(it.displayName!!) to visible("@${it.name}") }
        assertEquals("$shown", alike.size, shown.toSet().size)
        assertEquals(alike.map { "@${it.name}" }, shown.map { it.second })
        val first = rule.node("cloud.row.sam.a1").bounds
        val second = rule.node("cloud.row.sam.a2").bounds
        assertTrue("rows stay apart: $first $second", second.top >= first.bottom)
    }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi")
    fun serversWithTheSamePrefixAreToldApart() { show(listOf(sam)) { alike }; assertToldApart(); shot("long-names-small") }

    @Test fun serversWithTheSamePrefixAreToldApartAtLargeText() {
        show(listOf(sam), fontScale = 2f) { alike }
        assertToldApart()
        shot("long-names-large-text")
    }

    @Test fun longNamesOnAPhone() { show(listOf(sam)) { alike }; assertToldApart(); shot("long-names") }

    @Test @Config(qualifiers = "ru-rRU-w360dp-h640dp-xhdpi")
    fun emptyRussian() {
        show(listOf(long, sam), fontScale = 1.3f) { emptyList() }
        rule.onNodeWithText("Откройте Happy Desktop и отсканируйте QR-код на экране.").assertIsDisplayed()
        assertReachable()
        shot("empty-ru")
    }

    @Test @Config(qualifiers = "ar-rEG-ldrtl-w411dp-h891dp-xxhdpi")
    fun rightToLeftKeepsTheMenuOverTheChevrons() {
        show(load = both)
        val row = rule.node("cloud.row.ada.shared").bounds
        val menu = rule.node("cloud.account.menu.ada").bounds
        assertDp("menu over the chevrons", row.left + ServerDirectorySpec.inset + CloudServersSpec.rowTrailing / 2, menu.left + menu.width / 2)
    }
}
