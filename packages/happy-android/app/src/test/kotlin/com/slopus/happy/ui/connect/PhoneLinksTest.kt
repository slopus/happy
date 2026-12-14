package com.slopus.happy.ui.connect

import android.content.Intent
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.PAIRING_NOW
import com.slopus.happy.connection.PairingLink
import com.slopus.happy.connection.PhoneCode
import com.slopus.happy.connection.pairingCode
import com.slopus.happy.ui.connection.phoneLink
import com.slopus.happy.ui.connection.desktopSignInLink
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PhoneLinksTest {
    @After fun clear() { DeepLinks.pending.value?.let(DeepLinks::consume) }

    @Test fun cameraPasteAndSystemLinksAllRecognizeTheSameTwoCodes() {
        val agent = pairingCode()
        val web = agent.replace(PairingLink.PREFIX, PairingLink.WEB_PREFIX)
        val code = phoneLink.substringAfter('?')
        assertEquals(PairingLink.parse(agent, PAIRING_NOW).address, PairingLink.parse(web, PAIRING_NOW).address)
        for (kind in ConnectKind.entries) for (pasted in listOf(true, false)) {
            assertEquals(ScanRoute.Pair(agent), ScanRoute.of(web, kind, pasted))
            val route = ScanRoute.of(phoneLink, kind, pasted) as ScanRoute.PhoneSignIn
            assertEquals(code, route.code?.value)
            assertFalse(route.toString().contains(code))
            assertNull((ScanRoute.of(phoneLink + "&url=bad", kind, pasted) as ScanRoute.PhoneSignIn).code)
            // A computer asking this phone to sign it in: its own screen, where the four emoji are compared before anything is approved.
            val desktop = ScanRoute.of(desktopSignInLink, kind, pasted) as ScanRoute.DesktopSignIn
            assertNotNull(desktop.code)
            assertFalse(desktop.code.toString().contains(desktopSignInLink.substringAfter('?').substringAfter('.')))
        }
        for (link in listOf(phoneLink, web, phoneLink)) {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link))
            assertTrue(DeepLinks.offer(intent))
            assertNull(intent.data)
            val pending = DeepLinks.pending.value
            if (link == web) assertEquals(DeepLink.AgentPairing(agent), pending)
            else assertEquals(code, (pending as DeepLink.PhoneSignIn).code?.value)
            assertFalse(pending.toString().contains(code))
        }
        // The system keeps a task's first link: the app opened again from Recents is not that one-time code again.
        for (link in listOf(phoneLink, web, agent)) {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link)).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
            DeepLinks.pending.value?.let(DeepLinks::consume)
            assertFalse(DeepLinks.offer(intent))
            assertNull(DeepLinks.pending.value)
        }
        assertNull((parseDeepLink(PhoneCode.PREFIX) as DeepLink.PhoneSignIn).code)
        assertNull(parseDeepLink(phoneLink.replace("link.happy.page", "link.happy.page.evil.net")))
        assertNotNull((parseDeepLink(desktopSignInLink) as DeepLink.DesktopSignIn).code)
        assertNull((parseDeepLink(desktopSignInLink + "=") as DeepLink.DesktopSignIn).code)
        // The same one-time care for a computer's sign-in: a link replayed from Recents is not offered again.
        val replayed = Intent(Intent.ACTION_VIEW, Uri.parse(desktopSignInLink)).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        assertFalse(DeepLinks.offer(replayed))
    }
}
