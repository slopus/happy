package com.slopus.happy.ui.start

import android.content.Context
import com.slopus.happy.R
import com.slopus.happy.connection.CloudList
import com.slopus.happy.connection.Landed
import com.slopus.happy.connection.OnboardingPlace
import com.slopus.happy.ui.components.StateCompositions
import com.slopus.happy.ui.components.avatar.AvatarPlaceholder
import com.slopus.happy.ui.components.avatar.AvatarPlaceholderImages
import com.slopus.happy.ui.connection.CloudServersSpec
import kotlin.math.ceil
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The bundled pictures of the screens before a server opens, read before
 * the move to one ([com.slopus.happy.AppGraph.stand]), so it is whole in its
 * first frame: each otherwise reads its own as it is composed, and it comes
 * a few frames after the words beside it.
 */
internal object LandingArt {
    /** Read ahead of the rows it is for: more than any phone shows at once. */
    private const val ROWS = 12
    private const val LIMIT_MILLIS = 500L

    /**
     * Your servers' placeholders where that is the place, and the computer
     * screen's scenes, there or one press on. A new install's first screen
     * waits for neither ([StartWarmup] reads the scenes beside it).
     */
    suspend fun read(context: Context, landed: Landed) {
        if (landed.place == OnboardingPlace.First) return
        withTimeoutOrNull(LIMIT_MILLIS) {
            withContext(Dispatchers.IO) {
                if (landed.place == OnboardingPlace.Servers) {
                    val pixels = ceil(CloudServersSpec.rowPicture.value * context.resources.displayMetrics.density).toInt()
                    val rows = landed.lists.answers.values.flatMap { (it as? CloudList.Read)?.home?.servers.orEmpty() }.filter { it.image == null }
                    for (server in rows.take(ROWS)) {
                        ensureActive()
                        AvatarPlaceholderImages.load(context, AvatarPlaceholder.index(server.name), pixels)
                    }
                }
                scenes(context)
            }
        }
    }

    /** The computer screen's TV, robot and sparkles, then the email's lock and the code's ticket, on this thread. */
    fun scenes(context: Context) {
        for (raw in listOf(R.raw.state_tv, R.raw.state_robot, R.raw.state_sparkles, R.raw.state_closed_lock, R.raw.state_tickets)) StateCompositions.get(context, raw)
    }
}
