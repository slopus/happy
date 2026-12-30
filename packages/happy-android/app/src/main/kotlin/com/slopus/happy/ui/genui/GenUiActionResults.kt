package com.slopus.happy.ui.genui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.conversation.HeldConversations
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.ActionOutcome
import com.slopus.happy.genui.GenUiActionResult
import com.slopus.happy.genui.GenUiActionSubmit
import com.slopus.happy.genui.GenUiCard
import com.slopus.happy.genui.GenUiMark
import com.slopus.happy.genui.HandbookRights
import com.slopus.happy.genui.PluginSubmission
import com.slopus.happy.genui.SubmitAnswer
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginsSnapshot
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import java.util.Collections
import java.util.WeakHashMap

/**
 * One connection's transient submissions and refusals, never server results.
 * An in-flight mark is read here only when no loaded chat can show it.
 */
internal class GenUiLocalActions private constructor() {
    private data class Key(val origin: String, val card: GenUiCard, val element: String)
    private val local = mutableStateMapOf<Key, GenUiActionResult>()

    fun result(origin: String, card: GenUiCard, element: String, held: Boolean): GenUiActionResult? =
        local[Key(origin, card, element)]?.takeIf { !held || it.outcome == ActionOutcome.Failure }

    fun show(origin: String, pending: GenUiActionResult) {
        local[Key(origin, pending.card, pending.element)] = pending
    }

    /** A late answer cannot displace another attempt on the same element. */
    fun settle(origin: String, pending: GenUiActionResult, failure: GenUiActionResult?) {
        val key = Key(origin, pending.card, pending.element)
        if (local[key] != pending) return
        if (failure == null) local.remove(key) else local[key] = failure
    }

    companion object {
        private val stores = WeakHashMap<AgentClient, GenUiLocalActions>()
        fun of(client: AgentClient): GenUiLocalActions = synchronized(stores) { stores.getOrPut(client) { GenUiLocalActions() } }
    }
}

/**
 * A computer's Gen UI action results (happy-cluster API.md "Gen UI
 * actions"): whether it keeps them, health's
 * `capabilities.artifactActionResults` (never probed); submitting a
 * `plugin` element; and showing a submission at once, as a pending message
 * in the origin agent's conversation where one is loaded ([conversations])
 * and as the element's mark, then as it was answered.
 */
class GenUiActionApi(
    private val client: AgentClient,
    private val conversations: HeldConversations? = null,
) {
    private var capable by mutableStateOf(capability[client])

    /** Whether health said `artifactActionResults`; observable, false until [check] has heard. */
    val served: Boolean get() = capable == true

    /** Whether health said it keeps none; false while it hasn't answered. */
    val refused: Boolean get() = capable == false

    /** The computer's client, which a version's state is kept by. */
    internal val computer: Any get() = client

    internal val local = GenUiLocalActions.of(client)

    /** Asks the computer's health once per connection; unanswered, it stays off and is asked again next time. */
    suspend fun check() {
        if (capable != null) return
        val flag = try {
            val capabilities = client.health()["capabilities"] as? JsonObject
            (capabilities?.get("artifactActionResults") as? JsonPrimitive)?.takeIf { !it.isString }?.content == "true"
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return
        }
        capability[client] = flag
        capable = flag
    }

    /**
     * What the reader may apply in the team's handbook, from `GET
     * /v0/handbook`'s `access` (not `/v0/permissions`, which no longer says);
     * observable, null until [readHandbookRights] has heard.
     */
    var handbookRights: HandbookRights? by mutableStateOf(null)
        private set

    /** Reads [handbookRights] once; unanswered, they stay unknown and the next card shown asks again. */
    suspend fun readHandbookRights() {
        if (handbookRights != null) return
        val access = try {
            val answer = client.send("GET", "/v0/handbook")
            AgentClient.json.parseToJsonElement(answer.text).let { (it as? JsonObject)?.get("access") as? JsonObject }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        } ?: return
        fun right(name: String) = (access[name] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true
        handbookRights = HandbookRights(apply = right("apply"), security = right("security"))
    }

    /** Sends [run] once: the answer, and the server's words where it refused. */
    internal suspend fun submit(run: HandbookSubmission): Pair<SubmitAnswer, String?> = try {
        val answer = client.send("POST", GenUiActionSubmit.path(run.card, AgentClient::escape), GenUiActionSubmit.pluginBody(run.id, run.element, run.messageId))
        GenUiActionSubmit.answer(answer.status, null, runCatching { AgentClient.json.parseToJsonElement(answer.text) }.getOrNull()) to null
    } catch (e: CancellationException) {
        throw e
    } catch (e: AgentApiException) {
        GenUiActionSubmit.answer(e.status, e.code, e.body) to e.message
    } catch (e: AgentConnectionException) {
        e.actionAnswer() to null
    } catch (_: Exception) {
        SubmitAnswer.Retry to null
    }

    /** Follow [agentId]'s conversation while it's held, without starting or holding it. */
    internal fun observeConversation(agentId: String) = conversations?.loadedConversations
        ?.map { it[agentId] }?.distinctUntilChanged()

    internal fun conversation(agentId: String): Conversation? = conversations?.peek(agentId)

    /** Sends [run] once. */
    internal suspend fun submit(run: PluginSubmission): SubmitAnswer = try {
        val answer = client.send("POST", GenUiActionSubmit.path(run.card, AgentClient::escape), GenUiActionSubmit.pluginBody(run.submission, run.element, run.messageId))
        GenUiActionSubmit.answer(answer.status, null, runCatching { AgentClient.json.parseToJsonElement(answer.text) }.getOrNull())
    } catch (e: CancellationException) {
        throw e
    } catch (e: AgentApiException) {
        GenUiActionSubmit.answer(e.status, e.code, e.body)
    } catch (e: AgentConnectionException) {
        e.actionAnswer()
    } catch (_: Exception) {
        SubmitAnswer.Retry
    }

    /**
     * Shows [optimistic] at once: as a pending message in [origin]'s
     * conversation where it is loaded, which the element reads its mark from
     * in the same state; otherwise as the element's mark alone. Main thread.
     */
    internal fun show(origin: String, optimistic: GenUiActionResult) {
        local.show(origin, optimistic)
        val id = optimistic.messageId ?: return
        val conversation = conversation(origin) ?: return
        shownIn.put(id, conversation)?.takeIf { it !== conversation }?.dropActionResult(id)
        conversation.showActionResult(optimistic)
    }

    /** The conversation each optimistic message went to, by its ID, so it is settled there whatever is held by then. Main thread. */
    private val shownIn = HashMap<String, Conversation>()

    /** Keep a matching answer in the pending row only, until the real message arrives. Main thread. */
    internal fun settle(origin: String, optimistic: GenUiActionResult, answer: SubmitAnswer) {
        if (answer == SubmitAnswer.Retry) return
        val failure = if (answer == SubmitAnswer.Refused) optimistic.copy(messageId = null, outcome = ActionOutcome.Failure) else null
        local.settle(origin, optimistic, failure)
        val id = optimistic.messageId ?: return
        val pending = (answer as? SubmitAnswer.Taken)?.result?.takeIf {
            it.messageId == id && it.names(optimistic.card, optimistic.element)
        }
        val shown = shownIn.remove(id)
        val current = conversation(origin)
        if (shown !== current) shown?.dropActionResult(id)
        if (pending != null) current?.showActionResult(pending) else current?.dropActionResult(id)
    }

    companion object {
        /** What each computer's health said of `artifactActionResults`, for as long as its client lives. */
        private val capability: MutableMap<AgentClient, Boolean> = Collections.synchronizedMap(WeakHashMap())
    }
}

/**
 * Every tapped `plugin` element waiting for its plugin to be set up, for
 * the process. A tap [begin]s one and hands its token to the plugin page it
 * opens; that page, while on the stack, tells [seen] what it reads. Sending
 * runs here, not in the page, so leaving the page doesn't cut it short. A
 * second tap on an element not answered yet reuses its submission, and so
 * its IDs.
 */
object GenUiPluginSubmissions {
    private class Entry(val api: GenUiActionApi, val run: PluginSubmission, val origin: String)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /** By token (the submission ID); taken or refused ones leave at once, this bounds taps whose plugin is never set up. */
    private val runs = object : LinkedHashMap<String, Entry>() {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Entry>?) = size > KEPT
    }

    private const val KEPT = 256
    private const val MAX_DELAY = 60_000L

    /** [element] of [card], made by [origin], opened [plugin]'s page: the token its page tells [seen] with. */
    internal fun begin(api: GenUiActionApi, card: GenUiCard, element: String, plugin: Action.Plugin, origin: String): String {
        synchronized(runs) {
            val waiting = runs.entries.firstOrNull { (_, e) ->
                e.api.computer === api.computer && e.run.card == card && e.run.element == element && !e.run.finished
            }
            if (waiting != null) return waiting.key
            val run = PluginSubmission(card, element, plugin.id, AgentClient.newId(), com.slopus.happy.conversation.ConversationApi.clientId(), plugin.installationId)
            runs[run.submission] = Entry(api, run, origin)
            return run.submission
        }
    }

    /** The page opened with [token] read [snapshot]: an active installation of its plugin, the one it names if any, submits the element. */
    fun seen(token: String, snapshot: PluginsSnapshot) {
        val entry = synchronized(runs) { runs[token] } ?: return
        val pluginId = entry.run.pluginId
        val installation = snapshot.installations.firstOrNull {
            it.pluginKey == pluginId && it.status == InstallationStatus.Active && (entry.run.installationId == null || it.id == entry.run.installationId)
        } ?: return
        if (!entry.run.seen()) return
        val title = snapshot.plugin(pluginId)?.name ?: installation.name
        val optimistic = GenUiActionResult(
            entry.run.card, entry.run.element, GenUiActionResult.PLUGIN,
            title, System.currentTimeMillis(), entry.run.messageId, ActionOutcome.Success(),
        )
        send(entry, optimistic, 1)
    }

    private fun send(entry: Entry, optimistic: GenUiActionResult, attempt: Int) {
        scope.launch {
            // A tap before health answered began one; a computer that keeps no results is never sent it, one whose health didn't answer is asked again.
            entry.api.check()
            val answer = when {
                entry.api.refused -> null.also { entry.run.refuse() }
                !entry.api.served -> SubmitAnswer.Retry
                else -> {
                    withContext(Dispatchers.Main) { entry.api.show(entry.origin, optimistic) }
                    entry.api.submit(entry.run)
                }
            }
            // Retired before the failure shows, so a tap on the failed element begins a new one.
            val again = answer?.let(entry.run::answered) == true
            if (entry.run.finished) synchronized(runs) { runs.remove(entry.run.submission) }
            if (answer != null && entry.api.served) withContext(Dispatchers.Main) { entry.api.settle(entry.origin, optimistic, answer) }
            // Unanswered, it goes again under the same IDs, a minute apart at most, for as long as the app runs.
            if (again) {
                val timed = entry.run.attempt
                delay(minOf(1_000L shl minOf(attempt, 6), MAX_DELAY))
                if (entry.run.resend(timed)) send(entry, optimistic, attempt + 1)
            }
        }
    }
}

/** Where a handbook approval's press stands: sent, applied, or not (with the server's words, null where it said none). */
@Immutable
sealed interface HandbookPress {
    data object Pending : HandbookPress
    data object Applied : HandbookPress
    data class Failed(val message: String?) : HandbookPress
}

/** One approval's IDs, made on the first press and reused on every retry until it is answered for good. */
internal class HandbookSubmission(val card: GenUiCard, val element: String, val id: String, val messageId: String)

/**
 * Every pressed handbook approval, for the process (desktop's
 * `handbookApply`): sending runs here, so leaving the screen doesn't cut it
 * short. The press is shown at once as pending, never as a message: the
 * server publishes the pages and tells the origin agent itself. Taken, it
 * is applied; refused, it fails with the server's words and the next press
 * starts afresh; unanswered (a 5xx or no connection), it fails and the next
 * press sends again under the same IDs.
 */
object GenUiHandbookApprovals {
    private data class Key(val computer: Any, val card: GenUiCard, val element: String)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val presses = mutableStateMapOf<Key, HandbookPress>()
    private val unanswered = HashMap<Key, HandbookSubmission>()

    internal fun press(api: GenUiActionApi, card: GenUiCard, element: String): HandbookPress? = presses[Key(api.computer, card, element)]

    /** Main thread. A press already sent or applied does nothing. */
    internal fun approve(api: GenUiActionApi, card: GenUiCard, element: String) {
        val key = Key(api.computer, card, element)
        val now = presses[key]
        if (now == HandbookPress.Pending || now == HandbookPress.Applied) return
        val run = unanswered.getOrPut(key) {
            HandbookSubmission(card, element, AgentClient.newId(), com.slopus.happy.conversation.ConversationApi.clientId())
        }
        presses[key] = HandbookPress.Pending
        scope.launch {
            val (answer, message) = api.submit(run)
            if (answer != SubmitAnswer.Retry) unanswered.remove(key)
            presses[key] = when (answer) {
                is SubmitAnswer.Taken -> HandbookPress.Applied
                else -> HandbookPress.Failed(message)
            }
        }
    }
}

/**
 * One shown card's results: joined from the origin chat's loaded messages,
 * including pending ones, and transient local state. Never read from the card.
 */
@Stable
class GenUiResults internal constructor(
    val api: GenUiActionApi,
    val card: GenUiCard,
    /** The card's origin agent; null where it names none, and nothing is submitted. */
    private val origin: String?,
    private val held: State<Boolean>,
    private val messages: State<List<GenUiActionResult>>,
) {
    val on: Boolean get() = api.served

    /** [element]'s result, read in composition. */
    fun current(element: String): GenUiActionResult? {
        if (!api.served || origin == null) return null
        return GenUiActionResult.current(card, element, api.local.result(origin, card, element, held.value), messages.value)
    }

    fun mark(element: String): GenUiMark? = current(element)?.mark

    /** The token the page [element] opens on [plugin] submits with, or null where this tap submits nothing (done already, no origin, no results kept). */
    fun beginPlugin(element: String, plugin: Action.Plugin): String? {
        val origin = origin ?: return null
        if (api.refused || mark(element) == GenUiMark.Done) return null
        return GenUiPluginSubmissions.begin(api, card, element, plugin, origin)
    }

    /** A cluster secret saved from [element]: shown at once ([GenUiActionApi.show]); answer it with [settle]. Null where nothing is shown. */
    fun showSecret(element: String, name: String, secretId: String?, messageId: String): GenUiActionResult? {
        val origin = origin ?: return null
        if (!api.served) return null
        val optimistic = GenUiActionResult(
            card, element, GenUiActionResult.CLUSTER_SECRET, name,
            System.currentTimeMillis(), messageId, ActionOutcome.Success(secretId),
        )
        api.show(origin, optimistic)
        return optimistic
    }

    fun settle(optimistic: GenUiActionResult, answer: SubmitAnswer) {
        origin?.let { api.settle(it, optimistic, answer) }
    }

    /**
     * Where [element]'s handbook approval stands: this process's press, or
     * applied where the origin chat's messages say so. Read in composition.
     */
    fun handbook(element: String): HandbookPress? {
        GenUiHandbookApprovals.press(api, card, element)?.let { return it }
        val told = current(element)?.takeIf { it.kind == GenUiActionResult.HANDBOOK_APPLY }
        return HandbookPress.Applied.takeIf { told?.outcome is ActionOutcome.Success }
    }

    /** Publishes [element]'s pages; only a card with an origin agent sends one. */
    fun approveHandbook(element: String) {
        if (origin == null) return
        GenUiHandbookApprovals.approve(api, card, element)
    }

}

/** [source]'s [version]'s results, or null where there is no computer to read them from. */
@Composable
fun rememberGenUiResults(api: GenUiActionApi?, source: ArtifactSource, version: Int, origin: String?): GenUiResults? =
    rememberGenUiResults(api, GenUiCard.Version(source, version), origin)

/** [card]'s results, or null where there is no computer to read them from. */
@Composable
fun rememberGenUiResults(api: GenUiActionApi?, card: GenUiCard, origin: String?): GenUiResults? {
    LaunchedEffect(api) { api?.check() }
    val watching = remember(api, origin) { origin?.let { api?.observeConversation(it) } }
    val conversation = watching?.collectAsState(initial = origin?.let { api?.conversation(it) })?.value
    val fromMessages = key(conversation) { conversation?.state?.collectAsState()?.value?.actionResults.orEmpty() }
    val held = rememberUpdatedState(conversation != null)
    val messages = rememberUpdatedState(fromMessages)
    return remember(api, card, origin) { api?.let { GenUiResults(it, card, origin, held, messages) } }
}

/** Authentication failures are refusals; a connection that didn't answer can retry. */
internal fun AgentConnectionException.actionAnswer(): SubmitAnswer = when (reason) {
    AgentConnectionException.Reason.Revoked,
    AgentConnectionException.Reason.SignInRequired,
    AgentConnectionException.Reason.ProfileRequired,
    AgentConnectionException.Reason.ServerWaitlisted,
    AgentConnectionException.Reason.ServerBanned -> SubmitAnswer.Refused
    else -> SubmitAnswer.Retry
}
