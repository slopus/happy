package com.slopus.happy.ui.gates

import android.text.InputType
import android.view.inputmethod.EditorInfo
import androidx.activity.ComponentActivity
import androidx.compose.foundation.LocalOverscrollFactory
import androidx.compose.foundation.OverscrollEffect
import androidx.compose.foundation.OverscrollFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.swipe
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.CloudCreateScreen
import com.slopus.happy.ui.connection.CloudEmailScreen
import com.slopus.happy.ui.connection.CloudProfileScreen
import com.slopus.happy.ui.connection.CloudProfileTags
import com.slopus.happy.ui.connection.CloudSpec
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.ServerSignInTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.start.StartGallerySpec
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Create server and Profile under a moving keyboard, then onboarding's
 * raised steps with the keyboard up (iOS's 7c00cef3b), told to
 * the window as the IME's insets: the actions ride 16 over it, a step that
 * fits never scrolls, and on a small phone Invite your team's field comes
 * into sight over the actions once. A step stretches at its edges only
 * where it has somewhere to scroll, as iOS's bounce only then: Compose's own
 * scroll hands a drag to its overscroll only while it can scroll, which
 * these hold it to.
 */
@RunWith(AndroidJUnit4::class)
class OnboardingKeyboardTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val profileDone = OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile)
    private val teammates = OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Teammates(invited = false, members = 1))
    private val computer = OnboardingGate(
        OnboardingGate.CONTINUE_ON_COMPUTER, Scope.Member, Requirement.Optional, Status.Open,
        blocking = false, canComplete = true, kind = Kind.ContinueOnComputer(aiLinked = true),
    )

    /** Every scroll a step hands its overscroll, whatever it is. */
    private val stretched = mutableListOf<Offset>()
    private val recording = object : OverscrollFactory {
        override fun createOverscrollEffect(): OverscrollEffect = object : OverscrollEffect {
            override val isInProgress = false
            override fun applyToScroll(delta: Offset, source: NestedScrollSource, performScroll: (Offset) -> Offset): Offset {
                stretched += delta
                return performScroll(delta)
            }
            override suspend fun applyToFling(velocity: Velocity, performFling: suspend (Velocity) -> Velocity) {
                performFling(velocity)
            }
        }
        override fun hashCode() = 1
        override fun equals(other: Any?) = other === this
    }

    /** [gate]'s step with the bars, its field tapped first where [tap] (with the keyboard down, as a finger does), then [keyboard] dp of keyboard up. */
    private fun show(gate: OnboardingGate, keyboard: Int, tap: Boolean = false) {
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setContent {
            HappyTheme(preference = ThemePreference.Light) {
                CompositionLocalProvider(LocalOverscrollFactory provides recording) { step(gate) }
            }
        }
        insets(0)
        if (tap) rule.onNode(hasTestTag(OnboardingStepTags.INVITE_EMAIL), useUnmergedTree = true).performClick()
        if (keyboard > 0) keyboardUp(keyboard)
    }

    private fun keyboardUp(keyboard: Int) {
        insets(keyboard)
        // The keyboard settles; the step's bring-into-view runs once.
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
    }

    private fun insets(keyboard: Int, visible: Boolean = keyboard > 0) {
        rule.runOnUiThread {
            val density = rule.activity.resources.displayMetrics.density
            val builder = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, (STATUS * density).toInt(), 0, 0))
                .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, (NAVIGATION * density).toInt()))
            builder.setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, (keyboard * density).toInt()))
                .setVisible(WindowInsetsCompat.Type.ime(), visible)
            ViewCompat.dispatchApplyWindowInsets(rule.activity.window.decorView, builder.build())
        }
        rule.waitForIdle()
    }

    @Composable
    private fun step(gate: OnboardingGate) {
        val onboarding = CloudOnboarding(false, gates = listOf(profileDone, gate))
        val plan = OnboardingPlan.of(onboarding, emptySet(), null)
        val actions = OnboardingActions(
            skip = {}, check = {}, saveName = {}, savePhoto = {}, web = null,
            done = plan.currentDone && plan.stance == OnboardingPlan.Stance.Act,
            skippable = plan.skippable,
            teammates = TeammatesHost(invite = { error("not sent") }, share = {}),
        )
        CloudOnboardingFlow(onboarding, plan, "@acme", "acme", "Olga", actions)
    }

    @Test
    @Config(qualifiers = PHONE)
    fun serverNameMovesWithTheKeyboard() = nameMotion(CloudTags.NAME, 350) {
        CloudCreateScreen("", null, false, null, {}, {}, {})
    }

    @Test
    @Config(qualifiers = PHONE)
    fun profileMovesWithTheKeyboard() = nameMotion(ServerSignInTags.NAME, 350) {
        CloudProfileScreen("Acme", "acme", "Olga", null, false, false, {}, {}, {})
    }

    @Test
    @Config(qualifiers = SMALL)
    fun smallServerNameMovesWithTheKeyboard() = nameMotion(CloudTags.NAME, SMALL_KEYBOARD) {
        CloudCreateScreen("", null, false, null, {}, {}, {})
    }

    @Test
    @Config(qualifiers = SMALL)
    fun smallProfileMovesWithTheKeyboard() = nameMotion(ServerSignInTags.NAME, SMALL_KEYBOARD) {
        CloudProfileScreen("Acme", "acme", "Olga", null, false, false, {}, {}, {})
    }

    @Test
    @Config(qualifiers = SMALL)
    fun aDragCanReachThePictureAndReopeningRevealsTheStatusAgain() {
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setContent { HappyTheme(preference = ThemePreference.Light) { CloudCreateScreen("", null, false, null, {}, {}, {}) } }
        insets(0)
        val field = rule.node(CloudTags.NAME)
        field.performClick()
        keyboardUp(SMALL_KEYBOARD)
        val up = field.bounds
        field.performTouchInput { swipe(center, center + Offset(0f, 320.dp.toPx())) }
        rule.waitForIdle()
        assertTrue(rule.node(CloudProfileTags.PICTURE).bounds.top >= STATUS.dp + CloudSpec.barHeight)
        insets(0)
        field.performClick()
        keyboardUp(SMALL_KEYBOARD)
        assertEquals(up, field.bounds)
    }

    private fun nameMotion(tag: String, keyboard: Int, content: @Composable () -> Unit) {
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setContent { HappyTheme(preference = ThemePreference.Light) { content() } }
        insets(0)
        val field = rule.node(tag)
        val down = field.bounds
        val picture = rule.node(CloudProfileTags.PICTURE)
        val offset = down.top - picture.bounds.top
        val primary = rule.node(CloudTags.PRIMARY)
        // Hold the clock between insets so waiting for idle can't mask a delayed reveal.
        rule.mainClock.autoAdvance = false
        fun frame(height: Int) {
            insets(height)
            rule.mainClock.advanceTimeBy(32)
        }
        val heights = listOf(90, 160, 230, keyboard - 20, keyboard)
        repeat(2) {
            field.performClick()
            var previous = down.top
            val opening = heights.associateWith { height ->
                frame(height)
                val now = field.bounds
                assertTrue("field rises at $height dp", now.top < previous)
                assertDp("picture moves with the field", offset, now.top - picture.bounds.top)
                assertTrue("field clears the bar", now.top >= STATUS.dp + CloudSpec.barHeight)
                assertTrue("status clears the action", now.bottom + CloudSpec.gap + CloudSpec.statusRoom <= primary.bounds.top - StartGallerySpec.margin)
                previous = now.top
                now
            }
            rule.mainClock.advanceTimeBy(1_000)
            assertEquals("no second slide after the IME stops", opening.getValue(keyboard), field.bounds)
            for (height in heights.dropLast(1).asReversed()) {
                frame(height)
                assertEquals("same position closing at $height dp", opening.getValue(height), field.bounds)
            }
            frame(0)
            assertEquals(down, field.bounds)
        }
    }

    @Test
    @Config(qualifiers = PHONE)
    fun emailFollowsInsetsThroughDismissal() {
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setContent {
            HappyTheme(preference = ThemePreference.Light) { CloudEmailScreen("", false, null, 0, {}, {}, {}) }
        }
        insets(0)
        rule.node(CloudTags.EMAIL).performClick()
        checkDismissal(CloudTags.EMAIL, CloudTags.PRIMARY, PHONE_HEIGHT, PHONE_KEYBOARD)
    }

    @Test
    @Config(qualifiers = SMALL)
    fun inviteFollowsInsetsThroughDismissal() {
        show(teammates, 0, tap = true)
        checkDismissal(OnboardingStepTags.INVITE_EMAIL, CloudTags.SECONDARY, SMALL_HEIGHT, SMALL_KEYBOARD)
    }

    /** Android can report the IME hidden before its last inset or visible after it reaches zero. */
    private fun checkDismissal(field: String, last: String, screen: Int, keyboard: Int) {
        fun positions() = listOf(field, CloudTags.TITLE, CloudTags.PRIMARY, last).map { rule.node(it).bounds }
        val down = positions()
        rule.mainClock.autoAdvance = false
        for (visible in listOf(true, false)) {
            keyboardUp(keyboard)
            for (height in listOf(keyboard, 200, 100, 64, 56, 48, 32, NAVIGATION, 8, 0)) {
                insets(height, visible)
                rule.mainClock.advanceTimeByFrame()
                val bottom = maxOf(NAVIGATION + 48, height + 16)
                assertDp("action at $height dp, visible=$visible", screen - bottom, rule.node(last).bounds.bottom)
            }
            val zero = positions()
            insets(0, visible = false)
            rule.mainClock.advanceTimeByFrame()
            assertEquals("no jump when visibility clears", zero, positions())
            rule.mainClock.advanceTimeBy(1_000)
            assertEquals("back at rest", down, positions())
        }
    }

    /** The step's one scroll's range: zero where it can't scroll. */
    private fun scrollRange(): Float = rule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange), useUnmergedTree = true)
        .fetchSemanticsNodes().single().config[SemanticsProperties.VerticalScrollAxisRange].maxValue()

    @Test
    @Config(qualifiers = PHONE)
    fun withTheKeyboardUpInviteYourTeamsActionsRide16OverItAndNothingScrolls() {
        show(teammates, 0, tap = true)
        val title = rule.node(CloudTags.TITLE).bounds
        keyboardUp(PHONE_KEYBOARD)
        // Skip for now, the last action, 16 over the keyboard's top; Send invite a pill's gap over it.
        val skip = rule.node(CloudTags.SECONDARY).bounds
        val send = rule.node(CloudTags.PRIMARY).bounds
        assertDp("skip's foot over the keyboard", (PHONE_HEIGHT - PHONE_KEYBOARD - 16).dp, skip.bottom)
        assertDp("pill gap", CloudSpec.pillGap, skip.top - send.bottom)
        // It fits: no scroll range, the header where it was, the field whole over the actions.
        assertEquals(0f, scrollRange())
        assertEquals(title, rule.node(CloudTags.TITLE).bounds)
        val field = rule.node(OnboardingStepTags.INVITE_EMAIL).bounds
        assertTrue("field ${field.bottom} over Send invite ${send.top}", field.bottom <= send.top - StartGallerySpec.margin)
    }

    @Test
    @Config(qualifiers = PHONE)
    fun withTheKeyboardDownTheActionsKeepTheirResting48() {
        show(teammates, 0)
        assertDp("skip's foot over the gesture bar", (PHONE_HEIGHT - NAVIGATION).dp - StartSpec.bottomPadding, rule.node(CloudTags.SECONDARY).bounds.bottom)
    }

    @Test
    @Config(qualifiers = SMALL)
    fun onASmallPhoneTheFieldComesIntoSightOverTheActionsOnce() {
        show(teammates, SMALL_KEYBOARD, tap = true)
        val field = rule.node(OnboardingStepTags.INVITE_EMAIL).bounds
        val send = rule.node(CloudTags.PRIMARY).bounds
        assertDp("skip's foot over the keyboard", (SMALL_HEIGHT - SMALL_KEYBOARD - 16).dp, rule.node(CloudTags.SECONDARY).bounds.bottom)
        // The header scrolls with the list; the field is whole between the bar and the actions.
        assertTrue("field top ${field.top} under the bar", field.top >= (STATUS.dp + CloudSpec.barHeight))
        assertTrue("field ${field.bottom} over Send invite ${send.top}", field.bottom <= send.top - StartGallerySpec.margin)
        // Scrolled once: it stays where it was put.
        val settled = field
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        assertEquals(settled, rule.node(OnboardingStepTags.INVITE_EMAIL).bounds)
    }

    /** Set up your desktop fits a phone: a finger on its steps moves nothing, at either end. */
    @Test
    @Config(qualifiers = PHONE)
    fun aStepThatFitsDoesntStretch() {
        show(computer, 0)
        val line = rule.onNodeWithText("Tap the rainbow Scan QR code button below and scan the code your computer shows.", useUnmergedTree = true)
        line.performTouchInput { swipeDown() }
        line.performTouchInput { swipeUp() }
        rule.waitForIdle()
        assertEquals(0f, scrollRange())
        assertEquals(emptyList<Offset>(), stretched)
    }

    /** At twice the text on a small phone it scrolls, and stretches at its ends. */
    @Test
    @Config(qualifiers = SMALL, fontScale = 2f)
    fun aStepThatScrollsStretchesAtItsEnds() {
        show(computer, 0)
        assertTrue(scrollRange() > 0f)
        rule.node(CloudTags.TITLE).performTouchInput { swipeDown() }
        rule.waitForIdle()
        assertTrue(stretched.isNotEmpty())
    }

    @Test
    @Config(qualifiers = PHONE)
    fun theInviteFieldAsksTheKeyboardForNoSuggestions() {
        show(teammates, PHONE_KEYBOARD, tap = true)
        val info = EditorInfo()
        rule.runOnUiThread {
            // The window's Compose view (ComposeView's one child), which hands the keyboard the focused field's connection.
            val compose = (rule.activity.findViewById<android.view.ViewGroup>(android.R.id.content).getChildAt(0) as android.view.ViewGroup).getChildAt(0)
            requireNotNull(compose.onCreateInputConnection(info)) { "no text input session" }
        }
        assertTrue("inputType ${info.inputType}", info.inputType and InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS != 0)
        assertEquals(InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS, info.inputType and InputType.TYPE_MASK_VARIATION)
    }

    private companion object {
        const val PHONE_HEIGHT = 891
        const val SMALL = "w360dp-h640dp-xhdpi"
        const val SMALL_HEIGHT = 640
        const val STATUS = 24
        const val NAVIGATION = 24
        const val PHONE_KEYBOARD = 300
        const val SMALL_KEYBOARD = 280
    }
}
