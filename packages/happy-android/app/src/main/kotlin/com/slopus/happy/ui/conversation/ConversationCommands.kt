package com.slopus.happy.ui.conversation

import com.slopus.happy.agent.TeamUser
import com.slopus.happy.autocomplete.MentionSource
import com.slopus.happy.autocomplete.Mentions
import com.slopus.happy.autocomplete.Suggestion
import com.slopus.happy.autocomplete.SuggestionSource
import com.slopus.happy.autocomplete.TextSelection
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
 * Anywhere else, `@` and `#` are the composers' one mention list
 * ([Mentions]): the team's [people] (those [present] here first, [self]
 * never), then the reader's tasks, bots, chats (this one left out),
 * automata, artifacts, Spaces and Surfaces, and `#` the channels, all from
 * [places]. A pick goes in as the link that names it.
 */
class ConversationCommands(
    private val agentId: String?,
    private val commands: () -> List<SlashCommand>,
    people: () -> List<TeamUser> = { emptyList() },
    self: () -> String? = { null },
    places: MentionSource? = null,
    present: () -> Set<String> = { emptySet() },
    private val run: (SlashCommand) -> Boolean,
) : SuggestionSource {
    private val mentions = Mentions(places, people, present, self, current = agentId)

    override fun query(text: String, selection: TextSelection): String? =
        SlashCommands.query(text, commands())?.let { "/$it" } ?: mentions.query(text, selection)

    override suspend fun suggestions(query: String): List<Suggestion> =
        if (query.startsWith("/")) SlashCommands.matching(commands(), query.removePrefix("/")).map { Suggestion.AgentCommand(it, agentId) }
        else mentions.suggestions(query)

    override val updates get() = mentions.updates

    override fun pick(suggestion: Suggestion): Boolean =
        suggestion is Suggestion.AgentCommand && !suggestion.command.isSkill && run(suggestion.command)

    override fun draft(suggestion: Suggestion): String? = (suggestion as? Suggestion.AgentCommand)?.let { "/${it.command.name} " }
}
