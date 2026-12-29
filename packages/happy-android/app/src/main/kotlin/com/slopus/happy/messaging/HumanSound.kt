package com.slopus.happy.messaging

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.util.Log
import com.slopus.happy.R

/**
 * Which messages from people are heard while the app is open: one by
 * someone else or by an @happy agent, the reader's own included (never a
 * service message, which nobody wrote, nor a DM's call, which rings), in a channel or DM that tells the reader of it (every
 * message, or one that mentions them where only those are told; never a
 * muted one), that isn't the conversation on the screen, and that just
 * happened: the journal replays what was missed after every connect, and a
 * message older than [FRESH_MILLIS] is one of those. At most one in
 * [THROTTLE_MILLIS], so a burst is heard once.
 */
class HumanSoundWatch(private val clock: () -> Long = System::currentTimeMillis) {
    private var last: Long? = null

    @Synchronized
    fun heard(message: ChannelMessage, joined: JoinedChannel?, me: String?, onScreen: String?): Boolean {
        if (me == null || message.deleted || message.isService || message.writtenBy(me)) return false
        // A DM's call rings already; a channel's is heard as a message.
        if (message.isCall && joined?.channel?.isDm != false) return false
        val told = when (joined?.membership?.notify ?: return false) {
            NotifyLevel.All -> true
            // The reader's own @happy agent answering them tells them, as its push does.
            NotifyLevel.Mentions -> message.mentioning(me) || message.agent?.ownerUserId == me
            NotifyLevel.None -> false
        }
        if (!told || message.channelId == onScreen) return false
        val now = clock()
        if (now - message.createdAt > FRESH_MILLIS) return false
        if (last?.let { now - it < THROTTLE_MILLIS } == true) return false
        last = now
        return true
    }

    companion object {
        const val FRESH_MILLIS = 60_000L
        const val THROTTLE_MILLIS = 2_000L
    }
}

/**
 * The sound of a person's message: `res/raw/human.wav`, two soft notes (A5
 * then D6) rendered by `app/src/main/sounds/render_human.py` from the recipe
 * every platform shares, so it is the same file everywhere and nothing like
 * the agent's completion chime. Played as an instant message's notification
 * sound, and only in the normal ringer mode: silent and vibrate keep it
 * quiet. A missing or busy audio device never reaches whoever asked.
 */
class HumanSound(context: Context) {
    private val context = context.applicationContext
    private val audio = this.context.getSystemService(AudioManager::class.java)

    fun play() {
        if (audio?.ringerMode != AudioManager.RINGER_MODE_NORMAL) return
        try {
            val player = MediaPlayer.create(context, R.raw.human, attributes, audio.generateAudioSessionId()) ?: return
            player.setOnCompletionListener(MediaPlayer::release)
            player.setOnErrorListener { failed, _, _ -> failed.release(); true }
            player.start()
            Log.i(TAG, "human sound")
        } catch (error: Exception) {
            Log.w(TAG, "human sound failed", error)
        }
    }

    companion object {
        private const val TAG = "HumanSound"

        val attributes: AudioAttributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        /** The file, for the notification channel that plays it. */
        fun uri(context: Context): Uri = Uri.parse("android.resource://${context.packageName}/${R.raw.human}")
    }
}
