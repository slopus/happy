package com.slopus.happy.ui.gates

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.home.AccountMenuSpec
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Onboarding's bar start (Kirill, iOS's 176784697): home's own account
 * button and the server's name, where home has them, in place of the
 * progress bar, so the person can switch servers mid-walk. Spec
 * ([OnboardingAccountBar]): home's bar ([com.slopus.happy.ui.connection.AgentTopBar],
 * 64 high, 16 in): the 48 target 24 from the window's edge (its 32 avatar
 * 32 in), centred in the bar, with room for a trailing action.
 * Tapped, home's menu with every account and Add. Renders for review when
 * HAPPY_SHOTS_DIR is set.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OnboardingAccountBarTest {
    @get:Rule val rule = createComposeRule()

    private val asked = mutableListOf<String>()

    private fun menu(name: String = "Acme", kept: Boolean = true) = AccountMenu(
        listOfNotNull(
            AccountMenuEntry("acme", name, detail = "acme.happy-clusters.com", agent = true, active = true),
            AccountMenuEntry("orchard", "Orchard", detail = "orchard.happy-clusters.com", agent = true).takeIf { kept },
        ),
    )

    private fun gate(id: String, kind: Kind, status: Status = Status.Open) = OnboardingGate(id, Scope.Member, Requirement.Optional, status, kind = kind)

    private val profile = gate("profile", Kind.Profile)
    private val inference = gate("inference", Kind.Inference(emptyList(), freeModel = true))
    private val teammates = gate("teammates", Kind.Teammates(invited = false, members = 1))
    private val notifications = gate("notifications", Kind.Notifications(false))

    private fun actions(plan: OnboardingPlan) = OnboardingActions(
        skip = { asked += "skip $it" },
        check = {},
        saveName = {},
        savePhoto = {},
        web = null,
        done = plan.currentDone && plan.stance == OnboardingPlan.Stance.Act,
        skippable = plan.skippable,
        teammates = TeammatesHost(invite = { error("not asked") }, share = {}),
        notifications = NotificationsHost(turnOn = { PushOutcome.Registered }, openSettings = {}, store = {}),
        // The app always hands the card step a host; without one it is the unavailable step, whose warning toast has its own Close.
        card = CardHost(null, start = { error("not asked") }, open = {}, sync = {}),
    )

    @Composable
    private fun Flow(gates: List<OnboardingGate>, passed: Set<String> = emptySet(), name: String = "Acme", drawer: Boolean = false, kept: Boolean = true) {
        val onboarding = CloudOnboarding(false, gates = gates)
        val plan = OnboardingPlan.of(onboarding, passed, null)
        // The app's rule ([CloudOnboardingPage]): the header only with another account on the phone.
        val menu = menu(name, kept)
        CloudOnboardingFlow(
            onboarding, plan, "@acme", "acme", "Olga", actions(plan),
            switcher = if (showsOnboardingHeader(menu, "acme")) {
                { OnboardingAccountBar(menu, "@acme", onSwitch = { asked += "switch $it" }, onConnect = { asked += "add" }, drawer = drawer, barAction = it) }
            } else null,
        )
    }

    /**
     * One rule for the walk (Kirill, 2026-12-15): the header only with
     * more than one account, the walked one counted.
     */
    @Test
    fun theHeaderIsThereOnlyWithMoreThanOneAccount() {
        assertFalse("the phone's only server's walk", showsOnboardingHeader(menu(kept = false), "acme"))
        assertTrue("a walk beside another account", showsOnboardingHeader(menu(), "acme"))
        assertFalse("a first server the menu has no row for yet", showsOnboardingHeader(AccountMenu(), "acme"))
        assertTrue("a walk the menu has no row for yet, beside one", showsOnboardingHeader(menu(kept = false), "orchard"))
    }

    /**
     * The phone's only server: no header on any step, the steps' own clear
     * bar with Get help's ⋮ instead, and a step that scrolls whole (the AI
     * step) has its scene where a list's is under that bar.
     */
    @Test
    fun aSingleAccountsWalkHasNoHeader() {
        var passed by mutableStateOf(emptySet<String>())
        rule.setHappyContent { Flow(listOf(profile, inference, teammates), passed, kept = false, drawer = true) }
        rule.onNodeWithTag(CloudOnboardingTags.ACCOUNT_BAR, useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithTag(com.slopus.happy.ui.tablet.MainPanelTags.DRAWER, useUnmergedTree = true).assertDoesNotExist()
        rule.node(com.slopus.happy.ui.components.HeaderTags.BAR).assertExists()
        passed = setOf("profile")
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        rule.onNodeWithTag(CloudOnboardingTags.ACCOUNT_BAR, useUnmergedTree = true).assertDoesNotExist()
        val bar = rule.node(com.slopus.happy.ui.components.HeaderTags.BAR).bounds
        val art = rule.node(com.slopus.happy.ui.connection.CloudTags.ART).bounds
        assertDp("the llama a list's lead under the bar", bar.bottom + com.slopus.happy.ui.connection.CloudSpec.listLead, art.top)
    }

    /**
     * Every step scrolls to the screen's top, under the clear bar and the
     * system's (Kirill, 2026-12-15), and under the header, which is opaque
     * and over it; its title stands on its line either way.
     */
    @Test
    fun everyStepScrollsUnderTheBarAndTheHeaderAndItsTitleStays() {
        var kept by mutableStateOf(false)
        rule.setHappyContent { Flow(listOf(profile, inference), kept = kept) }
        val scroll = { rule.onNode(androidx.compose.ui.test.hasScrollAction(), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.top }
        assertEquals("from the window's top, under the clear bar", 0f, scroll(), 1f)
        val title = rule.node(com.slopus.happy.ui.connection.CloudTags.TITLE).bounds
        kept = true
        rule.waitForIdle()
        assertEquals("from the window's top, under the header", 0f, scroll(), 1f)
        assertEquals("the title where it was", title, rule.node(com.slopus.happy.ui.connection.CloudTags.TITLE).bounds)
        val header = rule.node(CloudOnboardingTags.ACCOUNT_BAR_GROUND).bounds
        assertTrue("clear of the header", title.top >= header.bottom)
    }

    @Test
    fun homesAccountAndNameStandWhereHomeHasThemInPlaceOfTheProgress() {
        rule.setHappyContent { Flow(listOf(profile, inference)) }
        rule.onNodeWithTag("cloudOnboarding.progress", useUnmergedTree = true).assertDoesNotExist()
        val button = rule.node(AccountMenuTags.BUTTON).bounds
        assertBox("account", button, 24.dp, button.top, AccountMenuSpec.button, AccountMenuSpec.button)
        rule.assertNoOnboardingExit()
        val bar = rule.node(CloudOnboardingTags.ACCOUNT_BAR).bounds
        assertDp("centred in the bar", (bar.top + bar.bottom) / 2, (button.top + button.bottom) / 2)
        val name = rule.node(CloudOnboardingTags.SERVER_NAME).bounds
        assertTrue("the name after the account", name.left >= button.right)
        assertDp("the name on the same line", (button.top + button.bottom) / 2, (name.top + name.bottom) / 2)
        rule.onNodeWithText("Acme", useUnmergedTree = true).assertExists()
    }

    /**
     * On a phone, home has the drawer's ☰ first: the walk's bar has it too,
     * so the ☰, the account button and the name are exactly where home's
     * are, and a switch, which dissolves home in over the walk, moves nothing.
     */
    @Test
    fun withTheDrawerTheAccountIsOnHomesPixels() {
        rule.setHappyContent {
            val nav = androidx.navigation.compose.rememberNavController()
            val panel = androidx.compose.runtime.remember(nav) { com.slopus.happy.ui.tablet.MainPanel(nav).apply { drawer = true } }
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.tablet.LocalMainPanel provides panel) {
                androidx.compose.foundation.layout.Box {
                    com.slopus.happy.ui.connection.AgentHomeScreen(
                        "Acme", com.slopus.happy.agent.AgentFeed.Empty, com.slopus.happy.agent.AgentLinkStatus.Connected, menu(),
                        com.slopus.happy.ui.connection.AgentHomeActions(onOpenConversation = {}, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {}),
                    )
                    Flow(listOf(profile, inference), drawer = com.slopus.happy.ui.tablet.LocalMainPanel.current?.drawer == true)
                }
            }
        }
        val buttons = rule.onAllNodes(androidx.compose.ui.test.hasTestTag(AccountMenuTags.BUTTON), useUnmergedTree = true).fetchSemanticsNodes().map { it.boundsInRoot }
        assertEquals(2, buttons.size)
        assertEquals("the account button on home's pixels", buttons[0], buttons[1])
        val homeTitle = rule.node(com.slopus.happy.ui.connection.AgentHomeTags.TITLE).bounds
        val name = rule.node(CloudOnboardingTags.SERVER_NAME).bounds
        assertDp("the name where home's starts", homeTitle.left, name.left)
        assertDp("the name on home's line", homeTitle.top, name.top)
        // The drawer's ☰ before it, as home's.
        val menus = rule.onAllNodes(androidx.compose.ui.test.hasTestTag(com.slopus.happy.ui.tablet.MainPanelTags.DRAWER), useUnmergedTree = true).fetchSemanticsNodes().map { it.boundsInRoot }
        assertEquals(2, menus.size)
        assertEquals("the ☰ on home's pixels", menus[0], menus[1])
    }

    @Test
    fun aLongNameLeavesRoomForABarAction() {
        rule.setHappyContent { Flow(listOf(gate("paymentMethod", Kind.PaymentMethod)), name = "The Very Long Name Of A Server Somebody Made") }
        val name = rule.node(CloudOnboardingTags.SERVER_NAME).bounds
        val skip = rule.barSkip().bounds
        assertTrue("clear of Skip", name.right <= skip.left)
    }

    @Test
    fun skipTakesTheClearBarsMenuPlace() {
        rule.setHappyContent { Flow(listOf(gate("paymentMethod", Kind.PaymentMethod)), kept = false) }
        rule.node(AccountMenuTags.BUTTON).assertDoesNotExist()
        rule.barSkip().assertExists()
        rule.node(CloudTags.MENU).assertDoesNotExist()
    }

    @Test
    fun skipTakesTheAccountBarsMenuPlace() {
        rule.setHappyContent { Flow(listOf(gate("paymentMethod", Kind.PaymentMethod))) }
        rule.node(AccountMenuTags.BUTTON).assertExists()
        rule.barSkip().assertExists()
        rule.node(CloudTags.MENU).assertDoesNotExist()
    }

    @Test
    fun aStepWithoutSkipKeepsGetHelp() {
        rule.setHappyContent { Flow(listOf(profile, inference)) }
        rule.node(CloudTags.MENU).performTouchInput { click() }
        rule.onNodeWithText("Get help").assertExists()
    }

    @Test
    fun skipIsTappableBesideTheAccountBar() {
        rule.setHappyContent { Flow(listOf(gate("paymentMethod", Kind.PaymentMethod)), drawer = true) }
        rule.assertNoOnboardingExit()
        rule.barSkip().performTouchInput { click() }
        rule.waitForIdle()
        assertEquals(listOf("skip paymentMethod"), asked)
    }

    @Test
    fun itOpensHomesMenuToSwitchOrAdd() {
        rule.setHappyContent { Flow(listOf(profile, inference)) }
        rule.node(AccountMenuTags.BUTTON).performClick()
        rule.node(AccountMenuTags.entry("acme")).assertExists()
        rule.node(AccountMenuTags.entry("orchard")).performClick()
        assertEquals(listOf("switch orchard"), asked)
        rule.node(AccountMenuTags.BUTTON).performClick()
        rule.node(AccountMenuTags.ADD).performClick()
        assertEquals(listOf("switch orchard", "add"), asked)
    }

    /** One bar for the walk: it stays where it is from one step to the next. */
    @Test
    fun itStaysPutAcrossSteps() {
        var passed by mutableStateOf(emptySet<String>())
        rule.setHappyContent { Flow(listOf(profile, inference), passed) }
        val first = rule.node(AccountMenuTags.BUTTON).bounds
        passed = setOf("profile")
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals(first, rule.node(AccountMenuTags.BUTTON).bounds)
    }

    // ---- Renders for review, written only when HAPPY_SHOTS_DIR is set ---------------------------

    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun shot(name: String, dark: Boolean = false, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        // A phone's shell: the drawer's ☰ shows, as in the app.
        rule.setHappyContent(dark = dark) {
            val nav = androidx.navigation.compose.rememberNavController()
            val panel = androidx.compose.runtime.remember(nav) { com.slopus.happy.ui.tablet.MainPanel(nav).apply { drawer = true } }
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.tablet.LocalMainPanel provides panel) { content() }
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(2_000)
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun shotProfile() = shot("bar-1-profile") { Flow(listOf(profile, inference, teammates, notifications), drawer = true) }

    @Test fun shotInference() = shot("bar-2-inference") { Flow(listOf(profile.copy(status = Status.Done), inference, teammates, notifications), passed = setOf("profile"), drawer = true) }

    @Test fun shotTeammates() = shot("bar-3-teammates") {
        Flow(listOf(profile.copy(status = Status.Done), inference.copy(status = Status.Done), teammates, notifications), passed = setOf("profile", "inference"), drawer = true) }

    @Test fun shotNotificationsDark() = shot("bar-4-notifications-dark", dark = true) {
        Flow(listOf(profile.copy(status = Status.Done), inference.copy(status = Status.Done), teammates.copy(status = Status.Done), notifications), passed = setOf("profile", "inference", "teammates"), drawer = true) }

    /** Home's own bar, to hold the steps' against: the account and name on the same pixels. */
    @Test fun shotHome() = shot("bar-0-home") {
        val nav = androidx.navigation.compose.rememberNavController()
        val panel = androidx.compose.runtime.remember(nav) { com.slopus.happy.ui.tablet.MainPanel(nav).apply { drawer = true } }
        androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.tablet.LocalMainPanel provides panel) {
            com.slopus.happy.ui.connection.AgentHomeScreen(
                "Acme", com.slopus.happy.agent.AgentFeed.Empty, com.slopus.happy.agent.AgentLinkStatus.Connected, menu(),
                com.slopus.happy.ui.connection.AgentHomeActions(onOpenConversation = {}, onCompose = {}, onSettings = {}, onSettingsRow = {}, onSwitchAccount = {}, onAdd = {}),
            )
        }
    }

    @Test fun shotSingleInference() = shot("bar-6-single-inference") {
        Flow(listOf(profile.copy(status = Status.Done), inference, teammates, notifications), passed = setOf("profile"), drawer = true, kept = false) }

    @Test fun shotMenuOpen() {
        assumeTrue(dir != null)
        shot("bar-5-menu-open") { Flow(listOf(profile, inference, teammates, notifications), drawer = true) }
        rule.node(AccountMenuTags.BUTTON).performClick()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir!!, "bar-5-menu-open.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
