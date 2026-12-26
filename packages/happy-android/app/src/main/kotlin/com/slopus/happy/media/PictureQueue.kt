package com.slopus.happy.media

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.launch
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.CoroutineContext

/**
 * The order pictures are read from a server in (iOS's `PictureQueue`): what
 * is on screen first, a few at a time. A list asks for every row's picture
 * at once; without an order the ones scrolled past compete with the ones
 * being looked at. One for a connection's avatars, icons, stickers, document
 * and chat pictures alike; what is kept on the phone never waits in it.
 *
 * Whoever reads says where its picture is with a [PicturePlace] in its
 * context (on screen where it says nothing). Places are asked again each
 * time one of the queue's comes free, and when one comes on screen, so a
 * row scrolled away falls behind and one scrolled back goes ahead.
 *
 * - At most [limit] reads at once, and of those at most [offscreenLimit]
 *   for pictures not on screen, so one that comes on screen starts at once.
 * - One read per key, shared by everyone waiting for it.
 * - A read nobody waits for any more isn't started. One under way goes on
 *   (it is nearly here, and kept once read) unless a picture on screen
 *   needs its place.
 *
 * Safe from any thread.
 */
class PictureQueue(
    private val limit: Int = LIMIT,
    private val offscreenLimit: Int = OFFSCREEN_LIMIT,
    /** Where the reads run: never the asker's own coroutine, which may leave. */
    context: CoroutineContext = Dispatchers.IO,
) {
    enum class Rank {
        /** On screen now. */
        Visible,
        /** Asked for by something not on screen: scrolled away, or not yet in. */
        Nearby,
        /** Nothing waits to draw it. */
        Background,
    }

    private class Job(val key: String, val order: Long, val fetch: suspend () -> Any?) {
        /** Where each of its waiters' pictures is. */
        val places = ArrayList<PicturePlace>()
        val result = CompletableDeferred<Result<Any?>>()
        /** Null until its turn. */
        var running: kotlinx.coroutines.Job? = null

        /** The best of its waiters' places; null once nobody waits. */
        val rank: Rank? get() = places.minOfOrNull { it.rank }
    }

    private val scope = CoroutineScope(SupervisorJob() + context)
    private val lock = Any()
    private val jobs = HashMap<String, Job>()
    private var asked = 0L
    private var closed = false

    /**
     * What [fetch] brings, in its turn; throws what it throws. Everyone who
     * asks for [key] meanwhile shares the one read, so a key names one kind
     * of answer.
     */
    suspend fun <T> read(key: String, fetch: suspend () -> T): T {
        val place = currentCoroutineContext()[PicturePlace] ?: PicturePlace(Rank.Visible)
        val job = synchronized(lock) {
            if (closed) throw IOException("The connection closed")
            jobs.getOrPut(key) { Job(key, asked++, fetch) }.also { it.places += place }
        }
        place.follow(this)
        pump()
        try {
            @Suppress("UNCHECKED_CAST")
            return job.result.await().getOrThrow() as T
        } finally {
            leave(job, place)
        }
    }

    private fun leave(job: Job, place: PicturePlace) {
        synchronized(lock) {
            job.places.remove(place)
            if (jobs[job.key] !== job || job.places.isNotEmpty()) return
            if (job.running == null) jobs.remove(job.key)
        }
        pump()
    }

    /** Starts what may start, by where everything is now. */
    internal fun pump() {
        val dropped = ArrayList<Job>()
        val started = ArrayList<Job>()
        synchronized(lock) {
            if (closed) return
            val waiting = ArrayList<Pair<Job, Rank>>()
            val abandoned = ArrayList<Job>()
            var running = 0
            var offscreen = 0
            for (job in jobs.values) {
                val rank = job.rank
                if (job.running == null) {
                    if (rank != null) waiting += job to rank
                } else {
                    running++
                    if (rank != Rank.Visible) offscreen++
                    if (rank == null) abandoned += job
                }
            }
            waiting.sortWith(compareBy({ it.second }, { it.first.order }))
            abandoned.sortBy { it.order }
            for ((job, rank) in waiting) {
                if (rank == Rank.Visible) {
                    if (running >= limit) {
                        // The one asked for last, which has likely the most left to read.
                        val gone = abandoned.removeLastOrNull() ?: break
                        jobs.remove(gone.key)
                        dropped += gone
                        running--
                        offscreen--
                    }
                } else {
                    if (running >= limit || offscreen >= offscreenLimit) break
                    offscreen++
                }
                running++
                job.running = scope.launch(start = CoroutineStart.LAZY) { run(job) }
                started += job
            }
        }
        dropped.forEach { it.running?.cancel() }
        started.forEach { it.running?.start() }
    }

    private suspend fun run(job: Job) {
        val result = try {
            Result.success(job.fetch())
        } catch (e: CancellationException) {
            // Its own, not its waiters': theirs would end without a word.
            Result.failure(IOException("The read was cancelled", e))
        } catch (e: Throwable) {
            Result.failure(e)
        }
        synchronized(lock) {
            // Dropped for another meanwhile, and maybe asked for again since.
            if (jobs[job.key] !== job) return
            jobs.remove(job.key)
        }
        job.result.complete(result)
        pump()
    }

    /** The connection closed: every read ends, and whoever waits hears so. */
    fun close() {
        val left = synchronized(lock) {
            closed = true
            jobs.values.toList().also { jobs.clear() }
        }
        scope.cancel()
        left.forEach { it.result.complete(Result.failure(IOException("The connection closed"))) }
    }

    companion object {
        const val LIMIT = 6
        const val OFFSCREEN_LIMIT = 2
        /**
         * Happy Cloud's reads share one HTTP/2 connection, where one more
         * costs no handshake: at 6 a full screen came in later than with no
         * queue at all (measured on iOS over a simulated network).
         */
        const val CLOUD_LIMIT = 16
        const val CLOUD_OFFSCREEN_LIMIT = 6

        /** The queue for a server's pictures, by how they are read. */
        fun reading(cloud: Boolean): PictureQueue = if (cloud) PictureQueue(CLOUD_LIMIT, CLOUD_OFFSCREEN_LIMIT) else PictureQueue()
    }
}

/**
 * Where a picture being read is drawn, carried in its reader's context
 * (`withContext(place) { … }`) and changed as it moves: not on screen until
 * said to be. In Compose, `rememberPicturePlace` and `Modifier.picturePlace`.
 */
open class PicturePlace(rank: PictureQueue.Rank = PictureQueue.Rank.Nearby) : AbstractCoroutineContextElement(PicturePlace) {
    companion object Key : CoroutineContext.Key<PicturePlace>

    @Volatile private var own = rank
    @Volatile private var queue: PictureQueue? = null

    open val rank: PictureQueue.Rank get() = own

    var visible: Boolean
        get() = own == PictureQueue.Rank.Visible
        set(value) {
            if (value == visible) return
            own = if (value) PictureQueue.Rank.Visible else PictureQueue.Rank.Nearby
            if (value) queue?.pump()
        }

    /** Tells [queue] when this comes on screen. */
    internal fun follow(queue: PictureQueue) {
        this.queue = queue
    }
}

/**
 * The places of everyone waiting for one file that something else reads for
 * them, a piece at a time (`KeptMedia`'s downloads): the best of theirs, and
 * [PictureQueue.Rank.Background] while nobody waits.
 */
internal class PicturePlaces : PicturePlace(PictureQueue.Rank.Background) {
    private val waiting = CopyOnWriteArrayList<PicturePlace>()

    /** A person asked for the file itself: first, wherever it is drawn. */
    @Volatile var requested = false

    override val rank: PictureQueue.Rank
        get() = if (requested) PictureQueue.Rank.Visible else waiting.minOfOrNull { it.rank } ?: PictureQueue.Rank.Background

    /** [block], with the caller's own place among those waiting. */
    suspend fun <T> waiting(queue: PictureQueue, block: suspend () -> T): T {
        val place = currentCoroutineContext()[PicturePlace] ?: PicturePlace(PictureQueue.Rank.Visible)
        waiting += place
        place.follow(queue)
        queue.pump()
        try {
            return block()
        } finally {
            waiting -= place
        }
    }
}
