package com.slopus.happy.ui.connect

import android.content.Intent
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.PAIRING_NOW
import com.slopus.happy.connection.PairingLink
import com.slopus.happy.connection.ComputerCode
import com.slopus.happy.connection.FakeComputer
import com.slopus.happy.connection.PhoneCode
import com.slopus.happy.connection.pairingCode
import com.slopus.happy.ui.connection.phoneLink
import com.slopus.happy.ui.connection.retiredLink
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
            // The computer's old sign-in for the phone to approve: refused, never asked about.
            assertEquals(ScanRoute.Problem(ScanProblem.Retired), ScanRoute.of(retiredLink, kind, pasted))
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
        assertNull(parseDeepLink(retiredLink))
    }

    /** A computer asking to be signed in from this phone: the same code from the camera, a paste and the system, strictly read; the retired one still refused. */
    @Test fun aComputersSignInCodeIsReadEverywhere() {
        val link = FakeComputer().link
        val key = link.substringAfter('?')
        for (kind in ConnectKind.entries) for (pasted in listOf(true, false)) {
            val route = ScanRoute.of(link, kind, pasted) as ScanRoute.ComputerSignIn
            assertEquals(key, route.code?.key)
            assertFalse(route.toString().contains(key))
            assertEquals(key, (ScanRoute.of("  $link\n", kind, pasted) as ScanRoute.ComputerSignIn).code?.key)
            assertNull((ScanRoute.of("$link&host=evil.net", kind, pasted) as ScanRoute.ComputerSignIn).code)
            assertNull((ScanRoute.of(ComputerCode.PREFIX + "A".repeat(42) + "B", kind, pasted) as ScanRoute.ComputerSignIn).code)
            assertEquals(ScanRoute.Problem(ScanProblem.Retired), ScanRoute.of(retiredLink, kind, pasted))
        }
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link))
        assertTrue(DeepLinks.offer(intent))
        assertNull(intent.data)
        val pending = DeepLinks.pending.value as DeepLink.ComputerSignIn
        assertEquals(key, pending.code?.key)
        assertFalse(pending.toString().contains(key))
        // From Recents, the one-time code is not offered again.
        DeepLinks.pending.value?.let(DeepLinks::consume)
        assertFalse(DeepLinks.offer(Intent(Intent.ACTION_VIEW, Uri.parse(link)).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)))
        assertNull((parseDeepLink(ComputerCode.PREFIX) as DeepLink.ComputerSignIn).code)
        assertNull(parseDeepLink(link.replace("link.happy.page", "link.happy.page.evil.net")))
    }
}
