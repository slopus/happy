package com.slopus.happy.ui.content

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.content.ContentKind
import com.slopus.happy.content.ContentTask
import com.slopus.happy.todos.TodoItem
import com.slopus.happy.todos.TodoListState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.GlassBarTags
import com.slopus.happy.ui.messaging.ChannelTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.todos.TodoActions
import com.slopus.happy.ui.todos.TodoListContent
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A server's own todo list on the channels' wallpaper: what scrolls and what stays. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TodoWallpaperTest {
    @get:Rule val rule = createComposeRule()

    // Rows are planned at once: a real worker races the test's own frames.
    private val actions = TodoActions({}, { _, _ -> }, { _, _ -> }, {}, { _, _, _ -> }, { _, _ -> }, {}, {}, {})
    private fun todo(id: Int, text: String, done: Boolean = false) =
        TodoItem("t$id", "l", text, if (done) TodoItem.Status.Completed else TodoItem.Status.Active, orderKey = "%02d5".format(id), authorUserId = if (id % 3 == 0) "u2" else null)
    private val full = TodoListState(
        status = TodoListState.Status.Ready,
        active = listOf("Book the venue", "Send the invitations", "# Food", "Oat milk", "Bread and butter", "# Travel", "Trains for the team", "Find a hotel near the station, with breakfast").mapIndexed(::todo),
        completed = listOf(todo(20, "Pick a date", true), todo(21, "Ask who is coming", true)),
        names = mapOf("u2" to "Ada Lovelace"),
    )

    @Composable
    private fun Page(state: TodoListState, reads: Boolean) {
        val content = ContentTask(ContentKind.TodoList, "l", "task-l", "Offsite", writes = !reads)
        PlaceScaffold("Offsite", {}, ContentTags.SCREEN, wallpaper = true, heading = {
            ContentHeading(content, naming = false, subtitle = if (reads) "View only" else null, room = com.slopus.happy.ui.viewers.ViewersRoom(), onNamed = {}, onPicture = {}, onTitle = {})
        }) { TodoListContent(state, actions, readOnly = reads, rings = !reads, underBar = true, compute = Dispatchers.Unconfined) }
    }

    private fun show(state: TodoListState = full, reads: Boolean = false, dark: Boolean = false) {
        rule.setHappyContent(dark) { Page(state, reads) }
        wait(if (state.active.isEmpty()) "todo.rows" else "todo.row.t1")
    }

    private fun wait(tag: String) = rule.waitUntil(10_000) { rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }

    @Test fun theWallpaperStaysWhileTheListScrollsUnderTheBar() {
        show(full.copy(active = full.active + (30..60).map { todo(it, "Todo $it") }))
        val bar = rule.node(GlassBarTags.BAR).bounds
        val wallpaper = rule.node(ChannelTags.WALLPAPER).bounds
        assertEquals("under the bar too", 0f, wallpaper.top.value, 0.5f)
        assertEquals(rule.onRoot().bounds, wallpaper)
        assertTrue("the first row begins under the bar's foot", rule.node("todo.row.add").bounds.top >= bar.bottom)
        rule.node("todo.rows").performTouchInput { swipeUp() }
        rule.waitForIdle()
        assertEquals(wallpaper, rule.node(ChannelTags.WALLPAPER).bounds)
    }
}
