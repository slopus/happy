package com.slopus.happy.onboarding

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.decode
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
    suspend fun read(client: AgentClient): CloudOnboarding = CloudOnboarding.parse(client.decode<JsonObject>("GET", "/v0/onboarding"))

    /** Skips an optional gate, for the person alone (a member gate) or the whole team (a server gate); answers onboarding as it is now. */
    suspend fun skip(client: AgentClient, gateId: String, sessionBinding: String? = null): CloudOnboarding =
        CloudOnboarding.parse(client.decode<JsonObject>("POST", "/v0/onboarding/gates/${AgentClient.escape(gateId)}/skip", body(sessionBinding)))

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
     * `home` or anything else, which goes home.
     */
    suspend fun complete(client: AgentClient, sessionBinding: String? = null): String? {
        try {
            val answer = client.decode<JsonObject>("POST", "/v0/onboarding/complete", body(sessionBinding))
            return answer["landingAgentId"].str.takeIf { answer["landOn"].str == "chief" }
        } catch (e: AgentApiException) {
            if (e.status == 409 && e.code == "onboarding_incomplete") throw OnboardingIncomplete(e.body.obj?.get("blocking").strings.orEmpty())
            throw e
        }
    }
}
