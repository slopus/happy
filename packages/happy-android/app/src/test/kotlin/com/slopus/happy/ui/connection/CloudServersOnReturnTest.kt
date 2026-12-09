package com.slopus.happy.ui.connection

import com.slopus.happy.cloudflow.Event
import com.slopus.happy.cloudflow.Result
import com.slopus.happy.cloudflow.Screen
import com.slopus.happy.connection.CloudException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * An invite is a link accepted in the browser: back in the app, the
 * account's servers are read again (the connect flow's `tick`, which Your
 * servers' page sends each time it is on top again), so the one it added
 * shows up, and a first server's name form gives way to the list.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CloudServersOnReturnTest {
    private val acme = CloudFlowFixtures.acme
    private val beta = CloudFlowFixtures.beta

    @Test
    fun theServersAreReadAgainOnEveryReturn() = runTest(UnconfinedTestDispatcher()) {
        val net = FakeCloudNetwork()
        val driver = CloudFlowDriver(net, scope = backgroundScope, now = { testScheduler.currentTime })
        driver.open(account = true)
        // The page coming on top as the list is first read asks nothing more.
        driver.send(Event.Tick)
        assertEquals(listOf("load"), net.log)
        net.answer("load", Result.Home(CloudFlowFixtures.home(acme)))
        driver.send(Event.Tick)
        assertEquals(listOf("load", "load"), net.log)
        // The list stays as it is meanwhile.
        assertEquals(Screen.List(CloudFlowFixtures.home(acme), 1), driver.flow.value.screen)
        net.answer("load", Result.Home(CloudFlowFixtures.home(acme, beta)))
        assertEquals(Screen.List(CloudFlowFixtures.home(acme, beta), null), driver.flow.value.screen)
        driver.send(Event.Tick)
        assertEquals(3, net.log.size)
    }

    @Test
    fun aListThatFailsToLoadIsSkipped() = runTest(UnconfinedTestDispatcher()) {
        val net = FakeCloudNetwork()
        val driver = CloudFlowDriver(net, scope = backgroundScope, now = { testScheduler.currentTime })
        driver.open(account = true)
        net.answer("load", Result.Home(CloudFlowFixtures.home(acme)))
        driver.send(Event.Tick)
        net.answer("load", Result.Failed, cloud = CloudException.Reason.Unreachable)
        // As it was, with nothing said of the read that failed.
        assertEquals(Screen.List(CloudFlowFixtures.home(acme), null), driver.flow.value.screen)
        assertEquals(CloudFlowNotes(), driver.notes.value)
        driver.send(Event.Tick)
        net.answer("load", Result.Home(CloudFlowFixtures.home(acme, beta)))
        assertEquals(Screen.List(CloudFlowFixtures.home(acme, beta), null), driver.flow.value.screen)
    }

    /** The first server's name form is left alone by a return: its account's list is read when the form is left. */
    @Test
    fun theFirstServersFormIsNotReplacedByAReturn() = runTest(UnconfinedTestDispatcher()) {
        val net = FakeCloudNetwork()
        val driver = CloudFlowDriver(net, scope = backgroundScope, now = { testScheduler.currentTime })
        driver.open(account = true)
        net.answer("load", Result.Home(CloudFlowFixtures.home()))
        val form = driver.flow.value
        driver.send(Event.Tick)
        assertEquals(form, driver.flow.value)
        assertEquals(listOf("load"), net.log)
    }
}
