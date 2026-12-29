package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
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
import com.slopus.happy.ui.start.StartMenuItems
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.start.StartTags
import com.slopus.happy.ui.start.StartWay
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
    private val taps = mutableListOf<String>()

    /** [read]: an account's servers, null while they are read, a [CloudException] for why they weren't. */
    private fun show(
        profiles: List<CloudProfile> = listOf(ada, sam),
        dark: Boolean = false,
        fontScale: Float = 1f,
        busy: Boolean = false,
        onClose: (() -> Unit)? = null,
        read: (CloudProfile) -> Any?,
    ) = rule.setHappyContent(dark) {
        CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale)) {
            ServersScreen(
                profiles,
                home = { profile -> (read(profile) as? List<*>)?.let { CloudHome(waitlist = false, servers = it.filterIsInstance<CloudServer>(), account = Unit) } },
                failed = { (read(it) as? CloudException)?.reason },
                here = setOf(sam.membership("shared")), image = { _, _ -> null }, busy = busy,
                onDesktop = { taps += "desktop" },
                createHere = StartWay("Create from this phone", { taps += "here" }, accounts = if (profiles.size < 2) emptyList() else profiles.map { accountLabel(it, profiles) to { taps += "here ${it.me.id}"; Unit } }),
                onOpen = { owner, _, server -> opened += owner.me.id to server.id },
                onRetry = { taps += "retry ${it.me.id}" }, onSignIn = { taps += "sign in" }, onSignOut = { taps += "sign out ${it.me.id}" },
                menu = StartMenuItems(onEnterLink = { taps += "link" }, onAddAccount = { taps += "add" }), onClose = onClose,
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

    /** The title under the bar and both buttons, on every phone and in every state alike. */
    private fun assertFixed() {
        assertDp("title top", StartSpec.controlsPadding + StartSpec.control + CloudServersSpec.titleTop, rule.node(CloudTags.TITLE).bounds.top)
        rule.onNodeWithText("Create from computer").assertIsDisplayed()
        rule.onNodeWithText("Create from this phone").assertIsDisplayed()
        assertDp("the second 24 over the bottom", 891 - 24, rule.node(CloudTags.SECONDARY).bounds.bottom)
        assertDp("the first 12 over it", 891 - 24 - 50 - 12, rule.node(CloudTags.PRIMARY).bounds.bottom)
        rule.onNodeWithText("Scan QR code").assertDoesNotExist()
        assertTrue("no + anywhere", rule.onAllNodes(hasContentDescription("Create server", substring = true)).fetchSemanticsNodes().isEmpty())
    }

    @Test fun rowsStayTogetherUnderTheirAccountAndLineUpWithIt() {
        show(read = both)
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
        show(read = both)
        rule.onNode(hasContentDescription("@ada, Studio, @studio")).assertExists()
        rule.onNode(hasContentDescription("@sam, Studio, @studio")).performScrollTo().performClick()
        rule.runOnIdle { assertEquals(listOf<Pair<String, String?>>("sam" to "shared"), opened) }
    }

    /** An unfinished chat first, then the private one, those on this phone, and the rest in the service's order. */
    @Test fun rowsAreInTheirOrder() {
        val rest = CloudServer("rest", "rest", "https://rest.example.org")
        val chat = CloudServer("chat", "tmp-1", "https://tmp-1.example.org", onboardingChatOpen = true)
        show(listOf(sam)) { listOf(rest, studio, personal("sam"), chat) }
        val tops = listOf("chat", "home-sam", "shared", "rest").map { rule.node("cloud.row.sam.$it").bounds.top }
        assertEquals(tops.sorted(), tops)
        shot("order")
    }

    @Test fun theButtonsAndTheMenu() {
        show(listOf(ada), read = both)
        rule.node(CloudTags.PRIMARY).performClick()
        rule.node(CloudTags.SECONDARY).performClick()
        rule.node(CloudTags.MENU).performClick()
        rule.onNodeWithText("Restore Happy CLI account").assertDoesNotExist()
        rule.onNodeWithText("Get help").assertIsDisplayed()
        rule.onNodeWithText("Enter link manually").performClick()
        rule.node(CloudTags.MENU).performClick()
        rule.onNodeWithText("Add account").performClick()
        rule.node("cloud.account.menu.ada").performClick()
        rule.onNodeWithText("Sign out").performClick()
        rule.runOnIdle { assertEquals(listOf("desktop", "here", "link", "add", "sign out ada"), taps) }
    }

    @Test fun createHereAsksWhichAccount() {
        show(read = both)
        rule.node(CloudTags.SECONDARY).performClick()
        rule.node(StartTags.account(1)).performClick()
        rule.runOnIdle { assertEquals(listOf("here sam"), taps) }
    }

    /** Every account empty: each card says so, and the line about opening one goes. */
    @Test fun emptyIsSaidOnEachCard() {
        show { emptyList<CloudServer>() }
        assertFixed()
        rule.onAllNodesWithText("No servers yet").assertCountEquals(2)
        rule.onNodeWithText("Open any server your account is on.").assertDoesNotExist()
        rule.node("cloud.account.menu.ada").assertIsDisplayed()
        rule.node("cloud.account.menu.sam").assertIsDisplayed()
        shot("empty")
    }

    /** Loading, failed and signed out are never called empty, and each keeps its own way on. */
    @Test fun everyOtherStateIsItsOwn() {
        val lee = CloudProfile(CloudMe("lee", "Lee", "lee@example.org", "lee"), "cloud", null)
        val kim = CloudProfile(CloudMe("kim", "Kim", "kim@example.org", "kim"), "cloud", 3L)
        show(listOf(ada, sam, lee, kim)) {
            when (it.me.id) {
                "ada", "lee" -> null
                "sam" -> CloudException(CloudException.Reason.Failed)
                else -> emptyList<CloudServer>()
            }
        }
        rule.onAllNodesWithText("No servers yet").assertCountEquals(1)
        assertFixed()
        rule.onNodeWithText("Open any server your account is on.").assertIsDisplayed()
        shot("states")
        rule.onNodeWithText("Try Again").assertIsDisplayed()
        rule.node("cloud.retry.sam").performClick()
        rule.node("cloud.signIn.lee").performScrollTo().performClick()
        rule.runOnIdle { assertEquals(listOf("retry sam", "sign in"), taps) }
        rule.node("cloud.empty.kim").assertExists()
    }

    /** At work, a screen's buttons and rows wait where they are. */
    @Test fun busyMovesNothingAndTakesNoTap() {
        show(listOf(ada), busy = true, read = both)
        assertFixed()
        for (tag in listOf(CloudTags.PRIMARY, CloudTags.SECONDARY)) rule.node(tag).assertIsNotEnabled().performClick()
        rule.onNode(hasContentDescription("@ada, Studio, @studio")).performClick()
        rule.runOnIdle { assertTrue(taps.isEmpty() && opened.isEmpty()) }
    }

    @Test fun overTheAppItHasAClose() {
        show(onClose = { taps += "close" }, read = both)
        rule.node(StartTags.CLOSE).performClick()
        rule.runOnIdle { assertEquals(listOf("close"), taps) }
    }

    /** An invite's choice of account: the same cards, each its heading alone and one tap. */
    @Test fun choosingAnAccountIsTheSameCards() {
        val lee = CloudProfile(CloudMe("lee", "Lee", "lee@example.org", "lee"), "cloud", null)
        rule.setHappyContent {
            CloudAccounts(listOf(ada, lee), busy = false, failed = false, onChoose = { taps += it.me.id }, onAdd = {}, onSignOut = {}, onBack = {})
        }
        assertDp("card height", ServerDirectorySpec.headingHeight, rule.node("cloud.section.ada").bounds.height)
        rule.onNodeWithText("Sign in again").assertIsDisplayed()
        shot("choose")
        rule.node("cloud.account.ada").performClick()
        rule.runOnIdle { assertEquals(listOf("ada"), taps) }
    }

    @Test fun groupedDark() { show(dark = true, read = both); assertFixed(); shot("grouped-dark") }

    @Test fun emptyDark() { show(dark = true) { emptyList<CloudServer>() }; assertFixed(); shot("empty-dark") }

    private val long = CloudProfile(CloudMe("long", "Long", "a.very.long.address.for.an.account@engineering.example.org"), "cloud", 4L)
    private val longServers = { _: CloudProfile ->
        listOf(personal("long"), CloudServer("s2", "international-design-studio", "https://s2.example.org", displayName = "International Design and Engineering Studio"), studio)
    }

    private fun assertReachable() {
        val width = rule.onRoot().bounds.width
        for (tag in listOf(CloudTags.PRIMARY, CloudTags.SECONDARY, "cloud.account.menu.long", "cloud.account.long")) {
            val box = rule.node(tag).bounds
            assertTrue("$tag is within the window: $box", box.left >= 0.dp && box.right <= width)
        }
        rule.node(CloudTags.PRIMARY).assertIsDisplayed()
    }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi")
    fun groupedSmall() { show(listOf(long, sam), read = longServers); assertReachable(); shot("grouped-small") }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi")
    fun emptySmallAndLarge() {
        show(listOf(long, sam), fontScale = 2f) { emptyList<CloudServer>() }
        assertReachable()
        shot("empty-small-large-text")
        rule.node("cloud.account.menu.sam").performScrollTo().assertIsDisplayed()
    }

    @Test fun groupedLargeText() {
        show(listOf(long, sam), fontScale = 2f, read = longServers)
        assertReachable()
        shot("grouped-large-text")
        rule.node("cloud.row.sam.shared").performScrollTo().assertIsDisplayed()
        shot("grouped-large-text-end")
    }

    @Test fun emptyLargeText() { show(listOf(long, sam), dark = true, fontScale = 2f) { emptyList<CloudServer>() }; assertReachable(); shot("empty-large-text") }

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
        show(listOf(long, sam), fontScale = 1.3f) { emptyList<CloudServer>() }
        assertReachable()
        shot("empty-ru")
    }

    @Test @Config(qualifiers = "ar-rEG-ldrtl-w411dp-h891dp-xxhdpi")
    fun rightToLeftKeepsTheMenuOverTheChevrons() {
        show(read = both)
        val row = rule.node("cloud.row.ada.shared").bounds
        val menu = rule.node("cloud.account.menu.ada").bounds
        assertDp("menu over the chevrons", row.left + ServerDirectorySpec.inset + CloudServersSpec.rowTrailing / 2, menu.left + menu.width / 2)
    }
}
