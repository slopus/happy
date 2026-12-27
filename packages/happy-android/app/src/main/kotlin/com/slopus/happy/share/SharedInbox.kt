package com.slopus.happy.share

import android.content.Context
import android.content.Intent
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.attachments.StagingProblem
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/** One share on its way to a chat: being copied, then held until a chat is chosen or it is given up. */
internal class IncomingShare(val id: String, val target: String?, val hasFiles: Boolean, val directory: File, val content: Deferred<SharedContent>) {
    /** Its words are on their way to a chat, or there: no other chat gets them. */
    internal val placing = AtomicBoolean()
}

/** What came of putting a share's words into a chat ([SharedInbox.place]). */
internal enum class Placed {
    Landed,

    /** The chat didn't have them: it is gone, or nothing could be written. */
    Refused,

    /** Writing them threw. */
    Failed,

    /** The share isn't this page's to place: another tap has it, or it is no longer waiting. */
    Elsewhere,
}

/**
 * The files shared, for the composer of the one agent's or Happy CLI session's page on the stack it was opened with
 * ([entryId]), and what is to be said once it has them. The words went to the chat's draft already
 * ([com.slopus.happy.agent.AgentSession.sharedWords], [com.slopus.happy.sync.SessionComposer]).
 */
internal class SharedForChat(val entryId: String, val files: List<AttachmentPreview>, val report: ShareReport)

/** What didn't go into the message, to be said once: each of [problems], the files its chat never takes, and how many were past its [limit]. */
internal data class ShareReport(
    val problems: List<StagingProblem>,
    val leftOut: Int,
    val limit: Int,
    val notTaken: List<NotTaken> = emptyList(),
    /** The largest file this chat takes, where that isn't messaging's own. */
    val fileLimit: Long? = null,
) {
    val isEmpty: Boolean get() = problems.isEmpty() && notTaken.isEmpty() && leftOut <= 0
}

/** A file a Happy CLI session doesn't take, for what the session [takes]. */
internal data class NotTaken(val name: String, val takes: Takes) {
    enum class Takes { Words, Pictures, SomeFiles }
}

/**
 * What other apps share with Happy, waiting for the screens to take it, as
 * [com.slopus.happy.ui.connect.DeepLinks] holds links. The copying starts
 * here at once, in no screen's scope, since the sharing app's grant may go
 * with it; signing in, home's loading and the picker all wait on the copy.
 * One share at a time: a newer one takes the place of one still unchosen.
 */
internal object SharedInbox {
    private const val DIRECTORY = "shares"
    private const val KEPT_MILLIS = 2 * 24 * 60 * 60 * 1000L

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val inbox = MutableStateFlow<IncomingShare?>(null)
    val pending: StateFlow<IncomingShare?> = inbox.asStateFlow()

    /** For the composer it was chosen for, until that takes it. */
    val forChat = MutableStateFlow<SharedForChat?>(null)

    val report = MutableStateFlow<ShareReport?>(null)

    /** The page a share opened: Back from it goes to the app it came from, until Happy is left. */
    val returning = MutableStateFlow<String?>(null)

    /** Takes [intent] if it is a share, once: MainActivity gives it only the intent it was started with and each new one. */
    fun offer(context: Context, intent: Intent?): Boolean {
        val request = ShareIntents.parse(intent) ?: return false
        begin(context, UUID.randomUUID().toString(), request.target, request.uris.isNotEmpty()) { directory ->
            val content = SharedReader(context.applicationContext.contentResolver, directory, SharedAddresses.of(context)).read(request)
            if (!content.isEmpty) runCatching { KeptShare.write(directory, content) }
            content
        }
        return true
    }

    /** The share [id] that was still waiting when the process died, from its own copy; the sharing app isn't asked again. */
    fun restore(context: Context, id: String) {
        if (inbox.value != null || !ID.matches(id)) return
        val directory = File(File(context.cacheDir, DIRECTORY), id)
        begin(context, id, target = null, hasFiles = true) { KeptShare.read(directory)?.content(directory) ?: SharedContent() }
    }

    private fun begin(context: Context, id: String, target: String?, hasFiles: Boolean, read: suspend (File) -> SharedContent) {
        val root = File(context.cacheDir, DIRECTORY)
        val directory = File(root, id)
        val content = scope.async {
            sweep(root, id)
            read(directory)
        }
        report.value = null
        returning.value = null
        val previous = inbox.value
        inbox.value = IncomingShare(id, target, hasFiles, directory, content)
        previous?.let(::drop)
    }

    /** As the app starts: what an earlier share left, by the same rule as when a new one comes. Off the main thread. */
    fun sweep(context: Context) = sweep(File(context.cacheDir, DIRECTORY), inbox.value?.id)

    /** The account was signed out of: nothing shared is kept but a share still waiting for its chat. */
    fun wipe(context: Context) {
        File(context.cacheDir, DIRECTORY).listFiles()?.forEach { if (it.name != inbox.value?.id) it.deleteRecursively() }
    }

    /** Copies nobody will send any more: a chosen share's files stay until their message has gone. */
    private fun sweep(root: File, except: String?) {
        root.listFiles()?.forEach { if (it.name != except && System.currentTimeMillis() - it.lastModified() > KEPT_MILLIS) it.deleteRecursively() }
    }

    /** Given up: nothing of it is kept. */
    fun giveUp(share: IncomingShare) {
        if (inbox.compareAndSet(share, null)) drop(share)
    }

    /**
     * Puts [share]'s words where [write] says, whose answer is whether they
     * are stored there. The share and its kept copy stay until they are, to be
     * tried again; one that lands is [taken] by the page then, or here when
     * the page left meanwhile, since that never stops a write under way. One
     * at a time, and never again once landed.
     */
    suspend fun place(share: IncomingShare, write: suspend () -> Boolean): Placed {
        if (inbox.value !== share || !share.placing.compareAndSet(false, true)) return Placed.Elsewhere
        val writing = scope.async {
            var landed = false
            try {
                landed = write()
                if (landed) Placed.Landed else Placed.Refused
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                Placed.Failed
            } finally {
                if (!landed) share.placing.set(false)
            }
        }
        try {
            return writing.await()
        } catch (e: CancellationException) {
            // Whether the page left or the chat's connection did.
            currentCoroutineContext().ensureActive()
            return Placed.Refused
        } finally {
            if (!currentCoroutineContext().isActive) scope.launch { if (writing.await() == Placed.Landed) taken(share) }
        }
    }

    /** Gone into a chat, which has its files now. False when it was no longer the one waiting. */
    fun taken(share: IncomingShare): Boolean {
        if (!inbox.compareAndSet(share, null)) return false
        // Its words go to the chat's draft, on disk; only the files are still needed here.
        scope.async { KeptShare.forget(share.directory) }
        return true
    }

    fun say(what: ShareReport) {
        if (!what.isEmpty) report.value = what
    }

    private fun drop(share: IncomingShare) {
        // A read that is under way ends first, so it leaves nothing behind.
        share.content.invokeOnCompletion { scope.async { share.directory.deleteRecursively() } }
        share.content.cancel()
    }

    private val ID = Regex("[0-9a-f-]{36}")
}
