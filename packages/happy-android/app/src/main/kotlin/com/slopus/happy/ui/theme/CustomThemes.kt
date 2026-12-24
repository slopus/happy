package com.slopus.happy.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * A theme from the person's library (Happy Theme v1, happy-cluster's
 * `docs/themes/README.md`): [colors] are the roles it names, each already a
 * colour; every other role keeps the base's own value ([dark] is its base).
 */
@Immutable
data class CustomTheme(val id: String, val name: String, val dark: Boolean, val colors: Map<String, Color>)

/** What `ui.theme`, and each level of `ui.theme.overrides`, says to show. */
sealed interface ThemeChoice {
    val wire: String

    data object System : ThemeChoice { override val wire = "system" }
    data object Light : ThemeChoice { override val wire = "light" }
    data object Dark : ThemeChoice { override val wire = "dark" }
    data class Custom(val id: String) : ThemeChoice { override val wire = "custom:$id" }

    companion object {
        fun parse(value: String?): ThemeChoice? = when {
            value == null -> null
            value == "system" -> System
            value == "light" -> Light
            value == "dark" -> Dark
            value.startsWith("custom:") -> value.removePrefix("custom:").takeIf(ThemeSettings::validId)?.let(::Custom)
            else -> null
        }

        /** The choice the phone's own setting is, for a connection that has no theme settings. */
        fun of(preference: ThemePreference): ThemeChoice = when (preference) {
            ThemePreference.Adaptive -> System
            ThemePreference.Light -> Light
            ThemePreference.Dark -> Dark
        }
    }
}

/** Which level of the contract's resolution decided this device's theme, most specific first. */
enum class ThemeLevel { Device, Android, Mobile, Default, Fallback }

/**
 * This device's theme: [choice] from [level], and [theme] when it is a
 * library theme. Night mode, the window and the system bars follow [dark]'s
 * scheme, which Adaptive leaves to the system ([preference]).
 */
@Immutable
data class ThemeResolution(val choice: ThemeChoice, val level: ThemeLevel, val theme: CustomTheme? = null) {
    /** The scheme as the platform side takes it: a library theme is its base. */
    val preference: ThemePreference
        get() = when (choice) {
            ThemeChoice.System -> ThemePreference.Adaptive
            ThemeChoice.Light -> ThemePreference.Light
            ThemeChoice.Dark -> ThemePreference.Dark
            is ThemeChoice.Custom -> if (theme?.dark == true) ThemePreference.Dark else ThemePreference.Light
        }

    companion object {
        /** A phone-only setting: what a connection without theme settings shows. */
        fun local(preference: ThemePreference) = ThemeResolution(ThemeChoice.of(preference), ThemeLevel.Default)
    }
}

/**
 * The person's theme settings on one server: `ui.themes` (the library),
 * `ui.theme` (the default choice) and `ui.theme.overrides` (per platform and
 * per device), read as tolerantly as the contract asks of clients: a theme
 * with a bad id or base is skipped, an unknown role or a bad colour is
 * ignored on its own, and a level that is invalid or names a theme missing
 * from the library is passed over.
 */
@Immutable
data class ThemeSettings(
    val themes: List<CustomTheme> = emptyList(),
    val default: ThemeChoice? = null,
    val platforms: Map<String, String> = emptyMap(),
    val devices: Map<String, String> = emptyMap(),
    /** `ui.theme.overrides` as it came, so a write keeps what this app doesn't know. */
    val overrides: JsonObject? = null,
) {
    fun theme(id: String): CustomTheme? = themes.firstOrNull { it.id == id }

    /** [value] as a choice this library can show, or null to go on to the next level. */
    private fun usable(value: String?): ThemeChoice? =
        ThemeChoice.parse(value)?.takeIf { it !is ThemeChoice.Custom || theme(it.id) != null }

    /** The contract's resolution for this Android device, [deviceKey] being its `devices` key. */
    fun resolve(deviceKey: String?): ThemeResolution {
        val levels = listOf(
            ThemeLevel.Device to deviceKey?.let(devices::get),
            ThemeLevel.Android to platforms[PLATFORM],
            ThemeLevel.Mobile to platforms[MOBILE],
        )
        for ((level, value) in levels) usable(value)?.let { return resolution(it, level) }
        default?.takeIf { it !is ThemeChoice.Custom || theme(it.id) != null }?.let { return resolution(it, ThemeLevel.Default) }
        return ThemeResolution(ThemeChoice.System, ThemeLevel.Fallback)
    }

    private fun resolution(choice: ThemeChoice, level: ThemeLevel) =
        ThemeResolution(choice, level, (choice as? ThemeChoice.Custom)?.let { theme(it.id) })

    /**
     * The settings to write so this device shows [choice]: at the level that
     * decides its theme now (the device's own entry, else Android's or
     * mobile's, else `ui.theme`), as the contract's in-app picker does.
     */
    fun pick(choice: ThemeChoice, deviceKey: String?): Map<String, JsonElement> = when (resolve(deviceKey).level) {
        ThemeLevel.Device -> mapOf(KEY_OVERRIDES to withEntry(DEVICES, deviceKey!!, choice.wire))
        ThemeLevel.Android -> mapOf(KEY_OVERRIDES to withEntry(PLATFORMS, PLATFORM, choice.wire))
        ThemeLevel.Mobile -> mapOf(KEY_OVERRIDES to withEntry(PLATFORMS, MOBILE, choice.wire))
        ThemeLevel.Default, ThemeLevel.Fallback -> mapOf(KEY_THEME to JsonPrimitive(choice.wire))
    }

    /**
     * "Only on this device": on, this device's entry takes what it shows now;
     * off, its entry goes and it follows the more general choice again.
     */
    fun onlyThisDevice(on: Boolean, deviceKey: String): Map<String, JsonElement> =
        mapOf(KEY_OVERRIDES to withEntry(DEVICES, deviceKey, if (on) resolve(deviceKey).choice.wire else null))

    private fun withEntry(group: String, key: String, value: String?): JsonObject {
        val current = overrides ?: JsonObject(emptyMap())
        val entries = (current[group] as? JsonObject).orEmpty().toMutableMap()
        if (value == null) entries.remove(key) else entries[key] = JsonPrimitive(value)
        return JsonObject(current + mapOf("version" to (current["version"] ?: JsonPrimitive(1)), group to JsonObject(entries)))
    }

    companion object {
        const val KEY_THEME = "ui.theme"
        const val KEY_THEMES = "ui.themes"
        const val KEY_OVERRIDES = "ui.theme.overrides"
        private const val PLATFORMS = "platforms"
        private const val DEVICES = "devices"
        private const val PLATFORM = "android"
        private const val MOBILE = "mobile"

        private val ID = Regex("^[a-z0-9][a-z0-9-]{0,39}$")
        private val HEX = Regex("^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")

        /** This installation's key in `devices`: `i-` and the install ID its sign-ins send. */
        fun deviceKey(installId: String): String = "i-$installId"

        fun validId(id: String): Boolean = ID.matches(id)

        /** The three settings out of a server's user settings, by key. */
        fun parse(values: Map<String, JsonElement>): ThemeSettings {
            val overrides = values[KEY_OVERRIDES] as? JsonObject
            return ThemeSettings(
                themes = library(values[KEY_THEMES]),
                default = values[KEY_THEME].string()?.let(ThemeChoice::parse),
                platforms = overrides?.get(PLATFORMS).strings(),
                devices = overrides?.get(DEVICES).strings(),
                overrides = overrides,
            )
        }

        /** `ui.themes`' themes, the first of an id winning; anything that isn't one is skipped. */
        fun library(value: JsonElement?): List<CustomTheme> {
            val themes = ((value as? JsonObject)?.get("themes") as? kotlinx.serialization.json.JsonArray).orEmpty()
            return themes.mapNotNull { theme(it) }.distinctBy { it.id }
        }

        fun theme(value: JsonElement): CustomTheme? {
            val json = value as? JsonObject ?: return null
            val id = json["id"].string()?.takeIf(::validId) ?: return null
            val dark = when (json["base"].string()) {
                "light" -> false
                "dark" -> true
                else -> return null
            }
            val name = json["name"].string()?.trim()?.takeIf { it.isNotEmpty() }?.take(60) ?: id
            val colors = (json["colors"] as? JsonObject).orEmpty().mapNotNull { (role, hex) -> color(hex.string())?.let { role to it } }.toMap()
            return CustomTheme(id, name, dark, colors)
        }

        /** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`, in any case; null for anything else. */
        fun color(hex: String?): Color? {
            if (hex == null || !HEX.matches(hex)) return null
            val digits = hex.drop(1).let { if (it.length <= 4) it.flatMap { c -> listOf(c, c) }.joinToString("") else it }
            val rgba = digits.toLong(16).let { if (digits.length == 6) (it shl 8) or 0xFF else it }
            return Color(
                red = ((rgba shr 24) and 0xFF).toInt(),
                green = ((rgba shr 16) and 0xFF).toInt(),
                blue = ((rgba shr 8) and 0xFF).toInt(),
                alpha = (rgba and 0xFF).toInt(),
            )
        }

        /** [theme] as the library stores it. */
        fun json(theme: CustomTheme): JsonObject = buildJsonObject {
            put("id", theme.id)
            put("name", theme.name)
            put("base", if (theme.dark) "dark" else "light")
            put("colors", JsonObject(theme.colors.mapValues { JsonPrimitive(hex(it.value)) }))
        }

        /** `#rrggbb`, or `#rrggbbaa` when not opaque. */
        fun hex(color: Color): String {
            val argb = (color.alpha * 255 + 0.5f).toInt().coerceIn(0, 255) shl 24 or
                ((color.red * 255 + 0.5f).toInt().coerceIn(0, 255) shl 16) or
                ((color.green * 255 + 0.5f).toInt().coerceIn(0, 255) shl 8) or
                (color.blue * 255 + 0.5f).toInt().coerceIn(0, 255)
            val rgb = "#%06x".format(argb and 0xFFFFFF)
            val alpha = (argb ushr 24) and 0xFF
            return if (alpha == 0xFF) rgb else rgb + "%02x".format(alpha)
        }

        private fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

        private fun JsonElement?.strings(): Map<String, String> =
            (this as? JsonObject).orEmpty().mapNotNull { (key, value) -> value.string()?.let { key to it } }.toMap()
    }
}
