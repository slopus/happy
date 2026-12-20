package com.slopus.happy.ui.conversation

import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.config.NewTabStart
import com.slopus.happy.config.NewTabStartSetting
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.NewWork
import com.slopus.happy.conversation.WorkChoice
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
 * Debug builds only: the New Tab page (the real [ConversationScreen] as new
 * work, with [NewTabCards] and [NewTabTargetRow]) over in-memory channels,
 * DMs, people and a bot, pushed from a stand-in home; whatever it leads to
 * replaces it on the stack, as [rememberNewTab] does, so Back from there is
 * home. The destinations are stand-in pages saying where the tab went and
 * what it sent. Thread, Channel or DM is the phone's real
 * [NewTabStartSetting]. `adb shell am start -n
 * com.slopus.happy.dev/com.slopus.happy.ui.conversation.NewTabFixturesActivity`
 * (`--es newTab.start Thread|Channel|Dm` sets the saved pick first;
 * `--ez newTab.open true` opens the New Tab over home at once).
 */
class NewTabFixturesActivity : ComponentActivity() {
    @Serializable private data object FixtureHome
    @Serializable private data object FixtureNewTab
    @Serializable private data class FixtureDestination(val title: String, val sent: String? = null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val setting = NewTabStartSetting(getSharedPreferences(NewTabStartSetting.PREFS_NAME, Context.MODE_PRIVATE))
        intent.getStringExtra("newTab.start")?.let { saved -> NewTabStart.entries.firstOrNull { it.name == saved }?.let(setting::set) }
        val open = intent.getBooleanExtra("newTab.open", false)
        val privateTasks = intent.getBooleanExtra("newTab.private", false)
        val homeCards = intent.getBooleanExtra("newTab.cards", false)
        setContent {
            HappyTheme {
                ProvideWindowLayout {
                    val nav = rememberNavController()
                    RetainedNavHost(nav, FixtureHome, rememberNavMotion(), modifier = Modifier.backdrop(nav)) {
                        page<FixtureHome> {
                            var opened by rememberSaveable { mutableStateOf(false) }
                            if (open && !opened) {
                                opened = true
                                nav.navigate(FixtureNewTab)
                            }
                            Screen(header = { StackHeader("Acme", onBack = ::finish) }) {
                                Column(Modifier.padding(24.dp)) {
                                    Text("Home (fixture)", color = HappyTheme.colors.text)
                                    androidx.compose.material3.TextButton(onClick = { nav.navigate(FixtureNewTab) }, Modifier.testTag("fixture.newTab")) {
                                        Text("New Tab")
                                    }
                                }
                            }
                        }
                        page<FixtureNewTab> { entry -> NewTabPage(nav, entry, setting, privateTasks, homeCards) }
                        page<FixtureDestination> { entry ->
                            val route = entry.toRoute<FixtureDestination>()
                            Screen(header = { StackHeader(route.title, onBack = { nav.popBackStack() }) }) {
                                Column(Modifier.fillMaxWidth().padding(24.dp)) {
                                    Text("Opened in the New Tab's place: ${route.title}", color = HappyTheme.colors.text)
                                    route.sent?.let { Text("Sent: $it", color = HappyTheme.colors.textSecondary) }
                                    Text("Back goes home, not to the New Tab.", color = HappyTheme.colors.textSecondary)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    @Composable
    private fun NewTabPage(nav: NavHostController, entry: NavBackStackEntry, setting: NewTabStartSetting, privateTasks: Boolean, homeCards: Boolean) {
        val start by setting.start.collectAsState()
        var channel by rememberSaveable(stateSaver = NewTabTarget.saver) { mutableStateOf<NewTabTarget?>(null) }
        var dm by rememberSaveable(stateSaver = NewTabTarget.saver) { mutableStateOf<NewTabTarget?>(null) }
        fun replace(title: String, sent: String? = null) {
            if (nav.currentBackStackEntry !== entry) return
            nav.navigate(FixtureDestination(title, sent)) { popUpTo(entry.destination.id) { inclusive = true } }
        }
        val channels = listOf("general" to false, "design" to false, "launch" to true, "random" to false).map { (name, private) ->
            NewTabItem("channel-$name", name, NewTabTarget.Existing("c-$name", "#$name", dm = false)) { NewTabChannelMark(private) }
        }
        val people = listOf(TeamUser("u-anna", "Anna"), TeamUser("u-kirill", "Kirill"), TeamUser("u-sofia", "Sofia"), TeamUser("u-max", "Max"))
        val dms = people.take(2).map { user ->
            NewTabItem("dm-${user.id}", user.name, NewTabTarget.Existing("d-${user.id}", user.name, dm = true)) { PersonMark(user.id, null, NewTabSpec.rowMark) }
        }
        val others = people.drop(2).map { user ->
            NewTabItem("person-${user.id}", user.name, NewTabTarget.Person(user.id, user.name)) { PersonMark(user.id, null, NewTabSpec.rowMark) }
        }
        val names = setOf("general", "design", "launch", "random")
        val target = if (start == NewTabStart.Dm) dm else channel
        val shown = NewTabShown(
            start = start,
            onStart = setting::set,
            messaging = true,
            goTo = listOf(
                NewTabGoTo("spaces", "Spaces", "Build and open apps", NewTabAnimation.Spaces, true) { replace("Spaces") },
                NewTabGoTo("plugins", "Plugins", "Add tools and skills", NewTabAnimation.Plugins, true) { replace("Plugins") },
                NewTabGoTo("automations", "Automations", "Run on a schedule", NewTabAnimation.Automations, true) { replace("Automations") },
                NewTabGoTo("widgets", "Widgets", "Glance at live info", NewTabAnimation.Widgets, true) { replace("Widgets") },
                NewTabGoTo("artifacts", "Artifacts", "Docs, pages and files", NewTabAnimation.Artifacts, true) { replace("Artifacts") },
                NewTabGoTo("activity", "Activity", "What your agents are doing", NewTabAnimation.Activity, true) { replace("Activity") },
                NewTabGoTo("handbook", "Handbook", "How work is done here", NewTabAnimation.Handbook, true) { replace("Handbook") },
                NewTabGoTo("memory", "Memory", "What your team remembers", NewTabAnimation.Memory, true) { replace("Memory") },
                NewTabGoTo("files", "Files", "Your team’s vaults", NewTabAnimation.Files, true) { replace("Files") },
            ),
            channels = NewTabFinder(
                "Find a channel or type a new name…", "New channel", { replace("Create channel") }, channels, channels,
            ) { typed -> com.slopus.happy.messaging.ChannelNames.normalize(typed.removePrefix("#")).takeIf { it.isNotEmpty() && it !in names }?.let { NewTabTarget.NewChannel(it) } },
            dms = NewTabFinder("Find a person…", "New group DM", { replace("New message") }, dms, dms + others),
            target = target,
            onTarget = { if (start == NewTabStart.Dm) dm = it else channel = it },
            sending = false,
            notice = null,
            onSend = { words, _ ->
                val to = target
                if (to == null) false else {
                    replace(to.title, words)
                    true
                }
            },
        )
        // As a real server has them: Shared | Private in the header, and home cards in the wand's place.
        var choice by remember { mutableStateOf(WorkChoice()) }
        ConversationScreen(
            ConversationState(created = false, loaded = true, newWork = NewWork(choice, bots = false, privateTasks = privateTasks)),
            remember { ConversationScreenActions(onBack = { nav.popBackStack() }, onSend = { words, _ -> replace("Thread", words); true }, onChoiceChange = { choice = it }) },
            homeCards = if (homeCards) remember {
                HomeCardsShown(
                    listOf(
                        com.slopus.happy.agent.HomeCard("audit", "Audit the dependencies", "Find what is out of date and what it would take", com.slopus.happy.agent.HomeCard.Icon.Emoji("🔍"), "Audit"),
                        com.slopus.happy.agent.HomeCard("triage", "Triage the inbox", "Sort what came in overnight", com.slopus.happy.agent.HomeCard.Icon.Emoji("📥"), "Triage"),
                    ),
                )
            } else null,
            newTab = shown,
        )
    }
}
