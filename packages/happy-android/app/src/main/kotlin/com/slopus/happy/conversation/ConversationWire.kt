package com.slopus.happy.conversation

import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.stickers.StickerMark
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

// A Happy Agent conversation as its API sends it (happy-agent API.md,
// "Agents", "Messages and runs", "Questions", "Bootstrap"). Read by hand
// from JSON: roles, blocks and presentations grow with the daemon, and
// anything this build doesn't know is skipped, never an error.

/** The model, account and permission mode a message runs with. */
@kotlinx.serialization.Serializable
data class Mode(
    val providerId: String,
    val modelId: String,
    val effort: String,
    val serviceTier: String?,
    val permissionMode: String,
) {
    /** The wire object; `serviceTier` is required, `null` included. */
    fun json(): JsonObject = buildJsonObject {
        put("providerId", providerId)
        put("modelId", modelId)
        put("effort", effort)
        put("serviceTier", serviceTier?.let(::JsonPrimitive) ?: JsonNull)
        put("permissionMode", permissionMode)
    }

    companion object {
        fun parse(value: JsonElement?): Mode? {
            val o = value.obj ?: return null
            return Mode(
                providerId = o["providerId"].str ?: return null,
                modelId = o["modelId"].str ?: return null,
                effort = o["effort"].str ?: return null,
                serviceTier = o["serviceTier"].str,
                permissionMode = HappyAgentPermission.read(o["permissionMode"].str ?: return null),
            )
        }
    }
}

/** One picture, video or file a tool call presented (`presentation.items[]`). */
data class MediaItem(
    val kind: String,
    val name: String,
    val mimeType: String,
    val width: Double? = null,
    val height: Double? = null,
    /** Pixels per point of a capture (2 for a retina screenshot): it is never drawn past [width] / [scale]. */
    val scale: Double? = null,
    /** The picture's ThumbHash, base64: its shape before the bytes come. */
    val thumbhash: String? = null,
    /** Its length in bytes, when stated: a recording streams by range from it. */
    val size: Double? = null,
    /** A recording's length in seconds, when stated: its tile says it before any of it is read. */
    val seconds: Double? = null,
    /** It moves: a sticker then plays once. */
    val animated: Boolean = false,
    /** It is a sticker, drawn as one ([com.slopus.happy.ui.stickers.StickerView]) where the server has them. */
    val sticker: StickerMark? = null,
    /** The digest its bytes are known by, where a sticker's is. */
    val digest: String? = null,
) {
    val isVisual: Boolean get() = kind == "image" || kind == "video"

    companion object {
        fun parse(value: JsonElement?): MediaItem? {
            val o = value.obj ?: return null
            return MediaItem(
                kind = o["kind"].str ?: return null,
                name = o["name"].str.orEmpty(),
                mimeType = o["mimeType"].str.orEmpty(),
                width = o["width"].num,
                height = o["height"].num,
                scale = o["scale"].num,
                thumbhash = o["thumbhash"].str,
                size = o["size"].num,
                seconds = o["durationMs"].num?.div(1000.0),
                animated = o["animated"].bool == true,
                sticker = StickerMark.parse(o["sticker"]),
            )
        }
    }
}

/** What a tool call showed the person (`presentation`), when the daemon typed it. */
sealed interface Presentation {
    data class Command(val command: String, val output: String?) : Presentation
    /** The steps of a look around: `list` a target, `read` a file by name, `search` by command, query and path. */
    data class Exploration(val operations: List<Operation>) : Presentation {
        data class Operation(
            val kind: String,
            val name: String? = null,
            val target: String? = null,
            val command: String? = null,
            val query: String? = null,
            val path: String? = null,
        )

        companion object {
            /** Files read, by name. */
            fun reads(vararg names: String) = Exploration(names.map { Operation("read", name = it) })
        }
    }
    /** A web or X search (`target` `web` or `x`); the [sources] it drew from come with its end. */
    data class Search(val query: String, val target: String, val sources: List<Source> = emptyList()) : Presentation {
        data class Source(val title: String, val url: String)
    }
    /** [columns] is the grid the producer asked for (`layout` `{type: "columns", columns}`, 1 or 2), else 0: justified rows. */
    data class Media(
        val items: List<MediaItem>,
        val columns: Int = 0,
        /** The agent only looked at them (`read`): a forward of the message leaves them out. */
        val read: Boolean = false,
    ) : Presentation
    data class Artifact(val artifactId: String, val artifactType: String?, val title: String?, val version: Int?, val shows: String? = null) : Presentation
    /** A link the agent showed (`show_link`), [link] as sent: [com.slopus.happy.links.PlaceLink] reads it. */
    data class Link(val link: JsonElement?, val title: String, val computerName: String? = null) : Presentation
    /** A compiled render document carried by this tool call, without an artifact, and the pictures it showed (`images`), by file. */
    data class GenUi(
        val document: JsonElement?,
        val pictures: Map<String, com.slopus.happy.genui.GenUiPicture> = emptyMap(),
        /** A presented widget (`widget_present`): drawn live where the server keeps widgets; [document] is its snapshot. */
        val widget: PresentedWidget? = null,
    ) : Presentation

    /** A `gen_ui` presentation's `widget`; one without an ID is none, never a failure of the card. */
    data class PresentedWidget(val id: String, val name: String) {
        companion object {
            fun parse(value: JsonElement?): PresentedWidget? {
                val o = value as? kotlinx.serialization.json.JsonObject ?: return null
                val id = (o["id"] as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() } ?: return null
                return PresentedWidget(id, (o["name"] as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty())
            }
        }
    }
    /** An answered question as the person was shown it, and the values they gave (`user_input`). */
    data class UserInput(val prompts: List<Question.Prompt>, val answers: Map<String, List<String>>) : Presentation
    /**
     * Files a call changed (`file_diff`): `kind` is `add`, `delete` or
     * `update`, [File.added] and [File.deleted] the whole file's totals, and
     * [File.hunks] the lines as the daemon kept them (at most 500 a call,
     * [File.omittedLines] past that; [omittedFiles] past 20 files).
     */
    data class FileDiff(val files: List<File>, val omittedFiles: Int = 0) : Presentation {
        data class File(
            val path: String,
            val kind: String,
            val added: Int? = null,
            val deleted: Int? = null,
            val hunks: List<Hunk> = emptyList(),
            /** The daemon's name for its language, for colour. */
            val language: String? = null,
            val omittedLines: Int = 0,
        )

        /** A run of lines; a start is one-based, zero for the side a whole-file add or delete lacks. */
        data class Hunk(val oldStart: Int, val newStart: Int, val lines: List<Line>)

        /** `kind` is `context`, `add` or `delete`. */
        data class Line(val kind: String, val text: String)
    }
    /** A subagent started (`agent_spawn`), with its model's name when said. */
    data class AgentSpawn(val model: String?) : Presentation
    /** What was typed into a background terminal (`background_terminal_interaction`), and the command it runs. */
    data class Terminal(val input: String, val command: String?) : Presentation

    companion object {
        fun parse(value: JsonElement?): Presentation? {
            val o = value.obj ?: return null
            return when (o["type"].str) {
                "exec_command" -> Command(o["command"].str ?: return null, o["output"].str)
                "exploration" -> Exploration(
                    o["operations"].arr.orEmpty().mapNotNull { op ->
                        val operation = op.obj ?: return@mapNotNull null
                        Exploration.Operation(
                            kind = operation["kind"].str ?: "search",
                            name = operation["name"].str,
                            target = operation["target"].str,
                            command = operation["command"].str,
                            query = operation["query"].str,
                            path = operation["path"].str,
                        )
                    },
                )
                "search" -> Search(
                    o["query"].str ?: return null,
                    o["target"].str ?: "web",
                    o["sources"].arr.orEmpty().mapNotNull { value ->
                        val source = value.obj ?: return@mapNotNull null
                        Search.Source(source["title"].str.orEmpty(), source["url"].str ?: return@mapNotNull null)
                    },
                )
                "media" -> Media(o["items"].arr.orEmpty().mapNotNull(MediaItem::parse), columns(o["layout"]), read = o["read"].bool == true)
                "artifact" -> Artifact(o["artifactId"].str ?: return null, o["artifactType"].str, o["title"].str, o["version"].num?.toInt(), o["shows"].str)
                "link" -> Link(o["link"], o["title"].str?.takeIf { it.isNotBlank() } ?: return null, o["computerName"].str)
                "gen_ui" -> GenUi(o["document"], com.slopus.happy.genui.GenUiPicture.list(o["images"]), PresentedWidget.parse(o["widget"]))
                "user_input" -> UserInput(
                    o["questions"].arr.orEmpty().mapNotNull { value ->
                        val q = value.obj ?: return@mapNotNull null
                        Question.Prompt(
                            id = q["id"].str ?: return@mapNotNull null,
                            header = q["header"].str,
                            question = q["question"].str.orEmpty(),
                            multiSelect = q["multiSelect"].bool ?: false,
                            options = q["options"].arr.orEmpty().mapNotNull { option ->
                                option.obj?.let { opt -> opt["label"].str?.let { Question.Option(it, opt["description"].str?.takeIf(String::isNotEmpty)) } }
                            },
                            secret = null,
                        )
                    }.takeIf { it.isNotEmpty() } ?: return null,
                    o["answers"].obj?.let(Question::answersOf).orEmpty(),
                )
                "file_diff" -> FileDiff(
                    o["files"].arr.orEmpty().mapNotNull { value ->
                        val file = value.obj ?: return@mapNotNull null
                        FileDiff.File(
                            path = file["path"].str ?: return@mapNotNull null,
                            kind = file["kind"].str ?: "update",
                            added = file["added"].num?.toInt(),
                            deleted = file["deleted"].num?.toInt(),
                            hunks = file["hunks"].arr.orEmpty().mapNotNull { hunk ->
                                val h = hunk.obj ?: return@mapNotNull null
                                FileDiff.Hunk(
                                    oldStart = h["oldStart"].num?.toInt() ?: 0,
                                    newStart = h["newStart"].num?.toInt() ?: 0,
                                    lines = h["lines"].arr.orEmpty().mapNotNull { line ->
                                        val l = line.obj ?: return@mapNotNull null
                                        FileDiff.Line(l["kind"].str ?: return@mapNotNull null, l["text"].str.orEmpty())
                                    },
                                )
                            },
                            language = file["language"].str,
                            omittedLines = file["omittedLines"].num?.toInt() ?: 0,
                        )
                    },
                    o["omittedFiles"].num?.toInt() ?: 0,
                )
                "agent_spawn" -> AgentSpawn(o["model"].obj?.get("name").str)
                "background_terminal_interaction" -> Terminal(o["input"].str.orEmpty(), o["command"].str)
                // Chat onboarding is deferred; future widgets belong in Settings, top-level
                // MCP-app-like tools, or a general Card/Button/Text/Column UI system.
                // Historical and unknown presentations leave the call as a generic tool row.
                else -> null
            }
        }

        private fun columns(layout: JsonElement?): Int {
            val o = layout.obj ?: return 0
            val columns = o["columns"].num
            return if (o["type"].str == "columns" && (columns == 1.0 || columns == 2.0)) columns.toInt() else 0
        }
    }
}

/**
 * How the automatic reviewer judged a call (`review`): `allowed` or
 * `denied` with its [risk] (`low` to `critical`) and how strongly the
 * conversation asked for it ([userAuthorization]); or `unproven`, with
 * why no decision could be made ([kind]: `timed_out` or `unavailable`).
 */
data class ToolReview(
    val outcome: String,
    val reason: String,
    val risk: String? = null,
    val userAuthorization: String? = null,
    val kind: String? = null,
) {
    companion object {
        fun parse(value: JsonElement?): ToolReview? {
            val o = value.obj ?: return null
            return ToolReview(
                outcome = o["outcome"].str ?: return null,
                reason = o["reason"].str.orEmpty(),
                risk = o["risk"].str,
                userAuthorization = o["userAuthorization"].str,
                kind = o["kind"].str,
            )
        }
    }
}

/** A tool call's raw data as the phone keeps it: every string at most [LIMIT] long. */
object ToolData {
    /** UTF-16 units a raw string keeps; a longer one ends in [MARK]. */
    const val LIMIT = 32_000
    const val MARK = "\n…"

    class Bounded(val value: JsonElement, val cut: Boolean)

    fun bound(value: JsonElement): Bounded {
        var cut = false
        fun walk(element: JsonElement): JsonElement = when (element) {
            is JsonObject -> JsonObject(element.mapValues { (_, child) -> walk(child) })
            is kotlinx.serialization.json.JsonArray -> kotlinx.serialization.json.JsonArray(element.map(::walk))
            is JsonPrimitive -> if (element.isString && element.content.length > LIMIT) {
                cut = true
                JsonPrimitive(element.content.take(LIMIT) + MARK)
            } else {
                element
            }
            else -> element
        }
        val bounded = walk(value)
        return Bounded(if (cut) bounded else value, cut)
    }
}

/** One content block. Unknown types are kept by name so a message still reads in order. */
sealed interface Block {
    data class Text(val text: String) : Block
    data class Reasoning(val text: String) : Block
    /** Inline base64 from older servers and outgoing sends. */
    data class Image(val mimeType: String, val data: String) : Block
    /** A response image whose bytes are read only when displayed. */
    data class ImageBlob(val mimeType: String, val blob: String) : Block {
        fun ref(messageId: String, index: Int) = MediaRef(messageId, index, MediaItem("image", "", mimeType), imageBlob = blob)

        companion object {
            val digest = Regex("[0-9a-f]{64}")
        }
    }
    /**
     * [arguments] and [result] are the raw data, which history leaves out
     * where a presentation stands for it (`omitToolData`); a string in them
     * past [ToolData.LIMIT] is cut, and then [cut] says so and the whole call
     * is read again when opened. A question ([Question.TOOL_NAME]) also
     * keeps its result's [output], which says how it was answered.
     * [review] and [elevated] come together, for a call that crossed the
     * automatic review.
     */
    data class ToolCall(
        val id: String?,
        val name: String,
        val status: String,
        val presentation: Presentation?,
        val arguments: JsonElement? = null,
        val output: String? = null,
        val result: JsonElement? = null,
        val review: ToolReview? = null,
        val elevated: Boolean? = null,
        val cut: Boolean = false,
        /** A `gen_ui` form's state, as the server keeps it beside the presentation (`form`); [com.slopus.happy.genui.GenUiForm] reads it. */
        val form: JsonObject? = null,
        /** The GenUI form the call raised (`formRef`): with the server's forms on, its record line stands in for the card. */
        val formRef: JsonObject? = null,
        /** A server summary. Even a call with arguments and a result needs a focused read on open. */
        val detailsOmitted: Boolean = false,
    ) : Block {
        val running: Boolean get() = status == "running"
        val failed: Boolean get() = status == "failed"
    }
    /**
     * An attachment a person's message carries (`file`): its id, name, and
     * what the computer adds; Happy Cloud's older ones have no [kind] or
     * picture fields.
     */
    data class File(
        val attachment: String,
        val name: String,
        val mimeType: String? = null,
        val size: Long? = null,
        val kind: String? = null,
        val width: Double? = null,
        val height: Double? = null,
        val thumbhash: String? = null,
        val scale: Double? = null,
        val animated: Boolean = false,
        /** It was sent as a sticker (happy-cluster's docs/stickers.md §2). */
        val sticker: StickerMark? = null,
    ) : Block {
        /** As the media a tool presents: block [index] of message [messageId]. An unknown kind is a file. */
        fun ref(messageId: String, index: Int): MediaRef = MediaRef(
            messageId,
            index,
            MediaItem(
                kind = kind?.takeIf { it in KINDS } ?: "file",
                name = name,
                mimeType = mimeType.orEmpty(),
                width = width,
                height = height,
                scale = scale,
                thumbhash = thumbhash,
                size = size?.toDouble(),
                animated = animated,
                sticker = sticker,
                digest = attachment.takeIf { sticker != null },
            ),
            attachment,
        )

        private companion object {
            val KINDS = setOf("image", "video", "document", "file")
        }
    }
    /** One context compaction, inside a service message: `running`, then `completed` or `failed`. */
    data class Compaction(val status: String) : Block

    /**
     * A run's model, account, effort, speed or permissions changed, inside a
     * service message: what it ran with [before] (null on the first record,
     * which says nothing) and [after].
     */
    data class Configuration(val before: Setup?, val after: Setup, val beforeMessageId: String?) : Block {
        /** One side of a change, as the wire has it; [permissionMode] as sent, a retired one included. */
        data class Setup(
            val providerId: String,
            val providerType: String?,
            val account: Account?,
            val modelId: String,
            val effort: String,
            val serviceTier: String?,
            val permissionMode: String,
        ) {
            fun json(): JsonObject = buildJsonObject {
                put("providerId", providerId)
                providerType?.let { put("providerType", it) }
                account?.let { a -> putJsonObject("account") { put("id", a.id); a.label?.let { put("label", it) } } }
                put("modelId", modelId)
                put("effort", effort)
                put("serviceTier", serviceTier?.let(::JsonPrimitive) ?: JsonNull)
                put("permissionMode", permissionMode)
            }

            companion object {
                fun parse(value: JsonElement?): Setup? {
                    val o = value.obj ?: return null
                    return Setup(
                        providerId = o["providerId"].str ?: return null,
                        providerType = o["providerType"].str,
                        account = o["account"].obj?.let { a -> a["id"].str?.let { Account(it, a["label"].str) } },
                        modelId = o["modelId"].str ?: return null,
                        effort = o["effort"].str ?: return null,
                        serviceTier = o["serviceTier"].str,
                        permissionMode = o["permissionMode"].str ?: return null,
                    )
                }
            }
        }

        data class Account(val id: String, val label: String?)
    }

    data class Unknown(val type: String) : Block

    companion object {
        /** Only the open detail screen holds unabridged arguments and results. */
        internal fun toolCall(o: JsonObject, whole: Boolean = false): ToolCall {
            val name = o["name"].str.orEmpty()
            fun data(value: JsonElement?): ToolData.Bounded? = when {
                value == null || value is JsonNull -> null
                whole -> ToolData.Bounded(value, cut = false)
                else -> ToolData.bound(value)
            }
            val arguments = data(o["arguments"]?.takeIf { whole || it is JsonObject })
            val result = data(o["result"])
            return ToolCall(
                id = o["id"].str,
                name = name,
                status = o["status"].str ?: "running",
                presentation = Presentation.parse(o["presentation"]),
                arguments = arguments?.value,
                output = if (name == Question.TOOL_NAME) o["result"].obj?.get("output").str else null,
                result = result?.value,
                review = ToolReview.parse(o["review"]),
                elevated = o["elevated"].bool,
                cut = arguments?.cut == true || result?.cut == true,
                form = o["form"].obj,
                formRef = o["formRef"].obj,
                detailsOmitted = o["detailsOmitted"].bool == true,
            )
        }

        fun parse(value: JsonElement?): Block? {
            val o = value.obj ?: return null
            return when (val type = o["type"].str ?: return null) {
                "text" -> Text(o["text"].str ?: return null)
                "reasoning" -> Reasoning(o["text"].str.orEmpty())
                "image" -> {
                    val mimeType = o["mimeType"].str
                    val data = o["data"].str
                    val blob = o["blob"].str
                    when {
                        mimeType == null -> Unknown(type)
                        data != null -> Image(mimeType, data)
                        blob != null && ImageBlob.digest.matches(blob) -> ImageBlob(mimeType, blob)
                        else -> Unknown(type)
                    }
                }
                "tool_call" -> toolCall(o)
                "file" -> {
                    val attachment = o["attachment"].str
                    val name = o["name"].str
                    if (attachment != null && name != null) {
                        File(attachment, name, o["mimeType"].str, o["size"].num?.toLong(), o["kind"].str, o["width"].num, o["height"].num, o["thumbhash"].str, o["scale"].num, o["animated"].bool == true, StickerMark.parse(o["sticker"]))
                    } else {
                        Unknown(type)
                    }
                }
                "compaction" -> Compaction(o["status"].str ?: "running")
                "configuration" -> Configuration.Setup.parse(o["after"])?.let { after ->
                    Configuration(Configuration.Setup.parse(o["before"]), after, o["beforeMessageId"].str)
                } ?: Unknown(type)
                else -> Unknown(type)
            }
        }
    }
}

/** One durable conversation entry: `user`, `agent`, `system` or `service`. */
data class Message(
    val id: String,
    val role: String,
    val createdAt: Long,
    val content: List<Block>,
    /** User messages: `pending` until a run accepts it, then `accepted`. */
    val status: String? = null,
    val runId: String? = null,
    val senderAgentId: String? = null,
    /** Why an agent wrote it, in a line: a message an agent sent itself names what it is (`metadata.senderAgentExplanation`). */
    val senderAgentExplanation: String? = null,
    /** A pipeline run's result told to the agent that started it (`metadata.pipelineRun`), kept as sent; [com.slopus.happy.pipelines.PipelineRunNotice] reads it. */
    val pipelineRun: JsonObject? = null,
    /** A Gen UI action's result the computer told the origin agent with (`metadata.genUiAction`), kept as sent; [com.slopus.happy.genui.GenUiActionResult] reads it. */
    val genUiAction: JsonObject? = null,
    /** A Gen UI form's answer this person's message tells the agent of (`metadata.genUiForm`), kept as sent. */
    val genUiForm: JsonObject? = null,
    /** What the person forwarded with it from Happy Messaging (`metadata.forwarded`); null for none. */
    val forwarded: ForwardedMessage? = null,
    /** The message of this conversation it answers (`metadata.replyTo`); null for none. */
    val replyTo: RepliedMessage? = null,
    /**
     * How many of its first blocks are the server's framing of what it forwards or answers, for the agent to read alone.
     * `metadata.quotedBlocks` by itself hides nothing: a channel's mention of Happy sets it for context people see too.
     */
    val framing: Int = forwarded?.blocks ?: replyTo?.blocks ?: 0,
    /** On a team's computer, the member who wrote a person's message (`metadata.userId`, named by `GET /v0/users`). */
    val userId: String? = null,
    /** An error service message's typed failure, kept as sent. */
    val failure: JsonObject? = null,
    val error: JsonObject? = null,
    /**
     * Why the computer's copy isn't a protocol message ([MessageCheck]), when
     * it isn't: it is drawn as one placeholder row, and nothing else of it is kept.
     */
    val undisplayable: String? = null,
    /**
     * [id] is this phone's own, given a placeholder the computer sent with no
     * ID (`<runId>:<index>`): a row's identity, never asked of the computer.
     */
    val localId: Boolean = false,
    /** Its emoji reactions (happy-cluster's §8); null where the server sent none, as an older one or an event's copy. */
    val reactions: Reactions? = null,
    /** The server's previews of the Happy links its words share, by URL as written (`linkPreviews`, `kind: "happy"`). */
    val linkPreviews: Map<String, com.slopus.happy.shares.HappyPreview> = emptyMap(),
) {
    /** Its words; never the framing a reply comes with, which is the agent's to read. */
    val text: String get() = content.drop(if (forwarded == null) framing else 0).filterIsInstance<Block.Text>().joinToString("\n") { it.text }

    /** The ID the computer knows this message by; null for one it sent without. */
    val serverId: String? get() = id.takeUnless { localId }


    companion object {
        /**
         * A message as a computer sent it, checked against the protocol first:
         * one that fails keeps only where it stands (its ID, else [fallbackId],
         * role, time, status and run) and why ([undisplayable]), so the
         * messages around it read on.
         */
        fun decode(value: JsonElement?, fallbackId: String): Message {
            val problem = MessageCheck.problem(value)
                ?: parse(value)?.let { return it.copy(undisplayable = null) }
                ?: "message: unreadable"
            val o = value.obj
            val id = o?.get("id").str
            return Message(
                id = id ?: fallbackId,
                localId = id == null,
                role = o?.get("role").str ?: "agent",
                createdAt = o?.get("createdAt").long ?: 0,
                content = emptyList(),
                status = o?.get("status").str,
                runId = o?.get("runId").str,
                undisplayable = problem,
            )
        }

        /** [Message.framing] as [metadata] says it; of a reply this phone can't read, by `quotedBlocks`. */
        private fun framing(metadata: JsonObject?): Int {
            ForwardedMessage.parse(metadata?.get("forwarded"))?.let { return it.blocks }
            val replyTo = metadata?.get("replyTo")?.takeUnless { it is kotlinx.serialization.json.JsonNull } ?: return 0
            return RepliedMessage.parse(replyTo)?.blocks ?: metadata["quotedBlocks"].num?.toInt()?.coerceAtLeast(0) ?: 0
        }

        /** A message as this phone kept it, or one already checked: read as far as it goes. */
        fun parse(value: JsonElement?): Message? {
            val o = value.obj ?: return null
            return Message(
                id = o["id"].str ?: return null,
                role = o["role"].str ?: return null,
                createdAt = o["createdAt"].long ?: 0,
                content = o["content"].arr.orEmpty().mapNotNull(Block::parse),
                status = o["status"].str,
                runId = o["runId"].str,
                senderAgentId = o["metadata"].obj?.get("senderAgentId").str,
                senderAgentExplanation = o["metadata"].obj?.get("senderAgentExplanation").str,
                pipelineRun = o["metadata"].obj?.get("pipelineRun").obj,
                genUiAction = o["metadata"].obj?.get("genUiAction").obj,
                genUiForm = o["metadata"].obj?.get("genUiForm").obj,
                forwarded = ForwardedMessage.parse(o["metadata"].obj?.get("forwarded")),
                replyTo = RepliedMessage.parse(o["metadata"].obj?.get("replyTo")),
                framing = framing(o["metadata"].obj),
                userId = o["metadata"].obj?.get("userId").str,
                failure = o["failure"].obj,
                error = o["error"].obj,
                undisplayable = o["undisplayable"].str,
                localId = o["localId"].bool == true,
                reactions = Reactions.of(o),
                linkPreviews = com.slopus.happy.shares.HappyPreview.parseAll(o["linkPreviews"]),
            )
        }
    }
}

/**
 * A run of history: the messages one turn of work holds, oldest first, and
 * once it ended when and why (`completed`, `steering`, `abort`, `error`,
 * `compaction`). One the server stored already finished, outside any turn
 * (`kind: "standalone"`), is no turn of work: a message the server wrote
 * itself with no run open lives in one.
 */
data class Run(
    val id: String,
    val status: String,
    val startedAt: Long?,
    val messages: List<Message>,
    val endedAt: Long? = null,
    val reason: String? = null,
    val standalone: Boolean = false,
) {
    companion object {
        /** [checked]: from a computer, each message checked on its own ([Message.decode]); else as this phone kept it. */
        fun parse(value: JsonElement?, checked: Boolean = true): Run? {
            val o = value.obj ?: return null
            val id = o["id"].str ?: return null
            val messages = o["messages"].arr.orEmpty()
            return Run(
                id = id,
                status = o["status"].str ?: "completed",
                startedAt = o["startedAt"].long,
                messages = if (checked) messages.mapIndexed { index, message -> Message.decode(message, "$id:$index") } else messages.mapNotNull(Message::parse),
                endedAt = o["endedAt"].long,
                reason = o["reason"].str,
                standalone = standalone(o),
            )
        }

        /** Whether a run object, in history or an event, says it is a standalone one. */
        fun standalone(run: JsonObject): Boolean = run["kind"].str == "standalone"
    }
}

/** `GET /v0/agents/:id/messages`: whole runs, oldest first. */
data class MessagesPage(val runs: List<Run>, val hasMore: Boolean, val cursor: String? = null) {
    companion object {
        fun parse(value: JsonElement?): MessagesPage? {
            val o = value.obj ?: return null
            return MessagesPage(o["runs"].arr?.mapNotNull { Run.parse(it) } ?: return null, o["hasMore"].bool ?: false, o["cursor"].str)
        }
    }
}

/**
 * `GET /v0/agents/:id/messages?around=`: the runs holding one message and about as many either
 * side, oldest first, and whether older and newer ones are left (happy-cluster's §3.5).
 */
data class MessageWindow(val runs: List<Run>, val hasMoreBefore: Boolean, val hasMoreAfter: Boolean) {
    companion object {
        fun parse(value: JsonElement?): MessageWindow? {
            val o = value.obj ?: return null
            return MessageWindow(o["runs"].arr?.mapNotNull { Run.parse(it) } ?: return null, o["hasMoreBefore"].bool ?: false, o["hasMoreAfter"].bool ?: false)
        }
    }
}

/** A message to bring on screen and flash; [serial] tells one request for it from the next. */
data class MessageFocus(val messageId: String, val serial: Int)

/** The composer's draft on the agent: text and the mode it goes with, stamped so a clear survives. */
data class Draft(val text: String?, val mode: Mode?, val updatedAt: Long?) {
    companion object {
        fun parse(value: JsonElement?): Draft? {
            val o = value.obj ?: return null
            val draft = o["value"].obj
            return Draft(draft?.get("text").str, Mode.parse(draft), o["updatedAt"].long)
        }
    }
}

/** The agent as a conversation needs it: who it is and what it is doing. */
data class AgentInfo(
    val id: String,
    val workspaceId: String?,
    val parentAgentId: String?,
    val title: String?,
    /** `idle`, `thinking`, `working`, `generating_tools` or `running_tools`. */
    val status: String,
    val pendingQuestionId: String?,
    val archivedAt: Long?,
    val createdAt: Long?,
    val updatedAt: Long?,
    val subagentsRunning: Int,
    val subagentsTotal: Int,
    /** Whether the agent's send route takes the person's messages; absent on older daemons. */
    val canSendMessages: Boolean? = null,
    /** A user-interactive subtask its parent manages; absent (false) on older daemons. */
    val subtask: Boolean? = null,
    /** Set while its cleanup runs before it is archived (API.md, "Archiving"). */
    val archivingAt: Long? = null,
    /** The member who started it, a subtask's or subagent's included; null for one the server seeded. */
    val creatorUserId: String? = null,
) {
    val isWorking: Boolean get() = status != "idle"
    /** Archived, or being archived: either way it reads as archived ([com.slopus.happy.agent.isArchived]). */
    val archived: Boolean get() = archivedAt != null || archivingAt != null
    val isSubagent: Boolean get() = parentAgentId != null

    /**
     * Whether the person can send here: the agent's own `canSendMessages`,
     * else the daemon's rule for it (ApiResourceProjection): a root or a
     * user-interactive subtask, not archived. An internal subagent, driven
     * by its parent, takes none.
     */
    val sendable: Boolean get() = canSendMessages ?: ((parentAgentId == null || subtask == true) && !archived)

    /** `agent.updated` `changes` laid over this copy: present and null clears, absent leaves it. */
    fun merge(changes: JsonObject): AgentInfo = copy(
        title = if ("title" in changes) changes["title"].str else title,
        status = changes["status"].str ?: status,
        pendingQuestionId = if ("pendingQuestionId" in changes) changes["pendingQuestionId"].str else pendingQuestionId,
        archivedAt = if ("archivedAt" in changes) changes["archivedAt"].long else archivedAt,
        archivingAt = if ("archivingAt" in changes) changes["archivingAt"].long else archivingAt,
        updatedAt = changes["updatedAt"].long ?: updatedAt,
        subagentsRunning = changes["subagents"].obj?.get("running")?.num?.toInt() ?: subagentsRunning,
        subagentsTotal = changes["subagents"].obj?.get("total")?.num?.toInt() ?: subagentsTotal,
        // Sent with every archive and restore; from a daemon that doesn't, the fallback answers again.
        canSendMessages = when {
            "canSendMessages" in changes -> changes["canSendMessages"].bool
            "archivedAt" in changes || "archivingAt" in changes -> null
            else -> canSendMessages
        },
    )

    companion object {
        fun parse(value: JsonElement?): AgentInfo? {
            val o = value.obj ?: return null
            return AgentInfo(
                id = o["id"].str ?: return null,
                workspaceId = o["workspaceId"].str,
                parentAgentId = o["parentAgentId"].str,
                title = o["title"].str,
                status = o["status"].str ?: "idle",
                pendingQuestionId = o["pendingQuestionId"].str,
                archivedAt = o["archivedAt"].long,
                createdAt = o["createdAt"].long,
                updatedAt = o["updatedAt"].long,
                subagentsRunning = o["subagents"].obj?.get("running")?.num?.toInt() ?: 0,
                subagentsTotal = o["subagents"].obj?.get("total")?.num?.toInt() ?: 0,
                canSendMessages = o["canSendMessages"].bool,
                subtask = o["subtask"].bool,
                archivingAt = o["archivingAt"].long,
                creatorUserId = o["creatorUserId"].str,
            )
        }
    }
}

/**
 * `GET /v0/agents/:id/bootstrap`: the agent, its mode and draft, what waits
 * to be taken, and its slash commands (null from a daemon that sends none).
 */
data class Bootstrap(
    val agent: AgentInfo,
    val mode: Mode?,
    val draft: Draft?,
    val pending: List<Message>,
    val cursor: String?,
    val slashCommands: List<SlashCommand>? = null,
    /** The conversation's latest context measurement; null until the provider reported one. */
    val context: ContextMeasurement? = null,
) {
    companion object {
        fun parse(value: JsonElement?): Bootstrap? {
            val o = value.obj ?: return null
            return Bootstrap(
                agent = AgentInfo.parse(o["agent"]) ?: return null,
                mode = Mode.parse(o["mode"]),
                draft = Draft.parse(o["draft"]),
                pending = o["pending"].arr.orEmpty().mapIndexed { index, message -> Message.decode(message, "pending:$index") },
                cursor = o["cursor"].str,
                slashCommands = SlashCommand.parseAll(o["slashCommands"]),
                context = ContextMeasurement.parse(o["context"]),
            )
        }
    }
}

/**
 * An open question a run waits on: the agent asking, or something outside
 * it (an MCP server) asking for permission ([permissionFrom]).
 */
data class Question(
    val id: String,
    val status: String,
    val context: String?,
    val prompts: List<Prompt>,
    /** Who asks for permission, by display name; null for the agent's own question. */
    val permissionFrom: String?,
    val isPermission: Boolean,
    /** Each prompt's values by its ID, once answered. */
    val answers: Map<String, List<String>>? = null,
) {
    data class Option(val label: String, val description: String?)

    /** One variable a secret request needs: its name, and what the agent says it is. */
    data class SecretVariable(val name: String, val description: String?)

    /**
     * What an agent needs a credential for (API.md "Secret requests"). The
     * person types the values into a form this describes; the answer is the
     * secret's id, never a value.
     */
    data class SecretRequest(val suggestedId: String?, val description: String?, val variables: List<SecretVariable>)
    data class Prompt(
        val id: String,
        val header: String?,
        val question: String,
        val multiSelect: Boolean,
        val options: List<Option>,
        /** Set when the answer is a secret's id rather than words. */
        val secret: SecretRequest?,
    ) {
        val asksForSecret: Boolean get() = secret != null
    }

    /** The one secret this question asks for, if it asks for one at all. */
    val secret: SecretRequest? get() = prompts.singleOrNull()?.secret

    val answerable: Boolean get() = prompts.isNotEmpty()

    companion object {
        /** The tool that asks a question; its call's ID is the question's. */
        const val TOOL_NAME = "request_user_input"

        /**
         * A question as its call asked it (`request_user_input` arguments)
         * and, from the result the agent was given (`formatUserInputForModel`),
         * how it was answered; null when the call says neither (iOS
         * 7f6355041 `AgentWire.Question.asked`).
         */
        fun asked(id: String, arguments: JsonElement?, output: String?): Question? {
            val args = arguments.obj ?: return null
            // One question may come bare, as the batch's `question_1`.
            val entries = args["questions"].arr?.takeIf { it.isNotEmpty() }
                ?: args.takeIf { it["question"].str != null }?.let { listOf(it) }
                ?: return null
            val prompts = entries.mapIndexed { offset, entry ->
                val e = entry.obj ?: return null
                val question = e["question"].str ?: return null
                // Options come as a list, or as `{ choices, multiSelect }`.
                val options = e["options"]
                val choices = options.arr ?: options.obj?.get("choices").arr
                Prompt(
                    id = e["id"].str ?: "question_${offset + 1}",
                    header = e["header"].str,
                    question = question,
                    multiSelect = e["multiSelect"].bool ?: options.obj?.get("multiSelect").bool ?: false,
                    options = choices.orEmpty().mapNotNull { choice ->
                        choice.obj?.get("label").str?.let { Option(it, choice.obj?.get("description").str) }
                    },
                    secret = null,
                )
            }
            val asked = Question(id, "pending", args["context"].str, prompts, null, false)
            if (output == null) return asked
            if (!output.contains("\nStatus: Answered")) return asked.copy(status = "canceled")
            return asked.copy(status = "answered", answers = answers(output, prompts))
        }

        /**
         * Each prompt's values from a result's `Answer:` section: `id: value`
         * lines, a value `Selected: a, b` then any text typed under it.
         */
        internal fun answers(output: String, prompts: List<Prompt>): Map<String, List<String>> {
            val start = output.indexOf("\nAnswer:\n").takeIf { it >= 0 } ?: return emptyMap()
            val lines = output.substring(start + "\nAnswer:\n".length).split("\n")
            val values = LinkedHashMap<String, MutableList<String>>()
            var current: String? = null
            for (line in lines) {
                val prompt = prompts.firstOrNull { line.startsWith("${it.id}: ") }
                when {
                    prompt != null -> {
                        current = prompt.id
                        values[prompt.id] = mutableListOf(line.substring(prompt.id.length + 2))
                    }
                    current != null -> values.getOrPut(current) { mutableListOf() } += line
                    // A single question's answer carries no ID.
                    prompts.size == 1 -> {
                        current = prompts[0].id
                        values[prompts[0].id] = mutableListOf(line)
                    }
                }
            }
            val answers = LinkedHashMap<String, List<String>>()
            for (prompt in prompts) {
                val body = values[prompt.id]?.takeIf { it.isNotEmpty() } ?: continue
                val picked = ArrayList<String>()
                var rest: List<String> = body
                if (body[0].startsWith("Selected: ")) {
                    val selected = body[0].removePrefix("Selected: ")
                    // Labels may hold ", " themselves: the known ones are read whole.
                    picked += prompt.options.map { it.label }.filter {
                        selected == it || selected.startsWith("$it, ") || selected.endsWith(", $it") || selected.contains(", $it, ")
                    }
                    if (picked.isEmpty()) picked += selected.split(", ")
                    rest = body.drop(1)
                }
                val text = rest.joinToString("\n").trim()
                if (text.isNotEmpty()) picked += text
                answers[prompt.id] = picked
            }
            return answers
        }

        /** `{ promptId: [values] }`, as `answers` and `question.updated` carry them. */
        fun answersOf(value: JsonObject): Map<String, List<String>> =
            value.mapValues { (_, values) -> values.arr.orEmpty().mapNotNull { it.str } }

        fun parse(value: JsonElement?): Question? {
            val o = value.obj ?: return null
            val permission = o["permissionRequest"].obj
            return Question(
                id = o["id"].str ?: return null,
                status = o["status"].str ?: "pending",
                context = o["context"].str,
                prompts = o["questions"].arr.orEmpty().mapNotNull { prompt ->
                    val p = prompt.obj ?: return@mapNotNull null
                    Prompt(
                        id = p["id"].str ?: return@mapNotNull null,
                        header = p["header"].str,
                        question = p["question"].str.orEmpty(),
                        multiSelect = p["multiSelect"].bool ?: false,
                        options = p["options"].arr.orEmpty().mapNotNull { option ->
                            val opt = option.obj ?: return@mapNotNull null
                            Option(opt["label"].str ?: return@mapNotNull null, opt["description"].str)
                        },
                        secret = p["secretRequest"].obj?.let { request ->
                            SecretRequest(
                                suggestedId = request["suggestedId"].str,
                                description = request["description"].str,
                                variables = request["environmentVariables"].arr.orEmpty().mapNotNull { value ->
                                    val variable = value.obj ?: return@mapNotNull null
                                    SecretVariable(variable["name"].str ?: return@mapNotNull null, variable["description"].str)
                                },
                            )
                        },
                    )
                },
                permissionFrom = permission?.let { it["serverTitle"].str ?: it["server"].str },
                isPermission = permission != null,
                answers = o["answers"].obj?.let(::answersOf),
            )
        }
    }
}

/** One secret as the catalog lists it: safe metadata, never a value (API.md "The secret object"). */
data class SecretSummary(
    val id: String,
    val description: String?,
    val variables: List<String>,
    val availableToAgents: Boolean,
) {
    /** Whether this secret carries every variable the request names, however they are cased. */
    fun covers(request: Question.SecretRequest): Boolean {
        val held = variables.mapTo(HashSet()) { it.lowercase() }
        return request.variables.all { it.name.lowercase() in held }
    }

    companion object {
        fun parse(value: JsonElement?): SecretSummary? {
            val o = value.obj ?: return null
            return SecretSummary(
                id = o["id"].str ?: return null,
                description = o["description"].str,
                variables = o["environmentVariables"].arr.orEmpty().mapNotNull { it.str },
                availableToAgents = o["availableToAgents"].bool ?: true,
            )
        }
    }
}
