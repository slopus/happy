package com.slopus.happy.ui.conversation

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import com.slopus.happy.agent.HomeCard
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.NewWork
import com.slopus.happy.conversation.WorkChoice
import com.slopus.happy.messaging.ChannelNames
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.backdrop
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.connection.PersonMark
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.page
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.serialization.Serializable

/**
 * Debug builds only: the New Tab's list, its two pickers and the new-thread
 * page, over in-memory channels and people, pushed from a stand-in home.
 * What is picked opens as a stand-in page in the list's place, so Back from
 * there is home. `adb shell am start -n
 * com.slopus.happy.dev/com.slopus.happy.ui.conversation.NewTabFixturesActivity`
 * (`--es newTab.page list|thread|channel|dm` opens that page over home at once;
 * `--ez newTab.private true` and `--ez newTab.cards true` give the thread
 * its Shared | Private pill and home cards).
 */
class NewTabFixturesActivity : ComponentActivity() {
    @Serializable private data object FixtureHome
    @Serializable private data class FixturePage(val name: String)
    @Serializable private data class FixtureDestination(val title: String)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val first = intent.getStringExtra("newTab.page")
        setContent {
            HappyTheme {
                ProvideWindowLayout {
                    val nav = rememberNavController()
                    RetainedNavHost(nav, if (first == null) FixtureHome else FixturePage(first), rememberNavMotion(), modifier = Modifier.backdrop(nav)) {
                        page<FixtureHome> {
                            Screen(header = { StackHeader("Acme", onBack = ::finish) }) {
                                TextButton(onClick = { nav.navigate(FixturePage("list")) }, Modifier.padding(24.dp).testTag("fixture.newTab")) { Text("New Tab") }
                            }
                        }
                        page<FixturePage> { entry ->
                            when (entry.toRoute<FixturePage>().name) {
                                "thread" -> Thread(nav)
                                "channel" -> Channels(nav)
                                "dm" -> Dms(nav)
                                else -> List(nav)
                            }
                        }
                        page<FixtureDestination> { entry ->
                            val title = entry.toRoute<FixtureDestination>().title
                            Screen(header = { StackHeader(title, onBack = { back(nav) }) }) {
                                Column(Modifier.padding(24.dp)) { Text("Opened in the New Tab's place: $title", color = HappyTheme.colors.text) }
                            }
                        }
                    }
                }
            }
        }
    }

    private fun back(nav: NavHostController) { if (!nav.popBackStack()) finish() }

    private fun open(nav: NavHostController, title: String) = nav.navigate(FixtureDestination(title)) { popUpTo<FixtureHome>() }

    @Composable
    private fun List(nav: NavHostController) {
        fun next(tag: String, label: String, description: String, animation: NewTabAnimation, page: String) =
            NewTabPlace(tag, label, description, animation, true) { nav.navigate(FixturePage(page)) }
        fun goTo(label: String, description: String, animation: NewTabAnimation) =
            NewTabPlace(NewTabTags.goTo(label.lowercase()), label, description, animation, true) { open(nav, label) }
        NewTabScreen(
            listOf(
                next(NewTabTags.THREAD, "Thread", "Talk to an agent", NewTabAnimation.Thread, "thread"),
                next(NewTabTags.CHANNEL, "Channel", "Post to your team", NewTabAnimation.Channel, "channel"),
                next(NewTabTags.DM, "DM", "Message a person", NewTabAnimation.Dm, "dm"),
                goTo("Spaces", "Build and open apps", NewTabAnimation.Spaces),
                goTo("Plugins", "Add tools and skills", NewTabAnimation.Plugins),
                goTo("Automations", "Run on a schedule", NewTabAnimation.Automations),
                goTo("Widgets", "Glance at live info", NewTabAnimation.Widgets),
                goTo("Artifacts", "Docs, pages and files", NewTabAnimation.Artifacts),
                goTo("Activity", "What your agents are doing", NewTabAnimation.Activity),
                goTo("Quests", "See every quest here", NewTabAnimation.Quests),
                goTo("Handbook", "How work is done here", NewTabAnimation.Handbook),
                goTo("Memory", "What your team remembers", NewTabAnimation.Memory),
                goTo("Files", "Your team’s vaults", NewTabAnimation.Files),
            ),
            onBack = { back(nav) },
        )
    }

    @Composable
    private fun Channels(nav: NavHostController) {
        val names = listOf("general", "design", "launch", "random")
        val channels = names.map { name -> NewTabItem("channel-$name", name, { open(nav, "#$name") }) { NewTabChannelMark(name == "launch") } }
        val finder = NewTabFinder("Find a channel or type a new name…", "New channel", { open(nav, "Create channel") }, channels) { typed ->
            ChannelNames.normalize(typed.removePrefix("#")).takeIf { ChannelNames.valid(it) && it !in names }
                ?.let { name -> NewTabItem("create-$name", "Create #$name", { open(nav, "#$name") }) { AddMark() } }
        }
        NewTabFinderScreen("Channel", finder, working = null, notice = null, onNoticeClosed = {}, onBack = { back(nav) })
    }

    @Composable
    private fun Dms(nav: NavHostController) {
        val people = listOf("Anna", "Kirill", "Sofia", "Max").map { name -> NewTabItem("person-$name", name, { open(nav, name) }) { PersonMark("u-$name", null, NewTabSpec.rowMark) } }
        val finder = NewTabFinder("Find a person…", "New group DM", { open(nav, "New message") }, people.take(2), people.drop(2))
        NewTabFinderScreen("DM", finder, working = null, notice = null, onNoticeClosed = {}, onBack = { back(nav) })
    }

    @Composable
    private fun Thread(nav: NavHostController) {
        var choice by remember { mutableStateOf(WorkChoice()) }
        val cards = remember {
            if (!intent.getBooleanExtra("newTab.cards", false)) null else HomeCardsShown(
                listOf(
                    HomeCard("audit", "Audit the dependencies", "Find what is out of date and what it would take", HomeCard.Icon.Emoji("🔍"), "Audit"),
                    HomeCard("triage", "Triage the inbox", "Sort what came in overnight", HomeCard.Icon.Emoji("📥"), "Triage"),
                ),
            )
        }
        ConversationScreen(
            ConversationState(created = false, loaded = true, newWork = NewWork(choice, bots = false, privateTasks = intent.getBooleanExtra("newTab.private", false))),
            remember { ConversationScreenActions(onBack = { back(nav) }, onSend = { _, _ -> open(nav, "Thread"); true }, onChoiceChange = { choice = it }) },
            homeCards = cards,
            opensKeyboard = true,
        )
    }
}
