package com.slopus.happy.ui.connection

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.slopus.happy.connection.ComputerCode
import com.slopus.happy.connection.ComputerIssue
import com.slopus.happy.connection.ComputerPlatform
import com.slopus.happy.connection.ComputerRequest
import com.slopus.happy.connection.PairingState
import com.slopus.happy.ui.theme.HappyTheme

/** TEMPORARY review harness (never committed): real composables with made-up data. */
class PolishReviewActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val emoji = listOf("🦊", "🌵", "🚲", "🍋")
        val screen = intent.getStringExtra("screen")
        val request = ComputerRequest("r1", ComputerCode.parse(ComputerCode.PREFIX + "A".repeat(43))!!, "", "", "Alex’s MacBook Pro", ComputerPlatform.MacOS, emoji, Long.MAX_VALUE)
        setContent {
            HappyTheme {
                when (screen) {
                    "match-local" -> PairingScreen(PairingState.Compare("Alex’s MacBook Pro", emoji), {}, ::finish, ::finish, ::finish)
                    "match-computer" -> ComputerSignInScreen(ComputerStep.Compare(request), "@acme", {}, ::finish, {}, ::finish)
                    "no-server" -> ComputerSignInScreen(ComputerStep.Failed(ComputerIssue.NoServer, false), null, {}, ::finish, {}, ::finish, onSetUpCloud = ::finish)
                    "choices-add" -> com.slopus.happy.ui.start.StartChoicesScreen(onScan = {}, onCloud = {}, onClose = ::finish)
                    else -> screen?.removePrefix("choice-v")?.toIntOrNull()?.let { com.slopus.happy.ui.start.ChoiceVariant(it) } ?: finish()
                }
            }
        }
    }
}
