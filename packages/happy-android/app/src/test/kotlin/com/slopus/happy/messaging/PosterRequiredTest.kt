package com.slopus.happy.messaging

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * A recording posted without its poster (`409 poster_required`): the poster
 * goes up for the recordings the server named and the message once more;
 * refused again, the message stays, failed, with the reason.
 */
@RunWith(AndroidJUnit4::class)
class PosterRequiredTest {
    private val video = MessagingFile("sha256:aa", "clip.mp4", "video/mp4", 10, MessagingFileKind.Video, width = 1080, height = 1920)
    private val photo = MessagingFile("sha256:bb", "a.jpg", "image/jpeg", 10, MessagingFileKind.Photo, width = 10, height = 10)

    private class Backend(private val refusals: Int) : MessagingBackend {
        var sends = 0
        override suspend fun send(channelId: String, id: String, text: String, mentions: List<String>, mutationId: String, attachments: List<MessagingFile>, mentionsChannel: Boolean, replyToId: String?): PostedMessage {
            sends++
            if (sends <= refusals) {
                throw ClusterMessaging.refusal(
                    AgentApiException(409, "poster_required", "A video needs its poster.").also {
                        it.body = Json.parseToJsonElement("""{"error":"A video needs its poster.","code":"poster_required","digests":["sha256:aa"]}""")
                    },
                )
            }
            return PostedMessage(ChannelMessage(id, channelId, 1, "me", text, attachments = attachments))
        }
        override suspend fun channels(): JoinedChannelsSnapshot? = null
        override suspend fun browse(): List<Channel> = emptyList()
        override suspend fun channel(channelId: String): JoinedChannel? = null
        override suspend fun create(name: String, topic: String, visibility: ChannelVisibility, userIds: List<String>, mutationId: String): JoinedChannel = error("unused")
        override suspend fun update(channelId: String, change: ChannelChange, version: String?, mutationId: String): Channel = error("unused")
        override suspend fun members(channelId: String): List<ChannelMember> = emptyList()
        override suspend fun addMembers(channelId: String, userIds: List<String>, mutationId: String): List<ChannelMember> = emptyList()
        override suspend fun removeMember(channelId: String, userId: String) = Unit
        override suspend fun join(channelId: String): JoinedChannel = error("unused")
        override suspend fun leave(channelId: String) = Unit
        override suspend fun notify(channelId: String, level: NotifyLevel?): Membership = error("unused")
        override suspend fun hide(channelId: String, hidden: Boolean): Membership = error("unused")
        override suspend fun openDm(userIds: List<String>): JoinedChannel = error("unused")
        override suspend fun messages(channelId: String, beforeSeq: Long?, afterSeq: Long?, limit: Int): MessagePage = throw MessagingException(MessagingRefusal.Failed)
        override suspend fun edit(channelId: String, messageId: String, text: String, mentions: List<String>, version: String?, mutationId: String): PostedMessage = error("unused")
        override suspend fun delete(channelId: String, messageId: String, version: String?): PostedMessage = error("unused")
        override suspend fun read(channelId: String, seq: Long): ReadState = error("unused")
        override suspend fun unread(channelId: String, seq: Long?): ReadState = error("unused")
    }

    private class Run(refusals: Int) {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val backend = Backend(refusals)
        val posters = ArrayList<Pair<String, ByteArray>>()
        val uploads = MessagingFileUploads { path, bytes, headers ->
            synchronized(posters) { posters += path to bytes }
            assertEquals("image/jpeg", headers["Content-Type"])
            TransportResponse(200, emptyMap(), """{"file":{"digest":"sha256:aa","name":"clip.mp4","mime":"video/mp4","size":10,"kind":"video","video":{"width":1080,"height":1920}}}""".toByteArray())
        }
        val source = MessagingSource(backend, MutableSharedFlow<AgentEvent>(), scope, { "me" }).also { it.posterUploads = uploads }
        val feed = source.feed("c1", scope)
    }

    @Test
    fun theMissingPosterGoesUpAndTheMessageOnceMore() = runBlocking {
        val run = Run(refusals = 1)
        run.feed.send("look", emptyList(), listOf(run.video(), run.photo()))
        val view = withTimeout(10_000) { run.feed.view.first { it.pending.isEmpty() && it.messages.isNotEmpty() } }
        assertEquals(2, run.backend.sends)
        assertEquals(1, run.posters.size)
        assertTrue(run.posters[0].first, run.posters[0].first.endsWith("/uploads/sha256%3Aaa/poster"))
        // A plain frame of the recording's shape where the pick's own is no longer held: a JPEG.
        assertEquals(0xFF.toByte(), run.posters[0].second[0])
        assertEquals(0xD8.toByte(), run.posters[0].second[1])
        assertEquals("look", view.messages.single().text)
        run.scope.cancel()
    }

    @Test
    fun refusedAgainTheMessageStaysWithItsReason() = runBlocking {
        val run = Run(refusals = 5)
        run.feed.send("look", emptyList(), listOf(run.video()))
        val view = withTimeout(10_000) { run.feed.view.first { it.pending.any { p -> p.failed != null } } }
        // One poster, one more try, and no loop.
        assertEquals(2, run.backend.sends)
        assertEquals(1, run.posters.size)
        val kept = view.pending.single()
        assertEquals(MessagingRefusal.PosterRequired(listOf("sha256:aa")), kept.failed)
        assertEquals("look", kept.text)
        assertEquals(listOf("sha256:aa"), kept.attachments.map { it.digest })
        // Sent again by hand, it mends and tries once more.
        run.feed.retry(kept.id)
        withTimeout(10_000) { run.feed.view.first { run.backend.sends == 4 && it.pending.any { p -> p.failed != null } } }
        assertEquals(2, run.posters.size)
        run.scope.cancel()
    }

    private fun Run.video() = video
    private fun Run.photo() = photo
}
