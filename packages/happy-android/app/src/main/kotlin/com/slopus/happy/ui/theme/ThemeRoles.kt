package com.slopus.happy.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance

/**
 * What the active library theme paints [role], or null where it leaves the
 * token's own value. A few roles it leaves out follow another it does set
 * (happy-cluster's `docs/themes/README.md`), as Desktop and iOS do too.
 */
fun HappyColors.themed(role: String): Color? = roles[role] ?: when (role) {
    "channel-background" -> themed("groupped-background")
    "incoming-message-background" -> roles["surface-highest"]?.takeIf { dark } ?: themed("surface")
    "agent-message-background" -> themed("incoming-message-background")
    // Words left out on a recoloured bubble, and an icon on a recoloured button, are whichever of black and white reads.
    "user-message-text" -> roles["user-message-background"]?.readableInk
    "fab-icon" -> roles["fab-background"]?.readableInk
    "input-text" -> roles["text"]
    else -> tint(role)
}

/** How a ground or fill a theme leaves out steps from one it does set; see [ThemeTints]. */
class ThemeTint(val floor: Boolean, val deepen: Float, val light: Float, val dark: Float)

/**
 * The grounds and fills a theme may leave out, each a step from one it does
 * set, so a tinted theme never shows the base's grey: whether it steps from
 * the floor or the panel, how far a light one deepens in its own hue
 * (multiplied by itself, so pink stays pink), then the share of the theme's
 * text over it in light and in dark. A share below 0 goes the other way: to
 * white in light, black in dark. Desktop and iOS have the same table
 * (happy-cluster's `docs/themes/README.md`).
 */
val ThemeTints: Map<String, ThemeTint> = mapOf(
    "surface" to ThemeTint(floor = true, 0f, -0.7f, 0.03f),
    "groupped-background" to ThemeTint(floor = false, 0.3f, 0.03f, -0.1f),
    "header-background" to ThemeTint(floor = false, 0f, 0f, 0f),
    "surface-selected" to ThemeTint(floor = true, 0.6f, 0.04f, 0.08f),
    "surface-pressed" to ThemeTint(floor = true, 0.35f, 0.025f, 0.05f),
    "surface-high" to ThemeTint(floor = false, 0.15f, 0.02f, -0.25f),
    "surface-highest" to ThemeTint(floor = false, 0.4f, 0.04f, 0.04f),
    "input-background" to ThemeTint(floor = false, 0.3f, 0.03f, 0.07f),
    "divider" to ThemeTint(floor = false, 0.5f, 0.06f, 0.06f),
    "switch-track-inactive" to ThemeTint(floor = false, 0.5f, 0.12f, 0.11f),
    "composer-send-background" to ThemeTint(floor = false, 0.5f, 0.22f, 0.75f),
)

/** [role] tinted from the theme's own ground, or null where it sets neither. */
private fun HappyColors.tint(role: String): Color? {
    val step = ThemeTints[role] ?: return null
    val set = roles["surface"] ?: roles["groupped-background"] ?: return null
    // A ground itself steps from the one that is set.
    val own = role == "surface" || role == "groupped-background"
    val ground = if (own) set else themed(if (step.floor) "groupped-background" else "surface") ?: set
    val deep = if (dark) ground else ground.mixed(Color(ground.red * ground.red, ground.green * ground.green, ground.blue * ground.blue), step.deepen)
    val share = if (dark) step.dark else step.light
    val to = if (share < 0) (if (dark) Color.Black else Color.White) else text
    return deep.mixed(to, kotlin.math.abs(share))
}

/** This colour with [share] of it replaced by [other], in sRGB's own values as the other apps mix it. */
fun Color.mixed(other: Color, share: Float): Color = Color(
    red + (other.red - red) * share, green + (other.green - green) * share, blue + (other.blue - blue) * share, alpha,
)

/** WCAG's contrast ratio, 1 to 21. */
fun contrast(a: Color, b: Color): Float {
    val (x, y) = a.luminance() to b.luminance()
    return (maxOf(x, y) + 0.05f) / (minOf(x, y) + 0.05f)
}

/** Black or white, whichever reads better on this colour. */
val Color.readableInk: Color get() = if (contrast(this, Color.White) >= contrast(this, Color.Black)) Color.White else Color.Black

/** This hue, moved towards [ink] a tenth at a time until it reads on [ground] at [least]. */
fun Color.legible(ground: Color, ink: Color, least: Float = 4.5f): Color =
    (0 until 10).map { mixed(ink, it / 10f) }.firstOrNull { contrast(it, ground) >= least } ?: ink
