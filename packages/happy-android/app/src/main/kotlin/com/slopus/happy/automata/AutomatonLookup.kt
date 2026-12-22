package com.slopus.happy.automata

import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.shares.AutomatonInfo
import com.slopus.happy.shares.SharesStore

/**
 * Whether a conversation is an automaton's, decided by its agent alone, so
 * every way into it (the Automations page, search, a share, the inbox, a
 * notification, a link) gets the same chat: an automaton's shows its replies
 * and its canvas, any other the whole agent.
 */
sealed interface AutomatonLookup {
    /** Not known yet: its screen waits rather than show an automaton's conversation as an ordinary agent's. */
    data object Unread : AutomatonLookup

    /** An ordinary conversation. */
    data object None : AutomatonLookup

    data class Found(val automaton: AutomatonInfo) : AutomatonLookup

    companion object {
        /**
         * [served]: health's `capabilities.shares`, which automata come with; null until health is read. An agent
         * the catalog knows the owner of is ordinary at once, and an automaton kept on this phone is one at once;
         * only an agent neither knows waits for the server's list.
         */
        fun of(agentId: String, cloud: Boolean, served: Boolean?, shares: SharesStore.State, catalog: AgentCatalog): AutomatonLookup {
            if (!cloud || served == false) return None
            shares.automatonOf(agentId)?.let { return Found(it) }
            return if (shares.automataRead || catalog.hasOwner(agentId)) None else Unread
        }
    }
}
