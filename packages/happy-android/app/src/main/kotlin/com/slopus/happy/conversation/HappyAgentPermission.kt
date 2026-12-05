package com.slopus.happy.conversation

/** Happy Agent's permission modes (API.md's `permissionMode`), for a conversation and a Happy Agent session alike. */
object HappyAgentPermission {
    const val AUTO = "auto"
    const val FULL_ACCESS = "full_access"

    /** What a message may run with, least to most trusted (permissions-and-sandbox.md). */
    val MODES = listOf(AUTO, FULL_ACCESS)

    /**
     * Read only and Workspace write are gone. An older computer, a stored
     * pick or a draft may still say them: they read as Auto, and are never
     * offered or sent.
     */
    private val RETIRED = setOf("read_only", "workspace_write")

    fun isRetired(mode: String?): Boolean = mode in RETIRED

    /** The mode as it is read: a retired one is Auto. */
    fun normalized(mode: String): String = if (mode in RETIRED) AUTO else mode

    /** A conversation's mode as the computer sends it (a message, a draft, the configuration's default): anything but Full access is Auto. */
    fun read(mode: String?): String = if (mode == FULL_ACCESS) FULL_ACCESS else AUTO
}
