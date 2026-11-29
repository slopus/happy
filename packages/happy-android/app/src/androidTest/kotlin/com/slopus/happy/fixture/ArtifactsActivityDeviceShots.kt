package com.slopus.happy.fixture

import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.core.view.WindowCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.feed.FeedActor
import com.slopus.happy.feed.FeedItem
import com.slopus.happy.feed.FeedLatest
import com.slopus.happy.feed.FeedLibrary
import com.slopus.happy.feed.FeedLookups
import com.slopus.happy.feed.FeedRows
import com.slopus.happy.feed.FeedSubject
import com.slopus.happy.feed.FeedView
import com.slopus.happy.todos.TodoItem
import com.slopus.happy.todos.TodoListState
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.BarIconButton
import com.slopus.happy.ui.feed.FeedActions
import com.slopus.happy.ui.feed.FeedFollowingState
import com.slopus.happy.ui.feed.FeedScreen
import com.slopus.happy.ui.feed.FeedTab
import com.slopus.happy.ui.feed.FeedTags
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import com.slopus.happy.ui.todos.TodoActions
import com.slopus.happy.ui.todos.TodoListContent
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * A todo list open as an artifact (its editor under its title, the
 * artifact's menu at the bar's end), and Activity with its Team view: the
 * person's own feed, then other people's tasks with their own count. The
 * real editor and Feed screen over made-up rows (nothing is anyone's).
 * Shots go to the app's external files under
 * `artifacts-activity/<screen>-<theme>.png`. Run on an assigned emulator.
 */
@RunWith(AndroidJUnit4::class)
class ArtifactsActivityDeviceShots {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val dir = File(instrumentation.targetContext.getExternalFilesDir(null), "artifacts-activity").apply { mkdirs() }

    private val now = System.currentTimeMillis()
    private val hour = 3_600_000L

    private val groceries = TodoListState(
        status = TodoListState.Status.Ready,
        active = listOf(
            TodoItem("g1", "t1", "Oat milk", orderKey = "a"),
            TodoItem("g2", "t1", "Eggs", orderKey = "b"),
            TodoItem("g3", "t1", "Sourdough", orderKey = "c"),
        ),
        completed = listOf(TodoItem("g4", "t1", "Coffee beans", TodoItem.Status.Completed, completedAt = 1.0)),
    )
    private val noop = TodoActions({}, { _, _ -> }, { _, _ -> }, {}, { _, _, _ -> }, { _, _ -> }, {}, {}, {})

    private fun task(id: String, name: String, owner: String) = id to buildJsonObject {
        put("id", id)
        put("name", name)
        put("ownerUserId", owner)
        put("agent", buildJsonObject { put("id", "agent-$id") })
    }

    private val catalog = AgentCatalog(
        loaded = true,
        userId = "me",
        tasks = mapOf(
            task("t1", "Fix the login redirect", "me"),
            task("t2", "Migrate billing to v3", "u2"),
            task("t3", "Draft the Q1 hiring plan", "u3"),
        ),
    )

    private fun item(id: String, subject: FeedSubject, hoursAgo: Int, open: Boolean, view: FeedView, created: Boolean = false, updates: Int = 0, actors: List<FeedActor> = emptyList(), latest: FeedLatest? = null) =
        FeedItem(id, "1", "c$id", subject, created, updates, actors, actors.size, latest, firstAt = now - hoursAgo * hour, lastAt = now - hoursAgo * hour, seenAt = if (open) null else now, view = view)

    private val mine = listOf(
        item("9", FeedSubject.artifact("l1"), 1, open = true, view = FeedView.Main, updates = 2, actors = listOf(FeedActor(userId = "me")), latest = FeedLatest("todo.created", todoId = "g3")),
        item("8", FeedSubject("task", "t1"), 2, open = true, view = FeedView.Main, created = true, updates = 4, actors = listOf(FeedActor(agentId = "agent-t1"))),
        item("7", FeedSubject.artifact("d1"), 27, open = false, view = FeedView.Main, updates = 1, actors = listOf(FeedActor(userId = "me"))),
    )
    private val theirs = listOf(
        item("6", FeedSubject("task", "t2"), 1, open = true, view = FeedView.Team, created = true, updates = 3, actors = listOf(FeedActor(userId = "u2"))),
        item("5", FeedSubject("task", "t3"), 3, open = true, view = FeedView.Team, created = true, actors = listOf(FeedActor(userId = "u3"))),
    )
    private val found = FeedLookups.Found(
        artifacts = mapOf(
            "l1" to FeedLookups.Artifact("Groceries", "todo", 1, deleted = false),
            "d1" to FeedLookups.Artifact("Launch plan", "rich_document", 1, deleted = false),
        ),
        todos = mapOf(FeedLookups.todoKey("l1", "g3") to "Sourdough"),
    )

    private val main = FeedLibrary.State(available = true, items = mine, unread = 2, teamUnread = 2, loaded = true)
    private val team = main.copy(items = theirs, view = FeedView.Team)

    @Test fun light() = walk(dark = false)

    @Test fun dark() = walk(dark = true)

    private fun walk(dark: Boolean) {
        val theme = if (dark) "dark" else "light"
        rule.runOnUiThread {
            rule.activity.enableEdgeToEdge()
            WindowCompat.getInsetsController(rule.activity.window, rule.activity.window.decorView).isAppearanceLightStatusBars = !dark
        }
        var page by mutableStateOf("todo")
        rule.setContent {
            HappyTheme(if (dark) ThemePreference.Dark else ThemePreference.Light) {
                ProvideWindowLayout {
                    var state by remember { mutableStateOf(main) }
                    when (page) {
                        "todo" -> PlaceScaffold("Groceries", {}, tag = "todo.screen", actions = {
                            BarIconButton(Ionicon.EllipsisVertical, "More", {})
                        }) { TodoListContent(groceries, noop) }
                        else -> FeedScreen(
                            state, FeedRows.make(state.items, state::isUnread, catalog, found, "me"), catalog, FeedFollowingState(),
                            FeedActions(onBack = {}, onView = { state = if (it == FeedView.Team) team else main }),
                        )
                    }
                }
            }
        }
        capture("todo-list-artifact-$theme")
        page = "activity"
        capture("activity-main-$theme")
        rule.onNodeWithTag(FeedTags.tab(FeedTab.Team)).performClick()
        capture("activity-team-$theme")
    }

    private fun capture(name: String) {
        rule.waitForIdle()
        SystemClock.sleep(900)
        device.takeScreenshot(File(dir, "$name.png"))
    }
}
