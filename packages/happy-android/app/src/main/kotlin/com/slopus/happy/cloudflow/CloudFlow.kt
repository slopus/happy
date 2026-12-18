package com.slopus.happy.cloudflow

/*
 * Happy Cloud's connect flow: one state machine for every client (iOS,
 * Android, desktop), from Happy Cloud's sign-in to a server opened, or held
 * on the waitlist.
 *
 * This file is `packages/happy-cloud-flow/CloudFlow/Model.lean` ported line
 * for line: the same 16 screens, 14 events, 7 results and 9 effects, and
 * the same branches in the same order. The Lean model, with its proofs, is
 * the source of truth; `CloudFlowVectorsTest` replays every trace of
 * `packages/happy-cloud-flow/vectors/cloud_flow.json` against [step]. A
 * change to the flow starts in the model, never here.
 *
 * Nothing of Android, Compose, coroutines or the network is in it. A
 * server ([S]), a name ([N]) and a pass ([P]) are whatever the client
 * keeps for them (numbers in the vectors); [A] is the account that
 * travels with a [Home], which [step] carries and never reads.
 *
 * The rules that keep it sound:
 *
 * - One wait, one ticket. An effect that will answer later carries a
 *   ticket. A screen that waits holds the ticket it waits for. An answer
 *   with any other ticket changes nothing: a reply to a screen the person
 *   left, or to an account they signed out of, cannot move, save or open
 *   anything.
 * - Tickets are never reused, so an old answer never matches a new wait.
 * - What is saved or opened comes only from [step]. [Effect.Keep] (a
 *   waitlisted server saved on the device) and [Effect.Open] are effects
 *   of the step that took the answer; the network code never does either
 *   on its own. You're on the waitlist shows only once [Effect.Keep] has
 *   answered that the sign-in is stored.
 * - Nothing is derived twice. Whether the name form reserves or creates is
 *   [Home.waitlist] of the list just read ([form]), and where Back goes is
 *   whether that list has a server ([leave]). Neither is stored beside the
 *   list, so neither can disagree with it.
 */

/** Names one effect waiting for its answer. */
typealias Ticket = Int

/** What a server says of the account: `GET /v0/server/access`. */
enum class Access { Active, Waitlisted, Banned }

/**
 * One answer of `GET /v1/servers`: the account's servers, and whether a
 * server it creates now starts on the waitlist. Its [account] (the email)
 * travels with it, so no screen shows another account's.
 */
data class Home<out S, out A>(
    val waitlist: Boolean,
    val servers: kotlin.collections.List<S>,
    val account: A,
    /**
     * A server this account creates now starts with the onboarding chat in
     * place of the name form (`onboarding_chat`): the operator's setting, for
     * an account with servers only where it says accounts that have servers
     * get the chat too.
     */
    val chat: Boolean = false,
    /** The servers whose onboarding chat is still open (`onboarding_chat_open`). */
    val chats: kotlin.collections.List<S> = emptyList(),
)

/** This home with [s] in it: a server just made is in the list at once. */
fun <S, A> Home<S, A>.having(s: S): Home<S, A> = if (s in servers) this else copy(servers = servers + s)

/** This home with [s] in it and its chat open: a temporary server just made. */
fun <S, A> Home<S, A>.chatting(s: S): Home<S, A> = having(s).copy(chats = if (s in chats) chats else chats + s)

/** This home once the chat of [s] completed and named it [renamed]: the server under its real name, its chat no longer open. */
fun <S, A> Home<S, A>.renamed(s: S, renamed: S): Home<S, A> = copy(servers = servers.filter { it != s } + renamed, chats = chats.filter { it != s })

/** Every server of the list is one whose chat is open: the list itself has nothing to show. */
val Home<*, *>.onlyChats: Boolean get() = servers.all { it in chats }

/** Why a name wasn't taken on. */
enum class Problem {
    /** Another account's. */
    Taken,

    /** The API's own refusal: one server per account while the waitlist is on, an invalid name. */
    Refused,

    /** Not answered: offline, a timeout. */
    Failed,
}

/**
 * What is on screen. `home` is null only for a kept waitlisted server
 * opened on its own (the switcher's Waitlist row), where no account's
 * list is under it.
 */
sealed interface Screen<out S, out N, out A> {
    /** Not on screen. */
    data object Closed : Screen<Nothing, Nothing, Nothing>

    /** The welcome, with its sign-in. */
    data object SignedOut : Screen<Nothing, Nothing, Nothing>

    /** Signed in, the list being read. */
    data class Loading(val t: Ticket) : Screen<Nothing, Nothing, Nothing>

    /** The list couldn't be read: Try again. */
    data object LoadFailed : Screen<Nothing, Nothing, Nothing>

    /** Your servers; [reload] while it is being read again. */
    data class List<out S, out A>(val home: Home<S, A>, val reload: Ticket?) : Screen<S, Nothing, A>

    /** The name form: Reserve server handle, or Create your server ([form]). */
    data class Naming<out S, out A>(val home: Home<S, A>, val problem: Problem?) : Screen<S, Nothing, A>

    /** The name sent. */
    data class Creating<out S, out N, out A>(val home: Home<S, A>, val name: N, val t: Ticket) : Screen<S, N, A>

    /** No server and the chat on: a temporary server being made. */
    data class CreatingChat<out S, out A>(val home: Home<S, A>, val t: Ticket) : Screen<S, Nothing, A>

    /**
     * The onboarding chat of [server], full screen. Its transcript and input
     * are the chat's own, read and sent outside the flow; the flow hears only
     * that it completed.
     */
    data class Chatting<out S, out A>(val home: Home<S, A>, val server: S) : Screen<S, Nothing, A>

    /** Connecting: the server asked whether the account may use it. */
    data class Connecting<out S, out A>(val home: Home<S, A>?, val server: S, val t: Ticket) : Screen<S, Nothing, A>

    /** Connecting: let in, the device signing in (the member's profile, if asked for). */
    data class Entering<out S, out A>(val home: Home<S, A>?, val server: S, val t: Ticket) : Screen<S, Nothing, A>

    /** Connecting: on the waitlist, the sign-in being saved on the device. */
    data class Keeping<out S, out A>(val home: Home<S, A>?, val server: S, val t: Ticket) : Screen<S, Nothing, A>

    /** Connecting didn't go through: Try again. */
    data class Failed<out S, out A>(val home: Home<S, A>?, val server: S) : Screen<S, Nothing, A>

    /** You're on the waitlist; [asking] while the server is being asked again. */
    data class Reserved<out S, out A>(val home: Home<S, A>?, val server: S, val asking: Ticket?) : Screen<S, Nothing, A>

    /** This server is unavailable. */
    data class Banned<out S, out A>(val home: Home<S, A>?, val server: S) : Screen<S, Nothing, A>

    /** The server is open; the flow is over. */
    data class Entered<out S>(val server: S) : Screen<S, Nothing, Nothing>
}

/**
 * An answer from the network. Every effect with a ticket is answered
 * exactly once, within its time limit; a timeout is [Failed].
 */
sealed interface Result<out S, out P, out A> {
    data class Home<out S, out A>(val home: com.slopus.happy.cloudflow.Home<S, A>) : Result<S, Nothing, A>

    data class Created<out S>(val server: S) : Result<S, Nothing, Nothing>

    data class Rejected(val problem: Problem) : Result<Nothing, Nothing, Nothing>

    data class Admitted<out P>(val access: Access, val pass: P) : Result<Nothing, P, Nothing>

    /**
     * The device is signed in to the server and the connection saved
     * ([Effect.Enter]), or the waitlisted server's sign-in is saved
     * ([Effect.Keep]).
     */
    data object Ready : Result<Nothing, Nothing, Nothing>

    data object Failed : Result<Nothing, Nothing, Nothing>

    /** The account's session ended. */
    data object Expired : Result<Nothing, Nothing, Nothing>
}

sealed interface Event<out S, out N, out P, out A> {
    /** The flow comes on screen; [account]: a live session is held. */
    data class Opened(val account: Boolean) : Event<Nothing, Nothing, Nothing, Nothing>

    /** A kept waitlisted server's own screen (the switcher's row). */
    data class OpenedKept<out S>(val server: S) : Event<S, Nothing, Nothing, Nothing>

    /** The flow is taken off screen without a choice made: Close, another flow in its place. */
    data object Dismissed : Event<Nothing, Nothing, Nothing, Nothing>

    data object SignedIn : Event<Nothing, Nothing, Nothing, Nothing>

    data object Back : Event<Nothing, Nothing, Nothing, Nothing>

    /** Try again. */
    data object Retry : Event<Nothing, Nothing, Nothing, Nothing>

    data class ServerTapped<out S>(val server: S) : Event<S, Nothing, Nothing, Nothing>

    /** The list's +. */
    data object CreateTapped : Event<Nothing, Nothing, Nothing, Nothing>

    data class Submitted<out N>(val name: N) : Event<Nothing, N, Nothing, Nothing>

    /** The chat's Complete answered: the server, under the real name the chat gave it. */
    data class ChatCompleted<out S>(val server: S) : Event<S, Nothing, Nothing, Nothing>

    /** Use another account. */
    data object AnotherAccount : Event<Nothing, Nothing, Nothing, Nothing>

    /**
     * The account's session was found ended by something outside the
     * flow's own effects: the name check as the person types.
     */
    data object SessionEnded : Event<Nothing, Nothing, Nothing, Nothing>

    /** Time to ask again: the screen appeared, its timer fired, the app came back. */
    data object Tick : Event<Nothing, Nothing, Nothing, Nothing>

    data class Answer<out S, out P, out A>(val t: Ticket, val result: Result<S, P, A>) : Event<S, Nothing, P, A>
}

sealed interface Effect<out S, out N, out P> {
    /** `GET /v1/servers`. */
    data class Load(val t: Ticket) : Effect<Nothing, Nothing, Nothing>

    /** `POST /v1/servers`; repeating it for a server the account made answers that server. */
    data class Create<out N>(val name: N, val t: Ticket) : Effect<Nothing, N, Nothing>

    /** `POST /v1/servers {onboarding_chat: true}`: a temporary server, or the account's own one whose chat is open. */
    data class CreateChat(val t: Ticket) : Effect<Nothing, Nothing, Nothing>

    /** A token for the server, then its answer: [Result.Admitted], with the pass. */
    data class Ask<out S>(val server: S, val t: Ticket) : Effect<S, Nothing, Nothing>

    /** Sign the device in with the pass and save the connection: [Result.Ready]. */
    data class Enter<out S, out P>(val server: S, val pass: P, val t: Ticket) : Effect<S, Nothing, P>

    /**
     * Save the server on the device, waitlisted, with the pass: [Result.Ready]
     * once it is stored where a restart finds it, [Result.Failed] when it
     * couldn't be.
     */
    data class Keep<out S, out P>(val server: S, val pass: P, val t: Ticket) : Effect<S, Nothing, P>

    /** Open the server and end the flow. */
    data class Open<out S>(val server: S) : Effect<S, Nothing, Nothing>

    data object SignOut : Effect<Nothing, Nothing, Nothing>

    /** Take the flow off screen. */
    data object Close : Effect<Nothing, Nothing, Nothing>
}

/** The ticket an effect waits on. */
val Effect<*, *, *>.ticket: Ticket?
    get() = when (this) {
        is Effect.Load -> t
        is Effect.Create -> t
        is Effect.CreateChat -> t
        is Effect.Ask -> t
        is Effect.Enter -> t
        is Effect.Keep -> t
        else -> null
    }

data class Flow<out S, out N, out A>(
    val screen: Screen<S, N, A>,
    /** The next ticket to give out. */
    val next: Ticket,
) {
    companion object {
        val start: Flow<Nothing, Nothing, Nothing> = Flow(Screen.Closed, 0)
    }
}

/** The ticket a screen waits for. */
val Screen<*, *, *>.waits: Ticket?
    get() = when (this) {
        is Screen.Loading -> t
        is Screen.Creating -> t
        is Screen.CreatingChat -> t
        is Screen.Connecting -> t
        is Screen.Entering -> t
        is Screen.Keeping -> t
        is Screen.List -> reload
        is Screen.Reserved -> asking
        else -> null
    }

/** Which name form shows. */
enum class Form { Reserve, Create }

val Screen<*, *, *>.form: Form?
    get() = when (this) {
        is Screen.Naming -> if (home.waitlist) Form.Reserve else Form.Create
        is Screen.Creating -> if (home.waitlist) Form.Reserve else Form.Create
        else -> null
    }

typealias Out<S, N, P, A> = Pair<Flow<S, N, A>, kotlin.collections.List<Effect<S, N, P>>>

private fun <S, N, P, A> go(
    f: Flow<S, N, A>,
    sc: Screen<S, N, A>,
    fx: kotlin.collections.List<Effect<S, N, P>> = emptyList(),
): Out<S, N, P, A> = f.copy(screen = sc) to fx

/** A screen that waits, and the effect it waits for, under a new ticket. */
private fun <S, N, P, A> issue(
    f: Flow<S, N, A>,
    sc: (Ticket) -> Screen<S, N, A>,
    fx: (Ticket) -> Effect<S, N, P>,
): Out<S, N, P, A> = Flow(screen = sc(f.next), next = f.next + 1) to listOf(fx(f.next))

/**
 * Back from a server's screen or the name form: the list where the account
 * has a server, read again as it shows; the sign-in where it has none; off
 * screen for a kept server.
 */
private fun <S, N, P, A> leave(f: Flow<S, N, A>, home: Home<S, A>?): Out<S, N, P, A> = when {
    home == null -> go(f, Screen.Closed, listOf(Effect.Close))
    home.servers.isEmpty() -> go(f, Screen.SignedOut, listOf(Effect.SignOut))
    else -> issue(f, { t -> Screen.List(home, t) }, { t -> Effect.Load(t) })
}

/**
 * Back from a chat: the sign-in when the list has nothing but chats, which
 * would only open the chat again; else the list, read again.
 */
private fun <S, N, P, A> leaveChat(f: Flow<S, N, A>, h: Home<S, A>): Out<S, N, P, A> =
    if (h.onlyChats) go(f, Screen.SignedOut, listOf(Effect.SignOut)) else issue(f, { t -> Screen.List(h, t) }, { t -> Effect.Load(t) })

/**
 * A list read: never an empty list. With no server, the chat's temporary
 * server where the chat is on, the name form otherwise; a list of nothing
 * but open chats is the first one's chat.
 */
private fun <S, N, P, A> listed(f: Flow<S, N, A>, h: Home<S, A>): Out<S, N, P, A> = when (val s = h.servers.firstOrNull()) {
    null -> if (h.chat) issue(f, { t -> Screen.CreatingChat(h, t) }, { t -> Effect.CreateChat(t) }) else go(f, Screen.Naming(h, null))
    else -> if (h.onlyChats) go(f, Screen.Chatting(h, s)) else go(f, Screen.List(h, null))
}

/** The answer the screen waits for. */
private fun <S, N, P, A> answered(f: Flow<S, N, A>, r: Result<S, P, A>): Out<S, N, P, A> = when (r) {
    is Result.Expired -> go(f, Screen.SignedOut, listOf(Effect.SignOut))
    else -> when (val sc = f.screen) {
        is Screen.Loading -> when (r) {
            is Result.Home -> listed(f, r.home)
            else -> go(f, Screen.LoadFailed)
        }
        is Screen.List -> when (r) {
            is Result.Home -> listed(f, r.home)
            // Not read again: the list stays as it was.
            else -> go(f, Screen.List(sc.home, null))
        }
        is Screen.Creating -> when (r) {
            is Result.Created -> issue(f, { t -> Screen.Connecting(sc.home.having(r.server), r.server, t) }, { t -> Effect.Ask(r.server, t) })
            is Result.Rejected -> go(f, Screen.Naming(sc.home, r.problem))
            else -> go(f, Screen.Naming(sc.home, Problem.Failed))
        }
        is Screen.CreatingChat -> when (r) {
            is Result.Created -> go(f, Screen.Chatting(sc.home.chatting(r.server), r.server))
            // No chat: the name form, with why.
            is Result.Rejected -> go(f, Screen.Naming(sc.home, r.problem))
            else -> go(f, Screen.Naming(sc.home, Problem.Failed))
        }
        is Screen.Connecting -> when {
            r is Result.Admitted && r.access == Access.Active -> issue(f, { t -> Screen.Entering(sc.home, sc.server, t) }, { t -> Effect.Enter(sc.server, r.pass, t) })
            r is Result.Admitted && r.access == Access.Waitlisted -> issue(f, { t -> Screen.Keeping(sc.home, sc.server, t) }, { t -> Effect.Keep(sc.server, r.pass, t) })
            r is Result.Admitted && r.access == Access.Banned -> go(f, Screen.Banned(sc.home, sc.server))
            else -> go(f, Screen.Failed(sc.home, sc.server))
        }
        is Screen.Entering -> when (r) {
            is Result.Ready -> go(f, Screen.Entered(sc.server), listOf(Effect.Open(sc.server)))
            else -> go(f, Screen.Failed(sc.home, sc.server))
        }
        is Screen.Keeping -> when (r) {
            // Saved: only now is it You're on the waitlist.
            is Result.Ready -> go(f, Screen.Reserved(sc.home, sc.server, null))
            else -> go(f, Screen.Failed(sc.home, sc.server))
        }
        is Screen.Reserved -> when {
            r is Result.Admitted && r.access == Access.Active -> issue(f, { t -> Screen.Entering(sc.home, sc.server, t) }, { t -> Effect.Enter(sc.server, r.pass, t) })
            r is Result.Admitted && r.access == Access.Banned -> go(f, Screen.Banned(sc.home, sc.server))
            // Still waitlisted, or not answered: asked again on the next tick.
            else -> go(f, Screen.Reserved(sc.home, sc.server, null))
        }
        else -> f to emptyList()
    }
}

/** The whole flow: what [e] makes of [f], and what the client must now do. */
fun <S, N, P, A> step(f: Flow<S, N, A>, e: Event<S, N, P, A>): Out<S, N, P, A> = when (e) {
    is Event.Opened -> when (f.screen) {
        is Screen.Closed, is Screen.Entered -> if (e.account) issue(f, { t -> Screen.Loading(t) }, { t -> Effect.Load(t) }) else go(f, Screen.SignedOut)
        else -> f to emptyList()
    }
    is Event.OpenedKept -> when (f.screen) {
        is Screen.Closed, is Screen.Entered -> issue(f, { t -> Screen.Reserved(null, e.server, t) }, { t -> Effect.Ask(e.server, t) })
        else -> f to emptyList()
    }
    is Event.Dismissed -> go(f, Screen.Closed)
    is Event.SignedIn -> when (f.screen) {
        is Screen.SignedOut -> issue(f, { t -> Screen.Loading(t) }, { t -> Effect.Load(t) })
        else -> f to emptyList()
    }
    is Event.Back -> when (val sc = f.screen) {
        is Screen.Closed, is Screen.Entered -> f to emptyList()
        is Screen.SignedOut -> go(f, Screen.Closed, listOf(Effect.Close))
        is Screen.Loading, is Screen.LoadFailed, is Screen.List -> go(f, Screen.SignedOut, listOf(Effect.SignOut))
        is Screen.Naming -> leave(f, sc.home)
        // The name is the person's again; what the create answers now changes nothing.
        is Screen.Creating -> go(f, Screen.Naming(sc.home, null))
        is Screen.CreatingChat -> leave(f, sc.home)
        is Screen.Chatting -> leaveChat(f, sc.home)
        is Screen.Connecting -> leave(f, sc.home)
        is Screen.Entering -> leave(f, sc.home)
        is Screen.Keeping -> leave(f, sc.home)
        is Screen.Failed -> leave(f, sc.home)
        is Screen.Reserved -> leave(f, sc.home)
        is Screen.Banned -> leave(f, sc.home)
    }
    is Event.Retry -> when (val sc = f.screen) {
        is Screen.LoadFailed -> issue(f, { t -> Screen.Loading(t) }, { t -> Effect.Load(t) })
        is Screen.Failed -> issue(f, { t -> Screen.Connecting(sc.home, sc.server, t) }, { t -> Effect.Ask(sc.server, t) })
        else -> f to emptyList()
    }
    is Event.ServerTapped -> when (val sc = f.screen) {
        is Screen.List -> when {
            e.server in sc.home.chats && e.server in sc.home.servers -> go(f, Screen.Chatting(sc.home, e.server))
            e.server in sc.home.servers -> issue(f, { t -> Screen.Connecting(sc.home, e.server, t) }, { t -> Effect.Ask(e.server, t) })
            else -> f to emptyList()
        }
        else -> f to emptyList()
    }
    is Event.CreateTapped -> when (val sc = f.screen) {
        // With the chat on for this account, + makes a temporary server and opens its chat.
        is Screen.List -> if (sc.home.chat) issue(f, { t -> Screen.CreatingChat(sc.home, t) }, { t -> Effect.CreateChat(t) }) else go(f, Screen.Naming(sc.home, null))
        else -> f to emptyList()
    }
    is Event.Submitted -> when (val sc = f.screen) {
        is Screen.Naming -> issue(f, { t -> Screen.Creating(sc.home, e.name, t) }, { t -> Effect.Create(e.name, t) })
        else -> f to emptyList()
    }
    is Event.ChatCompleted -> when (val sc = f.screen) {
        is Screen.Chatting -> issue(f, { t -> Screen.Connecting(sc.home.renamed(sc.server, e.server), e.server, t) }, { t -> Effect.Ask(e.server, t) })
        else -> f to emptyList()
    }
    is Event.AnotherAccount -> when (f.screen) {
        is Screen.Loading, is Screen.LoadFailed, is Screen.List -> go(f, Screen.SignedOut, listOf(Effect.SignOut))
        else -> f to emptyList()
    }
    is Event.SessionEnded -> when (val sc = f.screen) {
        is Screen.Loading, is Screen.LoadFailed, is Screen.List, is Screen.Naming, is Screen.Creating, is Screen.CreatingChat, is Screen.Chatting ->
            go(f, Screen.SignedOut, listOf(Effect.SignOut))
        // A kept server's own screen has no account under it.
        is Screen.Connecting -> if (sc.home != null) go(f, Screen.SignedOut, listOf(Effect.SignOut)) else f to emptyList()
        is Screen.Entering -> if (sc.home != null) go(f, Screen.SignedOut, listOf(Effect.SignOut)) else f to emptyList()
        is Screen.Keeping -> if (sc.home != null) go(f, Screen.SignedOut, listOf(Effect.SignOut)) else f to emptyList()
        is Screen.Failed -> if (sc.home != null) go(f, Screen.SignedOut, listOf(Effect.SignOut)) else f to emptyList()
        is Screen.Reserved -> if (sc.home != null) go(f, Screen.SignedOut, listOf(Effect.SignOut)) else f to emptyList()
        is Screen.Banned -> if (sc.home != null) go(f, Screen.SignedOut, listOf(Effect.SignOut)) else f to emptyList()
        else -> f to emptyList()
    }
    is Event.Tick -> when (val sc = f.screen) {
        is Screen.List -> if (sc.reload == null) issue(f, { t -> Screen.List(sc.home, t) }, { t -> Effect.Load(t) }) else f to emptyList()
        is Screen.Reserved -> if (sc.asking == null) issue(f, { t -> Screen.Reserved(sc.home, sc.server, t) }, { t -> Effect.Ask(sc.server, t) }) else f to emptyList()
        else -> f to emptyList()
    }
    is Event.Answer -> if (f.screen.waits == e.t) answered(f, e.result) else f to emptyList()
}

/** Every event of a trace, in order, with the effects of each. */
fun <S, N, P, A> run(
    f: Flow<S, N, A>,
    events: kotlin.collections.List<Event<S, N, P, A>>,
): Pair<Flow<S, N, A>, kotlin.collections.List<kotlin.collections.List<Effect<S, N, P>>>> {
    var flow = f
    val effects = events.map { e ->
        val (next, fx) = step(flow, e)
        flow = next
        fx
    }
    return flow to effects
}
