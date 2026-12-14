package com.slopus.happy.ui.connection

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.DesktopPreview
import com.slopus.happy.connection.PairingState
import com.slopus.happy.ui.start.DesktopGuide
import com.slopus.happy.ui.start.InstallDesktopScreen
import com.slopus.happy.ui.start.StartScreen
import com.slopus.happy.ui.start.StartWay
import com.slopus.happy.ui.theme.HappyTheme

/**
 * Debug builds only: the Local and Happy Cloud onboarding screens with
 * made-up data (server @acme, Alex Rivera, the emoji 🦊 🌵 🚲 🍋), each the
 * real composable, for review on a device. `--es screen <name>`:
 * `welcome-local`, `welcome-cloud`, `guide-local`, `guide-cloud`,
 * `create`, `profile`, `setup-desktop`, `match-local` (a computer's Local
 * pairing), `match-desktop` (this phone signing a computer in to @acme),
 * `match-phone` (a computer signing this phone in, the phone confirming).
 * Taps do nothing but what the screen does itself (They match spins).
 * Start it with
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.connection.OnboardingReviewActivity --es screen match-desktop`.
 */
class OnboardingReviewActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val screen = intent.getStringExtra("screen") ?: "welcome-local"
        val emoji = listOf("🦊", "🌵", "🚲", "🍋")
        setContent {
            HappyTheme {
                when (screen) {
                    "welcome-local", "welcome-cloud" -> StartScreen(
                        connecting = false,
                        onStart = {},
                        onScan = {},
                        initialWay = if (screen == "welcome-cloud") StartWay.Cloud else StartWay.SelfHosted,
                        onEnterLink = {}, onRestore = {}, onServer = {},
                    )
                    "guide-local", "guide-cloud" -> InstallDesktopScreen(
                        scanning = false,
                        customServerLabel = null,
                        onBack = ::finish,
                        onScan = {}, onOpenSite = {}, onEnterLink = {}, onRestore = {}, onServer = {},
                        guide = if (screen == "guide-cloud") DesktopGuide.Cloud else DesktopGuide.Local,
                    )
                    "create" -> CloudCreateScreen(
                        name = "acme",
                        availability = CloudName.Available,
                        busy = false,
                        failure = null,
                        onName = {},
                        onCreate = {},
                        onBack = ::finish,
                        first = true,
                        seed = "acme",
                    )
                    "profile" -> CloudProfileScreen(
                        server = "acme",
                        seed = "acme",
                        suggested = "Alex Rivera",
                        photo = null,
                        saving = false,
                        failed = false,
                        onChoosePhoto = {},
                        onSubmit = {},
                        onBack = ::finish,
                    )
                    "setup-desktop" -> SetupDesktopScreen(server = "@acme", onPair = {}, onSkip = ::finish)
                    "match-local" -> {
                        var state by remember { mutableStateOf<PairingState>(PairingState.Compare("Alex’s MacBook Pro", emoji)) }
                        PairingScreen(state, onConfirm = { state = PairingState.Confirming("Alex’s MacBook Pro", emoji) }, onReject = ::finish, onBack = ::finish, onDone = ::finish)
                    }
                    "match-desktop" -> {
                        val preview = DesktopPreview("Alex’s MacBook Pro", "alex@example.com", "acme", Long.MAX_VALUE, emoji)
                        var busy by remember { mutableStateOf(false) }
                        DesktopSignInScreen(
                            step = DesktopStep.Confirm(preview, busy = busy),
                            close = ::finish,
                            choose = {},
                            approve = { busy = true },
                            retry = {},
                        )
                    }
                    "match-phone" -> {
                        var step by remember { mutableStateOf<PhoneStep>(PhoneStep.Compare(emoji)) }
                        PhoneSignInScreen(step, onCancel = ::finish, onRetry = {}, onMatch = { step = PhoneStep.Compare(emoji, sending = true) }, onMismatch = ::finish)
                    }
                    else -> finish()
                }
            }
        }
    }
}
