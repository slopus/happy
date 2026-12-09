package com.slopus.happy.ui.connection

import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudName
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The name form's check as the person types (the review's fifth finding):
 * one that couldn't be asked says so, never "Checking…" for good, and is
 * asked again by itself a few times, as the network comes back, or on the
 * next edit; one that finds the session over is the flow's `sessionEnded`.
 * How plain Create says it: `CloudWelcomeTest.plainCreateSaysTheCheckFailed`.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CloudNameCheckTest {
    private val told = mutableListOf<CloudNameCheck>()
    private var asked = 0

    @Test
    fun aFailedCheckSaysSoAndIsAskedAgainByItselfThenOnlyAsTheNetworkComesBack() = runTest(UnconfinedTestDispatcher()) {
        val online = MutableStateFlow(true)
        var answers = listOf<() -> CloudName>({ throw CloudException(CloudException.Reason.Unreachable) })
        val job = launch {
            checkCloudName("acme", { asked++; answers.last()() }, online) { told += it }
        }
        assertEquals(listOf(CloudNameCheck.Checking, CloudNameCheck.Failed), told)
        // Asked again after each wait, the failure still said meanwhile: 2 s, 5 s, 15 s.
        advanceTimeBy(2_001)
        assertEquals(2, asked)
        advanceTimeBy(5_001)
        assertEquals(3, asked)
        advanceTimeBy(15_001)
        assertEquals(4, asked)
        // Spent: nothing more by itself, however long.
        advanceTimeBy(3_600_000)
        assertEquals(4, asked)
        assertTrue(told.drop(1).all { it == CloudNameCheck.Failed })
        // The network gone and back asks again, and this time it answers.
        answers = answers + { CloudName.Available }
        online.value = false
        assertEquals(4, asked)
        online.value = true
        assertEquals(5, asked)
        assertEquals(CloudNameCheck.Answered(CloudName.Available), told.last())
        assertTrue(job.isCompleted)
    }

    @Test
    fun offlineTheCheckIsAskedAgainTheMomentTheNetworkIsBack() = runTest(UnconfinedTestDispatcher()) {
        val online = MutableStateFlow(false)
        var fail = true
        launch {
            checkCloudName("acme", { asked++; if (fail) throw java.io.IOException("offline") else CloudName.Taken }, online) { told += it }
        }
        assertEquals(CloudNameCheck.Failed, told.last())
        fail = false
        advanceTimeBy(500)
        online.value = true
        assertEquals(2, asked)
        assertEquals(CloudNameCheck.Answered(CloudName.Taken), told.last())
    }

    @Test
    fun aCheckThatFindsTheSessionOverSaysSoAndStops() = runTest(UnconfinedTestDispatcher()) {
        launch {
            checkCloudName("acme", { asked++; throw CloudException(CloudException.Reason.SignInRequired) }, MutableStateFlow(true)) { told += it }
        }
        assertEquals(listOf(CloudNameCheck.Checking, CloudNameCheck.SessionEnded), told)
        advanceTimeBy(60_000)
        assertEquals(1, asked)
    }
}
