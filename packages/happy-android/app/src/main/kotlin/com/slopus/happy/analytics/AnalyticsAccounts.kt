package com.slopus.happy.analytics

import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.ServerPermissions
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.HappyCloud

/**
 * The app's accounts as analytics tells them apart ([AnalyticsAccount],
 * the catalog's `identity`): a Happy Cloud server by its health
 * `instanceId` and the person's user id there, any other server as a team
 * server (nothing of it sent), a computer paired with no account by its
 * Happy Agent's `instanceId`. Never a local connection id, an address or
 * the accounts API's ids.
 */
object AnalyticsAccounts {
    /** [connection]'s account; [permissions] say a Happy Cloud member's role, once read. */
    fun of(connection: AgentConnection, permissions: ServerPermissions? = null, base: String? = HappyCloud.base): AnalyticsAccount = when {
        HappyCloud.isServer(connection.server, base) -> AnalyticsAccount.HappyCloud(connection.instanceId, connection.userId, permissions?.let(::role))
        connection.server != null -> AnalyticsAccount.TeamServer
        else -> AnalyticsAccount.MyComputer(connection.instanceId)
    }

    /** [session]'s connection's account, its role as its permissions say now. */
    fun of(session: AgentSession): AnalyticsAccount =
        session.connection?.let { of(it, session.permissions.value) } ?: AnalyticsAccount.None

    /** A server being signed in to at [origin], before it is kept: its kind, with no ids yet. */
    fun server(origin: String?, base: String? = HappyCloud.base): AnalyticsAccount =
        if (HappyCloud.isServer(origin, base)) AnalyticsAccount.HappyCloud(null, null, null) else AnalyticsAccount.TeamServer

    /** `member_role`: owner by `GET /v0/permissions`' `owner`, else member; null while they aren't read. */
    fun role(permissions: ServerPermissions): MemberRole? = when {
        permissions == ServerPermissions.Unknown || !permissions.gated -> null
        permissions.owner -> MemberRole.Owner
        else -> MemberRole.Member
    }
}
