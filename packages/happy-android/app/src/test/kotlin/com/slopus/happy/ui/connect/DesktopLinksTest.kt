package com.slopus.happy.ui.connect

import android.content.Intent
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.DesktopCode
import com.slopus.happy.connection.PAIRING_NOW
import com.slopus.happy.connection.PairingLink
import com.slopus.happy.connection.desktopLink
import com.slopus.happy.connection.desktopSecret
import com.slopus.happy.connection.pairingCode
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class DesktopLinksTest {
    @After fun clear() { DeepLinks.pending.value?.let(DeepLinks::consume) }

    @Test fun cameraPasteAndSystemLinksAllRecognizeTheSameTwoCodes() {
        val agent = pairingCode()
        val web = agent.replace(PairingLink.PREFIX, PairingLink.WEB_PREFIX)
        assertEquals(PairingLink.parse(agent, PAIRING_NOW).address, PairingLink.parse(web, PAIRING_NOW).address)
        for (kind in ConnectKind.entries) for (pasted in listOf(true, false)) {
            assertEquals(ScanRoute.Pair(agent), ScanRoute.of(web, kind, pasted))
            val route = ScanRoute.of(desktopLink, kind, pasted) as ScanRoute.DesktopSignIn
            assertEquals(desktopSecret, route.code?.qrSecret)
            assertFalse(route.toString().contains(desktopSecret))
            assertNull((ScanRoute.of(desktopLink + "&url=bad", kind, pasted) as ScanRoute.DesktopSignIn).code)
        }
        for (link in listOf(desktopLink, web, desktopLink)) {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link))
            assertTrue(DeepLinks.offer(intent))
            assertNull(intent.data)
            val pending = DeepLinks.pending.value
            if (link == web) assertEquals(DeepLink.AgentPairing(agent), pending)
            else assertEquals(desktopSecret, (pending as DeepLink.DesktopSignIn).code?.qrSecret)
            assertFalse(pending.toString().contains(desktopSecret))
        }
        // The system keeps a task's first link: the app opened again from Recents is not that one-time code again.
        for (link in listOf(desktopLink, web, agent)) {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link)).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
            DeepLinks.pending.value?.let(DeepLinks::consume)
            assertFalse(DeepLinks.offer(intent))
            assertNull(DeepLinks.pending.value)
        }
        assertNull((parseDeepLink(DesktopCode.PREFIX) as DeepLink.DesktopSignIn).code)
        assertNull(parseDeepLink(desktopLink.replace("link.happy.page", "link.happy.page.evil.net")))
    }
}
