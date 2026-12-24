package com.slopus.happy.stickers

import android.content.Context
import android.content.SharedPreferences
import com.slopus.happy.data.DiskThread
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * How tall the window's keyboard last came to rest over the navigation bar,
 * in dp, on each shape of window: its size (so each orientation, each side
 * of a foldable, each split and each display size has its own) and whether
 * the hinge is half open. The composer's panel is as tall, so nothing moves
 * as the two swap. Kept on this phone, read once off the main thread.
 *
 * The last one, not the tallest: [com.slopus.happy.ui.conversation.KeyboardLift.reserve]
 * is that, for what must stay clear of any keyboard.
 */
class KeyboardHeights internal constructor(
    private val prefs: () -> SharedPreferences?,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
) {
    data class Shape(val width: Int, val height: Int, val bent: Boolean = false) {
        val key: String get() = "${width}x$height" + if (bent) "-bent" else ""
    }

    private val known = MutableStateFlow<Map<String, Float>>(emptyMap())
    private val read = CompletableDeferred<Unit>()
    private var asked = false

    fun load() {
        synchronized(this) {
            if (asked) return
            asked = true
        }
        scope.launch {
            try {
                DiskThread.check()
                val kept = prefs()?.all.orEmpty().mapNotNull { (key, value) -> (value as? Float)?.takeIf { it.isFinite() && it >= LEAST }?.let { key to it } }.toMap()
                // What was seen meanwhile is newer.
                known.update { kept + it }
            } finally {
                read.complete(Unit)
            }
        }
    }

    /** The last height on [shape], once what was kept is read; null where none was seen. */
    suspend fun height(shape: Shape): Float? {
        load()
        read.await()
        return known.value[shape.key]
    }

    /** The keyboard rests [height] high on [shape]. Neither the bar over a hardware keyboard nor a floating keyboard's nothing is one to match. */
    fun learn(shape: Shape, height: Float) {
        if (height < LEAST || height > shape.height * MOST || known.value[shape.key] == height) return
        known.update { it + (shape.key to height) }
        scope.launch { prefs()?.edit()?.putFloat(shape.key, height)?.apply() }
    }

    companion object {
        /** Under any keyboard, a phone's on its side too, and over a hardware one's bar. */
        const val LEAST = 120f
        /** More of a window than any keyboard takes: insets of the shape it had before it turned. */
        const val MOST = 0.85f
        const val PREFS_NAME = "keyboard-heights"

        @Volatile private var instance: KeyboardHeights? = null

        fun get(context: Context): KeyboardHeights = instance ?: synchronized(this) {
            val app = context.applicationContext ?: context
            instance ?: KeyboardHeights({ app.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE) }).also { instance = it }
        }
    }
}
