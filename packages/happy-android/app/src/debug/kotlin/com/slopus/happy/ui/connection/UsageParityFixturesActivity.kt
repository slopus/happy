package com.slopus.happy.ui.connection

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.slopus.happy.agent.ActivityCounts
import com.slopus.happy.agent.CloudAccountUsage
import com.slopus.happy.agent.CloudConnection
import com.slopus.happy.agent.CloudCredential
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.agent.MemberActivity
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.conversation.AccountUsage
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Mode
import com.slopus.happy.conversation.ModeCatalog
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import java.time.LocalDate

/**
 * Debug builds only: Happy Cloud's usage screens over fixed data, for
 * screenshots. `--es scene accounts` is Settings › Inference's Team and
 * Personal groups, `usage` Settings › Usage's team activity, and `chat` a
 * chat whose model chip opens the picker with each pool and its accounts.
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.connection.UsageParityFixturesActivity --es scene accounts`.
 */
class UsageParityFixturesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val scene = intent.getStringExtra("scene") ?: "accounts"
        val now = System.currentTimeMillis()
        setContent {
            HappyTheme {
                when (scene) {
                    "usage" -> TeamActivityScreen(UsageParityFixtures.activity(LocalDate.now()), onBack = ::finish)
                    "chat" -> ConversationScreen(
                        ConversationState(created = true, loaded = true, rows = UsageParityFixtures.rows, agent = UsageParityFixtures.agent, mode = UsageParityFixtures.mode, catalog = UsageParityFixtures.catalog),
                        ConversationScreenActions(onBack = ::finish),
                        usage = UsageParityFixtures.pickerUsage(now),
                    )
                    else -> CloudProvidersScreen(
                        CloudProvidersSource.State.Loaded(UsageParityFixtures.connections),
                        canAdd = true, onAdd = {}, onRetry = {}, onBack = ::finish,
                        usage = UsageParityFixtures.usage(now), now = now,
                    )
                }
            }
        }
    }
}

/** A team with two Claude plans and a ChatGPT one, and the reader's own Claude setup token and OpenAI key. */
internal object UsageParityFixtures {
    private const val HOUR = 3_600_000L
    private const val DAY = 24 * HOUR

    val connections = listOf(
        CloudConnection(
            "claude-code", "Claude", "team", "tenant", listOf("claude-code"), listOf("opus"), 3,
            listOf(
                CloudCredential("c1", "claude-code", "oauth", "Claude Code Steve", true, "ready"),
                CloudCredential("c2", "claude-code", "oauth", "Claude max (ann@happy.engineering)", true, "ready"),
                CloudCredential("c3", "claude-code", "oauth", "Claude Code Kirill", true, "invalid"),
            ),
            true,
        ),
        CloudConnection(
            "codex", "ChatGPT", "team", "tenant", listOf("codex"), listOf("sol"), 1,
            listOf(CloudCredential("x1", "codex", "oauth", "ChatGPT pro (ops@happy.engineering)", true, "ready")),
            true,
        ),
        CloudConnection(
            "private", "Personal", "private", "tenant", listOf("claude-code", "openai"), listOf("opus"), 2,
            listOf(
                CloudCredential("p1", "claude-code", "oauth_token", "Claude (setup token)", true, "ready"),
                CloudCredential("p2", "openai", "api_key", "OpenAI API key", false, "ready"),
            ),
            true,
        ),
    )

    private fun account(id: String, vendor: String, plan: String?, now: Long, vararg windows: Pair<String, Pair<Double, Long>>) = CloudAccountUsage.Account(
        id, id, vendor, plan, active = true, metered = windows.isNotEmpty(),
        windows = windows.map { (window, reading) -> CloudAccountUsage.Window(window, reading.first, now + reading.second) },
        sampledAt = now - 4 * 60_000L,
    )

    fun usage(now: Long): Map<String, CloudAccountUsage> = mapOf(
        "claude-code" to CloudAccountUsage(
            "claude-code", now,
            CloudAccountUsage.Pool(2, 54.0, listOf(CloudAccountUsage.Window("weekly", 47.0), CloudAccountUsage.Window("fiveHour", 31.0))),
            listOf(
                account("c1", "claude-code", "max", now, "weekly" to (62.0 to 3 * DAY + 5 * HOUR), "fiveHour" to (48.0 to 2 * HOUR)),
                account("c2", "claude-code", "max", now, "weekly" to (32.0 to 5 * DAY), "fiveHour" to (14.0 to 4 * HOUR), "fableWeekly" to (9.0 to 5 * DAY)),
                CloudAccountUsage.Account("c3", "c3", "claude-code", "pro"),
            ),
        ),
        "codex" to CloudAccountUsage(
            "codex", now,
            CloudAccountUsage.Pool(1, 91.0, listOf(CloudAccountUsage.Window("weekly", 91.0), CloudAccountUsage.Window("fiveHour", 22.0))),
            listOf(account("x1", "codex", "pro", now, "weekly" to (91.0 to DAY + 7 * HOUR), "fiveHour" to (22.0 to 3 * HOUR))),
        ),
        "private" to CloudAccountUsage(
            "private", now,
            null,
            listOf(account("p1", "claude-code", "pro", now, "weekly" to (18.0 to 6 * DAY), "fiveHour" to (5.0 to 5 * HOUR)), CloudAccountUsage.Account("p2", "p2", "openai")),
        ),
    )

    fun pickerUsage(now: Long): Map<String, AccountUsage> {
        val usage = usage(now)
        return connections.associate { it.id to AccountUsage.cloud(it, usage[it.id], now) }
    }

    val catalog: ModeCatalog = ModeCatalog.parse(
        Json.parseToJsonElement(
            """{"config":{
            "defaults":{"providerId":"claude-code","modelId":"opus","permissionMode":"auto"},
            "models":{
                "opus":{"name":"Opus 5 1M","efforts":["low","medium","high","max"],"defaultEffort":"high"},
                "sonnet":{"name":"Sonnet 5","efforts":["low","high"],"defaultEffort":"high"},
                "sol":{"name":"GPT-6 Sol","efforts":["low","medium","high"],"defaultEffort":"medium"}
            },
            "providers":{
                "claude-code":{"name":"Team","type":"claude","enabled":true,"models":[{"id":"opus","enabled":true},{"id":"sonnet","enabled":true}]},
                "private":{"name":"Personal","type":"claude","enabled":true,"models":[{"id":"opus","enabled":true}]},
                "codex":{"name":"Team","type":"codex","enabled":true,"models":[{"id":"sol","enabled":true}]}
            }}}""",
        ).jsonObject,
    )

    val mode = Mode("claude-code", "opus", "high", null, "auto")
    val agent = AgentInfo("a1", "w1", null, "Ship the usage page", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 0)
    val rows = listOf(
        ConversationRow.Text("t1", "The usage page now reads each person's activity from the server.", parseMarkdown("The usage page now reads each person's activity from the server.")),
    )

    /** Four people over last month and this one; the reader sees everyone's. */
    fun activity(today: LocalDate): TeamActivityState {
        val first = today.withDayOfMonth(1).minusMonths(1)
        val people = listOf("u1" to "Steve", "u2" to "Kirill", "u3" to "Ann", "u4" to "Lee")
        val members = people.mapIndexed { index, (id, name) ->
            val days = generateSequence(first) { it.plusDays(1) }.takeWhile { !it.isAfter(today) }.mapNotNull { date ->
                val seed = (date.dayOfYear * 31 + index * 17) % 23
                if (seed < 6 + index) return@mapNotNull null
                val messages = (seed * (index + 2)).toLong()
                MemberActivity.Day(date, ActivityCounts(messages, messages * 41_000L), mapOf("claude-code" to ActivityCounts(messages, messages * 41_000L)))
            }.toList()
            TeamActivityMember(
                MemberActivity(id, days, ActivityCounts(days.sumOf { it.counts.messages }, days.sumOf { it.counts.tokens }), System.currentTimeMillis() - index * DAY),
                name,
            )
        }
        return TeamActivityState.Ready(members, team = true)
    }
}
