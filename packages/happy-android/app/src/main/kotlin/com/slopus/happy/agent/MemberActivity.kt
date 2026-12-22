package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeParseException

/** What a day, a person's window, or one provider's part of either came to. */
@Immutable
data class ActivityCounts(val messages: Long = 0, val tokens: Long = 0)

/**
 * One person's activity on a Happy Cloud server (`GET /v0/usage/members`,
 * desktop's `HappyAgentMemberActivity`): only the local days with anything,
 * oldest first, each with its part per provider.
 */
@Immutable
data class MemberActivity(
    val userId: String,
    val daily: List<Day>,
    val totals: ActivityCounts,
    /** When they last sent a message, milliseconds; null if they never have. */
    val lastActiveAt: Long?,
) {
    @Immutable
    data class Day(val date: LocalDate, val counts: ActivityCounts, val byVendor: Map<String, ActivityCounts> = emptyMap())

    companion object {
        /** How many days back Usage asks for: last month and this one, and the week last month starts in. */
        const val DAYS = 70

        /** `{ members: [{ userId, daily: [{ date, messages, tokens, byVendor }], totals, activeDays, lastActiveAt }] }`; null when unreadable. */
        fun parse(answer: JsonObject): List<MemberActivity>? {
            val members = answer["members"].arr ?: return null
            return members.mapNotNull { it.obj }.mapNotNull { member ->
                val userId = member["userId"].str?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
                MemberActivity(
                    userId = userId,
                    daily = member["daily"].arr.orEmpty().mapNotNull { it.obj }.mapNotNull { day ->
                        val date = date(day["date"].str) ?: return@mapNotNull null
                        Day(date, counts(day), day["byVendor"].obj?.mapNotNull { (id, c) -> c.obj?.let { id to counts(it) } }?.toMap().orEmpty())
                    }.sortedBy { it.date },
                    totals = member["totals"].obj?.let(::counts) ?: ActivityCounts(),
                    lastActiveAt = member["lastActiveAt"].num?.toLong(),
                )
            }
        }

        private fun counts(json: JsonObject): ActivityCounts {
            fun count(key: String) = json[key].num?.takeIf { it.isFinite() && it > 0 }?.toLong() ?: 0L
            return ActivityCounts(count("messages"), count("tokens"))
        }

        private fun date(text: String?): LocalDate? = try {
            text?.takeIf { it.length == 10 }?.let(LocalDate::parse)
        } catch (_: DateTimeParseException) {
            null
        }
    }
}

/**
 * Settings › Usage on a Happy Cloud server whose health says
 * `capabilities.memberActivity` (desktop a33049c): each person's messages
 * and tokens per day. [offered] is asked first; null from [read] is a read
 * that failed.
 */
class MemberActivitySource(private val client: AgentClient) {
    /** Whether the server keeps member activity; null when its health couldn't be read. */
    suspend fun offered(): Boolean? {
        val answer = try {
            client.health()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return null
        }
        return (answer["capabilities"].obj?.get("memberActivity") as? JsonPrimitive)?.booleanOrNull == true
    }

    suspend fun read(zone: ZoneId): List<MemberActivity>? = try {
        MemberActivity.parse(client.decode<JsonObject>("GET", "/v0/usage/members?days=${MemberActivity.DAYS}&tz=${AgentClient.escape(zone.id)}"))
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }
}
