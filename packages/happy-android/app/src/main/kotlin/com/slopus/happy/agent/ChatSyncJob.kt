package com.slopus.happy.agent

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import com.slopus.happy.HappyApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The open agent connection's chats kept current while the app is in the
 * background ([ChatSync]): the system runs this about every [PERIOD_MS]
 * when there is a network and the battery isn't low, and the phone reads
 * only the chats that changed. Nothing is sent. With the app in front its
 * own passes do it, so this one does nothing.
 */
class ChatSyncJob : JobService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var running: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        running = scope.launch {
            try {
                val graph = (application as HappyApplication).graphReady.await()
                if (graph.isForeground.value) return@launch
                val id = graph.openAgentId.value ?: return@launch
                val session = graph.agentSessions.session(id) ?: return@launch
                withTimeoutOrNull(RUN_LIMIT_MS) { session.chatSync.run() }
            } catch (_: Exception) {
                // Tried again at the next period.
            } finally {
                jobFinished(params, false)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        running?.cancel()
        return true
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val JOB_ID = 0x5c4a7
        const val PERIOD_MS = 30 * 60_000L
        private const val FLEX_MS = 10 * 60_000L
        /** Under the system's ten minutes for a job. */
        private const val RUN_LIMIT_MS = 8 * 60_000L

        /** Asks the system for the periodic job unless it already has it, so its timing isn't reset on every start. */
        fun schedule(context: Context) {
            val jobs = context.getSystemService(JobScheduler::class.java) ?: return
            if (jobs.getPendingJob(JOB_ID) != null) return
            val job = JobInfo.Builder(JOB_ID, ComponentName(context, ChatSyncJob::class.java))
                .setPeriodic(PERIOD_MS, FLEX_MS)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setRequiresBatteryNotLow(true)
                .setPersisted(true)
                .build()
            try { jobs.schedule(job) } catch (_: Exception) { /* Asked again on the next start. */ }
        }
    }
}
