package com.slopus.happy.conversation

import com.slopus.happy.data.WriteSeal
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

/** Queued messages go with the connection: what still edits the queue as it closes brings none of it back. */
class CloudOutboxSealTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun nothingIsWrittenOnceItsConnectionClosed() = runBlocking {
        val directory = File(folder.root, "a.outbox")
        val seal = WriteSeal()
        val outbox = CloudOutbox(directory, seal)
        for (agent in listOf("lost", "kept")) outbox.enqueue(CloudSend(agent, "m-$agent", "Aardvark", 1), null, emptyList(), emptyList(), emptyList())
        assertTrue("Aardvark" in File(directory, "pending.json").readText())

        // The server is left: closed, then deleted, while a lost task's messages are being taken off.
        seal.close()
        directory.deleteRecursively()
        assertTrue(runCatching { outbox.remove("lost", "m-lost") }.exceptionOrNull() is IOException)
        assertFalse(directory.exists())
        assertEquals(2, outbox.pending.value.size)
    }
}
