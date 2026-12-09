package com.slopus.happy.ui.gates

import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.onboarding.TeamInvite
import com.slopus.happy.onboarding.TeamInviteRefusal
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.awaitCancellation
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Invite your team, written only when HAPPY_SHOTS_DIR is set: every state
 * of the step, on a phone light and dark and a small phone light, the
 * keyboard down (Robolectric has none). Profile done before it, so Back
 * and the progress show as they do in a walk.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TeammatesStepShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private enum class Shot { Empty, Typed, Sending, Invited, Link, NoEmail, Done, Unsupported, Failed, Finishing }

    private fun onboarding(teammates: Status) = CloudOnboarding(
        false,
        gates = listOf(
            OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile),
            OnboardingGate("teammates", Scope.Server, Requirement.Optional, teammates, kind = Kind.Teammates(false, 1)),
        ),
    )

    private fun shots(device: String, dark: Boolean = false) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        var shot by mutableStateOf(Shot.Empty)
        var finishing by mutableStateOf<Finishing?>(null)
        rule.setHappyContent(dark) {
            key(shot) {
                val now = onboarding(if (shot == Shot.Done) Status.Done else Status.Open)
                val plan = OnboardingPlan.of(now, setOf("profile"), "teammates")
                CloudOnboardingFlow(
                    now, plan, "@acme", "acme", "Olga",
                    OnboardingActions(
                        skip = {}, check = {}, saveName = {}, savePhoto = {},
                        web = "https://acme.example/",
                        onBack = {},
                        // As the flow does: no ✕ while it finishes.
                        exit = if (finishing == null) ({}) else null,
                        done = plan.currentDone,
                        skippable = plan.skippable,
                        finishing = finishing,
                        teammates = TeammatesHost(
                            invite = { email ->
                                when (shot) {
                                    Shot.Sending -> awaitCancellation()
                                    Shot.NoEmail -> throw TeamInviteRefusal.EmailNotConfigured
                                    Shot.Unsupported -> throw TeamInviteRefusal.Unsupported
                                    Shot.Failed -> error("offline")
                                    else -> TeamInvite("i1", "https://acme.example/join/x", if (email == null) null else "sent")
                                }
                            },
                            share = {},
                        ),
                    ),
                )
            }
        }
        for (next in Shot.entries) {
            finishing = null
            shot = next
            rule.waitForIdle()
            val email = rule.onNodeWithTag(OnboardingStepTags.INVITE_EMAIL, useUnmergedTree = true)
            when (next) {
                Shot.Empty, Shot.Done -> Unit
                Shot.Typed -> email.performTextInput("olga@acme.com")
                Shot.Sending, Shot.Invited, Shot.NoEmail, Shot.Failed, Shot.Finishing -> {
                    email.performTextInput("olga@acme.com")
                    rule.onNodeWithTag(OnboardingStepTags.INVITE).performClick()
                }
                Shot.Link, Shot.Unsupported -> rule.onNodeWithTag(CloudTags.PRIMARY).performClick()
            }
            rule.waitForIdle()
            // As the flow passes it once this last step is left: Continue spinning until it has moved on.
            if (next == Shot.Finishing) {
                finishing = Finishing.Continue
                rule.waitForIdle()
            }
            // The scene and an invitee's picture load off the main thread.
            Thread.sleep(500)
            val spins = next == Shot.Sending || next == Shot.Finishing
            if (spins) {
                // Frame by frame, as a screen draws it: the spinner's arc grown into its turn.
                rule.mainClock.autoAdvance = false
                repeat(SPIN_FRAMES) { rule.mainClock.advanceTimeByFrame() }
            } else {
                rule.waitForIdle()
            }
            val page = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap()
            val name = "teammates-android-$device-${next.ordinal}-${next.name.lowercase()}"
            File(dir, "$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
            // The grain makes the PNGs a few MB each: a JPEG beside each to look at and share.
            File(dir, "$name.jpg").outputStream().use { page.compress(Bitmap.CompressFormat.JPEG, 88, it) }
            rule.mainClock.autoAdvance = true
        }
    }

    @Test @Config(qualifiers = "w393dp-h852dp-xxhdpi")
    fun phoneLight() = shots("phone-light")

    @Test @Config(qualifiers = "w393dp-h852dp-xxhdpi")
    fun phoneDark() = shots("phone-dark", dark = true)

    @Test @Config(qualifiers = "w360dp-h740dp-xxhdpi")
    fun smallPhoneLight() = shots("small-light")
}

/** Into a spinner's turn far enough that its arc reads as one. */
private const val SPIN_FRAMES = 30
