package com.slopus.happy.ui.conversation

import com.slopus.happy.agent.TeamUser
import com.slopus.happy.autocomplete.MentionPlaces
import com.slopus.happy.autocomplete.Suggestion
import com.slopus.happy.autocomplete.SuggestionSource
import com.slopus.happy.autocomplete.TextSelection
import com.slopus.happy.autocomplete.channelWord
import com.slopus.happy.autocomplete.findActiveWord
import com.slopus.happy.autocomplete.searchChannels
import com.slopus.happy.autocomplete.searchMentions
import com.slopus.happy.conversation.SlashCommand
import com.slopus.happy.conversation.SlashCommands

/**
 * A Happy Agent's slash commands as the composer's suggestion list offers
 * them ([SlashCommands]): only while the whole draft is `/` and a word some
 * command begins, commands before skills. A picked command runs at once
 * ([run]); a skill instead becomes `/name ` in the draft, for what it is
 * asked to do, as desktop's palette has it (4078fd44). A new chat has no
 * [agentId] yet and offers the computer's skills.
 *
 * Anywhere else, an `@` word at the cursor offers the team's [people]
 * ([self] left out, those [present] here first, then everyone else), the reader's Surfaces and
 * their bots, tasks and project chats ([places], this chat left out), as
 * desktop's mention list does ([searchMentions]); a `#` word offers the
 * channels the reader can open ([searchChannels], [channels]). A pick goes in as the link that names it.
 */
class ConversationCommands(
    private val agentId: String?,
    private val commands: () -> List<SlashCommand>,
    private val people: () -> List<TeamUser> = { emptyList() },
    private val self: () -> String? = { null },
    private val places: () -> MentionPlaces = { MentionPlaces.Empty },
    /** Every channel the reader can open, read as a `#` opens; null where there are no channels. */
    private val channels: (suspend () -> List<com.slopus.happy.autocomplete.MentionChannel>)? = null,
    private val present: () -> Set<String> = { emptySet() },
    private val run: (SlashCommand) -> Boolean,
) : SuggestionSource {
    override fun query(text: String, selection: TextSelection): String? =
        SlashCommands.query(text, commands())?.let { "/$it" }
            ?: findActiveWord(text, selection, MENTION_PREFIXES)?.activeWord?.let(::channelWord)?.takeIf { word ->
                if (word.startsWith("#")) channels != null || places().channels.isNotEmpty()
                else people().isNotEmpty() || places().let { it.surfaces.isNotEmpty() || it.agents.isNotEmpty() }
            }

    override suspend fun suggestions(query: String): List<Suggestion> = when {
        query.startsWith("@") -> searchMentions(query.substring(1), people(), places(), self(), present(), current = agentId)
        query.startsWith("#") -> searchChannels(query.substring(1), channels?.invoke() ?: places().channels)
        else -> SlashCommands.matching(commands(), query.removePrefix("/")).map { Suggestion.AgentCommand(it, agentId) }
    }

    override fun pick(suggestion: Suggestion): Boolean =
        suggestion is Suggestion.AgentCommand && !suggestion.command.isSkill && run(suggestion.command)

    override fun draft(suggestion: Suggestion): String? = (suggestion as? Suggestion.AgentCommand)?.let { "/${it.command.name} " }

    private companion object {
        val MENTION_PREFIXES = listOf('@', '#')
    }
}
