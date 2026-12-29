package com.slopus.happy.connection

import com.slopus.happy.cloudflow.Home

/** What an account's `GET /v1/servers` said, or why it said nothing. */
sealed interface CloudList {
    data class Read(val home: Home<CloudServer, Unit>) : CloudList

    /** Failed, timed out, or the account's session is over ([CloudException.Reason.SignInRequired]). */
    data class Unread(val reason: CloudException.Reason) : CloudList
}

/** Every Happy account's list on this phone, read at once ([CloudAccount.lists]), by the account's id. */
class CloudLists(val answers: Map<String, CloudList> = emptyMap()) {
    fun home(id: String): Home<CloudServer, Unit>? = (answers[id] as? CloudList.Read)?.home

    /** Every server any account has, by id. */
    val servers: Set<String> get() = answers.values.flatMapTo(mutableSetOf()) { list -> (list as? CloudList.Read)?.home?.servers.orEmpty().map { it.id } }

    /** These with [home] as account [id]'s. */
    fun having(id: String, home: Home<CloudServer, Unit>) = CloudLists(answers + (id to CloudList.Read(home)))
}

/**
 * Where someone with no server open belongs. This is the only place that
 * is decided (iOS's OnboardingPlace): a launch, the end of a sign-in, a
 * sign-out, Add and a link all ask here, once, before anything moves.
 */
enum class OnboardingPlace {
    /** Nobody is signed in: the install's first screen. */
    First,

    /** Your servers. */
    Servers,

    /** Open Happy on your computer. */
    Computer;

    companion object {
        /**
         * [servers]: how many each account signed in here has, one whose setup
         * chat is unfinished among them; null for a list that couldn't be
         * read. One unread list among empty ones may hold a server, so it is
         * Your servers, which says so and offers to try again.
         */
        fun of(servers: List<Int?>): OnboardingPlace = when {
            servers.isEmpty() -> First
            servers.all { it == 0 } -> Computer
            else -> Servers
        }

        /** [profiles]' place, as [lists] has them. */
        internal fun of(profiles: List<CloudProfile>, lists: CloudLists) = of(profiles.map { lists.home(it.me.id)?.servers?.size })
    }
}

/** Where a phone with nothing open stands, read before any screen shows it. */
class Landed(val place: OnboardingPlace, val lists: CloudLists)
