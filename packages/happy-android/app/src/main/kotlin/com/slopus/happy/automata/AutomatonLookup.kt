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
         * the catalog knows the owner of is ordinary at once, an automaton kept on this phone is one at once, and
         * either is when something else said so ([kinds]). Any other waits for the server's list as read since it
         * was [asked] for ([SharesStore.askAutomata]): an older one may lack an automaton made since. Nothing else
         * makes it ordinary, no failure and no wait. [root]: whether its own record, once read, names no parent; a
         * subtask's chat is ordinary, an automaton's too.
         */
        fun of(
            agentId: String,
            cloud: Boolean,
            served: Boolean?,
            shares: SharesStore.State,
            catalog: AgentCatalog,
            kinds: Map<String, AgentKind> = emptyMap(),
            asked: Int? = null,
            root: Boolean? = null,
        ): AutomatonLookup {
            if (!cloud || served == false || root == false) return None
            shares.automatonOf(agentId)?.let { return Found(it) }
            val kind = kinds[agentId]
            // Its name and its canvas's address are enough to open on; the list brings the rest.
            if (kind is AgentKind.Automaton) return Found(AutomatonInfo(kind.id, kind.name, agentId))
            if (kind is AgentKind.Within && root == true) return Found(AutomatonInfo(kind.automatonId, "", agentId))
            return if (kind == AgentKind.Ordinary || catalog.hasOwner(agentId) || (asked != null && shares.automataAnswered >= asked)) None else Unread
        }
    }
}
