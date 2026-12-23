package com.slopus.happy.ui.presence

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.MemberProfile
import com.slopus.happy.agent.MemberProfileSource
import com.slopus.happy.agent.MemberProfileUser
import com.slopus.happy.connection.LinkState
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.presence.PersonNow
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.AgentProfileScreen
import com.slopus.happy.ui.connection.MemberProfileScreen
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.messaging.MessagingFixtures
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Presence, statuses and "with AI" for review, written only when HAPPY_SHOTS_DIR is set. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PresenceShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun shot(name: String, dark: Boolean = false, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) { CompositionLocalProvider(LocalNow provides { MessagingFixtures.NOW }, content = content) }
        rule.waitForIdle()
        // A photo fades in.
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Composable
    private fun Dm(person: PersonNow, link: LinkState = LinkState.Online, view: ChannelView = MessagingFixtures.direct) =
        ChannelScreen(view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), person = person, link = link, media = MessagingFixtures.media(view))

    @Test fun dmOnline() = shot("dm-online") { Dm(PresenceFixtures.online) }
    @Test fun dmLastSeen() = shot("dm-last-seen") { Dm(PresenceFixtures.away) }
    @Test fun dmStatus() = shot("dm-status") { Dm(PresenceFixtures.away.copy(status = PresenceFixtures.vacation)) }
    @Test fun dmStatusDark() = shot("dm-status-dark", dark = true) { Dm(PresenceFixtures.online.copy(status = PresenceFixtures.vacation)) }
    @Test fun dmConnecting() = shot("dm-connecting") { Dm(PresenceFixtures.online.copy(status = PresenceFixtures.vacation), LinkState.Connecting) }
    @Test fun withAi() = shot("message-with-ai") { Dm(PresenceFixtures.online, view = PresenceFixtures.sentWithAi) }
    @Test fun withAiDark() = shot("message-with-ai-dark", dark = true) { Dm(PresenceFixtures.online, view = PresenceFixtures.sentWithAi) }

    @Test fun memberProfile() = shot("profile") {
        MemberProfileScreen(
            MemberProfileSource.State.Loaded(MemberProfile(user = MemberProfileUser("u-grace", "Grace Hopper", role = "Compilers"), totalTasks = 12, activeTasks = 3, activeDays = 9, lastActivityAt = MessagingFixtures.NOW - 3_600_000)), null,
            onOpenTask = {}, onRetry = {}, onBack = {}, now = MessagingFixtures.NOW, person = PresenceFixtures.away.copy(status = PresenceFixtures.vacation), presence = true,
        )
    }

    @Test fun ownProfile() = shot("own-profile") { AgentProfileScreen("me", PresenceFixtures.profile, null, {}, {}, {}, {}, onStatus = {}) }

    /** The sheet's content at the foot of the screen, as the sheet draws it (a sheet's own window isn't in the capture). */
    @Test fun editor() = shot("status-editor") {
        Box(Modifier.fillMaxSize().background(HappyTheme.colors.surface), contentAlignment = Alignment.BottomCenter) {
            StatusEditorForm(PresenceFixtures.vacation, PresenceFixtures.emoji, onUsed = {}, onSave = {})
        }
    }
}
