package com.slopus.happy.conversation

import com.slopus.happy.analytics.Analytics
import com.slopus.happy.genui.GenUiActionResult
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.analytics.AnalyticsEvent.CloudDeliveryChanged.Outcome
import com.slopus.happy.analytics.CloudMetrics
import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.analytics.ChatAddress
import com.slopus.happy.analytics.CreateError
import com.slopus.happy.analytics.Effort
import com.slopus.happy.analytics.ErrorArea
import com.slopus.happy.analytics.ErrorCode
import com.slopus.happy.analytics.MessageSource
import com.slopus.happy.analytics.ProviderKind
import com.slopus.happy.analytics.SessionClient
import com.slopus.happy.analytics.TaskSource
import androidx.compose.runtime.Immutable
import com.slopus.happy.attachments.AttachAccepts
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.attachments.PendingPicture
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.stickers.StickersStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import com.slopus.happy.agent.SyncPhase
import com.slopus.happy.messaging.PendingForward
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.util.Base64
import kotlin.coroutines.CoroutineContext

/** What a conversation hears from the agent connection's event stream. */
sealed interface ConversationSignal {
    /** One journal event naming this agent: its `type` and `payload`. */
    data class Event(val type: String, val payload: JsonObject) : ConversationSignal

    /** The stream (re)connected: events may have been missed, so read again. */
    data object Resync : ConversationSignal
}

/** A request for the composer's focus, its cursor at [cursor]; [serial] tells requests apart. */
@Immutable
data class ComposerFocus(val serial: Int, val cursor: Int)

/**
 * A new chat before its first send has made it: what it will be, and whether a first message has fixed it ([locked]).
 * [bots] is false where people make no bots (Happy Cloud's come from its admin bot): it is a task, with no choice.
 * [privateTasks]: its server makes private tasks, so the bar offers Private. A draft task made at once is new work
 * still, until its first message.
 */
@Immutable
data class NewWork(val choice: WorkChoice, val locked: Boolean = false, val bots: Boolean = true, val privateTasks: Boolean = false)

/** A run's status, when it began and ended, and why it ended (`run.*` metadata). */
internal data class RunInfo(val status: String, val startedAt: Long?, val endedAt: Long? = null, val reason: String? = null, val standalone: Boolean = false) {
    companion object {
        fun of(run: Run) = RunInfo(run.status, run.startedAt, run.endedAt, run.reason, run.standalone)

        /** An event's run object; [status] where it says none. */
        fun of(run: JsonObject, status: String) = RunInfo(run["status"].str ?: status, run["startedAt"].long, run["endedAt"].long, run["reason"].str, Run.standalone(run))
    }
}

/** Everything a conversation screen draws. [rows] are newest first. */
@Immutable
data class ConversationState(
    /** The agent exists on the computer; false for a new chat until its first send makes it. */
    val created: Boolean = false,
    /** History has been read, or there is none to read yet. */
    val loaded: Boolean = false,
    /** Bootstrap and newest history are being refreshed, including after a reconnect. */
    val syncing: Boolean = false,
    /**
     * The agent's history has been read since this conversation began following its events, and none were lost
     * since: what shows is current, not only what this phone kept ([loaded] is true for that too).
     */
    val synced: Boolean = false,
    /** When the agent's history was last read in full (ms since 1970), here or by what was kept; null if never. */
    val syncedAt: Long? = null,
    val rows: List<ConversationRow> = emptyList(),
    /** When each of the agent's messages in [rows] was written (ms since 1970), by its ID: a bubble's time. */
    val times: Map<String, Long> = emptyMap(),
    val hasMore: Boolean = false,
    val loadingOlder: Boolean = false,
    /** The last page of older history failed; it waits for Retry rather than asking again by itself. */
    val olderFailed: Boolean = false,
    val agent: AgentInfo? = null,
    val mode: Mode? = null,
    /** What the composer can pick from; null until the computer's configuration is read. */
    val catalog: ModeCatalog? = null,
    /** The slash commands the agent offers, in its order; empty until read, and where it offers none. */
    val commands: List<SlashCommand> = emptyList(),
    /** The provider's latest measurement of the conversation's context; null until one. */
    val context: ContextMeasurement? = null,
    val working: Boolean = false,
    val activity: Activity? = null,
    /** The composer's text as this conversation keeps it, and a count that moves only when it came from elsewhere. */
    val draft: String = "",
    val draftArrivals: Int = 0,
    /** The composer should take focus with its cursor here; a new value each time it's asked. */
    val composerFocus: ComposerFocus? = null,
    val question: Question? = null,
    val answering: Boolean = false,
    /** Why the last answer to [question] didn't go; it may go again. */
    val answerFailure: Problem? = null,
    val stopping: Boolean = false,
    /** Why history could not be read. */
    val error: Problem? = null,
    /** A refused action, shown once. */
    val alert: Problem? = null,
    /** What home calls this conversation, so the screen has its name before the computer is asked. */
    val knownTitle: String? = null,
    /** A new chat's Task or Bot and name; null once it is made. */
    val newWork: NewWork? = null,
    /** A send the agent hasn't taken yet: on its way (its files going up first) or failed. */
    val unsettledSends: Boolean = false,
    /**
     * The Gen UI action results the loaded messages carry (`metadata.genUiAction`)
     * and those shown here before the computer's copy came ([Conversation.showActionResult]).
     */
    val actionResults: List<GenUiActionResult> = emptyList(),
    /** A message to bring on screen and flash ([Conversation.goTo]); its rows are in [rows] by then. */
    val focus: MessageFocus? = null,
    /** The messages that can be forwarded ([AgentForwards.carries]), by ID: none still being written. */
    val forwardable: Set<String> = emptySet(),
    /** The messages that can be answered, by ID: what can be forwarded, and one whose words are done though a tool it called still runs. */
    val answerable: Set<String> = emptySet(),
    /** The rows are a window around an older message: the newest aren't held, and are read as the reader scrolls down ([Conversation.loadNewer]). */
    val newerHidden: Boolean = false,
    val loadingNewer: Boolean = false,
    /** A bot's own conversation: the bot's name, which heads it in place of the agent's title. */
    val botName: String? = null,
    /** How much of the transcript [rows] show. */
    val display: TranscriptDisplay = TranscriptDisplay.Full,
    /** An automaton's log as its messages hold it, oldest first ([TranscriptDisplay.AutomatonReplies] only). */
    val log: List<AutomatonLogLine> = emptyList(),
    /** Since when an automaton's reply is owed (ms since 1970), which its Thinking line counts from; null while none is. */
    val thinkingSince: Long? = null,
) {
    val title: String? get() = botName?.takeIf { it.isNotBlank() } ?: agent?.title?.takeIf { it.isNotBlank() } ?: knownTitle?.takeIf { it.isNotBlank() }
    /** As the agent says ([AgentInfo.sendable]): an internal subagent, driven by its parent, or an archived chat takes no messages. */
    val canSend: Boolean get() = agent?.sendable != false
}

/**
 * One conversation with a paired agent (happy-ios `Conversation`): its
 * history read by run, the connection's events applied on top, sends drawn
 * at once and delivered in order under their own ids, the draft kept with
 * the agent, and the open question. A new chat is [newTask]: nothing is read
 * until its first send makes it, a task or a bot as [setChoice] last said,
 * under the same [agentId], so the screen becomes the real chat in place.
 * That first send is drawn at once and the composer cleared; the work is
 * made behind it (iOS c344a0cb3), and a refusal leaves the message failed,
 * its Retry asking for the same work again under the same ids.
 *
 * Offline first: with a [keeper], the newest runs are kept on the phone
 * ([KeptConversation]) and shown as soon as the disk read returns; the agent
 * is then asked only for what came after the newest finished run.
 *
 * All state lives on [lane], one coroutine at a time.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class Conversation(
    private val api: ConversationApi,
    private val signals: Flow<ConversationSignal>,
    private val scope: CoroutineScope,
    val agentId: String,
    private var newTask: NewTask? = null,
    initialDraft: String = "",
    /** [ConversationState.knownTitle]. */
    knownTitle: String? = null,
    /** A new chat's Task or Bot and name, as last left. */
    initialChoice: WorkChoice = WorkChoice(),
    /** A new chat may be a bot; false makes it a task ([NewWork.bots]). */
    private val makesBots: Boolean = true,
    /**
     * A new chat is made at once as a draft task (the server's `draft: true`), private and
     * unstarted, rather than on its first send: from then on it is an empty chat whose composer
     * text is the agent's draft. Its first message publishes it.
     */
    private val draftTask: Boolean = false,
    /** Whether its server makes private tasks (health's `capabilities.privateTasks`): new work offers Private. */
    private val privateTasks: () -> Boolean = { false },
    /** The answer to `POST /v0/tasks` or `/v0/bots`, so home lists it at once. */
    private val onTaskCreated: (JsonObject) -> Unit = {},
    private val lane: CoroutineContext = Dispatchers.Default.limitedParallelism(1),
    /** Where a send's files are read before they go up. */
    private val io: CoroutineContext = Dispatchers.IO,
    private val now: () -> Long = System::currentTimeMillis,
    private val draftDebounceMillis: Long = 300,
    private val retryDelayMillis: Long = 600,
    /** Where the newest history is kept on this phone; null keeps nothing. */
    private val keeper: ConversationKeeper? = null,
    /** Where [keeper] is read and written: never the main thread. */
    private val disk: CoroutineContext = Dispatchers.IO,
    private val keepDelayMillis: Long = 1_000,
    /** Lays out the rows' text on [lane] before each publish, so the screen only draws it; null leaves it to the screen. */
    private val typesetter: RowTypesetter? = null,
    /** Reads the chat: the connection's outbox, kept until the computer hears ([com.slopus.happy.agent.AgentSession.markRead]); null asks [api] once. */
    private val read: (suspend (agentId: String, messageId: String?) -> Unit)? = null,
    /** What the Happy references in its messages read as ([AgentSession.references][com.slopus.happy.agent.AgentSession.references]); null leaves the tags as written. */
    private val references: com.slopus.happy.references.ReferenceReader? = null,
    /** Which settings pages its connection has: a link to any other reads as its words. Null leaves every link. */
    private val hasSettingsPage: ((String) -> Boolean)? = null,
    /**
     * Its server is Happy Cloud's, which has no folders: files go as the
     * agent's attachments, and one without that route says it takes none
     * yet.
     */
    private val cloudFiles: Boolean = false,
    /** Whether the computer takes attachments, as its connection found: shared by its conversations. */
    private val attachmentRoute: AttachmentRoute = AttachmentRoute(),
    /** Keeps an uploaded attachment's bytes where its tile reads them, so the sender never downloads its own; called on [io]. */
    private val keepAttachment: (id: String, file: File) -> Unit = { _, _ -> },
    /** Whether the server a locked link names is this conversation's connection ([ConversationRowBuilder.here]). */
    private val here: ((com.slopus.happy.agent.HappyUrl) -> Boolean)? = null,
    /** The person's model preferences: a new chat opens on their start ([ModelPreferences.startMode]); null, on the catalog's default. */
    private val preferences: StateFlow<ModelPreferences>? = null,
    /** A new chat's first message went with this mode: it is the session's start. */
    private val onStarted: (Mode) -> Unit = {},
    /** Who this conversation is with, for `message_sent`; null where that isn't known. */
    private val address: () -> ChatAddress? = { null },
    /** Where its analytics go: [Analytics], or a test's list. */
    private val record: (AnalyticsEvent) -> Unit = Analytics::record,
    private val errorShown: (ErrorArea, ErrorCode) -> Unit = Analytics::errorShown,
    private val initialRead: suspend () -> Pair<Bootstrap, MessagesPage>? = { null },
    private val combinedHistory: () -> Boolean = { false },
    /** Group tool calls ([ToolSections]), as the phone's Appearance says; null keeps every call a row of its own. */
    private val grouped: StateFlow<Boolean>? = null,
    /** Show thinking, as the phone's Appearance says: off, the agent's thinking makes no rows; null shows it. */
    private val thinking: StateFlow<Boolean>? = null,
    /**
     * Whether the computer sends `message.partial` (health's `capabilities.messagePartials`): a
     * message that missed a delta then waits [MessageStream.PARTIAL_GRACE_MS] for one before
     * history is read; without, history is read at once.
     */
    private val partials: () -> Boolean = { false },
    /** The person sent a message here (the composer's, a voice call's or a skill's): the chat's push alerts can go. */
    private val sent: () -> Unit = {},
    private val outbox: CloudOutbox? = null,
    private val cloudMetrics: CloudMetrics? = null,
    private val deliveryPhase: StateFlow<SyncPhase>? = null,
    /** A new greeting can replace a verified link even if a phase collector missed the pause. */
    private val deliveryGeneration: () -> Long = { 0L },
    private val preloadCovers: (Long) -> Boolean = { false },
    /** The reader's user ID, whose reactions are theirs ([Reactions.mine]); null where nobody is signed in by one. */
    private val self: () -> String? = { null },
    /** How much of the transcript shows at first ([setDisplay]). */
    initialDisplay: TranscriptDisplay = TranscriptDisplay.Full,
    /** Whether its agent is an automaton's, as far as is known now; one shown as its replies is ([display]). */
    private val automaton: () -> Boolean = { false },
    /** A sticker sent here was refused as gone: what the picker offers is out of date. */
    private val onStickerGone: () -> Unit = {},
) {
    /** [setDisplay]'s. */
    private var display: TranscriptDisplay = initialDisplay
    /** Its agent runs on the automaton's own model: a send needs none picked or set up here. */
    private val ownModel: Boolean get() = display == TranscriptDisplay.AutomatonReplies || automaton()
    /** What the server says of the reply owed here: since when, and the automaton's version that says so ([setReplyPending]). */
    private var replyPending: Pair<Long?, String>? = null
    /** The person wrote at this time while the automaton was at this version: a reply is owed until the server says anything newer. */
    private var replyAwaited: Pair<Long, String>? = null

    /**
     * A send on its way: the person's [text], its pictures and its [files].
     * To a computer that takes attachments every one goes as one
     * ([attachments]); to an older one the pictures go inline and the files
     * into the workspace, and [wire] is the text that goes, naming the files
     * ([WorkspaceUploads.text]), and the one drawn, so the message reads the
     * same before and after the computer has it.
     */
    private class Outgoing(
        val id: String,
        val text: String,
        /** Fewer once a picture is taken out on its way ([removePicture]). */
        var images: List<Block.Image>,
        var files: List<OutgoingFile> = emptyList(),
        /** [images]' own files, one each in their order, where they came from the composer. */
        var pictureFiles: List<OutgoingFile> = emptyList(),
        /** A tool the agent runs before it reads this (a skill's `read_skill`). */
        var toolRequest: ToolRequest? = null,
        /** New work's first words as one of the computer's skills: it asks for that skill once the agent made offers it ([skillRequested]). */
        var skill: String? = null,
        /** A voice call's words ([sendAs]). */
        val voice: Boolean = false,
        var accepted: Boolean = false,
        var failure: Problem? = null,
        /** [failure] was the computer's or the link's for now (a 5xx, no answer): it goes again on the next (re)connect. */
        var retryable: Boolean = false,
        /** [CloudSend.refused]. */
        var refused: Boolean = false,
        var stored: CloudSend? = null,
        /** Only a locally minted ID still in this process is known never to have reached the wire. */
        var attempted: Boolean = voice,
        var attemptedOn: Long? = null,
        var delivery: CloudMetrics.Delivery? = null,
        val sentAt: Long,
        /**
         * Photos still being read (iOS's held previews): drawn from their
         * thumbnails after [images], and nothing goes until [prepared] has
         * them; null once it has.
         */
        waiting: List<PendingPicture>? = null,
        /** A Gen UI action's result the computer tells the agent itself: drawn until its copy comes, never sent from here. */
        val action: GenUiActionResult? = null,
        /** The channel message that goes with it, [text] its comment; none once the server said it is gone. */
        var forward: PendingForward? = null,
        /** The message it answers; none once the server said it can't. */
        var replyTo: RepliedMessage? = null,
        /** It is this sticker and nothing else ([sendSticker]). */
        val sticker: com.slopus.happy.stickers.Sticker? = null,
    ) {
        /** Nothing is left of it to send. */
        val isEmpty: Boolean get() = text.isEmpty() && images.isEmpty() && files.isEmpty() && toolRequest == null && forward == null && sticker == null

        var waiting: List<PendingPicture>? = waiting
            set(value) {
                field = value
                thumbnails = drawn(value)
            }
        /** [waiting]'s thumbnails as the bubble draws them. */
        var thumbnails: List<Block.Image> = drawn(waiting)
            private set

        private fun drawn(pictures: List<PendingPicture>?) =
            pictures.orEmpty().map { Block.Image("image/jpeg", Base64.getEncoder().encodeToString(it.thumbnail)) }
    }

    private val _state = MutableStateFlow(
        ConversationState(
            created = newTask == null,
            loaded = newTask != null,
            draft = initialDraft,
            knownTitle = knownTitle,
            newWork = newTask?.let { NewWork(initialChoice.takeIf { makesBots || it.kind != WorkKind.Bot } ?: WorkChoice(), bots = makesBots, privateTasks = privateTasks()) },
            display = initialDisplay,
        ),
    )
    val state: StateFlow<ConversationState> = _state.asStateFlow()

    private var snapshot = _state.value
    private val builder = ConversationRowBuilder(typesetter = typesetter, contextFiles = cloudFiles).apply {
        references = this@Conversation.references?.references?.value
        named = this@Conversation.references?.let { reader -> reader::read }
        shown = this@Conversation.references?.let { reader -> reader::readArtifacts }
        hasPage = hasSettingsPage
        here = this@Conversation.here
        self = this@Conversation.self
        display = this@Conversation.display
    }
    private val runs = ArrayList<Pair<String, MutableList<String>>>()
    /** Each run's status, start and end as last read, so it is kept as it came. */
    private val runInfo = HashMap<String, RunInfo>()
    /** Finished turns opened on their work ([toggleTurn]). */
    private val expanded = HashSet<String>()
    /** Turns shown before they ended: one that then ends was watched to its end. */
    private val unended = HashSet<String>()
    /** Turns watched to their end, which keep their rows under Group tool calls until folded ([TurnFold]'s quiet). */
    private val settling = HashSet<String>()
    /** The tool sections seen ending, by key: they stay ended ([ToolSections]). */
    private val sectionsEnded = HashSet<String>()
    /** A person's long messages opened past their first lines ([toggleMessage]), by row key. */
    private val opened = HashSet<String>()
    private val messages = HashMap<String, Message>()
    /**
     * When each call running now was first seen, by call ID. The wire doesn't time a call, and its
     * message is stamped before the model thinks, so that time stands in only for a call already
     * running when its message was read.
     */
    private val callStarts = HashMap<String, Long>()
    /** How long each call seen to end here took, by call ID. */
    private val callTimes = HashMap<String, Long>()
    /**
     * Each message against its stream ([MessageStream]): the `seq` its copy holds, the deltas held
     * past a gap, a finished run, a deletion. The copy shown is [messages]'; a message with no entry
     * is one read from history or kept, a copy without `seq`.
     */
    private val streams = HashMap<String, MessageStream>()
    private val pending = ArrayList<String>()
    private val outgoing = ArrayList<Outgoing>()
    private var agent: AgentInfo? = null
    private var mode: Mode? = null
    private var picked: Mode? = null
    private var catalog: ModeCatalog? = null
    private var catalogRead: Deferred<ModeCatalog>? = null
    /** A new chat until its first message is in: unpicked, it opens on the person's start rather than the catalog's default. */
    private var starting = newTask != null
    private var activeRunStartedAt: Long? = null
    /** A run is going: from `run.started` until it finishes or the agent goes idle. */
    private var running = false
    private var visible = false
    private var observing = true
    private var closed = false

    private var following: Job? = null
    private var reading: Job? = null
    private var olderReading: Job? = null
    private var newerReading: Job? = null
    private var readLater: Job? = null
    private var readAsked: Long? = null
    /**
     * The runs held are a window around an older message ([goTo]), not the newest: what is new
     * isn't followed into it, and nothing is kept on the phone until it reaches the newest again.
     */
    private var detached = false
    private var focusSerial = 0
    /** Focus requests not yet resolved ([goTo]): what the screen ends on isn't known, so nothing is read meanwhile. */
    private val focusing = java.util.concurrent.atomic.AtomicInteger()
    private var questionReading: Job? = null
    /** Questions answered while this was open, as the computer took them: they settle in their turn before history says so. */
    private val answered = HashMap<String, Question>()
    private var pumping: Job? = null
    private var joiningTask: Job? = null

    /** Accept sends immediately and hold only delivery, even after the screen goes away. */
    internal fun waitForTask(join: Job) {
        scope.launch(lane) { joiningTask = join }
    }

    /** The send [pump] is writing now. */
    private var writing: String? = null

    /** Each outgoing picture's way to the computer, for the ring on its tile. */
    val uploads = UploadBoard()
    private var creating: Deferred<Unit>? = null
    private var choice = initialChoice.takeIf { makesBots || it.kind != WorkKind.Bot } ?: WorkChoice()
    /** A first message is in: the new work's choice is fixed. */
    private var locked = false
    /** Events that came while history was read, applied after it. */
    private var held: MutableList<ConversationSignal.Event>? = null
    /** A POST can finish before the opening history, even before its hello reaches this lane. */
    private val acknowledgedDuringRead = linkedSetOf<String>()

    private var draft = initialDraft
    private var draftUpdatedAt = 0L
    private var draftSynced = initialDraft.isEmpty()
    private var draftRevision = 0
    private var draftSave: Job? = null

    private val created: Boolean get() = newTask == null

    /**
     * A draft task, made here as the chat opened or opened here empty, that no message has
     * published yet: it is still new work, so Private and its timer can change ([followDraft]).
     */
    private var draftOpen = false
    /** The task the chat is, once made here or told ([followDraft]). */
    private var taskId: String? = null
    /** Private and its timer as the computer last took them; null until the task is made or told. */
    private var toldPrivacy: TaskPrivacy? = null
    private val privacyLock = Mutex()
    private val draftPending: Boolean get() = draftOpen && outgoing.isEmpty() && messages.isEmpty()

    internal val submitting = MutableStateFlow(0)

    // Cloud writes are serialized per conversation. The lane alone cannot order two
    // suspending writes (a photo may still be coming from the picker).
    private val commits = Mutex()
    private var restoredOutbox = false
    private var deliveryWatch: Job? = null
    private var deferredDelivery: Job? = null
    private val refresh = cloudMetrics?.chat()
    private var reconciledOn: Long? = null
    private var deliveryFailures = 0
    private var readRetry: Job? = null

    /** Shows the transcript as [display] says: the chat found to be an automaton's after it opened is built again as its replies. */
    fun setDisplay(display: TranscriptDisplay) {
        scope.launch(lane) {
            if (this@Conversation.display == display) return@launch
            this@Conversation.display = display
            builder.display = display
            builder.forget(emptySet())
            publish { it.copy(display = display) }
        }
    }

    /** An automaton at [version] owes a reply since [since] (ms since 1970), or owes none (null). */
    fun setReplyPending(since: Long?, version: String) {
        scope.launch(lane) {
            if (replyPending == since to version) return@launch
            replyPending = since to version
            publish()
        }
    }

    /** The person just wrote to the automaton, here or on its canvas: it is thinking before the server says so. */
    fun awaitReply() {
        scope.launch(lane) {
            replyIsAwaited()
            publish()
        }
    }

    private fun replyIsAwaited() {
        val (since, version) = replyPending ?: return
        if (display == TranscriptDisplay.AutomatonReplies && since == null) replyAwaited = now() to version
    }

    /** Restores before any submission or read can overtake a send left by the previous process. */
    internal suspend fun restoreSends() = withContext(lane) {
        commits.withLock { restoreQueue() }
    }

    private suspend fun restoreQueue() {
        val box = outbox ?: return
        if (restoredOutbox) return
        box.load()
        val floor = box.clearThrough(agentId)
        if (floor > draftUpdatedAt) {
            draftUpdatedAt = floor
            draftSynced = false
            draft = ""
            draftRevision++
            publish { it.copy(draftArrivals = it.draftArrivals + 1) }
        }
        for (record in box.pending.value.filter { it.agentId == agentId }) {
            if (record.id in messages) {
                box.remove(agentId, record.id)
                continue
            }
            val send = outgoingOf(record).also { it.attempted = true }
            if (record.failed) send.failure = Problem.Unknown
            send.refused = record.refused
            if (send.pictureFiles.isNotEmpty()) {
                try {
                    send.images = withContext(io) { InlinePictures.read(send.pictureFiles.map { it.file }) }
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { send.failure = Problem.PicturesUnreadable }
            }
            if (outgoing.none { it.id == send.id }) outgoing += send
            if (!created) locked = true
        }
        restoredOutbox = true
        publish()
        if (outgoing.isNotEmpty()) watchDelivery()
    }

    private fun outgoingOf(record: CloudSend): Outgoing {
        val box = requireNotNull(outbox)
        return Outgoing(
            id = record.id, text = record.text, sentAt = record.sentAt, voice = record.voice,
            images = emptyList(), toolRequest = record.toolRequest, skill = record.skill, stored = record,
            pictureFiles = record.files.filter { it.picture }.map(box::attachment),
            files = record.files.filterNot { it.picture }.map(box::attachment),
            forward = PendingForward.parse(record.forward),
            replyTo = RepliedMessage.parse(record.replyTo),
            sticker = record.sticker,
        )
    }

    /**
     * Only the local commit is awaited by the composer. Network delivery belongs to the session.
     * [forward] goes in the same message, which then needs no words and is never a command.
     */
    suspend fun submit(
        text: String,
        attachments: List<AttachmentPreview>,
        pending: List<PendingPicture>,
        skill: ToolRequest? = null,
        forward: PendingForward? = null,
        replyTo: RepliedMessage? = null,
    ): Boolean {
        if (outbox == null) return send(text, attachments, pending, forward = forward, replyTo = replyTo)
        if (text.isBlank() && attachments.isEmpty() && pending.isEmpty() && forward == null) return false
        return submitCloud(text, attachments, pending, toolRequest = skill, forward = forward, replyTo = replyTo).await()
    }

    private fun submitCloud(
        text: String,
        attachments: List<AttachmentPreview> = emptyList(),
        pending: List<PendingPicture> = emptyList(),
        inline: List<Block.Image> = emptyList(),
        id: String = ConversationApi.clientId(),
        voice: Boolean = false,
        toolRequest: ToolRequest? = null,
        forward: PendingForward? = null,
        replyTo: RepliedMessage? = null,
    ): Deferred<Boolean> {
        val box = requireNotNull(outbox)
        val delivery = cloudMetrics?.delivery()
        submitting.update { it + 1 }
        val work = scope.async(lane) {
            commits.withLock {
                if (closed) return@withLock false
                val entered = draftRevision
                val at = now()
                val ownModel = ownModel
                val selected = mode ?: if (ownModel) null else catalog?.let(::defaultMode)
                try {
                    restoreQueue()
                    if (id in messages || outgoing.any { it.id == id }) return@withLock false
                    val all = attachments + withContext(io) { pending.map { it.read() } }
                    val (pictures, files) = WorkspaceUploads.split(id, all)
                    val shown = inline + withContext(io) { InlinePictures.read(pictures.map { WorkspaceUploads.localFile(it.uri) }) }
                    val first = if (!created && outgoing.isEmpty() && all.isEmpty() && inline.isEmpty() && forward == null) {
                        SlashCommands.invocation(text.trim(), snapshot.commands)?.takeIf { it.command.isSkill }
                    } else null
                    val words = if (voice) text else first?.let { skillText(it.command.name, it.arguments) } ?: text.trim()
                    val stamp = if (!voice && entered == draftRevision) maxOf(now(), draftUpdatedAt + 1) else null
                    val record = box.enqueue(
                        CloudSend(agentId, id, words, at, newTask, choice, draftTask, voice, selected, toolRequest, first?.command?.name, forward = forward?.toJson(), replyTo = replyTo?.takeIf { forward == null }?.toJson(), automaton = ownModel),
                        stamp, pictureFiles(pictures), shown, files,
                    )
                    val send = outgoingOf(record).also { it.images = shown; it.delivery = delivery }
                    if (deliveryPhase?.value != SyncPhase.Verified) delivery?.changed(Outcome.Pending)
                    if (!created) locked = true
                    queue(send)
                    // Edits made while a large file was staged belong to the next message.
                    if (stamp != null && entered == draftRevision) {
                        setDraftNow("", stamp)
                        publish { it.copy(draftArrivals = it.draftArrivals + 1) }
                    } else publish()
                    watchDelivery()
                    pump()
                    true
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) {
                    publish { it.copy(alert = if (attachments.isNotEmpty() || pending.isNotEmpty()) Problem.PicturesUnreadable else Problem.Unknown) }
                    false
                }
            }
        }
        work.invokeOnCompletion { submitting.update { it - 1 } }
        return work
    }

    // Delivery also runs for covered/parked chats. Only a verified, selected account may drain.
    private fun watchDelivery() {
        if (deliveryWatch != null) return
        val link = deliveryPhase ?: return
        deliveryWatch = scope.launch(lane) {
            link.collect { phase ->
                if (phase != SyncPhase.Verified) {
                    outgoing.filter { !it.accepted && it.failure == null }.forEach { it.delivery?.changed(Outcome.Pending) }
                    reconciledOn = null
                    outgoing.forEach { it.attemptedOn = null }
                    pumping?.cancelAndJoin()
                    deferredDelivery?.cancel()
                } else {
                    outgoing.filter { it.retryable }.forEach { it.failure = null; it.retryable = false }
                    if (outgoing.isNotEmpty()) { publish(); pump() }
                }
            }
        }
    }

    private fun confirmed(id: String) {
        val queued = outgoing.firstOrNull { it.id == id } ?: return
        settle(queued)
        outgoing.remove(queued)
        uploads.clear(id)
    }

    /** Accept either the POST response, the journal echo or history as confirmation, once. */
    private fun settle(send: Outgoing) {
        send.accepted = true
        send.delivery?.changed(Outcome.Confirmed)
        val box = outbox ?: return
        if (send.stored == null) return
        send.stored = null
        scope.launch(lane) {
            try { box.remove(agentId, send.id) }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { /* The next open reconciles the still-kept id. */ }
            pump()
        }
    }

    fun start() {
        if (closed || !observing || following != null) return
        following = scope.launch(lane) {
            try { restoreSends() } catch (e: CancellationException) { throw e }
            catch (_: Exception) { publish { it.copy(alert = Problem.Unknown) } }
            // The picker's choices; a failure here is asked again when a send needs the default.
            launch { try { readCatalog() } catch (e: CancellationException) { throw e } catch (_: Exception) {} }
            // A title or name read, or a conversation renamed: the rows that name it read it so.
            references?.let { reader ->
                launch {
                    reader.references.collect { now ->
                        if (builder.references !== now) {
                            builder.references = now
                            publish()
                        }
                    }
                }
            }
            // Preferences changed on another device: an unpicked new chat follows them.
            preferences?.let { flow -> launch { flow.collect { if (adoptStartMode()) publish() } } }
            // Group tool calls turned on or off: the rows follow at once.
            grouped?.let { flow -> launch { flow.drop(1).collect { publish() } } }
            // Show thinking turned on or off: the same.
            thinking?.let { flow -> launch { flow.drop(1).collect { publish() } } }
            if (created) reload() else readSkills()
            if (draftTask) makeDraft()
            signals.collect { signal ->
                // The computer's models changed, or may have while away: the pickers read them again.
                if (signal == ConversationSignal.Resync || (signal as? ConversationSignal.Event)?.type.let { it == "config.updated" || it == PLUGINS_CHANGED }) rereadCatalog()
                if (!created) {
                    // A new chat offers the computer's skills: changed, or maybe while away, they are read again.
                    if (signal == ConversationSignal.Resync || (signal as? ConversationSignal.Event)?.type == SKILLS_UPDATED) readSkills()
                    // A draft not made while away is asked for again now the link is back.
                    if (signal == ConversationSignal.Resync && draftTask) makeDraft()
                    return@collect
                }
                when (signal) {
                    ConversationSignal.Resync -> {
                        // Some were lost: not current again until the read is in.
                        publish { it.copy(synced = false) }
                        reload()
                        // Refused for now (a daemon draining to restart answers 503) or
                        // unanswered: they go again, under the same ids, now it is back.
                        val again = outgoing.filter { it.retryable && it.failure != null && !it.accepted }
                        if (again.isNotEmpty()) {
                            again.forEach { it.failure = null; it.retryable = false }
                            publish()
                            pump()
                        }
                    }
                    is ConversationSignal.Event -> held?.add(signal) ?: receive(signal)
                }
            }
        }
    }

    /**
     * A covered page keeps its rows but stops its own subscription and reads.
     * Revealing it catches up from the kept history anchor. Accepted sends,
     * uploads, task creation and draft writes are deliberately independent.
     */
    fun setObserving(value: Boolean) {
        scope.launch(lane) {
            if (closed || observing == value) return@launch
            observing = value
            if (value) start() else {
                visible = false
                following?.cancel()
                following = null
                reading?.cancel()
                reading = null
                readRetry?.cancel()
                olderReading?.cancel()
                newerReading?.cancel()
                questionReading?.cancel()
                reconciling?.cancel()
                skillsReading?.cancel()
                held = null
                acknowledgedDuringRead.clear()
                // No longer following its events: not current until it reads again.
                publish { it.copy(syncing = false, synced = false, loadingOlder = false, loadingNewer = false) }
            }
        }
    }

    /** The screen is up: what arrives is read. */
    fun setVisible(visible: Boolean) {
        scope.launch(lane) {
            this@Conversation.visible = visible
            if (visible && created && snapshot.loaded) markRead()
        }
    }

    /** Leaves: a draft waiting for the pause is saved now. */
    fun close() {
        scope.launch(lane) {
            closed = true
            observing = false
            deliveryWatch?.cancel()
            deferredDelivery?.cancel()
            readRetry?.cancel()
            if (!draftSynced && created) saveDraftNow()
            keeping?.cancel()
            keepNow()
            following?.cancel()
            reading?.cancel()
            olderReading?.cancel()
            questionReading?.cancel()
            reconciling?.cancel()
            skillsReading?.cancel()
        }
    }

    // Reads

    /** History that could not be read, asked for again. */
    fun retryLoad() {
        scope.launch(lane) {
            if (!created) return@launch
            publish { it.copy(loaded = it.rows.isNotEmpty(), error = null) }
            reload()
        }
    }

    /** The kept history has been read from [keeper], or there was none to read. */
    private var restored = false

    /** What was restored was kept by a build that didn't check messages: the next history read is whole. */
    private var unchecked = false

    /**
     * Catches up with the agent. The first read starts from what this phone
     * kept, shown as soon as the disk answers; then the agent is asked only
     * for what came after the newest finished run ([anchor]), not the whole
     * history again.
     */
    private fun reload(previousDelay: Long = 0) {
        if (!observing || closed) return
        // A window is never caught up from: the newest page is read whole in its place.
        if (detached) {
            detached = false
            rereadWhole = true
        }
        readRetry?.cancel()
        reading?.cancel()
        if (held == null) held = ArrayList()
        reading = scope.launch(lane) {
            if (!restored) restore()
            publish { it.copy(syncing = true) }
            val failed = refresh?.attempt()
            var generation: Long? = null
            try {
                // Their own scope: a failed read is this read's failure, not the conversation's.
                val prepared = initialRead()
                val (start, read) = if (prepared != null) {
                    prepared.first to HistoryRead(prepared.second.runs, prepared.second.hasMore, null)
                } else coroutineScope {
                    generation = deliveryGeneration().takeIf { deliveryPhase?.value == SyncPhase.Verified }
                    // An incremental refresh needs its saved anchor. Only a newest-page read can be bundled.
                    if (combinedHistory() && anchor() == null) api.bootstrapWithHistory(agentId)?.let { (bootstrap, page) ->
                        return@coroutineScope bootstrap to HistoryRead(page.runs, page.hasMore, null)
                    }
                    val bootstrap = async { api.bootstrap(agentId) }
                    val messages = async { readHistory() }
                    bootstrap.await() to messages.await()
                }
                adopt(start, read)
                refresh?.fresh()
                reconciledOn = generation
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val events = held.orEmpty()
                held = null
                events.forEach(::receive)
                if (_state.value.rows.isNotEmpty()) failed?.invoke()
                if (_state.value.rows.isEmpty() && previousDelay == 0L) errorShown(ErrorArea.ConversationLoad, AnalyticsReasons.error(e))
                publish { it.copy(loaded = true, syncing = false, synced = false, error = describe(e)) }
                // A refused read still gives the original, idempotent send a way forward.
                reconciledOn = generation
                // A healthy stream may never reconnect. Back off outside the read that sends and jumps await.
                if (cloudFiles && retryable(e)) {
                    val wait = (previousDelay * 2).coerceIn(1_000L, 30_000L)
                    readRetry = scope.launch(lane) {
                        delay(wait)
                        deliveryPhase?.first { it == SyncPhase.Verified }
                        readRetry = null
                        if (!detached) reload(wait)
                    }
                }
            }
        }
    }

    /**
     * Someone needs it current (a voice call's read): a history read that failed is asked for again now, rather than
     * at the next resync. One on its way, or one that went, is left alone.
     */
    fun catchUp() {
        scope.launch(lane) {
            if (!created || closed || !observing || reading?.isActive == true) return@launch
            if (snapshot.synced || snapshot.error == null) return@launch
            reload()
        }
    }

    /** What [readHistory] read: the newest page whole, or the runs after [anchor] to lay over the kept ones. */
    private class HistoryRead(val runs: List<Run>, val hasMore: Boolean, val anchor: String?)

    /**
     * The last message of the newest run that has finished, where a catch-up
     * starts (API.md `after`). The newest run may still be going, so it is
     * read whole again unless it is known to have finished. Only an ID the
     * computer knows ([Message.serverId]) anchors: past a placeholder it sent
     * with none, the last one before it; with none at all, a whole read.
     */
    private fun anchor(): String? {
        if (unchecked || rereadWhole) return null
        val going = lastTurn()?.takeIf { running || runInfo[it]?.status == "running" }
        val finished = if (going != null) runs.subList(0, runs.indexOfFirst { it.first == going }) else runs
        return finished.asReversed().firstNotNullOfOrNull { run -> run.second.asReversed().firstNotNullOfOrNull { messages[it]?.serverId } }
    }

    private suspend fun readHistory(): HistoryRead {
        val anchor = anchor() ?: return api.messages(agentId).let { HistoryRead(it.runs, it.hasMore, null) }
        val runs = ArrayList<Run>()
        var after: String = anchor
        repeat(MAX_CATCH_UP_PAGES) {
            val page = try {
                api.messages(agentId, after = after)
            } catch (e: ConversationApiException) {
                // A daemon that can't read from a message: the newest page whole, as before.
                if (e.status != 400) throw e
                return api.messages(agentId).let { HistoryRead(it.runs, it.hasMore, null) }
            }
            // A daemon that ignored `after` sent the newest page, anchor and all: that is a whole read.
            if (page.runs.any { run -> run.messages.any { it.id == anchor } }) return HistoryRead(page.runs, page.hasMore, null)
            runs += page.runs
            val last = page.runs.asReversed().firstNotNullOfOrNull { run -> run.messages.asReversed().firstNotNullOfOrNull { it.serverId } }
            if (!page.hasMore || last == null) return HistoryRead(runs, snapshot.hasMore, anchor)
            after = last
        }
        // Too far behind to catch up page by page: the newest page whole.
        return api.messages(agentId).let { HistoryRead(it.runs, it.hasMore, null) }
    }

    /** The kept history, read off the main thread and shown at once; the agent's answer follows. */
    private suspend fun restore() {
        val keeper = keeper ?: run { restored = true; return }
        val kept = try {
            withContext(disk) { KeptConversation.parse(keeper.read()) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
        // Cancellation before the disk answered must allow a later restore.
        restored = true
        kept ?: return
        // Something came in while the disk was read: that is newer than what was kept.
        if (runs.isNotEmpty() || pending.isNotEmpty()) return
        unchecked = !kept.checked
        for (run in kept.runs) putRun(run)
        showWaiting(kept.pending)
        agent = agent ?: kept.agent
        mode = picked ?: mode ?: kept.mode
        publish { it.copy(loaded = true, hasMore = kept.hasMore, commands = kept.slashCommands ?: it.commands, syncedAt = kept.syncedAt ?: it.syncedAt) }
    }

    /**
     * Messages read from history, as `MessageStream` takes them: a whole copy without `seq`, and a
     * finished run's settled. One deleted since stays deleted: its `message.created` comes after.
     */
    private fun followHistory(read: List<Run>) {
        for (run in read) {
            val finished = run.status != "running"
            for (message in run.messages) {
                if (message.localId) continue
                val after = follow(message.id, MessageStream.Event.Updated(message, seq = null))
                if (after is MessageStream.Deleted) forget(message.id)
                else if (finished) follow(message.id, MessageStream.Event.RunFinished)
            }
        }
    }

    /**
     * [event] for [id]'s stream; the copy it leaves is the one shown. A message with no stream yet
     * starts from the copy shown, which came without `seq`.
     */
    private fun follow(id: String, event: MessageStream.Event): MessageStream {
        val shown = messages[id]
        val before = when (val stream = streams[id]) {
            null -> shown?.let { MessageStream.Live(it, applied = null) }
            is MessageStream.Live -> stream.copy(message = shown ?: stream.message)
            is MessageStream.Settled -> stream.copy(message = shown ?: stream.message)
            MessageStream.Deleted -> stream
        }
        val after = MessageStream.reduce(before, event, now())
        streams[id] = after
        // An event's copy carries no reactions: the ones shown stay until their own event.
        after.message?.let { messages[id] = if (it.reactions == null && shown?.reactions != null) it.copy(reactions = shown.reactions) else it }
        return after
    }

    /** [id] leaves the conversation. */
    private fun forget(id: String) {
        messages.remove(id)
        pending.remove(id)
        runs.forEach { it.second.remove(id) }
    }

    private var rereading: Job? = null

    /** A dirty message is being read again: the read is whole, so it holds that message whatever run it is in. */
    private var rereadWhole = false

    /**
     * A message whose copy stopped fitting is read from history once that is due
     * ([MessageStream.rereadDue]): its run finished first, or no partial mended it within the
     * grace, or at once where the computer sends none.
     */
    private fun rereadWhenDue() {
        val dirty = streams.values.mapNotNull { stream ->
            when (stream) {
                is MessageStream.Settled -> if (stream.dirty) 0L else null
                is MessageStream.Live -> stream.dirtySince
                MessageStream.Deleted -> null
            }
        }
        if (dirty.isEmpty()) return
        if (!partials() || streams.values.any { MessageStream.rereadDue(it, now()) }) {
            rereadWhole = true
            return reconcileSoon()
        }
        if (rereading?.isActive == true) return
        val wait = dirty.min() + MessageStream.PARTIAL_GRACE_MS - now()
        rereading = scope.launch(lane) {
            delay(wait.coerceAtLeast(0))
            rereadWhenDue()
        }
    }

    private fun putRun(run: Run) {
        runs += run.id to run.messages.mapTo(ArrayList()) { it.id }
        runInfo[run.id] = RunInfo.of(run)
        run.messages.forEach { messages[it.id] = it }
    }

    /** [waiting] for the agent to take. One a run already holds was taken since: its copy there is the newer. */
    private fun showWaiting(waiting: List<Message>) {
        val taken = runs.flatMapTo(HashSet()) { it.second }
        for (message in waiting) {
            if (!taken.add(message.id)) continue
            messages[message.id] = message
            pending += message.id
        }
    }

    private fun showAcknowledgement(message: Message) {
        if (message.id in messages) return
        messages[message.id] = message
        if (message.runId != null) place(message.id, message.runId)
        else if (message.id !in pending && runs.none { message.id in it.second }) pending += message.id
    }

    private fun adopt(start: Bootstrap, read: HistoryRead) {
        val acknowledgements = acknowledgedDuringRead.mapNotNull(messages::get)
        acknowledgedDuringRead.clear()
        if (read.anchor == null) {
            unchecked = false
            rereadWhole = false
        }
        agent = start.agent
        mode = picked ?: start.draft?.mode ?: start.mode ?: mode
        start.draft?.let { adoptDraft(it) }
        if (!draftSynced && outbox != null && draftSave?.isActive != true) saveDraftSoon(0)
        val anchorRun = read.anchor?.let { id -> runs.indexOfFirst { id in it.second } }?.takeIf { it >= 0 }
        if (anchorRun != null) {
            // A catch-up: the runs after the anchor's are replaced by what the agent sent; those before stay.
            while (runs.size > anchorRun + 1) runInfo.remove(runs.removeAt(runs.size - 1).first)
            for (run in read.runs) {
                val known = runs.firstOrNull { it.first == run.id }
                if (known == null) {
                    putRun(run)
                } else {
                    val came = run.messages.map { it.id }
                    known.second.retainAll { it !in came }
                    known.second += came
                    runInfo[run.id] = RunInfo.of(run)
                    run.messages.forEach { messages[it.id] = it }
                }
            }
            val shown = runs.flatMapTo(HashSet()) { it.second }
            messages.keys.retainAll { it in shown }
        } else {
            runs.clear()
            runInfo.clear()
            messages.clear()
            read.runs.forEach(::putRun)
            // Gone from history: forgotten, except what was deleted, which stays deleted.
            streams.entries.removeAll { (id, stream) -> stream !is MessageStream.Deleted && id !in messages }
        }
        followHistory(read.runs)
        pending.clear()
        showWaiting(start.pending)
        acknowledgements.forEach(::showAcknowledgement)
        outgoing.filter { it.id in messages }.forEach { confirmed(it.id) }
        running = start.agent.isWorking
        activeRunStartedAt = lastTurn()?.let(runInfo::get)?.takeIf { start.agent.isWorking && it.status == "running" }?.startedAt
        // Before what came while reading, which is newer.
        snapshot = snapshot.copy(context = start.context)
        val events = held.orEmpty()
        held = null
        events.forEach(::receive)
        publish { it.copy(loaded = true, syncing = false, synced = true, syncedAt = now(), hasMore = read.hasMore, error = null, commands = start.slashCommands ?: it.commands) }
        if (start.agent.pendingQuestionId != null) readQuestion() else publish { it.copy(question = null) }
        if (visible) markRead()
        keepSoon()
    }

    private var keeping: Job? = null

    /** The history as it stands now goes to [keeper] after a pause; changes meanwhile go with it. */
    private fun keepSoon() {
        if (keeper == null || !created || keeping?.isActive == true) return
        keeping = scope.launch(lane) {
            delay(keepDelayMillis)
            keepNow()
        }
    }

    private suspend fun keepNow() {
        val keeper = keeper ?: return
        if (!created || !snapshot.loaded || detached || runs.isEmpty() && pending.isEmpty()) return
        val newest = runs.takeLast(KeptConversation.KEPT_RUNS)
        val kept = KeptConversation(
            runs = newest.map { (id, ids) ->
                val info = runInfo[id] ?: RunInfo("completed", null)
                Run(id, info.status, info.startedAt, ids.mapNotNull(messages::get), info.endedAt, info.reason, info.standalone)
            },
            pending = pending.mapNotNull(messages::get),
            hasMore = snapshot.hasMore || newest.size < runs.size,
            agent = agent,
            mode = mode,
            slashCommands = snapshot.commands,
            // Kept unchecked until the whole read has come, so a failed one is tried again next open.
            checked = !unchecked,
            syncedAt = snapshot.syncedAt,
        )
        try {
            withContext(disk + NonCancellable) { keeper.write(kept.json()) }
        } catch (_: Exception) {
            // Kept next time; the agent still has it all.
        }
    }

    /** Runs older than the first one shown. After a failure only [retry] (Retry) asks again. */
    fun loadOlder(retry: Boolean = false) {
        scope.launch(lane) {
            if (!observing || olderReading?.isActive == true) return@launch
            val first = runs.firstOrNull()?.first ?: return@launch
            if (!snapshot.hasMore || snapshot.loadingOlder || held != null || (snapshot.olderFailed && !retry)) return@launch
            olderReading = launch {
            publish { it.copy(loadingOlder = true, olderFailed = false) }
            try {
                val page = api.messages(agentId, before = first)
                if (runs.firstOrNull()?.first == first) {
                    val known = runs.mapTo(HashSet()) { it.first }
                    val older = page.runs.filter { it.id !in known }
                    runs.addAll(0, older.map { run -> run.id to run.messages.mapTo(ArrayList()) { it.id } })
                    older.forEach { run -> runInfo[run.id] = RunInfo.of(run) }
                    older.forEach { run -> run.messages.forEach { messages[it.id] = it } }
                    followHistory(older)
                }
                publish { it.copy(loadingOlder = false, hasMore = page.hasMore) }
                keepSoon()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                publish { it.copy(loadingOlder = false, olderFailed = true) }
            }
            }
        }
    }

    /**
     * Brings [messageId] on screen ([ConversationState.focus]): at once when it is held, else the
     * window around it (`?around=`), joined to the runs held where the two meet and in their place
     * where they don't ([detached]). One not in this conversation says so ([Problem.MessageUnavailable]), unless
     * [quietly]: a reply's quote shows an original that is gone, and a tap on it does nothing.
     */
    fun goTo(messageId: String, quietly: Boolean = false) {
        focusing.incrementAndGet()
        scope.launch(lane) {
            var moved = false
            try { moved = focus(messageId, quietly) } finally {
                if (focusing.decrementAndGet() == 0 && visible && created && snapshot.loaded) {
                    // On the newest, or left where it was, it is read; on an older one what is below it hasn't
                    // been seen: nothing is read until the screen says the newest is in sight again ([setVisible]).
                    if (!moved || messageId == newestHeld()) markRead() else visible = false
                }
            }
        }
    }

    /** Whether [messageId] was brought on screen. */
    private suspend fun focus(messageId: String, quietly: Boolean): Boolean {
        if (!created || closed) return false
        // The first read lays the newest runs down: the window goes over them, not under.
        reading?.join()
        if (messageId !in messages) {
            val window = try {
                api.messagesAround(agentId, messageId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val unavailable = e is ConversationApiException && e.status == 404
                if (!quietly || !unavailable) publish { it.copy(alert = if (unavailable) Problem.MessageUnavailable else describe(e)) }
                return false
            }
            if (messageId !in messages) adoptWindow(window)
            if (messageId !in messages) {
                if (!quietly) publish { it.copy(alert = Problem.MessageUnavailable) }
                return false
            }
        }
        publish { it.copy(focus = MessageFocus(messageId, ++focusSerial)) }
        return true
    }

    /** [window] laid into the runs held: older and newer runs added where it meets them, else in their place. */
    private fun adoptWindow(window: MessageWindow) {
        val known = runs.mapTo(HashSet()) { it.first }
        val first = window.runs.indexOfFirst { it.id in known }
        if (first < 0) {
            // Nothing in common: the window stands alone, the newest read again when the reader comes down to it.
            runs.forEach { (_, ids) -> ids.forEach(messages::remove) }
            runs.clear()
            runInfo.clear()
            streams.entries.removeAll { (id, stream) -> stream !is MessageStream.Deleted && id !in messages }
            window.runs.forEach(::putRun)
            detached = window.hasMoreAfter
            followHistory(window.runs)
            return publish { it.copy(hasMore = window.hasMoreBefore, olderFailed = false) }
        }
        val older = window.runs.subList(0, first)
        runs.addAll(0, older.map { run -> run.id to run.messages.mapTo(ArrayList()) { it.id } })
        older.forEach { run -> runInfo[run.id] = RunInfo.of(run); run.messages.forEach { messages[it.id] = it } }
        val last = window.runs.indexOfLast { it.id in known }
        val newer = window.runs.subList(last + 1, window.runs.size)
        newer.forEach(::putRun)
        followHistory(older + newer)
        if (detached && newer.isNotEmpty() && !window.hasMoreAfter) attach()
        publish { if (older.isEmpty()) it else it.copy(hasMore = window.hasMoreBefore) }
    }

    /** The window reaches the newest again: read whole, what came meanwhile with it. */
    private fun attach() {
        newerReading?.cancel()
        reload()
        publish { it.copy(loadingNewer = false) }
    }

    /** The reader came down to a window's newest end: the runs after it. Past the last of them, it is the newest again. */
    fun loadNewer() {
        scope.launch(lane) {
            if (!detached || !observing || newerReading?.isActive == true) return@launch
            val last = runs.asReversed().firstNotNullOfOrNull { run -> run.second.asReversed().firstNotNullOfOrNull { messages[it]?.serverId } }
                ?: return@launch attach()
            newerReading = launch {
                publish { it.copy(loadingNewer = true) }
                val page = try {
                    api.messages(agentId, after = last)
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    return@launch publish { it.copy(loadingNewer = false) }
                }
                if (!detached) return@launch
                for (run in page.runs) {
                    val held = runs.firstOrNull { it.first == run.id }
                    if (held == null) putRun(run) else {
                        held.second += run.messages.map { it.id }.filter { it !in held.second }
                        runInfo[run.id] = RunInfo.of(run)
                        run.messages.forEach { messages[it.id] = it }
                    }
                }
                followHistory(page.runs)
                if (page.hasMore) publish { it.copy(loadingNewer = false) } else {
                    // Caught up from the anchor, as any reopening is: what came while it was a window comes with it.
                    detached = false
                    publish { it.copy(loadingNewer = false) }
                    reload()
                }
            }
        }
    }

    /**
     * The reader's [emoji] on [messageId] added or taken back: shown at once, then as the server
     * answers. A change its events made meanwhile stands over the answer, and a refusal puts it back.
     */
    fun toggleReaction(messageId: String, emoji: String) {
        scope.launch(lane) {
            val me = self()?.let { Reactor(false, it) } ?: return@launch
            val message = messages[messageId] ?: return@launch
            val before = message.reactions ?: Reactions.NONE
            val adding = emoji !in before.mine
            messages[messageId] = message.copy(reactions = before.toggled(emoji, me))
            publish()
            val answer = try {
                api.react(agentId, messageId, emoji, adding)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                null
            }
            val now = messages[messageId] ?: return@launch
            // Its events, whole lists, came while it was asked: they are newer than the answer.
            if ((now.reactions?.revision ?: 0) != before.revision) return@launch
            messages[messageId] = now.copy(reactions = answer?.let { Reactions.answer(it, before.revision) } ?: before)
            publish()
        }
    }

    /** Says [problem] as the conversation's own failures are said. */
    fun alert(problem: Problem) {
        scope.launch(lane) { publish { it.copy(alert = problem) } }
    }

    /** [messageId]'s reactions as shown. */
    fun reactionsOf(messageId: String): Reactions? =
        state.value.rows.firstNotNullOfOrNull { row ->
            when (row) {
                is ConversationRow.ReactionBar -> row.reactions.takeIf { row.messageId == messageId }
                is ConversationRow.User -> row.reactions.takeIf { row.messageId == messageId }
                else -> null
            }
        }

    /** Message [messageId] as a forward of it will read ([AgentForwards.of]); null where it can't be forwarded (any more). */
    suspend fun forward(messageId: String, nameOf: (userId: String) -> String, writer: (agentId: String) -> com.slopus.happy.messaging.MessageAgent): PendingForward? = withContext(lane) {
        val message = messages[messageId]?.takeIf { messageId in forwardable() } ?: return@withContext null
        AgentForwards.of(message, agentId, display, self(), nameOf, writer)
    }

    /** Message [messageId] as a reply to it quotes it ([AgentForwards.answered]); null where it can't be answered (any more). */
    suspend fun answered(messageId: String, writer: (agentId: String) -> com.slopus.happy.messaging.MessageAgent): RepliedMessage? = withContext(lane) {
        val message = messages[messageId]?.takeIf { messageId in answerable(forwardable()) } ?: return@withContext null
        AgentForwards.answered(message, agentId, display, self(), writer)
    }

    /**
     * The messages that can be answered: those in [forwardable], and one with something to show that already holds a
     * tool call. Its words are final by then (contract 12.4), whether the call runs, waits on a form or is done.
     */
    private fun answerable(forwardable: Set<String>): Set<String> {
        val calling = runs.mapNotNull { (_, ids) -> ids.lastOrNull()?.takeIf { it !in forwardable }?.let(messages::get) }
            .filter { message -> message.role == "agent" && message.content.any { it is Block.ToolCall } && AgentForwards.carries(message, agentId, display) }
        return if (calling.isEmpty()) forwardable else forwardable + calling.map { it.id }
    }

    /** Each message as it was last asked whether it can be forwarded, and the answer. */
    private val carried = HashMap<String, Pair<Message, Boolean>>()

    /** The messages that can be forwarded. An agent's still being written can't: the last of a run that hasn't ended. */
    private fun forwardable(): Set<String> {
        carried.keys.retainAll(messages.keys)
        val writing = runs.mapNotNullTo(HashSet()) { (run, ids) ->
            ids.lastOrNull()?.takeIf { runInfo[run]?.let { it.endedAt == null && !it.standalone && it.status == "running" } ?: true }
        }
        return messages.values.filterTo(ArrayList()) { message ->
            if (message.role == "agent" && message.id in writing) return@filterTo false
            carried[message.id]?.takeIf { it.first === message }?.second
                ?: AgentForwards.carries(message, agentId, display).also { carried[message.id] = message to it }
        }.mapTo(HashSet()) { it.id }
    }

    /** The way down from a window: the newest, read whole. */
    fun jumpToLatest() {
        scope.launch(lane) { if (detached) attach() }
    }

    private fun readQuestion() {
        if (!observing || closed) return
        questionReading?.cancel()
        questionReading = scope.launch(lane) {
            val question = try {
                api.question(agentId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                return@launch
            }
            publish { it.copy(question = question?.takeIf { q -> q.status == "pending" }, answerFailure = null) }
        }
    }

    // Events

    private fun receive(event: ConversationSignal.Event) {
        val payload = event.payload
        // A window around an older message holds nothing new: only what it holds, and whether the agent works, follow.
        if (detached && event.type.startsWith("message.") && event.type != "message.deleted") {
            val id = payload["messageId"].str ?: payload["message"].obj?.get("id").str
            if (id == null || id !in messages) return
        }
        when (event.type) {
            "message.created", "message.updated", "message.partial" -> {
                // One that fails the protocol's check is its placeholder; one with no ID to place it by comes with history.
                val message = Message.decode(payload["message"], "").takeIf { it.id.isNotEmpty() } ?: return reconcileSoon()
                val seq = payload["seq"].num?.toInt()
                val calls = messages[message.id]?.content.orEmpty().filterIsInstance<Block.ToolCall>().filter { it.id != null }.associate { it.id to it.running }
                val after = follow(message.id, when (event.type) {
                    "message.created" -> MessageStream.Event.Created(message)
                    "message.updated" -> MessageStream.Event.Updated(message, seq)
                    else -> MessageStream.Event.Partial(message, seq ?: return)
                })
                // Deleted: it stays gone until its own `message.created`.
                if (after is MessageStream.Deleted) return
                for (block in messages[message.id]?.content.orEmpty()) {
                    if (block !is Block.ToolCall || block.id == null) continue
                    if (block.running && block.id !in calls) callStarts.putIfAbsent(block.id, now())
                    if (!block.running && calls[block.id] == true) callTimes[block.id] = maxOf(0, now() - (callStarts[block.id] ?: message.createdAt))
                }
                confirmed(message.id)
                uploads.clear(message.id)
                val runId = payload["runId"].str
                if (runId != null) place(message.id, runId)
                else if (message.id !in pending && runs.none { message.id in it.second }) pending += message.id
                rereadWhenDue()
            }
            "message.delta" -> {
                val id = payload["messageId"].str ?: return
                val index = payload["blockIndex"].num?.toInt() ?: return
                val append = payload["append"].str ?: return
                val offset = payload["offset"].num?.toInt() ?: return
                // A placeholder has no blocks to grow: the message's update is checked again.
                if (messages[id]?.undisplayable != null) return
                val before = streams[id]
                val shown = messages[id]
                val after = follow(id, MessageStream.Event.Delta(MessageDelta(id, index, offset, append, payload["seq"].num?.toInt(), payload["firstSeq"].num?.toInt())))
                val grown = after.message
                if (after !is MessageStream.Live || grown == null || grown === shown) {
                    rereadWhenDue()
                    return
                }
                val placed = payload["runId"].str?.let { place(id, it) } == true
                // This delta alone, on its block: words for a block that already streams in its row go to that row alone, no new state.
                val alone = (before as? MessageStream.Live)?.buffered.isNullOrEmpty()
                if (!placed && alone && builder.grow(grown, index)) {
                    keepSoon()
                    return
                }
            }
            "message.deleted" -> {
                val id = payload["messageId"].str ?: return
                follow(id, MessageStream.Event.Deleted)
                forget(id)
            }
            "message.reactions.updated" -> {
                val id = payload["messageId"].str ?: return
                val message = messages[id] ?: return
                messages[id] = message.copy(reactions = (message.reactions ?: Reactions.NONE).updated(payload, self()?.let { Reactor(false, it) }) ?: return)
            }
            "run.started" -> {
                val run = payload["run"].obj ?: return
                lastTurn()?.let { last -> runInfo[last]?.let { runInfo[last] = it.copy(status = "completed") } }
                if (!detached) accept(payload["acceptedMessageIds"].strings(), run["id"].str ?: return)
                activeRunStartedAt = run["startedAt"].long
                running = true
                runInfo[run["id"].str!!] = RunInfo.of(run, "running")
            }
            "run.boundary" -> {
                val run = payload["startedRun"].obj ?: return
                // The steered run ended: when, and why.
                finish(payload["finishedRun"].obj)?.let(::settle)
                if (!detached) accept(payload["acceptedMessageIds"].strings(), run["id"].str ?: return)
                activeRunStartedAt = run["startedAt"].long
                running = true
                runInfo[run["id"].str!!] = RunInfo.of(run, "running")
            }
            "run.finished" -> {
                val run = payload["run"].obj
                finish(run)?.let(::settle)
                // A standalone run was stored finished, beside any turn going on, which goes on.
                if (run?.let(Run::standalone) != true) {
                    activeRunStartedAt = null
                    running = false
                    callStarts.clear()
                    agent = agent?.copy(status = "idle")
                }
                if (visible) markRead()
            }
            "agent.updated" -> {
                val changes = payload["changes"].obj ?: return
                val before = agent?.pendingQuestionId
                agent = agent?.merge(changes)
                if (agent?.isWorking == false && "status" in changes) {
                    activeRunStartedAt = null
                    running = false
                }
                if ("pendingQuestionId" in changes) {
                    val now = changes["pendingQuestionId"].str
                    // One whose answer is on its way stays until the answer settles it.
                    if (now == null) { if (!snapshot.answering) publish { it.copy(question = null) } } else if (now != before) readQuestion()
                }
            }
            "question.created" -> {
                val question = Question.parse(payload["question"]) ?: return
                publish { it.copy(question = question.takeIf { q -> q.status == "pending" }, answerFailure = null) }
            }
            "question.updated" -> {
                val id = payload["questionId"].str ?: return
                val changes = payload["changes"].obj
                val status = changes?.get("status").str
                val current = snapshot.question
                if (current?.id == id && status != null && status != "pending") {
                    // Answered here or elsewhere: it settles in its turn, as answered.
                    if (status == "answered") answered[id] = current.copy(status = status, answers = changes?.get("answers").obj?.let(Question::answersOf) ?: current.answers)
                    publish { it.copy(question = null) }
                }
            }
            "agent.draft.updated" -> Draft.parse(payload["draft"])?.let(::adoptDraft)
            "agent.context.updated" -> {
                // A whole replacement; null clears it (a fresh conversation). Only the meter moves: no rows to derive.
                val value = payload["context"] ?: return
                val context = if (value is kotlinx.serialization.json.JsonNull) null else ContextMeasurement.parse(value) ?: return
                if (context == snapshot.context) return
                snapshot = snapshot.copy(context = context)
                _state.value = snapshot
                return
            }
            // The whole catalog, which replaces what was known.
            "agent.slash_commands.updated" -> {
                val commands = SlashCommand.parseAll(payload["slashCommands"]) ?: return
                publish { it.copy(commands = commands) }
            }
            else -> return
        }
        publish()
        keepSoon()
    }

    private fun kotlinx.serialization.json.JsonElement?.strings(): List<String> = arr.orEmpty().mapNotNull { it.str }

    /** A run ended, as [run] says, else the newest one: no longer running. Its ID. */
    private fun finish(run: JsonObject?): String? {
        val id = run?.get("id").str ?: lastTurn() ?: return null
        runInfo[id] = run?.let { RunInfo.of(it, "completed") } ?: runInfo[id]?.copy(status = "completed") ?: RunInfo("completed", null)
        return id
    }

    /** [runId] finished: its messages take no more deltas or partials, and one left dirty is read again. */
    private fun settle(runId: String) {
        runs.firstOrNull { it.first == runId }?.second?.toList()?.forEach { follow(it, MessageStream.Event.RunFinished) }
        rereadWhenDue()
    }

    /** Opens a finished turn on its work, or folds it again. */
    fun toggleTurn(turn: String) {
        scope.launch(lane) {
            // A turn watched to its end folds first; after that it opens and folds as any.
            if (!(grouped?.value == true && settling.remove(turn)) && !expanded.remove(turn)) expanded += turn
            publish()
        }
    }

    /** Opens a person's long message whole, or cuts it back to its first lines, by its row's key. */
    fun toggleMessage(key: String) {
        scope.launch(lane) {
            if (!opened.remove(key)) opened += key
            publish()
        }
    }

    /** Puts the message in its run; true when that moved it. */
    private fun place(messageId: String, runId: String): Boolean {
        var moved = pending.remove(messageId)
        val run = runs.firstOrNull { it.first == runId }
        if (run == null) {
            runs += runId to arrayListOf(messageId)
            moved = true
        } else if (messageId !in run.second) {
            run.second += messageId
            moved = true
        }
        return moved
    }

    /** The accepted messages open their run, in the order they were taken. */
    private fun accept(ids: List<String>, runId: String) {
        val run = runs.firstOrNull { it.first == runId } ?: (runId to ArrayList<String>()).also { runs += it }
        run.second.addAll(0, ids.filter { it !in run.second })
        pending.removeAll(ids.toSet())
        for (id in ids) messages[id]?.let { messages[id] = it.copy(status = "accepted") }
    }

    private var reconciling: Job? = null

    /** History disagreed with an event: read again once things settle. */
    private fun reconcileSoon() {
        if (!observing || closed) return
        reconciling?.cancel()
        reconciling = scope.launch(lane) {
            delay(300)
            reload()
        }
    }

    // Sending

    /**
     * Draws the message at once and delivers it; false when there is nothing
     * to send. A new chat's messages go once its task or bot is made
     * ([ensureCreated], in [pump]); the first fixes what it will be. A new
     * chat's first words that are `/skill args`, one of the computer's
     * skills it offers, go as a skill does in a chat ([runCommand]): `/name
     * args`, asking for `read_skill` once the agent made offers it
     * ([skillRequested]).
     */
    fun send(text: String, images: List<Block.Image> = emptyList(), forward: PendingForward? = null, replyTo: RepliedMessage? = null): Boolean {
        val trimmed = text.trim()
        if (trimmed.isEmpty() && images.isEmpty() && forward == null) return false
        if (outbox != null) {
            submitCloud(text, inline = images, forward = forward, replyTo = replyTo)
            return true
        }
        val id = ConversationApi.clientId()
        scope.launch(lane) {
            val skill = if (!created && outgoing.isEmpty() && images.isEmpty() && forward == null) SlashCommands.invocation(trimmed, snapshot.commands) else null
            val words = skill?.let { skillText(it.command.name, it.arguments) } ?: trimmed
            if (!created) locked = true
            queue(Outgoing(id, words, images, skill = skill?.command?.name, sentAt = now(), forward = forward, replyTo = replyTo))
            setDraftNow("")
            publish()
            pump()
        }
        return true
    }

    /**
     * A voice call's send (iOS's `send(id:text:)`): [text] exactly as given,
     * under the caller's [id], delivered in order with the composer's. The
     * composer's draft is left as it is. A new chat's first message makes its
     * task or bot, as the composer's does. False for an [id] this
     * conversation already has, which goes only once.
     */
    suspend fun sendAs(id: String, text: String): Boolean = withContext(lane) {
        if (closed || text.isBlank()) return@withContext false
        if (outbox != null) return@withContext submitCloud(text, id = id, voice = true).await()
        if (outgoing.any { it.id == id } || id in messages) return@withContext false
        if (!created) locked = true
        queue(Outgoing(id, text, emptyList(), voice = true, sentAt = now()))
        publish()
        pump()
        true
    }

    /**
     * Sends [sticker] as a message of its own, drawn at once and delivered
     * in order with the composer's, in answer to [replyTo]. The draft and
     * whatever is attached to it stay as they are. A new chat's first message makes its task or bot.
     */
    fun sendSticker(sticker: com.slopus.happy.stickers.Sticker, replyTo: RepliedMessage? = null) {
        val id = ConversationApi.clientId()
        val box = outbox
        if (box == null) {
            scope.launch(lane) {
                if (closed) return@launch
                if (!created) locked = true
                queue(Outgoing(id, "", emptyList(), sentAt = now(), replyTo = replyTo, sticker = sticker))
                publish()
                pump()
            }
            return
        }
        val delivery = cloudMetrics?.delivery()
        submitting.update { it + 1 }
        scope.launch(lane) {
            commits.withLock {
                if (closed) return@withLock
                val at = now()
                val ownModel = ownModel
                val selected = mode ?: if (ownModel) null else catalog?.let(::defaultMode)
                try {
                    restoreQueue()
                    // No clear: the draft this was sent beside is still the draft.
                    val record = box.enqueue(CloudSend(agentId, id, "", at, newTask, choice, draftTask, mode = selected, replyTo = replyTo?.toJson(), sticker = sticker, automaton = ownModel), null, emptyList(), emptyList(), emptyList())
                    val send = outgoingOf(record).also { it.delivery = delivery }
                    if (deliveryPhase?.value != SyncPhase.Verified) delivery?.changed(Outcome.Pending)
                    if (!created) locked = true
                    queue(send)
                    publish()
                    watchDelivery()
                    pump()
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { publish { it.copy(alert = Problem.Unknown) } }
            }
        }.invokeOnCompletion { submitting.update { it - 1 } }
    }

    /** The newest run that is a turn, which may still be going: a standalone run ([Run.standalone]) is none. */
    private fun lastTurn(): String? = runs.lastOrNull { runInfo[it.first]?.standalone != true }?.first

    /** Whether [id] is a message here already: one of this phone's sends, or one the computer has. */
    suspend fun has(id: String): Boolean = withContext(lane) { outgoing.any { it.id == id } || id in messages }

    /**
     * [send] with [attachments] (staged copies on this phone): pictures the
     * model reads go inline, read in order with the sends around it; the
     * rest are written into the agent's workspace before the message goes
     * ([WorkspaceUploads]). Pictures that can't be read send nothing: the
     * words go back to an empty composer and an alert says why.
     *
     * [pending] are photos still being read (iOS b03dd48cc): the message is
     * drawn at once with their thumbnails under rings and waits, [PendingPicture.READS]
     * read at a time, until all are in ([prepared]); it then goes with them
     * after [attachments], in the order they were picked.
     */
    fun send(
        text: String,
        attachments: List<AttachmentPreview>,
        pending: List<PendingPicture> = emptyList(),
        forward: PendingForward? = null,
        replyTo: RepliedMessage? = null,
        readPictures: (List<File>) -> List<Block.Image> = InlinePictures::read,
    ): Boolean {
        if (attachments.isEmpty() && pending.isEmpty()) return send(text, forward = forward, replyTo = replyTo)
        if (outbox != null) {
            submitCloud(text, attachments, pending, forward = forward, replyTo = replyTo)
            return true
        }
        val trimmed = text.trim()
        val id = ConversationApi.clientId()
        val (inline, files) = WorkspaceUploads.split(id, attachments)
        val pictures = inline.map { WorkspaceUploads.localFile(it.uri) }
        scope.launch(lane) {
            val images = try {
                if (pictures.isEmpty()) emptyList() else readPictures(pictures)
            } catch (e: Exception) {
                val restore = draft.isBlank() && trimmed.isNotEmpty()
                if (restore) setDraftNow(trimmed)
                publish { it.copy(draftArrivals = it.draftArrivals + if (restore) 1 else 0, alert = Problem.PicturesUnreadable) }
                return@launch
            }
            if (!created) locked = true
            queue(Outgoing(id, trimmed, images, files, pictureFiles(inline), sentAt = now(), waiting = pending.takeIf { it.isNotEmpty() }, forward = forward, replyTo = replyTo))
            setDraftNow("")
            publish()
            if (pending.isEmpty()) pump() else read(id, attachments.size, pending, readPictures)
        }
        return true
    }

    /** Reads message [id]'s [pending] photos, a few at once, and hands them to [prepared] in their order. */
    private fun read(id: String, first: Int, pending: List<PendingPicture>, readPictures: (List<File>) -> List<Block.Image>) {
        scope.launch(io) {
            val gate = Semaphore(PendingPicture.READS)
            val read = coroutineScope {
                pending.map { picture ->
                    async {
                        gate.withPermit {
                            picture to try {
                                picture.read()
                            } catch (e: CancellationException) {
                                throw e
                            } catch (e: Exception) {
                                null
                            }
                        }
                    }
                }.awaitAll()
            }
            withContext(lane) { prepared(id, first, read, readPictures) }
        }
    }

    /**
     * The photos a waiting send waited for, read (null for one that
     * couldn't be): those still in it are added after its pictures and
     * files, and it goes. One that couldn't be read is left out and an
     * alert says so; a message left with nothing is taken back.
     */
    private fun prepared(
        id: String,
        first: Int,
        read: List<Pair<PendingPicture, AttachmentPreview?>>,
        readPictures: (List<File>) -> List<Block.Image>,
    ) {
        val send = outgoing.firstOrNull { it.id == id } ?: return
        val waiting = send.waiting ?: return
        send.waiting = null
        val still = read.filter { (picture, _) -> picture in waiting }
        val kept = still.mapNotNull { it.second }
        val unreadable = kept.size < still.size
        // The thumbnails' rings; the pictures' own start again under their keys.
        uploads.clear(id)
        try {
            val (inline, files) = WorkspaceUploads.split(id, kept, first)
            if (inline.isNotEmpty()) send.images = send.images + readPictures(inline.map { WorkspaceUploads.localFile(it.uri) })
            send.pictureFiles = send.pictureFiles + pictureFiles(inline)
            send.files = send.files + files
        } catch (e: Exception) {
            send.failure = Problem.PicturesUnreadable
            publish()
            return
        }
        if (send.isEmpty) outgoing.remove(send)
        publish { if (unreadable) it.copy(alert = Problem.PicturesUnreadable) else it }
        pump()
    }

    /**
     * Runs a slash command as desktop does: a skill goes as the person's
     * message, `/name` and its arguments, asking the agent to read the skill
     * first (`read_skill`, desktop aa8a2529); any other command runs on the
     * module that offers it, under the composer's mode, and what it does
     * comes as events. Its words are never sent as a message otherwise. The
     * draft that ran it is cleared; a refusal says why
     * ([Problem.CommandGone], [Problem.CommandBusy]).
     */
    fun runCommand(name: String, arguments: String?): Boolean {
        if (!created) return false
        scope.launch(lane) {
            val command = snapshot.commands.firstOrNull { it.name == name }
            if (command == null) {
                publish { it.copy(alert = Problem.CommandGone(name)) }
                return@launch
            }
            val given = arguments?.trim()?.takeIf { it.isNotEmpty() && command.hasArguments }
            if (outbox != null && command.isSkill) {
                submitCloud(skillText(name, given), toolRequest = skillRequest(name))
                return@launch
            }
            setDraftNow("")
            if (command.isSkill) {
                queue(Outgoing(ConversationApi.clientId(), skillText(name, given), emptyList(), toolRequest = skillRequest(name), sentAt = now()))
                publish()
                pump()
                return@launch
            }
            publish()
            try {
                val mode = sendingMode() ?: throw IllegalStateException("No model is set up on this computer.")
                // A command has no stable delivery id. A lost reply is never permission to replay it.
                val answer = if (cloudFiles) api.invokeCommand(agentId, name, given, mode)
                    else withRetries { api.invokeCommand(agentId, name, given, mode) }
                answer.agent?.let { agent = it }
                publish { it.copy(commands = answer.slashCommands ?: it.commands) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: ConversationApiException) {
                val problem = when (e.status) {
                    404 -> Problem.CommandGone(name)
                    409 -> Problem.CommandBusy(name)
                    else -> describe(e)
                }
                publish { it.copy(alert = problem) }
            } catch (e: Exception) {
                publish { it.copy(alert = describe(e)) }
            }
            keepSoon()
        }
        return true
    }

    /** A new chat's Task or Bot and name, as picked; fixed once its first message is in. */
    fun setChoice(next: WorkChoice) {
        scope.launch(lane) {
            if (locked || next == choice || (!makesBots && next.kind == WorkKind.Bot)) return@launch
            // A draft made already takes only Private and its timer, told to the computer at once.
            if (created && !(draftPending && next.kind == WorkKind.Task)) return@launch
            choice = next
            publish()
            if (created) launch {
                try {
                    settlePrivacy()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // Its first message waits for it and tries again ([pump]).
                    publish { it.copy(alert = describe(e)) }
                }
            }
        }
    }

    /**
     * What the catalog says of the task this chat is: a draft opened here empty is new work still
     * ([draftOpen]), its Private as the computer has it; published (here or elsewhere), it is not.
     * [draft] null: the catalog doesn't have the task yet, which says nothing.
     */
    fun followDraft(taskId: String?, draft: Boolean?, private: Boolean) {
        scope.launch(lane) {
            if (!created || draft == null) return@launch
            val open = draft && taskId != null && (draftOpen || (outgoing.isEmpty() && messages.isEmpty()))
            if (open == draftOpen && (taskId == null || taskId == this@Conversation.taskId)) return@launch
            if (open && toldPrivacy == null) {
                toldPrivacy = TaskPrivacy(private, null)
                choice = choice.copy(kind = WorkKind.Task, private = private)
            }
            if (taskId != null) this@Conversation.taskId = taskId
            draftOpen = open
            publish()
        }
    }

    /**
     * Tells the computer Private and its timer as last chosen, once the task is made: on first,
     * then the timer; off, the timer cleared first, while the task may still take one. One at a
     * time; a failure is thrown, and the next asks again. Every send waits for it ([pump]), so
     * nothing is published that the person chose to keep private.
     */
    private suspend fun settlePrivacy() {
        privacyLock.withLock {
            while (true) {
                val id = taskId ?: return
                val told = toldPrivacy ?: return
                val wanted = choice.privacy
                if (told == wanted) return
                if (wanted.private && !told.private) api.setTaskPrivate(id, true)
                if ((wanted.private || told.selfDestructAfterMs != null) && wanted.selfDestructAfterMs != told.selfDestructAfterMs) {
                    api.setTaskSelfDestruct(id, wanted.selfDestructAfterMs)
                }
                if (!wanted.private && told.private) api.setTaskPrivate(id, false)
                toldPrivacy = wanted
            }
        }
    }

    /**
     * Puts [prefix] in the composer, ready for the person to finish: alone
     * when the draft is blank, above the draft (two newlines between)
     * otherwise, and not again when the draft already starts with it. The
     * cursor goes to the prefix's end and the composer takes focus. Only
     * this screen sees it: nothing is saved or sent until the person types.
     * Waits for history, so the agent's own draft is the one kept.
     */
    fun prefill(prefix: String) {
        scope.launch(lane) {
            if (prefix.isEmpty()) return@launch
            state.first { it.loaded }
            val next = when {
                draft.isBlank() -> prefix
                draft.startsWith(prefix) -> draft
                else -> prefix + "\n\n" + draft
            }
            val arrived = next != draft
            draft = next
            publish {
                it.copy(
                    draftArrivals = it.draftArrivals + if (arrived) 1 else 0,
                    composerFocus = ComposerFocus((it.composerFocus?.serial ?: 0) + 1, prefix.length),
                )
            }
        }
    }

    /** What [putInDraft] wrote that the agent hasn't got yet, and who to tell when it has. */
    private var unkept: Pair<String, () -> Unit>? = null

    /**
     * [prefill] for [words] that are the person's already (shared from another
     * app), so they are the draft from the start: saved with the agent at once,
     * as typed ones are after a pause. [onKept] hears when the agent has them, or
     * they were sent or cleared; until then whoever asked still holds them, and
     * asks again when the chat next opens. Asked again meanwhile, nothing doubles.
     */
    fun putInDraft(words: String, onKept: () -> Unit) {
        scope.launch(lane) {
            if (words.isEmpty()) return@launch
            state.first { it.loaded }
            val before = unkept?.first
            unkept = words to onKept
            if (before == words) return@launch
            val next = when {
                draft.isBlank() -> words
                draft.startsWith(words) -> draft
                // More came before the first was kept: only the new goes above.
                before != null && words.endsWith(before) && draft.startsWith(before) -> words.removeSuffix(before) + draft
                else -> words + "\n\n" + draft
            }
            val arrived = next != draft
            setDraftNow(next)
            if (created) saveDraftSoon(0)
            publish {
                it.copy(
                    draftArrivals = it.draftArrivals + if (arrived) 1 else 0,
                    composerFocus = ComposerFocus((it.composerFocus?.serial ?: 0) + 1, words.length),
                )
            }
        }
    }

    /** What [appendToDraft] wrote that the agent hasn't got yet, and who to tell when it has. */
    private var unappended: Pair<String, () -> Unit>? = null

    /**
     * [words] at the end of the draft, after what is there (a link sent here
     * from the share sheet), never in its place, and the caret after them;
     * kept and told of as [putInDraft]'s are.
     */
    fun appendToDraft(words: String, onKept: () -> Unit) {
        scope.launch(lane) {
            if (words.isEmpty()) return@launch
            state.first { it.loaded }
            val before = unappended?.first
            unappended = words to onKept
            if (before == words) return@launch
            val next = when {
                draft.isBlank() -> words
                draft.trimEnd().endsWith(words) -> draft
                // More came before the first was kept: only the new goes after.
                before != null && words.startsWith(before) && draft.trimEnd().endsWith(before) -> draft.trimEnd() + words.removePrefix(before)
                else -> com.slopus.happy.messaging.MessagingTextDrafts.after(draft, words)
            }
            val arrived = next != draft
            setDraftNow(next)
            if (created) saveDraftSoon(0)
            publish {
                it.copy(
                    draftArrivals = it.draftArrivals + if (arrived) 1 else 0,
                    composerFocus = ComposerFocus((it.composerFocus?.serial ?: 0) + 1, next.length),
                )
            }
        }
    }

    private fun wordsKept() {
        unkept?.second?.invoke()
        unkept = null
        unappended?.second?.invoke()
        unappended = null
    }

    /**
     * A Gen UI action's [result] as this person's message to this agent,
     * drawn at once under the ID the computer will tell the agent with
     * ([GenUiActionResult.messageId]), so its copy takes this one's place
     * as an ordinary send's echo does. Nothing is sent from here.
     */
    fun showActionResult(result: GenUiActionResult) {
        val id = result.messageId ?: return
        scope.launch(lane) {
            if (id in messages) return@launch
            outgoing.removeAll { it.id == id && it.action != null }
            outgoing += Outgoing(id, "", emptyList(), sentAt = now(), action = result)
            publish()
        }
    }

    /** Takes back [showActionResult]'s message [messageId]: the computer told the agent otherwise, or not at all. */
    fun dropActionResult(messageId: String) {
        scope.launch(lane) {
            if (outgoing.removeAll { it.id == messageId && it.action != null }) publish()
        }
    }

    /** A failed send, queued again under the same id. */
    fun retrySend(id: String) {
        scope.launch(lane) {
            val send = outgoing.firstOrNull { it.id == id && it.failure != null } ?: return@launch
            if (send.failure == Problem.PicturesUnreadable && send.pictureFiles.size != send.images.size) {
                try { send.images = withContext(io) { InlinePictures.read(send.pictureFiles.map { it.file }) } }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { return@launch }
            }
            try { send.stored?.let { it.copy(failed = false, refused = false).let { again -> outbox?.revise(again); if (!send.accepted) send.stored = again } } }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { return@launch }
            send.failure = null
            send.retryable = false
            send.refused = false
            deferredDelivery?.cancel()
            publish()
            pump()
        }
    }

    /** Drops a failed send; its words go back to the composer when that is empty. */
    fun discardSend(id: String) {
        scope.launch(lane) {
            val send = outgoing.firstOrNull { it.id == id && it.failure != null } ?: return@launch
            try { outbox?.remove(agentId, id) }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { publish { it.copy(alert = Problem.Unknown) }; return@launch }
            outgoing.remove(send)
            pump()
            if (draft.isBlank() && send.text.isNotEmpty()) {
                setDraftNow(send.text)
                publish { it.copy(draftArrivals = it.draftArrivals + 1) }
            } else {
                publish()
            }
        }
    }

    /** A covered screen has no history subscription. Check its uncertain IDs without marking it current. */
    private suspend fun reconcileCovered(generation: Long) {
        try {
            val ids = coroutineScope {
                val start = async { api.bootstrap(agentId) }
                val page = async { api.messages(agentId) }
                (start.await().pending + page.await().runs.flatMap { it.messages }).mapTo(hashSetOf()) { it.id }
            }
            outgoing.filter { it.id in ids }.forEach { confirmed(it.id) }
            publish()
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { /* An unavailable history cannot prevent replay under the same id. */ }
        reconciledOn = generation
    }

    /** Delivers what waits, oldest first, one at a time. */
    private fun pump() {
        if (pumping?.isActive == true || deliveryPhase?.value?.let { it != SyncPhase.Verified } == true) return
        val startedOn = deliveryGeneration()
        pumping = scope.launch(lane) {
            while (deliveryPhase == null || deliveryPhase.value == SyncPhase.Verified) {
                val join = joiningTask
                if (join != null) {
                    join.join()
                    if (joiningTask === join) joiningTask = null
                    continue
                }
                // A failed message stays at the head until it is retried or discarded; one that only lost its reply or forward holds up nothing.
                val next = outgoing.firstOrNull { !it.accepted && it.action == null && !it.refused && (outbox != null || it.failure == null) } ?: break
                if (next.failure != null) break
                // Its photos still being read: it and everything after it wait ([prepared]).
                if (next.waiting != null) break
                val generation = deliveryGeneration()
                // A previous socket/process may have died after committing this id. A first
                // attempt cannot have an echo to find. Never skip over an uncertain head.
                if (outbox != null && created && next.attempted && next.attemptedOn != generation && !reconciled(generation)) {
                    if (observing) {
                        if (reading?.isActive != true) reload()
                        reading?.join()
                    } else reconcileCovered(generation)
                    continue
                }
                writing = next.id
                // A create that fails is told as `task_created` or `bot_created`, not as this send's error too.
                var made = false
                try {
                    next.images.indices.forEach { uploads.set(UploadBoard.pictureKey(next.id, it), UploadPhase.Preparing) }
                    ensureCreated(voice = next.voice)
                    made = true
                    // A draft made before Private was chosen: the computer has it first.
                    settlePrivacy()
                    val mode = next.stored?.mode
                        ?: if (ownModel || next.stored?.automaton == true) this@Conversation.mode
                        else sendingMode() ?: throw IllegalStateException("No model is set up on this computer.")
                    // Pictures inline and files in the workspace only where the computer takes no attachments.
                    val attached = attachments(next)
                    val attachments = attached ?: upload(next.files)
                    val images = if (attached == null) next.images else emptyList()
                    // The words go as this try went, whatever the route's memory says by the time they do.
                    val text = wire(next, attaching = cloudFiles || attached != null)
                    skillRequested(next)
                    if (next.accepted) continue
                    next.stored?.let { saved ->
                        val fixed = saved.copy(task = null, mode = mode, skill = next.skill, toolRequest = next.toolRequest, failed = false)
                        if (fixed != saved) {
                            outbox?.revise(fixed)
                            if (!next.accepted) next.stored = fixed
                        }
                    }
                    val deliver: suspend (List<SentAttachment>) -> Message? = { files ->
                        withRetries {
                            if (next.accepted) return@withRetries null
                            // The bytes of each picture's base64 written say how far it is.
                            var ranges: UploadRanges? = null
                            // A progress observer forces a dedicated upload socket. Only inline
                            // pictures have bytes to report on this POST.
                            val progress = if (images.isEmpty()) kotlin.coroutines.EmptyCoroutineContext
                            else com.slopus.happy.connection.BodyProgress { body, sent ->
                                val found = ranges ?: UploadRanges(body, images.map { it.data }).also { ranges = it }
                                found.shares(sent).forEachIndexed { index, share ->
                                    uploads.set(UploadBoard.pictureKey(next.id, index), if (share >= 1f) UploadPhase.Done else UploadPhase.Uploading(share))
                                }
                            }
                            withContext(progress) {
                                if (deliveryPhase != null) {
                                    if (deliveryPhase.value != SyncPhase.Verified || generation != deliveryGeneration()) throw CancellationException("Chat link changed")
                                    next.attempted = true
                                    next.attemptedOn = generation
                                }
                                val sticker = next.sticker
                                // Never `?:` over the answer: one without the message would send a second, empty one.
                                if (sticker != null) api.sendSticker(agentId, next.id, sticker.id, mode, next.replyTo?.messageId)
                                else api.send(agentId, next.id, text, images, mode, next.toolRequest, files, next.forward, next.replyTo?.messageId)
                            }
                        }
                    }
                    val message = try {
                        deliver(attachments)
                    } catch (e: ConversationApiException) {
                        // An upload the computer let go of before the message went (unsent for 24 h): checked and sent again once.
                        when {
                            // The sticker's bytes went between the server's reading and sending it: once more, by itself.
                            next.sticker != null && e.code == StickersStore.CHANGED -> deliver(emptyList())
                            attached == null || e.code != "attachment_not_found" -> throw e
                            else -> deliver(attachments(next) ?: throw e)
                        }
                    }
                    // All there, whatever the transport told on the way; the echo clears them.
                    images.indices.forEach { uploads.set(UploadBoard.pictureKey(next.id, it), UploadPhase.Done) }
                    settle(next)
                    deliveryFailures = 0
                    // The first message of new work is its start: the person's next new chat opens on it.
                    if (starting) {
                        starting = false
                        mode?.let {
                            recordStarted(it)
                            onStarted(it)
                        }
                    }
                    if (message != null && message.id !in messages) {
                        if (outbox != null && observing && (held != null || !reconciled(generation))) acknowledgedDuringRead += message.id
                        showAcknowledgement(message)
                        outgoing.remove(next)
                    }
                    if (activeRunStartedAt == null) activeRunStartedAt = now()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (next.accepted) continue
                    uploads.clear(next.id)
                    val unforwardable = if (next.forward == null || e !is ConversationApiException) null else when {
                        e.status == 404 && e.code != "attachment_not_found" -> Problem.ForwardUnavailable
                        e.status == 409 && e.code == com.slopus.happy.messaging.ClusterMessaging.DELETED -> Problem.ForwardGone
                        e.status == 409 && e.code in com.slopus.happy.messaging.ClusterMessaging.NOTHING_TO_PASS_ON -> describe(e)
                        else -> null
                    }
                    if (unforwardable != null) {
                        unforwarded(next, unforwardable)
                        continue
                    }
                    val unanswerable = next.replyTo?.let { (e as? ConversationApiException)?.takeIf { it.status == 409 }?.code }?.let(REPLY_REFUSALS::get)
                    if (unanswerable != null) {
                        unanswered(next, unanswerable)
                        continue
                    }
                    // A server that no longer has stickers answers 404: this one can't be had.
                    next.failure = if (next.sticker != null && (e as? ConversationApiException)?.status == 404) Problem.StickerGone
                        else if ((next.forward != null || next.replyTo != null) && (e as? ConversationApiException)?.code == com.slopus.happy.messaging.ClusterMessaging.UNFINISHED) Problem.ForwardUnfinished
                        else describe(e)
                    next.retryable = retryable(e)
                    // It keeps its forward, to send again once there is room; what comes after it needn't wait for that.
                    val noRoom = next.forward != null && e is ConversationApiException && e.status == 409 && e.code in com.slopus.happy.messaging.ClusterMessaging.NO_ROOM
                    next.refused = noRoom
                    if (outbox != null) {
                        next.delivery?.changed(if (next.retryable) Outcome.Pending else Outcome.Failed)
                        if (next.retryable) {
                            // No stream transition is guaranteed for a broken query socket. One
                            // delayed attempt per chat, backed off and interruptible by a reconnect.
                            deferredDelivery?.cancel()
                            val wait = minOf(30_000L, 2_000L shl deliveryFailures.coerceAtMost(4))
                            deliveryFailures++
                            deferredDelivery = scope.launch(lane) {
                                delay(wait)
                                if (next.retryable && next in outgoing) {
                                    next.failure = null
                                    next.retryable = false
                                    publish()
                                    pump()
                                }
                            }
                        } else {
                            try { next.stored?.let { outbox.revise(it.copy(failed = true, refused = noRoom)) } }
                            catch (cancelled: CancellationException) { throw cancelled }
                            catch (_: Exception) { /* The original payload is still recoverable. */ }
                        }
                    }
                    // The failed bubble has only a delivery mark; explain a file refusal as well.
                    if (noRoom || e is FilesUnavailable || e is FileTooLarge || next.failure == Problem.StickerGone) publish { it.copy(alert = next.failure) }
                    if (next.failure == Problem.StickerGone) onStickerGone()
                    if (made) errorShown(ErrorArea.MessageSend, AnalyticsReasons.error(e))
                } finally {
                    writing = null
                }
                publish()
            }
        }
        pumping?.invokeOnCompletion { cause ->
            // A fast re-verification can conflate the pause while authorization is suspended.
            if (cause is CancellationException && deliveryPhase != null && startedOn != deliveryGeneration()) {
                scope.launch(lane) { if (!closed) pump() }
            }
        }
    }

    private fun reconciled(generation: Long) = reconciledOn == generation ||
        snapshot.synced && !snapshot.syncing && preloadCovers(generation)

    /**
     * The message [send] forwards can't be forwarded, for good: nothing went, and nothing
     * goes on its own. Its words go back to the composer when that is empty;
     * a send that can't (words over a newer draft, files) stays as a failed
     * one without the forward, to send again or discard.
     */
    private suspend fun unforwarded(send: Outgoing, problem: Problem) {
        send.forward = null
        send.refused = true
        val words = send.text
        val returns = send.images.isEmpty() && send.files.isEmpty() && send.toolRequest == null && (words.isEmpty() || draft.isBlank())
        try {
            if (returns) outbox?.remove(agentId, send.id)
            else send.stored?.copy(forward = null, failed = true, refused = true)?.let { outbox?.revise(it); send.stored = it }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { /* The next open asks the server again. */ }
        if (returns) outgoing.remove(send) else send.failure = problem
        send.retryable = false
        if (returns && words.isNotEmpty()) setDraftNow(words)
        publish { it.copy(alert = problem, draftArrivals = it.draftArrivals + if (returns && words.isNotEmpty()) 1 else 0) }
    }

    /** The message [send] answers can't be answered: nothing went, and [send] stays as a failed one that answers nothing, to send again or discard. */
    private suspend fun unanswered(send: Outgoing, problem: Problem) {
        send.replyTo = null
        send.refused = true
        send.failure = problem
        send.retryable = false
        send.delivery?.changed(Outcome.Failed)
        try { send.stored?.copy(replyTo = null, failed = true, refused = true)?.let { outbox?.revise(it); send.stored = it } }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { /* The next open asks the server again. */ }
        publish { it.copy(alert = problem) }
    }

    /**
     * Takes picture [index] out of message [id] while it is still on its
     * way (iOS `removeAttachment`): what is being written stops and the rest
     * goes again under the same id; a message left with nothing is taken
     * back whole. A picture already all written stays.
     */
    fun removePicture(id: String, index: Int) {
        scope.launch(lane) {
            val send = outgoing.firstOrNull { it.id == id && !it.accepted } ?: return@launch
            // A photo still being read: it is left out when the rest come.
            val waiting = send.waiting
            if (waiting != null && index - send.images.size in waiting.indices) {
                send.waiting = waiting.filterIndexed { i, _ -> i != index - send.images.size }
                publish()
                return@launch
            }
            if (index !in send.images.indices || uploads.phase(UploadBoard.pictureKey(id, index)) == UploadPhase.Done) return@launch
            // A Cloud image belongs to a committed payload. Never change the bytes under
            // an id that the server may already have accepted.
            if (send.stored != null) return@launch
            // Nothing still writing sends the message as it was.
            pumping?.takeIf { it.isActive && writing == id }?.let {
                it.cancel()
                it.join()
            }
            if (send.accepted) return@launch pump()
            send.images = send.images.filterIndexed { i, _ -> i != index }
            send.pictureFiles = send.pictureFiles.filterIndexed { i, _ -> i != index }
            // What is left starts again under its new keys.
            uploads.clear(id)
            if (send.isEmpty) outgoing.remove(send)
            publish()
            pump()
        }
    }

    /**
     * Writes a send's [files] into the agent's workspace, each once: a retry
     * skips what went up, and the same bytes again count as written.
     */
    private suspend fun upload(files: List<OutgoingFile>): List<SentAttachment> {
        if (cloudFiles) return attach(files)
        if (files.all { it.uploaded }) return emptyList()
        val workspaceId = agent?.workspaceId
            ?: withRetries { api.bootstrap(agentId) }.agent.workspaceId
            ?: throw IllegalStateException("This chat has no folder on the computer to put files in.")
        // Each goes whole as one JSON request, which an older computer takes up to 50 MB.
        files.firstOrNull { !it.uploaded && it.size > AttachAccepts.WORKSPACE_MAX_FILE_BYTES }?.let { throw FileTooLarge(it.name, AttachAccepts.WORKSPACE_MAX_FILE_BYTES) }
        for (file in files) {
            if (file.uploaded) continue
            withRetries { api.uploadFile(workspaceId, file.path, file.file, io) }
            file.uploaded = true
        }
        return emptyList()
    }

    /**
     * [files] as the agent's Happy Cloud attachments, each uploaded once: a
     * file past what the server takes fails before any is read, and a
     * server without the route says it takes none yet. A small one goes in
     * one request; a larger one in chunks ([AttachmentUploads]), read a
     * chunk at a time.
     */
    private suspend fun attach(files: List<OutgoingFile>): List<SentAttachment> {
        files.firstOrNull { it.size > AttachAccepts.AGENT_MAX_FILE_BYTES }?.let { throw FileTooLarge(it.name, AttachAccepts.AGENT_MAX_FILE_BYTES) }
        for (file in files) {
            if (file.attachmentId != null) continue
            file.attachmentId = try {
                if (file.size <= AttachmentUploads.DIRECT) withRetries { api.uploadAttachment(agentId, file, io) }
                else api.attach(agentId, file, io, retryDelayMillis)
            } catch (e: AttachmentRouteMissing) {
                throw FilesUnavailable()
            } catch (e: ConversationApiException) {
                if (e.status == 404 || e.status == 405 || e.status == 501) throw FilesUnavailable()
                if (e.status == 413) throw FileTooLarge(file.name, AttachAccepts.AGENT_MAX_FILE_BYTES)
                throw e
            }
        }
        return files.map { SentAttachment(it.attachmentId!!, it.name) }
    }

    /**
     * A send's pictures and files as the agent's attachments
     * ([AttachmentUploads]): a retry goes on from what the computer holds,
     * and one already uploaded is only asked after, since an unsent upload
     * expires. Each picture's ring follows its bytes, and its bytes are kept
     * for its tile. Null for a send with neither, and where the computer has
     * no attachments route, which is remembered for its connection a while.
     */
    private suspend fun attachments(send: Outgoing): List<SentAttachment>? {
        if (attachmentRoute.missing) return null
        val pictures = send.pictureFiles
        val all = pictures + send.files
        // Pictures without files of their own can only go inline.
        if (all.isEmpty() || pictures.size != send.images.size) return null
        val sizes = withContext(io) { all.map { it.file.length() } }
        all.zip(sizes).firstOrNull { (_, size) -> size > AttachAccepts.AGENT_MAX_FILE_BYTES }?.let { (file, _) -> throw FileTooLarge(file.name, AttachAccepts.AGENT_MAX_FILE_BYTES) }
        all.forEachIndexed { index, file ->
            val key = UploadBoard.pictureKey(send.id, index).takeIf { index < pictures.size }
            val size = sizes[index].coerceAtLeast(1)
            file.attachmentId = try {
                api.attach(agentId, file, io, retryDelayMillis) { sent -> key?.let { uploads.set(it, UploadPhase.Uploading(sent.toFloat() / size)) } }
            } catch (e: AttachmentRouteMissing) {
                // Only a send's first request tells: once any is in, the computer has the route.
                if (all.any { it.attachmentId != null }) throw e
                attachmentRoute.markMissing()
                return null
            } catch (e: ConversationApiException) {
                if (e.status == 413) throw FileTooLarge(file.name, AttachAccepts.AGENT_MAX_FILE_BYTES)
                throw e
            }
            key?.let { uploads.set(it, UploadPhase.Done) }
            withContext(io) { runCatching { keepAttachment(file.attachmentId!!, file.file) } }
        }
        return all.mapIndexed { index, file -> SentAttachment(file.attachmentId!!, file.name, picture = index < pictures.size) }
    }

    /** The composer's [inline] pictures as files of their own, for a computer that takes them as attachments. */
    private fun pictureFiles(inline: List<AttachmentPreview>): List<OutgoingFile> =
        inline.map { OutgoingFile(WorkspaceUploads.localFile(it.uri), it.name, it.mimeType, it.size, path = "") }

    /** Files go as attachments: on Happy Cloud, and to a computer with the route. */
    private val attaches: Boolean get() = cloudFiles || !attachmentRoute.missing

    /** What [send] says: its words where its files go as attachments beside them ([attaching]); else with the paths it wrote them to. */
    private fun wire(send: Outgoing, attaching: Boolean): String = if (attaching) send.text else WorkspaceUploads.text(send.text, send.files)

    /** [send] as its bubble reads until the agent has it: its files listed by name where they go as attachments, else by path. */
    private fun shown(send: Outgoing): String =
        if (attaches) WorkspaceUploads.listed(send.text, send.files.map { it.name }) else wire(send, attaching = false)

    /**
     * New work's first `/skill args` ([Outgoing.skill]) asks for the skill
     * only once the agent just made offers it (its bootstrap's catalog);
     * otherwise, a project skill of another name or one switched off
     * meanwhile, the words go as they are, so nothing typed is lost.
     * Decided once: a retry sends the same message.
     */
    private suspend fun skillRequested(send: Outgoing) {
        val name = send.skill ?: return
        val offered = withRetries { api.bootstrap(agentId) }.slashCommands.orEmpty().any { it.name == name && it.isSkill }
        if (offered) send.toolRequest = skillRequest(name)
        send.skill = null
    }

    /**
     * The task or bot a new chat lives in, made once: a retry repeats the
     * same ids, which is the same one. [voice]: its first message was said
     * in a call, where the task was asked for.
     */
    private suspend fun ensureCreated(voice: Boolean = false) {
        val task = newTask ?: return
        val work = creating ?: scope.async(lane) {
            val sent = choice
            val made = try {
                withRetries { api.createWork(task, sent, draft = draftTask && sent.kind == WorkKind.Task) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                recordCreated(AnalyticsReasons.create(e), voice)
                throw e
            }
            recordCreated(null, voice)
            if (sent.kind == WorkKind.Task) {
                taskId = task.taskId
                toldPrivacy = sent.privacy
                // Made as the chat opened: new work still, until its first message.
                if (draftTask && outgoing.isEmpty()) draftOpen = true
            }
            newTask = null
            onTaskCreated(made)
            (made["task"] ?: made["bot"]).obj?.get("agent")?.let(AgentInfo::parse)?.let { agent = it }
            // The computer's skills were the new chat's; the agent's own catalog comes with its history.
            publish { it.copy(created = true, commands = emptyList()) }
            // Typed while it was made: that goes up now under the real agent.
            if (!draftSynced) saveDraftSoon(0)
            reload()
        }.also { creating = it }
        try {
            work.await()
        } finally {
            if (creating === work && !work.isActive) creating = null
        }
    }

    /**
     * A [draftTask]'s task and agent, made as the chat opens so it is in
     * Recent from the start; one that fails (offline) is asked for again on
     * the next resync or by the first send, under the same ids.
     */
    private fun CoroutineScope.makeDraft() {
        if (created || creating != null || deliveryPhase?.value?.let { it != SyncPhase.Verified } == true) return
        launch {
            try {
                ensureCreated()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
            }
        }
    }

    private fun retryable(e: Exception): Boolean = transient(e) || cloudFiles && when (e) {
        is ConversationApiException -> e.status == 408 || e.status == 429
        is com.slopus.happy.agent.AgentApiException -> e.status == 408 || e.status == 429 || e.status >= 500
        is java.io.IOException -> e !is javax.net.ssl.SSLHandshakeException && e !is java.io.FileNotFoundException
        else -> false
    }

    private suspend fun <T> withRetries(block: suspend () -> T): T {
        var attempt = 0
        while (true) {
            try {
                return block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (!retryable(e) || ++attempt >= 3) throw e
                writing?.let { id -> outgoing.firstOrNull { it.id == id }?.delivery?.changed(Outcome.Pending) }
                delay(retryDelayMillis * attempt)
            }
        }
    }

    /**
     * `task_created` or `bot_created` as the attempt ended; [error] null when
     * it worked. A new chat is opened from home (or the tablet's sidebar,
     * home there), so a task is asked for at home, or in a call.
     */
    private fun recordCreated(error: CreateError?, voice: Boolean) {
        record(if (choice.kind == WorkKind.Bot) AnalyticsEvent.BotCreated(error) else AnalyticsEvent.TaskCreated(if (voice) TaskSource.Voice else TaskSource.Home, error))
    }

    /**
     * Takes [send] to deliver ([pump]). The person sent it: its
     * `message_sent` goes now, once, with the mode it goes with as things
     * stand, whether or not it ever reaches the computer, and not again on
     * a retry. Steering: something before it is still running or on its way.
     */
    private fun queue(send: Outgoing) {
        // Sending from a window goes down to the newest, where the message is.
        if (detached) attach()
        val newWork = starting && outgoing.isEmpty()
        val steering = !newWork && (running || agent?.isWorking == true || outgoing.any { it.failure == null && it.action == null })
        outgoing += send
        replyIsAwaited()
        sent()
        recordSent(send, mode ?: catalog?.let(::defaultMode), newWork, steering)
    }

    /** New work's first message went with [mode]: its `conversation_created`. */
    private fun recordStarted(mode: Mode) {
        record(AnalyticsEvent.ConversationCreated(mode.modelId, providerKind(mode), Effort.of(mode.effort)))
    }

    private fun providerKind(mode: Mode) =
        ProviderKind.of(catalog?.provider(mode.providerId)?.type ?: catalog?.model(mode.providerId, mode.modelId)?.providerType)

    private fun recordSent(sent: Outgoing, mode: Mode?, newWork: Boolean, steering: Boolean) {
        val address = address()
        val attachments = sent.images.size + sent.files.size + (sent.waiting?.size ?: 0)
        record(
            AnalyticsEvent.MessageSent(
                source = when {
                    sent.voice -> MessageSource.Voice
                    newWork -> MessageSource.NewSession
                    else -> MessageSource.Chat
                },
                target = address?.target,
                sessionClient = SessionClient.HappyAgent,
                model = mode?.modelId,
                modelProviderKind = mode?.let(::providerKind),
                effort = mode?.let { Effort.of(it.effort) },
                botSystemKey = address?.botSystemKey,
                taskDepth = address?.taskDepth,
                hasAttachment = attachments > 0,
                isSteering = steering,
            ),
        )
    }

    /**
     * What a home card started from this new chat runs with, the composer's
     * chips as a send would take them, and the device a send names; null
     * where no model is set up.
     */
    suspend fun cardStart(): Pair<Mode, String?>? = sendingMode()?.let { it to api.sendingDevice() }

    private suspend fun sendingMode(): Mode? {
        // A restored draft can name an effort since withdrawn on this account.
        mode?.let { return catalog?.reconcileEffort(it) ?: it }
        val found = defaultMode(readCatalog())
        // A pick made while the default was read wins.
        return mode ?: found?.also { mode = it; publish() }
    }

    /** What a message runs with when nothing was picked: a new chat's start, else the catalog's default. */
    private fun defaultMode(catalog: ModeCatalog): Mode? =
        (if (starting) preferences?.value?.startMode(catalog) else null) ?: catalog.defaults

    /** An unpicked new chat shows the mode it would start on, as the catalog and preferences now say; true when that changed it. */
    private fun adoptStartMode(): Boolean {
        val catalog = catalog ?: return false
        if (!starting || picked != null) return false
        val next = defaultMode(catalog) ?: return false
        if (next == mode) return false
        mode = next
        return true
    }

    /**
     * Reads the computer's models again (`config.updated`, a reconnect): hidden accounts and models, names,
     * windows, and each account's speeds; a speed taken away is dropped from the mode, as desktop's draft does.
     */
    private fun rereadCatalog() {
        scope.launch(lane) {
            val found = try {
                api.catalog()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                return@launch
            }
            catalogRead = null
            if (found != catalog) {
                catalog = found
                adoptStartMode()
                mode = mode?.let(found::reconcileTier)
                picked = picked?.let(found::reconcileTier)
                publish()
            }
        }
    }

    private var skillsReading: Job? = null

    /**
     * A new chat's commands before it has an agent: the computer's global
     * skills ([ConversationApi.skills]), so its first message can be one. A
     * failed read offers what was there; the made agent's own catalog
     * replaces them.
     */
    private fun readSkills() {
        skillsReading?.cancel()
        skillsReading = scope.launch(lane) {
            val skills = try {
                api.skills()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                return@launch
            }
            if (!created && skills != snapshot.commands) publish { it.copy(commands = skills) }
        }
    }

    /** The computer's models, read once; a failed read is asked again next time. */
    private suspend fun readCatalog(): ModeCatalog {
        catalog?.let { return it }
        val read = catalogRead ?: scope.async(lane) { api.catalog() }.also { catalogRead = it }
        val found = try {
            read.await()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            catalogRead = null
            throw e
        }
        if (catalog == null) {
            catalog = found
            adoptStartMode()
            publish()
        }
        return found
    }

    /**
     * The composer picked a model, effort or permission mode: the next
     * message runs with it, and it is kept with the draft at once, as
     * desktop keeps it, so another device opening this chat sees it.
     */
    fun setMode(next: Mode) {
        scope.launch(lane) {
            if (next == mode) return@launch
            picked = next
            mode = next
            publish()
            if (created) {
                draftUpdatedAt = maxOf(now(), draftUpdatedAt + 1)
                draftSynced = false
                draftRevision++
                saveDraftSoon(0)
            }
        }
    }

    /** Stops the running turn. */
    fun stop() {
        scope.launch(lane) {
            if (snapshot.stopping || !created) return@launch
            publish { it.copy(stopping = true) }
            try {
                api.abort(agentId)
                publish { it.copy(stopping = false) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                publish { it.copy(stopping = false, alert = describe(e)) }
            }
        }
    }

    /** Runs a failed turn again; the continued run comes as events. */
    fun retryFailure(messageId: String) {
        scope.launch(lane) {
            try {
                api.retry(agentId, messageId)?.let { messages[it.id] = it }
                publish()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                publish { it.copy(alert = describe(e)) }
            }
        }
    }

    /**
     * Answers the open question; first answer wins across devices. Throws
     * when it was not taken, so the form keeps its picks; one answered
     * elsewhere meanwhile just closes.
     */
    suspend fun answer(questionId: String, answers: Map<String, List<String>>) {
        withContext(lane) {
            if (snapshot.answering) return@withContext
            val asked = snapshot.question?.takeIf { it.id == questionId }
            publish { it.copy(answering = true, answerFailure = null) }
            try {
                api.answer(agentId, questionId, answers)
                asked?.let { answered[questionId] = it.copy(status = "answered", answers = answers) }
                publish { it.copy(answering = false, question = it.question?.takeIf { q -> q.id != questionId }) }
            } catch (e: CancellationException) {
                publish { it.copy(answering = false) }
                throw e
            } catch (e: ConversationApiException) {
                // Answered elsewhere or no longer asked: what stands now is read again.
                if (e.status != 409) {
                    publish { it.copy(answering = false, answerFailure = describe(e)) }
                    throw e
                }
                publish { it.copy(answering = false) }
                readQuestion()
            } catch (e: Exception) {
                publish { it.copy(answering = false, answerFailure = describe(e)) }
                throw e
            }
        }
    }

    fun dismissAlert() {
        scope.launch(lane) { publish { it.copy(alert = null) } }
    }

    /** A tool's presented item, read whole. */
    suspend fun media(ref: MediaRef): ByteArray = api.media(agentId, ref)

    /** The tool call [callId] as this conversation holds it now, and where it is in history; null where it holds none. */
    suspend fun toolCall(callId: String): LocatedCall? = withContext(lane) {
        fun locate(id: String, run: String? = null, next: String? = null): LocatedCall? {
            val message = messages[id] ?: return null
            val call = message.content.firstOrNull { it is Block.ToolCall && it.id == callId } as? Block.ToolCall ?: return null
            return LocatedCall(call, run, next, startedAt(call, id), callTimes[callId], message.serverId?.takeIf { call.detailsOmitted })
        }
        runs.forEachIndexed { index, (runId, ids) ->
            for (id in ids) locate(id, runId, runs.getOrNull(index + 1)?.first)?.let { return@withContext it }
        }
        pending.firstNotNullOfOrNull { locate(it) }
    }

    /** When [call], in message [messageId], began: null once it is over. */
    private fun startedAt(call: Block.ToolCall, messageId: String): Long? =
        if (call.running) callStarts[call.id] ?: messages[messageId]?.createdAt?.takeIf { it > 0 } else null

    /** The tool call [callId] read whole from history, its raw data included; [located] finds its run at once. */
    suspend fun fullToolCall(callId: String, located: LocatedCall? = null): Block.ToolCall? =
        ToolCallReader(api, agentId).read(callId, located ?: toolCall(callId))

    private fun markRead() {
        // The end of a window isn't the newest: nothing past it was read.
        if (!created || detached || focusing.get() > 0) return
        // At most every 2 s (happy-cluster's §5): one waiting reads the newest held when it goes.
        if (readLater?.isActive == true) return
        val wait = readAsked?.let { it + READ_EVERY - now() } ?: 0
        readLater = scope.launch(lane) {
            if (wait > 0) delay(wait)
            // Gone meanwhile, into a window or off screen: nothing new was seen.
            if (detached || !visible || focusing.get() > 0) return@launch run { readLater = null }
            readAsked = now()
            val newest = newestHeld()
            try {
                read?.invoke(agentId, newest) ?: api.markRead(agentId, newest)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Unread stays: the next read clears it.
            }
            readLater = null
            // Newer came while it was asked: read again, in its turn.
            if (visible && newestHeld() != newest) markRead()
        }
    }

    /** The newest message the server has that the rows show. */
    private fun newestHeld(): String? = _state.value.rows.firstNotNullOfOrNull { row -> row.messageId?.takeIf { it in messages } }

    // Draft

    /** Typed here: kept, and saved with the agent after the keystrokes pause (a clear at once). */
    fun setDraft(text: String) {
        scope.launch(lane) {
            if (text == draft) return@launch
            setDraftNow(text)
            publish()
        }
    }

    private fun setDraftNow(text: String, stamp: Long = maxOf(now(), draftUpdatedAt + 1)) {
        draft = text
        draftUpdatedAt = stamp
        draftSynced = false
        draftRevision++
        if (text.isEmpty()) wordsKept()
        if (created) saveDraftSoon(if (text.isEmpty()) 0 else draftDebounceMillis)
    }

    private fun saveDraftSoon(delayMillis: Long) {
        draftSave?.cancel()
        val revision = draftRevision
        draftSave = scope.launch(lane) {
            if (delayMillis > 0) delay(delayMillis)
            saveDraft(revision)
        }
    }

    private suspend fun saveDraftNow() {
        draftSave?.cancel()
        saveDraft(draftRevision)
    }

    private suspend fun saveDraft(revision: Int) {
        val text = draft
        val stamp = draftUpdatedAt
        try {
            // An automaton's chat never takes the catalog's default for its own: its sends would carry that.
            val mode = (if (ownModel) mode ?: defaultMode(readCatalog()) else sendingMode()) ?: return
            val saved = api.saveDraft(agentId, text, mode, stamp)
            outbox?.draftSaved(agentId, stamp)
            if (revision != draftRevision) return
            if ((saved?.updatedAt ?: 0) > stamp) saved?.let(::adoptDraft) else {
                draftSynced = true
                wordsKept()
            }
            publish()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Kept unsynced here: it goes on the next keystroke or when the screen leaves.
        }
    }

    /** The agent's copy of the draft: it replaces this phone's unless this phone's is newer. */
    private fun adoptDraft(remote: Draft) {
        val stamp = remote.updatedAt ?: 0
        val text = remote.text.orEmpty()
        if (outbox != null && stamp <= outbox.clearThrough(agentId) && text.isNotEmpty()) return
        if (stamp < draftUpdatedAt || (stamp == draftUpdatedAt && text == draft)) {
            if (stamp == draftUpdatedAt) draftSynced = true
            return
        }
        draftSave?.cancel()
        draftRevision++
        remote.mode?.let { picked?.let { _ -> picked = remote.mode }; mode = it }
        draftUpdatedAt = stamp
        draftSynced = true
        if (text != draft) {
            draft = text
            publish { it.copy(draftArrivals = it.draftArrivals + 1) }
        }
    }

    // Snapshot

    private inline fun publish(change: (ConversationState) -> ConversationState = { it }) {
        snapshot = derive(change(snapshot))
        _state.value = snapshot
    }

    /** Each sent message's time as its bubble first showed it, by message id (iOS's ChatPlanner times, 65f9eb1a0). */
    private val shownAt = HashMap<String, Long>()

    /** [rows] with each running call told when it began. */
    private fun timed(rows: List<ConversationRow>, message: Message): List<ConversationRow> {
        fun ToolUse.timed() = copy(startedAt = id?.let(callStarts::get) ?: message.createdAt.takeIf { it > 0 })
        if (rows.none { it is ConversationRow.Tool && it.tool.running || it is ConversationRow.Media && it.tool?.running == true }) return rows
        return rows.map { row ->
            when {
                row is ConversationRow.Tool && row.tool.running -> row.copy(tool = row.tool.timed())
                row is ConversationRow.Media && row.tool?.running == true -> row.copy(tool = row.tool.timed())
                else -> row
            }
        }
    }

    /** [rows] with a person's message keeping the time its send showed: the echo's stamp is the computer's. */
    private fun sentAt(rows: List<ConversationRow>): List<ConversationRow> {
        val user = rows.singleOrNull() as? ConversationRow.User ?: return rows
        val shown = shownAt[user.messageId] ?: return rows
        return if (shown == user.createdAt) rows else listOf(user.copy(createdAt = shown))
    }

    /**
     * [rows] with their questions where they stand (iOS 7f6355041): the one
     * [waiting] is pinned to the end instead, one answered here settles as
     * answered before its result is read, and one still asked with nothing
     * to show yet is left out. Others are tool rows.
     */
    private fun settled(rows: List<ConversationRow>, waiting: Question?): List<ConversationRow> {
        if (rows.none { it is ConversationRow.Ask || (it is ConversationRow.Tool && it.name == Question.TOOL_NAME) }) return rows
        return rows.mapNotNull { row ->
            when {
                row is ConversationRow.Ask -> row.takeIf { it.question.id != waiting?.id }
                row is ConversationRow.Tool && row.name == Question.TOOL_NAME && row.callId != null -> {
                    val settles = answered[row.callId]
                    when {
                        row.callId == waiting?.id -> null
                        settles != null -> ConversationRow.Ask(ConversationRowBuilder.askKey(row.callId), settles, AskPhase.Answered)
                        row.status == "running" -> null
                        else -> row
                    }
                }
                else -> row
            }
        }
    }

    /**
     * [derive] for an automaton's chat ([TranscriptDisplay.AutomatonReplies]):
     * its rows as they come, signed where the agent's words begin after a
     * person's, with no turn ends, folds or sections; Thinking only while a
     * reply is owed; never working, so the composer offers no Stop.
     */
    private fun deriveReplies(base: ConversationState): ConversationState {
        builder.catalog = catalog
        val ordered = runs.flatMap { (_, ids) -> ids.mapNotNull(messages::get) }
        val said = ordered.flatMap { sentAt(builder.rows(it, agentId, agent?.parentAgentId, false)) }
        val rows = ArrayList(withReactions(said))
        if (!detached) rows += unsettled()
        if (opened.isNotEmpty()) rows.replaceAll { if (it is ConversationRow.User && it.key in opened) it.copy(opened = true) else it }
        builder.forget(messages.keys)
        val newestFirst = AutomatonTranscript.signed(rows).asReversed().toList()
        typesetter?.prepare(newestFirst)
        // A message that didn't go is owed nothing.
        val awaited = replyAwaited?.takeIf { it.second == replyPending?.second && outgoing.none { send -> send.failure != null } }
        val since = replyPending?.first ?: awaited?.first
        val forwardable = forwardable()
        return base.copy(
            created = created,
            newWork = null,
            rows = newestFirst,
            agent = agent,
            mode = mode,
            catalog = catalog,
            working = false,
            activity = if (since != null) Activity.Thinking else null,
            draft = draft,
            unsettledSends = outgoing.any { !it.accepted && it.action == null },
            newerHidden = detached,
            actionResults = actionResults(),
            forwardable = forwardable,
            answerable = answerable(forwardable),
            log = AutomatonTranscript.log(ordered),
            thinkingSince = since,
        )
    }

    /** [rows] with each message's reactions, whose side is as the screen places it ([peopleRows]): no reader or no author is the reader's own. */
    private fun withReactions(rows: List<ConversationRow>): List<ConversationRow> {
        val me = self()
        return withReactions(rows, { id -> messages[id]?.reactions }) { row ->
            val user = row as? ConversationRow.User ?: return@withReactions ReactionSide.Agent
            val author = messages[user.messageId]?.userId
            if (me == null || author == null || author == me) ReactionSide.Own else ReactionSide.Faced
        }
    }

    /**
     * The rows past the runs: what the agent hasn't taken yet, then what is on its way. Each once, and not one a
     * run already holds: reads, events and what this phone kept can disagree on where a message is, and a list
     * ends the app on a key it has twice.
     */
    private fun unsettled(): List<ConversationRow> {
        val rows = ArrayList<ConversationRow>()
        if (pending.isEmpty() && outgoing.isEmpty()) return rows
        val taken = runs.flatMapTo(HashSet()) { it.second }
        for (id in pending) if (taken.add(id)) messages[id]?.let { rows += sentAt(builder.rows(it, agentId, agent?.parentAgentId, false)) }
        for (send in outgoing) {
            // The agent has it, waiting or taken; until its copy is read, this one is all there is to show.
            if (send.id in taken && send.id in messages) continue
            val action = send.action
            if (action != null) {
                if (action.mark != null) rows += ConversationRow.SelfNote("${send.id}:action", send.id, null, "", null, action)
                continue
            }
            val delivery = send.failure?.let(Delivery::Failed) ?: if (send.accepted) Delivery.Pending else Delivery.Sending
            val time = shownAt.getOrPut(send.id) { send.sentAt }
            val text = shown(send)
            rows += sending(send, text, delivery, time)
        }
        return rows
    }

    private fun actionResults(): List<GenUiActionResult> =
        messages.values.mapNotNull { m -> m.genUiAction?.let(GenUiActionResult::parse) } + outgoing.mapNotNull { it.action }

    private fun derive(base: ConversationState): ConversationState {
        if (display == TranscriptDisplay.AutomatonReplies) return deriveReplies(base)
        val agent = agent
        val working = running || agent?.isWorking == true || outgoing.any { it.accepted }
        val parentAgentId = agent?.parentAgentId
        // The models name what a configuration record changed; a catalog read later names it again.
        builder.catalog = catalog
        var rows = ArrayList<ConversationRow>()
        val lastRun = lastTurn()
        val waiting = base.question
        val grouped = grouped?.value == true
        val thinks = thinking?.value != false
        // Under Group tool calls, the calls of a turn opened on its traces are each a row.
        val apart = HashSet<String>()
        for ((runId, ids) in runs) {
            val streaming = working && runId == lastRun
            val turn = ArrayList<ConversationRow>()
            var tools = 0
            for (id in ids) messages[id]?.let { message ->
                if (message.role == "agent") tools += message.content.count { it is Block.ToolCall }
                val built = timed(builder.rows(message, agentId, parentAgentId, streaming && message.role == "agent"), message)
                turn += settled(sentAt(if (thinks) built else built.filter { it !is ConversationRow.Reasoning }), waiting)
            }
            val info = runInfo[runId]
            // A standalone run is no turn: what the server wrote in it stands as it is, with no end and no fold.
            if (info?.standalone == true) {
                rows += turn
                continue
            }
            // Ended: how, after how long, and its answer (desktop's `turnStatus`); then it folds.
            val endedAt = info?.endedAt
            if (endedAt == null) unended += runId else if (unended.remove(runId)) settling += runId
            if (endedAt != null) {
                val answer = (turn.lastOrNull { it is ConversationRow.Text } as? ConversationRow.Text)?.text
                val ended = ConversationRow.TurnEnd(
                    key = "$runId:status",
                    turn = runId,
                    reason = info.reason ?: "completed",
                    durationMs = info.startedAt?.let { maxOf(0, endedAt - it) },
                    tools = tools,
                    copyText = answer,
                    endedAt = endedAt,
                )
                turn += ended
            }
            val folded = TurnFold.fold(runId, turn, runId in expanded, grouped, quiet = grouped && runId in settling)
            if (grouped && runId in expanded) folded.forEach { apart += it.key }
            rows += folded
        }
        // A question waiting on the person is pinned to the end, under the work; a secret's form stays over the composer.
        if (waiting != null && waiting.secret == null) {
            val phase = when {
                base.answering -> AskPhase.Submitting
                base.answerFailure != null -> AskPhase.Failed(base.answerFailure)
                else -> AskPhase.Pending
            }
            rows += ConversationRow.Ask(ConversationRowBuilder.askKey(waiting.id), waiting, phase)
        }
        if (grouped) {
            // What follows the work (a person's sends) ends none of it: their rows come after.
            val sections = ToolSections.group(rows, working, sectionsEnded, apart) { row -> messages[row.key.substringBeforeLast(':')]?.createdAt?.takeIf { it > 0 } }
            rows = ArrayList(sections)
        }
        rows = ArrayList(withReactions(rows))
        if (!detached) rows += unsettled()
        if (opened.isNotEmpty()) rows.replaceAll { if (it is ConversationRow.User && it.key in opened) it.copy(opened = true) else it }
        builder.forget(messages.keys)
        val produced = running &&
            runs.firstOrNull { it.first == lastRun }?.second.orEmpty().any { id -> messages[id]?.let { it.role == "agent" && it.content.isNotEmpty() } == true }
        val activity = when {
            base.question != null -> Activity.AwaitingAnswer
            !working -> if ((agent?.subagentsRunning ?: 0) > 0) Activity.Delegating else null
            !produced && agent?.status in setOf(null, "idle", "queued", "thinking") -> Activity.WaitingForModel
            agent?.status == "thinking" -> Activity.Thinking
            agent?.status == "generating_tools" -> Activity.PreparingTools
            agent?.status == "running_tools" -> Activity.RunningTools
            else -> Activity.Working
        }
        val newestFirst = rows.asReversed().toList()
        typesetter?.prepare(newestFirst)
        val forwardable = forwardable()
        return base.copy(
            created = created,
            newWork = if (created && !draftPending) null else NewWork(choice, locked, makesBots, privateTasks()),
            rows = newestFirst,
            times = messages.values.filter { it.role == "agent" && it.createdAt > 0 }.associate { it.id to it.createdAt },
            agent = agent,
            mode = mode,
            catalog = catalog,
            working = working,
            activity = activity,
            draft = draft,
            unsettledSends = outgoing.any { !it.accepted && it.action == null },
            newerHidden = detached,
            actionResults = actionResults(),
            forwardable = forwardable,
            answerable = answerable(forwardable),
        )
    }

    /** [send] as its bubble reads until the agent has it: with a forward, as its sent message will ([ConversationRow.User.original]). */
    private fun sending(send: Outgoing, own: String, delivery: Delivery, time: Long): ConversationRow.User {
        fun parsed(text: String) = com.slopus.happy.chat.markdown.parseMessageMarkdown(text, hasSettingsPage)
        val pictures = send.images + send.thumbnails
        val row = ConversationRow.User("${send.id}:user", send.id, own, parsed(own), pictures, delivery, time, files = listOfNotNull(send.sticker?.let { stickerRef(send.id, it) }))
        val forward = send.forward ?: return send.replyTo?.let { row.copy(reply = it.quote(agentId, builder.references), replyFrom = it.from) } ?: row
        val original = forward.message
        val files = original.attachments.mapIndexed { index, file ->
            when (val source = forward.source) {
                is com.slopus.happy.messaging.ForwardSource.Channel ->
                    MediaRef("forward/${source.channelId}/${source.messageId}", index, file.mediaItem(), channelFile = MediaRef.ChannelFile(source.channelId, file.digest))
                is com.slopus.happy.messaging.ForwardSource.Agent -> AgentForwards.ref(source, file.digest, index, file.mediaItem())
            }
        }
        val embeds = shownEmbeds("${send.id}:user", original.embeds, builder.references) { picture ->
            when (val source = forward.source) {
                is com.slopus.happy.messaging.ForwardSource.Channel ->
                    MediaRef("forward/${source.channelId}/${source.messageId}", picture.index, MediaItem("image", "", ""), channelFile = MediaRef.ChannelFile(source.channelId, picture.digest))
                is com.slopus.happy.messaging.ForwardSource.Agent -> AgentForwards.ref(source, picture.digest, picture.index)
            }
        }
        val words = original.text.trim()
        return if (own.isEmpty() && pictures.isEmpty()) row.copy(text = words, blocks = parsed(words), files = files, forwardedFrom = forward.from, embeds = embeds)
        else row.copy(forwardedFrom = forward.from, original = ConversationRow.Original(words, parsed(words), files, embeds))
    }

    companion object {
        /** A sticker on its way as the file its message [id] will carry, under the same key, so nothing is drawn again as it lands. */
        fun stickerRef(id: String, sticker: com.slopus.happy.stickers.Sticker): MediaRef = Block.File(
            sticker.image.digest, "sticker.webp", "image/webp", sticker.image.size, "image", sticker.image.width.toDouble(), sticker.image.height.toDouble(),
            sticker.image.thumbhash, animated = sticker.image.animated, sticker = sticker.mark,
        ).ref(id, 0)

        /** The tool a skill's invocation asks the agent to run first. */
        const val READ_SKILL = "read_skill"

        /** A skill's message: `/name`, then its arguments after one space. */
        fun skillText(name: String, arguments: String?): String =
            arguments?.trim()?.takeIf { it.isNotEmpty() }?.let { "/$name $it" } ?: "/$name"

        /** The `read_skill` request a skill's message carries (desktop aa8a2529). */
        fun skillRequest(name: String) = ToolRequest(READ_SKILL, mapOf("name" to name))

        /** What a reply's refusal means (contract 12.1): each leaves the message to send without it. */
        private val REPLY_REFUSALS = mapOf(
            com.slopus.happy.messaging.ClusterMessaging.REPLY_DELETED to Problem.ReplyGone,
            "service_message" to Problem.ReplyRefused,
            "empty" to Problem.ReplyRefused,
        )

        /** The computer's skills changed (API.md "Live synchronization"). */
        const val SKILLS_UPDATED = "skills.updated"
        /** A plugin installed, removed or its providers' models chosen: on Happy Cloud the pickers read them again. */
        const val PLUGINS_CHANGED = "plugins.changed"

        /** Pages of catch-up read after the kept history before reading the newest page whole instead. */
        const val MAX_CATCH_UP_PAGES = 4
        /** The least between two reads of the chat (happy-cluster's §5). */
        const val READ_EVERY = 2_000L

        /** A failure worth trying again: the agent unreachable, or the daemon's own fault. */
        fun transient(e: Exception): Boolean = when (e) {
            is AgentConnectionException -> e.reason == AgentConnectionException.Reason.Unavailable
            is ConversationApiException -> e.status >= 500
            else -> false
        }

        /** Why [e] happened, for the person: the agent's own words where it gave some. */
        fun describe(e: Exception): Problem = when {
            // Plain words of the phone's own, never the server's "This needs the … permission."
            e is ConversationApiException && com.slopus.happy.agent.Permission.refused(e.status, e.code, e.message) -> Problem.Forbidden
            e is com.slopus.happy.agent.AgentApiException && com.slopus.happy.agent.Permission.refused(e.status, e.code, e.message) -> Problem.Forbidden
            else -> describeOther(e)
        }

        private fun describeOther(e: Exception): Problem = when (e) {
            is FilesUnavailable -> Problem.FilesUnavailable
            is FileTooLarge -> Problem.FileTooLarge(e.name, (e.maxBytes / (1024 * 1024)).toInt())
            is AgentConnectionException -> Problem.Link(e.reason)
            is ConversationApiException -> if (e.code == StickersStore.GONE) Problem.StickerGone else e.message?.takeIf { it.isNotBlank() }?.let(Problem::Said) ?: Problem.Refused(e.status)
            else -> e.message?.takeIf { it.isNotBlank() }?.let(Problem::Said) ?: Problem.Unknown
        }
    }
}

/** A send's files, on a server that takes none yet. */
private class FilesUnavailable : Exception("File attachments aren't available on this server yet.")

/** A send's file [name], past what the server takes. */
private class FileTooLarge(val name: String, val maxBytes: Long) : Exception("$name is too large to send.")
