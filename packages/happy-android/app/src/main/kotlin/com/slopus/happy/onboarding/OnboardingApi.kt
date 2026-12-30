package com.slopus.happy.onboarding

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** `POST /v0/onboarding/complete` refused: these gates still block. */
class OnboardingIncomplete(val blocking: List<String>) : Exception("onboarding_incomplete")

/** A Happy Cloud server's onboarding routes (T09's contract v6). */
object OnboardingApi {
    suspend fun read(client: AgentClient): CloudOnboarding = resolve(client, client.decode<JsonObject>("GET", "/v0/onboarding"))

    // Only an open chat can own the walk. Reading it also reports this phone's presence.
    internal suspend fun resolve(client: AgentClient, json: JsonObject): CloudOnboarding {
        val answer = CloudOnboarding.parse(json)
        if (!hasOpenChat(json)) return answer
        val chat = client.decode<JsonObject>("GET", "/v0/onboarding/chat?wait=0")
        if (chat["status"].str == "completed") return CloudOnboarding.parse(client.decode<JsonObject>("GET", "/v0/onboarding"))
        return answer.copy(continueOnDesktop = chat["continue_on_desktop"].bool == true)
    }

    internal fun hasOpenChat(json: JsonObject) = json["chat"].obj?.get("status").str == "open"

    /** Skips an optional gate, for the person alone (a member gate) or the whole team (a server gate); answers onboarding as it is now. */
    suspend fun skip(client: AgentClient, gateId: String, sessionBinding: String? = null): CloudOnboarding =
        resolve(client, client.decode<JsonObject>("POST", "/v0/onboarding/gates/${AgentClient.escape(gateId)}/skip", body(sessionBinding)))

    /** The person's consent to notifications on this server, shared by all their devices. */
    suspend fun consent(client: AgentClient): NotificationConsent =
        NotificationConsent.parse(client.decode<JsonObject>("GET", "/v0/notifications/consent")["consent"].str)

    /**
     * Records it: the notifications card's Turn on mobile notifications grants it, which is the step done. Each of the
     * person's phones then asks its OS when it next shows.
     */
    suspend fun setConsent(client: AgentClient, consent: NotificationConsent): NotificationConsent =
        NotificationConsent.parse(client.decode<JsonObject>("PUT", "/v0/notifications/consent", buildJsonObject { put("consent", consent.wire) })["consent"].str)

    /**
     * The onboarding chat's step card the agent waits on, on this server (`GET /v0/onboarding/chat`): its item and
     * step; null when it waits on none (another input, working, or no chat).
     */
    suspend fun awaitedStep(client: AgentClient): Pair<String, String>? {
        val read = client.decode<JsonObject>("GET", "/v0/onboarding/chat")
        if (read["continue_on_desktop"].bool == true || read["status"].str != "waiting") return null
        val item = read["awaiting"].str ?: return null
        val input = read["input"].obj ?: return null
        if (input["kind"].str != "step") return null
        return item to (input["step"].str ?: return null)
    }

    /**
     * Answers the step card [replyTo] from this app (`POST /v0/onboarding/chat/messages {reply_to, step}`): what the
     * step came to here, `installed` or `skipped`, as a hidden item the card says. Refused (another card is live, or
     * the step is another device's) it changes nothing.
     */
    suspend fun answerStep(client: AgentClient, replyTo: String, step: String, installed: Boolean) {
        client.decode<JsonObject>("POST", "/v0/onboarding/chat/messages", buildJsonObject {
            put("reply_to", replyTo)
            put("step", buildJsonObject {
                put("id", step)
                put("outcome", if (installed) "installed" else "skipped")
            })
        })
    }

    private fun body(binding: String?) = buildJsonObject { binding?.let { put("sessionBinding", it) } }

    /** Only an explicit reclaim or a definitive delivery refusal cancels this particular grant. Read again even if it already changed. */
    suspend fun cancelDesktop(client: AgentClient, handoffId: String) {
        client.decode<JsonObject>("POST", "/v0/onboarding/desktop/cancel", buildJsonObject { put("handoffId", handoffId) })
    }

    /**
     * Finishes, skipping every optional gate still open that the person can
     * complete; [OnboardingIncomplete] while one blocks. Answers where the
     * server lands them: their own Chief of Staff conversation
     * (`landOn: "chief"`, `landingAgentId`), owner or member; null for
     * `home` or anything else, which goes home. With [chiefIntro] the server
     * sends the Chief of Staff no first turn (`chiefStarted: false`): the
     * intro page's Start does ([startChief]). An older server ignores it and
     * starts the turn itself, saying nothing of it.
     */
    suspend fun complete(client: AgentClient, sessionBinding: String? = null, chiefIntro: Boolean = true): OnboardingCompletion {
        val body = buildJsonObject {
            sessionBinding?.let { put("sessionBinding", it) }
            if (chiefIntro) put("chiefIntro", true)
        }
        val answer = refusingIncomplete { client.decode<JsonObject>("POST", "/v0/onboarding/complete", body) }
        return OnboardingCompletion(
            agent = answer["landingAgentId"].str.takeIf { answer["landOn"].str == "chief" },
            chiefStarted = answer["chiefStarted"].bool ?: true,
        )
    }

    /**
     * Sends the person's Chief of Staff its first prompt, once onboarding is
     * finished ([OnboardingIncomplete] before); a repeat sends nothing.
     * Answers the Chief of Staff's conversation, to open.
     */
    suspend fun startChief(client: AgentClient, sessionBinding: String? = null): String {
        val answer = refusingIncomplete { client.decode<JsonObject>("POST", "/v0/onboarding/chief/start", body(sessionBinding)) }
        return requireNotNull(answer["agentId"].str?.takeIf(String::isNotBlank)) { "chief/start answered no agentId" }
    }

    private inline fun refusingIncomplete(call: () -> JsonObject): JsonObject = try {
        call()
    } catch (e: AgentApiException) {
        if (e.status == 409 && e.code == "onboarding_incomplete") throw OnboardingIncomplete(e.body.obj?.get("blocking").strings.orEmpty())
        throw e
    }
}

/**
 * What `POST /v0/onboarding/complete` answered: [agent], the Chief of Staff
 * conversation it lands the person in (null: home); [chiefStarted] false
 * while that conversation waits for the intro page's Start.
 */
data class OnboardingCompletion(val agent: String?, val chiefStarted: Boolean = true)
