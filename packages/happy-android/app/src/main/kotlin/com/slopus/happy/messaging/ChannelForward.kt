package com.slopus.happy.messaging

import com.slopus.happy.agent.AgentClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll

/**
 * One message ([messageId] of [fromChannelId]) on its way to other chats:
 * each chat gets the comment, if there is one, as an ordinary message, then
 * the message forwarded, on its own and whatever becomes of the others. The
 * ids each chat's two posts go under are kept for as long as this is, so
 * sending again to a chat that failed posts nothing twice, and one that has
 * the message is not sent it again.
 */
class ChannelForward internal constructor(private val source: MessagingSource, val fromChannelId: String, val messageId: String) {
    private class Way {
        val id = AgentClient.newId()
        val mutationId = AgentClient.newId()
        /** Each comment this chat was sent, by its words, with the ids it goes under. */
        val comments = HashMap<String, Pair<String, String>>()
        @Volatile var commented = false
        @Volatile var done = false
    }

    private val ways = HashMap<String, Way>()

    /** Forwards to [targets] with [comment] before it; the chats it didn't reach, in their order, and why. */
    suspend fun send(targets: List<String>, comment: String): Map<String, MessagingRefusal> {
        val words = comment.trim()
        val going = targets.distinct().map { it to synchronized(ways) { ways.getOrPut(it) { Way() } } }.filter { !it.second.done }
        // On the connection's scope: leaving the page stops nothing half way.
        val refusals = going.map { (target, way) -> source.scope.async { target to deliver(target, way, words) } }.awaitAll()
        return refusals.mapNotNull { (target, refusal) -> refusal?.let { target to it } }.toMap(LinkedHashMap())
    }

    private suspend fun deliver(target: String, way: Way, comment: String): MessagingRefusal? = try {
        if (comment.isNotEmpty() && !way.commented) {
            val (id, mutationId) = synchronized(way) { way.comments.getOrPut(comment) { AgentClient.newId() to AgentClient.newId() } }
            source.sent(source.backend.send(target, id, comment, emptyList(), mutationId).message)
            way.commented = true
        }
        source.sent(source.backend.forward(target, way.id, fromChannelId, messageId, way.mutationId).message)
        way.done = true
        null
    } catch (e: CancellationException) {
        throw e
    } catch (e: MessagingException) {
        e.refusal
    }
}
