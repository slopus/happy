package com.slopus.happy.ui.forms

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.AgentRequest
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationSignal
import com.slopus.happy.forms.FormOrder
import com.slopus.happy.forms.FormRef
import com.slopus.happy.forms.FormRows
import com.slopus.happy.forms.PendingSummary
import com.slopus.happy.ui.connection.AgentHomeItem
import com.slopus.happy.ui.connection.AgentHomeList
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch

/**
 * Debug builds only: GenUI Forms over [FixtureFormSource], in a real
 * Happy Agent chat ([ConversationScreen]) and on home's list.
 * ```
 * adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.forms.FormsFixturesActivity \
 *   [--es forms.scene chat|list] [--es forms.theme dark] [--es forms.only join|handbook|question|secret|readonly]
 *   [--ei forms.page 1] [--ez forms.resolved true] [--ez forms.arrive true]
 *   (`forms.only big`: a large handbook review and a large question)
 * ```
 * The chat's tray holds the four waiting fixtures (or `forms.only`'s one),
 * one at a time, opened on `forms.page` (from 0); its transcript ends with the records of
 * the settled ones, and of each one answered here. `forms.resolved` leaves
 * nothing waiting.
 */
class FormsFixturesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val now = System.currentTimeMillis()
        val dark = intent.getStringExtra("forms.theme") == "dark"
        val scene = intent.getStringExtra("forms.scene") ?: "chat"
        val only = intent.getStringExtra("forms.only")
        val resolved = intent.getBooleanExtra("forms.resolved", false)
        val arrive = intent.getBooleanExtra("forms.arrive", false)
        // `forms.live`: the chat carries the legacy join card with its `formRef`, swapped for its record as the live
        // route does (FormRows); `forms.off`: the same chat as a server without `genuiForms` shows it, card and no tray.
        val live = intent.getBooleanExtra("forms.live", false)
        val off = intent.getBooleanExtra("forms.off", false)
        val forms = FormFixtures.all(now).let { all ->
            when {
                arrive -> all.filter { !it.pending }
                only == "big" -> all.filter { !it.pending } + FormFixtures.big(now)
                resolved -> all.filter { !it.pending }
                only == "readonly" -> all.filter { !it.pending } + FormFixtures.readOnly(now)
                only != null -> all.filter { !it.pending || it.id == "frm_$only" }
                else -> all
            }
        }
        val source = FixtureFormSource(forms)
        // `forms.arrive`: nothing waits at first; the join form comes, then the rest, as `form.created` would bring them.
        if (arrive) lifecycleScope.launch {
            delay(intent.getLongExtra("forms.arriveDelay", 2_000))
            source.arrive(FormFixtures.join(System.currentTimeMillis()))
            delay(2_500)
            FormFixtures.pendingOnly(System.currentTimeMillis()).drop(1).forEach { source.arrive(it) }
        }
        val tray = FormTrayState(source, start = intent.getIntExtra("forms.page", 0))
        val conversation = Conversation(
            api = ConversationApi(script(now, legacy = live || off)),
            signals = MutableSharedFlow<ConversationSignal>(extraBufferCapacity = 8),
            scope = lifecycleScope,
            agentId = FormFixtures.AGENT,
            knownTitle = "Ship the Android build",
        )
        conversation.start()
        setContent {
            HappyTheme(if (dark) ThemePreference.Dark else ThemePreference.Light) {
                ProvideWindowLayout {
                    val all by source.forms.collectAsState()
                    if (scene == "list") {
                        HomeList(now)
                    } else {
                        val state by conversation.state.collectAsState()
                        val pending = remember(all) { FormOrder.pending(all, FormFixtures.AGENT) }
                        // Each settled form is a line where its call is: here, after the chat's own rows (newest first, as rows are).
                        val records = remember(all) {
                            all.filter { !it.pending }
                                .sortedByDescending { it.response?.answeredAt ?: it.createdAt }
                                .map { ConversationRow.FormRecord("form:${it.id}", FormRef(it.id, it.kind, it.title, it.status), it) }
                        }
                        val shown = when {
                            off -> state
                            live -> remember(state, all) { state.copy(rows = FormRows.replace(state.rows, FormRows.byCall(all))) }
                            else -> state.copy(rows = records + state.rows)
                        }
                        ConversationScreen(
                            shown,
                            remember { ConversationScreenActions() },
                            formTray = { if (!off) FormTray(pending, tray) },
                        )
                    }
                }
            }
        }
    }

    /** Home's Tasks and Bots, each chat with its forms' summary as the server sends it. */
    @androidx.compose.runtime.Composable
    private fun HomeList(now: Long) {
        fun summary(agentId: String, count: Int, label: String, security: Boolean = false, blocking: Boolean = false, urgent: Boolean = false) =
            PendingSummary(agentId, count, urgent = urgent, blocking = blocking, security = security, topLabel = label)
        val tasks = listOf(
            AgentFeedRow.Conversation("t1", "Ship the Android build", ConversationKind.Task, 0, seed = "t1", forms = summary("t1", 3, "Security · Computer access", security = true, blocking = true, urgent = true)),
            AgentFeedRow.Conversation("t2", "Rotate the Sentry token", ConversationKind.Task, 0, seed = "t2", forms = summary("t2", 1, "Security · Secret needed", security = true, blocking = true)),
            AgentFeedRow.Conversation("t3", "Migrate billing to Stripe v2", ConversationKind.Task, 0, seed = "t3", forms = summary("t3", 1, "Action blocked · Needs unlock", blocking = true)),
            AgentFeedRow.Conversation("t4", "Fix the flaky login test", ConversationKind.Task, 0, seed = "t4", forms = summary("t4", 1, "Question · Agent waiting", blocking = true)),
            AgentFeedRow.Conversation("t5", "Weekly metrics digest", ConversationKind.Task, 0, seed = "t5", unread = true),
        )
        val bots = listOf(
            AgentFeedRow.Conversation("b1", "Docs gardener", ConversationKind.Bot, 0, seed = "b1", forms = summary("b1", 2, "Handbook · Review")),
            AgentFeedRow.Conversation("b2", "Release captain", ConversationKind.Bot, 0, seed = "b2", working = true),
        )
        fun rows(list: List<AgentFeedRow>) = list.mapIndexed { i, row -> AgentHomeItem.Row(row, i == 0, i == list.lastIndex) }
        val items = listOf(AgentHomeItem.Gap(AgentFeedSection.Tasks, true)) + rows(tasks) + AgentHomeItem.Gap(AgentFeedSection.Bots, false) + rows(bots)
        Column(Modifier.fillMaxSize().background(HappyTheme.colors.grouped.background).windowInsetsPadding(WindowInsets.safeDrawing)) {
            Text("Happy", style = happyTextStyle(fontSize = 22, lineHeight = 28, weight = FontWeight.SemiBold), color = HappyTheme.colors.text, modifier = Modifier.padding(start = 32.dp, top = 12.dp, bottom = 4.dp))
            AgentHomeList(items, rememberLazyListState(), onOpen = {}, contentPadding = PaddingValues(bottom = 24.dp))
        }
    }

    private fun script(now: Long, legacy: Boolean = false): AgentRequest = { _, path, _, _ ->
        val route = path.substringBefore('?')
        // The legacy card a join_computer call drew before the tray, and the form it raised.
        val joinCall = if (!legacy) "" else """,{"type":"tool_call","id":"call_join","name":"join_computer","status":"completed",""" +
            """"result":{"status":"approval_pending","formId":"frm_join"},""" +
            """"presentation":{"type":"gen_ui","document":{"genuiRender":1,"root":"root","elements":{""" +
            """"root":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["title","body"]},""" +
            """"title":{"type":"text","props":{"role":"title","spans":[{"text":"Legacy card: let Deploy bot use core?"}]}},""" +
            """"body":{"type":"text","props":{"spans":[{"text":"Approve or deny in Settings › Compute."}]}}}}},""" +
            """"formRef":{"formId":"frm_join","kind":"join_computer","title":"Let “Deploy bot” use core?","status":"pending","outcome":null}}"""
        when {
            route.endsWith("/bootstrap") -> ok("""{"agent":{"id":"${FormFixtures.AGENT}","workspaceId":"w1","status":"idle","title":"Ship the Android build"},"mode":null,"draft":{"value":null,"updatedAt":null},"pending":[]}""")
            route.endsWith("/messages") && "before=" !in path -> ok(
                """{"runs":[{"id":"r0","status":"completed","startedAt":${now - 4_000_000},"endedAt":${now - 3_900_000},"reason":"completed","messages":[""" +
                    """{"id":"u0","role":"user","createdAt":${now - 4_000_000},"status":"accepted","delivery":"queue","mode":null,"runId":"r0","metadata":{},"content":[{"type":"text","text":"Build the Android release on a Mac mini and upload the symbols."}]},""" +
                    """{"id":"m0","role":"agent","createdAt":${now - 3_990_000},"metadata":{},"content":[{"type":"text","text":"On it. I need the core Mac mini for the build and a Sentry token for the symbols, so I asked for both. I also proposed a handbook step for emulators."}$joinCall]}""" +
                    """]}],"hasMore":false}""",
            )
            else -> ok("{}")
        }
    }

    private fun ok(text: String) = TransportResponse(200, body = text.toByteArray())
}
