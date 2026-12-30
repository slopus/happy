package com.slopus.happy.push

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.BuildConfig
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.connection.AgentConnections
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.connect.DeepLink
import com.slopus.happy.ui.connect.DeepLinks
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf

@RunWith(AndroidJUnit4::class)
class CloudPushNotificationsTest {
    private val context get() = ApplicationProvider.getApplicationContext<Context>()
    private val manager get() = context.getSystemService(NotificationManager::class.java)
    private val notice = CloudPushNotification("ipkr89pp9j4f4edhsw7rpz98", "member-one", "agent-one", "notification-one")
    private val account = AgentConnection("connection-one", "Team", addedAt = 1, server = "https://qa.${BuildConfig.HAPPY_CLOUD_BASE}", instanceId = notice.instanceId, userId = notice.userId)
    private val push get() = RemotePush("Exact agent title", "Exact agent body", notice.json(), "messages", "provider-message-id")

    @Before fun prepare() {
        manager.cancelAll()
        for (name in listOf("cloud-push-notifications", "cloud-push-test-registry", "cloud-push-test-secrets")) {
            context.getSharedPreferences(name, Context.MODE_PRIVATE).edit().clear().commit()
        }
    }
    @After fun clear() { DeepLinks.pending.value?.let(DeepLinks::consume) }

    private fun connections(accounts: List<AgentConnection> = listOf(account), credentialUser: String? = notice.userId): AgentConnections {
        val registry = context.getSharedPreferences("cloud-push-test-registry", Context.MODE_PRIVATE)
        registry.edit().putString("accounts", Json.encodeToString(accounts)).commit()
        val secrets = ExpoSecureStore(context.getSharedPreferences("cloud-push-test-secrets", Context.MODE_PRIVATE), SoftwareKeys())
        if (credentialUser != null) {
            val credentials = AgentConnectionCredentials("qa.${BuildConfig.HAPPY_CLOUD_BASE}", 443, "", "", publicUrl = account.server, oauth = OAuthCredential("oauth", "app", userId = credentialUser))
            secrets.setItem(account.id, Json.encodeToString(credentials))
        }
        return AgentConnections(secrets, registry)
    }

    @Test fun onlyAgentAlertsUseTheUrgentChannelInForeground() = runBlocking {
        val process = ActivityManager.RunningAppProcessInfo().apply {
            pid = android.os.Process.myPid()
            importance = ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
        }
        shadowOf(context.getSystemService(ActivityManager::class.java)).setProcesses(listOf(process))
        assertTrue(isAppInForeground())
        val data = mapOf("channelId" to "urgent", "body" to notice.json(), "message" to "Check in")
        val alert = RemotePush.from(data, "agent")
        presentCloudPush(context, alert, connections())
        val shown = shadowOf(manager).allNotifications.single()
        assertEquals("urgent", shown.channelId)
        assertEquals(Notification.GROUP_ALERT_ALL, shown.groupAlertBehavior)
        manager.cancelAll()
        presentPush(context, alert.copy(body = "{}"))
        val ordinary = shadowOf(manager).allNotifications.single()
        assertEquals("default", ordinary.channelId)
        assertEquals(Notification.GROUP_ALERT_SUMMARY, ordinary.groupAlertBehavior)
        assertNull(CloudPushNotification.parse(notice.json().replace("}", ",\"channelId\":\"urgent\"}")))
    }

    @Test fun exactNamespaceAndFieldsAreRequiredWithoutLegacyFallback() {
        assertEquals(notice, CloudPushNotification.parse(notice.json()))
        assertFalse(CloudPushNotification.owns("""{"sessionId":"s1"}"""))
        for (invalid in listOf(
            notice.json().replace("happy.cloud.push.v1", "happy.cloud.push.v2"),
            notice.json().replace("\"member-one\"", "123"),
            notice.json().replace("ipkr89pp9j4f4edhsw7rpz98", "https://evil.example"),
            notice.json().replace("agent-one", "../other"),
            notice.json().replace("\"notification-one\"", "\"\""),
            notice.json().replace("}", ",\"sessionId\":\"legacy\"}"),
            notice.json().replace("}", ",\"category\":\"turnComplete\"}"),
        )) {
            assertTrue(CloudPushNotification.owns(invalid))
            assertNull(CloudPushNotification.parse(invalid))
            presentPush(context, push.copy(body = invalid))
            assertTrue(shadowOf(manager).allNotifications.isEmpty())
            val tap = pushTapIntent(context, "legacy").putExtra(EXTRA_PUSH_CLOUD, invalid)
            assertFalse(DeepLinks.offer(tap))
            assertNull(DeepLinks.pending.value)
        }
    }

    @Test fun cloudLinkPushPreservesVisibleCopyAndTakesTheNormalLinkRoute() {
        for ((index, url) in listOf("https://happybases.com/servers/acme", "happy://cloud/servers/acme").withIndex()) {
            val body = """{"kind":"happy.cloud.link.v1","notificationId":"admit-$index","url":"$url"}"""
            assertEquals(DeepLink.CloudServer("acme"), CloudLinkPush.parse(body)?.link)
            val visible = push.copy(title = "You're in!", message = "Continue setting up @acme", body = body)
            presentCloudLinkPush(context, visible)
            presentCloudLinkPush(context, visible)
            val notification = shadowOf(manager).allNotifications.single()
            assertEquals(visible.title, notification.extras.getCharSequence(Notification.EXTRA_TITLE))
            assertEquals(visible.message, notification.extras.getCharSequence(Notification.EXTRA_TEXT))
            val tap = shadowOf(notification.contentIntent).savedIntent
            assertTrue(DeepLinks.offer(tap))
            assertEquals(DeepLink.CloudServer("acme"), DeepLinks.pending.value)
            DeepLinks.consume(DeepLink.CloudServer("acme"))
            manager.cancelAll()
        }
    }

    @Test fun malformedCloudLinkPushesCannotFallbackToLegacyOrOpenAnotherRoute() {
        val body = """{"kind":"happy.cloud.link.v1","notificationId":"admit","url":"happy://cloud/servers/acme"}"""
        for (invalid in listOf(
            body.replace("link.v1", "link.v2"), body.replace("\"admit\"", "42"),
            body.replace("\"admit\"", "\"\""), body.replace("}", ",\"sessionId\":\"legacy\"}"),
            body.replace("happy://cloud/servers/acme", "happy://settings"),
            body.replace("happy://cloud/servers/acme", "https://example.net/servers/acme"),
            body.replace("happy://cloud/servers/acme", "happy://cloud/servers"),
        )) {
            assertTrue(CloudLinkPush.owns(invalid))
            assertNull(CloudLinkPush.parse(invalid))
            presentCloudLinkPush(context, push.copy(body = invalid))
            presentPush(context, push.copy(body = invalid))
            assertTrue(shadowOf(manager).allNotifications.isEmpty())
            assertFalse(DeepLinks.offer(pushTapIntent(context, "legacy").putExtra(EXTRA_PUSH_CLOUD_LINK, invalid)))
            assertNull(DeepLinks.pending.value)
        }
    }

    @Test fun messagingPushOpensItsChannelForTheSameMember() = runBlocking<Unit> {
        val envelope = """{"kind":"happy.cloud.messaging.v1","instanceId":"${notice.instanceId}","userId":"${notice.userId}","channelId":"channel-one","messageId":"m1","seq":"7"}"""
        val message = CloudPushNotification(notice.instanceId, notice.userId, null, null, channelId = "channel-one", messageId = "m1", seq = "7")
        assertEquals(message, CloudPushNotification.parse(envelope))
        for (invalid in listOf(
            envelope.replace("channel-one", "../other"),
            envelope.replace("happy.cloud.messaging.v1", "happy.cloud.push.v1"),
            envelope.replace("\"7\"", "7"),
            envelope.replace("}", ",\"agentId\":\"agent-one\"}"),
            envelope.replace("}", ",\"sessionId\":\"legacy\"}"),
        )) {
            assertTrue(CloudPushNotification.owns(invalid))
            assertNull(CloudPushNotification.parse(invalid))
        }
        val delivered = envelope.dropLast(1) + ""","notificationId":"relay-id"}"""
        for (bad in listOf("null", "7", "false", "\"\"", "\"a\\n\"", "\"${"a".repeat(257)}\"")) {
            assertNull(CloudPushNotification.parse(delivered.replace("\"relay-id\"", bad)))
        }
        assertNull(CloudPushNotification.parse(delivered.replace("}", ",\"sessionId\":\"legacy\"}")))
        val incoming = RemotePush.from(mapOf("body" to delivered, "title" to "Alice", "message" to "Hello", "channelId" to "humans"), "provider-id")
        val accounts = connections()
        presentCloudPush(context, incoming.copy(channelId = "urgent"), accounts)
        val shown = shadowOf(manager).allNotifications.single()
        assertEquals(NotificationChannels.HUMANS, shown.channelId)
        val intent = shadowOf(shown.contentIntent).savedIntent
        assertEquals(message.copy(notificationId = "relay-id"), CloudPushNotification.parse(intent.getStringExtra(EXTRA_PUSH_CLOUD)))
        manager.cancelAll()
        presentCloudPush(context, incoming.copy(body = delivered.replace("relay-id", "another-id")), accounts)
        presentCloudPush(context, incoming.copy(body = envelope), accounts)
        assertTrue(shadowOf(manager).allNotifications.isEmpty())
        assertTrue(DeepLinks.offer(intent))
        assertEquals(DeepLink.Instance(notice.instanceId, HappyLink.Channel("channel-one"), notice.userId), DeepLinks.pending.value)
    }

    @Test fun matchingUsesInstanceAndMemberNeverActiveAccountFallback() {
        val other = account.copy(id = "other-login", userId = "member-two")
        val accounts = listOf(other, account)
        assertEquals(account, cloudPushConnection(accounts, notice.instanceId, notice.userId, open = other.id))
        assertNull(cloudPushConnection(accounts, notice.instanceId, "unknown", open = other.id))
        assertNull(cloudPushConnection(accounts, "iother89pp9j4f4edhsw7rpz98", notice.userId, open = account.id))
        for (invalid in listOf(account.copy(signInRequired = true), account.copy(profileRequired = true), account.copy(revoked = true), account.copy(userId = null))) {
            assertNull(cloudPushConnection(listOf(invalid), notice.instanceId, notice.userId))
        }
    }

    @Test fun realCredentialMatchDisplaysExactCopyAndTapPreservesMember() = runBlocking<Unit> {
        presentCloudPush(context, push, connections())
        val notification = shadowOf(manager).allNotifications.single()
        assertEquals("Exact agent title", notification.extras.getString(Notification.EXTRA_TITLE))
        assertEquals("Exact agent body", notification.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertEquals("messages", notification.channelId)
        val intent = shadowOf(notification.contentIntent).savedIntent
        assertTrue(DeepLinks.offer(intent))
        assertEquals(DeepLink.Instance(notice.instanceId, HappyLink.Reference(HappyReferenceKind.Agent, notice.agentId!!), notice.userId), DeepLinks.pending.value)
    }

    @Test fun absentRemovedMismatchedOrKeylessAccountsNeverDisplay() = runBlocking<Unit> {
        presentCloudPush(context, push, connections(emptyList()))
        presentCloudPush(context, push, connections(credentialUser = null))
        presentCloudPush(context, push, connections(credentialUser = "another-member"))
        presentCloudPush(context, push, connections(listOf(account.copy(signInRequired = true))))
        assertTrue(shadowOf(manager).allNotifications.isEmpty())
    }

    @Test fun duplicateIdsSurviveReceiverRecreationWithoutStoringCopy() = runBlocking<Unit> {
        val connections = connections()
        presentCloudPush(context, push, connections)
        manager.cancelAll()
        presentCloudPush(context, push.copy(tag = "different-provider-id"), connections)
        assertTrue(shadowOf(manager).allNotifications.isEmpty())
        val prefs = context.getSharedPreferences("cloud-push-notifications", Context.MODE_PRIVATE)
        assertFalse(prefs.all.toString().contains("Exact agent"))
        assertFalse(CloudPushSeen(prefs).take(notice.key))
        assertTrue(CloudPushSeen(prefs).take(notice.copy(userId = "other-member").key))
    }

    @Test fun collidingNotificationHashesCannotRetargetAnotherTap() = runBlocking<Unit> {
        val connections = connections()
        val first = notice.copy(notificationId = "Aa")
        val second = notice.copy(notificationId = "BB", agentId = "agent-two")
        assertEquals(first.key.hashCode(), second.key.hashCode())
        presentCloudPush(context, push.copy(body = first.json()), connections)
        presentCloudPush(context, push.copy(body = second.json()), connections)
        val taps = shadowOf(manager).allNotifications.map { shadowOf(it.contentIntent).savedIntent }
        assertEquals(2, taps.map { it.data }.toSet().size)
        assertEquals(setOf(first.json(), second.json()), taps.map { it.getStringExtra(EXTRA_PUSH_CLOUD) }.toSet())
    }

    @Test fun clearPushTakesAwayOnlyThatChatsAlertsAndShowsNothing() = runBlocking<Unit> {
        val connections = connections()
        val sameChat = notice.copy(notificationId = "notification-two")
        val otherChat = notice.copy(agentId = "agent-two", notificationId = "notification-three")
        val otherMember = notice.copy(userId = "member-two", notificationId = "notification-four")
        for (shown in listOf(notice, sameChat, otherChat)) presentCloudPush(context, push.copy(body = shown.json()), connections)
        // Another member's alert on this phone, as a second sign-in would show it.
        presentNotification(context, push.copy(tag = "cloud:${otherMember.key}"), cloudPushTapIntent(context, otherMember), androidx.core.os.bundleOf(
            "com.slopus.happy.push.cloud.instanceId" to otherMember.instanceId, "com.slopus.happy.push.cloud.userId" to otherMember.userId, "com.slopus.happy.push.cloud.agentId" to otherMember.agentId,
        ))
        assertEquals(4, manager.activeNotifications.size)

        val clear = """{"kind":"happy.cloud.push.clear.v1","instanceId":"${notice.instanceId}","userId":"${notice.userId}","agentId":"agent-one","notificationId":"fresh-uuid"}"""
        assertTrue(CloudPushNotification.owns(clear))
        assertNull(CloudPushNotification.parse(clear))
        // As the relay delivers it: no title or message keys, the data as `body`.
        val delivered = RemotePush.from(mapOf("body" to clear, "channelId" to "messages"), "provider-clear-id")
        presentCloudPush(context, delivered, connections)
        presentPush(context, delivered)
        val left = manager.activeNotifications.map { shadowOf(it.notification.contentIntent).savedIntent.getStringExtra(EXTRA_PUSH_CLOUD) }.toSet()
        assertEquals(setOf(otherChat.json(), otherMember.json()), left)

        for (invalid in listOf(clear.replace("agent-one", "../other"), clear.replace("}", ",\"sessionId\":\"s\"}"), clear.replace("\"fresh-uuid\"", "\"\""))) {
            presentCloudPush(context, delivered.copy(body = invalid), connections)
            presentPush(context, delivered.copy(body = invalid))
        }
        assertEquals(2, manager.activeNotifications.size)
    }

    @Test fun clearedEventFindsAlertsByChatOrByTheirIds() = runBlocking<Unit> {
        presentCloudPush(context, push, connections())
        // An alert shown before alerts carried their chat: only its tag says which it is.
        val earlier = notice.copy(notificationId = "notification-earlier")
        presentNotification(context, push.copy(tag = "cloud:${earlier.key}"), cloudPushTapIntent(context, earlier))
        clearCloudPushes(context, account.copy(userId = "member-two"), notice.agentId!!, listOf(earlier.notificationId!!))
        assertEquals(2, manager.activeNotifications.size)
        clearCloudPushes(context, account, notice.agentId!!, listOf(earlier.notificationId!!))
        assertTrue(manager.activeNotifications.isEmpty())
    }
}
