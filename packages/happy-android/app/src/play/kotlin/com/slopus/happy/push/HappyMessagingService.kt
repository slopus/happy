package com.slopus.happy.push

import android.util.Log
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.slopus.happy.HappyApplication
import com.slopus.happy.auth.AuthState
import kotlinx.coroutines.launch

/**
 * expo-notifications' FirebaseMessagingDelegate, for the two things Happy
 * uses: show a push Expo relayed (data-only FCM messages, which Android does
 * not show by itself) and re-register when FCM rotates the token.
 */
class HappyMessagingService : FirebaseMessagingService() {
    override fun onCreate() {
        // Nothing starts Firebase with the process any more (FirebaseStart), and a push or a new
        // token can be what started it: FirebaseMessagingService's handling reads FirebaseApp.
        FirebaseStart.ensure(this)
        super.onCreate()
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val push = RemotePush.from(message.data, message.messageId, message.notification?.title, message.notification?.body)
        if (com.slopus.happy.calls.CallPush.owns(push.body)) {
            kotlinx.coroutines.runBlocking {
                val graph = (applicationContext as HappyApplication).graph
                receiveCallPush(push, graph.agentConnections) { graph.callSystem }
            }
            return
        }
        if (CloudLinkPush.owns(push.body)) {
            presentCloudLinkPush(this, push)
            return
        }
        if (CloudPushNotification.owns(push.body)) {
            // FCM invokes this on its worker thread. Finish the local credential check before returning;
            // launching detached work would let Android end the process before the alert is posted.
            kotlinx.coroutines.runBlocking {
                val graph = (applicationContext as HappyApplication).graph
                presentCloudPush(this@HappyMessagingService, push, graph.agentConnections) { graph.agentSessions.running(it)?.references }
            }
        } else presentPush(this, push)
    }

    override fun onNewToken(token: String) {
        val services = PushServices.get(this)
        val graph = (applicationContext as HappyApplication).graph
        graph.cloudPush.nativeTokenChanged()
        val account = graph.auth.state.value as? AuthState.SignedIn ?: return
        // syncCurrentPushToken registers nothing while notifications are off.
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) return
        services.scope.launch {
            try {
                services.registrar.sync(account.credentials.token)
            } catch (e: Exception) {
                Log.w("HappyMessagingService", "Re-registering the push token failed", e)
            }
        }
    }
}
