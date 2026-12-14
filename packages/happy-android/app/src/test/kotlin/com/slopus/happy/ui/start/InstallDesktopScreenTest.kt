package com.slopus.happy.ui.start

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.unit.Density
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.R
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.components.SceneAnimation
import com.slopus.happy.ui.components.StateAnimationTags
import com.slopus.happy.ui.components.StateCompositions
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val PHONE_HEIGHT = 891

/** The two steps as they are laid out. */
private const val STEP_ONE = "Download Happy from happy.engineering on your computer."
private const val STEP_TWO = "Install and open Happy. Keep Self Hosted selected. Click the button shown below."

/** The screen after Start: the TV and its words, Scan QR code at the bottom, the site, and the first screen's ⋮ under the standard bar. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class InstallDesktopScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private val taps = mutableListOf<String>()

    /** A part inside the miniature, which is read as one picture. */
    private fun inner(tag: String) = rule.onNode(hasTestTag(tag), useUnmergedTree = true).getUnclippedBoundsInRoot()

    private fun show(dark: Boolean = false, guide: DesktopGuide = DesktopGuide.SelfHosted, skips: Boolean = false) {
        rule.setHappyContent(dark = dark) {
            InstallDesktopScreen(
                scanning = false,
                customServerLabel = null,
                onBack = { taps += "back" },
                onScan = { taps += "scan" },
                onOpenSite = { taps += "site" },
                onEnterLink = { taps += "link" },
                onRestore = { taps += "restore" },
                onServer = { taps += "server" },
                guide = guide,
                onSkip = { taps += "skip" }.takeIf { skips },
            )
        }
    }

    /**
     * Under the steps, Happy on the computer, small and still, with the one
     * button to click there: Self Hosted's toggle and Self host on this computer,
     * or Resume mobile onboarding for Happy Cloud; a picture, read as one,
     * that takes no tap. Nothing under Scan QR code.
     */
    @Test
    fun theMiniatureShowsTheButtonToClickOnTheComputer() {
        show()
        val steps = rule.node(InstallDesktopTags.DESCRIPTION).bounds
        val miniature = rule.node(InstallDesktopTags.MINIATURE).bounds
        assertDp("the miniature 16 under the steps", steps.bottom + 16.dp, miniature.top)
        assertDp("the miniature centred", (PHONE_WIDTH / 2f).dp, (miniature.left + miniature.right) / 2)
        val title = rule.node(InstallDesktopTags.TITLE).bounds
        assertDp("the miniature as wide as the words", title.width, miniature.width)
        rule.onNodeWithContentDescription("Happy desktop app on your computer, Self host on this computer").assertExists()
        rule.node(InstallDesktopTags.NOTE).assertDoesNotExist()
        rule.onNodeWithText("Connect your AI", substring = true).assertDoesNotExist()
        // Both of desktop's actions and the toggle one width, narrower than the window; the arrow on Self host on this computer, past its words.
        val button = inner(DesktopMiniatureTags.BUTTON)
        val toggle = inner(DesktopMiniatureTags.TOGGLE)
        val other = inner(DesktopMiniatureTags.OTHER)
        assertTrue("inset well inside the window", button.width < miniature.width * 0.75f)
        assertDp("the toggle and the actions alike", toggle.width, button.width)
        assertDp("both actions alike", other.width, button.width)
        assertDp("centred", (miniature.left + miniature.right) / 2, (button.left + button.right) / 2)
        rule.onNodeWithText("Beta").assertDoesNotExist()
        assertTrue("Self host on this computer is the upper action", button.top - miniature.top < miniature.height * 0.75f)
        rule.onNode(hasTestTag(DesktopMiniatureTags.CURSOR), useUnmergedTree = true).assertExists()
        rule.node(InstallDesktopTags.MINIATURE).performClick()
        assertEquals(emptyList<String>(), taps)
        rule.onNodeWithText("No computer handy?").assertDoesNotExist()
        rule.onNodeWithText("Continue on this phone").assertDoesNotExist()
        rule.onNodeWithText("Paste link", substring = true).assertDoesNotExist()
        rule.node(InstallDesktopTags.SKIP).assertDoesNotExist()
    }

    /** Happy Cloud's, right after a server's onboarding: Setup desktop app, Scan QR code over Skip for now, and no bar. */
    @Test
    fun happyCloudsGuideShowsResumeMobileOnboarding() {
        show(guide = DesktopGuide.Cloud, skips = true)
        rule.onNodeWithText("Setup desktop app").assertExists()
        rule.onNodeWithText("Pair self hosted agent").assertDoesNotExist()
        rule.node(HeaderTags.BAR).assertDoesNotExist()
        rule.node(InstallDesktopTags.MORE).assertDoesNotExist()
        val scan = rule.node(InstallDesktopTags.SCAN).bounds
        val skip = rule.node(InstallDesktopTags.SKIP).bounds
        assertDp("Skip for now right under Scan QR code", scan.bottom + 8.dp, skip.top)
        assertDp("Skip for now a whole button's target", scan.height, skip.height)
        assertTrue("the two low, in the window", skip.bottom <= (PHONE_HEIGHT - 24).dp)
        rule.onNodeWithText("Skip for now").performClick()
        rule.onNodeWithText("Install and open Happy. Click the button shown below.").assertExists()
        rule.onNodeWithContentDescription("Happy desktop app on your computer, Resume mobile onboarding").assertExists()
        rule.onNodeWithText("A QR code will appear on your computer.").assertExists()
        val miniature = rule.node(InstallDesktopTags.MINIATURE).bounds
        val button = inner(DesktopMiniatureTags.BUTTON)
        assertTrue("Resume mobile onboarding is the lower action", button.top - miniature.top > miniature.height * 0.6f)
        assertDp("the note 12 under the miniature", miniature.bottom + 12.dp, rule.node(InstallDesktopTags.NOTE).bounds.top)
        rule.node(InstallDesktopTags.SCAN).performClick()
        assertEquals(listOf("skip", "scan"), taps)
    }

    @Test
    fun phoneLayout() {
        show()
        rule.node(HeaderTags.BAR).assertExists()
        rule.onNodeWithText("Pair self hosted agent").assertExists()
        rule.onNodeWithText(STEP_ONE).assertExists()
        rule.onNodeWithText(STEP_TWO).assertExists()
        // The two steps are all the words under the title: nothing about Link Mobile App or Settings.
        rule.onNodeWithText("Link\u00A0Mobile\u00A0App", substring = true).assertDoesNotExist()
        rule.onNodeWithText("Mobile\u00A0access", substring = true).assertDoesNotExist()
        rule.node(InstallDesktopTags.BACKGROUND).assertExists()

        // The TV 96, the title 24 under it, the steps 14 under that; Scan where the first screen's Scan is, 24 above the bottom.
        val art = rule.node(InstallDesktopTags.ART).bounds
        val title = rule.node(InstallDesktopTags.TITLE).bounds
        val scan = rule.node(InstallDesktopTags.SCAN).bounds
        assertDp("art", 96, art.width)
        assertDp("art square", 96, art.height)
        assertDp("title 24 under the art", art.bottom + 24.dp, title.top)
        assertDp("scan where the first screen's is", PHONE_HEIGHT.dp - 24.dp, scan.bottom)
        assertTrue("scan at least 280 wide", scan.width >= 280.dp - 0.34.dp)
        for ((name, box) in listOf("art" to art, "title" to title, "scan" to scan)) {
            assertDp("$name centred", (PHONE_WIDTH / 2f).dp, (box.left + box.right) / 2)
        }
        assertSteps(title, lines = listOf(2, 2))
        rule.assertActionsLabelled()
    }

    /**
     * "1." and "2." start on one line down the block and so do the steps' words, a step's lines one under another;
     * the block is as wide as its longest line and centred, and each step has [lines] lines of 24.
     */
    private fun assertSteps(title: DpRect, lines: List<Int>, width: Int = PHONE_WIDTH) {
        val numbers = listOf("1.", "2.").map { rule.onNodeWithText(it, useUnmergedTree = true).getUnclippedBoundsInRoot() }
        val words = listOf(STEP_ONE, STEP_TWO)
            .map { rule.onNodeWithText(it, useUnmergedTree = true).getUnclippedBoundsInRoot() }
        assertDp("the steps 14 under the title", title.bottom + 14.dp, numbers[0].top)
        assertDp("the numbers in one column", numbers[0].left, numbers[1].left)
        assertDp("the numbers as wide as each other", numbers[0].width, numbers[1].width)
        assertDp("the words start on one line", words[0].left, words[1].left)
        assertDp("the words 8 after their number", numbers[0].right + 8.dp, words[0].left)
        assertDp("the second step 6 under the first", words[0].bottom + 6.dp, words[1].top)
        for (index in words.indices) {
            assertDp("step ${index + 1} has ${lines[index]} lines", 24 * lines[index], words[index].height)
            assertDp("step ${index + 1}'s number is on its first line", words[index].top, numbers[index].top)
        }
        assertDp("the block centred", (width / 2f).dp, (numbers[0].left + words[0].right) / 2)
        assertTrue("the block inside the 24 side padding", numbers[0].left >= 24.dp - 0.34.dp && words.maxOf { it.right } <= width.dp - 24.dp + 0.34.dp)
    }

    /** On a 360 wide phone both steps wrap under their own first word. */
    @Test
    @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun onASmallPhoneTheStepsWrapUnderThemselves() {
        show()
        val title = rule.node(InstallDesktopTags.TITLE).bounds
        assertSteps(title, lines = listOf(2, 3), width = 360)
        val scan = rule.node(InstallDesktopTags.SCAN).bounds
        val steps = rule.node(InstallDesktopTags.DESCRIPTION).bounds
        assertTrue("the steps end over Scan QR code", steps.bottom <= scan.top)
        rule.node(InstallDesktopTags.SITE).performClick()
        assertEquals(listOf("site"), taps)
    }

    /** The TV is a picture here: it has no tap of its own, and nothing replays it. */
    @Test
    fun theTvIsStill() {
        show()
        rule.onNodeWithContentDescription("Play again").assertDoesNotExist()
        rule.node(InstallDesktopTags.ART).performClick()
        assertEquals(emptyList<String>(), taps)
    }

    /** Scan QR code in the first screen's Scan QR code's very bounds, no jump; the TV centred over the same art's square, moved up only by the guide's longer words and miniature. */
    @Test
    fun theArtAndTheButtonAreWhereTheFirstScreensAre() {
        var install by mutableStateOf(false)
        rule.setHappyContent {
            if (install) {
                InstallDesktopScreen(false, null, {}, {}, {}, {}, {}, {})
            } else {
                StartScreen(connecting = false, onStart = {}, onScan = {})
            }
        }
        val slideArt = rule.node(StartGalleryTags.art(0)).bounds
        val welcomeScan = rule.node(StartTags.SCAN).bounds
        install = true
        rule.waitForIdle()
        val art = rule.node(InstallDesktopTags.ART).bounds
        assertDp("the art's size", slideArt.width, art.width)
        assertDp("the art's place across", slideArt.left, art.left)
        assertTrue("the art no lower than the slides'", art.top <= slideArt.top + 0.34.dp)
        val scan = rule.node(InstallDesktopTags.SCAN).bounds
        assertDp("scan's top", welcomeScan.top, scan.top)
        assertDp("scan's bottom", welcomeScan.bottom, scan.bottom)
        assertDp("scan's start", welcomeScan.left, scan.left)
        assertDp("scan's end", welcomeScan.right, scan.right)
    }

    /** On a tablet too the bar is the window's, as the first screen's top row is: ⋮ where Start's is, back across from it. */
    @Test
    @Config(qualifiers = "w1280dp-h800dp-xhdpi")
    fun onATabletTheMenuIsWhereTheFirstScreensIs() {
        var install by mutableStateOf(false)
        rule.setHappyContent {
            if (install) {
                InstallDesktopScreen(false, null, {}, {}, {}, {}, {}, {})
            } else {
                StartScreen(connecting = false, onStart = {}, onScan = {})
            }
        }
        val help = rule.node(StartTags.MORE).bounds
        install = true
        rule.waitForIdle()
        val menu = rule.node(InstallDesktopTags.MORE).bounds
        assertDp("⋮ at the window's end, as Start's", help.right, menu.right)
        assertTrue("back at the window's start, not the column's", rule.node(HeaderTags.LEFT).bounds.left < 16.dp)
    }

    @Test
    fun scanTheSiteAndBack() {
        show()
        rule.onNodeWithText("Scan QR code").performClick()
        rule.node(InstallDesktopTags.SITE).performClick()
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(listOf("scan", "site", "back"), taps)
    }

    /** ⋮ holds the self-hosted flow's other ways in, then Get help; no Happy Cloud. */
    @Test
    fun theMenuIsTheFirstScreens() {
        show()
        for ((label, tap) in listOf(
            "Enter link manually" to "link",
            "Restore Happy CLI account" to "restore",
            "Happy CLI server" to "server",
        )) {
            rule.onNodeWithContentDescription("More").performClick()
            rule.node(StartTags.MENU).assertExists()
            rule.onNodeWithText(label).performClick()
            rule.node(StartTags.MENU).assertDoesNotExist()
            assertEquals(tap, taps.last())
        }
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Connect to Happy Cloud").assertDoesNotExist()
        rule.onNodeWithText("Get help").performClick()
        rule.onNodeWithText("DM @Ex3NDR on X").assertExists()
    }

    /** A filler's box on the screen as it is drawn, scaled and tilted, or null when it is left out. */
    private fun filler(tag: String): DpRect? {
        val node = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().singleOrNull { it.layoutInfo.isPlaced } ?: return null
        val coordinates = node.layoutInfo.coordinates
        val box = coordinates.findRootCoordinates().localBoundingBoxOf(coordinates, clipBounds = false)
        return with(rule.density) { DpRect(box.left.toDp(), box.top.toDp(), box.right.toDp(), box.bottom.toDp()) }
    }

    /** A [size] square's side once tilted by [tilt]. */
    private fun tilted(size: Int, tilt: Float) = (size * InstallFillerSpec.spread(tilt)).dp

    private fun assertNear(message: String, expected: androidx.compose.ui.unit.Dp, actual: androidx.compose.ui.unit.Dp) =
        assertEquals(message, expected.value, actual.value, 1f)

    /** The bar's room over the column: the first screen's top row. */
    private val bar = 52.dp

    /**
     * On a phone the robot stands between the bar and the TV, towards the
     * start, and the sparkles between the steps and Scan QR code, towards
     * the end: 62 squares tilted 12 back and 11 on, 12 clear of what they
     * stand between. [phoneLayout] has everything else where it was.
     */
    @Test
    fun theRobotIsOverTheTvAndTheSparklesUnderTheSteps() {
        show()
        val art = rule.node(InstallDesktopTags.ART).bounds
        // The sparkles' room starts under the last words, the miniature.
        val steps = rule.node(InstallDesktopTags.MINIATURE).bounds
        val scan = rule.node(InstallDesktopTags.SCAN).bounds
        val robot = filler(InstallDesktopTags.ROBOT)!!
        val sparkles = filler(InstallDesktopTags.SPARKLES)!!
        // The miniature takes room the robot had: whole or smaller, never larger.
        assertTrue("the robot's tilted box", robot.width <= tilted(62, InstallFillerSpec.ROBOT_TILT) + 1.dp)
        assertNear("the robot's tilted box is square", robot.width, robot.height)
        assertNear("the sparkles' tilted box", tilted(62, InstallFillerSpec.SPARKLES_TILT), sparkles.width)
        assertNear("the robot towards the start", (PHONE_WIDTH * InstallFillerSpec.ROBOT_ACROSS).dp, (robot.left + robot.right) / 2)
        assertTrue("the robot under the bar", robot.top >= bar + 12.dp - 1.dp)
        // Over the TV where the room holds it; with the window's miniature taking room, beside it instead.
        assertTrue("the robot over or beside the TV", robot.bottom <= art.top - 12.dp + 1.dp || robot.right <= art.left - 12.dp + 1.dp)
        assertNear("the sparkles towards the end", (PHONE_WIDTH * InstallFillerSpec.SPARKLES_ACROSS).dp, (sparkles.left + sparkles.right) / 2)
        assertNear("the sparkles down their room", steps.bottom + (scan.top - steps.bottom) * InstallFillerSpec.SPARKLES_DOWN, (sparkles.top + sparkles.bottom) / 2)
        assertTrue("the sparkles under the steps", sparkles.top >= steps.bottom + 12.dp - 1.dp)
        assertTrue("the sparkles over Scan QR code", sparkles.bottom <= scan.top - 12.dp + 1.dp)
    }

    /** On a small phone there is no room over the TV: the robot stands beside it, a little higher, and both are 48. */
    @Test
    @Config(qualifiers = "w360dp-h592dp-xhdpi")
    fun onASmallPhoneTheRobotIsBesideTheTv() {
        show()
        val art = rule.node(InstallDesktopTags.ART).bounds
        val title = rule.node(InstallDesktopTags.TITLE).bounds
        // The sparkles' room starts under the last words, the miniature.
        val steps = rule.node(InstallDesktopTags.MINIATURE).bounds
        val scan = rule.node(InstallDesktopTags.SCAN).bounds
        val robot = filler(InstallDesktopTags.ROBOT)!!
        val sparkles = filler(InstallDesktopTags.SPARKLES)!!
        assertDp("the TV is the short window's", 56, art.width)
        assertNear("the robot's tilted box", tilted(48, InstallFillerSpec.ROBOT_TILT), robot.width)
        assertNear("the sparkles' tilted box", tilted(48, InstallFillerSpec.SPARKLES_TILT), sparkles.width)
        assertTrue("no room over the TV", art.top - bar < robot.height + 24.dp)
        assertTrue("the robot before the TV", robot.right <= art.left - 12.dp + 1.dp)
        assertTrue("the robot inside the side padding", robot.left >= 16.dp - 1.dp)
        assertTrue("the robot a little higher than the TV", (robot.top + robot.bottom) / 2 < (art.top + art.bottom) / 2 && robot.top < art.top)
        assertTrue("the robot under the bar", robot.top >= bar + 6.dp - 1.dp)
        assertTrue("the robot over the title", robot.bottom <= title.top)
        assertTrue("the sparkles under the steps", sparkles.top >= steps.bottom + 12.dp - 1.dp)
        assertTrue("the sparkles over Scan QR code", sparkles.bottom <= scan.top - 12.dp + 1.dp)
        rule.node(InstallDesktopTags.SITE).performClick()
        rule.onNodeWithText("Scan QR code").performScrollTo().performClick()
        assertEquals(listOf("site", "scan"), taps)
    }

    /**
     * Whatever the text size, a filler that is shown is clear of the TV,
     * the title, the steps and Scan QR code, inside the window, and no
     * smaller than 44; one whose room is too short is left out
     * ([InstallFillerSpecTest]).
     */
    private fun assertFillersKeepClear(width: Int) {
        var scale by mutableFloatStateOf(1f)
        rule.setHappyContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                InstallDesktopScreen(false, null, {}, {}, {}, {}, {}, {})
            }
        }
        for (next in listOf(1f, 1.15f, 1.3f, 1.6f, 2f)) {
            scale = next
            rule.waitForIdle()
            val parts = listOf(InstallDesktopTags.ART, InstallDesktopTags.TITLE, InstallDesktopTags.DESCRIPTION, InstallDesktopTags.SCAN)
                .associateWith { rule.node(it).bounds }
            for ((tag, tilt) in listOf(InstallDesktopTags.ROBOT to InstallFillerSpec.ROBOT_TILT, InstallDesktopTags.SPARKLES to InstallFillerSpec.SPARKLES_TILT)) {
                val box = filler(tag) ?: continue
                assertTrue("$tag at $next is at least 44: ${box.width}", box.width >= tilted(44, tilt) - 1.dp)
                assertTrue("$tag at $next is inside the window: $box", box.left >= 16.dp - 1.dp && box.right <= width.dp - 16.dp + 1.dp)
                for ((name, part) in parts) {
                    val apart = box.right <= part.left || box.left >= part.right || box.bottom <= part.top || box.top >= part.bottom
                    assertTrue("$tag at $next is clear of $name: $box, $part", apart)
                }
            }
        }
    }

    @Test
    fun atAnyTextSizeTheFillersKeepClear() = assertFillersKeepClear(PHONE_WIDTH)

    @Test
    @Config(qualifiers = "w360dp-h592dp-xhdpi")
    fun atAnyTextSizeTheFillersKeepClearOnASmallPhone() = assertFillersKeepClear(360)

    @Test
    @Config(qualifiers = "w320dp-h480dp-xhdpi")
    fun atAnyTextSizeTheFillersKeepClearOnATinyPhone() = assertFillersKeepClear(320)

    /** Pictures and nothing else: no tap, no role, no name, and nothing of theirs for a screen reader, where the TV is. */
    @Test
    fun theFillersAreOnlyPictures() {
        show()
        for (tag in listOf(InstallDesktopTags.ROBOT, InstallDesktopTags.SPARKLES)) {
            val inside = hasTestTag(tag) or hasAnyAncestor(hasTestTag(tag))
            for (node in rule.onAllNodes(inside, useUnmergedTree = true).fetchSemanticsNodes()) {
                for (key in listOf(SemanticsActions.OnClick, SemanticsActions.OnLongClick, SemanticsProperties.Role, SemanticsProperties.ContentDescription, SemanticsProperties.Text)) {
                    assertTrue("$tag has no ${key.name}", !node.config.contains(key))
                }
            }
            rule.node(tag).assert(SemanticsMatcher("clears what is in it") { it.config.isClearingSemantics })
            rule.node(tag).performClick()
        }
        assertEquals(emptyList<String>(), taps)
        // A screen reader's tree has the TV's picture alone.
        rule.onAllNodesWithTag(StateAnimationTags.ANIMATION).assertCountEquals(1)
        rule.onAllNodesWithTag(StateAnimationTags.ANIMATION, useUnmergedTree = true).assertCountEquals(3)
        rule.onNodeWithContentDescription("Play again").assertDoesNotExist()
        rule.assertActionsLabelled()
    }

    /**
     * A filler is drawn in its resting frame and stays in it: not on
     * arrival, not on a tap, not as time passes. On a plain ground, since
     * the screen's gradient moves behind it; the same scene asked to play
     * does move here, so stillness is the filler's own.
     */
    @Test
    fun aFillerNeverMoves() {
        val context = RuntimeEnvironment.getApplication()
        for (raw in listOf(R.raw.state_robot, R.raw.state_sparkles)) StateCompositions.get(context, raw)
        rule.mainClock.autoAdvance = false
        rule.setHappyContent {
            Column(Modifier.background(Color.White)) {
                InstallFiller(R.raw.state_robot, 62.dp, InstallDesktopTags.ROBOT)
                InstallFiller(R.raw.state_sparkles, 62.dp, InstallDesktopTags.SPARKLES)
                Box(Modifier.testTag("played")) { SceneAnimation(R.raw.state_robot, requested = 1, onReplay = null, size = 62.dp) }
            }
        }
        fun picture(tag: String): List<Color> {
            val pixels = rule.node(tag).captureToImage().toPixelMap()
            return (0 until pixels.height step 2).flatMap { y -> (0 until pixels.width step 2).map { x -> pixels[x, y] } }
        }
        val fillers = listOf(InstallDesktopTags.ROBOT, InstallDesktopTags.SPARKLES)
        val first = fillers.map(::picture)
        for ((index, drawn) in first.withIndex()) {
            assertTrue("${fillers[index]} is drawn in its first frame: ${drawn.distinct().size} colours", drawn.distinct().size > 50)
        }
        val played = mutableSetOf(picture("played"))
        for (step in 1..8) {
            rule.mainClock.advanceTimeBy(300)
            if (step == 2) rule.node(InstallDesktopTags.ROBOT).performClick()
            if (step == 3) rule.node(InstallDesktopTags.SPARKLES).performClick()
            assertTrue("the fillers are still after $step", first == fillers.map(::picture))
            played += picture("played")
        }
        assertTrue("a scene that plays does move here: ${played.size}", played.size > 3)
    }

    @Test
    fun darkModeLaysOutTheSame() {
        show(dark = true)
        val scan = rule.node(InstallDesktopTags.SCAN).bounds
        assertDp("scan centred", (PHONE_WIDTH / 2f).dp, (scan.left + scan.right) / 2)
        assertDp("scan where the first screen's is", PHONE_HEIGHT.dp - 24.dp, scan.bottom)
    }
}
