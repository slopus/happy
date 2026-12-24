package com.slopus.happy.ui.references

import androidx.navigation.NavHostController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.references.ReferenceReader
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowToast

/** A tap on a link to an agent the reader has no access to says so, and goes nowhere. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
class ReferenceOpenerTest {
    @Test
    fun anAgentTheReaderHasNoAccessToSaysSoAndOpensNothing() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val reader = ReferenceReader(
            backgroundScope, MutableStateFlow(AgentCatalog(loaded = true)), MutableSharedFlow(),
            readArtifact = { throw IllegalStateException("offline") },
            readUsers = { emptyMap() },
            readAgent = { throw AgentApiException(403, "no_access", "private") },
            io = dispatcher, compute = dispatcher,
        )
        runCurrent()
        reader.read("<happy-agent id=\"a-private\"/>")
        runCurrent()
        // No graph: navigating anywhere would throw.
        val nav = NavHostController(ApplicationProvider.getApplicationContext())
        val opener = ReferenceOpener(nav, "c1", reader, happyLinks = null) { true }
        assertTrue(opener.opens("happy://agents/a-private"))
        assertTrue(opener.open("happy://agents/a-private"))
        ShadowLooper.idleMainLooper()
        assertEquals("You don't have access to this conversation.", ShadowToast.getTextOfLatestToast())
        assertEquals(null, nav.currentBackStackEntry)
    }
}
