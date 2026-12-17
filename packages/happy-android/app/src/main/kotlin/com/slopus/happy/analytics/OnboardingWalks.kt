package com.slopus.happy.analytics

import com.slopus.happy.agent.CloudProviders
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingPlan

/**
 * A Happy Cloud server's onboarding as analytics follows it on this phone,
 * by connection: each gate's `onboarding_gate_viewed` as it comes to the
 * screen, its `_blocked` as the person can't pass it, its `_completed`
 * once the server says it is done or skipped, timed from that view, and
 * the walk's `onboarding_completed`, timed from its first view. In memory
 * only: a walk the app is killed in starts its clock again. Kept only
 * while analytics is on ([generation], null while off or not yet
 * settled), under the generation it began in: nothing of a walk seen with
 * analytics off is ever sent, and [clear] drops everything as it goes off.
 * Each event goes as its connection's ([record]'s second argument).
 */
class OnboardingWalks(
    private val generation: () -> Long?,
    private val record: (AnalyticsEvent, connectionId: String) -> Unit,
) {
    private class Walk(val generation: Long, val startedAt: Long) {
        /** Each gate viewed and still open then, by id: when. */
        val open = HashMap<String, Long>()
        /** This phone showed an organization's gate in this walk. */
        var organization = false
        /** The provider whose account the inference gate connected last; null for none. */
        var provider: ProviderKind? = null
        /** The gates blocked as told since their last arrival, by id: told again only once they let the person pass. */
        val blocked = HashSet<String>()
        /** The gates whose `_completed` went: once per walk. */
        val completed = HashSet<String>()
    }

    private val walks = HashMap<String, Walk>()

    /** [connectionId]'s walk under the generation on now ([start] one when there is none); null while analytics is off. */
    private fun walk(connectionId: String, now: Long?): Walk? {
        val generation = generation()
        if (generation == null) {
            walks.clear()
            return null
        }
        walks[connectionId]?.let { if (it.generation == generation) return it else walks.remove(connectionId) }
        return now?.let { Walk(generation, it).also { walk -> walks[connectionId] = walk } }
    }

    /** Analytics went off: every walk is forgotten. */
    @Synchronized
    fun clear() {
        walks.clear()
    }

    /**
     * [gate] came to the screen of [connectionId]'s walk: an arrival, its
     * timer from now. False, nothing kept, while analytics is off.
     */
    @Synchronized
    fun viewed(connectionId: String, gate: OnboardingGate, now: Long): Boolean {
        val walk = walk(connectionId, now) ?: return false
        val part = part(gate)
        if (part == OnboardingPart.Organization) walk.organization = true
        if (gate.status == OnboardingGate.Status.Open || gate.status == OnboardingGate.Status.Unavailable) walk.open[gate.id] = now
        walk.blocked.remove(gate.id)
        record(AnalyticsEvent.OnboardingGateViewed(gateId(gate), part, gate.requirement == OnboardingGate.Requirement.Required), connectionId)
        return true
    }

    /**
     * The [stance] the person has on [gate], the one on screen, as it is
     * now: its `_blocked` each time it goes from letting them pass to
     * holding them (on its arrival too); staying blocked tells nothing more.
     */
    @Synchronized
    fun stance(connectionId: String, gate: OnboardingGate, stance: OnboardingPlan.Stance?) {
        val walk = walk(connectionId, null) ?: return
        val block = when (stance) {
            OnboardingPlan.Stance.WaitForAdmin -> GateBlock.WaitingOnOwner
            OnboardingPlan.Stance.Unavailable -> GateBlock.Unavailable
            OnboardingPlan.Stance.Update -> GateBlock.UpdateRequired
            OnboardingPlan.Stance.Act, null -> null
        }
        if (block == null) {
            walk.blocked.remove(gate.id)
            return
        }
        if (!walk.blocked.add(gate.id)) return
        record(AnalyticsEvent.OnboardingGateBlocked(gateId(gate), block), connectionId)
    }

    /** The inference gate connected an account of [vendor] (a connection's `vendor`): it is saved. */
    @Synchronized
    fun connected(connectionId: String, vendor: String) {
        walk(connectionId, null)?.provider = providerKind(vendor)
    }

    /**
     * [gate] as the server answers now: its `_completed` the first time it
     * is done or skipped after it was viewed open (so never one done before
     * the walk), once per walk, timed from its latest arrival.
     */
    @Synchronized
    fun changed(connectionId: String, gate: OnboardingGate, now: Long) {
        val skipped = when (gate.status) {
            OnboardingGate.Status.Done -> false
            OnboardingGate.Status.Skipped -> true
            else -> return
        }
        ended(connectionId, gate, skipped, now)
    }

    /**
     * The server took what [gate] asks for from this phone: the profile's
     * name, saved (`PATCH /v0/profile` answered). Done as [changed] would
     * have it, once per walk: the step leaves on that answer ([OnboardingFlow]'s
     * `passed`), so a read saying the gate is done may come only after the
     * walk has moved on, or never be read while the walk is on screen.
     */
    @Synchronized
    fun done(connectionId: String, gate: OnboardingGate, now: Long) = ended(connectionId, gate, skipped = false, now)

    private fun ended(connectionId: String, gate: OnboardingGate, skipped: Boolean, now: Long) {
        val walk = walk(connectionId, null) ?: return
        val viewedAt = walk.open.remove(gate.id) ?: return
        if (!walk.completed.add(gate.id)) return
        val id = gateId(gate)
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
     * [landsOn]: the walk's end. Its part is the organization's when this
     * phone showed an organization's gate in the walk.
     */
    @Synchronized
    fun completed(connectionId: String, landsOn: LandsOn, now: Long, chatFirst: com.slopus.happy.onboarding.ChatFirst? = null) {
        val walk = walk(connectionId, null)
        walks.remove(connectionId)
        if (generation() == null) return
        val part = if (walk?.organization == true) OnboardingPart.Organization else OnboardingPart.Person
        val assignment = chatFirst?.let { value ->
            val model = ChatFirstModel.entries.firstOrNull { it.wire == value.model } ?: return@let null
            val prompt = ChatFirstPrompt.entries.firstOrNull { it.wire == value.prompt } ?: return@let null
            ChatFirstAssignment(model, prompt, value.version)
        }
        record(AnalyticsEvent.OnboardingCompleted(part, landsOn, walk?.let { DurationBucket.of(now - it.startedAt) }, assignment), connectionId)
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

/** A gate as analytics names it: the phone's own Continue on your computer is the computer step. */
private fun gateId(gate: OnboardingGate): OnboardingGateId =
    if (gate.kind is OnboardingGate.Kind.ContinueOnComputer) OnboardingGateId.Computer else OnboardingGateId.of(gate.id)
