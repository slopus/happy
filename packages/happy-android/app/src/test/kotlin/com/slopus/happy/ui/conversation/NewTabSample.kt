package com.slopus.happy.ui.conversation

import android.graphics.Insets
import android.view.View
import android.view.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import com.slopus.happy.agent.HomeCard
import com.slopus.happy.content.ContentKind
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.NewWork
import com.slopus.happy.conversation.WorkChoice
import com.slopus.happy.ui.connection.PersonMark
import com.slopus.happy.ui.layout.ProvideWindowLayout

/** The New Tab's pages (the list, the two pickers and new work) over sample places, channels and people, and what was opened from them. */
internal class NewTabSample(private val messaging: Boolean = true, private val cards: Boolean = false, private val privateTasks: Boolean = false) {
    val opened = mutableListOf<String>()
    var working by mutableStateOf<String?>(null)
    var notice by mutableStateOf<String?>(null)
    var choice by mutableStateOf(WorkChoice())
    private lateinit var view: View

    private fun place(tag: String, label: String, description: String, animation: NewTabAnimation, enabled: Boolean = true) =
        NewTabPlace(tag, label, description, animation, enabled) { opened += tag }

    private val places = listOf(
        place(NewTabTags.THREAD, "Thread", "Talk to an agent", NewTabAnimation.Thread),
        place(NewTabTags.CHANNEL, "Channel", "Post to your team", NewTabAnimation.Channel, messaging),
        place(NewTabTags.DM, "DM", "Message a person", NewTabAnimation.Dm, messaging),
        place(NewTabTags.make(ContentKind.Document), "Document", "Write a page together", NewTabAnimation.Document),
        place(NewTabTags.make(ContentKind.TodoList), "Todo list", "Tick things off together", NewTabAnimation.TodoList),
        place(NewTabTags.goTo("spaces"), "Spaces", "Build and open apps", NewTabAnimation.Spaces),
        place(NewTabTags.goTo("plugins"), "Plugins", "Add tools and skills", NewTabAnimation.Plugins),
        place(NewTabTags.goTo("automations"), "Automations", "Run on a schedule", NewTabAnimation.Automations),
        // Dimmed, where the connection has none.
        place(NewTabTags.goTo("widgets"), "Widgets", "Glance at live info", NewTabAnimation.Widgets, enabled = false),
        place(NewTabTags.goTo("artifacts"), "Artifacts", "Docs, pages and files", NewTabAnimation.Artifacts),
        place(NewTabTags.goTo("activity"), "Activity", "What your agents are doing", NewTabAnimation.Activity),
        place(NewTabTags.goTo("quests"), "Quests", "See every quest here", NewTabAnimation.Quests),
        place(NewTabTags.goTo("handbook"), "Handbook", "How work is done here", NewTabAnimation.Handbook),
        place(NewTabTags.goTo("memory"), "Memory", "What your team remembers", NewTabAnimation.Memory),
        place(NewTabTags.goTo("files"), "Files", "Your team’s vaults", NewTabAnimation.Files),
    )

    private val channels = listOf("general", "design", "launch", "random", "support").map { name ->
        NewTabItem("channel-$name", name, { opened += name }) { NewTabChannelMark(name == "launch") }
    }
    private val people = listOf("Anna", "Kirill", "Sofia", "Max", "Marina").map { name ->
        NewTabItem("person-$name", name, { opened += name }) { PersonMark("u-$name", null, NewTabSpec.rowMark) }
    }

    @Composable
    fun List() = Window { NewTabScreen(places, onBack = { opened += "back" }) }

    @Composable
    fun Channels() = Window {
        NewTabFinderScreen(
            "Channel",
            NewTabFinder("Find a channel or type a new name…", "New channel", { opened += "new" }, channels) { typed ->
                typed.takeIf { name -> channels.none { it.title == name } }?.let { NewTabItem("create-$it", "Create #$it", { opened += "create $it" }) { AddMark() } }
            },
            working, notice, { notice = null }, onBack = {},
        )
    }

    @Composable
    fun Dms() = Window {
        NewTabFinderScreen("DM", NewTabFinder("Find a person…", "New group DM", { opened += "group" }, people.take(2), people.drop(2)), working, notice, { notice = null }, onBack = {})
    }

    @Composable
    fun Thread() = Window {
        ConversationScreen(
            ConversationState(created = false, loaded = true, newWork = NewWork(choice, bots = false, privateTasks = privateTasks)),
            ConversationScreenActions(onChoiceChange = { choice = it }),
            homeCards = if (!cards) null else HomeCardsShown(
                listOf(
                    HomeCard("audit", "Audit the dependencies", "Find what is out of date", HomeCard.Icon.Emoji("🔍"), "Audit"),
                    HomeCard("triage", "Triage the inbox", "Sort what came in overnight", HomeCard.Icon.Emoji("📥"), "Triage"),
                ),
            ),
            opensKeyboard = true,
        )
    }

    @Composable
    private fun Window(content: @Composable () -> Unit) {
        view = LocalView.current
        ProvideWindowLayout(Modifier.fillMaxSize()) { content() }
    }

    /** The window's status and gesture bars, and a keyboard [keyboard] dp high (0: down). */
    fun insets(rule: ComposeContentTestRule, keyboard: Int = 0) {
        rule.runOnUiThread {
            val density = view.resources.displayMetrics.density
            fun px(dp: Int) = (dp * density).toInt()
            view.rootView.dispatchApplyWindowInsets(
                WindowInsets.Builder()
                    .setInsets(WindowInsets.Type.statusBars(), Insets.of(0, px(BAR), 0, 0))
                    .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, px(BAR)))
                    .setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, px(keyboard)))
                    .setVisible(WindowInsets.Type.ime(), keyboard > 0)
                    .build(),
            )
        }
        rule.waitForIdle()
    }

    companion object {
        const val BAR = 24
        /** Gboard's with its suggestion strip, over the gesture bar. */
        const val KEYBOARD = 300
        val rows = listOf(NewTabTags.THREAD, NewTabTags.CHANNEL, NewTabTags.DM, NewTabTags.make(ContentKind.Document), NewTabTags.make(ContentKind.TodoList)) +
            listOf("spaces", "plugins", "automations", "widgets", "artifacts", "activity", "quests", "handbook", "memory", "files").map(NewTabTags::goTo)
    }
}
