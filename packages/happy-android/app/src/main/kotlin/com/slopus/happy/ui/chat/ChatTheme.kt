package com.slopus.happy.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.graphics.Color
import com.slopus.happy.ui.theme.RoleToken
import com.slopus.happy.ui.theme.legible
import com.slopus.happy.ui.theme.themed
import com.slopus.happy.ui.theme.HappyTheme

/**
 * The chat's colours from happy-app's theme.ts that the shared palette does
 * not carry (message, syntax, diff, permission button and terminal colours),
 * light and dark, Android branch.
 */
@Immutable
data class ChatColors(
    val userMessageText: Color,
    val agentMessageText: Color,
    val agentEventText: Color,
    val syntaxKeyword: Color,
    val syntaxString: Color,
    val syntaxComment: Color,
    val syntaxNumber: Color,
    val syntaxFunction: Color,
    val syntaxBrackets: List<Color>,
    val syntaxDefault: Color,
    val diffAddedBg: Color,
    val diffAddedText: Color,
    val diffRemovedBg: Color,
    val diffRemovedText: Color,
    val diffContextText: Color,
    val diffLineNumberText: Color,
    val diffOutline: Color,
    val allowBackground: Color,
    val denyBackground: Color,
    val allowAllBackground: Color,
    val buttonText: Color,
    val inactiveBackground: Color,
    val inactiveBorder: Color,
    val inactiveText: Color,
    val selectedBackground: Color,
    val selectedBorder: Color,
    val selectedText: Color,
    val terminalBackground: Color,
    val terminalPrompt: Color,
    val terminalStdout: Color,
    val terminalStderr: Color,
    val radioActive: Color,
    val radioInactive: Color,
    val glassBorder: Color,
    val gitAdded: Color,
    val gitRemoved: Color,
    val userMessageBackground: Color,
    val diffAddedBorder: Color,
    val diffRemovedBorder: Color,
    val diffHunkHeaderBg: Color,
    val diffHunkHeaderText: Color,
    val terminalCommand: Color,
    val terminalError: Color,
    val terminalEmptyOutput: Color,
)

private fun c(hex: Long) = Color(hex or 0xFF000000)

val LightChatColors = ChatColors(
    userMessageText = c(0x000000), agentMessageText = c(0x000000), agentEventText = c(0x666666),
    syntaxKeyword = c(0x1d4ed8), syntaxString = c(0x059669), syntaxComment = c(0x6b7280), syntaxNumber = c(0x0891b2),
    syntaxFunction = c(0x9333ea),
    syntaxBrackets = listOf(c(0xff6b6b), c(0x4ecdc4), c(0x45b7d1), c(0xf7b731), c(0x5f27cd)),
    syntaxDefault = c(0x374151),
    diffAddedBg = c(0xE6FFED), diffAddedText = c(0x24292E), diffRemovedBg = c(0xFFEEF0), diffRemovedText = c(0x24292E),
    diffContextText = c(0x586069), diffLineNumberText = c(0x959DA5), diffOutline = c(0xE0E0E0),
    allowBackground = c(0x34C759), denyBackground = c(0xFF3B30), allowAllBackground = c(0x007AFF), buttonText = c(0xFFFFFF),
    inactiveBackground = c(0xE5E5EA), inactiveBorder = c(0xD1D1D6), inactiveText = c(0x8E8E93),
    selectedBackground = c(0xF2F2F7), selectedBorder = c(0xD1D1D6), selectedText = c(0x3C3C43),
    terminalBackground = c(0x1E1E1E), terminalPrompt = c(0x34C759), terminalStdout = c(0xE0E0E0), terminalStderr = c(0xFFB86C),
    radioActive = c(0x007AFF), radioInactive = c(0xC0C0C0),
    glassBorder = Color(0xD1FFFFFF),
    gitAdded = c(0x22c55e), gitRemoved = c(0xef4444),
    userMessageBackground = c(0xf0eee6), diffAddedBorder = c(0x34D058), diffRemovedBorder = c(0xD73A49),
    diffHunkHeaderBg = c(0xF1F8FF), diffHunkHeaderText = c(0x005CC5),
    terminalCommand = c(0xE0E0E0), terminalError = c(0xFF5555), terminalEmptyOutput = c(0x6272A4),
)

val DarkChatColors = ChatColors(
    userMessageText = c(0xFFFFFF), agentMessageText = c(0xFFFFFF), agentEventText = c(0x8E8E93),
    syntaxKeyword = c(0x569CD6), syntaxString = c(0xCE9178), syntaxComment = c(0x6A9955), syntaxNumber = c(0xB5CEA8),
    syntaxFunction = c(0xDCDCAA),
    syntaxBrackets = listOf(c(0xFFD700), c(0xDA70D6), c(0x179FFF), c(0xFF8C00), c(0x00FF00)),
    syntaxDefault = c(0xD4D4D4),
    diffAddedBg = c(0x0D2E1F), diffAddedText = c(0xC9D1D9), diffRemovedBg = c(0x3F1B23), diffRemovedText = c(0xC9D1D9),
    diffContextText = c(0x8B949E), diffLineNumberText = c(0x6E7681), diffOutline = c(0x30363D),
    allowBackground = c(0x32D74B), denyBackground = c(0xFF453A), allowAllBackground = c(0x0A84FF), buttonText = c(0xFFFFFF),
    inactiveBackground = c(0x2C2C2E), inactiveBorder = c(0x38383A), inactiveText = c(0x8E8E93),
    selectedBackground = c(0x1C1C1E), selectedBorder = c(0x38383A), selectedText = c(0xFFFFFF),
    terminalBackground = c(0x1E1E1E), terminalPrompt = c(0x32D74B), terminalStdout = c(0xE0E0E0), terminalStderr = c(0xFFB86C),
    radioActive = c(0x0A84FF), radioInactive = c(0x48484A),
    // glass.border, rgba(255, 255, 255, 0.14).
    glassBorder = Color(0x24FFFFFF),
    gitAdded = c(0x34C759), gitRemoved = c(0xFF453A),
    userMessageBackground = c(0x2C2C2E), diffAddedBorder = c(0x3FB950), diffRemovedBorder = c(0xF85149),
    diffHunkHeaderBg = c(0x161B22), diffHunkHeaderText = c(0x58A6FF),
    terminalCommand = c(0xE0E0E0), terminalError = c(0xFF6B6B), terminalEmptyOutput = c(0x7B7B93),
)

/** The theme's chat colours: the base's, with the active library theme's roles ([HappyColors.chat]). */
object ChatTheme {
    val colors: ChatColors
        @Composable @ReadOnlyComposable
        get() = HappyTheme.colors.chat
}

/** utils/userMessageBubbleColor.ts: the six bubble presets, `gray` by default. */
@Immutable
data class BubblePalette(
    val background: Color,
    val border: Color,
    val indicator: Color,
    /** A saturated fill: what is in the bubble is drawn in [com.slopus.happy.ui.theme.OnFillColors]. */
    val filled: Boolean = false,
    /** The words on a saturated fill. */
    val ink: Color = Color.White,
)

/** What a library theme recolours of the bubbles between people. */
object BubbleTokens {
    val own = RoleToken("OwnPeerBubble.background", "user-message-background", c(0x006EE6), c(0x006EE6))
    val ownInk = RoleToken("OwnPeerBubble.ink", "user-message-text", Color.White, Color.White)
    val incoming = RoleToken("PeerBubble.background", "incoming-message-background", Color.White, c(0x2C2C2E))
    val agent = RoleToken("PeerBubble.agentBackground", "agent-message-background", Color.White, c(0x2C2C2E))
    /** A reaction's chip in anyone else's bubble (iOS `MessagingTokens.bubbleReaction`): the messaging blue its wash is of, and its count. */
    val reaction = RoleToken("PeerBubble.reaction", "text-link", c(0x006EE6), c(0x6CB4FF))
    val reactionCount = RoleToken("PeerBubble.reactionCount", "text-link", c(0x0062CC), c(0x6CB4FF))
    val all = listOf(own, ownInk, incoming, agent, reaction, reactionCount)
}

/**
 * The reader's own bubble between people (a channel, a DM) and in an
 * agent chat ([com.slopus.happy.ui.conversation.ConversationScreen], which
 * keeps its own geometry), in both themes: filled with the deeper accent blue desktop and iOS use too
 * (#006EE6; white on it is 4.8:1), so one's own messages stand clear of
 * everyone else's gray. Its words, links and code are white
 * ([com.slopus.happy.ui.theme.OnFillColors]), its time and mark white at 75%.
 */
val OwnPeerBubble = BubblePalette(c(0x006EE6), c(0x006EE6), c(0x64B5FF), filled = true)

/** [OwnPeerBubble] in [colors]: a library theme recolours the bubble and its words. */
fun ownPeerBubble(colors: com.slopus.happy.ui.theme.HappyColors): BubblePalette {
    val fill = BubbleTokens.own.of(colors)
    return OwnPeerBubble.copy(background = fill, border = fill, ink = BubbleTokens.ownInk.of(colors))
}

/**
 * Everyone else's bubble between people, on the page's wallpaper: white in
 * the light theme, #2C2C2E (the gray preset) in the dark, unless a library
 * theme says otherwise, an [agent]'s apart from a person's. No outline; its
 * depth is [peerDepth].
 */
fun peerBubblePalette(colors: com.slopus.happy.ui.theme.HappyColors, agent: Boolean = false): BubblePalette {
    val fill = (if (agent) BubbleTokens.agent else BubbleTokens.incoming).of(colors)
    return BubblePalette(fill, fill, c(0x8E8E93))
}

/**
 * Another member's bubble on the agent chat's plain page: the gray preset,
 * or in a library theme its pressed surface, a step from the page it lies
 * on; never the theme's `user-message-background`, which is the reader's own.
 */
fun plainPeerBubblePalette(colors: com.slopus.happy.ui.theme.HappyColors): BubblePalette =
    if (colors.roles.isEmpty()) userMessageBubblePalette("gray", colors.dark)
    else userMessageBubblePalette("gray", colors.dark).copy(background = colors.surfacePressed, border = colors.surfacePressed)

/**
 * [userMessageBubblePalette] in [colors]: the `gray` preset (the default)
 * takes the theme's `user-message-background`, which is the preset's own
 * fill unless a library theme names it.
 */
fun userMessageBubblePalette(name: String?, colors: com.slopus.happy.ui.theme.HappyColors): BubblePalette {
    val palette = userMessageBubblePalette(name, colors.dark)
    val gray = userMessageBubblePalette("gray", colors.dark)
    val background = colors.chat.userMessageBackground
    return if (palette == gray && background != gray.background) palette.copy(background = background, border = background) else palette
}

fun userMessageBubblePalette(name: String?, dark: Boolean): BubblePalette {
    val light = mapOf(
        "blue" to BubblePalette(c(0xE8F2FF), c(0x9CC9FF), c(0x0A84FF)),
        "green" to BubblePalette(c(0xE9F7EF), c(0x96D6AE), c(0x34C759)),
        "purple" to BubblePalette(c(0xF0EBFF), c(0xB7A2FF), c(0x7D68CF)),
        "rose" to BubblePalette(c(0xFFF0F5), c(0xF3A4BF), c(0xD85D85)),
        "sand" to BubblePalette(c(0xF1E7D0), c(0xD9C292), c(0xB28B3D)),
        "gray" to BubblePalette(c(0xf0eee6), c(0xf0eee6), c(0x8E8E93)),
    )
    val darkPalettes = mapOf(
        "blue" to BubblePalette(c(0x17324D), c(0x2F6EA8), c(0x64B5FF)),
        "green" to BubblePalette(c(0x173A27), c(0x3D8B58), c(0x65D385)),
        "purple" to BubblePalette(c(0x2B214A), c(0x7D68CF), c(0xB8A8FF)),
        "rose" to BubblePalette(c(0x462232), c(0xC85E82), c(0xFF9DBB)),
        "sand" to BubblePalette(c(0x3A3326), c(0x8D7A55), c(0xE8C878)),
        "gray" to BubblePalette(c(0x2C2C2E), c(0x2C2C2E), c(0x8E8E93)),
    )
    val palettes = if (dark) darkPalettes else light
    return palettes[name] ?: palettes.getValue("gray")
}

/**
 * The colour of a person's name in a conversation between people (a
 * channel, a group DM), as Telegram's and WhatsApp's groups colour them:
 * one of seven, picked by the person's user ID (FNV-1a, 32 bits, over its
 * UTF-8, modulo seven), so a person is one colour in every conversation
 * and on every platform (desktop and iOS use the same rule and colours).
 * Each reads on a bubble in its theme: the deeper seven on the light
 * bubbles, the paler seven on the dark ones.
 */
object PersonColors {
    private val light = listOf(0xB93A32L, 0x9C530FL, 0x7A4FC0L, 0x26763AL, 0x17748AL, 0x2768B3L, 0xB03C78L).map(::c)
    private val dark = listOf(0xFF8A80L, 0xFFB067L, 0xB79CFFL, 0x7BD88FL, 0x5FD4E3L, 0x7DBBFFL, 0xFF8FCBL).map(::c)

    const val COUNT = 7

    /** Which of the seven [userId] takes. */
    fun index(userId: String): Int {
        var hash = 0x811C9DC5.toInt()
        for (byte in userId.toByteArray(Charsets.UTF_8)) hash = (hash xor (byte.toInt() and 0xFF)) * 0x01000193
        return ((hash.toLong() and 0xFFFFFFFFL) % COUNT).toInt()
    }

    fun of(userId: String, dark: Boolean): Color = (if (dark) this.dark else light)[index(userId)]

    /** [of] on the bubble a library theme gave them ([agent]: Happy's), moved towards its words until it reads. */
    fun of(userId: String, colors: com.slopus.happy.ui.theme.HappyColors, agent: Boolean = false): Color {
        val own = of(userId, colors.dark)
        val ground = colors.themed(if (agent) "agent-message-background" else "incoming-message-background") ?: return own
        return own.legible(ground, if (agent) colors.chat.agentMessageText else colors.text)
    }
}
