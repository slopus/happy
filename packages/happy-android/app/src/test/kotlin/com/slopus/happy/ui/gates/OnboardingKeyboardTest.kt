package com.slopus.happy.ui.gates

import android.text.InputType
import android.view.inputmethod.EditorInfo
import androidx.activity.ComponentActivity
import androidx.compose.foundation.LocalOverscrollFactory
import androidx.compose.foundation.OverscrollEffect
import androidx.compose.foundation.OverscrollFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.foundation.layout.ime
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.onAllNodesWithTag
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
import com.slopus.happy.ui.connection.CloudWaitlist
import com.slopus.happy.ui.connection.CloudWaitlistScreen
import com.slopus.happy.ui.connection.CloudWaitlistTags
import com.slopus.happy.connection.CloudName
import androidx.compose.ui.test.performScrollTo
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
 * The forms under a moving keyboard (docs/full-screen-steps.md §4), told to
 * the window as the IME's insets: a form whose button clears the keyboard
 * never moves; any other goes up once, whole, until its button is 16 over
 * the keyboard, and back to where it was as the keyboard goes. A step stretches at its edges only
 * where it has somewhere to scroll, as iOS's bounce only then: Compose's own
 * scroll hands a drag to its overscroll only while it can scroll, which
 * these hold it to.
 */
@RunWith(AndroidJUnit4::class)
class OnboardingKeyboardTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val profileDone = OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile)
    private val teammates = OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Teammates(invited = false, members = 1))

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

    /** [gate]'s step with the bars, then [keyboard] dp of keyboard up without tapping the field. */
    private fun show(gate: OnboardingGate, keyboard: Int) {
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setContent {
            HappyTheme(preference = ThemePreference.Light) {
                CompositionLocalProvider(LocalOverscrollFactory provides recording) { step(gate) }
            }
        }
        insets(0)
        if (gate == teammates) rule.node(OnboardingStepTags.INVITE_EMAIL).assertIsFocused()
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
        val foot = primary.bounds.bottom
        val screen = rule.onRoot().bounds.bottom
        val gap = primary.bounds.top - down.bottom
        assertDp("field → button", (8 + 20 + 24).dp, gap)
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
                assertTrue("field never goes back at $height dp", now.top <= previous)
                assertDp("picture moves with the field", offset, now.top - picture.bounds.top)
                assertTrue("field clears the bar", now.top >= STATUS.dp + CloudSpec.barHeight)
                assertDp("the button keeps its place under the field", gap, primary.bounds.top - now.bottom)
                // Past the keyboard's first rise, only as far as the button needs.
                if (height >= NAVIGATION + 96) assertDp("the button at $height dp", minOf(foot, screen - (height + 16).dp), primary.bounds.bottom)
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
        checkDismissal(CloudTags.EMAIL, PHONE_HEIGHT, PHONE_KEYBOARD)
    }

    @Test
    @Config(qualifiers = SMALL)
    fun inviteFollowsInsetsThroughDismissal() {
        show(teammates, 0)
        checkDismissal(OnboardingStepTags.INVITE_EMAIL, SMALL_HEIGHT, SMALL_KEYBOARD)
    }

    /** Android can report the IME hidden before its last inset or visible after it reaches zero. */
    private fun checkDismissal(field: String, screen: Int, keyboard: Int) {
        val primary = CloudTags.PRIMARY
        fun positions() = listOf(field, CloudTags.TITLE, primary).map { rule.node(it).bounds }
        val down = positions()
        rule.mainClock.autoAdvance = false
        for (visible in listOf(true, false)) {
            keyboardUp(keyboard)
            val foot = down.last().bottom
            for (height in listOf(keyboard, 200, 130, 64, 56, 48, 32, NAVIGATION, 8, 0)) {
                insets(height, visible)
                rule.mainClock.advanceTimeByFrame()
                val risen = minOf(foot, (screen - height - 16).dp)
                if (height >= NAVIGATION + 96) assertDp("action at $height dp, visible=$visible", risen, rule.node(primary).bounds.bottom)
                else assertTrue("action at $height dp, visible=$visible", rule.node(primary).bounds.bottom in (minOf(risen, foot) - 0.5.dp)..(foot + 0.5.dp))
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
    fun onAPhoneOnlyInviteYourTeamsButtonGoesUpWithTheKeyboard() {
        show(teammates, 0)
        val rest = listOf(CloudTags.TITLE, OnboardingStepTags.INVITE_EMAIL, CloudTags.PRIMARY).map { rule.node(it).bounds }
        assertDp("the title on a list's line", STATUS.dp + CloudSpec.barHeight + CloudSpec.listLead + CloudSpec.art + CloudSpec.artGap, rest[0].top)
        assertDp("Send invite on the bottom line", (PHONE_HEIGHT - NAVIGATION - 16).dp, rest[2].bottom)
        // It fits: nothing to scroll to, and nothing stretches.
        assertEquals(0f, scrollRange())
        keyboardUp(PHONE_KEYBOARD)
        rule.onAllNodesWithTag(CloudTags.SECONDARY).assertCountEquals(0)
        val send = rule.node(CloudTags.PRIMARY).bounds
        assertDp("Send invite over the keyboard", (PHONE_HEIGHT - PHONE_KEYBOARD - 16).dp, send.bottom)
        assertEquals("the title and the field stay", rest.take(2), listOf(CloudTags.TITLE, OnboardingStepTags.INVITE_EMAIL).map { rule.node(it).bounds })
    }

    @Test
    @Config(qualifiers = SMALL)
    fun onASmallPhoneTheFieldComesIntoSightOverTheActionsOnce() {
        show(teammates, SMALL_KEYBOARD)
        val field = rule.node(OnboardingStepTags.INVITE_EMAIL).bounds
        val send = rule.node(CloudTags.PRIMARY).bounds
        assertDp("Send invite's foot over the keyboard", (SMALL_HEIGHT - SMALL_KEYBOARD - 16).dp, send.bottom)
        // The art and the words went up with it; the field is whole between the bar and the button.
        assertTrue("field top ${field.top} under the bar", field.top >= (STATUS.dp + CloudSpec.barHeight))
        assertDp("field → Send invite", (8 + 20 + 16).dp, send.top - field.bottom)
        // Scrolled once: it stays where it was put.
        val settled = field
        rule.mainClock.advanceTimeBy(2_000)
        rule.waitForIdle()
        assertEquals(settled, rule.node(OnboardingStepTags.INVITE_EMAIL).bounds)
    }

    @Test @Config(qualifiers = PHONE) fun theWaitlistsButtonGoesUpWithTheKeyboard() = waitlist(PHONE_HEIGHT, PHONE_KEYBOARD)
    @Test @Config(qualifiers = SMALL) fun onASmallPhoneTheWaitlistsButtonGoesUpWithTheKeyboard() = waitlist(SMALL_HEIGHT, SMALL_KEYBOARD)

    /** Reserve and join on the bottom line, then 16 over the keyboard with the field and its line over it, and back. */
    private fun waitlist(screen: Int, keyboard: Int) {
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setContent {
            HappyTheme(preference = ThemePreference.Light) {
                CloudWaitlistScreen(CloudWaitlist.Pending, "ada@example.com", "acme", CloudName.Available, false, {}, false, false, onJoin = {}, onCloseFailure = {}, onOpen = {}, onBack = {}, onPair = {})
            }
        }
        insets(0)
        val tags = listOf(CloudTags.TITLE, CloudWaitlistTags.HANDLE, CloudTags.PRIMARY)
        val rest = tags.map { rule.node(it).bounds }
        assertDp("on the bottom line", (screen - NAVIGATION - 16).dp, rest[2].bottom)
        rule.node(CloudWaitlistTags.HANDLE).performScrollTo().performClick()
        keyboardUp(keyboard)
        val field = rule.node(CloudWaitlistTags.HANDLE).bounds
        val join = rule.node(CloudTags.PRIMARY).bounds
        assertDp("over the keyboard", (screen - keyboard - 16).dp, join.bottom)
        assertTrue("the field and its line over it: ${field.bottom} then ${join.top}", join.top - field.bottom >= (8 + 20 + 24).dp - 0.5.dp)
        assertTrue("the field under the bar", field.top >= STATUS.dp + CloudSpec.barHeight)
        insets(0)
        rule.mainClock.advanceTimeBy(1_000)
        assertDp("back on the bottom line", rest[2].bottom, rule.node(CloudTags.PRIMARY).bounds.bottom)
    }

    /** The button and the words go up in the same layout, looked at as each one ends, before anything can catch up: the field is never behind the button. */
    @Test
    @Config(qualifiers = PHONE)
    fun theWaitlistsFieldIsOverItsButtonInEveryLayout() {
        val laid = mutableListOf<Pair<Int, Float>>()
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setContent {
            HappyTheme(preference = ThemePreference.Light) {
                val root = androidx.compose.ui.platform.LocalView.current as androidx.compose.ui.platform.ViewRootForTest
                val ime = androidx.compose.foundation.layout.WindowInsets.ime
                androidx.compose.foundation.layout.Box(
                    Modifier
                        .onGloballyPositioned {
                            val nodes = root.semanticsOwner.getAllSemanticsNodes(mergingEnabled = false)
                            fun box(tag: String) = nodes.firstOrNull { it.config.getOrNull(SemanticsProperties.TestTag) == tag }?.boundsInRoot
                            val field = box(CloudWaitlistTags.HANDLE)
                            val button = box(CloudTags.PRIMARY)
                            val density = root.density.density
                            if (field != null && button != null) laid += (ime.getBottom(root.density) / density).toInt() to (button.top - field.bottom) / density
                        }
                        // Laid out anew for every inset.
                        .layout { measurable, constraints ->
                            ime.getBottom(this)
                            val placeable = measurable.measure(constraints)
                            layout(placeable.width, placeable.height) { ime.getBottom(this@layout); placeable.place(0, 0) }
                        },
                ) {
                    CloudWaitlistScreen(CloudWaitlist.Pending, "ada@example.com", "acme", CloudName.Available, false, {}, false, false, onJoin = {}, onCloseFailure = {}, onOpen = {}, onBack = {}, onPair = {})
                }
            }
        }
        insets(0)
        rule.node(CloudWaitlistTags.HANDLE).performClick()
        val heights = listOf(60, 150, 250, PHONE_KEYBOARD, 250, 150, 60)
        for (height in heights) {
            insets(height)
        }
        assertTrue("each was laid out: $laid", laid.map { it.first }.containsAll(heights))
        val behind = laid.filter { it.second < 8 + 20 + 24 - 0.7f }
        assertTrue("the field behind the button (keyboard to gap): $behind", behind.isEmpty())
    }

    @Test
    @Config(qualifiers = PHONE)
    fun theInviteFieldAsksTheKeyboardForNoSuggestions() {
        show(teammates, PHONE_KEYBOARD)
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
