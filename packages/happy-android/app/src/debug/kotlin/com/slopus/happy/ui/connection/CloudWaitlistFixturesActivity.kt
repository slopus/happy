package com.slopus.happy.ui.connection

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.slopus.happy.connection.CloudName
import com.slopus.happy.ui.theme.HappyTheme

/**
 * Debug builds only: Happy Cloud's waitlist on its own, for checking it
 * with a real keyboard. Every valid handle but `acme` is free, and joining
 * joins. Start it with
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.connection.CloudWaitlistFixturesActivity`.
 */
class CloudWaitlistFixturesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            HappyTheme {
                var handle by rememberSaveable { mutableStateOf("") }
                var joined by rememberSaveable { mutableStateOf(false) }
                val availability = when {
                    !CloudNames.valid(handle) -> null
                    handle == "acme" -> CloudName.Taken
                    else -> CloudName.Available
                }
                CloudWaitlistScreen(
                    if (joined) CloudWaitlist.Joined else CloudWaitlist.Pending, "alex@example.com", handle, availability, false,
                    onHandle = { handle = CloudNames.typed(it) },
                    joining = false, failed = false,
                    onJoin = { joined = true },
                    onCloseFailure = {}, onOpen = {}, onBack = ::finish, onPair = {},
                )
            }
        }
    }
}
