package com.slopus.happy.analytics

import java.security.MessageDigest

/**
 * The account an event belongs to (the catalog's `identity` section): the
 * one the action happened in (the conversation's, or the flow's, such as
 * the server being signed in to), else the one on screen, else [None]. It
 * holds the ids its identity is made of; none of them leaves the phone as
 * it is but a relay account's `anonId`, which is already the account's
 * analytics id. An id not in its catalog form counts as unknown.
 */
sealed interface AnalyticsAccount {
    val kind: AccountKind

    data object None : AnalyticsAccount {
        override val kind get() = AccountKind.None
    }

    /**
     * A Happy Cloud server: [serverId] its health `instanceId`, [userId]
     * the person's user id there (once they have a profile), [role] once
     * `GET /v0/permissions` was read. Never the accounts API's ids.
     */
    data class HappyCloud(val serverId: String?, val userId: String?, val role: MemberRole?) : AnalyticsAccount {
        override val kind get() = AccountKind.HappyCloud
    }

    /** A Happy relay account (the Happy CLI's), by its `anonId`. */
    data class HappyRelay(val anonId: String?) : AnalyticsAccount {
        override val kind get() = AccountKind.HappyRelay
    }

    /** A team server someone else runs: nothing of it is sent. */
    data object TeamServer : AnalyticsAccount {
        override val kind get() = AccountKind.TeamServer
    }

    /** A computer paired with no account, by its Happy Agent's health `instanceId`. */
    data class MyComputer(val agentId: String?) : AnalyticsAccount {
        override val kind get() = AccountKind.MyComputer
    }
}

/** An account's common properties ([properties]) and the hash they are made with ([hash]). */
object AnalyticsIdentity {
    private val instanceId = Regex("^[a-z][a-z0-9]{23}$")
    private val anonId = Regex("^[0-9a-f]{16}$")

    /** `H(x)`: the lowercase hex SHA-256 of [value]'s UTF-8 bytes, its first 32 characters. */
    fun hash(value: String): String =
        MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }.take(32)

    /**
     * `happy_identity`, `account_kind`, `connection_hash` and `member_role`
     * for [account]; [installId], this install's `distinct_id`, stands in
     * for an identity not known (yet) or not to be sent.
     */
    fun properties(account: AnalyticsAccount, installId: String): Map<String, Any?> {
        var identity = installId
        var connection: String? = null
        var role: MemberRole? = null
        when (account) {
            is AnalyticsAccount.HappyCloud -> {
                val server = account.serverId?.takeIf(instanceId::matches)
                val user = account.userId?.takeIf(instanceId::matches)
                if (server != null && user != null) identity = hash("happy-identity:cloud:$server:$user")
                connection = server?.let { hash("happy-connection:cloud:$it") }
                // A role is a server's: none without one.
                role = account.role.takeIf { server != null }
            }
            is AnalyticsAccount.HappyRelay -> account.anonId?.takeIf(anonId::matches)?.let { identity = it }
            is AnalyticsAccount.MyComputer -> account.agentId?.takeIf(instanceId::matches)?.let { agent ->
                identity = hash("happy-identity:agent:$agent")
                connection = hash("happy-connection:agent:$agent")
            }
            AnalyticsAccount.TeamServer, AnalyticsAccount.None -> Unit
        }
        return mapOf(
            "happy_identity" to identity,
            "account_kind" to account.kind.wire,
            "connection_hash" to connection,
            "member_role" to role?.wire,
        )
    }
}
