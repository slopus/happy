package com.slopus.happy.ui.gates

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color as AndroidColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.plugins.Installability
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.Plugin
import com.slopus.happy.plugins.PluginImage
import com.slopus.happy.plugins.PluginInstallation
import com.slopus.happy.plugins.PluginsSnapshot
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.connection.CloudSpec
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartGallerySpec
import com.slopus.happy.ui.start.StartSpec
import kotlinx.coroutines.flow.MutableStateFlow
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
import kotlin.math.abs

/**
 * Onboarding's tools step: the title alone over GitHub's card, any other
 * needed plugin's row, the tool groups one gap under, and the one action at
 * the bottom, Continue, greyed out until a tool is connected; Skip is the
 * bar's while the gate is optional.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PluginsStepTest {
    @get:Rule val rule = createComposeRule()

    private val asked = mutableListOf<String>()

    /** The catalog a Happy Cloud server offers. */
    private val catalog = listOf(
        "github" to "GitHub", "gitlab" to "GitLab", "vercel" to "Vercel", "cloudflare" to "Cloudflare", "kubernetes" to "Kubernetes",
        "grafana" to "Grafana", "app_store" to "App Store Connect", "google_play" to "Google Play", "revenuecat" to "RevenueCat",
        "stripe" to "Stripe", "search_console" to "Google Search Console", "browser_use" to "Browser Use", "browserbase" to "Browserbase",
        "firecrawl" to "Firecrawl", "mcp" to "Remote MCP", "telegram" to "Telegram Bot", "linear" to "Linear",
    )

    private fun loaded(vararg active: String, pictures: Boolean = false) = PluginsState.Loaded(
        PluginsSnapshot(
            catalog.map { (id, name) ->
                Plugin(
                    id, id, name, "", "1", if (pictures) PluginImage("/logos/${id.replace('_', '-')}.png", null) else null, emptyList(), true, emptyList(),
                    Installability.Installable, false,
                )
            },
            active.map { PluginInstallation("i-$it", it, it, 1, null, InstallationStatus.Active, null, null, true) },
            canManage = true,
        ),
    )

    private fun gate(
        requirement: Requirement = Requirement.Optional,
        status: Status = Status.Open,
        required: List<String> = emptyList(),
    ) = OnboardingGate(
        "plugins", Scope.Server, requirement, status,
        kind = Kind.Plugins(required, catalog.filter { it.first == GITHUB || it.first in required }.map { (id, name) -> Kind.Plugins.Plugin(id, name, required = id in required, active = false) }),
    )

    private fun step(gate: OnboardingGate, state: MutableStateFlow<PluginsState>, kept: Boolean = false): @Composable () -> Unit = {
        val onboarding = CloudOnboarding(false, gates = listOf(OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile), gate))
        val plan = OnboardingPlan.of(onboarding, setOf("profile"), "plugins")
        val actions = OnboardingActions(
            skip = { asked += "skip $it" },
            check = { asked += "check" },
            saveName = {},
            savePhoto = {},
            web = null,
            done = plan.currentDone && plan.stance == OnboardingPlan.Stance.Act,
            skippable = plan.skippable,
            leave = { asked += "leave" },
            plugins = PluginsHost(state, open = { asked += "open $it" }, refresh = {}),
        )
        // [kept]: another account on the phone, so the header is over the step ([showsOnboardingHeader]).
        val menu = com.slopus.happy.ui.home.AccountMenu(
            listOfNotNull(
                com.slopus.happy.ui.home.AccountMenuEntry("acme", "Acme", agent = true, active = true),
                com.slopus.happy.ui.home.AccountMenuEntry("orchard", "Orchard", agent = true).takeIf { kept },
            ),
        )
        CloudOnboardingFlow(
            onboarding, plan, "@acme", "acme", "Olga", actions,
            switcher = if (showsOnboardingHeader(menu, "acme")) { { OnboardingAccountBar(menu, "@acme", onSwitch = {}, onConnect = {}, barAction = it) } } else null,
        )
    }

    private fun show(gate: OnboardingGate = gate(), state: MutableStateFlow<PluginsState> = MutableStateFlow(loaded()), kept: Boolean = false) {
        rule.setHappyContent { step(gate, state, kept)() }
        rule.waitForIdle()
    }

    private fun box(tag: String): DpRect = rule.node(tag).bounds

    private val column = PHONE_WIDTH.dp - CloudSpec.sidePadding * 2

    // ---- The step ---------------------------------------------------------------------------------

    @Test
    fun theTitleStandsAloneAndTheGroupsStartOneGapUnderTheCard() {
        show()
        rule.onNodeWithText("Connect your tools").assertIsDisplayed()
        rule.onAllNodesWithText("Start with GitHub", substring = true).assertCountEquals(0)
        rule.onAllNodesWithText("Chief of Staff", substring = true).assertCountEquals(0)
        val card = box(OnboardingStepTags.GITHUB_CARD)
        // No line under the title: the card is the column's one gap under it.
        assertDp("card top", box(CloudTags.TITLE).bottom + CloudSpec.gap, card.top)
        // And the first group's name the same gap under the card, nothing between.
        assertDp("groups top", card.bottom + CloudSpec.gap, box(OnboardingStepTags.MORE).top)
        assertDp("first tools card top", box(OnboardingStepTags.MORE).top, box(OnboardingStepTags.tools(ToolJob.Ship)).top)
    }

    @Test
    fun theOtherToolsAreCardsThatSayWhyUnderTheirDrawingThenTheirLogos() {
        show()
        val ship = box(OnboardingStepTags.tools(ToolJob.Ship))
        assertDp("card left", CloudSpec.sidePadding, ship.left)
        assertDp("card width", column, ship.width)
        // The drawing keeps the top end corner; the words start 24% of the width down, 20 in, on two lines of 29.
        val pitch = box(OnboardingStepTags.pitch(ToolJob.Ship))
        assertDp("pitch top", ship.top + column * ToolsSpec.ART_ROOM, pitch.top)
        assertDp("pitch left", ship.left + 20.dp, pitch.left)
        assertDp("pitch width", column - 40.dp, pitch.width)
        assertDp("pitch height", 58, pitch.height)
        rule.onNodeWithText("Manage your\ndeployments").assertExists()
        // A line under it, 4 under, as every card has.
        val note = box(OnboardingStepTags.note(ToolJob.Ship))
        assertDp("note top", pitch.bottom + 4.dp, note.top)
        assertDp("note left", pitch.left, note.left)
        rule.onNodeWithText("Deploy, roll back and monitor from anywhere").assertExists()
        // Then its logos alone, 16 under: five across the card, 56 at most, the card ending 20 under them.
        val ids = listOf("vercel", "cloudflare", "kubernetes", "grafana", "gitlab")
        val tiles = ids.map { box(OnboardingStepTags.plugin(it)) }
        val side = minOf(56.dp, (column - 40.dp - 12.dp * 4) / 5)
        for (tile in tiles) {
            assertDp("tile top", note.bottom + 16.dp, tile.top)
            assertDp("tile width", side, tile.width)
            assertDp("tile height", side, tile.height)
        }
        assertDp("first tile left", ship.left + 20.dp, tiles.first().left)
        assertDp("last tile right", ship.right - 20.dp, tiles.last().right)
        assertDp("card bottom", tiles[0].bottom + 20.dp, ship.bottom)
        // No names under the logos; a screen reader still hears them.
        rule.onAllNodesWithText("Vercel").assertCountEquals(0)
        rule.onNodeWithContentDescription("Vercel").assertExists()
        // The next card 16 under, and the last one with its line about making one's own.
        val apps = box(OnboardingStepTags.tools(ToolJob.Apps))
        assertDp("second card top", ship.bottom + 16.dp, apps.top)
        rule.onNodeWithText("Send apps for review\nand view analytics").assertExists()
        assertDp("second pitch height", 58, box(OnboardingStepTags.pitch(ToolJob.Apps)).height)
        for (id in listOf("app_store", "google_play", "revenuecat", "stripe", "search_console")) rule.onNodeWithTag(OnboardingStepTags.plugin(id)).assertExists()
        val more = box(OnboardingStepTags.tools(ToolJob.More))
        assertDp("third card top", apps.bottom + 16.dp, more.top)
        // Seventeen in the catalog: "10+".
        rule.onNodeWithText("And more with our\nlibrary of 10+ plugins").assertExists()
        rule.onNodeWithText("You can also create your own with just a prompt").assertExists()
        assertDp("third pitch height", 58, box(OnboardingStepTags.pitch(ToolJob.More)).height)
        // Five a card: the sixth waits in Plugins.
        for (id in listOf("browser_use", "firecrawl", "telegram", "browserbase", "mcp")) rule.onNodeWithTag(OnboardingStepTags.plugin(id)).assertExists()
        rule.onAllNodesWithTag(OnboardingStepTags.plugin("linear")).assertCountEquals(0)
        // A logo opens its tool; the words don't.
        rule.onNodeWithTag(OnboardingStepTags.pitch(ToolJob.Ship), useUnmergedTree = true).performClick()
        rule.onNodeWithTag(OnboardingStepTags.note(ToolJob.Ship), useUnmergedTree = true).performClick()
        assertEquals(emptyList<String>(), asked)
        rule.onNodeWithTag(OnboardingStepTags.plugin("vercel"), useUnmergedTree = true).performClick()
        assertEquals(listOf("open vercel"), asked)
    }

    @Test
    fun everyBackdropKeepsItsDrawingInTheSafeCorner() {
        val resources = ApplicationProvider.getApplicationContext<Context>().resources
        for (job in ToolJob.entries) {
            val art = BitmapFactory.decodeResource(resources, job.art, BitmapFactory.Options().apply { inScaled = false })
            val ground = job.ground.toArgb()
            var left = art.width
            var top = art.height
            var right = -1
            var bottom = -1
            val row = IntArray(art.width)
            for (y in 0 until art.height) {
                art.getPixels(row, 0, art.width, 0, y, art.width, 1)
                for (x in 0 until art.width) {
                    // The drawing is bright on its ground; the doodles behind it are a few steps off it.
                    val far = maxOf(
                        abs(AndroidColor.red(row[x]) - AndroidColor.red(ground)),
                        abs(AndroidColor.green(row[x]) - AndroidColor.green(ground)),
                        abs(AndroidColor.blue(row[x]) - AndroidColor.blue(ground)),
                    )
                    if (far > 70) {
                        left = minOf(left, x); right = maxOf(right, x); top = minOf(top, y); bottom = maxOf(bottom, y)
                    }
                }
            }
            val width = art.width.toFloat()
            assertTrue("$job has a drawing", right > left && bottom > top)
            assertTrue("$job drawing starts at ${left / width}", left / width >= ToolsSpec.ART_SAFE_START)
            assertTrue("$job drawing ends at ${right / width}", right / width <= ToolsSpec.ART_SAFE_END)
            assertTrue("$job drawing top at ${top / width}", top / width >= ToolsSpec.ART_SAFE_TOP)
            assertTrue("$job drawing bottom at ${bottom / width}", bottom / width <= ToolsSpec.ART_SAFE_BOTTOM)
            // The words start under it, and the lower half is the card's ground for them.
            assertTrue("$job words under the corner", ToolsSpec.ART_ROOM > ToolsSpec.ART_SAFE_BOTTOM)
        }
    }

    // ---- Logos shipped in the app -----------------------------------------------------------------

    @Test
    fun everyToolTheStepNamesHasItsLogoInTheApp() {
        val resources = ApplicationProvider.getApplicationContext<Context>().resources
        val named = listOf(GITHUB) + ToolJob.entries.flatMap { it.ids } + MORE_FIRST
        assertEquals(named.toSet(), BUNDLED_TOOLS.keys)
        for (id in named) {
            val tool = BUNDLED_TOOLS.getValue(id)
            assertEquals(id, tool.id)
            assertTrue("$id has a name", tool.name.isNotBlank())
            // A 56 logo at the densest screen, and no more.
            val logo = BitmapFactory.decodeResource(resources, tool.logo, BitmapFactory.Options().apply { inScaled = false })
            assertEquals("$id logo width", 224, logo.width)
            assertEquals("$id logo height", 224, logo.height)
        }
    }

    /** The step's first frame, the catalog not yet read and nothing fetched: the cards and every logo are drawn already (Kirill). */
    @Test
    fun theCardsAndTheirLogosAreDrawnBeforeTheCatalogAnswers() {
        val state = MutableStateFlow<PluginsState>(PluginsState.Loading)
        show(state = state)
        val ids = ToolJob.Ship.ids + ToolJob.Apps.ids + MORE_FIRST
        val tags = listOf(OnboardingStepTags.GITHUB_CARD, OnboardingStepTags.GITHUB_LOGO, OnboardingStepTags.MORE) +
            ToolJob.entries.map { OnboardingStepTags.tools(it) } + ids.map { OnboardingStepTags.plugin(it) }
        val before = tags.map(::box)
        rule.onNodeWithContentDescription("Google Search Console").assertExists()
        // No picture source at all here: what is drawn is the app's own. Each logo covers its tile, not the card's ground.
        val frame = rule.onRoot().captureToImage().asAndroidBitmap()
        val onScreen = listOf(OnboardingStepTags.GITHUB_LOGO to GitHubCardSpec.bottom) + ToolJob.Ship.ids.map { OnboardingStepTags.plugin(it) to ToolJob.Ship.ground }
        for ((tag, ground) in onScreen) {
            val tile = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            var drawn = 0
            var seen = 0
            for (x in tile.left.toInt() + 8 until tile.right.toInt() - 8 step 6) {
                for (y in tile.top.toInt() + 8 until minOf(tile.bottom.toInt() - 8, frame.height) step 6) {
                    val pixel = frame.getPixel(x, y)
                    seen++
                    val far = maxOf(
                        abs(AndroidColor.red(pixel) - (ground.red * 255).toInt()),
                        abs(AndroidColor.green(pixel) - (ground.green * 255).toInt()),
                        abs(AndroidColor.blue(pixel) - (ground.blue * 255).toInt()),
                    )
                    if (far > 24) drawn++
                }
            }
            assertTrue("$tag is on the first frame", seen > 0)
            assertTrue("$tag has its logo on the first frame ($drawn of $seen)", drawn * 2 > seen)
        }
        // Until the catalog knows a tool, its logo opens nothing.
        rule.onNodeWithTag(OnboardingStepTags.plugin("vercel"), useUnmergedTree = true).assertIsNotEnabled()

        rule.runOnIdle { state.value = loaded() }
        rule.waitForIdle()
        // The catalog arrives and nothing moves; the logos are now ways in.
        assertEquals(before, tags.map(::box))
        rule.onNodeWithTag(OnboardingStepTags.plugin("vercel"), useUnmergedTree = true).performClick()
        assertEquals(listOf("open vercel"), asked)
    }

    @Test
    fun whereTheCatalogCantBeReadTheCardsStay() {
        show(state = MutableStateFlow(PluginsState.Failed))
        for (job in ToolJob.entries) rule.onNodeWithTag(OnboardingStepTags.tools(job)).assertExists()
        rule.onNodeWithText("Try again").assertIsDisplayed()
    }

    @Test
    fun theLibraryIsCountedInTensAndNotAtAllUnderTen() {
        assertEquals(10, libraryCount(loaded()))
        assertEquals(null, libraryCount(PluginsState.Loading))
        val few = PluginsState.Loaded(PluginsSnapshot(loaded().snapshot.plugins.take(9), emptyList(), canManage = true))
        assertEquals(null, libraryCount(few))
        val many = PluginsState.Loaded(PluginsSnapshot(List(47) { loaded().snapshot.plugins[0].copy(id = "p$it", key = "p$it") }, emptyList(), canManage = true))
        assertEquals(40, libraryCount(many))
    }

    @Test
    fun anotherNeededPluginKeepsItsRowUnderTheCard() {
        show(gate(required = listOf("linear")))
        val card = box(OnboardingStepTags.GITHUB_CARD)
        // Its picture, 56, and 12 over and under it, as before.
        val row = box(OnboardingStepTags.plugin("linear"))
        assertBox("Linear's row", row, CloudSpec.sidePadding, card.bottom + CloudSpec.rowGap, column, 80.dp)
        rule.onNodeWithText("Required").assertIsDisplayed()
        rule.onNodeWithText("Set up").assertIsDisplayed()
        // Something needed is missing: Continue stays greyed out; the optional gate can still be skipped from the bar.
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Continue").assertIsNotEnabled()
        rule.barSkip().assertExists()
    }

    // ---- The step's scroll ------------------------------------------------------------------------

    /** Under the header the whole step scrolls to the screen's edges, under the header and under the action, cut short of neither (Kirill). */
    @Test
    fun theStepScrollsToBothEdgesOfTheScreenUnderTheBarAndTheAction() {
        show(kept = true)
        fun drawn(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot
        val screen = rule.onRoot().fetchSemanticsNode().boundsInRoot
        val action = drawn(CloudTags.PRIMARY)
        // At rest the first tools card runs on under the action, whole: not cut where the action begins.
        val ship = OnboardingStepTags.tools(ToolJob.Ship)
        assertTrue("the card starts over the action", drawn(ship).top < action.top)
        assertTrue("the card goes on under the action", drawn(ship).bottom > action.top)
        val whole = with(rule.density) { box(ship).bottom.toPx() }
        assertEquals("the card is drawn to its end, or the screen's", minOf(whole, screen.bottom), drawn(ship).bottom, 1f)

        rule.onNode(hasScrollAction()).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 100_000f) }
        rule.waitForIdle()
        // At its end the last card rests the margin over the action, which did not move.
        assertEquals(action, drawn(CloudTags.PRIMARY))
        assertDp("last card bottom", box(CloudTags.PRIMARY).top - StartGallerySpec.margin, box(OnboardingStepTags.tools(ToolJob.More)).bottom)
        // What scrolled past the top goes to the screen's edge, under the bar: not cut where the bar ends.
        val cards = listOf(OnboardingStepTags.GITHUB_CARD, ship, OnboardingStepTags.tools(ToolJob.Apps))
        val passing = cards.single { box(it).top < 0.dp && box(it).bottom > 0.dp }
        assertEquals("the passing card is drawn from the screen's top", 0f, drawn(passing).top, 1f)
        rule.onNodeWithText("Connect your tools").assertIsNotDisplayed()
    }

    /**
     * The phone's only account has no header (Kirill, 2026-12-15): under its
     * clear bar the whole step still scrolls to the screen's edge, as under
     * the header.
     */
    @Test
    fun withoutTheHeaderTheStepStillScrollsToTheEdge() {
        show()
        rule.onNodeWithTag(CloudOnboardingTags.ACCOUNT_BAR, useUnmergedTree = true).assertDoesNotExist()
        fun drawn(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot
        val bar = drawn(com.slopus.happy.ui.components.HeaderTags.BAR)
        assertEquals("the scene a raised step's lead under the bar", bar.bottom + with(rule.density) { CloudSpec.raisedLead.toPx() }, drawn(CloudTags.ART).top, 1f)
        rule.onNode(hasScrollAction()).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 100_000f) }
        rule.waitForIdle()
        val cards = listOf(OnboardingStepTags.GITHUB_CARD, OnboardingStepTags.tools(ToolJob.Ship), OnboardingStepTags.tools(ToolJob.Apps))
        val passing = cards.single { box(it).top < 0.dp && box(it).bottom > 0.dp }
        assertEquals("the passing card is drawn from the screen's top, under the bar", 0f, drawn(passing).top, 1f)
    }

    /** The action is opaque always (Kirill): whatever scrolls under it, a dark card or the gradient, its ground is the same. */
    @Test
    fun theActionIsOpaqueOverWhateverScrollsUnderIt() {
        show()
        fun ground(): Int {
            val pill = rule.onNodeWithTag(CloudTags.PRIMARY).fetchSemanticsNode().boundsInRoot
            val frame = rule.onRoot().captureToImage().asAndroidBitmap()
            // Inside the pill, clear of its words and its round ends.
            return frame.getPixel((pill.left + pill.height).toInt(), ((pill.top + pill.bottom) / 2).toInt())
        }
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Continue").assertIsDisplayed()
        // At rest a dark card runs under it; at the end, the gradient.
        assertTrue(box(OnboardingStepTags.tools(ToolJob.Ship)).bottom > box(CloudTags.PRIMARY).top)
        val overCard = ground()
        rule.onNode(hasScrollAction()).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 100_000f) }
        rule.waitForIdle()
        assertTrue(box(OnboardingStepTags.tools(ToolJob.More)).bottom < box(CloudTags.PRIMARY).top)
        assertEquals(overCard, ground())
        assertEquals(255, AndroidColor.alpha(overCard))
    }

    /** The step's one action is where every step with one action has it: the AI step's, and a done step's Continue. */
    @Test
    fun theActionIsWhereTheOtherStepsHaveTheirOneAction() {
        val which = mutableStateOf(0)
        val gate = gate()
        val open = OnboardingActions(
            skip = {}, check = {}, saveName = {}, savePhoto = {}, web = null, done = false, skippable = true, leave = {},
            plugins = PluginsHost(MutableStateFlow(loaded()), open = {}, refresh = {}),
        )
        val done = OnboardingActions(skip = {}, check = {}, saveName = {}, savePhoto = {}, web = null, done = true, skippable = false, leave = {})
        rule.setHappyContent {
            when (which.value) {
                0 -> PluginsStep(gate.kind as Kind.Plugins, open)
                1 -> InferenceStep(OnboardingGate("inference", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Inference(emptyList(), false)), open, "@acme")
                2 -> NotificationsStep(done)
                else -> ContinueOnComputerStep(OnboardingGate(OnboardingGate.CONTINUE_ON_COMPUTER, Scope.Member, Requirement.Optional, Status.Done, kind = Kind.ContinueOnComputer(true)), "@acme", done)
            }
        }
        rule.waitForIdle()
        val here = box(CloudTags.PRIMARY)
        assertDp("action bottom", rule.onRoot().bounds.bottom - StartSpec.bottomPadding, here.bottom)
        assertDp("action height", RoundButtonSize.Large.height, here.height)
        for (other in 1..2) {
            rule.runOnIdle { which.value = other }
            rule.waitForIdle()
            assertEquals("step $other", here, box(CloudTags.PRIMARY))
        }
        // A step with two actions has its second one there, the first a pill's gap over it: a done Set up your desktop's Scan QR code under Continue.
        rule.runOnIdle { which.value = 3 }
        rule.waitForIdle()
        assertEquals(here, box(CloudTags.SECONDARY))
        assertDp("pill gap", CloudSpec.pillGap, here.top - box(CloudTags.PRIMARY).bottom)
    }

    // ---- The action at the bottom -----------------------------------------------------------------

    /** Optional: Skip in the bar skips the gate; Continue greyed out until GitHub is connected, then on in its very place, and it skips too while the gate is open. */
    @Test
    fun continueTurnsOnInPlaceOnceGitHubIsConnectedAndSkipIsTheBars() {
        val state = MutableStateFlow<PluginsState>(loaded())
        show(state = state)
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Continue").assertIsNotEnabled()
        rule.onAllNodesWithText("Set up later").assertCountEquals(0)
        rule.onAllNodesWithText("Skip for now").assertCountEquals(0)
        rule.onAllNodesWithTag(CloudTags.SECONDARY).assertCountEquals(0)
        val action = box(CloudTags.PRIMARY)
        assertDp("action height", RoundButtonSize.Large.height, action.height)
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        rule.waitForIdle()
        assertEquals(emptyList<String>(), asked)
        rule.barSkip().performClick()
        rule.waitForIdle()
        assertEquals(listOf("skip plugins"), asked)

        asked.clear()
        rule.runOnIdle { state.value = loaded("github") }
        rule.waitForIdle()
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Continue").assertIsEnabled()
        // Nothing jumps.
        assertEquals(action, box(CloudTags.PRIMARY))
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        rule.waitForIdle()
        assertEquals(listOf("skip plugins"), asked)
    }

    @Test
    fun anyOtherToolConnectedOffersContinueToo() {
        show(state = MutableStateFlow(loaded("vercel")))
        rule.onNodeWithText("Continue").assertIsDisplayed()
        rule.onAllNodesWithText("Set up later").assertCountEquals(0)
    }

    @Test
    fun aRequiredGateOffersNothingUntilItIsDoneThenContinueLeaves() {
        show(gate(requirement = Requirement.Required), MutableStateFlow(loaded("github")))
        // Greyed out until the server says it is done, even with a tool connected, and no Skip.
        rule.onNodeWithTag(CloudTags.PRIMARY).assertTextEquals("Continue").assertIsNotEnabled()
        rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
        rule.waitForIdle()
        assertEquals(emptyList<String>(), asked)
        rule.assertNoSkip()
        rule.onAllNodesWithText("Set up later").assertCountEquals(0)
    }

    @Test
    fun aGateThatIsDoneContinuesByLeaving() {
        show(gate(requirement = Requirement.Required, status = Status.Done), MutableStateFlow(loaded("github")))
        rule.onNodeWithText("Continue").performClick()
        rule.waitForIdle()
        assertEquals(listOf("leave"), asked)
    }

    @Test
    fun aToolIsConnectedByTheCatalogOrBeforeItAnswersByTheGate() {
        val kind = gate().kind as Kind.Plugins
        assertFalse(toolConnected(kind, loaded()))
        assertTrue(toolConnected(kind, loaded("github")))
        assertTrue(toolConnected(kind, loaded("stripe")))
        assertFalse(toolConnected(kind, PluginsState.Loading))
        assertTrue(toolConnected(Kind.Plugins(emptyList(), listOf(Kind.Plugins.Plugin("github", "GitHub", required = false, active = true))), PluginsState.Loading))
    }

    // ---- GitHub's card ----------------------------------------------------------------------------

    @Test
    fun theCardHasItsPointsAndAButtonAsWideAsItself() {
        show()
        val spec = GitHubCardSpec
        val card = box(OnboardingStepTags.GITHUB_CARD)
        assertDp("card left", CloudSpec.sidePadding, card.left)
        assertDp("card width", column, card.width)
        assertBox("logo", box(OnboardingStepTags.GITHUB_LOGO), card.left + spec.padding, card.top + spec.padding, spec.picture, spec.picture)
        val name = box(OnboardingStepTags.GITHUB_NAME)
        assertDp("name left", card.left + spec.padding + spec.picture + spec.pictureGap, name.left)
        assertDp("name height", 24, name.height)
        // Why connect it, one line under the name; the two centred on the logo.
        val pitch = box(OnboardingStepTags.GITHUB_PITCH)
        rule.onNodeWithText("GitHub").assertIsDisplayed()
        rule.onNodeWithText("Let your agents ship").assertIsDisplayed()
        // The card says Connect once, on its button (Kirill).
        rule.onAllNodesWithText("Connect GitHub").assertCountEquals(0)
        assertDp("pitch top", name.bottom, pitch.top)
        assertDp("pitch left", name.left, pitch.left)
        assertDp("pitch height", 19, pitch.height)
        assertDp("words' centre", card.top + spec.padding + spec.picture / 2, (name.top + pitch.bottom) / 2)
        val points = listOf("Read and push code", "Open and merge pull requests", "Follow CI and re-run checks").map { rule.onNodeWithText(it).assertIsDisplayed().bounds }
        assertDp("first point top", card.top + spec.padding + spec.picture + spec.pointsLead, points[0].top)
        assertDp("second point top", points[0].bottom + spec.pointGap, points[1].top)
        assertDp("third point top", points[1].bottom + spec.pointGap, points[2].top)
        assertDp("point left", card.left + spec.padding + spec.pointIcon + spec.pointIconGap, points[0].left)
        for (point in points) assertDp("point height", 20, point.height)
        val button = box(OnboardingStepTags.plugin(GITHUB))
        assertBox("button", button, card.left + spec.padding, points[2].bottom + spec.buttonLead, column - spec.padding * 2, RoundButtonSize.Large.height)
        assertDp("card bottom", button.bottom + spec.padding, card.bottom)
        rule.onNodeWithText("Connect").assertIsDisplayed()
        // Nothing else: no description, no "Required", no "Set up".
        rule.onAllNodesWithText("Required").assertCountEquals(0)
        rule.onAllNodesWithText("Set up").assertCountEquals(0)
    }

    @Test
    fun onlyTheCardsButtonConnects() {
        show()
        rule.onNodeWithTag(OnboardingStepTags.GITHUB_NAME, useUnmergedTree = true).performClick()
        rule.onNodeWithTag(OnboardingStepTags.GITHUB_LOGO, useUnmergedTree = true).performClick()
        rule.onNodeWithText("Read and push code").performClick()
        assertEquals(emptyList<String>(), asked)
        rule.onNodeWithContentDescription("Connect GitHub").performClick()
        assertEquals(listOf("open github"), asked)
    }

    @Test
    fun connectedTheButtonStaysDisabledWithACheckAndNothingMoves() {
        val state = MutableStateFlow<PluginsState>(loaded())
        show(state = state)
        val tags = listOf(
            OnboardingStepTags.GITHUB_CARD, OnboardingStepTags.GITHUB_LOGO, OnboardingStepTags.GITHUB_NAME, OnboardingStepTags.GITHUB_PITCH,
            OnboardingStepTags.plugin(GITHUB), OnboardingStepTags.MORE,
        )
        val before = tags.map(::box)
        rule.runOnIdle { state.value = loaded("github") }
        rule.waitForIdle()
        // The pill is where it was, as large; only what it says changed.
        assertEquals(before, tags.map(::box))
        val button = box(OnboardingStepTags.plugin(GITHUB))
        rule.onAllNodesWithText("Connect").assertCountEquals(0)
        // The name and its line stay as they were.
        rule.onNodeWithText("GitHub").assertIsDisplayed()
        rule.onNodeWithText("Let your agents ship").assertIsDisplayed()
        rule.onAllNodesWithContentDescription("Connect GitHub").assertCountEquals(0)
        rule.onNodeWithText("Connected", useUnmergedTree = true).assertIsDisplayed()
        val connected = box(OnboardingStepTags.GITHUB_CONNECTED)
        assertDp("connected centre x", (button.left + button.right) / 2, (connected.left + connected.right) / 2)
        assertDp("connected centre y", (button.top + button.bottom) / 2, (connected.top + connected.bottom) / 2)
        // Disabled: it says so, and a tap asks for nothing.
        rule.onNodeWithTag(OnboardingStepTags.plugin(GITHUB)).assertIsNotEnabled()
        rule.onNodeWithContentDescription("GitHub, Connected").assertExists()
        rule.onNodeWithTag(OnboardingStepTags.plugin(GITHUB)).performClick()
        assertEquals(emptyList<String>(), asked)
    }

    /** Twice the text: the card grows with its words rather than cutting them, and the action stays in view. */
    @Test
    @Config(qualifiers = PHONE, fontScale = 2f)
    fun atTheLargestTextTheCardGrowsWithItsWords() {
        show()
        val card = box(OnboardingStepTags.GITHUB_CARD)
        val points = listOf("Read and push code", "Open and merge pull requests", "Follow CI and re-run checks").map { rule.onNodeWithText(it).bounds }
        assertTrue("the points follow one another", points[0].bottom <= points[1].top && points[1].bottom <= points[2].top)
        val button = box(OnboardingStepTags.plugin(GITHUB))
        assertTrue("the button is under the points", button.top >= points[2].bottom + GitHubCardSpec.buttonLead - 0.34.dp)
        assertDp("card bottom", button.bottom + GitHubCardSpec.padding, card.bottom)
        rule.onNodeWithTag(CloudTags.PRIMARY).assertIsDisplayed()
    }

    // ---- Renders for review, written only when HAPPY_SHOTS_DIR is set -----------------------------

    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    /** The step with its logos (HAPPY_LOGOS_DIR), as a Happy Cloud server offers it. */
    private fun shot(name: String, dark: Boolean = false, vararg active: String) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val logos = System.getenv("HAPPY_LOGOS_DIR")?.let(::File)
        val pictures = com.slopus.happy.agent.AgentPictures("shots") { path -> File(logos, path.substringAfterLast('/')).readBytes() }
        rule.setHappyContent(dark = dark) {
            CompositionLocalProvider(LocalAgentPictures provides pictures) { step(gate(), MutableStateFlow(loaded(*active, pictures = true)))() }
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(2_000)
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun shotPlugins() = shot("2-plugins")

    @Test
    fun shotPluginsConnectedDark() = shot("2-plugins-connected-dark", dark = true, "github")

    /** The whole step at once, as it scrolls: a screen tall enough for every section. */
    @Test
    @Config(qualifiers = "w411dp-h1400dp-xxhdpi")
    fun shotPluginsWhole() = shot("2-plugins-whole")
}
