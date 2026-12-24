package com.slopus.happy.ui.theme

import androidx.compose.ui.graphics.Color
import com.slopus.happy.ui.chat.DarkChatColors
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.diff.DiffTokens
import com.slopus.happy.ui.diff.diffPalette
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

/** Happy Theme v1 on Android: the library's tolerant parsing, the five-level resolution, the picker's writes, and the roles applied. */
class CustomThemesTest {
    private val device = ThemeSettings.deviceKey("4f0c6a1e-1111-2222-3333-444455556666")

    private val library = """
        {"version": 1, "themes": [
          {"id": "gruvbox-dark", "name": "Gruvbox Dark", "base": "dark", "colors": {
            "groupped-background": "#1d2021", "surface": "#282828", "text": "#EBDBB2",
            "text-secondary": "#a89984", "text-link": "#d79921", "permission-allow": "#ff0000",
            "not-a-role": "#123456", "divider": "red", "surface-ripple": "#fff3", "diff-hunk-header-bg": "#3c3836"
          }},
          {"id": "paper", "name": "Paper", "base": "light", "colors": {}},
          {"id": "Bad Id", "name": "Bad", "base": "dark", "colors": {}},
          {"id": "midnight", "name": "Midnight", "base": "midnight", "colors": {}},
          {"id": "gruvbox-dark", "name": "Duplicate", "base": "light", "colors": {}},
          {"id": "no-name", "base": "dark"},
          "not a theme"
        ]}
    """.trimIndent()

    private fun settings(theme: String? = null, overrides: String? = null, themes: String = library): ThemeSettings {
        val values = buildMap<String, JsonElement> {
            put(ThemeSettings.KEY_THEMES, Json.parseToJsonElement(themes))
            theme?.let { put(ThemeSettings.KEY_THEME, JsonPrimitive(it)) }
            overrides?.let { put(ThemeSettings.KEY_OVERRIDES, Json.parseToJsonElement(it)) }
        }
        return ThemeSettings.parse(values)
    }

    @Test
    fun `the library skips themes with a bad id or base and keeps the first of an id`() {
        val themes = settings().themes
        assertEquals(listOf("gruvbox-dark", "paper", "no-name"), themes.map { it.id })
        assertEquals("Gruvbox Dark", themes[0].name)
        assertEquals(true, themes[0].dark)
        assertEquals(false, themes[1].dark)
        // A theme without a name is shown by its id.
        assertEquals("no-name", themes[2].name)
    }

    @Test
    fun `a bad colour is ignored on its own and every hex form reads`() {
        val colors = settings().theme("gruvbox-dark")!!.colors
        assertNull(colors["divider"])
        assertEquals(Color(0xFFEBDBB2), colors["text"])
        assertEquals(Color(0x33FFFFFF), colors["surface-ripple"])
        assertEquals(Color(0xFFFF0000), ThemeSettings.color("#f00"))
        assertEquals(Color(0x80112233), ThemeSettings.color("#11223380"))
        assertEquals(Color(0x88AABBCC), ThemeSettings.color("#abc8"))
        assertNull(ThemeSettings.color("#12345"))
        assertNull(ThemeSettings.color("123456"))
        assertNull(ThemeSettings.color("#gggggg"))
    }

    @Test
    fun `a missing or broken library is empty`() {
        assertEquals(emptyList<CustomTheme>(), ThemeSettings.parse(emptyMap()).themes)
        assertEquals(emptyList<CustomTheme>(), ThemeSettings.library(JsonPrimitive("x")))
        assertEquals(emptyList<CustomTheme>(), ThemeSettings.library(Json.parseToJsonElement("""{"themes": 3}""")))
    }

    @Test
    fun `choices parse as the contract writes them`() {
        assertEquals(ThemeChoice.System, ThemeChoice.parse("system"))
        assertEquals(ThemeChoice.Light, ThemeChoice.parse("light"))
        assertEquals(ThemeChoice.Dark, ThemeChoice.parse("dark"))
        assertEquals(ThemeChoice.Custom("paper"), ThemeChoice.parse("custom:paper"))
        assertNull(ThemeChoice.parse("custom:"))
        assertNull(ThemeChoice.parse("custom:Bad Id"))
        assertNull(ThemeChoice.parse("adaptive"))
        assertNull(ThemeChoice.parse("midnight"))
    }

    // Resolution, most specific first: device, android, mobile, ui.theme, system.

    private val allLevels = """
        {"version": 1,
         "platforms": {"desktop": "custom:gruvbox-dark", "mobile": "light", "android": "custom:paper", "ios": "dark"},
         "devices": {"$device": "custom:gruvbox-dark", "i-someone-else": "light"}}
    """

    @Test
    fun `the device's own entry decides first`() {
        val resolved = settings("dark", allLevels).resolve(device)
        assertEquals(ThemeResolution(ThemeChoice.Custom("gruvbox-dark"), ThemeLevel.Device, settings().theme("gruvbox-dark")), resolved)
        assertEquals(ThemePreference.Dark, resolved.preference)
    }

    @Test
    fun `then android's entry`() {
        val resolved = settings("dark", allLevels).resolve(ThemeSettings.deviceKey("another-install"))
        assertEquals(ThemeChoice.Custom("paper"), resolved.choice)
        assertEquals(ThemeLevel.Android, resolved.level)
        assertEquals(ThemePreference.Light, resolved.preference)
        // Before the install ID is read, the device level is passed over.
        assertEquals(ThemeLevel.Android, settings("dark", allLevels).resolve(null).level)
    }

    @Test
    fun `then mobile's entry, never desktop's or ios's`() {
        val overrides = """{"version": 1, "platforms": {"desktop": "custom:gruvbox-dark", "ios": "custom:gruvbox-dark", "mobile": "light"}}"""
        assertEquals(ThemeResolution(ThemeChoice.Light, ThemeLevel.Mobile), settings("dark", overrides).resolve(device))
        val desktopOnly = """{"version": 1, "platforms": {"desktop": "custom:gruvbox-dark", "web": "dark", "ios": "dark"}}"""
        assertEquals(ThemeResolution(ThemeChoice.System, ThemeLevel.Default), settings("system", desktopOnly).resolve(device))
    }

    @Test
    fun `then ui theme, then system`() {
        assertEquals(ThemeResolution(ThemeChoice.Dark, ThemeLevel.Default), settings("dark").resolve(device))
        assertEquals(ThemeResolution(ThemeChoice.System, ThemeLevel.Fallback), settings().resolve(device))
        assertEquals(ThemeResolution(ThemeChoice.System, ThemeLevel.Fallback), settings("purple").resolve(device))
        assertEquals(ThemePreference.Adaptive, settings().resolve(device).preference)
    }

    @Test
    fun `a level that is invalid or names a missing theme is skipped`() {
        val overrides = """
            {"version": 1, "platforms": {"android": "custom:deleted", "mobile": 7},
             "devices": {"$device": "sepia"}}
        """
        assertEquals(ThemeResolution(ThemeChoice.Light, ThemeLevel.Default), settings("light", overrides).resolve(device))
        // ui.theme naming a missing theme renders as system.
        assertEquals(ThemeResolution(ThemeChoice.System, ThemeLevel.Fallback), settings("custom:deleted", overrides).resolve(device))
        // Overrides that aren't an object are no overrides.
        assertEquals(ThemeLevel.Default, settings("dark", "\"light\"").resolve(device).level)
    }

    // The picker writes to the level that decides.

    @Test
    fun `picking writes ui theme when nothing overrides it`() {
        assertEquals(mapOf(ThemeSettings.KEY_THEME to JsonPrimitive("custom:paper")), settings("dark").pick(ThemeChoice.Custom("paper"), device))
        assertEquals(mapOf(ThemeSettings.KEY_THEME to JsonPrimitive("light")), settings().pick(ThemeChoice.Light, device))
    }

    @Test
    fun `picking writes the deciding override and keeps the rest of it`() {
        val overrides = """{"version": 1, "platforms": {"desktop": "dark", "mobile": "light"}, "future": true}"""
        val written = settings("dark", overrides).pick(ThemeChoice.Custom("gruvbox-dark"), device)
        val value = written.getValue(ThemeSettings.KEY_OVERRIDES).jsonObject
        assertEquals(setOf(ThemeSettings.KEY_OVERRIDES), written.keys)
        assertEquals(JsonPrimitive("custom:gruvbox-dark"), value["platforms"]!!.jsonObject["mobile"])
        assertEquals(JsonPrimitive("dark"), value["platforms"]!!.jsonObject["desktop"])
        assertEquals(JsonPrimitive(true), value["future"])
        assertEquals(JsonPrimitive(1), value["version"])

        val android = settings("dark", allLevels).pick(ThemeChoice.Dark, "i-another")
        assertEquals(JsonPrimitive("dark"), android.getValue(ThemeSettings.KEY_OVERRIDES).jsonObject["platforms"]!!.jsonObject["android"])

        val own = settings("dark", allLevels).pick(ThemeChoice.Light, device)
        val devices = own.getValue(ThemeSettings.KEY_OVERRIDES).jsonObject["devices"]!!.jsonObject
        assertEquals(JsonPrimitive("light"), devices[device])
        assertEquals(JsonPrimitive("light"), devices["i-someone-else"])
    }

    @Test
    fun `only on this device moves the shown choice into the device's entry, and off removes it`() {
        val on = settings("custom:paper").onlyThisDevice(true, device)
        val value = on.getValue(ThemeSettings.KEY_OVERRIDES).jsonObject
        assertEquals(JsonPrimitive(1), value["version"])
        assertEquals(JsonObject(mapOf(device to JsonPrimitive("custom:paper"))), value["devices"])
        val after = ThemeSettings.parse(mapOf(ThemeSettings.KEY_THEMES to Json.parseToJsonElement(library), ThemeSettings.KEY_THEME to JsonPrimitive("custom:paper")) + on)
        assertEquals(ThemeLevel.Device, after.resolve(device).level)

        val off = settings("dark", allLevels).onlyThisDevice(false, device)
        val devices = off.getValue(ThemeSettings.KEY_OVERRIDES).jsonObject["devices"]!!.jsonObject
        assertEquals(setOf("i-someone-else"), devices.keys)
    }

    // Roles applied.

    @Test
    fun `a theme's roles replace every field that names them and the rest keep the base's`() {
        val gruvbox = settings().theme("gruvbox-dark")!!
        val colors = ThemeRoleMap.themed(gruvbox, dark = false)
        assertEquals(true, colors.dark)
        assertEquals(Color(0xFF1D2021), colors.grouped.background)
        assertEquals(Color(0xFF282828), colors.surface)
        assertEquals(Color(0xFFEBDBB2), colors.text)
        assertEquals(Color(0xFFD79921), colors.textLink)
        assertEquals(Color(0xFF3C3836), colors.chat.diffHunkHeaderBg)
        // Grounds not named: tinted from the theme's own panel.
        assertEquals(Color(0xFF282828), colors.header.background)
        assertEquals(DarkColors.header.tint, colors.header.tint)
        assertEquals(Color(0xFF343330), colors.divider)
        // Anything else not named: the dark base's own value.
        assertEquals(DarkChatColors.syntaxKeyword, colors.chat.syntaxKeyword)
        // Not a role: never themed.
        assertEquals(DarkColors.boxError, colors.boxError)
        assertEquals(DarkChatColors.allowBackground, colors.chat.allowBackground)
        // Palettes built where they are drawn take the role too.
        assertEquals(Color(0xFF3C3836), diffPalette(colors).hunkBg)
        assertEquals(DiffTokens.hunkText.dark, diffPalette(colors).hunkText)
    }

    @Test
    fun `no theme, or an empty one, is the built-in palette itself`() {
        assertSame(DarkColors, ThemeRoleMap.themed(null, dark = true))
        assertSame(LightColors, ThemeRoleMap.themed(null, dark = false))
        assertSame(LightColors, ThemeRoleMap.themed(settings().theme("paper"), dark = true))
        assertEquals(diffPalette(LightColors), diffPalette(ThemeRoleMap.themed(settings().theme("paper"), dark = false)))
    }

    @Test
    fun `brackets and the default bubble follow their roles`() {
        val theme = CustomTheme("t", "T", dark = true, colors = mapOf("syntax-bracket-3" to Color.Red, "user-message-background" to Color.Blue))
        val colors = ThemeRoleMap.themed(theme, dark = true)
        assertEquals(Color.Red, colors.chat.syntaxBrackets[2])
        assertEquals(DarkChatColors.syntaxBrackets[1], colors.chat.syntaxBrackets[1])
        assertEquals(Color.Blue, userMessageBubblePalette(null, colors).background)
        assertEquals(userMessageBubblePalette("green", true), userMessageBubblePalette("green", colors))
        assertEquals(userMessageBubblePalette("gray", true), userMessageBubblePalette("gray", DarkColors))
    }

    @Test
    fun `a theme writes back as the library stores it`() {
        val theme = settings().theme("gruvbox-dark")!!
        val json = ThemeSettings.json(theme)
        assertEquals(theme, ThemeSettings.theme(json))
        assertEquals("#fff3".let(ThemeSettings::color)!!.let(ThemeSettings::hex), "#ffffff33")
    }

    @Test
    fun aSelectedRowLeftOutIsTintedFromTheThemesGround() {
        fun themed(vararg roles: Pair<String, String>) =
            ThemeRoleMap.themed(CustomTheme("t", "T", dark = false, roles.toMap().mapValues { ThemeSettings.color(it.value)!! }), dark = false)
        val pink = themed("groupped-background" to "#fbe9ef", "surface" to "#fff7fa", "text" to "#3a1f2a")
        assertEquals(Color(0xFFF1D5DE), pink.surfaceSelected)
        assertEquals(Color(0xFFF5DDE5), pink.surfacePressed)
        assertEquals(LightColors.surfaceSelected, themed("text" to "#3a1f2a").surfaceSelected)
        assertEquals(Color(0xFFFFC0D8), themed("groupped-background" to "#fbe9ef", "surface-selected" to "#ffc0d8").surfaceSelected)
    }

    @Test
    fun groundsLeftOutAreTintedFromTheThemes() {
        fun themed(vararg roles: Pair<String, String>) =
            ThemeRoleMap.themed(CustomTheme("t", "T", dark = true, roles.toMap().mapValues { ThemeSettings.color(it.value)!! }), dark = true)
        val amber = themed("groupped-background" to "#16130c", "surface" to "#211c12", "text" to "#f3e9d6")
        assertEquals(Color(0xFF302A20), amber.input.background)
        assertEquals(Color(0xFF19150E), amber.surfaceHigh)
        assertEquals(amber.input.background, com.slopus.happy.ui.components.GlassColors.of(amber).tint)
        assertEquals(com.slopus.happy.ui.components.GlassColors.of(true), com.slopus.happy.ui.components.GlassColors.of(DarkColors))
        assertEquals(Color(0xFF211C12), amber.header.background)
        assertEquals(Color(0xFFF3E9D6), amber.input.text)
        assertEquals(Color(0xFF1E1910), themed("surface" to "#211c12").grouped.background)
        assertEquals(DarkColors.input.background, themed("text" to "#f3e9d6").input.background)
    }
}
