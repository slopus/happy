package com.slopus.happy.stickers

import android.content.Context
import android.content.SharedPreferences
import android.graphics.Paint
import androidx.compose.runtime.Immutable
import com.slopus.happy.data.DiskThread
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** The panel's two tabs. */
enum class PanelTab { Emoji, Stickers }

/** One of Unicode's groups, in its order. */
@Immutable
data class EmojiCategory(val id: String, val emoji: List<String>)

@Immutable
data class EmojiKeyboardState(
    /** Null until read. */
    val categories: List<EmojiCategory>? = null,
    val recent: List<String> = emptyList(),
    /** Null until what was kept is read, a moment after a chat opens: the panel draws neither tab till then. */
    val tab: PanelTab? = null,
)

/**
 * The composer's emoji, the same in every chat: the groups of
 * `assets/emoji/emoji.txt` this phone's font can draw, the ones used last and
 * the panel's tab (Stickers until one is chosen), both kept on this phone.
 * Read off the main thread, once: those as the first chat opens
 * ([loadKept]), the groups when the first panel asks ([load]).
 */
class EmojiKeyboard internal constructor(
    private val lines: () -> List<String>,
    private val prefs: () -> SharedPreferences?,
    private val draws: (String) -> Boolean,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
) {
    private val stateFlow = MutableStateFlow(EmojiKeyboardState())
    val state: StateFlow<EmojiKeyboardState> = stateFlow.asStateFlow()
    private var askedKept = false
    private var asked = false

    fun loadKept() {
        synchronized(this) {
            if (askedKept) return
            askedKept = true
        }
        scope.launch {
            DiskThread.check()
            val kept = prefs()
            val recent = kept?.getString(RECENT, null)?.split(' ')?.filter { it.isNotEmpty() }.orEmpty()
            val tab = PanelTab.entries.firstOrNull { it.name == kept?.getString(TAB, null) } ?: PanelTab.Stickers
            // One chosen, or used, meanwhile is newer.
            stateFlow.update { it.copy(recent = (it.recent + recent).distinct().take(MAX_RECENT), tab = it.tab ?: tab) }
        }
    }

    fun load() {
        loadKept()
        synchronized(this) {
            if (asked) return
            asked = true
        }
        scope.launch {
            val categories = parse(lines(), draws)
            stateFlow.update { it.copy(categories = categories) }
        }
    }

    fun used(emoji: String) {
        val recent = stateFlow.updateAndReturn { it.copy(recent = (listOf(emoji) + (it.recent - emoji)).take(MAX_RECENT)) }.recent
        save { putString(RECENT, recent.joinToString(" ")) }
    }

    fun choose(tab: PanelTab) {
        stateFlow.update { it.copy(tab = tab) }
        save { putString(TAB, tab.name) }
    }

    private fun save(change: SharedPreferences.Editor.() -> Unit) {
        scope.launch { prefs()?.edit()?.apply(change)?.apply() }
    }

    private inline fun MutableStateFlow<EmojiKeyboardState>.updateAndReturn(change: (EmojiKeyboardState) -> EmojiKeyboardState): EmojiKeyboardState {
        while (true) {
            val before = value
            val next = change(before)
            if (compareAndSet(before, next)) return next
        }
    }

    companion object {
        const val MAX_RECENT = 32
        const val PREFS_NAME = "emoji"
        private const val ASSET = "emoji/emoji.txt"
        private const val RECENT = "recent"
        private const val TAB = "tab"

        @Volatile private var instance: EmojiKeyboard? = null

        fun get(context: Context): EmojiKeyboard = instance ?: synchronized(this) {
            instance ?: run {
                val app = context.applicationContext ?: context
                val paint = Paint()
                EmojiKeyboard(
                    lines = { app.assets.open(ASSET).bufferedReader().use { it.readLines() } },
                    prefs = { app.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE) },
                    draws = paint::hasGlyph,
                )
            }.also { instance = it }
        }

        /** Each line is a group's name, then its emoji. */
        internal fun parse(lines: List<String>, draws: (String) -> Boolean): List<EmojiCategory> = lines.mapNotNull { line ->
            val words = line.split(' ').filter { it.isNotEmpty() }
            val emoji = words.drop(1).filter(draws)
            if (emoji.isEmpty()) null else EmojiCategory(words[0], emoji)
        }

        /** [text] with what stands before [at] taken out by one backspace: a whole emoji, a whole mention, or one character. */
        fun erase(text: String, start: Int, end: Int, mentions: List<IntRange>): Pair<Int, Int>? {
            if (start != end) return start to end
            if (start <= 0) return null
            mentions.firstOrNull { it.last + 1 == start }?.let { return it.first to start }
            val pieces = java.text.BreakIterator.getCharacterInstance()
            pieces.setText(text)
            return pieces.preceding(start).coerceAtLeast(0) to start
        }
    }
}
