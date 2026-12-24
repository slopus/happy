package com.slopus.happy.autocomplete

import com.slopus.happy.R
import com.slopus.happy.model.SessionMetadata

/** suggestionCommands.ts `CommandItem`: a command without its slash. */
data class CommandItem(val command: String, val description: String? = null)

/** suggestionCommands.ts `IGNORED_COMMANDS`: CLI-only commands that make no sense from the phone. */
val IGNORED_COMMANDS = setOf(
    "add-dir", "agents", "config", "statusline", "bashes", "settings", "cost", "doctor", "exit", "help", "ide",
    "init", "install-github-app", "memory", "migrate-installer", "model", "pr-comments", "release-notes",
    "resume", "status", "bug", "review", "security-review", "terminal-setup", "upgrade", "vim", "permissions",
    "hooks", "export", "logout", "login",
)

/** Always offered, first: a command and what it does. */
val DEFAULT_COMMANDS: List<Pair<String, Int>> = listOf(
    "compact" to R.string.command_desc_compact,
    "clear" to R.string.command_desc_clear,
    "goal" to R.string.command_desc_goal,
    "mcp" to R.string.command_desc_mcp,
    "skills" to R.string.command_desc_skills,
)

private val COMMAND_DESCRIPTIONS = mapOf(
    "compact" to R.string.command_desc_compact,
    "goal" to R.string.command_desc_goal,
    "help" to R.string.command_desc_help,
    "clear" to R.string.command_desc_clear,
    "reset" to R.string.command_desc_reset,
    "export" to R.string.command_desc_export,
    "debug" to R.string.command_desc_debug,
    "status" to R.string.command_desc_status,
    "stop" to R.string.command_desc_stop,
    "abort" to R.string.command_desc_abort,
    "cancel" to R.string.command_desc_cancel,
)

/**
 * suggestionCommands.ts `getCommandsFromSession`: the defaults, then the
 * session's commands and skills, minus ignored ones. [describe] words a
 * description resource in the person's language.
 */
fun sessionCommands(metadata: SessionMetadata?, describe: (Int) -> String): List<CommandItem> {
    val commands = DEFAULT_COMMANDS.mapTo(ArrayList()) { (command, description) -> CommandItem(command, describe(description)) }
    if (metadata == null) return commands
    for (command in metadata.slashCommands.orEmpty() + metadata.skills.orEmpty()) {
        if (command in IGNORED_COMMANDS || commands.any { it.command == command }) continue
        commands += CommandItem(command, COMMAND_DESCRIPTIONS[command]?.let(describe))
    }
    return commands
}

/** suggestionCommands.ts `searchCommands`: everything for a blank query, else Fuse on command (0.7) and description (0.3). */
fun searchCommands(metadata: SessionMetadata?, query: String, describe: (Int) -> String, limit: Int = 10, threshold: Double = 0.3): List<CommandItem> {
    val commands = sessionCommands(metadata, describe)
    if (query.isBlank()) return commands.take(limit)
    val fuse = Fuse(
        commands,
        listOf(FuseKey(0.7) { it.command }, FuseKey(0.3) { it.description }),
        threshold = threshold,
        ignoreLocation = true,
        useExtendedSearch = true,
    )
    return fuse.search(query, limit).map { it.item }
}
