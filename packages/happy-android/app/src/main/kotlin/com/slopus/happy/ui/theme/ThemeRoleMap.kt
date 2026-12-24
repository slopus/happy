package com.slopus.happy.ui.theme

import androidx.compose.ui.graphics.Color
import com.slopus.happy.ui.chat.BubbleTokens
import com.slopus.happy.ui.chat.ChatColors
import com.slopus.happy.ui.connection.ComposeFabTokens
import com.slopus.happy.ui.diff.DiffTokens
import com.slopus.happy.ui.messaging.ChannelWallpaperSpec

/**
 * A colour drawn from a theme role in a palette built where it is drawn
 * (the diff renderer's): [light] and [dark] are its own values, which a
 * library theme that names [role] replaces.
 */
class RoleToken(val name: String, val role: String, val light: Color, val dark: Color) {
    fun of(colors: HappyColors): Color = colors.themed(role) ?: if (colors.dark) dark else light
}

/**
 * Which Happy Theme v1 role (happy-cluster `docs/themes/happy-theme-v1.json`,
 * bundled as `assets/happy-theme-v1.json`) every themable colour of the app
 * comes from. A library theme's colour for a role replaces every field that
 * names it; a role it doesn't name keeps the base's own value (Android's
 * palette, which differs from Desktop's in places), as iOS does.
 *
 * Not roles, so never themed: the glass materials, the warning and error
 * boxes (`box-*`), the permission buttons (`permission-*`), the peer bubble
 * presets and the photo viewer's fixed black.
 * `theme-map.android.json` is this table, written by `ThemeMapExportTest`.
 */
object ThemeRoleMap {
    class Field(
        /** The field's path, as `theme-map.android.json` names it. */
        val name: String,
        val role: String,
        val get: (HappyColors) -> Color,
        val set: (HappyColors, Color) -> HappyColors,
    )

    private fun field(name: String, role: String, get: (HappyColors) -> Color, set: (HappyColors, Color) -> HappyColors) =
        Field("HappyColors.$name", role, get, set)

    private fun chat(name: String, role: String, get: (ChatColors) -> Color, set: (ChatColors, Color) -> ChatColors) =
        Field("ChatColors.$name", role, { get(it.chat) }, { colors, value -> colors.copy(chat = set(colors.chat, value)) })

    private fun bracket(index: Int) = chat("syntaxBrackets[$index]", "syntax-bracket-${index + 1}", { it.syntaxBrackets[index] }) { c, v ->
        c.copy(syntaxBrackets = c.syntaxBrackets.toMutableList().also { it[index] = v })
    }

    val fields: List<Field> = listOf(
        field("text", "text", { it.text }) { c, v -> c.copy(text = v) },
        field("textDestructive", "text-destructive", { it.textDestructive }) { c, v -> c.copy(textDestructive = v) },
        field("textSecondary", "text-secondary", { it.textSecondary }) { c, v -> c.copy(textSecondary = v) },
        field("textLink", "text-link", { it.textLink }) { c, v -> c.copy(textLink = v) },
        field("deleteAction", "delete-action", { it.deleteAction }) { c, v -> c.copy(deleteAction = v) },
        field("warningCritical", "warning-critical", { it.warningCritical }) { c, v -> c.copy(warningCritical = v) },
        field("warning", "warning", { it.warning }) { c, v -> c.copy(warning = v) },
        field("success", "success", { it.success }) { c, v -> c.copy(success = v) },
        field("surface", "surface", { it.surface }) { c, v -> c.copy(surface = v) },
        field("surfaceRipple", "surface-ripple", { it.surfaceRipple }) { c, v -> c.copy(surfaceRipple = v) },
        field("surfacePressed", "surface-pressed", { it.surfacePressed }) { c, v -> c.copy(surfacePressed = v) },
        field("surfaceSelected", "surface-selected", { it.surfaceSelected }) { c, v -> c.copy(surfaceSelected = v) },
        field("surfacePressedOverlay", "surface-pressed-overlay", { it.surfacePressedOverlay }) { c, v -> c.copy(surfacePressedOverlay = v) },
        field("surfaceHigh", "surface-high", { it.surfaceHigh }) { c, v -> c.copy(surfaceHigh = v) },
        field("surfaceHighest", "surface-highest", { it.surfaceHighest }) { c, v -> c.copy(surfaceHighest = v) },
        field("divider", "divider", { it.divider }) { c, v -> c.copy(divider = v) },
        field("grouped.background", "groupped-background", { it.grouped.background }) { c, v -> c.copy(grouped = c.grouped.copy(background = v)) },
        field("grouped.chevron", "groupped-chevron", { it.grouped.chevron }) { c, v -> c.copy(grouped = c.grouped.copy(chevron = v)) },
        field("grouped.sectionTitle", "groupped-section-title", { it.grouped.sectionTitle }) { c, v -> c.copy(grouped = c.grouped.copy(sectionTitle = v)) },
        field("header.background", "header-background", { it.header.background }) { c, v -> c.copy(header = c.header.copy(background = v)) },
        field("header.tint", "header-tint", { it.header.tint }) { c, v -> c.copy(header = c.header.copy(tint = v)) },
        field("switch.trackActive", "switch-track-active", { it.switch.trackActive }) { c, v -> c.copy(switch = c.switch.copy(trackActive = v)) },
        field("switch.trackInactive", "switch-track-inactive", { it.switch.trackInactive }) { c, v -> c.copy(switch = c.switch.copy(trackInactive = v)) },
        field("switch.thumbActive", "switch-thumb-active", { it.switch.thumbActive }) { c, v -> c.copy(switch = c.switch.copy(thumbActive = v)) },
        field("switch.thumbInactive", "switch-thumb-inactive", { it.switch.thumbInactive }) { c, v -> c.copy(switch = c.switch.copy(thumbInactive = v)) },
        field("button.primaryBackground", "button-primary-background", { it.button.primaryBackground }) { c, v -> c.copy(button = c.button.copy(primaryBackground = v)) },
        field("button.primaryTint", "button-primary-tint", { it.button.primaryTint }) { c, v -> c.copy(button = c.button.copy(primaryTint = v)) },
        field("button.primaryDisabled", "button-primary-disabled", { it.button.primaryDisabled }) { c, v -> c.copy(button = c.button.copy(primaryDisabled = v)) },
        field("button.secondaryTint", "button-secondary-tint", { it.button.secondaryTint }) { c, v -> c.copy(button = c.button.copy(secondaryTint = v)) },
        field("input.background", "input-background", { it.input.background }) { c, v -> c.copy(input = c.input.copy(background = v)) },
        field("input.text", "input-text", { it.input.text }) { c, v -> c.copy(input = c.input.copy(text = v)) },
        field("input.placeholder", "input-placeholder", { it.input.placeholder }) { c, v -> c.copy(input = c.input.copy(placeholder = v)) },
        field("status.connected", "status-connected", { it.status.connected }) { c, v -> c.copy(status = c.status.copy(connected = v)) },
        field("status.connecting", "status-connecting", { it.status.connecting }) { c, v -> c.copy(status = c.status.copy(connecting = v)) },
        field("status.disconnected", "status-disconnected", { it.status.disconnected }) { c, v -> c.copy(status = c.status.copy(disconnected = v)) },
        field("status.error", "status-error", { it.status.error }) { c, v -> c.copy(status = c.status.copy(error = v)) },
        field("status.default", "status-default", { it.status.default }) { c, v -> c.copy(status = c.status.copy(default = v)) },
        chat("userMessageBackground", "user-message-background", { it.userMessageBackground }) { c, v -> c.copy(userMessageBackground = v) },
        chat("userMessageText", "user-message-text", { it.userMessageText }) { c, v -> c.copy(userMessageText = v) },
        chat("agentMessageText", "agent-message-text", { it.agentMessageText }) { c, v -> c.copy(agentMessageText = v) },
        chat("agentEventText", "agent-event-text", { it.agentEventText }) { c, v -> c.copy(agentEventText = v) },
        chat("syntaxKeyword", "syntax-keyword", { it.syntaxKeyword }) { c, v -> c.copy(syntaxKeyword = v) },
        chat("syntaxString", "syntax-string", { it.syntaxString }) { c, v -> c.copy(syntaxString = v) },
        chat("syntaxComment", "syntax-comment", { it.syntaxComment }) { c, v -> c.copy(syntaxComment = v) },
        chat("syntaxNumber", "syntax-number", { it.syntaxNumber }) { c, v -> c.copy(syntaxNumber = v) },
        chat("syntaxFunction", "syntax-function", { it.syntaxFunction }) { c, v -> c.copy(syntaxFunction = v) },
        bracket(0), bracket(1), bracket(2), bracket(3), bracket(4),
        chat("syntaxDefault", "syntax-default", { it.syntaxDefault }) { c, v -> c.copy(syntaxDefault = v) },
        chat("diffAddedBg", "diff-added-bg", { it.diffAddedBg }) { c, v -> c.copy(diffAddedBg = v) },
        chat("diffAddedText", "diff-added-text", { it.diffAddedText }) { c, v -> c.copy(diffAddedText = v) },
        chat("diffAddedBorder", "diff-added-border", { it.diffAddedBorder }) { c, v -> c.copy(diffAddedBorder = v) },
        chat("diffRemovedBg", "diff-removed-bg", { it.diffRemovedBg }) { c, v -> c.copy(diffRemovedBg = v) },
        chat("diffRemovedText", "diff-removed-text", { it.diffRemovedText }) { c, v -> c.copy(diffRemovedText = v) },
        chat("diffRemovedBorder", "diff-removed-border", { it.diffRemovedBorder }) { c, v -> c.copy(diffRemovedBorder = v) },
        chat("diffContextText", "diff-context-text", { it.diffContextText }) { c, v -> c.copy(diffContextText = v) },
        chat("diffLineNumberText", "diff-line-number-text", { it.diffLineNumberText }) { c, v -> c.copy(diffLineNumberText = v) },
        chat("diffHunkHeaderBg", "diff-hunk-header-bg", { it.diffHunkHeaderBg }) { c, v -> c.copy(diffHunkHeaderBg = v) },
        chat("diffHunkHeaderText", "diff-hunk-header-text", { it.diffHunkHeaderText }) { c, v -> c.copy(diffHunkHeaderText = v) },
        chat("diffOutline", "diff-outline", { it.diffOutline }) { c, v -> c.copy(diffOutline = v) },
        chat("terminalBackground", "terminal-background", { it.terminalBackground }) { c, v -> c.copy(terminalBackground = v) },
        chat("terminalPrompt", "terminal-prompt", { it.terminalPrompt }) { c, v -> c.copy(terminalPrompt = v) },
        chat("terminalCommand", "terminal-command", { it.terminalCommand }) { c, v -> c.copy(terminalCommand = v) },
        chat("terminalStdout", "terminal-stdout", { it.terminalStdout }) { c, v -> c.copy(terminalStdout = v) },
        chat("terminalStderr", "terminal-stderr", { it.terminalStderr }) { c, v -> c.copy(terminalStderr = v) },
        chat("terminalError", "terminal-error", { it.terminalError }) { c, v -> c.copy(terminalError = v) },
        chat("terminalEmptyOutput", "terminal-empty-output", { it.terminalEmptyOutput }) { c, v -> c.copy(terminalEmptyOutput = v) },
        chat("radioActive", "radio-active", { it.radioActive }) { c, v -> c.copy(radioActive = v) },
        chat("radioInactive", "radio-inactive", { it.radioInactive }) { c, v -> c.copy(radioInactive = v) },
        chat("gitAdded", "git-added-text", { it.gitAdded }) { c, v -> c.copy(gitAdded = v) },
        chat("gitRemoved", "git-removed-text", { it.gitRemoved }) { c, v -> c.copy(gitRemoved = v) },
    )

    /** The colours drawn from a role in palettes built where they are drawn. */
    val tokens: List<RoleToken> get() = DiffTokens.all + BubbleTokens.all + ChannelWallpaperSpec.token + ComposeFabTokens.all

    /** The base's colours with [theme]'s roles applied; the built-in themes for null. */
    fun themed(theme: CustomTheme?, dark: Boolean): HappyColors {
        val base = if (theme?.dark ?: dark) DarkColors else LightColors
        if (theme == null || theme.colors.isEmpty()) return base
        val applied = fields.fold(base) { colors, field -> theme.colors[field.role]?.let { field.set(colors, it) } ?: colors }
        val named = applied.copy(roles = theme.colors)
        // Grounds and fills the theme leaves out are tinted from its own ([ThemeTints]).
        return fields.filter { (it.role in ThemeTints || it.role == "input-text") && it.role !in theme.colors }
            .fold(named) { colors, field -> named.themed(field.role)?.let { field.set(colors, it) } ?: colors }
    }
}
