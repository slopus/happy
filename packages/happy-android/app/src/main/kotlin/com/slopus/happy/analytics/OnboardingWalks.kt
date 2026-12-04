package com.slopus.happy.analytics

import com.slopus.happy.agent.CloudProviders
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingPlan

/**
 * A Happy Cloud server's onboarding as analytics follows it on this phone,
 * by connection: each gate's `onboarding_gate_viewed` (and its `_blocked`)
 * as it comes to the screen, its `_completed` once the server says it is
 * done or skipped, timed from that view, and the walk's
 * `onboarding_completed`, timed from its first view. In memory only: a
 * walk the app is killed in starts its clock again. Each event goes as
 * its connection's ([record]'s second argument).
 */
class OnboardingWalks(private val record: (AnalyticsEvent, connectionId: String) -> Unit) {
    private class Walk(val startedAt: Long) {
        /** Each gate viewed and still open then, by id: when. */
        val open = HashMap<String, Long>()
        /** The walk had an organization's gate. */
        var organization = false
        /** The provider last connected in the inference gate. */
        var provider: ProviderKind? = null
    }

    private val walks = HashMap<String, Walk>()

    /** [gate] came to the screen of [connectionId]'s walk, with the [stance] the person has on it. */
    @Synchronized
    fun viewed(connectionId: String, gate: OnboardingGate, stance: OnboardingPlan.Stance?, now: Long) {
        val walk = walks.getOrPut(connectionId) { Walk(now) }
        val id = OnboardingGateId.of(gate.id)
        val part = part(gate)
        if (part == OnboardingPart.Organization) walk.organization = true
        if (gate.status == OnboardingGate.Status.Open || gate.status == OnboardingGate.Status.Unavailable) walk.open[gate.id] = now
        record(AnalyticsEvent.OnboardingGateViewed(id, part, gate.requirement == OnboardingGate.Requirement.Required), connectionId)
        val block = when (stance) {
            OnboardingPlan.Stance.WaitForAdmin -> GateBlock.WaitingOnOwner
            OnboardingPlan.Stance.Unavailable -> GateBlock.Unavailable
            OnboardingPlan.Stance.Update -> GateBlock.UpdateRequired
            OnboardingPlan.Stance.Act, null -> null
        }
        block?.let { record(AnalyticsEvent.OnboardingGateBlocked(id, it), connectionId) }
    }

    /** The inference gate connected [vendor] (a connection's `vendor`). */
    @Synchronized
    fun connected(connectionId: String, vendor: String) {
        walks[connectionId]?.provider = providerKind(vendor)
    }

    /** [gate] as the server answers now: its `_completed` the first time it is done or skipped after it was viewed open. */
    @Synchronized
    fun changed(connectionId: String, gate: OnboardingGate, now: Long) {
        val walk = walks[connectionId] ?: return
        val skipped = when (gate.status) {
            OnboardingGate.Status.Done -> false
            OnboardingGate.Status.Skipped -> true
            else -> return
        }
        val viewedAt = walk.open.remove(gate.id) ?: return
        val id = OnboardingGateId.of(gate.id)
        record(
            AnalyticsEvent.OnboardingGateCompleted(
                id, part(gate), skipped, DurationBucket.of(now - viewedAt),
                walk.provider.takeIf { id == OnboardingGateId.Inference && !skipped },
            ),
            connectionId,
        )
    }

    /**
     * `POST /v0/onboarding/complete` answered 200, landing the person on
     * [landsOn]: the walk's end. [organization]: the server's onboarding had
     * an organization's gate, whether or not this phone showed it.
     */
    @Synchronized
    fun completed(connectionId: String, landsOn: LandsOn, organization: Boolean, now: Long) {
        val walk = walks.remove(connectionId)
        val part = if (organization || walk?.organization == true) OnboardingPart.Organization else OnboardingPart.Person
        record(AnalyticsEvent.OnboardingCompleted(part, landsOn, walk?.let { DurationBucket.of(now - it.startedAt) }), connectionId)
    }

    companion object {
        /** A gate's `scope`: the person's own, or the organization's. */
        fun part(gate: OnboardingGate): OnboardingPart =
            if (gate.scope == OnboardingGate.Scope.Server) OnboardingPart.Organization else OnboardingPart.Person

        /** A provider connection's `vendor` as `provider_kind`. */
        fun providerKind(vendor: String): ProviderKind = when (vendor) {
            CloudProviders.CLAUDE_CODE, CloudProviders.CLAUDE -> ProviderKind.Claude
            CloudProviders.ANTHROPIC -> ProviderKind.Anthropic
            CloudProviders.OPENAI -> ProviderKind.OpenAi
            CloudProviders.CODEX -> ProviderKind.Codex
            CloudProviders.GROK -> ProviderKind.Grok
            CloudProviders.BEDROCK, CloudProviders.AWS_KEYS -> ProviderKind.Bedrock
            else -> ProviderKind.Other
        }
    }
}
