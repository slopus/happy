package com.slopus.happy.calls

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.lifecycleScope
import com.slopus.happy.HappyApplication
import com.slopus.happy.ui.theme.ThemePreference
import com.slopus.happy.ui.calls.IncomingCallScreen
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.launch

/**
 * A ringing call over everything, the lock screen too: the notification's
 * full-screen intent, and its Answer. Answering opens the call's channel in
 * the app and joins; declining, or the call no longer ringing, closes it.
 */
class IncomingCallActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        val key = intent.getStringExtra(EXTRA_KEY) ?: return finish()
        lifecycleScope.launch {
            val graph = (application as HappyApplication).graphReady.await()
            val system = graph.callSystem
            if (intent.getBooleanExtra(EXTRA_ANSWER, false)) {
                system.ringingByKey(key)?.let { answer(system, it) } ?: finish()
                return@launch
            }
            setContent {
                HappyTheme(preference = ThemePreference.Dark) {
                    ProvideWindowLayout {
                        val ringing by system.ringing.collectAsState()
                        val busy by system.ongoing.collectAsState()
                        val call = ringing.firstOrNull { it.key == key }
                        LaunchedEffect(call == null) { if (call == null) finish() }
                        if (call != null) {
                            IncomingCallScreen(
                                call, busy = busy != null,
                                onAnswer = { answer(system, call) },
                                onDecline = { system.decline(call.connectionId, call.callId); finish() },
                            )
                        }
                    }
                }
            }
        }
    }

    private fun answer(system: CallSystem, call: RingingCall) {
        system.answer(call.connectionId, call.callId, call.channelId)
        finish()
    }

    companion object {
        private const val EXTRA_KEY = "com.slopus.happy.calls.ringing"
        private const val EXTRA_ANSWER = "com.slopus.happy.calls.answer"

        fun intent(context: Context, key: String, answer: Boolean): Intent = Intent(context, IncomingCallActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
            .putExtra(EXTRA_KEY, key)
            .putExtra(EXTRA_ANSWER, answer)
            // Answer and the full screen are two intents: PendingIntent equality ignores extras.
            .setAction(if (answer) "answer:$key" else "ring:$key")
    }
}
