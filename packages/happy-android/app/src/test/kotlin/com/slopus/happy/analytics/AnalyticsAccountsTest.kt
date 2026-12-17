package com.slopus.happy.analytics

import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.ServerPermissions
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.onboarding.ChatFirst
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingPlan
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Which account an event is attributed to, as the app names its accounts
 * (the catalog's `identity`), and the conversation and onboarding events
 * that say who or what they were about.
 */
class AnalyticsAccountsTest {
    private val base = "happy.example"
    private val server = "k3x9q2m7p0a4b8c1d5e6f7g2"
    private val user = "m4p8q2r6s0t3v7w1x5y9z2a4"
    private val agent = "h7j3k9m2n5p8q1r4s6t0v3w5"

    private fun connection(server: String? = null, instanceId: String? = null, userId: String? = null) =
        AgentConnection(id = "agent-connection-1", name = "Acme", addedAt = 1, server = server, instanceId = instanceId, userId = userId)

    @Test
    fun aHappyCloudServerIsItsInstanceAndThePersonsUserThere() {
        val cloud = connection("https://acme.$base", server, user)
        assertEquals(AnalyticsAccount.HappyCloud(server, user, null), AnalyticsAccounts.of(cloud, ServerPermissions.Unknown, base))
        val owner = ServerPermissions(gated = true, granted = setOf("content.write"), owner = true)
        assertEquals(AnalyticsAccount.HappyCloud(server, user, MemberRole.Owner), AnalyticsAccounts.of(cloud, owner, base))
        val member = ServerPermissions(gated = true, granted = setOf("content.write"))
        assertEquals(AnalyticsAccount.HappyCloud(server, user, MemberRole.Member), AnalyticsAccounts.of(cloud, member, base))
        // Its identity, as the catalog's test vector has it.
        assertEquals(
            "d57d4ddd717264c9f15936f7363c2967",
            AnalyticsIdentity.properties(AnalyticsAccounts.of(cloud, owner, base), "install")["happy_identity"],
        )
    }

    @Test
    fun anyOtherServerIsATeamServerWithNothingOfItSent() {
        val team = connection("https://agents.example.org", server, user)
        assertEquals(AnalyticsAccount.TeamServer, AnalyticsAccounts.of(team, null, base))
        // A server under the base but not directly (a team's own subdomain) is not Happy Cloud's.
        assertEquals(AnalyticsAccount.TeamServer, AnalyticsAccounts.of(connection("https://a.b.$base", server, user), null, base))
        assertEquals(mapOf("happy_identity" to "install", "account_kind" to "team_server", "connection_hash" to null, "member_role" to null), AnalyticsIdentity.properties(AnalyticsAccount.TeamServer, "install"))
    }

    @Test
    fun aComputerPairedWithNoAccountIsItsHappyAgent() {
        assertEquals(AnalyticsAccount.MyComputer(agent), AnalyticsAccounts.of(connection(instanceId = agent), null, base))
        // An older Happy Agent names no instance.
        assertEquals(AnalyticsAccount.MyComputer(null), AnalyticsAccounts.of(connection(), null, base))
    }

    @Test
    fun aServerBeingSignedInToIsItsKindWithNoIdsYet() {
        assertEquals(AnalyticsAccount.HappyCloud(null, null, null), AnalyticsAccounts.server("https://acme.$base", base))
        assertEquals(AnalyticsAccount.TeamServer, AnalyticsAccounts.server("https://agents.example.org", base))
    }

    @Test
    fun rolesAreReadOnlyOnceThePermissionsAre() {
        assertNull(AnalyticsAccounts.role(ServerPermissions.Unknown))
        assertNull(AnalyticsAccounts.role(ServerPermissions.Ungated))
        assertEquals(MemberRole.Owner, AnalyticsAccounts.role(ServerPermissions(gated = true, granted = setOf("a"), owner = true)))
    }

    @Test
    fun theChiefOfStaffIsToldApartByItsSystemKey() {
        val catalog = AgentCatalog(
            bots = mapOf(
                // A key the catalog doesn't name is any other bot.
                "b1" to bot("concierge", "a-concierge"),
                "b2" to bot("chief_of_staff", "a-chief"),
                "b3" to bot(null, "a-scout"),
            ),
            agents = mapOf("a-task" to json("""{"id":"a-task"}"""), "a-sub" to json("""{"id":"a-sub","parentAgentId":"a-task"}""")),
        )
        assertEquals(ChatAddress(ChatTarget.Bot, null, 0), ChatAddress.of(catalog, "a-concierge"))
        assertEquals(ChatAddress(ChatTarget.ChiefOfStaff, BotSystemKey.ChiefOfStaff, 0), ChatAddress.of(catalog, "a-chief"))
        assertEquals(ChatAddress(ChatTarget.Bot, null, 0), ChatAddress.of(catalog, "a-scout"))
        assertEquals(ChatAddress(ChatTarget.Session, null, 1), ChatAddress.of(catalog, "a-sub"))
        assertEquals(
            listOf(ConversationKind.Bot, ConversationKind.ChiefOfStaff, ConversationKind.Bot, ConversationKind.Task),
            listOf("a-concierge", "a-chief", "a-scout", "a-task").map { ChatAddress.of(catalog, it).kind },
        )
        val sent = AnalyticsEvent.MessageSent(MessageSource.Chat, ChatTarget.ChiefOfStaff, SessionClient.HappyAgent, null, null, null, BotSystemKey.ChiefOfStaff, 0, hasAttachment = false, isSteering = false)
        assertEquals(
            mapOf("target" to "chief_of_staff", "bot_system_key" to "chief_of_staff"),
            AnalyticsSchema.check(sent.name, sent.properties)?.filterKeys { it == "target" || it == "bot_system_key" },
        )
    }

    @Test
    fun aWalksGatesAreViewedOnceThenCompletedFromThatView() {
        val told = mutableListOf<Pair<AnalyticsEvent, String>>()
        val walks = OnboardingWalks({ 1L }) { event, id -> told += event to id }
        val profile = OnboardingGate("profile", OnboardingGate.Scope.Member, OnboardingGate.Requirement.Required, OnboardingGate.Status.Open, kind = OnboardingGate.Kind.Profile)
        val inference = OnboardingGate("inference", OnboardingGate.Scope.Server, OnboardingGate.Requirement.Required, OnboardingGate.Status.Open, kind = OnboardingGate.Kind.Inference(emptyList(), false))
        val teammates = OnboardingGate("teammates", OnboardingGate.Scope.Server, OnboardingGate.Requirement.Optional, OnboardingGate.Status.Open, kind = OnboardingGate.Kind.Teammates(false, 1))
        val future = OnboardingGate("billingPortal", OnboardingGate.Scope.Server, OnboardingGate.Requirement.Required, OnboardingGate.Status.Open, kind = OnboardingGate.Kind.Unknown)

        walks.viewed("c", profile, now = 0)
        walks.changed("c", profile, now = 1_000)
        walks.changed("c", profile.copy(status = OnboardingGate.Status.Done), now = 5_000)
        // Done once: a later read says nothing more.
        walks.changed("c", profile.copy(status = OnboardingGate.Status.Done), now = 6_000)
        walks.viewed("c", inference, now = 10_000)
        walks.connected("c", "claude-code")
        walks.changed("c", inference.copy(status = OnboardingGate.Status.Done), now = 50_000)
        walks.viewed("c", teammates, now = 60_000)
        walks.changed("c", teammates.copy(status = OnboardingGate.Status.Skipped), now = 61_000)
        walks.viewed("c", future, now = 62_000)
        walks.stance("c", future, OnboardingPlan.Stance.Update)
        walks.completed("c", LandsOn.ChiefOfStaff, now = 200_000)

        assertEquals(
            listOf(
                AnalyticsEvent.OnboardingGateViewed(OnboardingGateId.Profile, OnboardingPart.Person, required = true),
                AnalyticsEvent.OnboardingGateCompleted(OnboardingGateId.Profile, OnboardingPart.Person, skipped = false, DurationBucket.Under10s),
                AnalyticsEvent.OnboardingGateViewed(OnboardingGateId.Inference, OnboardingPart.Organization, required = true),
                AnalyticsEvent.OnboardingGateCompleted(OnboardingGateId.Inference, OnboardingPart.Organization, skipped = false, DurationBucket.From30sTo2m, ProviderKind.Claude),
                AnalyticsEvent.OnboardingGateViewed(OnboardingGateId.Teammates, OnboardingPart.Organization, required = false),
                AnalyticsEvent.OnboardingGateCompleted(OnboardingGateId.Teammates, OnboardingPart.Organization, skipped = true, DurationBucket.Under10s),
                AnalyticsEvent.OnboardingGateViewed(OnboardingGateId.Unknown, OnboardingPart.Organization, required = true),
                AnalyticsEvent.OnboardingGateBlocked(OnboardingGateId.Unknown, GateBlock.UpdateRequired),
                // This phone showed the organization's gates: timed from its first view.
                AnalyticsEvent.OnboardingCompleted(OnboardingPart.Organization, LandsOn.ChiefOfStaff, DurationBucket.From2mTo5m),
            ),
            told.map { it.first },
        )
        assertEquals(setOf("c"), told.map { it.second }.toSet())
        // A completion with no gate shown here: a person's, no duration.
        walks.completed("d", LandsOn.Home, now = 1)
        assertEquals(AnalyticsEvent.OnboardingCompleted(OnboardingPart.Person, LandsOn.Home, null), told.last().first)
    }

    @Test
    fun aGateViewedAlreadyDoneIsNotCompletedAgain() {
        val told = mutableListOf<AnalyticsEvent>()
        val walks = OnboardingWalks({ 1L }) { event, _ -> told += event }
        val done = OnboardingGate("profile", OnboardingGate.Scope.Member, OnboardingGate.Requirement.Required, OnboardingGate.Status.Done, kind = OnboardingGate.Kind.Profile)
        walks.viewed("c", done, now = 0)
        walks.changed("c", done, now = 1)
        assertEquals(listOf<AnalyticsEvent>(AnalyticsEvent.OnboardingGateViewed(OnboardingGateId.Profile, OnboardingPart.Person, required = true)), told)
    }

    /** Arrival, blocked and completed apart: blocked each time it goes from passable to blocked, completed once per walk from the latest arrival. */
    @Test
    fun aGatesBlocksAndCompletionAreToldApartFromItsArrivals() {
        val told = mutableListOf<AnalyticsEvent>()
        val walks = OnboardingWalks({ 1L }) { event, _ -> told += event }
        val tools = OnboardingGate("tools", OnboardingGate.Scope.Server, OnboardingGate.Requirement.Optional, OnboardingGate.Status.Open, kind = OnboardingGate.Kind.Unknown)
        walks.viewed("c", tools, now = 0)
        walks.stance("c", tools, OnboardingPlan.Stance.Act)
        // Blocked while shown, staying so, then let through and blocked again.
        walks.stance("c", tools, OnboardingPlan.Stance.WaitForAdmin)
        walks.stance("c", tools, OnboardingPlan.Stance.WaitForAdmin)
        walks.stance("c", tools, OnboardingPlan.Stance.Unavailable)
        walks.stance("c", tools, OnboardingPlan.Stance.Act)
        walks.stance("c", tools, OnboardingPlan.Stance.Unavailable)
        // Left and come back to: a new arrival, its timer from then.
        walks.viewed("c", tools, now = 100_000)
        walks.changed("c", tools.copy(status = OnboardingGate.Status.Done), now = 101_000)
        walks.viewed("c", tools, now = 102_000)
        walks.changed("c", tools.copy(status = OnboardingGate.Status.Done), now = 103_000)
        val id = OnboardingGateId.Unknown
        assertEquals(
            listOf(
                AnalyticsEvent.OnboardingGateViewed(id, OnboardingPart.Organization, required = false),
                AnalyticsEvent.OnboardingGateBlocked(id, GateBlock.WaitingOnOwner),
                AnalyticsEvent.OnboardingGateBlocked(id, GateBlock.Unavailable),
                AnalyticsEvent.OnboardingGateViewed(id, OnboardingPart.Organization, required = false),
                AnalyticsEvent.OnboardingGateCompleted(id, OnboardingPart.Organization, skipped = false, DurationBucket.Under10s),
                AnalyticsEvent.OnboardingGateViewed(id, OnboardingPart.Organization, required = false),
            ),
            told,
        )
    }

    /** No account saved there: no provider, and a provider only from a credential this walk connected. */
    @Test
    fun theInferenceGatesProviderIsOnlyOneConnectedInTheWalk() {
        val told = mutableListOf<AnalyticsEvent>()
        val walks = OnboardingWalks({ 1L }) { event, _ -> told += event }
        val inference = OnboardingGate("inference", OnboardingGate.Scope.Member, OnboardingGate.Requirement.Required, OnboardingGate.Status.Open, kind = OnboardingGate.Kind.Inference(emptyList(), false))
        walks.viewed("c", inference, now = 0)
        walks.changed("c", inference.copy(status = OnboardingGate.Status.Done), now = 1_000)
        assertEquals(AnalyticsEvent.OnboardingGateCompleted(OnboardingGateId.Inference, OnboardingPart.Person, skipped = false, DurationBucket.Under10s, null), told.last())
    }

    @Test
    fun aDirectCompletionOnlyRecordsTheServerAssignmentWithConsent() {
        val told = mutableListOf<AnalyticsEvent>()
        var generation: Long? = null
        val walks = OnboardingWalks({ generation }) { event, _ -> told += event }
        val assignment = requireNotNull(ChatFirst.parse(json("""{"version":3,"model":"deepseek","prompt":"show"}""")))
        walks.completed("c", LandsOn.ChiefOfStaff, now = 1, chatFirst = assignment)
        assertEquals(0, told.size)
        generation = 1L
        walks.completed("c", LandsOn.ChiefOfStaff, now = 2, chatFirst = assignment)
        walks.completed("d", LandsOn.ChiefOfStaff, now = 3)
        assertEquals(listOf(
            AnalyticsEvent.OnboardingCompleted(OnboardingPart.Person, LandsOn.ChiefOfStaff, null,
                ChatFirstAssignment(ChatFirstModel.DeepSeek, ChatFirstPrompt.Show, 3)),
            AnalyticsEvent.OnboardingCompleted(OnboardingPart.Person, LandsOn.ChiefOfStaff, null),
        ), told)
    }

    /** Nothing of a walk is kept while analytics is off or unsettled, and a walk from before it went off is gone. */
    @Test
    fun aWalkIsKeptOnlyWhileAnalyticsIsOn() {
        val told = mutableListOf<AnalyticsEvent>()
        var generation: Long? = null
        val walks = OnboardingWalks({ generation }) { event, _ -> told += event }
        val profile = OnboardingGate("profile", OnboardingGate.Scope.Server, OnboardingGate.Requirement.Required, OnboardingGate.Status.Open, kind = OnboardingGate.Kind.Profile)
        assertEquals(false, walks.viewed("c", profile, now = 0))
        walks.connected("c", "claude-code")
        generation = 1
        // Turned on after the arrival: nothing of it is timed, completed or counted.
        walks.changed("c", profile.copy(status = OnboardingGate.Status.Done), now = 1_000)
        walks.completed("c", LandsOn.Home, now = 2_000)
        assertEquals(listOf<AnalyticsEvent>(AnalyticsEvent.OnboardingCompleted(OnboardingPart.Person, LandsOn.Home, null)), told)
        told.clear()
        // A walk under generation 1, then off and on again (generation 2): it was dropped.
        assertEquals(true, walks.viewed("d", profile, now = 3_000))
        generation = 2
        walks.changed("d", profile.copy(status = OnboardingGate.Status.Done), now = 4_000)
        walks.completed("d", LandsOn.Home, now = 5_000)
        assertEquals(
            listOf(
                AnalyticsEvent.OnboardingGateViewed(OnboardingGateId.Profile, OnboardingPart.Organization, required = true),
                AnalyticsEvent.OnboardingCompleted(OnboardingPart.Person, LandsOn.Home, null),
            ),
            told,
        )
        // Off: nothing at all, and clear forgets what was kept.
        assertEquals(true, walks.viewed("e", profile, now = 6_000))
        walks.clear()
        walks.changed("e", profile.copy(status = OnboardingGate.Status.Done), now = 7_000)
        generation = null
        walks.completed("e", LandsOn.Home, now = 8_000)
        assertEquals(AnalyticsEvent.OnboardingGateViewed(OnboardingGateId.Profile, OnboardingPart.Organization, required = true), told.last())
    }

    private fun bot(systemKey: String?, agentId: String): JsonObject =
        json("""{"id":"b-$agentId",${systemKey?.let { "\"systemKey\":\"$it\"," } ?: ""}"agent":{"id":"$agentId"}}""")

    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject
}
