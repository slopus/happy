package com.slopus.happy.autocomplete

import com.slopus.happy.agent.TeamUser
import com.slopus.happy.conversation.SlashCommand
import com.slopus.happy.model.SessionMetadata
import kotlinx.coroutines.CancellationException

/** One row in the list; picking it puts [text] in place of the active word. */
sealed interface Suggestion {
    val key: String
    val text: String

    data class Command(val command: String, val description: String?) : Suggestion {
        override val key get() = "cmd-$command"
        override val text get() = "/$command"
    }

    /**
     * A Happy Agent's own command ([SlashCommand]): its artwork or kind's
     * glyph, what it does, and its kind. [agentId] serves the artwork; null
     * for a new chat's skills, offered before there is an agent.
     */
    data class AgentCommand(val command: SlashCommand, val agentId: String?) : Suggestion {
        override val key get() = "agent-cmd-${command.name}"
        override val text get() = "/${command.name}"
    }

    data class FileMention(val fileName: String, val filePath: String, val fullPath: String, val fileType: FileItem.FileType) : Suggestion {
        override val key get() = "file-$fullPath"
        override val text get() = "@$fullPath"
    }

    /**
     * The reader's own @happy agent, in a channel's mention list first:
     * picking it writes the plain `@happy ` that summons it, never a user's
     * mention (docs/channel-agents.md §7).
     */
    data object Happy : Suggestion {
        override val key get() = "agent-happy"
        override val text get() = com.slopus.happy.messaging.HappyAgent.TOKEN
    }

    /**
     * `@channel`, in a channel's mention list where the server takes it:
     * picking it writes the plain `@channel ` that mentions every member.
     */
    data object Channel : Suggestion {
        override val key get() = "channel-everyone"
        override val text get() = com.slopus.happy.messaging.ChannelMention.TOKEN
    }

    /** Someone on the team; picking them writes their mention ([mentionMarkdown]), which the composer shows as "@Name". */
    data class Person(val user: TeamUser, override val text: String) : Suggestion {
        override val key get() = "user-${user.id}"
    }

    /** One of Happy Cloud's vaults, offered by `@`; picking it writes its link, which the composer shows as "@Name". */
    data class VaultPlace(val vault: MentionVault, override val text: String) : Suggestion {
        override val key get() = "vault-${vault.id}"
    }

    /** One of a Happy Cloud server's computers, offered by `@`; picking it writes its link, which the composer shows as "@Name". */
    data class ComputerPlace(val computer: MentionComputer, override val text: String) : Suggestion {
        override val key get() = "computer-${computer.id}"
    }

    /** One of a Happy Cloud server's repositories, offered by `@`; picking it writes its link, which the composer shows as "@Name". */
    data class RepositoryPlace(val repository: MentionRepository, override val text: String) : Suggestion {
        override val key get() = "repository-${repository.id}"
    }

    /** One of the reader's Surfaces on a local daemon, offered by `@`; picking it writes its link, which the composer shows as "@Name". */
    data class SurfacePlace(val surface: MentionSurface, override val text: String) : Suggestion {
        override val key get() = "surface-${surface.id}"
    }

    /** One of the reader's artifacts, offered by `@`; picking it writes its link, which the composer shows as "@Title". */
    data class ArtifactPlace(val artifact: MentionArtifact, override val text: String) : Suggestion {
        override val key get() = "artifact-${artifact.id}"
    }

    /** One of the reader's Spaces, offered by `@`; picking it writes its link (`happy://spaces/<id>`), which the composer shows as "@Title". */
    data class SpacePlace(val space: MentionSpace, override val text: String) : Suggestion {
        override val key get() = "space-${space.id}"
    }

    /** One of the reader's bots, tasks, project chats or automata, offered by `@`; picking it writes its link, which the composer shows as "@Name". */
    data class AgentPlace(val agent: MentionAgent, override val text: String) : Suggestion {
        override val key get() = "agent-${agent.agentId}"
    }

    /**
     * A channel `#` names ([MentionChannel]); picking it writes its link
     * (`[name](happy://channels/<id>)`), which the composer shows as "#name".
     * Not [Channel], which is the `@channel` that notifies everyone.
     */
    data class ChannelReference(val channel: MentionChannel, override val text: String) : Suggestion {
        override val key get() = "channel-${channel.id}"
    }
}

/** What the composer asks for suggestions: an active word such as `/co` or `@src/ma`. */
fun interface SuggestionSource {
    suspend fun suggestions(query: String): List<Suggestion>

    /** The query [text] asks about with the cursor at [selection]: the `@`, `/` or `#` word there, by default ([channelWord] for `#`). */
    fun query(text: String, selection: TextSelection): String? = findActiveWord(text, selection, COMPOSER_PREFIXES)?.activeWord?.let(::channelWord)

    /** What a list showing for one query follows: each value asks again, as what it offers loads. Null asks once. */
    val updates: kotlinx.coroutines.flow.Flow<*>? get() = null

    /** A row was picked; true when this took it (ran it), so the draft is cleared rather than completed. */
    fun pick(suggestion: Suggestion): Boolean = false

    /** The whole draft a picked row leaves, where its query is the whole draft; null completes the word at the cursor. */
    fun draft(suggestion: Suggestion): String? = null
}

/** suggestions.ts asks both searches for 50. */
const val SUGGESTION_LIMIT = 50

/**
 * suggestions.ts `getSuggestions` for one session: `/` searches the
 * session's commands, `@` its files; anything else, or a failure, gives
 * nothing.
 */
class SessionSuggestions(
    private val sessionId: String,
    private val metadata: () -> SessionMetadata?,
    private val files: FileSearchCache,
    /** A command description's resource in the person's language. */
    private val describe: (Int) -> String,
) : SuggestionSource {
    override suspend fun suggestions(query: String): List<Suggestion> = try {
        when {
            query.startsWith("/") -> searchCommands(metadata(), query.substring(1), describe, SUGGESTION_LIMIT)
                .map { Suggestion.Command(it.command, it.description) }
            query.startsWith("@") -> files.search(sessionId, query.substring(1), SUGGESTION_LIMIT)
                .map { Suggestion.FileMention(it.fileName, it.filePath, it.fullPath, it.fileType) }
            else -> emptyList()
        }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        emptyList()
    }
}

/**
 * useActiveSuggestions.ts's state with its defaults (clamp the selection,
 * select the first row when a list appears, wrap around). [selected] is -1
 * with nothing selected.
 */
data class SuggestionList(val suggestions: List<Suggestion> = emptyList(), val selected: Int = -1) {
    /** New results for the latest query. */
    fun replaced(next: List<Suggestion>): SuggestionList {
        val selected = when {
            next.isEmpty() -> -1
            suggestions.isEmpty() -> 0
            selected >= next.size -> next.size - 1
            selected < 0 -> 0
            else -> selected
        }
        return SuggestionList(next, selected)
    }

    fun movedUp(): SuggestionList = when {
        suggestions.isEmpty() -> this
        selected <= 0 -> copy(selected = suggestions.size - 1)
        else -> copy(selected = selected - 1)
    }

    fun movedDown(): SuggestionList = when {
        suggestions.isEmpty() -> this
        selected >= suggestions.size - 1 -> copy(selected = 0)
        selected < 0 -> copy(selected = 0)
        else -> copy(selected = selected + 1)
    }
}
