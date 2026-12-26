package com.slopus.happy.search

/**
 * What home's search looks in: everything, or one kind of thing (desktop's
 * `CommandPaletteScope`), in the order the row offers them. [types] is what
 * a `searchV2` server is asked for under it, so the answer's whole budget
 * goes to what the person looks for; a `message` is either a channel's or
 * an agent's, told apart as it comes ([of]).
 */
enum class SearchScope(val types: List<String>) {
    Everything(SearchHit.TYPES + SearchHit.V2_TYPES),
    Channels(listOf("channel", "message")),
    People(listOf("user")),
    Agents(listOf("agent", "task", "bot", "automaton", "message")),
    Artifacts(listOf("artifact", "document", "todo", "calendar_event"));

    companion object {
        /** The narrowed scope [hit] belongs to (desktop's `hitScope`); null for one only [Everything] shows. */
        fun of(hit: SearchHit): SearchScope? = when (hit) {
            is SearchHit.Channel -> Channels
            is SearchHit.Message -> if (hit.agentId != null) Agents else if (hit.channelId != null) Channels else null
            is SearchHit.User -> People
            is SearchHit.Agent, is SearchHit.Task, is SearchHit.Bot, is SearchHit.Automaton -> Agents
            is SearchHit.Artifact, is SearchHit.Document, is SearchHit.Todo, is SearchHit.CalendarEvent -> Artifacts
            is SearchHit.Page, is SearchHit.Project, is SearchHit.ServerProject, is SearchHit.Space, is SearchHit.Surface,
            is SearchHit.Vault, is SearchHit.VaultFile, is SearchHit.VaultFolder, is SearchHit.Workspace -> null
        }
    }
}
