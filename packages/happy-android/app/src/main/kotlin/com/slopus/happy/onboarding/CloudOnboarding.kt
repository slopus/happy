package com.slopus.happy.onboarding

import com.slopus.happy.chat.arr
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import kotlinx.serialization.json.JsonObject

/**
 * `GET /v0/onboarding` on a Happy Cloud server (T09's contract v6): the
 * gates it holds the person to, in the order the flow shows them. Gates are
 * read live and nothing latches: a gate made required later blocks again
 * and [finished] turns false. [finished] is the server's: nothing blocks
 * the person and no optional gate is still open for them to take.
 */
data class CloudOnboarding(
    val finished: Boolean,
    /** The IDs of the gates that block the person. */
    val blocking: List<String> = emptyList(),
    val gates: List<OnboardingGate> = emptyList(),
    /** The team's owners, named on "waiting for your admin". */
    val owners: List<String> = emptyList(),
    /** Read from a server without gates ([parse]): no flow at all. */
    val legacy: Boolean = false,
    /** The server's Chief of Staff (`steps.chiefOfStaff`); null where it has none or doesn't say. */
    val chiefOfStaff: ChiefOfStaff? = null,
    /** Absent on older deployments. This answer belongs to this sign-in alone. */
    val desktopHandoff: DesktopHandoff? = null,
    /**
     * The person finished the signup chat with Happy's agent (`interview.completed`), which set the server up
     * with them: completing lands them in their Chief of Staff with no intro page between ([OnboardingApi.complete]).
     */
    val interviewed: Boolean = false,
    /** Whose face that chat had (`interview.avatar`), for analytics; null without one. */
    val interviewAvatar: ChatAvatar? = null,
) {
    fun gate(id: String): OnboardingGate? = gates.firstOrNull { it.id == id }

    /**
     * The person already has a computer: Happy Desktop signed in to this server, as the server says,
     * else (a server that doesn't say) one of their own computers running work. Nothing to set up.
     */
    val hasDesktop: Boolean get() = desktopHandoff?.desktop
        ?: (gates.firstNotNullOfOrNull { it.kind as? OnboardingGate.Kind.Computer }?.own == true)

    /** Only this sign-in's redeemed pair may finish silently after an interrupted approval. */
    val canFinishPair: Boolean get() = desktopHandoff?.let { it.state == DesktopHandoff.State.None && it.pairRedeemed && !it.required } == true &&
        blocking.isEmpty() && gates.none { it.blocking }

    /**
     * Onboarding is finished and the person's Chief of Staff waits for its first prompt: the walk ends on
     * its intro page ([Screen.Intro]), whose Start sends it ([OnboardingApi.startChief]).
     */
    val introducesChief: Boolean get() = !legacy && finished && chiefOfStaff?.started == false

    /**
     * Its conversation, and whether the reader may send to it: the server's creator lands in it once onboarding is done, where they may.
     * [started]: the person's first prompt has been sent to it; an older server doesn't say, which is true.
     */
    data class ChiefOfStaff(val agentId: String?, val canTalk: Boolean, val started: Boolean = true)

    companion object {
        /**
         * The events after which it is read again; the app coming back to
         * the foreground reads it too (a sign-in on another phone sends nothing).
         */
        val REFRESH_EVENTS = setOf(
            "onboarding.updated", "profile.updated", "bot.updated", "config.updated", "plugins.changed",
            "invite.created", "member.updated", "member.removed",
            // What a person's teams grant decides which gates are theirs to complete.
            "team.created", "team.updated", "team.removed",
        )

        fun parse(json: JsonObject): CloudOnboarding {
            // FALLBACK (servers deployed before gates): no `gates`, no flow. The
            // name is still asked at sign-in (profile_required), and home is as it
            // was. Delete once every server answers with gates.
            val handoff = json["desktopHandoff"]?.let { DesktopHandoff.parse(requireNotNull(it.obj)) }
            if (handoff != null) {
                // Dropping a malformed gate or blocker could authorize recovery on an incomplete answer.
                requireNotNull(json["gates"].arr).forEach { gate ->
                    require(!gate.obj?.get("id").str.isNullOrBlank())
                    gate.obj?.get("blocking")?.let { requireNotNull(it.bool) }
                }
                json["blocking"]?.let { requireNotNull(it.strings) }
                json["finished"]?.let { requireNotNull(it.bool) }
            }
            val gates = json["gates"].arr ?: return CloudOnboarding(finished = true, legacy = true)
            return CloudOnboarding(
                // v5: `finished`; a server before it says only `completed`.
                finished = json["finished"].bool ?: json["completed"].bool ?: false,
                blocking = json["blocking"].strings.orEmpty(),
                desktopHandoff = handoff,
                interviewed = json["interview"].obj?.get("completed").bool == true,
                interviewAvatar = json["interview"].obj?.takeIf { it["completed"].bool == true }?.let { ChatAvatar.from(it["avatar"].str) },
                gates = gates.mapNotNull { it.obj?.let(OnboardingGate::parse) }.filter { it.id !in OnboardingGate.RETIRED },
                owners = json["owners"].arr.orEmpty().mapNotNull { it.obj?.get("name").str?.trim()?.takeIf(String::isNotEmpty) },
                chiefOfStaff = json["steps"].obj?.get("chiefOfStaff").obj?.let {
                    ChiefOfStaff(it["agentId"].str, it["canTalk"].bool ?: false, it["started"].bool ?: true)
                },
            )
        }
    }
}

/** One step the server holds the person to. */
data class OnboardingGate(
    val id: String,
    val scope: Scope = Scope.Member,
    val requirement: Requirement = Requirement.Optional,
    val status: Status = Status.Open,
    /** The server's: required, and open or not yet able to be told. */
    val blocking: Boolean = requirement == Requirement.Required && (status == Status.Open || status == Status.Unavailable),
    /** Whether the person's role lets them complete it. */
    val canComplete: Boolean = true,
    val kind: Kind,
) {
    enum class Scope { Member, Server }
    enum class Requirement { Optional, Required }
    enum class Status { Done, Open, Skipped, Unavailable }

    /** What the gate asks, with what its screen needs. [Kind.Unknown]: one this app can't show (newer, or unreadable). */
    sealed interface Kind {
        data object Profile : Kind
        /** [connected]: the team's or the person's own providers; [freeModel]: the operator's free model runs meanwhile. */
        /**
         * [found]: the person's own computers whose last look found sign-ins to import (`data.found`), by id, each with
         * its name where it has one ([com.slopus.happy.agent.InferenceDiscovery]).
         */
        data class Inference(val connected: List<String>, val freeModel: Boolean, val found: Map<String, String?> = emptyMap()) : Kind
        /** The plugins asked for; with none required, any one active completes it. */
        data class Plugins(val required: List<String>, val plugins: List<Plugin>) : Kind {
            data class Plugin(val id: String, val name: String, val required: Boolean, val active: Boolean)
        }
        /**
         * One of the person's computers runs their agents' work: added on a computer, so a phone passes it over
         * ([OnboardingPlan.passesOver]). [own]: one of the person's own computers runs work now. [mine]: the
         * person's own computers, by id, each with its name where it has one: what the AI step looks on for
         * sign-ins to import ([com.slopus.happy.agent.InferenceDiscovery]).
         */
        data class Computer(val own: Boolean = false, val mine: Map<String, String?> = emptyMap()) : Kind
        data class Teammates(val invited: Boolean, val members: Int) : Kind
        /**
         * One of the person's phones or tablets has reported itself (`PUT /v0/environment`): this phone does as it
         * signs in, so a phone passes it over ([OnboardingPlan.passesOver]). The stores' pages, where the server names them.
         */
        data class MobileApp(val appStoreUrl: String?, val playStoreUrl: String?) : Kind
        /** Turn on notifications: done once the person consents ([consent]), on any of their devices. */
        data class Notifications(val registered: Boolean, val consent: NotificationConsent = NotificationConsent.Unasked) : Kind
        /**
         * A card on file for the server (`hasPaymentMethod`), added on Stripe's
         * page; only an owner (`payments.manage`) can. Any credit for it is the
         * server's promotion ([com.slopus.happy.agent.Promotion.CARD_BONUS]), read as the step shows.
         */
        data object PaymentMethod : Kind
        /**
         * Credit bought for the server (`hasCredit`): Add credit, a top-up on
         * Stripe's page that pays for Happy Inference; only an owner
         * (`payments.manage`) can. [amounts] in [currency]'s minor units, in
         * the server's order; [requiredForInference]: the team runs on Happy
         * Inference with no credit, so the gate is required.
         */
        data class Payment(
            val amounts: List<Long> = STANDARD,
            val currency: String = "usd",
            val requiredForInference: Boolean = false,
            val hasCredit: Boolean = false,
            val hasPaymentMethod: Boolean = false,
        ) : Kind {
            /** The amount chosen when the step opens: $10 where offered, else the middle one. */
            val initial: Long get() = if (PREFERRED in amounts) PREFERRED else amounts[amounts.size / 2]

            companion object {
                /** What a server that names no amounts offers. */
                val STANDARD = listOf(500L, 1000L, 2000L)
                const val PREFERRED = 1000L
            }
        }
        /**
         * The phone's own step, never the server's ([CloudOnboarding.withComputerStep]):
         * sign Happy on a computer in from this phone. [aiLinked] means
         * no required inference is left to set up on the computer.
         */
        data class ContinueOnComputer(val aiLinked: Boolean) : Kind
        data object Unknown : Kind
    }

    /** Add a card ([Kind.PaymentMethod]) or Add credit ([Kind.Payment]). */
    val payment: Boolean get() = kind == Kind.PaymentMethod || kind is Kind.Payment

    /** Still the person's to see to: it blocks them, or it is optional, open, and theirs to take. */
    val pending: Boolean get() = blocking || (requirement == Requirement.Optional && status == Status.Open && canComplete)

    companion object {
        /**
         * Gates the server no longer has, which one deployed before their
         * removal may still send: never a step. `avatar`: the photo is an
         * optional field of the profile step. `adminBot`: the Chief of Staff
         * is no longer named during onboarding (desktop removed it too).
         */
        val RETIRED = setOf("avatar", "adminBot")

        /** Continue on your computer's id ([Kind.ContinueOnComputer]): the phone's, so no server gate has it. */
        const val CONTINUE_ON_COMPUTER = "phone.continueOnComputer"

        fun parse(json: JsonObject): OnboardingGate? {
            val id = json["id"].str ?: return null
            val blocking = json["blocking"].bool ?: false
            val scope = when (json["scope"].str) { "member" -> Scope.Member; "server" -> Scope.Server; else -> null }
            val requirement = when (json["requirement"].str) { "optional" -> Requirement.Optional; "required" -> Requirement.Required; else -> null }
            val status = when (json["status"].str) {
                "done" -> Status.Done
                "open" -> Status.Open
                "skipped" -> Status.Skipped
                "unavailable" -> Status.Unavailable
                else -> null
            }
            val data = json["data"].obj ?: JsonObject(emptyMap())
            // A gate whose words this app doesn't know can't be shown; a blocking one still holds the person.
            val kind = if (scope == null || requirement == null || status == null) Kind.Unknown else kind(id, data)
            return OnboardingGate(
                id = id,
                scope = scope ?: Scope.Server,
                requirement = requirement ?: if (blocking) Requirement.Required else Requirement.Optional,
                status = status ?: if (blocking) Status.Open else Status.Unavailable,
                blocking = blocking,
                canComplete = json["canComplete"].bool ?: false,
                kind = kind,
            )
        }

        private fun kind(id: String, data: JsonObject): Kind = when (id) {
            "profile" -> Kind.Profile
            "computer" -> Kind.Computer(
                data["own"].bool ?: false,
                // Only the person's own and the team's shared ones are listed; a private one is theirs.
                data["computers"].arr.orEmpty().mapNotNull { it.obj }.filter { it["access"].str == "private" }
                    .mapNotNull { c -> c["id"].str?.let { id -> id to c["name"].str?.takeIf(String::isNotBlank) } }.toMap(),
            )
            "inference" -> Kind.Inference(
                data["connected"].strings.orEmpty(), data["freeModel"].bool ?: false,
                data["found"].arr.orEmpty().mapNotNull { it.obj }.mapNotNull { f -> f["computerId"].str?.let { id -> id to f["computer"].str?.takeIf(String::isNotBlank) } }.toMap(),
            )
            "plugins" -> Kind.Plugins(
                data["required"].strings.orEmpty(),
                data["plugins"].arr.orEmpty().mapNotNull { it.obj }.mapNotNull { p ->
                    val pluginId = p["id"].str ?: return@mapNotNull null
                    Kind.Plugins.Plugin(pluginId, p["name"].str ?: pluginId, p["required"].bool ?: false, p["active"].bool ?: false)
                },
            )
            "teammates" -> Kind.Teammates(data["invited"].bool ?: false, data["members"].num?.toInt() ?: 1)
            "mobileApp" -> Kind.MobileApp(data["appStoreUrl"].str, data["playStoreUrl"].str)
            "notifications" -> Kind.Notifications(data["registered"].bool ?: false, NotificationConsent.parse(data["consent"].str))
            "paymentMethod" -> Kind.PaymentMethod
            "payment" -> Kind.Payment(
                amounts = data["amounts"].arr.orEmpty().mapNotNull { it.long }
                    .filter { it > 0 }.ifEmpty { Kind.Payment.STANDARD },
                currency = data["currency"].str?.lowercase()?.takeIf(String::isNotEmpty) ?: "usd",
                requiredForInference = data["requiredForInference"].bool ?: false,
                hasCredit = data["hasCredit"].bool ?: false,
                hasPaymentMethod = data["hasPaymentMethod"].bool ?: false,
            )
            else -> Kind.Unknown
        }
    }
}

/**
 * The walk's notifications gate: the onboarding agent asks for notifications in its chat, with the step's card, and
 * nowhere else (Steve, 2026-12-21), so the walk passes the gate over unless it holds the person back; finishing skips
 * it. Whether the phone allowed them before says nothing of the step.
 */
fun CloudOnboarding.withNotificationsInChat(): CloudOnboarding =
    copy(gates = gates.filterNot { it.kind is OnboardingGate.Kind.Notifications && !it.blocking })

/** Google Play's page for Happy, as the mobileApp gate names it; null where the server names none. */
val CloudOnboarding.playStoreUrl: String? get() = gates.firstNotNullOfOrNull { it.kind as? OnboardingGate.Kind.MobileApp }?.playStoreUrl

/**
 * The server takes no payments now (`GET /v0/payments` says `enabled: false`), yet still reports both payment
 * gates as ones the person can complete: Add a card and Add credit are passed over unless one holds the person back.
 */
fun CloudOnboarding.withPaymentsOff(off: Boolean): CloudOnboarding =
    if (!off) this else copy(gates = gates.filterNot { it.payment && !it.blocking })

/** An open payment gate the person could stand on: whether to ask `GET /v0/payments` if payments are on. */
val CloudOnboarding.asksPayments: Boolean get() = gates.any { it.payment && it.pending }

/** How far this phone has taken Continue on your computer for a server ([CloudOnboardingMarks.computerStep]). */
enum class ComputerStepMark { SignedIn, Skipped }

/**
 * The phone pairs last. A live handoff supersedes old, server-wide phone marks, even a SignedIn
 * from a prior login. Only servers without the handoff contract infer readiness from providers.
 */
fun CloudOnboarding.withComputerStep(mark: ComputerStepMark?): CloudOnboarding {
    // One already signed in is set up there, as the server's gates say.
    if (legacy || hasDesktop || gates.any { it.id == OnboardingGate.CONTINUE_ON_COMPUTER }) return this
    val handoff = desktopHandoff
    if (handoff != null && (handoff.state != DesktopHandoff.State.None || handoff.pairRedeemed && !handoff.required)) return this
    if (handoff == null && (finished || gates.none { it.kind is OnboardingGate.Kind.Inference || it.kind is OnboardingGate.Kind.Plugins })) return this
    val inference = gates.firstOrNull { it.kind is OnboardingGate.Kind.Inference }
    val linked = if (handoff != null) !handoff.required else inference == null || !inference.blocking &&
        (inference.status == OnboardingGate.Status.Done || (inference.kind as? OnboardingGate.Kind.Inference)?.connected?.isNotEmpty() == true)
    val step = OnboardingGate(
        id = OnboardingGate.CONTINUE_ON_COMPUTER,
        scope = OnboardingGate.Scope.Member,
        requirement = if (linked) OnboardingGate.Requirement.Optional else OnboardingGate.Requirement.Required,
        status = when (mark.takeIf { handoff == null }) {
            ComputerStepMark.SignedIn -> OnboardingGate.Status.Done
            // A skip stands only while it may: with no AI linked, the step is the way on.
            ComputerStepMark.Skipped -> if (linked) OnboardingGate.Status.Skipped else OnboardingGate.Status.Open
            null -> OnboardingGate.Status.Open
        },
        // Never the server's word that the person is held: the walk's ✕ still closes onto home.
        blocking = false,
        canComplete = true,
        kind = OnboardingGate.Kind.ContinueOnComputer(linked),
    )
    return copy(gates = gates + step)
}

/**
 * Where a Happy Cloud server's onboarding stands on a phone, as iOS's
 * OnboardingPlan: desktop's flow (happy-desktop
 * `happyAgentOnboardingFlowDerive`) over the gates a phone shows, so the
 * steps and their order are desktop's. A phone passes over what is
 * only done on a computer, and what it does by being here ([passesOver]:
 * adding a computer, getting the app): never a step, never waited on.
 *
 * The gate on screen stays there after it turns done until the person
 * continues ([pinned]), so a step finished in the background still says so
 * before it goes; [passed] is what they have left behind on this walk.
 */
data class OnboardingPlan(
    /** The gates a phone shows, in the server's order. */
    val gates: List<OnboardingGate>,
    /**
     * The steps the progress bar counts, in the server's order: every gate
     * the person can stand on, finished or not, so it is the same after a
     * restart as before.
     */
    val sequence: List<String>,
    /** The gate on screen; null once nothing is left to show. */
    val current: OnboardingGate?,
    val stance: Stance?,
    /** A required step is still open, so the server refuses work until it is done: setup can't be put away for later. */
    val blocked: Boolean,
    /** The owners' names, for someone waiting on one of them. */
    val owners: List<String>,
    /** Read from a server without gates: never completed. */
    val legacy: Boolean,
) {
    /** What the person can do about the gate on screen. */
    enum class Stance {
        Act,
        /** It holds them back, and only someone else can complete it. */
        WaitForAdmin,
        /** It holds them back, and only a newer app can show it. */
        Update,
        /** The server can't evaluate it yet. */
        Unavailable,
    }

    /** The gate on screen is done or skipped: Continue leaves it. */
    val currentDone: Boolean get() = current?.let { it.status == OnboardingGate.Status.Done || it.status == OnboardingGate.Status.Skipped } ?: false

    /** Skip for now: an optional gate still open that the person can do. */
    val skippable: Boolean get() = current?.let {
        it.requirement == OnboardingGate.Requirement.Optional && it.status == OnboardingGate.Status.Open && it.canComplete
    } ?: false

    /** How far along the steps are, from 0 to 1: the ones done or skipped. */
    val progress: Float get() {
        if (sequence.isEmpty()) return 1f
        val done = gates.count { it.id in sequence && (it.status == OnboardingGate.Status.Done || it.status == OnboardingGate.Status.Skipped) }
        return done.toFloat() / sequence.size
    }

    companion object {
        fun of(onboarding: CloudOnboarding, passed: Set<String> = emptySet(), pinned: String? = null): OnboardingPlan {
            val gates = onboarding.gates.filter { !passesOver(it) }
            // A server that says nothing is left shows nothing new; the gate on
            // screen still stays until the person leaves it. A gate that blocks
            // shows whether or not it was passed: the server decides.
            val current = gates.firstOrNull { it.id == pinned }
                ?: if (onboarding.finished) null else gates.firstOrNull { shown(it) && it.id !in passed } ?: gates.firstOrNull { it.blocking }
            val sequence = gates.filter { stop(it) || it.id == current?.id }.map { it.id }
            return OnboardingPlan(
                gates = gates,
                sequence = sequence,
                current = current,
                stance = current?.let(::stance),
                blocked = gates.any { it.blocking },
                owners = onboarding.owners,
                legacy = onboarding.legacy,
            )
        }

        /**
         * Done on a computer, so a phone never shows or waits on it: adding a
         * computer. Getting the app is done by this phone itself, which
         * reports itself as it signs in ([com.slopus.happy.agent.UserEnvironmentRuntime]);
         * Turn on notifications is its own gate. Both payment gates are steps here: Steve decided on
         * 2026-12-15 that Cloud onboarding asks owners to add a card (for the
         * server's credit promotion), and on 2026-12-16 that it shows the
         * top-up too (Add credit, paid on Stripe's page, required while the
         * team runs on Happy Inference with no credit), on Android in every
         * country, accepting Google Play's billing-policy risk for both.
         */
        fun passesOver(gate: OnboardingGate): Boolean = gate.kind is OnboardingGate.Kind.Computer || gate.kind is OnboardingGate.Kind.MobileApp

        /**
         * Whether the person can stand on this gate: one that holds them
         * back always is; otherwise one they can act on and the server can
         * tell. An optional gate this app doesn't know is not.
         */
        private fun stop(gate: OnboardingGate): Boolean = when {
            gate.blocking -> true
            gate.kind == OnboardingGate.Kind.Unknown -> false
            else -> gate.canComplete && gate.status != OnboardingGate.Status.Unavailable
        }

        /** Whether the flow puts it in front of the person on its own: it holds them back, or it is still open. */
        private fun shown(gate: OnboardingGate): Boolean = stop(gate) && (gate.blocking || gate.status == OnboardingGate.Status.Open)

        private fun stance(gate: OnboardingGate): Stance = when {
            gate.kind == OnboardingGate.Kind.Unknown -> Stance.Update
            gate.status == OnboardingGate.Status.Unavailable -> Stance.Unavailable
            !gate.canComplete && gate.status != OnboardingGate.Status.Done -> Stance.WaitForAdmin
            else -> Stance.Act
        }
    }
}

/**
 * Whether the person wants notifications on a server: one value per server and member, shared by every device of
 * theirs. Given on any of them (the onboarding chat's notifications card, on a computer too), each phone asks its OS
 * for permission the next time it shows ([com.slopus.happy.push.NotificationConsentPromptEffect]).
 */
enum class NotificationConsent(val wire: String) {
    Granted("granted"), Declined("declined"), Unasked("unasked");

    companion object {
        /** Its change, as the server publishes it to the person. */
        const val EVENT = "notifications.consent.updated"

        /** A value this build doesn't know reads as not asked. */
        fun parse(wire: String?): NotificationConsent = entries.firstOrNull { it.wire == wire } ?: Unasked
    }
}

/** The person's consent as [this] says it, from its notifications gate; null where it has none. */
val CloudOnboarding.notificationConsent: NotificationConsent?
    get() = (gate("notifications")?.kind as? OnboardingGate.Kind.Notifications)?.consent
