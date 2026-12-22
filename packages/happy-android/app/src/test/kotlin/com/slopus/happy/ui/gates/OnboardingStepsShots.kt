package com.slopus.happy.ui.gates

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Invite your team, with the keyboard down and up on a phone and a small
 * phone, and Continue on your computer, required and optional, light and
 * dark, written only
 * when HAPPY_SHOTS_DIR is set. The window has a status bar and a gesture
 * bar; a keyboard is told to it as the IME's insets and drawn there, since
 * Robolectric draws no IME.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OnboardingStepsShots {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private val profileDone = OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile)
    private val teammates = OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Teammates(invited = false, members = 1))
    private fun computer(linked: Boolean) = OnboardingGate(
        OnboardingGate.CONTINUE_ON_COMPUTER, Scope.Member, if (linked) Requirement.Optional else Requirement.Required, Status.Open,
        blocking = false, canComplete = true, kind = Kind.ContinueOnComputer(linked),
    )

    private fun step(gate: OnboardingGate): @Composable () -> Unit = {
        val onboarding = CloudOnboarding(false, gates = listOf(profileDone, gate))
        val plan = OnboardingPlan.of(onboarding, emptySet(), null)
        val actions = OnboardingActions(
            skip = {}, check = {}, saveName = {}, savePhoto = {}, web = null,
            done = plan.currentDone && plan.stance == OnboardingPlan.Stance.Act,
            skippable = plan.skippable,
            teammates = TeammatesHost(invite = { error("not sent") }, share = {}),
            signInComputer = {},
        )
        CloudOnboardingFlow(onboarding, plan, "@acme", "acme", "Olga", actions)
    }

    /** [keyboard] dp of keyboard up (0: down), brought up by a tap on [field] where there is one. */
    private fun shot(name: String, keyboard: Int, gate: OnboardingGate, field: String? = null, theme: ThemePreference = ThemePreference.Light) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        listOf(com.slopus.happy.R.raw.state_open_hands, com.slopus.happy.R.raw.state_tv).forEach {
            com.slopus.happy.ui.components.StateCompositions.get(rule.activity, it)
        }
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setContent {
            HappyTheme(preference = theme) {
                Box(Modifier.fillMaxSize()) {
                    step(gate)()
                    if (keyboard > 0) FakeKeyboard(keyboard, Modifier.align(Alignment.BottomCenter))
                }
            }
        }
        fun insets(keyboard: Int) = rule.runOnUiThread {
            val density = rule.activity.resources.displayMetrics.density
            val builder = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, (STATUS * density).toInt(), 0, 0))
                .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, (NAVIGATION * density).toInt()))
            if (keyboard > 0) {
                builder.setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, (keyboard * density).toInt()))
                    .setVisible(WindowInsetsCompat.Type.ime(), true)
            }
            ViewCompat.dispatchApplyWindowInsets(rule.activity.window.decorView, builder.build())
        }
        insets(0)
        rule.waitForIdle()
        // Tapped into with the keyboard down, as a finger does, then the keyboard comes up: the app's own bring-into-view runs.
        if (keyboard > 0 && field != null) rule.onNode(hasTestTag(field), useUnmergedTree = true).performClick()
        if (keyboard > 0) insets(keyboard)
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(4_000)
        val page = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    @Config(qualifiers = PHONE_SHOT)
    fun teammatesPhoneKeyboardDown() = shot("teammates-phone-keyboard-down", 0, teammates)

    @Test
    @Config(qualifiers = PHONE_SHOT)
    fun teammatesPhoneKeyboardUp() = shot("teammates-phone-keyboard-up", PHONE_KEYBOARD, teammates, OnboardingStepTags.INVITE_EMAIL)

    @Test
    @Config(qualifiers = SMALL_SHOT)
    fun teammatesSmallKeyboardDown() = shot("teammates-small-keyboard-down", 0, teammates)

    @Test
    @Config(qualifiers = SMALL_SHOT)
    fun teammatesSmallKeyboardUp() = shot("teammates-small-keyboard-up", SMALL_KEYBOARD, teammates, OnboardingStepTags.INVITE_EMAIL)

    @Test
    @Config(qualifiers = PHONE_SHOT)
    fun computerRequired() = shot("computer-required", 0, computer(linked = false))

    @Test
    @Config(qualifiers = PHONE_SHOT)
    fun computerOptional() = shot("computer-optional", 0, computer(linked = true))

    @Test
    @Config(qualifiers = PHONE_SHOT)
    fun computerRequiredDark() = shot("computer-required-dark", 0, computer(linked = false), theme = ThemePreference.Dark)

    @Test
    @Config(qualifiers = PHONE_SHOT)
    fun computerOptionalDark() = shot("computer-optional-dark", 0, computer(linked = true), theme = ThemePreference.Dark)

    @Test
    @Config(qualifiers = SMALL_SHOT)
    fun computerOptionalSmall() = shot("computer-optional-small", 0, computer(linked = true))

    /** A stand-in for Gboard: its grey, four rows of keys, over the gesture bar. */
    @Composable
    private fun FakeKeyboard(height: Int, modifier: Modifier) {
        val rows = listOf("qwertyuiop", "asdfghjkl", "zxcvbnm", " ")
        Column(
            modifier.fillMaxWidth().height(height.dp).background(Color(0xFFE8EAED)).padding(start = 6.dp, end = 6.dp, top = 6.dp, bottom = (NAVIGATION + 6).dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for (row in rows) {
                Row(Modifier.fillMaxWidth().weight(1f), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    for (key in row) {
                        Box(Modifier.weight(if (key == ' ') 6f else 1f).fillMaxSize().clip(RoundedCornerShape(6.dp)).background(Color.White), contentAlignment = Alignment.Center) {
                            Text(key.toString(), fontSize = 20.sp, color = Color(0xFF202124))
                        }
                    }
                }
            }
        }
    }

    private companion object {
        /** A Pixel-sized phone and a small one (360 by 640). */
        const val PHONE_SHOT = "w411dp-h891dp-xxhdpi"
        const val SMALL_SHOT = "w360dp-h640dp-xhdpi"
        const val STATUS = 24
        const val NAVIGATION = 24
        /** Gboard's height with its suggestion strip, over the gesture bar. */
        const val PHONE_KEYBOARD = 300
        const val SMALL_KEYBOARD = 280
    }
}
